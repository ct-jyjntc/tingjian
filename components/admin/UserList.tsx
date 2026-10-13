"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import {
  actionLabels,
  adminApi,
  formatAgo,
  formatBytes,
  formatDuration,
  formatTime,
  shortId,
  stateLabels,
} from "./admin-client";
import styles from "./Admin.module.css";

type User = {
  id: string;
  createdAt: number;
  lastSeenAt: number;
  disabled: boolean;
  dailyLimit: number | null;
  limit: number;
  documents: number;
  history: number;
  bytes: number;
  used: number;
  calls: number;
};
type Job = {
  id: string;
  action: string;
  state: string;
  status: number | null;
  error: string;
  cost: number;
  refunded: boolean;
  createdAt: number;
  duration: number;
};
type Detail = User & {
  records: { kind: string; count: number; bytes: number; updatedAt: number }[];
  sessions: { createdAt: number; expiresAt: number }[];
  jobs: Job[];
};
const kindLabels: Record<string, string> = {
  history: "听写历史",
  draft: "当前清单",
  session: "当前听写进度",
  wrong: "错词本",
  settings: "朗读设置",
  profile: "头像昵称",
};

export default function UserList({
  onShowJobs,
}: {
  onShowJobs: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("seen");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; users: User[] } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(
        await adminApi("users", undefined, { q: query, sort, status, page }),
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [sort, status, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  return (
    <section>
      <header className={styles.header}>
        <div>
          <h1>用户</h1>
          <p>
            只显示账号元数据和用量，不显示学习内容。用户编号是随机生成的，不对应微信身份。
          </p>
        </div>
        <button onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? "spinning" : ""} />
          刷新
        </button>
      </header>
      <form
        className={styles.toolbar}
        onSubmit={(event) => {
          event.preventDefault();
          setPage(0);
          void load();
        }}
      >
        <label className={styles.search}>
          <Search size={15} aria-hidden="true" />
          <input
            placeholder="按用户编号开头搜索"
            value={query}
            onChange={(event) => setQuery(event.target.value.trim())}
            aria-label="按用户编号搜索"
          />
        </label>
        <select
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(0);
          }}
          aria-label="状态筛选"
        >
          <option value="all">全部用户</option>
          <option value="active">7 天内活跃</option>
          <option value="disabled">已停用</option>
        </select>
        <select
          value={sort}
          onChange={(event) => {
            setSort(event.target.value);
            setPage(0);
          }}
          aria-label="排序"
        >
          <option value="seen">最近活跃</option>
          <option value="created">注册时间</option>
          <option value="usage">今日用量</option>
          <option value="bytes">占用空间</option>
        </select>
        <button type="submit">搜索</button>
      </form>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {data && (
        <div className={styles.card}>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} ${styles.clickable}`}>
              <thead>
                <tr>
                  <th>用户</th>
                  <th>注册</th>
                  <th>最近活跃</th>
                  <th>听写历史</th>
                  <th>占用</th>
                  <th>今日用量</th>
                  <th>7 天调用</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((user) => (
                  <tr
                    key={user.id}
                    tabIndex={0}
                    onClick={() => setSelected(user.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") setSelected(user.id);
                    }}
                  >
                    <td>
                      <code>{shortId(user.id)}</code>
                    </td>
                    <td>{formatTime(user.createdAt)}</td>
                    <td>{formatAgo(user.lastSeenAt)}</td>
                    <td>{user.history}</td>
                    <td>{formatBytes(user.bytes)}</td>
                    <td>
                      {user.used} / {user.limit}
                      {user.dailyLimit != null && (
                        <span className={styles.tag}>自定义</span>
                      )}
                    </td>
                    <td>{user.calls}</td>
                    <td>
                      {user.disabled ? (
                        <span className={`${styles.tag} ${styles.tagBad}`}>
                          已停用
                        </span>
                      ) : (
                        <span className={styles.tag}>正常</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.users.length && (
            <p className={styles.empty}>没有符合条件的用户。</p>
          )}
          <Pager
            page={page}
            pages={pages}
            total={data.total}
            onPage={setPage}
          />
        </div>
      )}
      {selected && (
        <UserDrawer
          id={selected}
          onClose={() => setSelected("")}
          onChanged={() => void load()}
          onShowJobs={onShowJobs}
        />
      )}
    </section>
  );
}

export function Pager({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className={styles.pager}>
      <span>共 {total} 条</span>
      <button
        disabled={page <= 0}
        onClick={() => onPage(page - 1)}
        aria-label="上一页"
      >
        <ChevronLeft size={15} />
      </button>
      <span>
        {page + 1} / {pages}
      </span>
      <button
        disabled={page + 1 >= pages}
        onClick={() => onPage(page + 1)}
        aria-label="下一页"
      >
        <ChevronRight size={15} />
      </button>
    </div>
  );
}

function UserDrawer({
  id,
  onClose,
  onChanged,
  onShowJobs,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
  onShowJobs: (id: string) => void;
}) {
  const [user, setUser] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState("");
  async function load() {
    try {
      const detail = await adminApi<Detail>("user", undefined, { id });
      setUser(detail);
      setLimit(detail.dailyLimit == null ? "" : String(detail.dailyLimit));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    }
  }
  useEffect(() => {
    void load();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [id]);
  async function run(
    op: string,
    done: string,
    extra: Record<string, unknown> = {},
    confirmText = "",
  ) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await adminApi("user-action", { id, op, ...extra });
      setMessage(done);
      onChanged();
      if (op === "delete") onClose();
      else await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.overlay} onClick={onClose}>
      <aside
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-label="用户详情"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h2>
            用户 <code>{shortId(id)}</code>
          </h2>
          <button onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </header>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className={styles.success} role="status">
            {message}
          </p>
        )}
        {user && (
          <>
            <dl className={styles.facts}>
              <dt>完整编号</dt>
              <dd>
                <code>{user.id}</code>
              </dd>
              <dt>注册时间</dt>
              <dd>{formatTime(user.createdAt)}</dd>
              <dt>最近活跃</dt>
              <dd>
                {formatTime(user.lastSeenAt)}（{formatAgo(user.lastSeenAt)}）
              </dd>
              <dt>状态</dt>
              <dd>{user.disabled ? "已停用" : "正常"}</dd>
              <dt>今日用量</dt>
              <dd>
                {user.used} / {user.limit} 点
              </dd>
              <dt>登录设备</dt>
              <dd>{user.sessions.length} 个有效登录</dd>
            </dl>

            <h3>学习记录（只统计，不显示内容）</h3>
            {user.records.length ? (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>份数</th>
                    <th>大小</th>
                    <th>最近更新</th>
                  </tr>
                </thead>
                <tbody>
                  {user.records.map((doc) => (
                    <tr key={doc.kind}>
                      <td>{kindLabels[doc.kind] || doc.kind}</td>
                      <td>{doc.count}</td>
                      <td>{formatBytes(doc.bytes)}</td>
                      <td>{formatTime(doc.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className={styles.empty}>还没有学习记录。</p>
            )}

            <h3>
              最近 AI 调用
              <button
                className={styles.linkButton}
                onClick={() => onShowJobs(user.id)}
              >
                查看全部
              </button>
            </h3>
            {user.jobs.length ? (
              <ul className={styles.jobList}>
                {user.jobs.map((job) => (
                  <li key={job.id}>
                    <span>{formatTime(job.createdAt)}</span>
                    <strong>{actionLabels[job.action] || job.action}</strong>
                    <span className={job.state === "failed" ? styles.bad : ""}>
                      {stateLabels[job.state] || job.state}
                    </span>
                    <span>{formatDuration(job.duration)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>最近 30 天没有 AI 调用。</p>
            )}

            <h3>管理操作</h3>
            <div className={styles.limitRow}>
              <label>
                每日额度（留空用默认）
                <input
                  inputMode="numeric"
                  value={limit}
                  onChange={(event) =>
                    setLimit(event.target.value.replace(/\D/g, ""))
                  }
                  placeholder="默认"
                />
              </label>
              <button
                disabled={busy}
                onClick={() =>
                  void run("set-limit", "已更新每日额度", {
                    value: limit === "" ? null : Number(limit),
                  })
                }
              >
                保存额度
              </button>
            </div>
            <div className={styles.actions}>
              <button
                disabled={busy || !user.used}
                onClick={() =>
                  void run(
                    "reset-quota",
                    "已清零今日用量",
                    {},
                    "清零这个用户今天已用的额度？全站用量不变。",
                  )
                }
              >
                清零今日用量
              </button>
              <button
                disabled={busy || !user.sessions.length}
                onClick={() =>
                  void run(
                    "revoke",
                    "已让所有设备退出登录",
                    {},
                    "让这个用户的所有设备退出登录？用户可以重新登录。",
                  )
                }
              >
                强制退出登录
              </button>
              {user.disabled ? (
                <button
                  disabled={busy}
                  onClick={() => void run("enable", "已恢复账号")}
                >
                  恢复账号
                </button>
              ) : (
                <button
                  className={styles.dangerButton}
                  disabled={busy}
                  onClick={() =>
                    void run(
                      "disable",
                      "已停用账号",
                      {},
                      "停用后该用户会被退出登录且无法再登录，正在运行的 AI 任务会被取消。确定停用？",
                    )
                  }
                >
                  停用账号
                </button>
              )}
              <button
                className={styles.dangerButton}
                disabled={busy}
                onClick={() => {
                  const typed = window.prompt(
                    `删除后该用户的全部学习记录和登录都会被清除，无法恢复。\n请输入用户编号前 8 位 ${shortId(user.id)} 确认：`,
                  );
                  if (typed === null) return;
                  if (typed.trim() !== shortId(user.id)) {
                    setError("输入的编号不一致，没有删除");
                    return;
                  }
                  void run("delete", "已删除账号");
                }}
              >
                删除账号和数据
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
