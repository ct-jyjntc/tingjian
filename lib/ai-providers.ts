import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { miniStore } from "./mini-store";
import { aiSettingsStore } from "./ai-settings-server";
import { request, ServiceError } from "./server";
import type { AIKey, AIPatch } from "./ai-settings";

/**
 * Saved OpenAI-compatible providers the operator can switch between. Keys stay
 * on the server; switching copies one profile into the live AI settings.
 */
export const providerServices = [
  "LLM",
  "VISION",
  "ASR",
  "HANDWRITING",
] as const;
export type ProviderService = (typeof providerServices)[number];
const KEY = "ai-providers";

const profileSchema = z
  .object({
    id: z.string().uuid(),
    service: z.enum(providerServices),
    name: z.string().trim().min(1).max(40),
    baseUrl: z.url().max(300),
    model: z.string().trim().min(1).max(120),
    apiKey: z.string().min(1).max(500),
    note: z.string().trim().max(120).default(""),
    createdAt: z.number().int(),
  })
  .strict();
type Profile = z.infer<typeof profileSchema>;
export const providerInput = z
  .object({
    id: z.string().uuid().optional(),
    service: z.enum(providerServices),
    name: z.string().trim().min(1).max(40),
    baseUrl: z
      .url()
      .max(300)
      .refine((url) => /^https?:\/\//.test(url), "需要 http(s) 地址"),
    model: z.string().trim().min(1).max(120),
    // Empty on edit keeps the saved key.
    apiKey: z.string().max(500).default(""),
    note: z.string().trim().max(120).default(""),
  })
  .strict();

function load(): { revision: number; profiles: Profile[] } {
  const { revision, value } = miniStore().setting<{ profiles: unknown[] }>(KEY);
  const profiles = (value?.profiles || []).flatMap((item) => {
    const parsed = profileSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  return { revision, profiles };
}
function store(revision: number, profiles: Profile[]) {
  miniStore().saveSetting(KEY, revision, { profiles });
}
const field = (service: ProviderService, suffix: string) =>
  `${service}_${suffix}` as AIKey;
const sameEndpoint = (a = "", b = "") =>
  a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/** Profiles without keys, marked when they match the live settings. */
export function listProviders() {
  const live = aiSettingsStore().read().values;
  return load().profiles.map(({ apiKey, ...profile }) => ({
    ...profile,
    keyHint: `…${apiKey.slice(-4)}`,
    active:
      live[field(profile.service, "PROVIDER")] !== "tencent" &&
      sameEndpoint(live[field(profile.service, "BASE_URL")], profile.baseUrl) &&
      live[field(profile.service, "MODEL")] === profile.model &&
      live[field(profile.service, "API_KEY")] === apiKey,
  }));
}
export function liveProviders() {
  const live = aiSettingsStore().read().values;
  return Object.fromEntries(
    providerServices.map((service) => [
      service,
      {
        provider: live[field(service, "PROVIDER")] || "",
        baseUrl: live[field(service, "BASE_URL")] || "",
        model: live[field(service, "MODEL")] || "",
        hasKey: Boolean(live[field(service, "API_KEY")]),
      },
    ]),
  );
}

export function saveProvider(input: z.infer<typeof providerInput>) {
  const { revision, profiles } = load();
  const existing = input.id
    ? profiles.find((profile) => profile.id === input.id)
    : undefined;
  if (input.id && !existing) throw new ServiceError(404, "提供商不存在");
  const apiKey = input.apiKey.trim() || existing?.apiKey;
  if (!apiKey) throw new ServiceError(400, "请填写 API Key");
  if (!existing && profiles.length >= 40)
    throw new ServiceError(413, "提供商太多了，请先删除不用的");
  const profile = profileSchema.parse({
    id: existing?.id || randomUUID(),
    service: input.service,
    name: input.name,
    baseUrl: input.baseUrl.replace(/\/+$/, ""),
    model: input.model,
    apiKey,
    note: input.note,
    createdAt: existing?.createdAt || Date.now(),
  });
  store(
    revision,
    existing
      ? profiles.map((item) => (item.id === profile.id ? profile : item))
      : [...profiles, profile],
  );
  return profile.id;
}
export function deleteProvider(id: string) {
  const { revision, profiles } = load();
  if (!profiles.some((profile) => profile.id === id))
    throw new ServiceError(404, "提供商不存在");
  store(
    revision,
    profiles.filter((profile) => profile.id !== id),
  );
}
/** Saves the live configuration of one service as a profile (key copied server-side). */
export function importLiveProvider(service: ProviderService, name: string) {
  const live = aiSettingsStore().read().values;
  const baseUrl = live[field(service, "BASE_URL")],
    model = live[field(service, "MODEL")],
    apiKey = live[field(service, "API_KEY")];
  if (!baseUrl || !model || !apiKey)
    throw new ServiceError(400, "当前配置不完整，无法保存为提供商");
  return saveProvider({ service, name, baseUrl, model, apiKey, note: "" });
}

function find(id: string) {
  const profile = load().profiles.find((item) => item.id === id);
  if (!profile) throw new ServiceError(404, "提供商不存在");
  return profile;
}
/** Makes a real call with the profile's own settings, before switching to it. */
export async function testProvider(id: string, signal?: AbortSignal) {
  const profile = find(id);
  const started = Date.now();
  const headers = {
    Authorization: `Bearer ${profile.apiKey}`,
    "Content-Type": "application/json",
  };
  if (profile.service === "ASR") {
    await request(`${profile.baseUrl}/models`, { headers, signal }, 15000, 0);
    return { message: "接口和密钥可用", elapsed: Date.now() - started };
  }
  const response = await request(
    `${profile.baseUrl}/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: profile.model,
        messages: [
          { role: "user", content: "这是连接测试，请只回复：连接成功。" },
        ],
        stream: false,
      }),
      signal,
    },
    30000,
    0,
  );
  const data = await response.json().catch(() => ({}));
  if (typeof data.choices?.[0]?.message?.content !== "string")
    throw new ServiceError(502, "服务有响应，但返回格式不对，请检查模型名称");
  return { message: "模型已实际响应", elapsed: Date.now() - started };
}
/** Switches the live settings of the profile's service to it. */
export async function activateProvider(id: string) {
  const profile = find(id);
  const settings = aiSettingsStore();
  const changes: AIPatch = {
    [field(profile.service, "PROVIDER")]: "openai-compatible",
    [field(profile.service, "BASE_URL")]: profile.baseUrl,
    [field(profile.service, "MODEL")]: profile.model,
    [field(profile.service, "API_KEY")]: profile.apiKey,
  };
  return settings.save(settings.read().revision, changes);
}
/** Uses Tencent Cloud for a service that supports it (not the LLM). */
export async function useTencent(service: ProviderService) {
  if (service === "LLM") throw new ServiceError(400, "大模型不支持腾讯云模式");
  const settings = aiSettingsStore();
  return settings.save(settings.read().revision, {
    [field(service, "PROVIDER")]: "tencent",
  });
}
export async function setTtsBackend(backend: string) {
  const settings = aiSettingsStore();
  return settings.save(settings.read().revision, { TTS_BACKEND: backend });
}
