import {
  transition,
  isPlaybackCommand,
  sessionContext,
  isCurrentSessionTurn,
  commandLabels,
  type Session,
  type Intent,
  type HistoryDocument,
  type SessionAgentReply,
  type SessionContext,
} from "../../shared";
import { ai, APIError } from "../../utils/api";
import {
  readDocument,
  localDocument,
  writeLocal,
  syncDocument,
} from "../../utils/storage";
import { AudioPlayer } from "../../utils/audio";
import { ContinuousRecorder, SpeechTurns } from "../../utils/listening";
import { dictationCommand } from "../../utils/commands";
import { readWork, saveWork } from "../../utils/workspace";
import { TaskScope, Cancelled } from "../../utils/task";
import {
  confirm,
  notify,
  showError,
  requireLogin,
  type TapEvent,
} from "../../utils/ui";
import {
  applyTheme,
  currentTheme,
  hasFocusMode,
  type ThemeId,
} from "../../utils/theme";

const labels: Record<Session["phase"], string> = {
  idle: "准备好就开始",
  preparing: "正在准备声音",
  playing: "仔细听，慢慢记",
  waiting: "等你写好",
  paused: "休息一下也没关系",
  confirming: "确认结束这次听写",
  completed: "这次练习完成了",
  error: "声音暂时没跟上",
};

// 各主题的展示文案；状态机与按钮行为三套主题完全一致。
const copy: Record<
  ThemeId,
  {
    playTitle: string;
    playSub: string;
    waitTitle: string;
    waitVoice: string;
    waitTap: string;
    prev: string;
    repeat: string;
    slower: string;
    mark: string;
    marked: string;
    voiceTitle: string;
    pause: string;
    again: string;
    next: string;
    last: string;
    helper: string;
    heardTag: string;
  }
> = {
  std: {
    playTitle: "正在朗读",
    playSub: "朗读时不识别语音，避免误听",
    waitTitle: "慢慢写，不着急",
    waitVoice: "写好后说“写好了”，或者点下方按钮",
    waitTap: "写好后点下方按钮继续",
    prev: "上一项",
    repeat: "重听",
    slower: "慢一点",
    mark: "标记不会",
    marked: "已标记 · 取消",
    voiceTitle: "语音控制",
    pause: "暂停",
    again: "重听",
    next: "写好了，下一项",
    last: "写好了，完成听写 ✓",
    helper: "听写助手",
    heardTag: "语音 · 已转写",
  },
  kids: {
    playTitle: "竖起耳朵听～",
    playSub: "小听读的时候，先不用说话哦",
    waitTitle: "慢慢写，我等你！",
    waitVoice: "写好了点下面的绿色按钮，或者说“写好了”",
    waitTap: "写好了点下面的绿色按钮",
    prev: "上一个",
    repeat: "再读一遍",
    slower: "慢一点",
    mark: "不会写",
    marked: "已标记 · 取消",
    voiceTitle: "用说话来控制",
    pause: "⏸ 暂停",
    again: "🔁 再听",
    next: "写好了 ▶",
    last: "写好了，完成 ✓",
    helper: "💡 小听",
    heardTag: "🎤 你说",
  },
  teen: {
    playTitle: "正在朗读…",
    playSub: "朗读时不识别语音，防止误听",
    waitTitle: "到你写了",
    waitVoice: "写好再继续，不催你",
    waitTap: "写好再继续，不催你",
    prev: "上一项",
    repeat: "重听",
    slower: "慢一点",
    mark: "标记不会",
    marked: "已标记 · 取消",
    voiceTitle: "语音指令",
    pause: "暂停",
    again: "重听",
    next: "写好了，下一项 →",
    last: "写好了，完成听写 ✓",
    helper: "",
    heardTag: "语音 · 已转写",
  },
};
Page({
  data: {
    loading: true,
    error: "",
    phase: "idle",
    label: "准备好就开始",
    index: 1,
    total: 0,
    progress: 0,
    answer: "",
    marked: false,
    speed: 1,
    syncError: "",
    finishing: false,
    voiceEnabled: true,
    voiceIntro: false,
    micState: "off",
    voiceError: "",
    heard: "",
    voiceFeedback: "",
    showVoiceHelp: false,
    theme: "",
    themeStyle: "",
    focusDark: false,
    copy: copy.std,
    title: "准备好就开始",
    subtitle: "",
    indexLabel: "01",
    segments: [] as string[],
    written: 0,
    repeats: 1,
    gap: 0,
    waitClock: "0:00",
  },
  themeId: "std" as ThemeId,
  waitStart: 0,
  waitIndex: -1,
  waitTimer: 0 as ReturnType<typeof setTimeout> | 0,
  session: null as Session | null,
  player: null as AudioPlayer | null,
  recorder: null as ContinuousRecorder | null,
  vad: new SpeechTurns<SessionContext>(),
  listenScope: null as TaskScope | null,
  voiceScope: null as TaskScope | null,
  micLive: false,
  visible: true,
  finishing: false,
  echoUntil: 0,
  beforeEnd: "paused" as Session["phase"],
  interrupt: null as (() => void) | null,
  interruptEnd: null as (() => void) | null,
  async onLoad(options: Record<string, string | undefined>) {
    if (!requireLogin("/pages/practice/index")) return;
    this.player = new AudioPlayer();
    this.recorder = new ContinuousRecorder();
    // 第一次听写先介绍语音控制，用户点开启后才申请录音权限，避免一进来连弹两个授权。
    const voicePreference = readWork<boolean>("voice-enabled");
    this.setData({
      voiceEnabled: voicePreference ?? false,
      voiceIntro: voicePreference === null,
    });
    this.interrupt = () => this.interrupted();
    this.interruptEnd = () => this.resumeAfterInterruption();
    wx.onAudioInterruptionBegin(this.interrupt);
    wx.onAudioInterruptionEnd?.(this.interruptEnd);
    try {
      const session = await readDocument<Session>("session");
      if (!session?.items.length)
        throw new Error("还没有正在进行的听写，请先准备一份清单");
      this.session = session;
      if (session.phase === "completed") {
        // 先渲染出完成状态，保存失败时页面上才有错误提示和“查看听写结果”重试按钮。
        this.render();
        this.setData({ loading: false });
        await this.finish();
        return;
      }
      this.session = {
        ...session,
        phase: ["playing", "preparing", "confirming"].includes(session.phase)
          ? "paused"
          : session.phase,
        round: session.round + 1,
      };
      this.render();
      this.setData({ loading: false });
      wx.setKeepScreenOn?.({ keepScreenOn: this.visible });
      if (this.data.voiceEnabled && this.visible) await this.startListening();
      if (options.autostart === "1" && this.visible) this.action("resume");
    } catch (error) {
      this.setData({
        error: error instanceof Error ? error.message : "听写读取失败",
      });
    } finally {
      this.setData({ loading: false });
    }
  },
  onShow() {
    this.themeId = currentTheme();
    this.setData({ copy: copy[this.themeId] });
    this.applyFocus(true);
    this.visible = true;
    this.render();
    if (this.session) {
      wx.setKeepScreenOn?.({ keepScreenOn: true });
      if (this.data.voiceEnabled) void this.startListening();
    }
  },
  home() {
    wx.switchTab({ url: "/pages/home/index" });
  },
  onHide() {
    this.visible = false;
    this.pauseForBackground();
  },
  onUnload() {
    this.visible = false;
    this.pauseForBackground();
    if (this.interrupt) wx.offAudioInterruptionBegin(this.interrupt);
    if (this.interruptEnd) wx.offAudioInterruptionEnd?.(this.interruptEnd);
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = 0;
  },
  /** 中学主题朗读时切到深色专注模式，等你写和完成时回到浅色。 */
  applyFocus(force = false) {
    const phase = this.session?.phase;
    // Stays on while waiting too: flipping light/dark between words is jarring.
    const focus = Boolean(phase) && phase !== "completed";
    const dark = focus && hasFocusMode(this.themeId);
    if (!force && dark === this.data.focusDark) return;
    applyTheme(this, this.themeId, { focus });
    if (hasFocusMode(this.themeId))
      wx.setNavigationBarTitle({
        title: dark ? "专注模式" : "听见陪你听写",
        fail() {},
      });
  },
  /** “已等待 0:18”：进入等你写时开始计时，换题或离开等待状态时归零。 */
  syncWaitClock() {
    const session = this.session;
    const waiting = session?.phase === "waiting";
    if (!waiting) this.waitStart = 0;
    else if (!this.waitStart || this.waitIndex !== session.index) {
      this.waitStart = Date.now();
      this.waitIndex = session.index;
    }
    const run = waiting && this.visible;
    if (run && !this.waitTimer) this.scheduleWait();
    else if (!run && this.waitTimer) {
      clearTimeout(this.waitTimer);
      this.waitTimer = 0;
    }
    if (waiting) this.tickWait();
  },
  scheduleWait() {
    this.waitTimer = setTimeout(() => {
      this.tickWait();
      if (this.waitTimer) this.scheduleWait();
    }, 1000);
  },
  tickWait() {
    const seconds = Math.max(
      0,
      Math.floor((Date.now() - this.waitStart) / 1000),
    );
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (clock !== this.data.waitClock) this.setData({ waitClock: clock });
  },
  render() {
    const session = this.session;
    if (!session) return;
    const item = session.items[session.index];
    const text = copy[this.themeId];
    const phase = session.phase;
    const completed = phase === "completed";
    this.setData({
      phase,
      label: labels[phase],
      title:
        phase === "playing"
          ? text.playTitle
          : phase === "waiting"
            ? text.waitTitle
            : labels[phase],
      subtitle:
        phase === "waiting"
          ? this.data.voiceEnabled
            ? text.waitVoice
            : text.waitTap
          : phase === "playing"
            ? text.playSub
            : phase === "preparing"
              ? "正在获取朗读音频，请稍候。"
              : completed
                ? "进度已保留，接下来核对答案。"
                : phase === "error"
                  ? "检查网络后，可以重试当前项。"
                  : this.data.voiceEnabled
                    ? "准备好后，说“开始”或点继续。"
                    : "准备好后，点一下继续。",
      indexLabel: String(session.index + 1).padStart(2, "0"),
      segments: session.items.map((entry, index) =>
        !completed && index === session.index
          ? "n"
          : entry.marked
            ? "m"
            : completed || index < session.index
              ? "d"
              : "",
      ),
      written: completed ? session.items.length : session.index,
      repeats: session.settings.repeats,
      gap: session.settings.gap,
      index: session.index + 1,
      total: session.items.length,
      progress: Math.round(
        ((session.phase === "completed"
          ? session.items.length
          : session.index) /
          session.items.length) *
          100,
      ),
      answer: session.settings.showAnswer ? item.answer : "",
      marked: item.marked,
      speed: Math.round(session.settings.speed * 10) / 10,
      error: session.error || "",
    });
    this.applyFocus();
    this.syncWaitClock();
    this.refreshMicState();
  },
  update(session: Session, sync = false) {
    this.session = session;
    this.render();
    try {
      writeLocal("session", session);
    } catch (error) {
      this.setData({
        syncError: error instanceof Error ? error.message : "本机记录保存失败",
      });
    }
    if (sync) void this.sync();
  },
  async sync() {
    try {
      await syncDocument("session");
      this.setData({ syncError: "" });
    } catch (error) {
      if (!(error instanceof Cancelled))
        this.setData({
          syncError:
            error instanceof Error
              ? error.message
              : "云端同步失败，本机已保留进度",
        });
    }
  },
  cancelVoiceRequest() {
    this.voiceScope?.cancel();
    this.voiceScope = null;
    this.vad.reset();
    this.refreshMicState();
  },
  stopListening() {
    this.listenScope?.cancel();
    this.listenScope = null;
    this.micLive = false;
    this.cancelVoiceRequest();
    this.refreshMicState();
  },
  stopAudio() {
    this.player?.stop();
    this.echoUntil = Date.now() + 750;
    this.vad.reset();
  },
  pauseForBackground() {
    wx.setKeepScreenOn?.({ keepScreenOn: false });
    this.stopListening();
    this.stopAudio();
    if (this.session && this.session.phase !== "completed")
      this.update(
        {
          ...this.session,
          phase: ["playing", "preparing", "confirming"].includes(
            this.session.phase,
          )
            ? "paused"
            : this.session.phase,
          round: this.session.round + 1,
        },
        true,
      );
  },
  /** 来电、闹钟等打断：先安全暂停；页面还在前台时提示可以重新开启语音。 */
  interrupted() {
    this.pauseForBackground();
    if (
      this.visible &&
      this.data.voiceEnabled &&
      this.session?.phase !== "completed"
    )
      this.setData({ voiceError: "声音被其他应用打断，语音控制已暂停" });
    this.refreshMicState();
  },
  resumeAfterInterruption() {
    if (!this.visible || !this.session || this.session.phase === "completed")
      return;
    wx.setKeepScreenOn?.({ keepScreenOn: true });
    if (this.data.voiceEnabled) void this.startListening();
  },
  togglePlayback() {
    this.action(
      ["playing", "preparing"].includes(this.data.phase)
        ? "pause"
        : this.data.phase === "waiting"
          ? "repeat"
          : "resume",
    );
  },
  tapAction(event: TapEvent) {
    this.action(event.currentTarget.dataset.intent as Intent);
  },
  action(intent: Intent, round?: number, fromVoice = false) {
    const current = this.session;
    round ??= current?.round;
    if (
      !current ||
      round !== current.round ||
      !this.visible ||
      ["completed", "confirming"].includes(current.phase)
    )
      return false;
    if (intent === "explain" || intent === "unknown") return false;
    if (!fromVoice) this.cancelVoiceRequest();
    this.vad.reset();
    // Already waiting for handwriting: "等一下" must not force another playback.
    if (intent === "pause" && current.phase === "waiting") return true;
    if (intent === "end")
      this.beforeEnd = ["playing", "preparing", "confirming"].includes(
        current.phase,
      )
        ? "paused"
        : current.phase;
    const next =
      !fromVoice && intent === "mark" && current.items[current.index].marked
        ? {
            ...current,
            items: current.items.map((item, index) =>
              index === current.index ? { ...item, marked: false } : item,
            ),
          }
        : transition(current, intent, round);
    if (next === current) return false;
    if (isPlaybackCommand(intent)) this.stopAudio();
    if (next.index !== current.index)
      this.setData({ heard: "", voiceFeedback: "" });
    this.update(next, ["paused", "waiting", "completed"].includes(next.phase));
    if (next.phase === "completed") void this.finish();
    else if (next.phase === "confirming") void this.confirmEnd();
    else if (next.phase === "preparing" && next.round !== current.round)
      void this.readCurrent();
    return true;
  },
  async confirmEnd() {
    const current = this.session;
    if (!current || current.phase !== "confirming") return;
    const accepted = await confirm(
      "结束这次听写？",
      `已经写完 ${current.index} 项。还没听写的项目会留作待核对。`,
      "结束听写",
    );
    if (!this.visible || this.session?.round !== current.round) return;
    if (accepted) {
      this.update({
        ...current,
        phase: "completed",
        ended: Date.now(),
        confirmedCount: current.index,
        round: current.round + 1,
      });
      await this.finish();
    } else
      this.update(
        { ...current, phase: this.beforeEnd, round: current.round + 1 },
        true,
      );
  },
  async readCurrent() {
    const session = this.session;
    if (!session || !this.visible) return;
    const round = session.round;
    try {
      await this.player!.playItem(
        session.items[session.index],
        session.settings,
        (state) => {
          if (
            !this.visible ||
            this.session?.round !== round ||
            state === "idle"
          )
            return;
          this.update({
            ...this.session,
            phase: state === "playing" ? "playing" : "preparing",
          });
        },
      );
      if (this.visible && this.session?.round === round) {
        this.echoUntil = Date.now() + 750;
        this.update({ ...this.session, phase: "waiting" }, true);
      }
    } catch (error) {
      if (
        !(error instanceof Cancelled) &&
        this.visible &&
        this.session?.round === round
      )
        this.update(
          {
            ...this.session,
            phase: "error",
            error:
              error instanceof Error ? error.message : "朗读失败，请重读当前项",
          },
          true,
        );
    }
  },
  refreshMicState() {
    let micState = "off";
    if (
      this.data.voiceEnabled &&
      this.visible &&
      this.session?.phase !== "completed"
    ) {
      micState = this.data.voiceError
        ? "error"
        : !this.listenScope
          ? "off"
          : !this.micLive
            ? "starting"
            : this.voiceScope
              ? "processing"
              : !this.canHear()
                ? "muted"
                : this.vad.speaking
                  ? "speech"
                  : "listening";
    }
    if (micState !== this.data.micState) this.setData({ micState });
  },
  canHear() {
    return Boolean(
      this.visible &&
      this.data.voiceEnabled &&
      this.micLive &&
      this.session &&
      ["waiting", "idle", "paused", "error"].includes(this.session.phase) &&
      Date.now() >= this.echoUntil,
    );
  },
  async startListening() {
    if (
      this.listenScope ||
      !this.session ||
      !this.visible ||
      !this.data.voiceEnabled ||
      ["completed", "confirming"].includes(this.session.phase)
    )
      return;
    const scope = (this.listenScope = new TaskScope());
    this.setData({ voiceError: "" });
    this.refreshMicState();
    try {
      this.recorder ||= new ContinuousRecorder();
      await this.recorder.start(
        scope,
        (frame) => this.hearFrame(frame),
        (error) => {
          if (this.listenScope === scope) this.microphoneFailed(error);
        },
      );
      scope.check();
      this.micLive = true;
      this.refreshMicState();
    } catch (error) {
      if (!(error instanceof Cancelled) && this.listenScope === scope)
        this.microphoneFailed(error);
    }
  },
  microphoneFailed(error: unknown) {
    this.stopListening();
    this.setData({
      voiceError:
        error instanceof Error ? error.message : "语音控制暂不可用，请重试",
    });
    this.refreshMicState();
  },
  hearFrame(frame: ArrayBuffer) {
    if (!this.canHear() || this.voiceScope || !this.session) {
      this.vad.reset();
      this.refreshMicState();
      return;
    }
    const turn = this.vad.push(frame, sessionContext(this.session));
    this.refreshMicState();
    if (turn) void this.voiceCommand(turn.wave, turn.context);
  },
  async voiceCommand(wave: ArrayBuffer, context: SessionContext) {
    if (
      !this.session ||
      !this.canHear() ||
      this.voiceScope ||
      !isCurrentSessionTurn(context, this.session)
    )
      return;
    const scope = (this.voiceScope = new TaskScope());
    const timeout = setTimeout(() => {
      if (this.voiceScope === scope)
        this.microphoneFailed(
          new Error("语音识别等待较久，请检查网络后重新开启"),
        );
    }, 20000);
    this.refreshMicState();
    try {
      const transcript = await ai<{ text: string; final: boolean }>(
        "asr",
        { audio: wx.arrayBufferToBase64(wave), mime: "audio/wav" },
        scope,
      );
      scope.check();
      if (
        !this.session ||
        !this.visible ||
        !this.data.voiceEnabled ||
        !isCurrentSessionTurn(context, this.session)
      )
        return;
      if (transcript.final !== true || !transcript.text.trim()) return;
      const text = transcript.text.trim();
      this.setData({ heard: text, voiceFeedback: "" });
      const parsed = dictationCommand(text, context.phase);
      let intent = parsed.intent;
      if (parsed.infer) {
        const reply = await ai<SessionAgentReply>(
          "session-agent",
          {
            text,
            context: { ...context, allowHints: false },
            history: [],
          },
          scope,
        );
        scope.check();
        // This page only accepts controls. Explanations and chat never render or play.
        intent = reply.type === "control" ? reply.command : "unknown";
      }
      if (
        !this.session ||
        !this.visible ||
        !this.data.voiceEnabled ||
        !isCurrentSessionTurn(context, this.session)
      )
        return;
      const applied = this.action(intent, context.round, true);
      this.setData({
        heard: text,
        voiceFeedback: applied
          ? intent === "pause" && context.phase === "waiting"
            ? "好，我等你写好"
            : `已执行：${commandLabels[intent as keyof typeof commandLabels]}`
          : "没有切换题目。可以说“再读一遍”“写好了”或“等一下”。",
      });
    } catch (error) {
      if (!(error instanceof Cancelled) && this.voiceScope === scope)
        this.microphoneFailed(error);
    } finally {
      clearTimeout(timeout);
      if (this.voiceScope === scope) {
        this.voiceScope = null;
        this.refreshMicState();
      }
    }
  },
  voiceToggle(event: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    this.setVoice(event.detail.value);
  },
  enableVoice() {
    this.setVoice(true);
  },
  skipVoice() {
    this.setVoice(false);
  },
  setVoice(enabled: boolean) {
    this.setData({
      voiceIntro: false,
      voiceEnabled: enabled,
      voiceError: "",
      heard: "",
      voiceFeedback: "",
    });
    try {
      saveWork("voice-enabled", enabled);
    } catch (error) {
      showError(error);
    }
    this.render();
    if (enabled) void this.startListening();
    else this.stopListening();
  },
  retryListening() {
    void this.startListening();
  },
  voiceHelp() {
    this.setData({ showVoiceHelp: !this.data.showVoiceHelp });
  },
  permissions() {
    wx.openSetting({});
  },
  async finish() {
    if (!this.session || this.finishing) return;
    this.finishing = true;
    this.setData({ finishing: true });
    this.stopListening();
    this.stopAudio();
    const session = this.session,
      key = `history:${session.id}`;
    try {
      let previous: HistoryDocument | null;
      try {
        previous = await readDocument<HistoryDocument>(key);
      } catch (error) {
        // 离线时没有云端记录可读：用本机的（没有就新建），核对页可以完全离线工作。
        if (!(error instanceof APIError) || error.status !== 0) throw error;
        previous = localDocument<HistoryDocument>(key);
      }
      if (!previous)
        writeLocal(key, {
          session,
          results: session.items.map(() => ({
            recognized: "",
            status: "待确认",
            reason: "尚未核对",
            confirmed: false,
          })),
        });
      let syncNotice = "";
      try {
        await syncDocument(key);
        await syncDocument("session");
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        syncNotice =
          error instanceof APIError && error.status !== 0
            ? `结果已存在本机，同步未完成：${error.message}`
            : "暂时没联网，结果已存在本机，联网后会同步";
      }
      wx.redirectTo({
        url: `/pages/result/index?id=${encodeURIComponent(session.id)}`,
        success: () => {
          if (syncNotice) notify(syncNotice);
        },
        fail: () => {
          this.finishing = false;
          this.setData({
            finishing: false,
            syncError: "结果页面未打开，点击下方按钮重试",
          });
        },
      });
    } catch (error) {
      if (!(error instanceof Cancelled))
        this.setData({
          syncError:
            error instanceof Error ? error.message : "保存未完成，请重试",
        });
      this.finishing = false;
      this.setData({ finishing: false });
    }
  },
  finishRetry() {
    void this.finish();
  },
});
