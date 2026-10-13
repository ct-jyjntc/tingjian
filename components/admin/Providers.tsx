"use client";
import { useEffect, useState } from "react";
import { Check, LoaderCircle, Plus, RefreshCw, X } from "lucide-react";
import { adminApi } from "./admin-client";
import styles from "./Admin.module.css";

type Service = "LLM" | "VISION" | "ASR" | "HANDWRITING";
type Profile = {
  id: string;
  service: Service;
  name: string;
  baseUrl: string;
  model: string;
  note: string;
  keyHint: string;
  active: boolean;
};
type Live = Record<
  Service,
  { provider: string; baseUrl: string; model: string; hasKey: boolean }
>;
type Data = { profiles: Profile[]; live: Live; tts: string };
const services: { id: Service; label: string; hint: string }[] = [
  {
    id: "LLM",
    label: "大模型",
    hint: "清单整理、听写对话、讲解、批改都用它",
  },
  { id: "VISION", label: "图片文字识别", hint: "拍课本、识别照片" },
  { id: "ASR", label: "语音识别", hint: "语音控制、口令转写" },
  { id: "HANDWRITING", label: "手写识别", hint: "拍答案纸批改" },
];
const ttsOptions = [
  ["edge-tts", "Edge 在线语音", "免费，但微软不时会拒绝连接"],
  ["tencent", "腾讯云语音合成", "用腾讯云凭据，需在控制台开通语音合成"],
  ["mlx-audio", "本地语音服务", "需要自建 MLX / Qwen3-TTS 服务"],
] as const;
const presets: Record<string, { baseUrl: string; model: string }> = {
  DeepSeek: { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  商汤日日新: {
    baseUrl: "https://token.sensenova.cn/v1",
    model: "sensenova-6.8-flash-lite",
  },
  通义千问: {
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  Kimi: { baseUrl: "https://api.moonshot.cn/v1", model: "kimi-latest" },
  智谱: {
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
  },
};
type Draft = {
  id?: string;
  service: Service;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  note: string;
};

export default function Providers() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  async function load() {
    try {
      setData(await adminApi<Data>("providers"));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "读取失败");
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function run(key: string, action: string, body: unknown, done = "") {
    setBusy(key);
    setError("");
    setMessage("");
    try {
      const result = await adminApi<{ message?: string; elapsed?: number }>(
        action,
        body,
      );
      setMessage(
        result.message
          ? `${result.message}${result.elapsed ? `（${(result.elapsed / 1000).toFixed(1)} 秒）` : ""}`
          : done,
      );
      await load();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作失败");
      return false;
    } finally {
      setBusy("");
    }
  }
  return (
    <section>
      <header className={styles.header}>
        <div>
          <h1>AI 提供商</h1>
          <p>
            为每项功能保存多个提供商，先测试再一键切换，立即生效。密钥只保存在服务器，这里只显示末
            4 位。
          </p>
        </div>
        <button onClick={() => void load()}>
          <RefreshCw size={15} />
          刷新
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
      {data && (
        <>
          <div className={styles.card}>
            <h2>朗读服务</h2>
            <div className={styles.choices}>
              {ttsOptions.map(([id, label, hint]) => (
                <button
                  key={id}
                  className={data.tts === id ? styles.choiceActive : ""}
                  aria-pressed={data.tts === id}
                  disabled={busy !== ""}
                  onClick={() =>
                    data.tts !== id &&
                    void run(
                      `tts:${id}`,
                      "tts-backend",
                      { backend: id },
                      `朗读已切换到${label}，可在「模型配置 → 语音朗读」试听`,
                    )
                  }
                >
                  <strong>
                    {data.tts === id && <Check size={14} />}
                    {label}
                  </strong>
                  <small>{hint}</small>
                </button>
              ))}
            </div>
            <p className={styles.muted}>
              Edge
              和腾讯云都是在线语音，切换后用户已选的声音会自动对应，不用重新选。
            </p>
          </div>

          {services.map((service) => {
            const live = data.live[service.id];
            const profiles = data.profiles.filter(
              (profile) => profile.service === service.id,
            );
            const tencent = live.provider === "tencent";
            return (
              <div className={styles.card} key={service.id}>
                <h2>
                  <span>
                    {service.label}
                    <small className={styles.muted}> · {service.hint}</small>
                  </span>
                  <button
                    className={styles.linkButton}
                    onClick={() =>
                      setDraft({
                        service: service.id,
                        name: "",
                        baseUrl: "",
                        model: "",
                        apiKey: "",
                        note: "",
                      })
                    }
                  >
                    <Plus size={14} /> 添加提供商
                  </button>
                </h2>
                <p className={styles.current}>
                  正在使用：
                  {tencent ? (
                    <strong>腾讯云</strong>
                  ) : live.baseUrl ? (
                    <>
                      <strong>{live.model || "未填模型"}</strong>
                      <code>{live.baseUrl}</code>
                      {!live.hasKey && (
                        <span className={styles.bad}>（未配置密钥）</span>
                      )}
                    </>
                  ) : (
                    <span className={styles.bad}>未配置</span>
                  )}
                </p>
                {profiles.length ? (
                  <ul className={styles.providers}>
                    {profiles.map((profile) => (
                      <li
                        key={profile.id}
                        className={profile.active ? styles.providerActive : ""}
                      >
                        <div>
                          <strong>
                            {profile.name}
                            {profile.active && (
                              <span className={styles.tag}>使用中</span>
                            )}
                          </strong>
                          <small>
                            {profile.model} · <code>{profile.baseUrl}</code> ·
                            密钥 {profile.keyHint}
                          </small>
                          {profile.note && <small>{profile.note}</small>}
                        </div>
                        <div className={styles.providerActions}>
                          <button
                            disabled={busy !== ""}
                            onClick={() =>
                              void run(`test:${profile.id}`, "provider-test", {
                                id: profile.id,
                              })
                            }
                          >
                            {busy === `test:${profile.id}` && (
                              <LoaderCircle className="spinning" size={14} />
                            )}
                            测试
                          </button>
                          {!profile.active && (
                            <button
                              className="primary"
                              disabled={busy !== ""}
                              onClick={() =>
                                window.confirm(
                                  `把「${service.label}」切换到 ${profile.name}？立即对所有用户生效。`,
                                ) &&
                                void run(
                                  `use:${profile.id}`,
                                  "provider-activate",
                                  { id: profile.id },
                                  `${service.label}已切换到 ${profile.name}`,
                                )
                              }
                            >
                              切换到这个
                            </button>
                          )}
                          <button
                            disabled={busy !== ""}
                            onClick={() =>
                              setDraft({
                                id: profile.id,
                                service: profile.service,
                                name: profile.name,
                                baseUrl: profile.baseUrl,
                                model: profile.model,
                                apiKey: "",
                                note: profile.note,
                              })
                            }
                          >
                            编辑
                          </button>
                          <button
                            className={styles.dangerButton}
                            disabled={busy !== "" || profile.active}
                            title={profile.active ? "正在使用，不能删除" : ""}
                            onClick={() =>
                              window.confirm(
                                `删除提供商「${profile.name}」？`,
                              ) &&
                              void run(
                                `del:${profile.id}`,
                                "provider-delete",
                                { id: profile.id },
                                "已删除",
                              )
                            }
                          >
                            删除
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.empty}>还没有保存的提供商。</p>
                )}
                <div className={styles.actions}>
                  {!tencent && live.baseUrl && live.hasKey && (
                    <button
                      disabled={busy !== ""}
                      onClick={() => {
                        const name = window.prompt(
                          "给当前配置起个名字（例如：商汤日日新）",
                        );
                        if (name?.trim())
                          void run(
                            `import:${service.id}`,
                            "provider-import",
                            { service: service.id, name: name.trim() },
                            "已把当前配置保存为提供商",
                          );
                      }}
                    >
                      把当前配置存为提供商
                    </button>
                  )}
                  {service.id !== "LLM" && !tencent && (
                    <button
                      disabled={busy !== ""}
                      onClick={() =>
                        window.confirm(
                          `把「${service.label}」切换到腾讯云？`,
                        ) &&
                        void run(
                          `tencent:${service.id}`,
                          "provider-tencent",
                          { service: service.id },
                          `${service.label}已切换到腾讯云`,
                        )
                      }
                    >
                      改用腾讯云
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}
      {draft && (
        <ProviderForm
          draft={draft}
          onClose={() => setDraft(null)}
          onSave={async (value) => {
            if (await run("save", "provider-save", value, "已保存提供商"))
              setDraft(null);
          }}
          busy={busy === "save"}
        />
      )}
    </section>
  );
}

function ProviderForm({
  draft,
  onClose,
  onSave,
  busy,
}: {
  draft: Draft;
  onClose: () => void;
  onSave: (draft: Draft) => void;
  busy: boolean;
}) {
  const [value, setValue] = useState(draft);
  const set = (key: keyof Draft, text: string) =>
    setValue((current) => ({ ...current, [key]: text }));
  return (
    <div className={styles.overlay} onClick={onClose}>
      <form
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-label={draft.id ? "编辑提供商" : "添加提供商"}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(value);
        }}
      >
        <header>
          <h2>{draft.id ? "编辑提供商" : "添加提供商"}</h2>
          <button type="button" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </header>
        {!draft.id && draft.service === "LLM" && (
          <div className={styles.presetRow}>
            <span className={styles.muted}>常用：</span>
            {Object.entries(presets).map(([name, preset]) => (
              <button
                type="button"
                key={name}
                className={styles.filterChip}
                onClick={() =>
                  setValue((current) => ({ ...current, name, ...preset }))
                }
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <div className={styles.formFields}>
          <label className={styles.field}>
            名称
            <input
              required
              maxLength={40}
              value={value.name}
              onChange={(event) => set("name", event.target.value)}
              placeholder="例如：DeepSeek"
            />
          </label>
          <label className={styles.field}>
            服务地址（Base URL）
            <input
              required
              type="url"
              value={value.baseUrl}
              onChange={(event) => set("baseUrl", event.target.value)}
              placeholder="https://api.example.com/v1"
            />
            <small>OpenAI 兼容接口，不含 /chat/completions。</small>
          </label>
          <label className={styles.field}>
            模型名称
            <input
              required
              value={value.model}
              onChange={(event) => set("model", event.target.value)}
            />
          </label>
          <label className={styles.field}>
            API Key
            <input
              type="password"
              autoComplete="off"
              required={!draft.id}
              value={value.apiKey}
              onChange={(event) => set("apiKey", event.target.value)}
              placeholder={draft.id ? "留空保持原密钥" : ""}
            />
          </label>
          <label className={styles.field}>
            备注（可选）
            <input
              maxLength={120}
              value={value.note}
              onChange={(event) => set("note", event.target.value)}
              placeholder="例如：按量计费，余额在官网查看"
            />
          </label>
        </div>
        <p className={styles.muted}>
          保存不会切换；保存后先点「测试」，可用再「切换到这个」。
        </p>
        <div className={styles.actions}>
          <button className="primary" disabled={busy}>
            {busy && <LoaderCircle className="spinning" size={15} />}
            保存
          </button>
          <button type="button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </div>
  );
}
