export class AdminError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export const UNAUTHORIZED_EVENT = "tingjian:admin-unauthorized";

/** GET without data, POST with it; the session cookie rides along. */
export async function adminApi<T = any>(
  action: string,
  data?: unknown,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {}))
    if (value !== undefined && value !== "") search.set(key, String(value));
  const response = await fetch(
    `/api/admin/${action}${search.size ? `?${search}` : ""}`,
    {
      method: data === undefined ? "GET" : "POST",
      headers:
        data === undefined
          ? undefined
          : { "Content-Type": "application/json", "X-Admin": "1" },
      body: data === undefined ? undefined : JSON.stringify(data),
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok) {
    let message = "请求失败，请稍后重试";
    try {
      const body = await response.json();
      if (typeof body.error === "string") message = body.error;
    } catch {}
    if (response.status === 401 && action !== "login")
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new AdminError(message, response.status);
  }
  return (
    response.headers.get("content-type")?.includes("json")
      ? response.json()
      : response.blob()
  ) as Promise<T>;
}

export const actionLabels: Record<string, string> = {
  tts: "朗读",
  asr: "转写",
  ocr: "识别照片",
  "session-agent": "理解指令",
  agent: "整理",
  grade: "批改",
  explain: "讲解",
};
export const stateLabels: Record<string, string> = {
  done: "成功",
  failed: "失败",
  cancelled: "取消",
};

export function formatTime(time: number) {
  if (!time) return "—";
  return new Date(time).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function formatAgo(time: number, now = Date.now()) {
  if (!time) return "从未";
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}
export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
export function formatDuration(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`;
}
export const shortId = (id: string) => id.slice(0, 8);
