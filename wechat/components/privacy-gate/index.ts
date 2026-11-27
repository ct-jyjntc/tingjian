type Resolve = (result: { event: string; buttonId?: string }) => void;
Component({
  data: { visible: false, accepted: false },
  options: { styleIsolation: "apply-shared" },
  lifetimes: {
    attached() {
      this.pending = new Set<Resolve>();
    },
    detached() {
      this.rejectPrivacy();
    },
  },
  pageLifetimes: {
    show() {
      wx.onNeedPrivacyAuthorization((callback) => {
        // Upstream typings incorrectly call this parameter GeneralCallbackResult;
        // the official API and examples specify a resolve function.
        const resolve = callback as unknown as Resolve;
        this.pending.add(resolve);
        if (!this.data.visible)
          this.setData({ visible: true, accepted: false });
        resolve({ event: "exposureAuthorization" });
      });
    },
    hide() {
      this.rejectPrivacy();
    },
  },
  methods: {
    changeConsent(event: WechatMiniprogram.CheckboxGroupChange) {
      this.setData({ accepted: event.detail.value.includes("agree") });
    },
    agreePrivacy() {
      if (!this.data.accepted) return;
      for (const resolve of this.pending)
        resolve({ event: "agree", buttonId: "privacy-agree" });
      this.pending.clear();
      this.setData({ visible: false, accepted: false });
    },
    rejectPrivacy() {
      for (const resolve of this.pending || []) resolve({ event: "disagree" });
      this.pending?.clear();
      this.setData({ visible: false, accepted: false });
    },
    openContract() {
      wx.openPrivacyContract({
        fail: () => wx.navigateTo({ url: "/pages/privacy/index" }),
      });
    },
  },
} as WechatMiniprogram.Component.Options<
  { visible: boolean; accepted: boolean },
  {},
  {
    changeConsent(event: WechatMiniprogram.CheckboxGroupChange): void;
    agreePrivacy(): void;
    rejectPrivacy(): void;
    openContract(): void;
  },
  [],
  { pending: Set<Resolve> }
>);
