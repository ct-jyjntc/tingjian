import "server-only";
import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { NextRequest } from "next/server";
import { ServiceError } from "./server";
import { miniStore, type MiniStore } from "./mini-store";

export const ADMIN_COOKIE = "tj_admin";
const SESSION_HOURS = 12;
const IDLE_MINUTES = 120;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/**
 * Password hashes look like `scrypt:N:r:p:salt:hash` (base64url salt and hash);
 * `npm run admin:setup` prints one together with a TOTP secret.
 */
export function hashPassword(password: string, salt = randomBytes(16)) {
  const [N, r, p] = [32768, 8, 1];
  const hash = scryptSync(password, salt, 32, { N, r, p, maxmem: 64 << 20 });
  return `scrypt:${N}:${r}:${p}:${salt.toString("base64url")}:${hash.toString("base64url")}`;
}
export function verifyPassword(password: string, encoded: string) {
  const [kind, N, r, p, salt, hash] = encoded.split(":");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = scryptSync(
    password,
    Buffer.from(salt, "base64url"),
    expected.length,
    {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 64 << 20,
    },
  );
  return expected.length > 0 && timingSafeEqual(actual, expected);
}

const base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Decode(text: string) {
  let bits = "";
  for (const char of text.replace(/[\s=]/g, "").toUpperCase()) {
    const value = base32.indexOf(char);
    if (value < 0) throw new Error("Invalid base32");
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export function base32Encode(bytes: Buffer) {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  let text = "";
  for (let i = 0; i < bits.length; i += 5)
    text += base32[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return text;
}
/** RFC 6238 code (HMAC-SHA1, 30 s steps, 6 digits) for one time step. */
export function totp(secret: Buffer, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1] & 0xf;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}
/** Returns the matching step within ±1 step of now, or null. */
export function matchTotp(secret: Buffer, code: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 30_000);
  for (const step of [current, current - 1, current + 1])
    if (timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code)))
      return step;
  return null;
}

export function adminConfigured() {
  return Boolean(
    process.env.ADMIN_PASSWORD_HASH?.startsWith("scrypt:") &&
    process.env.ADMIN_TOTP_SECRET &&
    base32Decode(process.env.ADMIN_TOTP_SECRET).length >= 10,
  );
}
function requireConfigured() {
  try {
    if (adminConfigured()) return;
  } catch {
    // An invalid secret is reported the same way as a missing one.
  }
  throw new ServiceError(
    503,
    "后台未启用：请在服务器设置 ADMIN_PASSWORD_HASH 和 ADMIN_TOTP_SECRET",
  );
}

export function clientAddress(req: NextRequest) {
  return process.env.MINI_TRUST_PROXY === "1"
    ? req.headers.get("x-real-ip")?.slice(0, 64) || "unknown"
    : "direct";
}

export function adminLogin(
  req: NextRequest,
  password: string,
  code: string,
  store: MiniStore = miniStore(),
  now = Date.now(),
) {
  requireConfigured();
  const ip = clientAddress(req);
  // Every attempt counts, so guessing stays slow even with a known password.
  store.rateLimit(`admin:ip:${digest(ip)}`, 5, 15 * 60_000, now);
  store.rateLimit("admin:global", 20, 15 * 60_000, now);
  const passwordOk = verifyPassword(password, process.env.ADMIN_PASSWORD_HASH!);
  const step = matchTotp(
    base32Decode(process.env.ADMIN_TOTP_SECRET!),
    code,
    now,
  );
  const last = store.setting<number>("admin:totp-step").value || 0;
  if (!passwordOk || step === null || step <= last) {
    audit(store, req, "login-failed", "", "", now);
    throw new ServiceError(401, "密码或验证码不正确");
  }
  // A code is accepted once; replaying a seen code fails.
  store.db
    .prepare(
      `INSERT INTO mini_settings VALUES('admin:totp-step',1,?,?) ON CONFLICT(key)
      DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`,
    )
    .run(String(step), now);
  const token = randomBytes(32).toString("base64url");
  store.db
    .prepare(
      "DELETE FROM admin_sessions WHERE expires_at<=? OR last_seen_at<=?",
    )
    .run(now, now - IDLE_MINUTES * 60_000);
  store.db
    .prepare("INSERT INTO admin_sessions VALUES(?,?,?,?,?,?)")
    .run(
      digest(token),
      now,
      now + SESSION_HOURS * 3_600_000,
      now,
      ip,
      (req.headers.get("user-agent") || "").slice(0, 160),
    );
  audit(store, req, "login", "", "", now);
  return { token, maxAge: SESSION_HOURS * 3600 };
}

export type AdminSession = { id: string; createdAt: number };
/**
 * Checks the session cookie, and for writes the same-origin headers. Admin
 * pages are reached over the public site, so cross-site requests must fail
 * even though the cookie is SameSite=Strict.
 */
export function requireAdmin(
  req: NextRequest,
  store: MiniStore = miniStore(),
  now = Date.now(),
): AdminSession {
  requireConfigured();
  if (req.method !== "GET") {
    const host = req.headers.get("host") || "";
    const origin = req.headers.get("origin");
    let originHost = "";
    try {
      originHost = origin ? new URL(origin).host : "";
    } catch {}
    if (
      !originHost ||
      originHost !== host ||
      req.headers.get("x-admin") !== "1"
    )
      throw new ServiceError(403, "拒绝跨站请求");
  }
  const token = req.cookies.get(ADMIN_COOKIE)?.value || "";
  const row = token
    ? store.db
        .prepare(
          "SELECT token_hash,created_at,expires_at,last_seen_at FROM admin_sessions WHERE token_hash=?",
        )
        .get(digest(token))
    : undefined;
  if (
    !row ||
    Number(row.expires_at) <= now ||
    Number(row.last_seen_at) <= now - IDLE_MINUTES * 60_000
  )
    throw new ServiceError(401, "请先登录后台");
  if (now - Number(row.last_seen_at) > 60_000)
    store.db
      .prepare("UPDATE admin_sessions SET last_seen_at=? WHERE token_hash=?")
      .run(now, row.token_hash);
  return { id: String(row.token_hash), createdAt: Number(row.created_at) };
}
export function adminLogout(
  session: AdminSession,
  store: MiniStore = miniStore(),
) {
  store.db
    .prepare("DELETE FROM admin_sessions WHERE token_hash=?")
    .run(session.id);
}
export function adminSessions(
  current: AdminSession,
  store: MiniStore = miniStore(),
) {
  return store.db
    .prepare(
      "SELECT token_hash,created_at,expires_at,last_seen_at,ip,agent FROM admin_sessions ORDER BY last_seen_at DESC",
    )
    .all()
    .map((row) => ({
      id: String(row.token_hash).slice(0, 12),
      current: row.token_hash === current.id,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      lastSeenAt: Number(row.last_seen_at),
      ip: String(row.ip),
      agent: String(row.agent),
    }));
}
export function revokeOtherSessions(
  current: AdminSession,
  store: MiniStore = miniStore(),
) {
  return Number(
    store.db
      .prepare("DELETE FROM admin_sessions WHERE token_hash!=?")
      .run(current.id).changes,
  );
}

export function audit(
  store: MiniStore,
  req: NextRequest,
  action: string,
  target: string,
  detail: string,
  now = Date.now(),
) {
  store.db
    .prepare(
      "INSERT INTO admin_audit(at,action,target,detail,ip) VALUES(?,?,?,?,?)",
    )
    .run(now, action, target, detail.slice(0, 300), clientAddress(req));
  store.db
    .prepare("DELETE FROM admin_audit WHERE at<?")
    .run(now - 180 * 86_400_000);
}
