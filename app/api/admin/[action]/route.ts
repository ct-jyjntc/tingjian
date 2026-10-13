import { NextResponse, type NextRequest } from "next/server";
import path from "node:path";
import { z } from "zod";
import { miniStore } from "@/lib/mini-store";
import { miniJobs } from "@/lib/mini-jobs";
import { readJSON } from "@/lib/api-http";
import { chat, ServiceError } from "@/lib/server";
import { publicMiniConfig } from "@/lib/mini-auth";
import { aiSaveSchema } from "@/lib/ai-settings";
import {
  AISettingsError,
  aiSettingsStore,
  aiSettingsRevision,
  publicAISettings,
  withAISettings,
} from "@/lib/ai-settings-server";
import { serviceHealth } from "@/lib/service-status";
import { configuredBackend, synthesize } from "@/lib/tts-server";
import { speechVoices } from "@/lib/voices";
import {
  ADMIN_COOKIE,
  adminLogin,
  adminLogout,
  adminSessions,
  audit,
  requireAdmin,
  revokeOtherSessions,
  type AdminSession,
} from "@/lib/admin-auth";
import {
  applyUserOperation,
  databaseSize,
  listAudit,
  listJobs,
  listUsers,
  overview,
  userDetail,
  type UserSort,
} from "@/lib/admin-data";
import {
  actionCosts,
  defaultCosts,
  runtimeSettingsDocument,
  runtimeSettingsSchema,
  saveRuntimeSettings,
} from "@/lib/runtime-settings";
import {
  activateProvider,
  deleteProvider,
  importLiveProvider,
  listProviders,
  liveProviders,
  providerInput,
  providerServices,
  saveProvider,
  setTtsBackend,
  testProvider,
  useTencent,
} from "@/lib/ai-providers";
import { ttsBackends } from "@/lib/voices";
import packageInfo from "@/package.json";

export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ action: string }> };

const userOperation = z.discriminatedUnion("op", [
  z
    .object({
      id: z.string().uuid(),
      op: z.enum(["disable", "enable", "revoke", "reset-quota", "delete"]),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      op: z.literal("set-limit"),
      value: z.number().int().min(0).max(1_000_000).nullable(),
    })
    .strict(),
]);

async function handle(req: NextRequest, context: Context) {
  try {
    const { action } = await context.params;
    const response = await withAISettings(() => route(req, action));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof ServiceError || error instanceof AISettingsError
            ? error.message
            : error instanceof z.ZodError
              ? "输入不符合要求"
              : "请求失败，请稍后重试",
      },
      {
        status:
          error instanceof ServiceError || error instanceof AISettingsError
            ? error.status
            : error instanceof z.ZodError
              ? 400
              : 500,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}

async function route(req: NextRequest, action: string): Promise<Response> {
  const store = miniStore();
  if (action === "login" && req.method === "POST") {
    // Same-origin check for the one write that has no session yet.
    let origin = "";
    try {
      origin = new URL(req.headers.get("origin") || "").host;
    } catch {}
    if (!origin || origin !== req.headers.get("host"))
      throw new ServiceError(403, "拒绝跨站请求");
    const data = z
      .object({
        password: z.string().min(1).max(200),
        code: z.string().max(10),
      })
      .strict()
      .parse(await readJSON(req, 4096));
    const { token, maxAge } = adminLogin(req, data.password, data.code.trim());
    const response = NextResponse.json({ ok: true });
    response.cookies.set(ADMIN_COOKIE, token, {
      httpOnly: true,
      secure: secureRequest(req),
      sameSite: "strict",
      path: "/",
      maxAge,
    });
    return response;
  }
  const session = requireAdmin(req, store);
  if (req.method === "GET") return read(req, action, session);
  if (req.method === "POST") return write(req, action, session);
  throw new ServiceError(404, "接口不存在");
}

function secureRequest(req: NextRequest) {
  return (
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https"
  );
}

async function read(req: NextRequest, action: string, session: AdminSession) {
  const store = miniStore(),
    params = req.nextUrl.searchParams,
    page = Math.max(0, Number(params.get("page")) || 0);
  switch (action) {
    case "me":
      return NextResponse.json({ ok: true, since: session.createdAt });
    case "overview":
      return NextResponse.json({
        ...overview(store),
        queue: miniJobs().stats(),
      });
    case "users":
      return NextResponse.json(
        listUsers(store, {
          query: params.get("q")?.slice(0, 40) || "",
          sort: (params.get("sort") || "seen") as UserSort,
          status: params.get("status") || "all",
          page,
        }),
      );
    case "user": {
      const id = z.string().uuid().parse(params.get("id"));
      const user = userDetail(store, id);
      if (!user) throw new ServiceError(404, "用户不存在或已注销");
      return NextResponse.json(user);
    }
    case "jobs":
      return NextResponse.json(
        listJobs(store, {
          action: params.get("action") || "",
          state: params.get("state") || "",
          user: params.get("user")?.slice(0, 40) || "",
          page,
        }),
      );
    case "settings":
      return NextResponse.json({
        ...runtimeSettingsDocument(),
        defaults: {
          userDailyCredits: Number(process.env.MINI_DAILY_CREDITS || 200),
          newUserDailyCredits: Number(
            process.env.MINI_NEW_USER_DAILY_CREDITS ||
              process.env.MINI_DAILY_CREDITS ||
              200,
          ),
          globalDailyCredits: Number(
            process.env.MINI_GLOBAL_DAILY_CREDITS || 5000,
          ),
          costs: defaultCosts,
        },
        costs: actionCosts(),
      });
    case "ai-settings":
      return NextResponse.json(publicAISettings());
    case "providers":
      return NextResponse.json({
        profiles: listProviders(),
        live: liveProviders(),
        tts: configuredBackend(),
      });
    case "health":
      return NextResponse.json(await serviceHealth());
    case "system": {
      const file = path.resolve(
        /* turbopackIgnore: true */ process.env.MINI_DATABASE_FILE ||
          ".local/miniprogram.sqlite",
      );
      const memory = process.memoryUsage();
      return NextResponse.json({
        version: packageInfo.version,
        node: process.version,
        uptime: Math.round(process.uptime()),
        memory: { rss: memory.rss, heap: memory.heapUsed },
        databaseBytes: databaseSize(file),
        aiRevision: aiSettingsRevision(),
        checks: {
          miniConfigured: publicMiniConfig().configured,
          trustProxy: process.env.MINI_TRUST_PROXY === "1",
          accessToken: (process.env.APP_ACCESS_TOKEN?.length || 0) >= 24,
          privacyVersion: publicMiniConfig().privacyVersion,
        },
        queue: miniJobs().stats(),
      });
    }
    case "audit":
      return NextResponse.json(listAudit(store, page));
    case "sessions":
      return NextResponse.json(adminSessions(session, store));
  }
  throw new ServiceError(404, "接口不存在");
}

async function write(req: NextRequest, action: string, session: AdminSession) {
  const store = miniStore();
  const body = await readJSON(req, 64_000);
  switch (action) {
    case "logout": {
      adminLogout(session, store);
      const response = NextResponse.json({ ok: true });
      response.cookies.delete(ADMIN_COOKIE);
      return response;
    }
    case "user-action": {
      const operation = userOperation.parse(body);
      if (operation.op === "disable" || operation.op === "delete")
        miniJobs().deleteUser(operation.id);
      if (!applyUserOperation(store, operation.id, operation))
        throw new ServiceError(404, "用户不存在或已注销");
      audit(
        store,
        req,
        `user:${operation.op}`,
        operation.id,
        operation.op === "set-limit" ? String(operation.value ?? "默认") : "",
      );
      return NextResponse.json({ ok: true });
    }
    case "settings": {
      const data = z
        .object({
          revision: z.number().int().nonnegative(),
          values: runtimeSettingsSchema,
        })
        .strict()
        .parse(body);
      const revision = saveRuntimeSettings(data.revision, data.values);
      audit(store, req, "settings", "runtime", JSON.stringify(data.values));
      return NextResponse.json({ revision });
    }
    case "ai-settings": {
      const data = aiSaveSchema.parse(body);
      const saved = await aiSettingsStore().save(
        data.revision,
        data.changes,
        data.reuseSecrets,
      );
      // Key names only: secret values never reach the audit log.
      audit(
        store,
        req,
        "ai-settings",
        saved.revision,
        Object.keys(data.changes).join(", "),
      );
      return NextResponse.json(saved);
    }
    case "ai-settings-test": {
      z.object({ service: z.literal("LLM") })
        .strict()
        .parse(body);
      const result = await chat(
        "LLM",
        [{ role: "user", content: "这是连接测试，请只回复：连接成功。" }],
        false,
        req.signal,
      );
      if (!result.trim())
        throw new ServiceError(502, "模型返回了空内容，请检查模型名称");
      return NextResponse.json({ message: "模型已实际响应，连接测试通过" });
    }
    case "provider-save": {
      const input = providerInput.parse(body);
      const id = saveProvider(input);
      audit(store, req, "provider-save", id, `${input.service} ${input.name}`);
      return NextResponse.json({ id });
    }
    case "provider-delete": {
      const { id } = z.object({ id: z.string().uuid() }).strict().parse(body);
      deleteProvider(id);
      audit(store, req, "provider-delete", id, "");
      return NextResponse.json({ ok: true });
    }
    case "provider-import": {
      const data = z
        .object({
          service: z.enum(providerServices),
          name: z.string().trim().min(1).max(40),
        })
        .strict()
        .parse(body);
      const id = importLiveProvider(data.service, data.name);
      audit(store, req, "provider-save", id, `${data.service} ${data.name}`);
      return NextResponse.json({ id });
    }
    case "provider-test": {
      const { id } = z.object({ id: z.string().uuid() }).strict().parse(body);
      return NextResponse.json(await testProvider(id, req.signal));
    }
    case "provider-activate": {
      const { id } = z.object({ id: z.string().uuid() }).strict().parse(body);
      const saved = await activateProvider(id);
      audit(store, req, "provider-activate", id, "");
      return NextResponse.json({ revision: saved.revision });
    }
    case "provider-tencent": {
      const { service } = z
        .object({ service: z.enum(providerServices) })
        .strict()
        .parse(body);
      await useTencent(service);
      audit(store, req, "provider-tencent", service, "");
      return NextResponse.json({ ok: true });
    }
    case "tts-backend": {
      const { backend } = z
        .object({ backend: z.enum(ttsBackends as [string, ...string[]]) })
        .strict()
        .parse(body);
      await setTtsBackend(backend);
      audit(store, req, "tts-backend", backend, "");
      return NextResponse.json({ ok: true });
    }
    case "tts-test": {
      const backend = configuredBackend();
      const wav = await synthesize(
        {
          text: "你好，这是听见的语音连接测试。",
          voice: speechVoices[backend][0].id,
          backend,
          speed: 1,
          language: "Chinese",
          pronunciation: "",
        },
        req.signal,
      );
      return new Response(new Uint8Array(wav), {
        headers: { "Content-Type": "audio/wav" },
      });
    }
    case "sessions-revoke": {
      const count = revokeOtherSessions(session, store);
      audit(store, req, "sessions-revoke", "", String(count));
      return NextResponse.json({ revoked: count });
    }
  }
  throw new ServiceError(404, "接口不存在");
}

export const GET = handle;
export const POST = handle;
