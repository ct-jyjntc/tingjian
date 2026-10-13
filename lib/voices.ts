export type TtsBackend = "edge-tts" | "tencent" | "mlx-audio";
export const ttsBackends: TtsBackend[] = ["edge-tts", "tencent", "mlx-audio"];
export const speechVoices = {
  "edge-tts": [
    { id: "edge-auto", label: "自动 · 晓晓中文 / Aria 英文" },
    { id: "zh-CN-XiaoxiaoNeural", label: "晓晓 · 中文女声" },
    { id: "zh-CN-YunxiNeural", label: "云希 · 中文男声" },
    { id: "en-US-AriaNeural", label: "Aria · 英文女声" },
    { id: "en-US-GuyNeural", label: "Guy · 英文男声" },
  ],
  tencent: [
    { id: "tencent-auto", label: "自动 · 智瑜中文 / WeRose 英文" },
    { id: "101001", label: "智瑜 · 中文女声" },
    { id: "101004", label: "智云 · 中文男声" },
    { id: "101051", label: "WeRose · 英文女声" },
    { id: "101050", label: "WeJack · 英文男声" },
  ],
  "mlx-audio": [
    "Vivian",
    "Serena",
    "Ryan",
    "Aiden",
    "Uncle_Fu",
    "Dylan",
    "Eric",
  ].map((id) => ({ id, label: id })),
};
export function resolveVoice(
  backend: TtsBackend,
  voice: string,
  text: string,
  language: string,
) {
  if (backend === "edge-tts") {
    if (
      speechVoices["edge-tts"].some((v) => v.id === voice) &&
      voice !== "edge-auto"
    )
      return voice;
    if (
      voice !== "edge-auto" &&
      !speechVoices["mlx-audio"].some((v) => v.id === voice)
    )
      throw Error("不支持的声音");
    return language === "English" ||
      (language === "Auto" && !/[\u3400-\u9fff]/.test(text))
      ? "en-US-AriaNeural"
      : "zh-CN-XiaoxiaoNeural";
  }
  if (backend === "tencent") {
    if (
      speechVoices.tencent.some((v) => v.id === voice) &&
      voice !== "tencent-auto"
    )
      return voice;
    // Voices saved under Edge keep their gender and language on Tencent.
    const fromEdge: Record<string, string> = {
      "zh-CN-XiaoxiaoNeural": "101001",
      "zh-CN-YunxiNeural": "101004",
      "en-US-AriaNeural": "101051",
      "en-US-GuyNeural": "101050",
    };
    if (fromEdge[voice]) return fromEdge[voice];
    if (
      !["tencent-auto", "edge-auto"].includes(voice) &&
      !speechVoices["mlx-audio"].some((v) => v.id === voice)
    )
      throw Error("不支持的声音");
    return english(text, language) ? "101051" : "101001";
  }
  if (!speechVoices["mlx-audio"].some((v) => v.id === voice))
    throw Error("不支持的本地声音");
  return voice;
}
function english(text: string, language: string) {
  return (
    language === "English" ||
    (language === "Auto" && !/[\u3400-\u9fff]/.test(text))
  );
}
