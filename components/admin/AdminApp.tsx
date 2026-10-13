"use client";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bot,
  Gauge,
  LoaderCircle,
  LogOut,
  ServerCog,
  SlidersHorizontal,
  Shuffle,
  Users,
} from "lucide-react";
import AISettings from "@/components/AISettings";
import { adminApi, UNAUTHORIZED_EVENT } from "./admin-client";
import Overview from "./Overview";
import UserList from "./UserList";
import JobLog from "./JobLog";
import RuntimeSettings from "./RuntimeSettings";
import SystemPanel from "./SystemPanel";
import Providers from "./Providers";
import styles from "./Admin.module.css";

const tabs = [
  { id: "overview", label: "概览", icon: Gauge },
  { id: "users", label: "用户", icon: Users },
  { id: "jobs", label: "AI 调用", icon: Activity },
  { id: "providers", label: "AI 提供商", icon: Shuffle },
  { id: "models", label: "模型配置", icon: Bot },
  { id: "settings", label: "额度与开关", icon: SlidersHorizontal },
  { id: "system", label: "系统与安全", icon: ServerCog },
] as const;
type Tab = (typeof tabs)[number]["id"];

let audio: HTMLAudioElement | undefined;
const speech = {
  async play() {
    speech.stop();
    const blob = await adminApi<Blob>("tts-test", {});
    audio = new Audio(URL.createObjectURL(blob));
    await audio.play();
  },
  stop() {
    audio?.pause();
    if (audio?.src) URL.revokeObjectURL(audio.src);
    audio = undefined;
  },
};

export default function AdminApp() {
  const [state, setState] = useState<
    "checking" | "login" | "ready" | "disabled"
  >("checking");
  const [tab, setTab] = useState<Tab>("overview");
  const [userFilter, setUserFilter] = useState("");
  const [dirtyModels, setDirtyModels] = useState(false);

  useEffect(() => {
    adminApi("me")
      .then(() => setState("ready"))
      .catch((error) => setState(error?.status === 503 ? "disabled" : "login"));
    const expired = () => setState("login");
    window.addEventListener(UNAUTHORIZED_EVENT, expired);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, expired);
  }, []);
  useEffect(() => {
    const fromHash = window.location.hash.slice(1) as Tab;
    if (tabs.some((item) => item.id === fromHash)) setTab(fromHash);
  }, []);
  const go = useCallback(
    (next: Tab) => {
      if (
        dirtyModels &&
        next !== "models" &&
        !window.confirm("模型配置还没保存，确定离开？")
      )
        return;
      setTab(next);
      window.history.replaceState(null, "", `#${next}`);
    },
    [dirtyModels],
  );
  const showJobsFor = useCallback(
    (id: string) => {
      setUserFilter(id);
      go("jobs");
    },
    [go],
  );

  if (state === "checking")
    return (
      <main className={styles.center}>
        <LoaderCircle className="spinning" size={22} />
      </main>
    );
  if (state === "disabled")
    return (
      <main className={styles.center}>
        <div className={styles.login}>
          <h1>后台还没有启用</h1>
          <p className={styles.hint}>
            在服务器项目目录运行 npm run
            admin:setup，把输出的两行加入环境配置并重启服务。
          </p>
        </div>
      </main>
    );
  if (state === "login") return <Login onDone={() => setState("ready")} />;

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            听
          </span>
          <div>
            <strong>听见后台</strong>
            <small>运营管理</small>
          </div>
        </div>
        <nav className={styles.nav} aria-label="后台导航">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={tab === id ? styles.active : ""}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => go(id)}
            >
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <button
          className={styles.logout}
          onClick={async () => {
            await adminApi("logout", {}).catch(() => {});
            setState("login");
          }}
        >
          <LogOut size={16} />
          退出登录
        </button>
      </aside>
      <main className={styles.main}>
        {tab === "overview" && <Overview onOpen={go} />}
        {tab === "users" && <UserList onShowJobs={showJobsFor} />}
        {tab === "jobs" && (
          <JobLog user={userFilter} onUserChange={setUserFilter} />
        )}
        {tab === "models" && (
          <div className={styles.models}>
            <header className={styles.header}>
              <div>
                <h1>模型配置</h1>
                <p>
                  保存后立即生效，小程序和 Web
                  版都会用新配置。密钥只显示是否已保存，不会回传到浏览器。
                </p>
              </div>
            </header>
            <AISettings
              request={adminApi}
              speech={speech}
              onSaved={() => {}}
              onDirtyChange={setDirtyModels}
            />
          </div>
        )}
        {tab === "providers" && <Providers />}
        {tab === "settings" && <RuntimeSettings />}
        {tab === "system" && <SystemPanel />}
      </main>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <main className={styles.center}>
      <form
        className={styles.login}
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          try {
            await adminApi("login", { password, code });
            setPassword("");
            onDone();
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : "登录失败");
            setCode("");
          } finally {
            setBusy(false);
          }
        }}
      >
        <span className={styles.logo} aria-hidden="true">
          听
        </span>
        <h1>听见后台</h1>
        <label>
          密码
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            autoFocus
          />
        </label>
        <label>
          两步验证码
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="验证器里的 6 位数字"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            required
          />
        </label>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy || code.length !== 6}>
          {busy && <LoaderCircle className="spinning" size={15} />}
          登录
        </button>
        <p className={styles.hint}>
          连续输错会暂时锁定 15 分钟。忘记密码请在服务器上重新运行 npm run
          admin:setup。
        </p>
      </form>
    </main>
  );
}
