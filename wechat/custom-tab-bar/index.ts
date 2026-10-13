import { currentTheme, themeStyle, type ThemeId } from "../utils/theme";

// Icon file suffix for idle / selected tabs in each theme (see build-miniprogram icons).
const iconSuffix: Record<ThemeId, [string, string]> = {
  kids: ["", "-active"],
  teen: ["-light", "-active"],
  std: ["", "-warm"],
};
const theme = currentTheme();
Component({
  data: {
    selected: 0,
    // Pages hide the bar while a bottom sheet is open; it sits above page layers.
    hidden: false,
    theme,
    themeStyle: themeStyle(theme),
    idleIcon: iconSuffix[theme][0],
    activeIcon: iconSuffix[theme][1],
    tabs: [
      { path: "/pages/home/index", label: "听写", icon: "home", emoji: "🏠" },
      {
        path: "/pages/library/index",
        label: "练习本",
        icon: "book",
        emoji: "📒",
      },
      {
        path: "/pages/profile/index",
        label: "我的",
        icon: "user",
        emoji: "😊",
      },
    ],
  },
  observers: {
    theme(id: ThemeId) {
      const [idleIcon, activeIcon] = iconSuffix[id] || iconSuffix.std;
      if (
        idleIcon !== this.data.idleIcon ||
        activeIcon !== this.data.activeIcon
      )
        this.setData({ idleIcon, activeIcon });
    },
  },
  methods: {
    switchTab(event: WechatMiniprogram.BaseEvent) {
      const index = Number(event.currentTarget.dataset.index);
      const tab = this.data.tabs[index];
      if (!tab || index === this.data.selected) return;
      wx.switchTab({ url: tab.path });
    },
  },
});
