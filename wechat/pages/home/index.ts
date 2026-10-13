import { type DraftDocument, type Session, type Item } from "../../shared";
import { auth, bootstrap, cachedBootstrap, signedIn } from "../../utils/api";
import { readDocument, listHistory } from "../../utils/storage";
import { showError, requireLogin } from "../../utils/ui";
import {
  readWork,
  hasWork,
  inputCount,
  type EditorWork,
} from "../../utils/workspace";
import {
  applyTheme,
  currentTheme,
  isTheme,
  markThemeAsked,
  saveTheme,
  shouldAskTheme,
  THEMES,
  type ThemeId,
} from "../../utils/theme";
import { practiceStats } from "../../utils/activity";

type HomeCopy = {
  hello: string;
  helloSub: string;
  heroTag: string;
  activeTitle: string;
  continueLabel: string;
  draftTag: string;
  draftLabel: string;
  emptyTag: string;
  emptyTitle: string;
  emptyDescription: string;
  emptyLabel: string;
  newSection: string;
  newNote: string;
  entries: { title: string; caption: string }[];
  reviewSection: string;
  reviewLink: string;
  historyLabel: string;
  historyUnit: string;
  wrongLabel: string;
  wrongUnit: string;
};

// Same page structure in every theme; only the wording changes.
const copy: Record<ThemeId, HomeCopy> = {
  kids: {
    hello: "嗨，你好！",
    helloSub: "今天也来练一练吧",
    heroTag: "🚩 今日关卡",
    activeTitle: "继续闯关",
    continueLabel: "继续闯关 ▶",
    draftTag: "📋 清单准备好了",
    draftLabel: "去看看清单 ▶",
    emptyTag: "🎧 小听准备好了",
    emptyTitle: "我来读，你来写",
    emptyDescription: "拍下课本，或输入想练的内容",
    emptyLabel: "拍课本开始 ▶",
    newSection: "开始新的听写",
    newNote: "选一个",
    entries: [
      { title: "拍课本", caption: "拍下要听写的" },
      { title: "选照片", caption: "相册里挑" },
      { title: "打字", caption: "自己输入" },
    ],
    reviewSection: "我的宝箱",
    reviewLink: "全部 ›",
    historyLabel: "听写记录",
    historyUnit: "次",
    wrongLabel: "错词小怪兽",
    wrongUnit: "只",
  },
  teen: {
    hello: "听见",
    helloSub: "",
    heroTag: "继续上次",
    activeTitle: "继续上次听写",
    continueLabel: "继续听写 →",
    draftTag: "清单就绪",
    draftLabel: "查看清单 →",
    emptyTag: "新的一轮",
    emptyTitle: "我来读，你来写",
    emptyDescription: "拍下课本，或输入想练的内容",
    emptyLabel: "拍课本开始 →",
    newSection: "新建听写",
    newNote: "从课本开始最快",
    entries: [
      { title: "拍课本", caption: "圈出要听写的范围" },
      { title: "相册", caption: "导入照片" },
      { title: "输入", caption: "每行一项" },
    ],
    reviewSection: "复习",
    reviewLink: "练习本 →",
    historyLabel: "听写记录",
    historyUnit: "份",
    wrongLabel: "待攻克错词",
    wrongUnit: "个",
  },
  std: {
    hello: "今天听写点什么？",
    helloSub: "",
    heroTag: "继续上次",
    activeTitle: "继续上次听写",
    continueLabel: "继续听写 →",
    draftTag: "清单准备好了",
    draftLabel: "查看清单 →",
    emptyTag: "今天，练一点新知",
    emptyTitle: "我来读，你慢慢写",
    emptyDescription: "拍下课本，或输入想练的内容",
    emptyLabel: "拍照开始 →",
    newSection: "新建听写",
    newNote: "拍课本最快",
    entries: [
      { title: "拍照", caption: "课本 / 作业" },
      { title: "相册", caption: "导入图片" },
      { title: "输入", caption: "每行一项" },
    ],
    reviewSection: "复习",
    reviewLink: "练习本 ›",
    historyLabel: "听写记录",
    historyUnit: "份",
    wrongLabel: "待复习错词",
    wrongUnit: "个",
  },
};

type ProgressMark = { state: "" | "d" | "n"; height: number };
type PathNode = {
  kind: "d" | "now" | "todo" | "goal";
  label: string;
  link: string;
};

// Fixed bar heights so the teen "wave" looks like audio but stays stable.
const waveHeights = [
  40, 70, 55, 85, 45, 65, 100, 60, 35, 75, 50, 80, 40, 60, 30, 70, 50, 85, 45,
  55,
];

/** Up to 20 marks; long lists are grouped so each mark covers several items. */
function progressMarks(index: number, total: number): ProgressMark[] {
  const count = Math.min(20, total);
  const marks: ProgressMark[] = [];
  for (let mark = 0; mark < count; mark++) {
    const start = Math.floor((mark * total) / count),
      end = Math.floor(((mark + 1) * total) / count);
    marks.push({
      state: end <= index ? "d" : start <= index ? "n" : "",
      height: waveHeights[mark % waveHeights.length],
    });
  }
  return marks;
}

/** Kids level path: the last few finished items, the current one, a couple ahead, then the trophy. */
function pathNodes(index: number, total: number): PathNode[] {
  const nodes: PathNode[] = [];
  for (let item = Math.max(0, index - 3); item < index; item++)
    nodes.push({ kind: "d", label: "✓", link: "d" });
  nodes.push({ kind: "now", label: String(index + 1), link: "d" });
  for (let item = index + 1; item < Math.min(total, index + 3); item++)
    nodes.push({ kind: "todo", label: String(item + 1), link: "" });
  nodes.push({ kind: "goal", label: "🏆", link: "" });
  if (nodes[0]) nodes[0].link = "none";
  return nodes;
}

function greeting(hour: number) {
  return hour < 5
    ? "夜深了"
    : hour < 11
      ? "早上好"
      : hour < 13
        ? "中午好"
        : hour < 18
          ? "下午好"
          : "晚上好";
}
Page({
  data: {
    notice: "",
    loggedIn: false,
    loading: false,
    hasDraft: false,
    draftCount: 0,
    active: false,
    activeProgress: "",
    historyCount: 0,
    wrongCount: 0,
    error: "",
    creating: "",
    hasNewDraft: false,
    newDraftCount: 0,
    draftTitle: "",
    refreshing: false,
    copy: copy.std,
    greeting: "",
    streak: 0,
    activeMeta: "",
    activePercent: 0,
    progress: [] as ProgressMark[],
    path: [] as PathNode[],
    askTheme: false,
    themes: THEMES,
  },
  loaded: false,
  owner: "",
  refreshId: 0,
  onShow() {
    applyTheme(this);
    this.setData({
      creating: "",
      copy: copy[currentTheme()],
      greeting: greeting(new Date().getHours()),
      askTheme: shouldAskTheme(),
    });
    this.getTabBar?.()?.setData({ selected: 0 });
    void this.refresh();
  },
  async onPullDownRefresh() {
    await this.refresh();
    wx.stopPullDownRefresh();
  },
  async refresh() {
    const loggedIn = signedIn(),
      owner = auth()?.user.id || "",
      id = ++this.refreshId;
    if (owner !== this.owner) {
      this.loaded = false;
      this.owner = owner;
      this.setData({
        hasDraft: false,
        active: false,
        historyCount: 0,
        wrongCount: 0,
        hasNewDraft: false,
        streak: 0,
      });
    }
    this.setData({
      loggedIn,
      error: "",
      loading: loggedIn && !this.loaded,
      refreshing: loggedIn,
    });
    if (!loggedIn) return;
    const work = readWork<EditorWork>("new-draft");
    this.setData({
      hasNewDraft: hasWork(work),
      newDraftCount: work
        ? work.draft.items.length + inputCount(work.input)
        : 0,
    });
    try {
      const [draft, session, history, wrong] = await Promise.all([
        readDocument<DraftDocument>("draft"),
        readDocument<Session>("session"),
        listHistory(),
        readDocument<Item[]>("wrong"),
      ]);
      if (id !== this.refreshId || auth()?.user.id !== owner) return;
      this.loaded = true;
      const active = Boolean(session && session.phase !== "completed"),
        total = session?.items.length || 0,
        index = Math.min(session?.index || 0, Math.max(0, total - 1));
      this.setData({
        activeMeta:
          session && active
            ? `第 ${index + 1} / ${total} 项 · ${(session.settings.speed || 1).toFixed(1)}× · 每项 ${session.settings.repeats} 遍`
            : "",
        activePercent: active && total ? Math.round((index / total) * 100) : 0,
        progress: active ? progressMarks(index, total) : [],
        path: active ? pathNodes(index, total) : [],
        streak: practiceStats(history).streak,
        draftTitle: draft?.title || "上次的清单",
        hasDraft: Boolean(draft?.items.length),
        draftCount: draft?.items.length || 0,
        active,
        activeProgress: session
          ? `${session.index + 1} / ${session.items.length}`
          : "",
        historyCount: history.length,
        wrongCount: wrong?.length || 0,
      });
    } catch (error) {
      if (id !== this.refreshId || auth()?.user.id !== owner) return;
      this.setData({
        error: error instanceof Error ? error.message : "暂时无法读取记录",
      });
    } finally {
      if (id === this.refreshId)
        this.setData({ loading: false, refreshing: false });
    }
    if (loggedIn && id === this.refreshId) void this.loadNotice(id);
  },
  /** Operator announcement; fetched after the records so it never delays them. */
  async loadNotice(id: number) {
    try {
      const data = cachedBootstrap() || (await bootstrap());
      if (id === this.refreshId) this.setData({ notice: data.notice || "" });
    } catch {
      // The announcement is optional.
    }
  },
  newDraft(event: WechatMiniprogram.BaseEvent) {
    if (this.data.creating) return;
    const source = String(event.currentTarget.dataset.source || "text");
    if (!["camera", "album", "text"].includes(source)) return;
    const url = `/pages/editor/index?new=1&source=${source}`;
    if (!requireLogin(url)) return;
    this.setData({ creating: source });
    wx.navigateTo({
      url,
      fail: () => showError(new Error("页面未打开，请重试")),
      complete: () => this.setData({ creating: "" }),
    });
  },
  continueNewDraft() {
    const url = "/pages/editor/index?new=1";
    if (requireLogin(url)) wx.navigateTo({ url });
  },
  continueDraft() {
    if (requireLogin("/pages/editor/index"))
      wx.navigateTo({ url: "/pages/editor/index" });
  },
  continuePractice() {
    if (requireLogin("/pages/practice/index"))
      wx.navigateTo({ url: "/pages/practice/index" });
  },
  library() {
    wx.switchTab({ url: "/pages/library/index" });
  },
  wrongLibrary() {
    wx.switchTab({
      url: "/pages/library/index",
      success: () => {
        const pages = getCurrentPages();
        pages[pages.length - 1]?.setData({ tab: "wrong" });
      },
    });
  },
  /** 首次进入的年级段选择：选了就换主题，跳过就保持默认，都只问一次。 */
  chooseTheme(event: WechatMiniprogram.BaseEvent) {
    const id = event.currentTarget.dataset.theme;
    markThemeAsked();
    if (isTheme(id)) {
      saveTheme(id);
      applyTheme(this, id);
      this.setData({ copy: copy[id] });
    }
    this.setData({ askTheme: false });
  },
  goLogin() {
    wx.switchTab({ url: "/pages/profile/index" });
  },
  onShareAppMessage() {
    return { title: "听见 · 按自己的节奏听写", path: "/pages/home/index" };
  },
});
