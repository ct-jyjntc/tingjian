"use client";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminApi, formatBytes, formatTime } from "./admin-client";
import styles from "./Admin.module.css";

type System = {
  version: string;
  node: string;
  uptime: number;
  memory: { rss: number; heap: number };
  databaseBytes: number;
  aiRevision: string;
  checks: {
    miniConfigured: boolean;
    trustProxy: boolean;
    accessToken: boolean;
    privacyVersion: string;
  };
  queue: { pending: number; running: number; cached: number };
};
type Health = Record<
  string,
  {
    state?: string;
    label?: string;
    model?: string;
    provider?: string;
    checkedAt?: string;
  }
>;
type Session = {
  id: string;
  current: boolean;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  ip: string;
  agent: string;
};
type Audit = {
  id: number;
  at: number;
  action: string;
  target: string;
  detail: string;
  ip: string;
};
const serviceLabels: Record<string, string> = {
  LLM: "大模型",
  VISION: "图片识别",
  ASR: "语音识别",
  HANDWRITING: "手写识别",
  TTS: "朗读",
};
const auditLabels: Record<string, string> = {
  login: "登录后台",
  "login-failed": "登录失败",
  settings: "修改额度与开关",
  "ai-settings": "修改模型配置",
  "sessions-revoke": "退出其他后台登录",
  "user:disable": "停用用户",
  "user:enable": "恢复用户",
  "user:revoke": "强制用户退出",
  "user:reset-quota": "清零用户今日用量",
  "user:set-limit": "设置用户额度",
  "user:delete": "删除用户",
  "provider-save": "保存 AI 提供商",
  "provider-delete": "删除 AI 提供商",
  "provider-activate": "切换 AI 提供商",
  "provider-tencent": "改用腾讯云",
  "tts-backend": "切换朗读服务",
};
const uptime = (seconds: number) =>
  seconds < 3600
    ? `${Math.round(seconds / 60)} 分钟`
    : seconds < 86400
      ? `${(seconds / 3600).toFixed(1)} 小时`
      : `${(seconds / 86400).toFixed(1)} 天`;

export default function SystemPanel() {
  const [system, setSystem] = useState<System | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    setError("");
    try {
      const [nextSystem, nextSessions, nextAudit] = await Promise.all([
        adminApi<System>("system"),
        adminApi<Session[]>("sessions"),
        adminApi<Audit[]>("audit"),
      ]);
      setSystem(nextSystem);
      setSessions(nextSessions);
      setAudit(nextAudit);
      setHealth(await adminApi<Health>("health").catch(() => null));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const checks = system
    ? [
        [
          system.checks.miniConfigured,
          "小程序登录配置完整（AppID、密钥、运营者信息）",
        ],
        [system.checks.trustProxy, "按 IP 限流已开启（MINI_TRUST_PROXY=1）"],
        [system.checks.accessToken, "Web 版访问口令已设置（至少 24 位）"],
      ]
    : [];
  return (
    <section>
      <header className={styles.header}>
        <div>
          <h1>系统与安全</h1>
          <p>服务状态、运行信息、后台登录和操作记录。</p>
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
      <div className={styles.grid2}>
        <div className={styles.card}>
          <h2>AI 服务</h2>
          {health ? (
            <ul className={styles.health}>
              {Object.entries(serviceLabels).map(([key, label]) => {
                const item = health[key] || {};
                const ok = item.state !== "missing" && item.state !== "error";
                return (
                  <li key={key}>
                    <span
                      className={ok ? styles.dotOk : styles.dotBad}
                      aria-hidden="true"
                    />
                    <strong>{label}</strong>
                    <span>{item.label || item.state || "未知"}</span>
                    {item.model && <small>{item.model}</small>}
                    {item.checkedAt && (
                      <small>
                        检查于 {formatTime(Date.parse(item.checkedAt))}
                      </small>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.empty}>服务状态读取失败。</p>
          )}
          <p className={styles.muted}>
            「已配置」只表示参数齐全；有用户调用后会显示最近一次成功或失败。
          </p>
        </div>
        {system && (
          <div className={styles.card}>
            <h2>运行信息</h2>
            <dl className={styles.facts}>
              <dt>版本</dt>
              <dd>{system.version}</dd>
              <dt>Node.js</dt>
              <dd>{system.node}</dd>
              <dt>已运行</dt>
              <dd>{uptime(system.uptime)}</dd>
              <dt>内存</dt>
              <dd>
                {formatBytes(system.memory.rss)}（堆{" "}
                {formatBytes(system.memory.heap)}）
              </dd>
              <dt>数据库</dt>
              <dd>{formatBytes(system.databaseBytes)}</dd>
              <dt>任务队列</dt>
              <dd>
                运行 {system.queue.running} · 等待 {system.queue.pending} ·
                结果缓存 {system.queue.cached}
              </dd>
              <dt>隐私说明版本</dt>
              <dd>{system.checks.privacyVersion}</dd>
            </dl>
            <h3>配置检查</h3>
            <ul className={styles.checks}>
              {checks.map(([ok, label]) => (
                <li key={String(label)} className={ok ? "" : styles.bad}>
                  {ok ? "✓" : "✗"} {label}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className={styles.card}>
        <h2>
          后台登录
          {sessions.length > 1 && (
            <button
              className={styles.linkButton}
              onClick={async () => {
                if (!window.confirm("让除当前浏览器外的所有后台登录失效？"))
                  return;
                await adminApi("sessions-revoke", {});
                await load();
              }}
            >
              退出其他登录
            </button>
          )}
        </h2>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>登录时间</th>
                <th>最近使用</th>
                <th>IP</th>
                <th>浏览器</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((session) => (
                <tr key={session.id}>
                  <td>
                    {formatTime(session.createdAt)}
                    {session.current && (
                      <span className={styles.tag}>当前</span>
                    )}
                  </td>
                  <td>{formatTime(session.lastSeenAt)}</td>
                  <td>{session.ip}</td>
                  <td className={styles.reason}>{session.agent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.muted}>
          登录 12 小时后过期，闲置 2 小时自动退出。
        </p>
      </div>

      <div className={styles.card}>
        <h2>操作记录</h2>
        {audit.length ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作</th>
                  <th>对象</th>
                  <th>详情</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((item) => (
                  <tr key={item.id}>
                    <td>{formatTime(item.at)}</td>
                    <td
                      className={
                        item.action === "login-failed" ? styles.bad : ""
                      }
                    >
                      {auditLabels[item.action] || item.action}
                    </td>
                    <td>
                      <code>{item.target.slice(0, 8) || "—"}</code>
                    </td>
                    <td className={styles.reason}>{item.detail || "—"}</td>
                    <td>{item.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.empty}>还没有操作记录。</p>
        )}
        <p className={styles.muted}>保留 180 天。</p>
      </div>
    </section>
  );
}
