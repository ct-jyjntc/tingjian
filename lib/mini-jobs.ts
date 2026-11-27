import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { acquireAISlot } from "./api-http";
import { ServiceError } from "./server";
import { runAIAction } from "./ai-actions-server";
import { withAISettings } from "./ai-settings-server";
import { miniPayload, requireMiniProcessors } from "./mini-privacy";

import type { JobRecord } from "./mini-store";
import { defaultCosts, type MiniAction } from "./runtime-settings";

export const aiCosts = defaultCosts;
export type { MiniAction };
type Job = {
  id: string;
  userId: string;
  requestId: string;
  fingerprint: string;
  action: MiniAction;
  state: "pending" | "running" | "done" | "failed" | "cancelled";
  createdAt: number;
  finishedAt?: number;
  controller: AbortController;
  result?: unknown;
  audio?: Uint8Array;
  error?: string;
  status?: number;
  run: () => Promise<void>;
  refund: () => void;
};
type Execute = (
  action: MiniAction,
  payload: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<Response>;

// Failures the user did not cause get their credits back: service errors,
// upstream throttling, timeouts, full result cache and cancellation.
const refundable = (status: number | undefined) =>
  status === undefined || status >= 500 || status === 429 || status === 499;
// Operator-facing details (missing configuration, provider error codes) stay
// in the server log; the mini program only sees a general message.
const internal =
  /配置|安装|命令|FFmpeg|腾讯云|鉴权|SecretId|SecretKey|控制台|子账号|资源包|开通|_PROVIDER|_API|_BASE|_MODEL|（[A-Za-z0-9._]+）/;
export function publicJobError(status: number, message: string) {
  if (status < 500 || !internal.test(message)) return message;
  console.error(`[mini] job failed (${status}): ${message}`);
  return status === 504
    ? "任务超时，请稍后重试"
    : "AI 服务暂时不可用，请稍后重试";
}

// Pollable jobs avoid WeChat request timeouts while the model thinks. Jobs are
// private, temporary memory; durable learning records are stored separately.
export class MiniJobs {
  private entries = new Map<string, Job>();
  constructor(
    private execute: Execute = (action, payload, signal) =>
      withAISettings(() => {
        // Recheck in the exact settings snapshot used for execution: an admin
        // can change providers after submission but before this job starts.
        requireMiniProcessors(action);
        return runAIAction(action, miniPayload(action, payload), signal);
      }),
  ) {}
  create(
    userId: string,
    requestId: string,
    action: MiniAction,
    payload: Record<string, unknown>,
    reserve: () => unknown,
    refund: () => void = () => {},
    settle: (record: Omit<JobRecord, "cost">) => void = () => {},
  ) {
    const now = Date.now();
    for (const [id, job] of this.entries)
      if (job.finishedAt && now - job.finishedAt > 5 * 60_000)
        this.entries.delete(id);
    const fingerprint = createHash("sha256")
      .update(action)
      .update("\0")
      .update(JSON.stringify(payload))
      .digest("hex");
    const previous = [...this.entries.values()].find(
      (j) => j.userId === userId && j.requestId === requestId,
    );
    if (previous) {
      // A retried submission is the same job; a reused ID for different work is a client bug.
      if (previous.fingerprint !== fingerprint)
        throw new ServiceError(409, "请求编号重复，请重新发起");
      return { id: previous.id, run: async () => {} };
    }
    const owned = [...this.entries.values()].filter((j) => j.userId === userId);
    if (owned.filter((j) => !j.finishedAt).length >= 2)
      throw new ServiceError(429, "请先等待或取消当前任务");
    for (const old of owned
      .filter((j) => j.finishedAt)
      .slice(0, Math.max(0, owned.length - 3)))
      this.entries.delete(old.id);
    if (this.entries.size >= 64) {
      const completed = [...this.entries.values()]
        .filter((j) => j.finishedAt)
        .sort((a, b) => a.finishedAt! - b.finishedAt!)[0];
      if (completed) this.entries.delete(completed.id);
      else throw new ServiceError(429, "服务繁忙，请稍后重试");
    }
    const release = acquireAISlot(userId);
    try {
      reserve();
    } catch (error) {
      release();
      throw error;
    }
    const controller = new AbortController();
    let refunded = false;
    let failure: string | null = null;
    const job: Job = {
      id: randomUUID(),
      userId,
      requestId,
      fingerprint,
      action,
      state: "pending",
      createdAt: now,
      controller,
      refund: () => {
        if (refunded) return;
        refunded = true;
        try {
          refund();
        } catch (error) {
          console.error("[mini] credit refund failed", error);
        }
      },
      run: async () => {
        if (job.state !== "pending" && job.state !== "cancelled") return;
        try {
          if (controller.signal.aborted) {
            job.refund();
            return;
          }
          job.state = "running";
          const signal = AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(180_000),
          ]);
          const response = await this.execute(action, payload, signal);
          if (signal.aborted) {
            if (!controller.signal.aborted)
              throw new ServiceError(504, "任务超时，请稍后重试");
            job.refund();
            return;
          }
          if (!response.ok) throw new ServiceError(502, "AI 服务暂时不可用");
          if (action === "tts")
            job.audio = new Uint8Array(await response.arrayBuffer());
          else job.result = await response.json();
          if (
            (job.audio?.byteLength || JSON.stringify(job.result || {}).length) >
            8_000_000
          )
            throw new ServiceError(
              413,
              "服务返回内容过大，请缩小这次练习的范围",
            );
          this.trimMemory(job.id);
          if (!controller.signal.aborted) job.state = "done";
          else {
            job.audio = undefined;
            job.result = undefined;
            job.refund();
          }
        } catch (error) {
          // Input is validated before credits are reserved, so a schema error
          // here means the model returned something unusable.
          const status = error instanceof ServiceError ? error.status : 502;
          // The operator log keeps the full reason; the user sees publicJobError.
          failure =
            error instanceof ServiceError
              ? error.message
              : error instanceof z.ZodError
                ? "模型结果不符合要求"
                : // Raw messages can quote model output; keep only the type.
                  `内部错误（${error instanceof Error ? error.name : "unknown"}）`;
          if (!controller.signal.aborted) {
            job.state = "failed";
            job.status = status;
            job.error =
              error instanceof ServiceError
                ? publicJobError(status, error.message)
                : error instanceof z.ZodError
                  ? "模型结果不符合要求，请重试"
                  : "服务未完成，请稍后重试";
          }
          if (controller.signal.aborted || refundable(status)) job.refund();
          job.audio = undefined;
          job.result = undefined;
        } finally {
          payload = {};
          job.finishedAt = Date.now();
          try {
            settle({
              id: job.id,
              userId,
              action,
              state: controller.signal.aborted ? "cancelled" : job.state,
              status: job.status ?? null,
              error: failure,
              refunded,
              createdAt: job.createdAt,
              finishedAt: job.finishedAt,
            });
          } catch (error) {
            console.error("[mini] job log failed", error);
          }
          const timer = setTimeout(
            () => this.entries.delete(job.id),
            5 * 60_000,
          );
          timer.unref();
          release();
        }
      },
    };
    this.entries.set(job.id, job);
    return { id: job.id, run: job.run };
  }
  private trimMemory(currentId: string) {
    const size = () =>
      [...this.entries.values()].reduce(
        (total, job) =>
          total +
          (job.audio?.byteLength ||
            JSON.stringify(job.result || {}).length * 2),
        0,
      );
    for (const job of [...this.entries.values()]
      .filter((job) => job.id !== currentId && job.finishedAt)
      .sort((a, b) => a.finishedAt! - b.finishedAt!)) {
      if (size() <= 64 * 1024 * 1024) return;
      this.entries.delete(job.id);
    }
    if (size() > 64 * 1024 * 1024)
      throw new ServiceError(503, "服务结果缓存已满，请稍后重试");
  }
  private owned(userId: string, id: string) {
    const job = this.entries.get(id);
    if (
      !job ||
      job.userId !== userId ||
      (job.finishedAt && Date.now() - job.finishedAt > 5 * 60_000)
    )
      throw new ServiceError(404, "任务已失效，请重新发起");
    return job;
  }
  read(userId: string, id: string) {
    const job = this.owned(userId, id);
    return {
      id,
      state: job.state,
      result: job.result,
      audio: Boolean(job.audio),
      error: job.error,
      status: job.status,
    };
  }
  audio(userId: string, id: string) {
    const job = this.owned(userId, id);
    if (job.state !== "done" || !job.audio)
      throw new ServiceError(409, "音频尚未生成");
    return job.audio;
  }
  cancel(userId: string, id: string) {
    const job = this.owned(userId, id);
    // Cancelling before it runs gives the credits back at once; a running job
    // refunds when execution observes the abort.
    if (job.state === "pending") job.refund();
    job.controller.abort();
    job.state = "cancelled";
    job.result = undefined;
    job.audio = undefined;
    if (!job.finishedAt) job.finishedAt = Date.now();
  }
  /** In-memory queue state for the admin console. */
  stats() {
    const jobs = [...this.entries.values()];
    return {
      pending: jobs.filter((job) => job.state === "pending").length,
      running: jobs.filter((job) => job.state === "running").length,
      cached: jobs.filter((job) => job.finishedAt).length,
    };
  }
  deleteUser(userId: string) {
    for (const [id, job] of this.entries)
      if (job.userId === userId) {
        this.cancel(userId, id);
        this.entries.delete(id);
      }
  }
}
const registry = globalThis as typeof globalThis & {
  __tingjianMiniJobs?: MiniJobs;
};
export const miniJobs = () => (registry.__tingjianMiniJobs ||= new MiniJobs());
