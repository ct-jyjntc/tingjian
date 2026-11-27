import "server-only";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { ServiceError } from "./server";
import { validateStudyDocument } from "./mini-schema";
import type { DocumentEnvelope, HistorySummary } from "./study-data";

type MiniUser = {
  id: string;
  identity: string;
  created_at: number;
  daily_limit: number | null;
  privacy_version: string;
};
export type JobRecord = {
  id: string;
  userId: string;
  action: string;
  state: string;
  status: number | null;
  error: string | null;
  cost: number;
  refunded: boolean;
  createdAt: number;
  finishedAt: number;
};
/** AI call metadata (no content) is kept this long for statistics and troubleshooting. */
export const JOB_LOG_DAYS = 30;
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const chinaDay = (now: number) =>
  new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);

// One persistent Node process / one local disk. Transactions protect account
// isolation, compare-and-swap saves, and quota consumption across requests.
export class MiniStore {
  readonly db: DatabaseSync;
  private cleanup: ReturnType<typeof setInterval>;
  constructor(file: string) {
    if (file !== ":memory:")
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    if (file !== ":memory:") chmodSync(file, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS mini_users (
        id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0,
        privacy_version TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mini_sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES mini_users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS mini_sessions_user ON mini_sessions(user_id);
      CREATE TABLE IF NOT EXISTS mini_documents (
        user_id TEXT NOT NULL REFERENCES mini_users(id) ON DELETE CASCADE,
        key TEXT NOT NULL, revision INTEGER NOT NULL, value TEXT NOT NULL,
        bytes INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY(user_id, key)
      );
      CREATE TABLE IF NOT EXISTS mini_budgets (
        identity TEXT NOT NULL, day TEXT NOT NULL, used INTEGER NOT NULL,
        PRIMARY KEY(identity, day)
      );
      CREATE TABLE IF NOT EXISTS mini_windows (
        key TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mini_settings (
        key TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mini_job_log (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, action TEXT NOT NULL,
        state TEXT NOT NULL, status INTEGER, error TEXT, cost INTEGER NOT NULL,
        refunded INTEGER NOT NULL, created_at INTEGER NOT NULL,
        finished_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS mini_job_log_created ON mini_job_log(created_at);
      CREATE INDEX IF NOT EXISTS mini_job_log_user ON mini_job_log(user_id, created_at);
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
        ip TEXT NOT NULL, agent TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
        action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL,
        ip TEXT NOT NULL
      );
    `);
    // Columns added after the first release.
    const columns = new Set(
      this.db
        .prepare("PRAGMA table_info(mini_users)")
        .all()
        .map((row) => String(row.name)),
    );
    if (!columns.has("last_seen_at"))
      this.db.exec("ALTER TABLE mini_users ADD COLUMN last_seen_at INTEGER");
    if (!columns.has("daily_limit"))
      this.db.exec("ALTER TABLE mini_users ADD COLUMN daily_limit INTEGER");
    this.prune();
    this.cleanup = setInterval(() => {
      try {
        this.prune();
      } catch {
        console.error("[mini] scheduled data cleanup failed");
      }
    }, 3_600_000);
    this.cleanup.unref();
  }
  close() {
    clearInterval(this.cleanup);
    this.db.close();
  }
  /** Run on startup and hourly, including when no new AI jobs are submitted. */
  prune(now = Date.now()) {
    this.transaction(() => {
      this.db
        .prepare("DELETE FROM mini_job_log WHERE created_at<?")
        .run(now - JOB_LOG_DAYS * 86_400_000);
      this.db
        .prepare(
          "DELETE FROM mini_job_log WHERE user_id NOT IN (SELECT id FROM mini_users)",
        )
        .run();
      this.db.prepare("DELETE FROM mini_sessions WHERE expires_at<=?").run(now);
      this.db.prepare("DELETE FROM mini_windows WHERE expires_at<=?").run(now);
      this.db
        .prepare("DELETE FROM mini_budgets WHERE day<?")
        .run(chinaDay(now - 86_400_000));
      this.db
        .prepare("DELETE FROM admin_audit WHERE at<?")
        .run(now - 180 * 86_400_000);
      this.db
        .prepare(
          "DELETE FROM admin_sessions WHERE expires_at<=? OR last_seen_at<=?",
        )
        .run(now, now - 120 * 60_000);
    });
  }
  private transaction<T>(run: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  login(
    appId: string,
    openId: string,
    privacyVersion: string,
    now = Date.now(),
    allowSignup = true,
  ) {
    return this.transaction(() => {
      const identity = digest(`${appId}:${openId}`);
      const existing = this.db
        .prepare("SELECT * FROM mini_users WHERE identity=?")
        .get(identity);
      if (existing?.disabled)
        throw new ServiceError(403, "此账号暂时无法使用，请联系运营者");
      if (!existing && !allowSignup)
        throw new ServiceError(503, "暂停新用户注册，请稍后再来");
      const id = existing ? String(existing.id) : randomUUID();
      this.db
        .prepare(
          `INSERT INTO mini_users(id,identity,created_at,privacy_version,last_seen_at) VALUES(?,?,?,?,?)
        ON CONFLICT(identity) DO UPDATE SET privacy_version=excluded.privacy_version,last_seen_at=excluded.last_seen_at`,
        )
        .run(id, identity, now, privacyVersion, now);
      const token = `mini_${randomBytes(32).toString("base64url")}`;
      const expiresAt = now + 7 * 86_400_000;
      this.db
        .prepare("INSERT INTO mini_sessions VALUES(?,?,?,?)")
        .run(digest(token), id, expiresAt, now);
      this.db
        .prepare(
          `DELETE FROM mini_sessions WHERE user_id=? AND token_hash NOT IN
        (SELECT token_hash FROM mini_sessions WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT 5)`,
        )
        .run(id, id);
      this.db.prepare("DELETE FROM mini_sessions WHERE expires_at<=?").run(now);
      this.db.prepare("DELETE FROM mini_windows WHERE expires_at<=?").run(now);
      // Keep only today's and yesterday's pseudonymous abuse counters. Account
      // deletion cannot be used to repeatedly reset a day's inference allowance.
      this.db
        .prepare("DELETE FROM mini_budgets WHERE day<?")
        .run(chinaDay(now - 86_400_000));
      return { token, expiresAt, user: { id } };
    });
  }
  authenticate(authorization: string | null, now = Date.now()): MiniUser {
    const token = authorization?.match(
      /^Bearer (mini_[A-Za-z0-9_-]{43})$/,
    )?.[1];
    if (!token) throw new ServiceError(401, "请先微信登录");
    const user = this.db
      .prepare(
        `SELECT u.id,u.identity,u.created_at,u.daily_limit,u.last_seen_at,u.privacy_version FROM mini_users u
      JOIN mini_sessions s ON s.user_id=u.id
      WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0`,
      )
      .get(digest(token), now);
    if (!user) throw new ServiceError(401, "登录已过期，请重新登录");
    // Activity for the admin dashboard, written at most every five minutes.
    if (now - Number(user.last_seen_at || 0) > 5 * 60_000)
      this.db
        .prepare("UPDATE mini_users SET last_seen_at=? WHERE id=?")
        .run(now, user.id);
    return {
      id: String(user.id),
      identity: String(user.identity),
      created_at: Number(user.created_at),
      daily_limit: user.daily_limit == null ? null : Number(user.daily_limit),
      privacy_version: String(user.privacy_version),
    };
  }
  logout(authorization: string | null) {
    const token = authorization?.slice(7) || "";
    this.db
      .prepare("DELETE FROM mini_sessions WHERE token_hash=?")
      .run(digest(token));
  }
  deleteAccount(userId: string) {
    this.transaction(() => {
      this.db.prepare("DELETE FROM mini_users WHERE id=?").run(userId);
      this.db.prepare("DELETE FROM mini_job_log WHERE user_id=?").run(userId);
      this.db
        .prepare("DELETE FROM mini_windows WHERE key=?")
        .run(`requests:${userId}`);
    });
  }
  rateLimit(key: string, maximum: number, windowMs = 60_000, now = Date.now()) {
    this.transaction(() => {
      this.db.prepare("DELETE FROM mini_windows WHERE expires_at<=?").run(now);
      const row = this.db
        .prepare("SELECT count,expires_at FROM mini_windows WHERE key=?")
        .get(key);
      if (row && Number(row.expires_at) > now && Number(row.count) >= maximum)
        throw new ServiceError(429, "操作过于频繁，请稍后重试");
      this.db
        .prepare(
          `INSERT INTO mini_windows VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET
        count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,
        expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END`,
        )
        .run(key, now + windowMs, now, now);
    });
  }
  quota(identity: string, limit: number, now = Date.now()) {
    const row = this.db
      .prepare("SELECT used FROM mini_budgets WHERE identity=? AND day=?")
      .get(identity, chinaDay(now));
    const used = Number(row?.used || 0);
    return {
      day: chinaDay(now),
      used,
      limit,
      remaining: Math.max(0, limit - used),
    };
  }
  /** Debits user and global budgets atomically; returns the China day charged, for refunds. */
  consume(
    identity: string,
    cost: number,
    userLimit: number,
    globalLimit: number,
    now = Date.now(),
  ) {
    const day = chinaDay(now);
    let globalBefore = 0;
    this.transaction(() => {
      this.db
        .prepare("DELETE FROM mini_budgets WHERE day<?")
        .run(chinaDay(now - 86_400_000));
      for (const [key, limit] of [
        [identity, userLimit],
        ["global", globalLimit],
      ] as const) {
        const quota = this.quota(key, limit, now);
        if (quota.remaining < cost)
          throw new ServiceError(
            429,
            key === "global"
              ? "今日服务额度已用完，明天再来练习吧"
              : "今日 AI 额度已用完，明天再来练习吧",
          );
        if (key === "global") globalBefore = quota.used;
        this.db
          .prepare(
            `INSERT INTO mini_budgets VALUES(?,?,?) ON CONFLICT(identity,day)
          DO UPDATE SET used=used+excluded.used`,
          )
          .run(key, day, cost);
      }
    });
    // Operators need to know before the shared daily allowance runs out.
    for (const share of [0.5, 0.8, 1])
      if (
        globalBefore < globalLimit * share &&
        globalBefore + cost >= globalLimit * share
      )
        console.warn(
          `[mini] 全站今日 AI 额度已用 ${Math.round(share * 100)}%（${globalBefore + cost}/${globalLimit}，${day}）`,
        );
    return day;
  }
  /** Returns credits for work that failed on the service side. Callers refund at most once. */
  refund(identity: string, cost: number, day: string) {
    this.transaction(() => {
      for (const key of [identity, "global"])
        this.db
          .prepare(
            "UPDATE mini_budgets SET used=MAX(0,used-?) WHERE identity=? AND day=?",
          )
          .run(cost, key, day);
    });
  }
  read<T>(userId: string, key: string): DocumentEnvelope<T> {
    const row = this.db
      .prepare(
        "SELECT revision,value,updated_at FROM mini_documents WHERE user_id=? AND key=?",
      )
      .get(userId, key);
    return row
      ? {
          key,
          revision: Number(row.revision),
          value: JSON.parse(String(row.value)) as T,
          updatedAt: Number(row.updated_at),
        }
      : { key, revision: 0, value: null, updatedAt: 0 };
  }
  save(
    userId: string,
    key: string,
    revision: number,
    input: unknown,
    now = Date.now(),
  ) {
    let value: unknown;
    try {
      value = validateStudyDocument(key, input);
    } catch {
      throw new ServiceError(400, "学习记录格式不正确");
    }
    const json = JSON.stringify(value),
      bytes = Buffer.byteLength(json);
    if (bytes > 700_000)
      throw new ServiceError(413, "这份记录过大，请减少清单或图片识别材料");
    return this.transaction(() => {
      const current = this.read(userId, key);
      if (current.revision !== revision)
        throw new ServiceError(
          409,
          "另一台设备已更新这份记录，本机修改已保留，请先处理同步冲突",
        );
      const usage = this.db
        .prepare(
          "SELECT COUNT(*) AS count,COALESCE(SUM(bytes),0) AS bytes FROM mini_documents WHERE user_id=? AND key!=?",
        )
        .get(userId, key)!;
      if (
        Number(usage.count) >= 100 ||
        Number(usage.bytes) + bytes > 10_000_000
      )
        throw new ServiceError(413, "学习记录空间已满，请先删除部分历史");
      this.db
        .prepare(
          `INSERT INTO mini_documents VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,key)
        DO UPDATE SET revision=excluded.revision,value=excluded.value,bytes=excluded.bytes,updated_at=excluded.updated_at`,
        )
        .run(userId, key, revision + 1, json, bytes, now);
      return { key, revision: revision + 1, value, updatedAt: now };
    });
  }
  history(userId: string): HistorySummary[] {
    // SQLite extracts the few summary fields; parsing up to 10 MB of history
    // documents in JavaScript on every list request is avoided.
    const rows = this.db
      .prepare(
        `SELECT key,revision,updated_at,
          json_extract(value,'$.session.items[0].spoken') AS title,
          json_array_length(value,'$.session.items') AS count,
          json_extract(value,'$.session.started') AS started,
          json_extract(value,'$.session.confirmedCount') AS confirmed,
          json_extract(value,'$.session.index') AS position
        FROM mini_documents WHERE user_id=? AND key LIKE 'history:%' ORDER BY updated_at DESC`,
      )
      .all(userId);
    return rows.map((row) => ({
      key: String(row.key),
      revision: Number(row.revision),
      updatedAt: Number(row.updated_at),
      title:
        (typeof row.title === "string" ? row.title.slice(0, 60) : "") ||
        "听写练习",
      count: Number(row.count || 0),
      started: Number(row.started),
      confirmedCount: Number(row.confirmed ?? row.position),
    }));
  }
  setting<T>(key: string): { revision: number; value: T | null } {
    const row = this.db
      .prepare("SELECT revision,value FROM mini_settings WHERE key=?")
      .get(key);
    return row
      ? { revision: Number(row.revision), value: JSON.parse(String(row.value)) }
      : { revision: 0, value: null };
  }
  saveSetting(key: string, revision: number, value: unknown, now = Date.now()) {
    return this.transaction(() => {
      if (this.setting(key).revision !== revision)
        throw new ServiceError(409, "设置已被其他人修改，请刷新后再保存");
      this.db
        .prepare(
          `INSERT INTO mini_settings VALUES(?,?,?,?) ON CONFLICT(key)
        DO UPDATE SET revision=excluded.revision,value=excluded.value,updated_at=excluded.updated_at`,
        )
        .run(key, revision + 1, JSON.stringify(value), now);
      return revision + 1;
    });
  }
  logJob(record: JobRecord) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO mini_job_log
         SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM mini_users WHERE id=?)`,
      )
      .run(
        record.id,
        record.userId,
        record.action,
        record.state,
        record.status,
        record.error?.slice(0, 300) ?? null,
        record.cost,
        record.refunded ? 1 : 0,
        record.createdAt,
        record.finishedAt,
        record.userId,
      );
    this.db
      .prepare("DELETE FROM mini_job_log WHERE created_at<?")
      .run(record.finishedAt - JOB_LOG_DAYS * 86_400_000);
  }
  deleteDocument(userId: string, key: string, revision: number) {
    return this.transaction(() => {
      if (this.read(userId, key).revision !== revision)
        throw new ServiceError(409, "记录已更新，请刷新后再删除");
      this.db
        .prepare("DELETE FROM mini_documents WHERE user_id=? AND key=?")
        .run(userId, key);
    });
  }
}

const registry = globalThis as typeof globalThis & {
  __tingjianMiniStores?: Map<string, MiniStore>;
};
export function miniStore(): MiniStore {
  const file = path.resolve(
    /* turbopackIgnore: true */ process.env.MINI_DATABASE_FILE ||
      ".local/miniprogram.sqlite",
  );
  const stores = (registry.__tingjianMiniStores ||= new Map());
  if (!stores.has(file)) stores.set(file, new MiniStore(file));
  return stores.get(file)!;
}
