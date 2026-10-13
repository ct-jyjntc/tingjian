"use client";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  actionLabels,
  adminApi,
  formatBytes,
  formatDuration,
} from "./admin-client";
import styles from "./Admin.module.css";

type Day = {
  day: string;
  calls: number;
  failed: number;
  credits: number;
  users: number;
  signups: number;
};
type OverviewData = {
  users: Record<
    | "total"
    | "newToday"
    | "newWeek"
    | "activeToday"
    | "activeWeek"
    | "disabled",
    number
  >;
  credits: { used: number; limit: number; day: string };
  limits: { user: number; newUser: number; global: number };
  documents: { count: number; bytes: number };
  actions: {
    action: string;
    calls: number;
    failed: number;
    cancelled: number;
    credits: number;
    duration: number;
  }[];
  series: Day[];
  queue: { pending: number; running: number; cached: number };
};
type Health = Record<
  string,
  { state?: string; label?: string; model?: string; provider?: string }
>;
const serviceLabels: Record<string, string> = {
  LLM: "大模型",
  VISION: "图片识别",
  ASR: "语音识别",
  HANDWRITING: "手写识别",
  TTS: "朗读",
};

export default function Overview({
  onOpen,
}: {
  onOpen: (tab: "users" | "jobs" | "system") => void;
}) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await adminApi("overview"));
      setHealth(await adminApi("health").catch(() => null));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  const creditRatio = data
    ? Math.min(1, data.credits.used / Math.max(1, data.credits.limit))
    : 0;
  const todayCalls = data?.actions.reduce((sum, a) => sum + a.calls, 0) || 0;
  const todayFailed = data?.actions.reduce((sum, a) => sum + a.failed, 0) || 0;
  return (
    <section>
      <header className={styles.header}>
        <div>
          <h1>概览</h1>
          <p>今天按北京时间计算{data ? `（${data.credits.day}）` : ""}。</p>
        </div>
        <button onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? "spinning" : ""} />
          刷新
        </button>
      </header>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <div className={styles.stats}>
            <button className={styles.stat} onClick={() => onOpen("users")}>
              <span>用户总数</span>
              <strong>{data.users.total}</strong>
              <small>
                今日新增 {data.users.newToday} · 7 天 {data.users.newWeek}
              </small>
            </button>
            <button className={styles.stat} onClick={() => onOpen("users")}>
              <span>今日活跃</span>
              <strong>{data.users.activeToday}</strong>
              <small>7 天活跃 {data.users.activeWeek}</small>
            </button>
            <button className={styles.stat} onClick={() => onOpen("jobs")}>
              <span>今日 AI 调用</span>
              <strong>{todayCalls}</strong>
              <small
                className={
                  todayCalls && todayFailed / todayCalls > 0.1 ? styles.bad : ""
                }
              >
                失败 {todayFailed}
                {todayCalls
                  ? `（${Math.round((todayFailed / todayCalls) * 100)}%）`
                  : ""}
              </small>
            </button>
            <div className={styles.stat}>
              <span>全站今日额度</span>
              <strong>
                {data.credits.used}
                <em> / {data.credits.limit}</em>
              </strong>
              <div
                className={styles.meter}
                role="meter"
                aria-valuenow={data.credits.used}
                aria-valuemax={data.credits.limit}
                aria-label="全站额度用量"
              >
                <span
                  className={creditRatio > 0.8 ? styles.meterHot : ""}
                  style={{ width: `${creditRatio * 100}%` }}
                />
              </div>
            </div>
            <div className={styles.stat}>
              <span>学习记录</span>
              <strong>{data.documents.count}</strong>
              <small>共 {formatBytes(data.documents.bytes)}</small>
            </div>
            <div className={styles.stat}>
              <span>任务队列</span>
              <strong>{data.queue.running + data.queue.pending}</strong>
              <small>
                运行 {data.queue.running} · 等待 {data.queue.pending}
              </small>
            </div>
          </div>

          <div className={styles.card}>
            <h2>近 14 天</h2>
            <Chart series={data.series} />
          </div>

          <div className={styles.grid2}>
            <div className={styles.card}>
              <h2>今日各功能</h2>
              {data.actions.length ? (
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>功能</th>
                      <th>调用</th>
                      <th>失败率</th>
                      <th>平均耗时</th>
                      <th>扣点</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.actions.map((a) => (
                      <tr key={a.action}>
                        <td>{actionLabels[a.action] || a.action}</td>
                        <td>{a.calls}</td>
                        <td
                          className={
                            a.calls && a.failed / a.calls > 0.1
                              ? styles.bad
                              : ""
                          }
                        >
                          {a.calls ? Math.round((a.failed / a.calls) * 100) : 0}
                          %
                        </td>
                        <td>{formatDuration(a.duration)}</td>
                        <td>{a.credits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className={styles.empty}>今天还没有 AI 调用。</p>
              )}
            </div>
            <div className={styles.card}>
              <h2>
                服务状态
                <button
                  className={styles.linkButton}
                  onClick={() => onOpen("system")}
                >
                  详情
                </button>
              </h2>
              {health ? (
                <ul className={styles.health}>
                  {Object.entries(serviceLabels).map(([key, label]) => {
                    const item = health[key] || {};
                    const ok =
                      item.state !== "missing" && item.state !== "error";
                    return (
                      <li key={key}>
                        <span
                          className={ok ? styles.dotOk : styles.dotBad}
                          aria-hidden="true"
                        />
                        <strong>{label}</strong>
                        <span>{item.label || item.state || "未知"}</span>
                        {item.model && <small>{item.model}</small>}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={styles.empty}>服务状态读取失败。</p>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function Chart({ series }: { series: Day[] }) {
  const max = Math.max(1, ...series.map((day) => day.calls));
  const width = 700,
    height = 180,
    gap = 6,
    bar = (width - gap * (series.length - 1)) / series.length;
  return (
    <div className={styles.chart}>
      <svg
        viewBox={`0 0 ${width} ${height + 24}`}
        role="img"
        aria-label="近 14 天 AI 调用次数，红色为失败"
      >
        {series.map((day, index) => {
          const x = index * (bar + gap),
            total = (day.calls / max) * height,
            failed = (day.failed / max) * height;
          return (
            <g key={day.day}>
              <title>
                {`${day.day}：调用 ${day.calls}，失败 ${day.failed}，扣点 ${day.credits}，使用人数 ${day.users}，新用户 ${day.signups}`}
              </title>
              <rect
                x={x}
                y={height - total}
                width={bar}
                height={Math.max(total, day.calls ? 2 : 0)}
                rx={3}
                className={styles.barOk}
              />
              <rect
                x={x}
                y={height - failed}
                width={bar}
                height={failed}
                rx={3}
                className={styles.barBad}
              />
              <text
                x={x + bar / 2}
                y={height + 18}
                textAnchor="middle"
                className={styles.axis}
              >
                {day.day.slice(5).replace("-", "/")}
              </text>
            </g>
          );
        })}
      </svg>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>日期</th>
            <th>调用</th>
            <th>失败</th>
            <th>扣点</th>
            <th>使用人数</th>
            <th>新用户</th>
          </tr>
        </thead>
        <tbody>
          {[...series]
            .reverse()
            .slice(0, 7)
            .map((day) => (
              <tr key={day.day}>
                <td>{day.day.slice(5)}</td>
                <td>{day.calls}</td>
                <td>{day.failed}</td>
                <td>{day.credits}</td>
                <td>{day.users}</td>
                <td>{day.signups}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
