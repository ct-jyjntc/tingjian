"use client";
import { useEffect, useState } from "react";
import { LoaderCircle, Save } from "lucide-react";
import { actionLabels, adminApi } from "./admin-client";
import styles from "./Admin.module.css";

type Values = {
  userDailyCredits?: number;
  newUserDailyCredits?: number;
  globalDailyCredits?: number;
  costs?: Record<string, number>;
  jobsPaused?: boolean;
  pauseMessage?: string;
  signupsPaused?: boolean;
  notice?: string;
  wechatSpeech?: boolean;
};
type Document = {
  revision: number;
  values: Values;
  defaults: {
    userDailyCredits: number;
    newUserDailyCredits: number;
    globalDailyCredits: number;
    costs: Record<string, number>;
  };
};
const creditFields = [
  ["userDailyCredits", "每个用户每日额度", "老用户每天能用的点数"],
  [
    "newUserDailyCredits",
    "新用户首日额度",
    "注册不满 24 小时的账号，防止批量注册刷额度；不能高于每日额度",
  ],
  [
    "globalDailyCredits",
    "全站每日额度",
    "所有用户合计每天最多消耗的点数，用来封顶 AI 成本",
  ],
] as const;

export default function RuntimeSettings() {
  const [document, setDocument] = useState<Document | null>(null);
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function load() {
    try {
      const next = await adminApi<Document>("settings");
      setDocument(next);
      setValues(next.values);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const dirty =
    document !== null &&
    JSON.stringify(values) !== JSON.stringify(document.values);
  const number = (text: string) =>
    text === "" ? undefined : Math.max(0, Number(text.replace(/\D/g, "")));
  async function save() {
    if (!document) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const clean: Values = { ...values };
      for (const key of Object.keys(clean) as (keyof Values)[])
        if (clean[key] === undefined || clean[key] === "") delete clean[key];
      if (clean.costs && !Object.keys(clean.costs).length) delete clean.costs;
      await adminApi("settings", {
        revision: document.revision,
        values: clean,
      });
      setMessage("已保存，立即生效。");
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }
  if (!document)
    return (
      <section>
        <header className={styles.header}>
          <h1>额度与开关</h1>
        </header>
        {error ? (
          <p className={styles.error}>{error}</p>
        ) : (
          <LoaderCircle className="spinning" size={20} />
        )}
      </section>
    );
  return (
    <section>
      <header className={styles.header}>
        <div>
          <h1>额度与开关</h1>
          <p>
            保存后立即生效，不用重启。留空表示使用服务器环境变量里的默认值。
          </p>
        </div>
        <button className="primary" disabled={!dirty || busy} onClick={save}>
          {busy ? (
            <LoaderCircle className="spinning" size={15} />
          ) : (
            <Save size={15} />
          )}
          保存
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

      <div className={styles.card}>
        <h2>服务开关</h2>
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={Boolean(values.jobsPaused)}
            onChange={(event) =>
              setValues({ ...values, jobsPaused: event.target.checked })
            }
          />
          <span>
            <strong>暂停所有 AI 功能</strong>
            <small>
              识别、朗读、批改等都会提示维护中，不扣点。听写和已保存的记录照常可用。
            </small>
          </span>
        </label>
        {values.jobsPaused && (
          <label className={styles.field}>
            维护提示（用户看到的文字）
            <input
              maxLength={120}
              placeholder="AI 功能维护中，请稍后再试"
              value={values.pauseMessage || ""}
              onChange={(event) =>
                setValues({ ...values, pauseMessage: event.target.value })
              }
            />
          </label>
        )}
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={Boolean(values.signupsPaused)}
            onChange={(event) =>
              setValues({ ...values, signupsPaused: event.target.checked })
            }
          />
          <span>
            <strong>暂停新用户注册</strong>
            <small>已有用户照常登录，新微信账号登录时会提示稍后再来。</small>
          </span>
        </label>
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={values.wechatSpeech !== false}
            onChange={(event) =>
              setValues({
                ...values,
                wechatSpeech: event.target.checked ? undefined : false,
              })
            }
          />
          <span>
            <strong>小程序优先用微信同声传译朗读（免费）</strong>
            <small>
              50
              字以内的朗读先用微信插件，失败或超额时自动改用服务器朗读。关闭后全部走服务器（「AI
              提供商」里选的朗读服务）。微信插件只有一种声音，不能选音色。
            </small>
          </span>
        </label>
        <label className={styles.field}>
          首页公告（留空不显示）
          <textarea
            rows={2}
            maxLength={200}
            placeholder="例如：今晚 22:00–23:00 维护升级"
            value={values.notice || ""}
            onChange={(event) =>
              setValues({ ...values, notice: event.target.value })
            }
          />
          <small>小程序首页顶部显示，用户下次打开首页时更新。</small>
        </label>
      </div>

      <div className={styles.card}>
        <h2>每日额度</h2>
        <div className={styles.fields}>
          {creditFields.map(([key, label, hint]) => (
            <label key={key} className={styles.field}>
              {label}
              <input
                inputMode="numeric"
                placeholder={`默认 ${document.defaults[key]}`}
                value={values[key] ?? ""}
                onChange={(event) =>
                  setValues({ ...values, [key]: number(event.target.value) })
                }
              />
              <small>{hint}</small>
            </label>
          ))}
        </div>
      </div>

      <div className={styles.card}>
        <h2>各功能扣点</h2>
        <p className={styles.muted}>
          每次调用扣的点数，0 表示免费。小程序「我的」页的用量说明会同步显示。
        </p>
        <div className={styles.fields}>
          {Object.keys(document.defaults.costs).map((action) => (
            <label key={action} className={styles.field}>
              {actionLabels[action] || action}
              <input
                inputMode="numeric"
                placeholder={`默认 ${document.defaults.costs[action]}`}
                value={values.costs?.[action] ?? ""}
                onChange={(event) => {
                  const costs = { ...values.costs };
                  const value = number(event.target.value);
                  if (value === undefined) delete costs[action];
                  else costs[action] = value;
                  setValues({ ...values, costs });
                }}
              />
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}
