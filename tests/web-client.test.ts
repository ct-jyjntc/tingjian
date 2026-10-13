import { test } from "node:test";
import assert from "node:assert/strict";

const target = new EventTarget();
const memory = (): Storage => {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
};
const fakeWindow = Object.assign(target, {
  localStorage: memory(),
  sessionStorage: memory(),
});
(globalThis as { window?: unknown }).window = fakeWindow;
const load = () => import("../lib/client");

test("non-JSON proxy errors become a readable message", async (t) => {
  const client = await load();
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("<html>Bad Gateway</html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      }),
  );
  await assert.rejects(client.api("health"), (error: Error) => {
    assert.match(error.message, /服务暂时不可用（HTTP 502）/);
    return true;
  });
});

test("401 keeps the server message and asks the page for a token", async (t) => {
  const client = await load();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "请输入应用访问口令" }, { status: 401 }),
  );
  let detail: { status: number; message: string } | undefined;
  const listener = (event: Event) => (detail = (event as CustomEvent).detail);
  target.addEventListener(client.AUTH_REQUIRED_EVENT, listener);
  await assert.rejects(client.api("health"), /请输入应用访问口令/);
  target.removeEventListener(client.AUTH_REQUIRED_EVENT, listener);
  assert.deepEqual(detail, { status: 401, message: "请输入应用访问口令" });
});

test("remembered token survives a new tab; unticking forgets it", async () => {
  const client = await load();
  client.setAccess("secret-token", true);
  fakeWindow.sessionStorage.clear();
  assert.equal(client.storedAccess(), "secret-token");
  assert.equal(client.rememberedAccess(), true);
  client.setAccess("secret-token", false);
  assert.equal(fakeWindow.localStorage.getItem("access"), null);
  assert.equal(client.storedAccess(), "secret-token");
});
