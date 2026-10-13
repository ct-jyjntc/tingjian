import "server-only";
import { z } from "zod";
import { miniStore } from "./mini-store";

/** Defaults; the admin console can override them without a redeploy. */
export const defaultCosts = {
  ocr: 5,
  agent: 10,
  tts: 1,
  asr: 2,
  "session-agent": 5,
  explain: 5,
  grade: 10,
} as const;
export type MiniAction = keyof typeof defaultCosts;
export const miniActions = Object.keys(defaultCosts) as [
  MiniAction,
  ...MiniAction[],
];

const credits = z.number().int().min(1).max(1_000_000);
export const runtimeSettingsSchema = z
  .object({
    userDailyCredits: credits.optional(),
    newUserDailyCredits: credits.optional(),
    globalDailyCredits: credits.optional(),
    costs: z
      .partialRecord(z.enum(miniActions), z.number().int().min(0).max(1000))
      .optional(),
    jobsPaused: z.boolean().optional(),
    pauseMessage: z.string().trim().max(120).optional(),
    signupsPaused: z.boolean().optional(),
    notice: z.string().trim().max(200).optional(),
    // Off only when explicitly disabled: new mini program builds try WeChat speech first.
    wechatSpeech: z.boolean().optional(),
  })
  .strict();
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;
const KEY = "runtime";

export function runtimeSettings(): RuntimeSettings {
  try {
    return (
      runtimeSettingsSchema.safeParse(miniStore().setting(KEY).value).data || {}
    );
  } catch {
    // Settings are optional; an unreadable row falls back to the defaults.
    return {};
  }
}
export function runtimeSettingsDocument() {
  const { revision, value } = miniStore().setting<RuntimeSettings>(KEY);
  return {
    revision,
    values: runtimeSettingsSchema.safeParse(value).data || {},
  };
}
export function saveRuntimeSettings(revision: number, values: RuntimeSettings) {
  return miniStore().saveSetting(
    KEY,
    revision,
    runtimeSettingsSchema.parse(values),
  );
}
export function actionCosts(settings = runtimeSettings()) {
  return { ...defaultCosts, ...settings.costs } as Record<MiniAction, number>;
}
