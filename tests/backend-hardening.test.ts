import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { NextRequest } from "next/server";
import { z } from "zod";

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
const status = (code: number) => (error: unknown) =>
  Boolean(
    error &&
    typeof error === "object" &&
    "status" in error &&
    error.status === code,
  );
const environment = {
  AI_SETTINGS_FILE: "",
  MINI_DATABASE_FILE: "",
  TTS_BACKEND: "mlx-audio",
  TTS_BASE_URL: "http://tts.test",
  TTS_MODEL_ID: "test-model",
  TTS_API_STYLE: "project-wrapper",
  TTS_CONCURRENCY: "1",
};
const previous = Object.fromEntries(
  Object.keys(environment).map((key) => [key, process.env[key]]),
);
let directory = "";
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tingjian-hardening-"));
  environment.AI_SETTINGS_FILE = path.join(directory, "missing-settings.json");
  environment.MINI_DATABASE_FILE = path.join(directory, "mini.sqlite");
  Object.assign(process.env, environment);
});
after(async () => {
  for (const [key, value] of Object.entries(previous))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  await rm(directory, { recursive: true, force: true });
  hook.deregister();
});

test("failed, timed-out and cancelled jobs refund once; user errors do not", async () => {
  const { MiniJobs } = await import("../lib/mini-jobs");
  const { ServiceError } = await import("../lib/server");
  const outcome = async (fail: () => never) => {
    let refunds = 0;
    const jobs = new MiniJobs(async () => fail());
    const job = jobs.create(
      "refund-user",
      `r-${Math.random()}`,
      "ocr",
      {},
      () => {},
      () => refunds++,
    );
    await job.run();
    await job.run();
    return { refunds, state: jobs.read("refund-user", job.id) };
  };
  const upstream = await outcome(() => {
    throw new ServiceError(
      503,
      "腾讯云调用失败，请检查服务开通和账号状态（AuthFailure）",
    );
  });
  assert.equal(upstream.refunds, 1);
  assert.equal(upstream.state.status, 503);
  // Operator details stay in the log, not in the mini program.
  assert.equal(upstream.state.error, "AI 服务暂时不可用，请稍后重试");
  const throttled = await outcome(() => {
    throw new ServiceError(429, "服务请求过多，请稍后重试");
  });
  assert.equal(throttled.refunds, 1);
  const model = await outcome(() => {
    throw new z.ZodError([]);
  });
  assert.equal(model.refunds, 1);
  assert.equal(model.state.status, 502);
  const voice = await outcome(() => {
    throw new ServiceError(400, "当前朗读服务不支持所选声音，请重新选择");
  });
  assert.equal(voice.refunds, 0);
  assert.equal(voice.state.error, "当前朗读服务不支持所选声音，请重新选择");

  let refunds = 0;
  const jobs = new MiniJobs(async () => Response.json({ ok: true }));
  const pending = jobs.create(
    "refund-user",
    "pending",
    "ocr",
    {},
    () => {},
    () => refunds++,
  );
  jobs.cancel("refund-user", pending.id);
  await pending.run();
  assert.equal(refunds, 1, "cancelling before it runs refunds exactly once");
  const done = jobs.create(
    "refund-user",
    "done",
    "ocr",
    {},
    () => {},
    () => refunds++,
  );
  await done.run();
  jobs.cancel("refund-user", done.id);
  assert.equal(refunds, 1, "finished work is not refunded");

  let finish!: (response: Response) => void;
  const slow = new MiniJobs(() => new Promise((resolve) => (finish = resolve)));
  let slowRefunds = 0;
  const running = slow.create(
    "refund-user",
    "running",
    "agent",
    {},
    () => {},
    () => slowRefunds++,
  );
  const run = running.run();
  slow.cancel("refund-user", running.id);
  finish(Response.json({ late: true }));
  await run;
  assert.equal(slowRefunds, 1, "cancelling a running job refunds when it ends");
});

test("a reused request ID for different work is rejected instead of returning old results", async () => {
  const { MiniJobs } = await import("../lib/mini-jobs");
  const jobs = new MiniJobs(async () => Response.json({ ok: true }));
  let debits = 0;
  const first = jobs.create(
    "dedupe",
    "same",
    "explain",
    { text: "a" },
    () => debits++,
  );
  assert.equal(
    jobs.create("dedupe", "same", "explain", { text: "a" }, () => debits++).id,
    first.id,
  );
  assert.throws(
    () =>
      jobs.create("dedupe", "same", "explain", { text: "b" }, () => debits++),
    status(409),
  );
  assert.throws(
    () => jobs.create("dedupe", "same", "tts", { text: "a" }, () => debits++),
    status(409),
  );
  assert.equal(debits, 1);
});

test("refunds return user and global credits for the day they were charged", async () => {
  const { MiniStore } = await import("../lib/mini-store");
  const store = new MiniStore(":memory:");
  const before = Date.UTC(2026, 9, 12, 15, 59);
  const day = store.consume("refund-identity", 10, 20, 100, before);
  store.consume("refund-identity", 5, 20, 100, before);
  // Refund after China midnight still restores the original day.
  store.refund("refund-identity", 10, day);
  store.refund("refund-identity", 999, day.replace(/\d$/, "0"));
  assert.equal(store.quota("refund-identity", 20, before).used, 5);
  assert.equal(store.quota("global", 100, before).used, 5);
  store.refund("refund-identity", 50, day);
  assert.equal(store.quota("refund-identity", 20, before).used, 0);
  store.close();
});

test("one address cannot exhaust the global login allowance", async () => {
  process.env.MINI_TRUST_PROXY = "1";
  try {
    const { POST } = await import("../app/api/mini/[action]/route");
    const { privacyVersion } = await import("../lib/mini-auth");
    const { miniStore } = await import("../lib/mini-store");
    const login = (ip: string, body: unknown) =>
      POST(
        new NextRequest("http://localhost/api/mini/login", {
          method: "POST",
          headers: { "x-real-ip": ip, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ action: "login" }) },
      );
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++)
      statuses.push(
        (
          await login("198.51.100.7", {
            code: `code-${i}`,
            privacyVersion: privacyVersion(),
          })
        ).status,
      );
    // Not configured for WeChat in tests: accepted attempts reach the exchange (503).
    assert.deepEqual(statuses, [...Array(15).fill(503), ...Array(5).fill(429)]);
    for (let i = 0; i < 5; i++)
      assert.equal((await login("198.51.100.8", { code: "x" })).status, 400);
    const row = miniStore()
      .db.prepare("SELECT count FROM mini_windows WHERE key='login:global'")
      .get();
    assert.equal(Number(row?.count), 15);
  } finally {
    delete process.env.MINI_TRUST_PROXY;
  }
});

test("job payloads are validated and size-limited before credits are reserved", async () => {
  const { POST } = await import("../app/api/mini/[action]/route");
  const { miniStore } = await import("../lib/mini-store");
  const store = miniStore();
  const { privacyVersion } = await import("../lib/mini-auth");
  const { token, user } = store.login(
    "wx-test",
    "payload-user",
    privacyVersion(),
  );
  const submit = (payload: unknown, action = "explain") =>
    POST(
      new NextRequest("http://localhost/api/mini/jobs", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          action,
          requestId: `p-${Math.random()}`.replace(".", ""),
          payload,
        }),
      }),
      { params: Promise.resolve({ action: "jobs" }) },
    );
  assert.equal((await submit({ text: "" })).status, 400);
  assert.equal((await submit({ text: "a".repeat(70_000) })).status, 413);
  assert.equal((await submit({ text: "a" }, "tts")).status, 400);
  const identity = store.db
    .prepare("SELECT identity FROM mini_users WHERE id=?")
    .get(user.id)!.identity as string;
  assert.equal(store.quota(identity, 200).used, 0);
});

test("the admin API rejects opaque origins with 403 and checks the token", async () => {
  const token = process.env.APP_ACCESS_TOKEN;
  process.env.APP_ACCESS_TOKEN = "hardening-access-token";
  try {
    const { POST } = await import("../app/api/[action]/route");
    const call = (headers: Record<string, string>) =>
      POST(
        new NextRequest("http://localhost/api/ai-settings", {
          method: "POST",
          headers: {
            host: "localhost",
            "content-type": "application/json",
            ...headers,
          },
          body: "{}",
        }),
        { params: Promise.resolve({ action: "ai-settings" }) },
      );
    assert.equal(
      (
        await call({
          authorization: "Bearer hardening-access-token",
          origin: "null",
        })
      ).status,
      403,
    );
    assert.equal((await call({ authorization: "Bearer wrong" })).status, 401);
  } finally {
    if (token === undefined) delete process.env.APP_ACCESS_TOKEN;
    else process.env.APP_ACCESS_TOKEN = token;
  }
});

test("TTS callers cancel independently and abandoned generations free their slot", async (t) => {
  const { synthesize } = await import("../lib/tts-server");
  const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(60)]);
  const calls: { body: string; signal: AbortSignal; resolve: () => void }[] =
    [];
  t.mock.method(
    globalThis,
    "fetch",
    (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init.signal!;
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
        calls.push({
          body: String(init.body),
          signal,
          resolve: () => resolve(new Response(new Uint8Array(wav))),
        });
      }),
  );
  const speech = (text: string) => ({
    text,
    voice: "Vivian",
    speed: 1,
    language: "Auto",
    pronunciation: "",
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  // Two callers share one generation; the first cancelling does not affect the second.
  const a = new AbortController();
  const first = synthesize(speech("shared"), a.signal);
  const second = synthesize(speech("shared"), new AbortController().signal);
  await tick();
  assert.equal(calls.length, 1);
  a.abort();
  await assert.rejects(first, status(499));
  assert.equal(calls[0].signal.aborted, false);
  calls[0].resolve();
  assert.deepEqual(await second, wav);

  // When every caller leaves, the upstream request is aborted and the next one starts.
  const c = new AbortController();
  const abandoned = synthesize(speech("abandoned"), c.signal);
  const queued = synthesize(speech("queued"), new AbortController().signal);
  await tick();
  assert.equal(
    calls.length,
    2,
    "concurrency 1 keeps the second request waiting",
  );
  c.abort();
  await assert.rejects(abandoned, status(499));
  await tick();
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(calls.length, 3);
  assert.match(calls[2].body, /queued/);
  calls[2].resolve();
  assert.deepEqual(await queued, wav);

  // A waiter that cancels before its turn never reaches the TTS service.
  const running = synthesize(speech("running"), new AbortController().signal);
  const d = new AbortController();
  const waiting = synthesize(speech("waiting"), d.signal);
  await tick();
  d.abort();
  await assert.rejects(waiting, status(499));
  calls[3].resolve();
  await running;
  await tick();
  assert.equal(calls.length, 4);
});
