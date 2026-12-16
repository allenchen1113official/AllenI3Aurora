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

import { parseTaiex, parseTpex, buildNote } from "./index-parse.mjs";

test("指數解析：各種社群文案寫法", () => {
  assert.deepEqual(parseTaiex("加權指數盤中一度重挫逾1,200點、最低見34,847，尾盤硬是拉回，終場收36,866.52點，上漲764.46點（+2.12%），成交"),
    { index: "36,866.52", change: "+764.46", changePct: "+2.12%", up: true });
  assert.deepEqual(parseTaiex("加權指數收44,920.14點，下跌291.69點(-0.65%)，台積電-1.69%拖累"),
    { index: "44,920.14", change: "-291.69", changePct: "-0.65%", up: false });
  assert.deepEqual(parseTaiex("加權指數收 49,822.55 點，上漲約 0.22%。"),
    { index: "49,822.55", change: "", changePct: "+0.22%", up: true });
  assert.equal(parseTaiex("台積電雖回檔2.27%收2,370元拖累大盤"), null, "個股股價不當指數");
  assert.deepEqual(parseTpex("櫃買指數收326.23點，跌8.01點、跌幅2.40%，矽晶圓"),
    { index: "326.23", change: "-8.01", changePct: "-2.40%", up: false });
  assert.deepEqual(parseTpex("櫃買指數只小跌 0.3% 收 386.10 點。"),
    { index: "386.10", change: "", changePct: "-0.30%", up: false });
  assert.deepEqual(parseTpex("櫃買指數今天收387.37點，下跌1.83%，前50大代表股中，穩懋逆勢漲停+10.00%"),
    { index: "387.37", change: "", changePct: "-1.83%", up: false });
  assert.equal(parseTpex("上櫃權值股多數收低，群聯-2.85%"), null, "文案沒有櫃買指數就回 null");
});

test("備註依當日數字重組；取不到的指數不寫", () => {
  const n = buildNote("20261216", { index: "36,866.52", changePct: "+2.12%" }, null);
  assert.match(n, /2026\/12\/16 收盤：加權指數收 36,866\.52（\+2\.12%）。/);
  assert.match(n, /finance\/heatmap\/20261216/);
  assert.ok(!/櫃買/.test(n));
  assert.ok(!/2026\/12\/16 收盤/.test(buildNote("20261216", null, null)));
});

test("通知信只帶當日指數", () => {
  const base = hm({ taiex: { name: "加權指數 TAIEX", index: "36,866.52", change: "+764.46", changePct: "+2.12%", up: true }, tpex: { name: "櫃買指數 TPEx", index: "", up: true } });
  assert.match(buildHeatmapMail({ ...base, indexDate: "2026.12.16" }, { now: NOW }).text, /加權指數 TAIEX：36,866\.52（\+764\.46 · \+2\.12%）/);
  assert.ok(!/36,866\.52（/.test(buildHeatmapMail({ ...base, indexDate: "2026.08.14" }, { now: NOW }).text), "舊日期的指數不放");
});
