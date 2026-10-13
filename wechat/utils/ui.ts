import { accentInk } from "./theme";
import { signedIn, onSessionExpired } from "./api";
import { Cancelled } from "./task";
export function notify(message: string) {
  wx.showToast({ title: message, icon: "none", duration: 3000 });
}
export function showError(error: unknown) {
  if (error instanceof Cancelled) return;
  notify(error instanceof Error ? error.message : "操作未完成，请重试");
}
export function confirm(title: string, content: string, confirmText = "确定") {
  return new Promise<boolean>((resolve) =>
    wx.showModal({
      title,
      content,
      confirmText,
      confirmColor: accentInk(),
      success: (result) => resolve(result.confirm),
      fail: () => resolve(false),
    }),
  );
}
// Where to continue after logging in. Only kept for one login trip, and only briefly.
const destinationTTL = 10 * 60 * 1000;
let loginDestination = { url: "", at: 0 };
export function requireLogin(
  destination = "",
  message = "登录后开始练习，记录会保存在你的账号中",
) {
  if (signedIn()) return true;
  loginDestination = /^\/pages\/(editor|practice|result)\/index(?:\?|$)/.test(
    destination,
  )
    ? { url: destination, at: Date.now() }
    : { url: "", at: 0 };
  notify(message);
  wx.switchTab({ url: "/pages/profile/index" });
  return false;
}
export function continueAfterLogin() {
  const { url, at } = loginDestination;
  loginDestination = { url: "", at: 0 };
  if (url && Date.now() - at < destinationTTL)
    wx.navigateTo({ url, fail: () => notify("页面未打开，请重试") });
  else wx.switchTab({ url: "/pages/home/index" });
}
function currentPages(): WechatMiniprogram.Page.Instance<
  WechatMiniprogram.IAnyObject,
  WechatMiniprogram.IAnyObject
>[] {
  return typeof getCurrentPages === "function" ? getCurrentPages() : [];
}
function currentPath() {
  const page = currentPages().pop();
  if (!page?.route) return "";
  const query = Object.entries(page.options || {})
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join("&");
  return `/${page.route}${query ? `?${query}` : ""}`;
}
let expiredAt = 0;
onSessionExpired(() => {
  // Several requests can fail together; send the user to login once.
  if (Date.now() - expiredAt < 3000) return;
  expiredAt = Date.now();
  requireLogin(currentPath(), "登录已过期，请重新登录，本机记录仍保留");
});
const stackLimit = 9;
/**
 * Open a non-tab page without growing the page stack: if that page is already
 * open further down, go back to it and replace it with a fresh copy.
 */
export function openPage(url: string, replace = false) {
  const route = url.split("?")[0].replace(/^\//, "");
  const pages = currentPages();
  const index = pages.findIndex((page) => page.route === route);
  const fail = () => notify("页面未打开，请重试");
  if (index >= 0 && index < pages.length - 1)
    wx.navigateBack({
      delta: pages.length - 1 - index,
      success: () => wx.redirectTo({ url, fail }),
      fail,
    });
  else if (replace || index >= 0 || pages.length >= stackLimit)
    wx.redirectTo({ url, fail });
  else wx.navigateTo({ url, fail });
}
export function dateLabel(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
export type InputEvent = WechatMiniprogram.CustomEvent<{ value: string }>;
export type TapEvent = WechatMiniprogram.BaseEvent;
