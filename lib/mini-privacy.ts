import "server-only";
import { miniActionInputs } from "./ai-actions-server";
import type { MiniAction } from "./runtime-settings";
import { ServiceError } from "./server";
import { getAISetting } from "./ai-settings-server";

/** Keep runtime switches inside the processor set disclosed by this mini release. */
export function requireMiniProcessors(
  action: MiniAction,
  setting: (key: string) => string = getAISetting,
) {
  let allowed = true;
  if (action === "asr") allowed = setting("ASR_PROVIDER") === "tencent";
  if (action === "tts") allowed = setting("TTS_BACKEND") === "tencent";
  if (action === "grade")
    allowed = setting("HANDWRITING_PROVIDER") === "tencent";
  if (["agent", "session-agent", "grade"].includes(action)) {
    try {
      const endpoint = new URL(setting("LLM_BASE_URL"));
      allowed &&=
        endpoint.origin === "https://api.deepseek.com" &&
        !endpoint.username &&
        !endpoint.password &&
        ["", "/", "/v1", "/v1/"].includes(endpoint.pathname) &&
        !endpoint.search &&
        !endpoint.hash;
    } catch {
      allowed = false;
    }
  }
  if (!allowed)
    throw new ServiceError(
      503,
      "此功能的服务方配置与隐私指引不一致，暂时无法使用，请联系运营者",
    );
}

/** Narrow the shared web/mini transport to the functions disclosed by the mini app. */
export function miniPayload(
  action: MiniAction,
  input: Record<string, unknown>,
) {
  if (action === "explain") throw new ServiceError(400, "小程序不提供此功能");
  const parsed = miniActionInputs[action].parse(input);
  if (action === "ocr") {
    // The mini app discloses Tencent OCR, not caller-selected vision providers.
    return { ...parsed, provider: "tencent" };
  }
  if (action === "tts") {
    const { backend: _backend, ...payload } = parsed as Record<string, unknown>;
    return payload;
  }
  if (action === "agent") {
    if ("sources" in parsed && parsed.sources.length)
      throw new ServiceError(400, "请先识别照片，再提交文字整理");
  }
  if (action === "session-agent") {
    const data = miniActionInputs["session-agent"].parse(parsed);
    return {
      ...data,
      context: { ...data.context, allowHints: false },
      history: [],
    };
  }
  return parsed;
}

export function requireCurrentPrivacy(
  accepted: string,
  current: string,
  action: string,
) {
  // Withdrawal/deletion must remain available after a policy update.
  if (
    accepted !== current &&
    action !== "logout" &&
    action !== "account-delete"
  )
    throw new ServiceError(401, "隐私指引已更新，请阅读并重新同意后登录");
}
