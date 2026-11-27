import {
  auth,
  request,
  login,
  logout,
  bootstrap,
  cachedBootstrap,
  APIError,
  type PublicConfig,
} from "../../utils/api";
import { readWork, hasWork, type EditorWork } from "../../utils/workspace";
import {
  dirtyCount,
  syncAll,
  listHistory,
  localDocument,
  readDocument,
  saveDocument,
} from "../../utils/storage";
import { confirm, notify, showError, continueAfterLogin } from "../../utils/ui";
import { registration } from "../../utils/registration";
import {
  applyTheme,
  currentTheme,
  isTheme,
  saveTheme,
  THEMES,
  type ThemeId,
} from "../../utils/theme";
import { practiceStats, type PracticeStats } from "../../utils/activity";

type Profile = { nickname: string; avatar: string };
/** Compresses the chosen avatar into a small JPEG data URL that syncs with the account. */
async function avatarDataUrl(path: string) {
  const compress = (quality: number) =>
    new Promise<string>((resolve) =>
      wx.compressImage({
        src: path,
        quality,
        compressedWidth: 200,
        success: (result) => resolve(result.tempFilePath),
        fail: () => resolve(path),
      }),
    );
  const read = (file: string) =>
    new Promise<string>((resolve, reject) =>
      wx.getFileSystemManager().readFile({
        filePath: file,
        encoding: "base64",
        success: (result) => resolve(String(result.data)),
        fail: () => reject(new Error("头像读取失败，请重新选择")),
      }),
    );
  for (const quality of [70, 40, 20]) {
    const data = await read(await compress(quality));
    if (data.length <= 110_000) return `data:image/jpeg;base64,${data}`;
  }
  throw new Error("头像图片太大，请换一张");
}

// 每项功能的扣点与「用量说明」一致；小学版只列最常用的三项。
// points 是默认值，登录后以服务器返回的扣点为准（运营者可在后台调整）。
const costs = [
  {
    action: "tts",
    label: "朗读",
    kidsLabel: "读一个词",
    points: 1,
    kids: true,
  },
  { action: "asr", label: "转写", points: 2 },
  {
    action: "ocr",
    label: "识别照片",
    kidsLabel: "认一张照片",
    points: 5,
    kids: true,
  },
  { action: "session-agent", label: "理解指令", points: 5 },
  {
    action: "agent",
    label: "整理",
    kidsLabel: "整理清单",
    points: 10,
    kids: true,
  },
  { action: "grade", label: "批改", points: 10 },
];
const copy: Record<
  ThemeId,
  {
    welcome: string;
    quotaTitle: string;
    quotaReset: string;
    privacy: string;
    activityTitle: string;
  }
> = {
  kids: {
    welcome: "嗨，欢迎回来！",
    quotaTitle: "⚡ 今天的魔法能量",
    quotaReset: "每天自动充满",
    privacy: "隐私说明（请家长看）",
    activityTitle: "我的徽章",
  },
  teen: {
    welcome: "欢迎回来",
    quotaTitle: "今日 AI 额度",
    quotaReset: "北京时间每日重置",
    privacy: "隐私说明与数据使用",
    activityTitle: "最近 75 天",
  },
  std: {
    welcome: "你好",
    quotaTitle: "今日 AI 额度",
    quotaReset: "北京时间每日重置",
    privacy: "隐私说明与数据使用",
    activityTitle: "本周练习",
  },
};
type Badge = { icon: string; label: string; unlocked: boolean };
// 徽章只用听写记录能算出的条件。
function badges(stats: PracticeStats, records: number, items: number): Badge[] {
  return [
    { icon: "🏅", label: "第一次听写", unlocked: records > 0 },
    { icon: "🔥", label: "连续 3 天", unlocked: stats.streak >= 3 },
    { icon: "🌟", label: "练满 100 项", unlocked: items >= 100 },
    { icon: "🚀", label: "本月 10 天", unlocked: stats.monthDays >= 10 },
  ];
}
Page({
  data: {
    registration,
    loggedIn: false,
    privacyAccepted: false,
    consentVersion: "",
    nickname: "",
    avatar: "",
    profileSheet: false,
    draftNickname: "",
    draftAvatar: "",
    profileSaving: false,
    busy: false,
    syncing: false,
    loading: true,
    showQuota: false,
    quotaReady: false,
    localWork: false,
    error: "",
    userLabel: "",
    remaining: 0,
    limit: 0,
    used: 0,
    pending: 0,
    themes: THEMES,
    copy: copy.std,
    costs: costs.map((cost) => ({ label: cost.label, points: cost.points })),
    stats: null as PracticeStats | null,
    badges: [] as Badge[],
    quotaPercent: 0,
    quotaCells: [] as { id: number; on: boolean }[],
    heatCells: [] as { id: number; level: number; today: boolean }[],
    offline: false,
    config: {
      name: "听见",
      operator: "",
      contact: "",
      privacyVersion: "",
      configured: false,
    } as PublicConfig,
  },
  loaded: false,
  owner: "",
  onShow() {
    this.setData({ privacyAccepted: false, consentVersion: "" });
    this.applyCopy(currentTheme());
    this.getTabBar?.()?.setData({ selected: 2 });
    void this.refresh();
  },
  pickTheme(event: WechatMiniprogram.BaseEvent) {
    const id = event.currentTarget.dataset.theme;
    if (!isTheme(id) || id === currentTheme()) return;
    saveTheme(id);
    this.applyCopy(id);
    wx.vibrateShort?.({ type: "light", fail() {} });
  },
  applyCopy(id: ThemeId) {
    applyTheme(this, id);
    this.setData({
      copy: copy[id],
      costs: costs
        .filter((cost) => id !== "kids" || cost.kids)
        .map((cost) => ({
          label: (id === "kids" && cost.kidsLabel) || cost.label,
          points: cachedBootstrap()?.costs?.[cost.action] ?? cost.points,
        })),
    });
  },
  refreshId: 0,
  async refresh() {
    const identity = auth(),
      owner = identity?.user.id || "",
      id = ++this.refreshId;
    if (owner !== this.owner) {
      this.avatarChoice++;
      this.owner = owner;
      this.loaded = false;
      this.setData({
        privacyAccepted: false,
        consentVersion: "",
        nickname: "",
        avatar: "",
        profileSheet: false,
        draftNickname: "",
        draftAvatar: "",
        remaining: 0,
        limit: 0,
        used: 0,
        showQuota: false,
        quotaReady: false,
        stats: null,
        badges: [],
        heatCells: [],
      });
    }
    this.setData({
      loggedIn: Boolean(identity),
      loading: !this.loaded,
      localWork: identity
        ? hasWork(readWork<EditorWork>("new-draft")) ||
          Boolean(readWork<string>("draft-input")?.trim())
        : false,
      userLabel: identity ? `学习账号 · ${identity.user.id.slice(-6)}` : "",
      error: "",
      pending: identity ? dirtyCount() : 0,
    });
    try {
      if (identity) {
        const data = await bootstrap();
        if (id !== this.refreshId || auth()?.user.id !== owner) return;
        const ratio = data.quota.limit
          ? Math.min(1, Math.max(0, data.quota.remaining / data.quota.limit))
          : 0;
        const cells = Math.round(ratio * 10);
        this.setData({
          quotaPercent: Math.round(ratio * 100),
          quotaCells: Array.from({ length: 10 }, (_, index) => ({
            id: index,
            on: index < cells,
          })),
          quotaReady: true,
          config: data.config,
          remaining: data.quota.remaining,
          limit: data.quota.limit,
          used: data.quota.used,
          pending: dirtyCount(),
        });
        if (data.costs) this.applyCopy(currentTheme());
        void this.loadStats(id, owner);
        void this.loadProfile(owner);
      } else {
        const config = await request<PublicConfig>("config", { public: true });
        if (id !== this.refreshId || auth()) return;
        this.setData({ config, offline: false });
      }
      this.loaded = true;
    } catch (error) {
      if (id !== this.refreshId || (auth()?.user.id || "") !== owner) return;
      this.setData({
        error: error instanceof Error ? error.message : "暂时无法读取账号",
        // 网络请求失败时状态码为 0：登录按钮应提示没网，而不是服务不可用。
        offline: error instanceof APIError && error.status === 0,
      });
    } finally {
      if (id === this.refreshId) this.setData({ loading: false });
    }
  },
  /** 打卡只是展示：额度先出来，记录读不到时隐藏这一块，不影响账号信息。 */
  async loadStats(id: number, owner: string) {
    const history = await listHistory().catch(() => null);
    if (id !== this.refreshId || auth()?.user.id !== owner || !history) return;
    const stats = practiceStats(history);
    this.setData({
      stats,
      badges: badges(
        stats,
        history.length,
        history.reduce((sum, item) => sum + (item.count || 0), 0),
      ),
      heatCells: stats.heat.map((level, index) => ({
        id: index,
        level,
        today: index === stats.heat.length - 1,
      })),
    });
  },
  toggleQuota() {
    this.setData({ showQuota: !this.data.showQuota });
  },
  changeConsent(event: WechatMiniprogram.CheckboxGroupChange) {
    if (this.data.busy) return;
    const accepted = event.detail.value.includes("agree");
    this.setData({
      privacyAccepted: accepted,
      consentVersion: accepted ? this.data.config.privacyVersion : "",
    });
  },
  async login() {
    if (this.data.busy) return;
    if (
      !this.data.privacyAccepted ||
      !this.data.consentVersion ||
      this.data.consentVersion !== this.data.config.privacyVersion
    ) {
      this.setData({ privacyAccepted: false, consentVersion: "" });
      notify("请先阅读并自主勾选同意隐私指引");
      return;
    }
    if (this.data.loading || !this.data.config.configured) return;
    this.setData({ busy: true, error: "" });
    try {
      await login(this.data.config.privacyVersion);
      await this.refresh();
      notify("登录成功");
      await this.loadProfile(auth()?.user.id || "");
      if (!this.data.nickname && !this.data.avatar) {
        // Ask once right after login; returning to the page that sent the user
        // here waits until the sheet is closed.
        this.continueAfterProfile = true;
        this.editProfile();
      } else continueAfterLogin();
    } catch (error) {
      this.setData({
        error: error instanceof Error ? error.message : "登录未完成，请重试",
      });
      showError(error);
    } finally {
      this.setData({
        busy: false,
        syncing: false,
        privacyAccepted: false,
        consentVersion: "",
      });
    }
  },
  continueAfterProfile: false,
  /** Shows what is stored locally at once, then the synced copy. */
  async loadProfile(owner: string) {
    if (!owner) return;
    const show = (profile: Profile | null) => {
      if (auth()?.user.id !== owner || !profile) return;
      this.setData({
        nickname: profile.nickname || "",
        avatar: profile.avatar || "",
      });
    };
    try {
      show(localDocument<Profile>("profile"));
      show(await readDocument<Profile>("profile"));
    } catch {
      // Optional; the page works without a nickname.
    }
  },
  editProfile() {
    if (!this.data.loggedIn) return;
    this.avatarChoice++;
    // The custom tab bar sits above page layers and would cover the sheet.
    this.getTabBar?.()?.setData({ hidden: true });
    this.setData({
      profileSheet: true,
      draftNickname: this.data.nickname,
      draftAvatar: this.data.avatar,
    });
  },
  noop() {},
  avatarChoice: 0,
  async chooseAvatar(
    event: WechatMiniprogram.CustomEvent<{ avatarUrl: string }>,
  ) {
    const choice = ++this.avatarChoice;
    const owner = auth()?.user.id;
    try {
      const avatar = await avatarDataUrl(event.detail.avatarUrl);
      if (
        choice !== this.avatarChoice ||
        !this.data.profileSheet ||
        auth()?.user.id !== owner
      )
        return;
      this.setData({ draftAvatar: avatar });
    } catch (error) {
      showError(error);
    }
  },
  nicknameInput(event: WechatMiniprogram.Input) {
    this.setData({ draftNickname: event.detail.value.trim().slice(0, 32) });
  },
  removeAvatar() {
    this.avatarChoice++;
    this.setData({ draftAvatar: "" });
  },
  async saveProfile() {
    if (this.data.profileSaving) return;
    const profile: Profile = {
      nickname: this.data.draftNickname.trim().slice(0, 32),
      avatar: this.data.draftAvatar,
    };
    this.setData({ profileSaving: true });
    try {
      await saveDocument("profile", profile);
      this.avatarChoice++;
      this.setData({
        ...profile,
        profileSheet: false,
        draftNickname: "",
        draftAvatar: "",
      });
      notify("已保存");
      this.finishProfile();
    } catch (error) {
      // Keep the editor open: local storage, sync or authentication may fail.
      showError(error);
    } finally {
      this.setData({ profileSaving: false });
    }
  },
  skipProfile() {
    this.avatarChoice++;
    this.setData({ profileSheet: false, draftNickname: "", draftAvatar: "" });
    this.finishProfile();
  },
  finishProfile() {
    this.getTabBar?.()?.setData({ hidden: false });
    if (!this.continueAfterProfile) return;
    this.continueAfterProfile = false;
    continueAfterLogin();
  },
  async sync() {
    if (this.data.busy) return;
    this.setData({ busy: true, syncing: true });
    try {
      await syncAll();
      await this.refresh();
      notify("学习记录已同步");
    } catch (error) {
      showError(error);
    } finally {
      this.setData({ busy: false, syncing: false });
    }
  },
  async logout() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      if (
        !(await confirm(
          "退出登录？",
          this.data.localWork
            ? "还有未开始的新清单或尚未加入清单的输入，只保存在本机。退出会清除，请先完成并保存。"
            : this.data.pending
              ? "还有未同步的修改。退出将清除本机缓存，建议先同步。"
              : "云端学习记录会保留，本机缓存将清除。",
          "退出登录",
        ))
      )
        return;
      await logout();
      await this.refresh();
    } catch (error) {
      showError(error);
    } finally {
      this.setData({ busy: false, syncing: false });
    }
  },
  async deleteAccount() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      if (
        !(await confirm(
          "注销账号并删除记录？",
          "这会删除账号中的头像昵称、清单、听写历史、批改和错词，并撤销所有登录会话。其他设备联网验证后退出；备份及安全记录的处理见隐私说明。请先保存需要的内容。",
          "删除账号",
        ))
      )
        return;
      await logout(true);
      await this.refresh();
      notify("账号与学习记录已删除");
    } catch (error) {
      showError(error);
    } finally {
      this.setData({ busy: false, syncing: false });
    }
  },
  privacy() {
    wx.navigateTo({ url: "/pages/privacy/index" });
  },
  contract() {
    wx.openPrivacyContract({ fail: () => this.privacy() });
  },
  contact() {
    wx.showModal({
      title: "联系运营者",
      content:
        this.data.config.contact || "服务尚未开放，联系方式将在开放时展示。",
      showCancel: false,
    });
  },
  permissions() {
    wx.openSetting({});
  },
  home() {
    wx.switchTab({ url: "/pages/home/index" });
  },
});
