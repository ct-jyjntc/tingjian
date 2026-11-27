import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "server-only"
      ? {
          url: pathToFileURL(
            require.resolve("next/dist/compiled/server-only/empty.js"),
          ).href,
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
// RFC 6238 test secret ("12345678901234567890") in base32.
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const environment: Record<string, string> = {
  AI_SETTINGS_FILE: "",
  MINI_DATABASE_FILE: "",
  ADMIN_TOTP_SECRET: SECRET,
  ADMIN_PASSWORD_HASH: "",
};
const previous = Object.fromEntries(
  Object.keys(environment).map((key) => [key, process.env[key]]),
);
let directory = "";
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tingjian-admin-"));
  environment.AI_SETTINGS_FILE = path.join(directory, "settings.json");
  environment.MINI_DATABASE_FILE = path.join(directory, "mini.sqlite");
  const { hashPassword } = await import("../lib/admin-auth");
  environment.ADMIN_PASSWORD_HASH = hashPassword("correct horse battery");
  Object.assign(process.env, environment);
});
after(async () => {
  for (const [key, value] of Object.entries(previous))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  await rm(directory, { recursive: true, force: true });
  hook.deregister();
});

const origin = "http://admin.test";
function call(
  action: string,
  {
    body,
    cookie = "",
    headers = {},
    query = "",
  }: {
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
    query?: string;
  } = {},
) {
  return import("../app/api/admin/[action]/route").then(({ GET, POST }) =>
    (body === undefined ? GET : POST)(
      new NextRequest(`${origin}/api/admin/${action}${query}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          host: "admin.test",
          ...(body === undefined
            ? {}
            : {
                origin,
                "content-type": "application/json",
                "x-admin": "1",
              }),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve({ action }) },
    ),
  );
}
async function freshCode(offsetSteps = 0) {
  const { base32Decode, totp } = await import("../lib/admin-auth");
  return totp(
    base32Decode(SECRET),
    Math.floor(Date.now() / 30_000) + offsetSteps,
  );
}
let session = "";
async function signIn() {
  if (session) return session;
  // Each code is single-use, so a test login uses the next time step.
  const response = await call("login", {
    body: { password: "correct horse battery", code: await freshCode(1) },
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie") || "";
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  session = cookie.split(";")[0];
  return session;
}

test("TOTP matches the RFC 6238 vector and passwords verify", async () => {
  const { totp, base32Decode, base32Encode, hashPassword, verifyPassword } =
    await import("../lib/admin-auth");
  const secret = Buffer.from("12345678901234567890");
  assert.equal(base32Encode(secret), SECRET);
  assert.deepEqual(base32Decode(SECRET), secret);
  // RFC 6238: T=59s → 94287082; the 6-digit code is the last six digits.
  assert.equal(totp(secret, 1), "287082");
  const hash = hashPassword("s3cret-password");
  assert.equal(verifyPassword("s3cret-password", hash), true);
  assert.equal(verifyPassword("wrong", hash), false);
});

test("login needs password and a fresh code, and codes cannot be replayed", async () => {
  const { miniStore } = await import("../lib/mini-store");
  const store = miniStore();
  const code = await freshCode(-1);
  const wrong = await call("login", {
    body: { password: "nope", code },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  const good = await call("login", {
    body: { password: "correct horse battery", code },
  });
  assert.equal(good.status, 200);
  const replay = await call("login", {
    body: { password: "correct horse battery", code },
  });
  assert.equal(replay.status, 401);
  const crossSite = await call("login", {
    body: { password: "correct horse battery", code: await freshCode() },
    headers: { origin: "https://evil.test" },
  });
  assert.equal(crossSite.status, 403);
  store.db.exec("DELETE FROM mini_windows WHERE key LIKE 'admin:%'");
});

test("attempts are rate limited", async () => {
  const { miniStore } = await import("../lib/mini-store");
  const statuses = [];
  for (let i = 0; i < 6; i++)
    statuses.push(
      (await call("login", { body: { password: "x", code: "000000" } })).status,
    );
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  miniStore().db.exec("DELETE FROM mini_windows WHERE key LIKE 'admin:%'");
});

test("admin endpoints need the session cookie and same-origin writes", async () => {
  assert.equal((await call("overview")).status, 401);
  const cookie = await signIn();
  const overview = await call("overview", { cookie });
  assert.equal(overview.status, 200);
  const data = await overview.json();
  assert.equal(typeof data.users.total, "number");
  assert.equal(data.series.length, 14);
  // Writes without the custom header or from another origin are refused.
  const noHeader = await call("settings", {
    cookie,
    body: { revision: 0, values: {} },
    headers: { "x-admin": "" },
  });
  assert.equal(noHeader.status, 403);
  const foreign = await call("settings", {
    cookie,
    body: { revision: 0, values: {} },
    headers: { origin: "https://evil.test" },
  });
  assert.equal(foreign.status, 403);
  const bogus = await call("overview", { cookie: "tj_admin=forged" });
  assert.equal(bogus.status, 401);
});

test("user list shows metadata only and operations take effect", async () => {
  const cookie = await signIn();
  const { miniStore } = await import("../lib/mini-store");
  const store = miniStore();
  const { token, user } = store.login("wx-admin", "managed-user", "v1");
  store.save(user.id, "wrong", 0, []);
  const listed = await (
    await call("users", { cookie, query: `?q=${user.id.slice(0, 8)}` })
  ).json();
  assert.equal(listed.users.length, 1);
  assert.equal(listed.users[0].documents, 1);
  const detail = await (
    await call("user", { cookie, query: `?id=${user.id}` })
  ).json();
  assert.equal(detail.records[0].kind, "wrong");
  // No document contents in the detail response.
  assert.equal(JSON.stringify(detail).includes('"value"'), false);

  const act = (op: string, extra = {}) =>
    call("user-action", { cookie, body: { id: user.id, op, ...extra } });
  assert.equal((await act("set-limit", { value: 7 })).status, 200);
  assert.equal(store.authenticate(`Bearer ${token}`).daily_limit, 7);
  assert.equal((await act("disable")).status, 200);
  assert.throws(() => store.authenticate(`Bearer ${token}`));
  assert.throws(
    () => store.login("wx-admin", "managed-user", "v1"),
    /无法使用/,
  );
  assert.equal((await act("enable")).status, 200);
  const again = store.login("wx-admin", "managed-user", "v1");
  assert.equal(store.authenticate(`Bearer ${again.token}`).id, user.id);
  assert.equal((await act("delete")).status, 200);
  assert.equal(
    store.db
      .prepare("SELECT COUNT(*) AS n FROM mini_documents WHERE user_id=?")
      .get(user.id)!.n,
    0,
  );
  assert.equal((await act("revoke")).status, 404);

  const audit = await (await call("audit", { cookie })).json();
  assert.deepEqual(
    audit.slice(0, 4).map((row: { action: string }) => row.action),
    ["user:delete", "user:enable", "user:disable", "user:set-limit"],
  );
});

test("runtime settings pause AI, block sign-ups, set costs and the notice", async () => {
  const cookie = await signIn();
  const { miniStore } = await import("../lib/mini-store");
  const store = miniStore();
  const current = await (await call("settings", { cookie })).json();
  const saved = await call("settings", {
    cookie,
    body: {
      revision: current.revision,
      values: {
        jobsPaused: true,
        pauseMessage: "维护到十点",
        signupsPaused: true,
        notice: "今晚维护",
        costs: { tts: 0 },
        userDailyCredits: 50,
      },
    },
  });
  assert.equal(saved.status, 200);
  const stale = await call("settings", {
    cookie,
    body: { revision: current.revision, values: {} },
  });
  assert.equal(stale.status, 409);

  const { privacyVersion } = await import("../lib/mini-auth");
  const existing = store.login("wx-admin", "old-user", privacyVersion());
  const { GET, POST } = await import("../app/api/mini/[action]/route");
  const mini = (action: string, body?: unknown) =>
    (body === undefined ? GET : POST)(
      new NextRequest(`http://localhost/api/mini/${action}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: `Bearer ${existing.token}`,
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve({ action }) },
    );
  const boot = await (await mini("bootstrap")).json();
  assert.equal(boot.notice, "今晚维护");
  assert.equal(boot.costs.tts, 0);
  assert.equal(boot.quota.limit, 50);
  const job = await mini("jobs", {
    action: "asr",
    requestId: "paused-1",
    payload: { audio: "AAAA", mime: "audio/wav" },
  });
  assert.equal(job.status, 503);
  assert.equal((await job.json()).error, "维护到十点");
  assert.throws(
    () => store.login("wx-admin", "brand-new", "v1", Date.now(), false),
    /暂停新用户注册/,
  );
  // Existing accounts still sign in while sign-ups are paused.
  assert.ok(store.login("wx-admin", "old-user", "v1", Date.now(), false));

  const reset = await (await call("settings", { cookie })).json();
  await call("settings", {
    cookie,
    body: { revision: reset.revision, values: {} },
  });
});

test("finished jobs are logged with cost and refund, without content", async () => {
  const { MiniJobs } = await import("../lib/mini-jobs");
  const { ServiceError } = await import("../lib/server");
  const { miniStore } = await import("../lib/mini-store");
  const store = miniStore();
  const jobs = new MiniJobs(async (action) => {
    if (action === "explain") return Response.json({ ok: true });
    throw new ServiceError(502, "上游 LLM_BASE_URL 返回 500");
  });
  const logUser = store.login("wx-admin", "log-user", "v1").user.id;
  for (const [action, requestId] of [
    ["explain", "log-ok"],
    ["grade", "log-bad"],
  ] as const) {
    const job = jobs.create(
      logUser,
      requestId,
      action,
      { text: "secret homework text" },
      () => {},
      () => {},
      (record) => store.logJob({ ...record, cost: 5 }),
    );
    await job.run();
  }
  const cookie = await signIn();
  const log = await (
    await call("jobs", { cookie, query: `?user=${logUser}` })
  ).json();
  const byAction = Object.fromEntries(
    log.jobs.map((job: { action: string }) => [job.action, job]),
  );
  assert.equal(byAction.explain.state, "done");
  assert.equal(byAction.explain.refunded, false);
  assert.equal(byAction.grade.state, "failed");
  assert.equal(byAction.grade.refunded, true);
  assert.match(byAction.grade.error, /LLM_BASE_URL/);
  assert.equal(JSON.stringify(log).includes("secret homework"), false);
});

test("AI providers keep keys on the server and switch the live settings", async () => {
  const cookie = await signIn();
  const post = async (action: string, body: unknown) => {
    const response = await call(action, { cookie, body });
    return { status: response.status, data: await response.json() };
  };
  const saved = await post("provider-save", {
    service: "LLM",
    name: "Backup",
    baseUrl: "https://llm.example.test/v1/",
    model: "backup-model",
    apiKey: "sk-secret-backup-1234",
  });
  assert.equal(saved.status, 200);
  const listed = await (await call("providers", { cookie })).json();
  assert.equal(JSON.stringify(listed).includes("sk-secret"), false);
  const profile = listed.profiles.find(
    (item: { id: string }) => item.id === saved.data.id,
  );
  assert.equal(profile.keyHint, "…1234");
  assert.equal(profile.baseUrl, "https://llm.example.test/v1");
  assert.equal(profile.active, false);

  assert.equal(
    (await post("provider-activate", { id: saved.data.id })).status,
    200,
  );
  const { aiSettingsStore } = await import("../lib/ai-settings-server");
  const live = aiSettingsStore().read().values;
  assert.equal(live.LLM_BASE_URL, "https://llm.example.test/v1");
  assert.equal(live.LLM_MODEL, "backup-model");
  assert.equal(live.LLM_API_KEY, "sk-secret-backup-1234");
  assert.equal(live.LLM_PROVIDER, "openai-compatible");
  const after = await (await call("providers", { cookie })).json();
  assert.equal(after.profiles[0].active, true);

  // Editing with an empty key keeps the saved one.
  await post("provider-save", {
    id: saved.data.id,
    service: "LLM",
    name: "Backup 2",
    baseUrl: "https://llm.example.test/v1",
    model: "backup-model",
    apiKey: "",
  });
  const imported = await post("provider-import", {
    service: "LLM",
    name: "Copy",
  });
  assert.equal(imported.status, 200);
  const both = await (await call("providers", { cookie })).json();
  assert.equal(both.profiles.length, 2);
  assert.ok(both.profiles.every((item: { active: boolean }) => item.active));

  assert.equal((await post("tts-backend", { backend: "tencent" })).status, 200);
  assert.equal(aiSettingsStore().read().values.TTS_BACKEND, "tencent");
  assert.equal((await post("tts-backend", { backend: "nope" })).status, 400);
  assert.equal(
    (await post("provider-tencent", { service: "LLM" })).status,
    400,
  );
  assert.equal(
    (await post("provider-delete", { id: imported.data.id })).status,
    200,
  );
});

test("Tencent voices follow saved Edge voices and long text is split", async () => {
  const { resolveVoice } = await import("../lib/voices");
  assert.equal(
    resolveVoice("tencent", "zh-CN-YunxiNeural", "你好", "Auto"),
    "101004",
  );
  assert.equal(resolveVoice("tencent", "edge-auto", "apple", "Auto"), "101051");
  assert.equal(resolveVoice("tencent", "edge-auto", "苹果", "Auto"), "101001");
  assert.equal(resolveVoice("tencent", "101050", "x", "Auto"), "101050");
  assert.throws(() => resolveVoice("tencent", "bogus", "x", "Auto"));
  const { speechChunks } = await import("../lib/tencent-server");
  const long = "这是一句比较长的讲解内容，".repeat(20);
  const pieces = speechChunks(long);
  assert.ok(pieces.length > 1);
  assert.ok(pieces.every((piece) => piece.length <= 150));
  assert.equal(pieces.join(""), long.trim());
});

test("logout ends the session", async () => {
  const cookie = await signIn();
  assert.equal((await call("logout", { cookie, body: {} })).status, 200);
  assert.equal((await call("me", { cookie })).status, 401);
  session = "";
});

test("profile records accept a nickname and a small image avatar only", async () => {
  const { validateStudyDocument } = await import("../lib/mini-schema");
  assert.deepEqual(
    validateStudyDocument("profile", {
      nickname: " 小明 ",
      avatar: "data:image/jpeg;base64,/9j/4AAQ",
    }),
    { nickname: "小明", avatar: "data:image/jpeg;base64,/9j/4AAQ" },
  );
  assert.ok(validateStudyDocument("profile", { nickname: "", avatar: "" }));
  for (const bad of [
    { nickname: "x".repeat(33), avatar: "" },
    { nickname: "a", avatar: "https://evil.test/a.png" },
    { nickname: "a", avatar: "data:text/html;base64,PHNjcmlwdD4=" },
    { nickname: "a", avatar: "", extra: 1 },
  ])
    assert.throws(() => validateStudyDocument("profile", bad));
});
