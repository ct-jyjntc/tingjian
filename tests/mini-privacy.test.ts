import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("mini privacy disclosure names current processors and avoids stale collection claims", () => {
  const page = readFileSync("wechat/pages/privacy/index.wxml", "utf8");
  assert.match(page, /2026-10-14/);
  assert.match(page, /WechatSI/);
  assert.match(page, /腾讯云语音合成/);
  assert.doesNotMatch(page, /Microsoft Edge/);
  assert.match(page, /你主动保存的头像除外/);
  assert.match(page, /失败摘要及扣点退还/);
  assert.match(page, /EdgeOne/);
  assert.match(page, /初次使用默认关闭/);
  assert.doesNotMatch(page, /语音控制默认开启|看不到学习内容|30 天后自动删除/);
  assert.match(page, /到期不再复用/);
});
