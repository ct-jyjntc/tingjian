import "server-only";
import { getAISetting, aiSettingsFingerprint } from "./ai-settings-server";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { request, ServiceError } from "./server";
import { ffmpegAudio, finiteWav } from "./audio-server";
import {
  speechVoices,
  resolveVoice,
  ttsBackends,
  type TtsBackend,
} from "./voices";
import { speakTencent, tencentConfigured } from "./tencent-server";
import { recordService, recentService } from "./service-health";
export type Speech = {
  text: string;
  voice: string;
  speed: number;
  language: string;
  pronunciation: string;
  backend?: TtsBackend;
};
type Shared = {
  promise: Promise<Buffer>;
  controller: AbortController;
  waiters: number;
  settled: boolean;
};
const cache = new Map<string, Buffer>();
// Identical requests share one generation. It has its own abort controller and
// stops only when every request waiting for it has gone away.
const inflight = new Map<string, Shared>();
let bytes = 0;
let running = 0;
const waiting: (() => void)[] = [];
const concurrency = () => {
  const value = Number(process.env.TTS_CONCURRENCY || 2);
  return Number.isSafeInteger(value) && value >= 1 && value <= 8 ? value : 2;
};
const cancelled = () => new ServiceError(499, "请求已取消");
/** A bounded number of generations run at once; aborted waiters leave the line. */
async function generationSlot(signal: AbortSignal) {
  if (signal.aborted) throw cancelled();
  if (running < concurrency()) running++;
  else
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        const index = waiting.indexOf(start);
        if (index >= 0) waiting.splice(index, 1);
        reject(cancelled());
      };
      waiting.push(start);
      signal.addEventListener("abort", leave, { once: true });
    });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    // Hand the slot straight to the next waiter, or give it back.
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
}
/** Each caller races its own cancellation against the shared generation. */
function follow(shared: Shared, signal: AbortSignal) {
  shared.waiters++;
  return new Promise<Buffer>((resolve, reject) => {
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      signal.removeEventListener("abort", abort);
      if (--shared.waiters === 0 && !shared.settled) shared.controller.abort();
    };
    const abort = () => {
      leave();
      reject(cancelled());
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    shared.promise.then(
      (wav) => {
        leave();
        resolve(wav);
      },
      (error) => {
        leave();
        reject(error);
      },
    );
  });
}
const edgePython = () => getAISetting("EDGE_TTS_PYTHON") || "python3";
/** The backend chosen in the server settings; anything unknown means local. */
export function configuredBackend(): TtsBackend {
  const value = getAISetting("TTS_BACKEND") as TtsBackend;
  return ttsBackends.includes(value) ? value : "mlx-audio";
}
/**
 * Edge and Tencent are both online voices, so a request for one is served by
 * whichever the operator selected. Clients that saved "edge-tts" keep working
 * after a switch to Tencent (and back).
 */
export function servingBackend(requested?: TtsBackend): TtsBackend {
  const configured = configuredBackend();
  if (!requested) return configured;
  const online = (backend: TtsBackend) => backend !== "mlx-audio";
  return online(requested) && online(configured) ? configured : requested;
}
const backendLabels: Record<TtsBackend, string> = {
  "edge-tts": "Edge 在线语音",
  tencent: "腾讯云语音合成",
  "mlx-audio": "本地语音",
};
export async function ttsHealth() {
  const backend = configuredBackend();
  if (backend === "tencent")
    return tencentConfigured()
      ? {
          state: "configured",
          label: "腾讯云语音合成已配置，待试听",
          backend,
          model: "腾讯云语音合成（需在控制台开通）",
          voices: speechVoices[backend],
          ...recentService("TTS"),
        }
      : { state: "missing", label: "腾讯云密钥未配置", backend };
  if (backend === "edge-tts") {
    try {
      await access(/* turbopackIgnore: true */ edgePython());
      return {
        state: "configured",
        label: "Edge 在线语音已配置，待试听",
        backend,
        model: "Edge 在线语音（非官方封装）",
        voices: speechVoices[backend],
        ...recentService("TTS"),
      };
    } catch {
      return { state: "missing", label: "Edge 语音依赖未安装", backend };
    }
  }
  const base = getAISetting("TTS_BASE_URL");
  if (!base) return { state: "missing", label: "本地 TTS 未配置", backend };
  try {
    if (getAISetting("TTS_API_STYLE") === "mlx-openai") {
      const r = await request(
        `${base}/v1/models`,
        {
          headers: {
            Authorization: `Bearer ${getAISetting("TTS_SERVICE_TOKEN")}`,
          },
        },
        3000,
        0,
      );
      const d = await r.json();
      const loaded = d.data?.some(
        (v: { id: string }) => v.id === getAISetting("TTS_MODEL_ID"),
      );
      return {
        state: loaded ? "ready" : "loading",
        label: loaded ? "本地模型已加载" : "服务已启动，指定模型尚未加载",
        model: getAISetting("TTS_MODEL_ID"),
        backend,
        voices: speechVoices[backend],
      };
    }
    const r = await request(
      `${base}/health`,
      {
        headers: {
          Authorization: `Bearer ${getAISetting("TTS_SERVICE_TOKEN") || ""}`,
        },
      },
      3000,
      0,
    );
    return { ...(await r.json()), backend };
  } catch {
    return { state: "offline", label: "本地 TTS 无法连接", backend };
  }
}
function edgeSpeech(
  text: string,
  voice: string,
  signal: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(cancelled());
    const child = spawn(/* turbopackIgnore: true */ edgePython(), [
      path.join(process.cwd(), "services/edge/synthesize.py"),
    ]);
    const abort = () => {
      child.kill();
      reject(cancelled());
    };
    signal.addEventListener("abort", abort, { once: true });
    const chunks: Buffer[] = [];
    let total = 0;
    const timer = setTimeout(() => {
      child.kill();
      reject(new ServiceError(504, "Edge 在线语音超时，请重试"));
    }, 45000);
    child.stdin.on("error", () => {});
    child.stderr.resume();
    child.stdout.on("data", (c: Buffer) => {
      total += c.length;
      if (total > 8 * 1024 * 1024) {
        child.kill();
        reject(new ServiceError(413, "语音生成结果过大"));
      } else chunks.push(c);
    });
    child.on("error", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(new ServiceError(503, "Edge 语音依赖未安装，请运行安装命令"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      code === 0 && total > 0
        ? resolve(Buffer.concat(chunks))
        : reject(
            new ServiceError(503, "Edge 在线语音暂时不可用，请检查网络后重试"),
          );
    });
    child.stdin.end(JSON.stringify({ text, voice }));
  });
}
export async function synthesize(data: Speech, signal: AbortSignal) {
  const backend = servingBackend(data.backend);
  const text = data.pronunciation || data.text;
  let voice: string;
  try {
    voice = resolveVoice(backend, data.voice, text, data.language);
  } catch {
    throw new ServiceError(400, "当前朗读服务不支持所选声音，请重新选择");
  }
  if (
    backend === "mlx-audio" &&
    (!getAISetting("TTS_BASE_URL") || !getAISetting("TTS_MODEL_ID"))
  )
    throw new ServiceError(503, "本地 TTS 未配置，请检查服务");
  const key = createHash("sha256")
    .update(
      JSON.stringify({
        model: backend === "mlx-audio" ? getAISetting("TTS_MODEL_ID") : backend,
        base: backend === "mlx-audio" ? getAISetting("TTS_BASE_URL") : backend,
        ...data,
        configuration: aiSettingsFingerprint(),
        backend,
        voice,
      }),
    )
    .digest("hex");
  if (cache.has(key)) return cache.get(key)!;
  let shared = inflight.get(key);
  if (!shared) {
    if (inflight.size >= 5)
      throw new ServiceError(429, "音频生成队列已满，请稍后重试");
    const controller = new AbortController(),
      generation = controller.signal;
    const created: Shared = {
      controller,
      waiters: 0,
      settled: false,
      promise: (async () => {
        const release = await generationSlot(generation);
        try {
          if (generation.aborted) throw cancelled();
          let wav: Buffer;
          if (backend === "tencent") {
            const pcm = await speakTencent(
              text,
              voice,
              voice === "101051" || voice === "101050",
              generation,
            );
            wav = finiteWav(
              await ffmpegAudio(
                pcm,
                ["-filter:a", `atempo=${data.speed}`, "-f", "wav"],
                generation,
                ["-f", "s16le", "-ar", "16000", "-ac", "1"],
              ),
            );
          } else if (backend === "edge-tts") {
            const mp3 = await edgeSpeech(text, voice, generation);
            wav = finiteWav(
              await ffmpegAudio(
                mp3,
                ["-vn", "-filter:a", `atempo=${data.speed}`, "-f", "wav"],
                generation,
              ),
            );
          } else {
            const native = getAISetting("TTS_API_STYLE") === "mlx-openai";
            const r = await request(
              `${getAISetting("TTS_BASE_URL")}${native ? "/v1/audio/speech" : "/synthesize"}`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${getAISetting("TTS_SERVICE_TOKEN") || ""}`,
                },
                body: JSON.stringify(
                  native
                    ? {
                        model: getAISetting("TTS_MODEL_ID"),
                        input: text,
                        voice,
                        lang_code: data.language,
                        speed: 1,
                        response_format: "wav",
                        stream: false,
                      }
                    : { ...data, voice },
                ),
                signal: generation,
              },
              180000,
              0,
            );
            wav = Buffer.from(await r.arrayBuffer());
            if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF")
              throw new ServiceError(502, "TTS 未返回有效 WAV 音频");
            if (native && data.speed !== 1)
              wav = finiteWav(
                await ffmpegAudio(
                  wav,
                  ["-filter:a", `atempo=${data.speed}`, "-f", "wav"],
                  generation,
                ),
              );
          }
          cache.set(key, wav);
          bytes += wav.length;
          while (bytes > 64 * 1024 * 1024 && cache.size > 0) {
            const first = cache.keys().next().value!;
            bytes -= cache.get(first)!.length;
            cache.delete(first);
          }
          if (backend === configuredBackend())
            recordService(
              "TTS",
              true,
              `${backendLabels[backend]} · 最近生成成功`,
            );
          return wav;
        } finally {
          release();
        }
      })().catch((e) => {
        if (
          backend === configuredBackend() &&
          !(e instanceof ServiceError && e.status === 499)
        )
          recordService(
            "TTS",
            false,
            e instanceof ServiceError ? e.message : "语音生成失败",
          );
        throw e;
      }),
    };
    shared = created;
    // A generation nobody waits for any more must not be joined by new callers.
    generation.addEventListener("abort", () => {
      if (inflight.get(key) === created) inflight.delete(key);
    });
    inflight.set(key, created);
    void created.promise
      .finally(() => {
        created.settled = true;
        if (inflight.get(key) === created) inflight.delete(key);
      })
      .catch(() => {});
  }
  return follow(shared, signal);
}
