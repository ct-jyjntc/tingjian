import "server-only";
import { statSync } from "node:fs";
import { chinaDay, JOB_LOG_DAYS, type MiniStore } from "./mini-store";
import { dailyLimits, userDailyLimit } from "./mini-auth";
import { miniActions } from "./runtime-settings";

// Statistics and metadata only: the console never reads document contents.
const DAY = 86_400_000;
const chinaMidnight = (now: number) =>
  Date.parse(`${chinaDay(now)}T00:00:00+08:00`);
const num = (value: unknown) => Number(value || 0);

export function overview(store: MiniStore, now = Date.now()) {
  const db = store.db,
    today = chinaMidnight(now),
    week = today - 6 * DAY;
  const one = (sql: string, ...args: (string | number)[]) =>
    db.prepare(sql).get(...args) || {};
  const users = one(
    `SELECT COUNT(*) AS total,
      SUM(created_at>=?) AS newToday, SUM(created_at>=?) AS newWeek,
      SUM(COALESCE(last_seen_at,0)>=?) AS activeToday,
      SUM(COALESCE(last_seen_at,0)>=?) AS activeWeek,
      SUM(disabled) AS disabled FROM mini_users`,
    today,
    week,
    today,
    week,
  );
  const documents = one(
    "SELECT COUNT(*) AS count, COALESCE(SUM(bytes),0) AS bytes FROM mini_documents",
  );
  const limits = dailyLimits();
  const used = num(
    one(
      "SELECT used FROM mini_budgets WHERE identity='global' AND day=?",
      chinaDay(now),
    ).used,
  );
  const actions = db
    .prepare(
      `SELECT action, COUNT(*) AS calls, SUM(state='failed') AS failed,
        SUM(state='cancelled') AS cancelled,
        SUM(CASE WHEN refunded=0 THEN cost ELSE 0 END) AS credits,
        AVG(finished_at-created_at) AS duration
      FROM mini_job_log WHERE created_at>=? GROUP BY action`,
    )
    .all(today)
    .map((row) => ({
      action: String(row.action),
      calls: num(row.calls),
      failed: num(row.failed),
      cancelled: num(row.cancelled),
      credits: num(row.credits),
      duration: Math.round(num(row.duration)),
    }));
  const start = today - 13 * DAY;
  const series = new Map<string, Record<string, number>>();
  for (let day = start; day <= today; day += DAY)
    series.set(chinaDay(day), {
      calls: 0,
      failed: 0,
      credits: 0,
      users: 0,
      signups: 0,
    });
  for (const row of db
    .prepare(
      `SELECT date((created_at/1000)+28800,'unixepoch') AS day, COUNT(*) AS calls,
        SUM(state='failed') AS failed,
        SUM(CASE WHEN refunded=0 THEN cost ELSE 0 END) AS credits,
        COUNT(DISTINCT user_id) AS users
      FROM mini_job_log WHERE created_at>=? GROUP BY day`,
    )
    .all(start)) {
    const entry = series.get(String(row.day));
    if (entry)
      Object.assign(entry, {
        calls: num(row.calls),
        failed: num(row.failed),
        credits: num(row.credits),
        users: num(row.users),
      });
  }
  for (const row of db
    .prepare(
      `SELECT date((created_at/1000)+28800,'unixepoch') AS day, COUNT(*) AS n
      FROM mini_users WHERE created_at>=? GROUP BY day`,
    )
    .all(start)) {
    const entry = series.get(String(row.day));
    if (entry) entry.signups = num(row.n);
  }
  return {
    users: {
      total: num(users.total),
      newToday: num(users.newToday),
      newWeek: num(users.newWeek),
      activeToday: num(users.activeToday),
      activeWeek: num(users.activeWeek),
      disabled: num(users.disabled),
    },
    credits: { used, limit: limits.global, day: chinaDay(now) },
    limits,
    documents: { count: num(documents.count), bytes: num(documents.bytes) },
    actions,
    series: [...series].map(([day, values]) => ({ day, ...values })),
  };
}

const sorts = {
  seen: "COALESCE(u.last_seen_at,0) DESC",
  created: "u.created_at DESC",
  bytes: "bytes DESC",
  usage: "used DESC",
} as const;
export type UserSort = keyof typeof sorts;
export function listUsers(
  store: MiniStore,
  { query = "", sort = "seen" as UserSort, page = 0, status = "all" },
  now = Date.now(),
) {
  const filters = ["u.id LIKE ?"],
    args: (string | number)[] = [`${query.replace(/[%_]/g, "")}%`];
  if (status === "disabled") filters.push("u.disabled=1");
  if (status === "active")
    (filters.push("COALESCE(u.last_seen_at,0)>=?"), args.push(now - 7 * DAY));
  const where = filters.join(" AND ");
  const total = num(
    store.db
      .prepare(`SELECT COUNT(*) AS n FROM mini_users u WHERE ${where}`)
      .get(...args)?.n,
  );
  const limits = dailyLimits();
  const rows = store.db
    .prepare(
      `SELECT u.id,u.created_at,u.last_seen_at,u.disabled,u.daily_limit,
        (SELECT COUNT(*) FROM mini_documents d WHERE d.user_id=u.id) AS documents,
        (SELECT COUNT(*) FROM mini_documents d WHERE d.user_id=u.id AND d.key LIKE 'history:%') AS history,
        (SELECT COALESCE(SUM(bytes),0) FROM mini_documents d WHERE d.user_id=u.id) AS bytes,
        COALESCE((SELECT used FROM mini_budgets b WHERE b.identity=u.identity AND b.day=?),0) AS used,
        (SELECT COUNT(*) FROM mini_job_log j WHERE j.user_id=u.id AND j.created_at>=?) AS calls
      FROM mini_users u WHERE ${where} ORDER BY ${sorts[sort] || sorts.seen}, u.id LIMIT 50 OFFSET ?`,
    )
    .all(chinaDay(now), now - 7 * DAY, ...args, Math.max(0, page) * 50);
  return {
    total,
    page,
    users: rows.map((row) => ({
      id: String(row.id),
      createdAt: num(row.created_at),
      lastSeenAt: num(row.last_seen_at),
      disabled: Boolean(row.disabled),
      dailyLimit: row.daily_limit == null ? null : num(row.daily_limit),
      limit: userDailyLimit(
        num(row.created_at),
        now,
        row.daily_limit == null ? null : num(row.daily_limit),
        limits,
      ),
      documents: num(row.documents),
      history: num(row.history),
      bytes: num(row.bytes),
      used: num(row.used),
      calls: num(row.calls),
    })),
  };
}

export function userDetail(store: MiniStore, id: string, now = Date.now()) {
  const summary = listUsers(store, { query: id }, now).users.find(
    (user) => user.id === id,
  );
  if (!summary) return null;
  const db = store.db;
  const documents = db
    .prepare(
      `SELECT CASE WHEN key LIKE 'history:%' THEN 'history' ELSE key END AS kind,
        COUNT(*) AS count, SUM(bytes) AS bytes, MAX(updated_at) AS updatedAt
      FROM mini_documents WHERE user_id=? GROUP BY kind ORDER BY kind`,
    )
    .all(id)
    .map((row) => ({
      kind: String(row.kind),
      count: num(row.count),
      bytes: num(row.bytes),
      updatedAt: num(row.updatedAt),
    }));
  const sessions = db
    .prepare(
      "SELECT created_at,expires_at FROM mini_sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC",
    )
    .all(id, now)
    .map((row) => ({
      createdAt: num(row.created_at),
      expiresAt: num(row.expires_at),
    }));
  return {
    ...summary,
    records: documents,
    sessions,
    jobs: listJobs(store, { user: id }).jobs.slice(0, 20),
  };
}

export function listJobs(
  store: MiniStore,
  { action = "", state = "", user = "", page = 0 },
) {
  const filters: string[] = [],
    args: (string | number)[] = [];
  if ((miniActions as string[]).includes(action))
    (filters.push("action=?"), args.push(action));
  if (["done", "failed", "cancelled"].includes(state))
    (filters.push("state=?"), args.push(state));
  if (user) (filters.push("user_id=?"), args.push(user));
  const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  const total = num(
    store.db
      .prepare(`SELECT COUNT(*) AS n FROM mini_job_log ${where}`)
      .get(...args)?.n,
  );
  const jobs = store.db
    .prepare(
      `SELECT * FROM mini_job_log ${where} ORDER BY created_at DESC LIMIT 50 OFFSET ?`,
    )
    .all(...args, Math.max(0, page) * 50)
    .map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      action: String(row.action),
      state: String(row.state),
      status: row.status == null ? null : num(row.status),
      error: row.error == null ? "" : String(row.error),
      cost: num(row.cost),
      refunded: Boolean(row.refunded),
      createdAt: num(row.created_at),
      duration: num(row.finished_at) - num(row.created_at),
    }));
  return { total, page, jobs, retentionDays: JOB_LOG_DAYS };
}

export function listAudit(store: MiniStore, page = 0) {
  return store.db
    .prepare("SELECT * FROM admin_audit ORDER BY id DESC LIMIT 100 OFFSET ?")
    .all(Math.max(0, page) * 100)
    .map((row) => ({
      id: num(row.id),
      at: num(row.at),
      action: String(row.action),
      target: String(row.target),
      detail: String(row.detail),
      ip: String(row.ip),
    }));
}

export type UserOperation =
  | { op: "disable" | "enable" | "revoke" | "reset-quota" | "delete" }
  | { op: "set-limit"; value: number | null };
/** Applies one admin operation to an account; returns false when it does not exist. */
export function applyUserOperation(
  store: MiniStore,
  id: string,
  operation: UserOperation,
  now = Date.now(),
) {
  const user = store.db
    .prepare("SELECT identity FROM mini_users WHERE id=?")
    .get(id);
  if (!user) return false;
  const run = (sql: string, ...args: (string | number | null)[]) =>
    store.db.prepare(sql).run(...args);
  switch (operation.op) {
    case "disable":
      run("UPDATE mini_users SET disabled=1 WHERE id=?", id);
      run("DELETE FROM mini_sessions WHERE user_id=?", id);
      break;
    case "enable":
      run("UPDATE mini_users SET disabled=0 WHERE id=?", id);
      break;
    case "revoke":
      run("DELETE FROM mini_sessions WHERE user_id=?", id);
      break;
    case "reset-quota":
      run(
        "DELETE FROM mini_budgets WHERE identity=? AND day=?",
        String(user.identity),
        chinaDay(now),
      );
      break;
    case "set-limit":
      run(
        "UPDATE mini_users SET daily_limit=? WHERE id=?",
        operation.value,
        id,
      );
      break;
    case "delete":
      store.deleteAccount(id);
      break;
  }
  return true;
}

export function databaseSize(file: string) {
  let bytes = 0;
  for (const suffix of ["", "-wal", "-shm"])
    try {
      bytes += statSync(file + suffix).size;
    } catch {}
  return bytes;
}
