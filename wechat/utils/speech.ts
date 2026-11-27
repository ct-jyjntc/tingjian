// 微信同声传译插件的免费朗读：每次最多 50 字，每个小程序每分钟 100 次、每天 2 万次。
// 失败、超额或文字过长时返回 null，由调用方改用服务器朗读。
import { cachedBootstrap, onAuthCleared } from "./api";

type Plugin = {
  textToSpeech(options: {
    lang: "zh_CN" | "en_US";
    tts: boolean;
    content: string;
    success(result: {
      retcode: number;
      filename: string;
      expired_time: number;
    }): void;
    fail(result: { retcode?: number }): void;
  }): void;
};
const MAX_LENGTH = 50;
// The plugin's links last three hours; keep a margin.
const cache = new Map<string, { url: string; expires: number }>();
let pausedUntil = 0;
let plugin: Plugin | null | undefined;
let generation = 0;
onAuthCleared(() => {
  generation++;
  cache.clear();
  pausedUntil = 0;
});

function loadPlugin() {
  if (plugin !== undefined) return plugin;
  try {
    plugin =
      typeof requirePlugin === "function"
        ? (requirePlugin("WechatSI") as Plugin)
        : null;
  } catch {
    plugin = null;
  }
  return plugin;
}
export function speechLanguage(text: string, language: string) {
  if (language === "English") return "en_US" as const;
  if (language === "Chinese") return "zh_CN" as const;
  return /[㐀-鿿]/.test(text) ? ("zh_CN" as const) : ("en_US" as const);
}
/** Whether this item can use WeChat speech at all (operator switch, length). */
export function wechatSpeechAllowed(text: string) {
  return (
    cachedBootstrap()?.speech?.wechat === true &&
    Date.now() >= pausedUntil &&
    text.trim().length > 0 &&
    [...text.trim()].length <= MAX_LENGTH
  );
}
/** Returns a playable URL, or null when the server should synthesise instead. */
export function wechatSpeechUrl(
  text: string,
  language: string,
): Promise<string | null> {
  const content = text.trim();
  if (!wechatSpeechAllowed(content)) return Promise.resolve(null);
  const lang = speechLanguage(content, language);
  const key = `${lang}:${content}`;
  for (const [id, entry] of cache)
    if (entry.expires <= Date.now()) cache.delete(id);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.url);
  const api = loadPlugin();
  if (!api) return Promise.resolve(null);
  const ownerGeneration = generation;
  return new Promise((resolve) => {
    let settled = false;
    const done = (url: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(url);
    };
    // A slow plugin should not hold up the dictation.
    const timer = setTimeout(() => done(null), 6000);
    try {
      api.textToSpeech({
        lang,
        tts: true,
        content,
        success(result) {
          if (settled) return;
          if (ownerGeneration !== generation) return done(null);
          if (result.retcode === 0 && result.filename) {
            if (cache.size >= 300) cache.delete(cache.keys().next().value!);
            cache.set(key, {
              url: result.filename,
              expires: Math.min(
                Date.now() + 2.5 * 3_600_000,
                (Number(result.expired_time) || Infinity) * 1000 - 600_000,
              ),
            });
            done(result.filename);
          } else {
            pauseOnQuota(result.retcode);
            done(null);
          }
        },
        fail(result) {
          if (settled || ownerGeneration !== generation) return done(null);
          pauseOnQuota(result?.retcode);
          done(null);
        },
      });
    } catch {
      done(null);
    }
  });
}
/** Over quota (-40001): use the server for a minute before trying again. */
function pauseOnQuota(code?: number) {
  if (code === -40001) pausedUntil = Date.now() + 60_000;
}
