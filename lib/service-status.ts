import "server-only";
import { ttsHealth } from "./tts-server";
import { config } from "./server";
import { tencentConfigured } from "./tencent-server";
import { recentService, type ServiceName } from "./service-health";
import { getAISetting } from "./ai-settings-server";

/** Configuration and recent-call state of each AI service. */
export async function serviceHealth() {
  const health: Record<string, unknown> = {};
  for (const p of ["VISION", "LLM", "ASR", "HANDWRITING"] as ServiceName[]) {
    try {
      const tencent =
        (p === "ASR" || p === "HANDWRITING" || p === "VISION") &&
        (p === "VISION"
          ? getAISetting("VISION_PROVIDER") === "tencent"
          : getAISetting(`${p}_PROVIDER`) === "tencent");
      if (tencent) {
        if (!tencentConfigured()) throw new Error("missing");
      } else config(p);
      health[p] = {
        state: "configured",
        label: "已配置，待调用验证",
        provider: tencent
          ? "tencent"
          : getAISetting(`${p}_PROVIDER`) || "xfyun",
        model: tencent
          ? p === "ASR"
            ? `腾讯一句话识别 · ${getAISetting("TENCENT_ASR_ENGINE")}`
            : p === "VISION"
              ? "腾讯通用高精度 OCR · 保留版面"
              : "腾讯通用手写体 OCR"
          : getAISetting(`${p}_MODEL`),
        ...recentService(p),
      };
    } catch {
      health[p] = { state: "missing", label: "未配置" };
    }
  }
  health.TTS = await ttsHealth();
  return health;
}
