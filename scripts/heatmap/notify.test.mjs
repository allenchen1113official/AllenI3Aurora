import test from "node:test";
import assert from "node:assert/strict";
import { shouldNotify, buildHeatmapMail, cleanSummary, dateParts, taipeiDot } from "./notify-core.mjs";

// 2026-12-16 21:00 台北 = 13:00Z
const NOW = Date.parse("2026-12-16T13:00:00Z");
const hm = (o = {}) => ({
  date: "2026.12.16", updatedAt: "2026-12-16T13:15:00.555Z",
  summary: "今天台股上演大逆轉！加權指數尾盤拉回。，電子權值股帶頭反攻…完整熱力圖看這裡👇",
  listed: { title: "上市 · TWSE", subtitle: "市值前 100 大代表股", drive: "https://drive.google.com/thumbnail?id=A&sz=w1600" },
  otc: { title: "上櫃 · TPEx", subtitle: "市值前 50 大代表股", drive: "https://drive.google.com/thumbnail?id=B&sz=w1600" },
  ...o,
});

test("台北日期：UTC 前一天晚上 16:00 以後已是台北隔天", () => {
  assert.equal(taipeiDot(Date.parse("2026-12-15T16:30:00Z")), "2026.12.16");
  assert.deepEqual(dateParts("2026.12.16"), { md: "12/16", wd: "三", full: "2026/12/16（三）" });
});

test("寄送條件", () => {
  assert.equal(shouldNotify(hm(), NOW).ok, true);
  assert.equal(shouldNotify(hm({ date: "2026.12.15" }), NOW).ok, false, "不是今天不寄");
  assert.equal(shouldNotify(hm({ otc: { title: "x" } }), NOW).ok, false, "上櫃圖還沒接上不寄");
  assert.equal(shouldNotify(hm({ notified: { date: "2026.12.16" } }), NOW).ok, false, "當日寄過不重寄");
  assert.equal(shouldNotify(hm({ notified: { date: "2026.12.15" } }), NOW).ok, true, "前一天的紀錄不影響今天");
  assert.equal(shouldNotify(null, NOW).ok, false);
});

test("盤勢摘要清理", () => {
  assert.equal(cleanSummary("A。，B…完整熱力圖看這裡👇"), "A。B…", "原文已截斷的…保留");
  assert.equal(cleanSummary("字".repeat(200), 10), "字".repeat(10) + "…");
});

test("信件內容：品牌、圖卡、連結、跳脫", () => {
  const m = buildHeatmapMail(hm({ summary: "<b>注入</b>" }), { now: NOW });
  assert.match(m.subject, /^【艾倫報報】✅ 今日台股熱力圖已上線｜12\/16（三）上市／上櫃$/);
  assert.match(m.html, /艾倫報報/);
  assert.match(m.html, /thumbnail\?id=A/);
  assert.match(m.html, /thumbnail\?id=B/);
  assert.match(m.html, /heatmap\.html/);
  assert.match(m.html, /admin\/pilotone\/#review/);
  assert.match(m.html, /21:15/, "更新時間以台北時間顯示");
  assert.ok(!m.html.includes("<b>注入</b>"), "摘要須跳脫");
  assert.ok(!/linear-gradient/.test(m.html.replace(/background-image:linear-gradient[^;]*;/g, "")), "漸層一律搭配實色底（Outlook）");
  assert.match(m.text, /2026\/12\/16（三）/);
  assert.match(m.text, /finance\/heatmap\/20261216/);
});
