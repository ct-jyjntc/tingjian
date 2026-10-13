/**
 * 界面主题：同一套页面结构，三套视觉。
 * 颜色、圆角、描边和阴影都是 CSS 变量，页面通过 <page-meta page-style> 注入，
 * 自定义 tabBar 等组件通过继承拿到同一组变量。
 */
export type ThemeId = "kids" | "teen" | "std";

export interface ThemeOption {
  id: ThemeId;
  name: string;
  audience: string;
  description: string;
  swatches: string[];
}

type Tokens = Record<string, string>;

const base: Tokens = {
  "--surface": "#ffffff",
  "--on-accent": "#ffffff",
  "--card-border": "1rpx solid transparent",
  "--btn-border": "0 solid transparent",
};

const tokens: Record<ThemeId, Tokens> = {
  // 小学：糖果色、厚底按钮、大圆角
  kids: {
    // 自定义 tabBar 占用的高度（不含安全区），底部浮条和留白按它计算。
    "--tabbar-h": "186rpx",
    ...base,
    "--card-border": "4rpx solid #f1e0c0",
    "--radius-btn": "36rpx",
    "--blue": "#4db8ff",
    "--blue-soft": "#e3f4ff",
    "--blue-ink": "#16679f",
    "--grape": "#a685ff",
    "--grape-soft": "#efe8ff",
    "--grape-ink": "#6a46d6",
    "--pink": "#ff9ec7",
    "--on-success": "#3b2a5c",
    "--btn-success-shadow": "0 10rpx 0 #36ae57",
    "--btn-danger-shadow": "0 10rpx 0 #e04848",
    "--btn-ghost-shadow": "0 10rpx 0 #f1e0c0",
    "--btn-ghost-border": "4rpx solid #f1e0c0",
    "--font-display": '"Yuanti SC", "YouYuan", "PingFang SC", sans-serif',
    "--display-weight": "700",
    "--focus-bg": "#fff5e1",
    "--focus-ink": "#3b2a5c",
    "--paper": "#fff5e1",
    "--surface-2": "#fff0d2",
    "--surface-3": "#fffaf0",
    "--ink": "#3b2a5c",
    "--ink-2": "#5a4a7a",
    "--muted": "#6e6088",
    "--muted-2": "#a99dbb",
    "--line": "#f6e7c9",
    "--line-strong": "#f1e0c0",
    "--accent": "#ffc83d",
    "--accent-strong": "#e8a516",
    "--accent-soft": "#fff1c2",
    "--accent-ink": "#3b2a5c",
    "--on-accent": "#3b2a5c",
    "--highlight": "#ffd45c",
    "--highlight-soft": "#fff1c2",
    "--on-highlight": "#3b2a5c",
    "--success": "#5ed17a",
    "--success-soft": "#ddf6e3",
    "--success-ink": "#1e6e33",
    "--danger": "#ff6b6b",
    "--danger-soft": "#ffe3e3",
    "--danger-ink": "#b02f2f",
    "--warn-soft": "#fff4d6",
    "--warn-ink": "#8a6200",
    "--radius-card": "44rpx",
    "--card-shadow": "0 8rpx 0 #f1e0c0",
    "--btn-shadow": "0 8rpx 0 #e8a516",
    "--tab-bg": "#ffffff",
    "--tab-selected": "#ffc83d",
    "--tab-selected-ink": "#3b2a5c",
    "--nav-bg": "#fff5e1",
    "--hero-bg": "#ffc83d",
    "--hero-ink": "#3b2a5c",
    "--hero-ink-2": "#5a4a7a",
    "--hero-btn-bg": "#3b2a5c",
    "--hero-btn-ink": "#ffffff",
    "--player-bg": "#4db8ff",
    "--player-ring": "rgba(255, 255, 255, 0.45)",
    "--player-core": "#ffffff",
    "--player-bar": "#3b2a5c",
    "--accent-btn": "#ffc83d",
    "--success-btn": "#5ed17a",
    "--danger-btn": "#ff6b6b",
    "--on-danger": "#3b2a5c",
  },
  // 中学：粗描边贴纸、偏移阴影、电光蓝 × 荧光绿
  teen: {
    // 自定义 tabBar 占用的高度（不含安全区），底部浮条和留白按它计算。
    "--tabbar-h": "150rpx",
    ...base,
    "--blue": "#7fd8ff",
    "--blue-soft": "#e0f6ff",
    "--blue-ink": "#0b6f9e",
    "--grape": "#b9a4ff",
    "--grape-soft": "#efeaff",
    "--grape-ink": "#5b3fd1",
    "--pink": "#ffd43b",
    "--on-success": "#14151f",
    "--btn-success-shadow": "6rpx 6rpx 0 #14151f",
    "--btn-danger-shadow": "6rpx 6rpx 0 #14151f",
    "--btn-ghost-shadow": "6rpx 6rpx 0 #14151f",
    "--btn-ghost-border": "3rpx solid #14151f",
    "--font-display": '"PingFang SC", "HarmonyOS Sans SC", sans-serif',
    "--display-weight": "900",
    "--focus-bg": "#14151f",
    "--focus-ink": "#ffffff",
    "--paper": "#f2f3f7",
    "--surface-2": "#e9ebf3",
    "--surface-3": "#f7f8fb",
    "--ink": "#14151f",
    "--ink-2": "#33364a",
    "--muted": "#5e6175",
    "--muted-2": "#9a9db0",
    "--line": "#e1e3ec",
    "--line-strong": "#c9ccda",
    "--accent": "#3d5afe",
    "--accent-strong": "#14151f",
    "--accent-soft": "#e3e8ff",
    "--accent-ink": "#2f49e0",
    "--highlight": "#c7f33d",
    "--highlight-soft": "#effcc7",
    "--on-highlight": "#14151f",
    "--success": "#2fbf71",
    "--success-soft": "#dcf7e8",
    "--success-ink": "#12693c",
    "--danger": "#ff5a5f",
    "--danger-soft": "#ffe2e3",
    "--danger-ink": "#b3242e",
    "--warn-soft": "#fff4cc",
    "--warn-ink": "#7d5f00",
    "--radius-card": "24rpx",
    "--radius-btn": "20rpx",
    "--card-border": "3rpx solid #14151f",
    "--btn-border": "3rpx solid #14151f",
    "--card-shadow": "6rpx 6rpx 0 #14151f",
    "--btn-shadow": "6rpx 6rpx 0 #14151f",
    "--tab-bg": "#ffffff",
    "--tab-selected": "#c7f33d",
    "--tab-selected-ink": "#14151f",
    "--nav-bg": "#f2f3f7",
    "--hero-bg": "#3d5afe",
    "--hero-ink": "#ffffff",
    "--hero-ink-2": "#dfe4ff",
    "--hero-btn-bg": "#c7f33d",
    "--hero-btn-ink": "#14151f",
    "--player-bg": "#14151f",
    "--player-ring": "rgba(199, 243, 61, 0.45)",
    "--player-core": "#c7f33d",
    "--player-bar": "#14151f",
    "--accent-btn": "#3d5afe",
    "--success-btn": "#2fbf71",
    "--danger-btn": "#ff5a5f",
    "--on-danger": "#14151f",
  },
  // 普通：「暖阳」暖白 + 活力橙，扁平几何
  std: {
    // 自定义 tabBar 占用的高度（不含安全区），底部浮条和留白按它计算。
    "--tabbar-h": "150rpx",
    ...base,
    "--blue": "#6c9bff",
    "--blue-soft": "#e3ecff",
    "--blue-ink": "#2f5bc4",
    "--grape": "#ffb4a2",
    "--grape-soft": "#ffe6ee",
    "--grape-ink": "#a13a52",
    "--pink": "#ffb4a2",
    "--on-success": "#ffffff",
    "--btn-success-shadow": "0 8rpx 0 #0d5a4c",
    "--btn-danger-shadow": "0 8rpx 0 #922028",
    "--btn-ghost-shadow": "0 8rpx 0 #f1e6da",
    "--btn-ghost-border": "0 solid transparent",
    "--font-display": '"PingFang SC", sans-serif',
    "--display-weight": "800",
    "--focus-bg": "#fff7ee",
    "--focus-ink": "#2b2118",
    "--paper": "#fff7ee",
    "--surface-2": "#f7eee4",
    "--surface-3": "#fffbf6",
    "--ink": "#2b2118",
    "--ink-2": "#4a3d33",
    "--muted": "#7a6b5f",
    "--muted-2": "#a89a8e",
    "--line": "#f1e6da",
    "--line-strong": "#e8d9c8",
    "--accent": "#ff6b2c",
    "--accent-strong": "#d9531c",
    "--accent-soft": "#ffe3d3",
    "--accent-ink": "#b8430f",
    "--highlight": "#ffc93c",
    "--highlight-soft": "#fff1c9",
    "--on-highlight": "#2b2118",
    "--success": "#1fb59a",
    "--success-soft": "#d8f4ec",
    "--success-ink": "#106656",
    "--danger": "#e8484f",
    "--danger-soft": "#fde2e1",
    "--danger-ink": "#b8323a",
    "--warn-soft": "#fff4d6",
    "--warn-ink": "#7d5600",
    "--radius-card": "40rpx",
    "--radius-btn": "999rpx",
    "--card-shadow": "0 8rpx 28rpx rgba(90, 50, 20, 0.06)",
    "--btn-shadow": "0 8rpx 0 #8f360f",
    "--tab-bg": "#ffffff",
    "--tab-selected": "#ffe3d3",
    "--tab-selected-ink": "#a83c0d",
    "--nav-bg": "#fff7ee",
    "--hero-bg": "#c44b16",
    "--hero-ink": "#ffffff",
    "--hero-ink-2": "#ffffff",
    "--hero-btn-bg": "#ffffff",
    "--hero-btn-ink": "#b8430f",
    "--player-bg": "#ff6b2c",
    "--player-ring": "rgba(255, 255, 255, 0.4)",
    "--player-core": "#ffffff",
    "--player-bar": "#ff6b2c",
    "--accent-btn": "#c44b16",
    "--success-btn": "#15806c",
    "--danger-btn": "#c8333b",
    "--on-danger": "#ffffff",
  },
};

export const THEMES: ThemeOption[] = [
  {
    id: "kids",
    name: "小学",
    audience: "小听陪你写",
    description: "糖果色、大按钮，适合小学生",
    swatches: ["#ffc83d", "#4db8ff", "#5ed17a"],
  },
  {
    id: "teen",
    name: "中学",
    audience: "听感 Pro",
    description: "贴纸描边、电光蓝，更酷一点",
    swatches: ["#3d5afe", "#c7f33d", "#14151f"],
  },
  {
    id: "std",
    name: "普通",
    audience: "暖阳",
    description: "暖白配活力橙，简洁好用",
    swatches: ["#ff6b2c", "#ffc93c", "#1fb59a"],
  },
];

const KEY = "tingjian:theme:v1";
export const DEFAULT_THEME: ThemeId = "std";

export function isTheme(value: unknown): value is ThemeId {
  return value === "kids" || value === "teen" || value === "std";
}

export function currentTheme(): ThemeId {
  try {
    const saved = wx.getStorageSync(KEY);
    return isTheme(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function themeTokens(id: ThemeId): Tokens {
  return tokens[id];
}

export function themeStyle(id: ThemeId): string {
  return Object.entries(tokens[id])
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
}

type Themed = {
  setData(data: Record<string, unknown>): void;
  data: Record<string, any>;
  getTabBar?: () => { setData(data: Record<string, unknown>): void } | null;
};

/** Teen practice switches to a dark focus stage; other themes keep their paper. */
export function hasFocusMode(id: ThemeId = currentTheme()) {
  return id === "teen";
}

/**
 * Call from every page's onShow so a theme picked elsewhere takes effect on return.
 * `focus` asks for the dark listening stage (only the teen theme has one).
 */
export function applyTheme(
  page: Themed,
  id: ThemeId = currentTheme(),
  options: { focus?: boolean } = {},
) {
  const t = tokens[id];
  const dark = Boolean(options.focus) && hasFocusMode(id);
  // 专注模式把页面纸色也换成深色，否则 page 背景仍是浅色。
  const style = dark
    ? `${themeStyle(id)};--paper:${t["--focus-bg"]}`
    : themeStyle(id);
  const background = dark ? t["--focus-bg"] : t["--paper"];
  if (
    page.data.theme !== id ||
    page.data.themeStyle !== style ||
    page.data.focusDark !== dark
  )
    page.setData({
      theme: id,
      themeStyle: style,
      themeAccent: t["--accent-ink"],
      themeTrack: t["--line-strong"],
      themeBackground: background,
      focusDark: dark,
    });
  const api = wx as unknown as Record<string, unknown>;
  if (typeof api.setNavigationBarColor === "function")
    wx.setNavigationBarColor({
      frontColor: dark ? "#ffffff" : "#000000",
      backgroundColor: dark ? background : t["--nav-bg"],
      fail() {},
    });
  if (typeof api.setBackgroundColor === "function")
    wx.setBackgroundColor({
      backgroundColor: background,
      backgroundColorTop: background,
      backgroundColorBottom: background,
      fail() {},
    });
  const bar = typeof page.getTabBar === "function" ? page.getTabBar() : null;
  bar?.setData({ theme: id, themeStyle: style });
}

/** Color for native controls (checkbox, switch, slider, modal buttons). */
export function accentInk(id: ThemeId = currentTheme()) {
  return tokens[id]["--accent-ink"];
}

export function saveTheme(id: ThemeId) {
  wx.setStorageSync(KEY, id);
}

const ASKED_KEY = "tingjian:theme-asked:v1";
/** First visit only: offer the grade-level picker until a theme is chosen or skipped. */
export function shouldAskTheme() {
  try {
    return !isTheme(wx.getStorageSync(KEY)) && !wx.getStorageSync(ASKED_KEY);
  } catch {
    return false;
  }
}

export function markThemeAsked() {
  try {
    wx.setStorageSync(ASKED_KEY, 1);
  } catch {
    // Storage full: the picker may show again next time, which is harmless.
  }
}
