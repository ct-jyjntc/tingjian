"use client";
import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import {
  actionLabels,
  adminApi,
  formatDuration,
  formatTime,
  shortId,
  stateLabels,
} from "./admin-client";
import { Pager } from "./UserList";
import styles from "./Admin.module.css";

type Job = {
  id: string;
  userId: string;
  action: string;
  state: string;
  status: number | null;
  error: string;
  cost: number;
  refunded: boolean;
  createdAt: number;
  duration: number;
};

export default function JobLog({
  user,
  onUserChange,
}: {
  user: string;
  onUserChange: (id: string) => void;
}) {
  const [action, setAction] = useState("");
  const [state, setState] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{
    total: number;
    jobs: Job[];
    retentionDays: number;
  } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await adminApi("jobs", undefined, { action, state, user, page }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [action, state, user, page]);
  return (
    <section>
      <header className={styles.header}>
        <div>
          <h1>AI 调用记录</h1>
          <p>
            每次调用的功能、耗时、扣点和结果，不含内容。保留{" "}
            {data?.retentionDays ?? 30} 天。
          </p>
        </div>
        <button onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? "spinning" : ""} />
          刷新
        </button>
      </header>
      <div className={styles.toolbar}>
        <select
          value={action}
          onChange={(event) => {
            setAction(event.target.value);
            setPage(0);
          }}
          aria-label="功能筛选"
        >
          <option value="">全部功能</option>
          {Object.entries(actionLabels).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select
          value={state}
          onChange={(event) => {
            setState(event.target.value);
            setPage(0);
          }}
          aria-label="结果筛选"
        >
          <option value="">全部结果</option>
          <option value="done">成功</option>
          <option value="failed">失败</option>
          <option value="cancelled">取消</option>
        </select>
        {user && (
          <span className={styles.filterChip}>
            用户 <code>{shortId(user)}</code>
            <button
              aria-label="清除用户筛选"
              onClick={() => {
                onUserChange("");
                setPage(0);
              }}
            >
              <X size={13} />
            </button>
          </span>
        )}
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {data && (
        <div className={styles.card}>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>用户</th>
                  <th>功能</th>
                  <th>结果</th>
                  <th>耗时</th>
                  <th>扣点</th>
                  <th>原因</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.map((job) => (
                  <tr key={job.id}>
                    <td>{formatTime(job.createdAt)}</td>
                    <td>
                      <button
                        className={styles.linkButton}
                        onClick={() => {
                          onUserChange(job.userId);
                          setPage(0);
                        }}
                      >
                        <code>{shortId(job.userId)}</code>
                      </button>
                    </td>
                    <td>{actionLabels[job.action] || job.action}</td>
                    <td className={job.state === "failed" ? styles.bad : ""}>
                      {stateLabels[job.state] || job.state}
                      {job.status ? ` (${job.status})` : ""}
                    </td>
                    <td>{formatDuration(job.duration)}</td>
                    <td>
                      {job.refunded ? (
                        <span className={styles.muted}>已退 {job.cost}</span>
                      ) : (
                        job.cost
                      )}
                    </td>
                    <td className={styles.reason}>{job.error || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.jobs.length && <p className={styles.empty}>没有记录。</p>}
          <Pager
            page={page}
            pages={Math.max(1, Math.ceil(data.total / 50))}
            total={data.total}
            onPage={setPage}
          />
        </div>
      )}
    </section>
  );
}
