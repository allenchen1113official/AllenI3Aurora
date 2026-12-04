/* 本期報報 · 日報分頁（ui_kits/aurora/NewsletterIssue.jsx 的 dailyDigest，純函式）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../ui_kits/aurora/NewsletterIssue.jsx", import.meta.url), "utf8");
const body = src.split("/* issue-daily:start */")[1].split("/* issue-daily:end */")[0];
const { dailyDigest, weeklyCurrent, monthlyCurrent } = new Function(body + "; return { dailyDigest, weeklyCurrent, monthlyCurrent };")();
const focus = JSON.parse(readFileSync(new URL("../data/focus.json", import.meta.url), "utf8"));

test("dailyDigest：列出 focus.json 的每一則日報（不只艾倫極光日報）", () => {
  const d = dailyDigest(focus);
  assert.equal(d.count, focus.items.length);
  assert.ok(d.count >= 5);
  for (const t of ["台股盤前速報", "台股熱力圖", "台股選股雷達", "每日來一股", "艾倫極光日報"]) {
    assert.ok(d.items.some((i) => i.title.includes(t)), t);
  }
  assert.match(d.date, /^\d{4}\.\d{2}\.\d{2}$/);
  for (const i of d.items) { assert.ok(i.text); assert.match(i.link, /^https:\/\//); }
});

test("dailyDigest：日期取最新一則；較舊的標為上一期；備註去掉日期與（最新）", () => {
  const d = dailyDigest({ items: [
    { title: "台股盤前速報", meta: "2026.12.02 · 盤前速報（最新）", summary: "a", link: "https://x/prebrief.html" },
    { title: "台股選股雷達", meta: "2026.12.01 · 訊號雷達（最新）", desc: "b", link: "https://x/stockradar.html" },
  ] });
  assert.equal(d.date, "2026.12.02");
  assert.equal(d.freshCount, 1);
  assert.deepEqual(d.items.map((i) => i.isLatest), [true, false]);
  assert.equal(d.items[0].note, "盤前速報");
  assert.equal(d.items[1].text, "b");
});

test("dailyDigest：沒有資料、缺標題、可疑連結都不會壞版", () => {
  assert.deepEqual(dailyDigest(null), { date: "", count: 0, freshCount: 0, items: [] });
  assert.equal(dailyDigest({ items: [{ meta: "2026.12.01" }, null] }).count, 0);
  const d = dailyDigest({ items: [{ title: "x", link: "javascript:alert(1)" }] });
  assert.equal(d.items[0].link, "");
  assert.equal(d.items[0].date, "");
});

test("weeklyCurrent：週報分頁讀 data/weekly.json 最新一期，連到 weekly.html?wk=", () => {
  const wk = JSON.parse(readFileSync(new URL("../data/weekly.json", import.meta.url), "utf8"));
  const c = weeklyCurrent(wk.latest);
  assert.equal(c.link, "/AllenI3Aurora/weekly.html?wk=" + wk.latest.runDate);
  assert.equal(c.title, wk.latest.headline);
  assert.equal(c.no, wk.latest.no);
  assert.match(c.summary, /本期主題「/);
  assert.match(c.summary, /\n1\. /);
  assert.equal(weeklyCurrent(null), null);
  assert.equal(weeklyCurrent({ runDate: "bad", headline: "x" }), null);
  assert.equal(weeklyCurrent({ runDate: "20261205" }), null);
});

test("newsletter-current.json 的週報連結指向 weekly.html（不是 ?issue=）", () => {
  const cur = JSON.parse(readFileSync(new URL("../data/newsletter-current.json", import.meta.url), "utf8"));
  if (cur.week) assert.match(cur.week.link, /\/weekly\.html\?wk=\d{8}$/);
  const src2 = readFileSync(new URL("./update-issues.mjs", import.meta.url), "utf8");
  assert.match(src2, /weekly\.html\?wk=\$\{dateYmd\}/);
});

test("monthlyCurrent：月報分頁讀 data/monthly.json 最新一期，連到 monthly.html?m=", () => {
  const latest = { no: 1, month: "202611", label: "2026 年 11 月號", range: "11/1–11/30", date: "2026.12.04", headline: "11 月 5 個趨勢",
    trends: [{ theme: "理財", trend: "趨勢一" }, { theme: "AI", trend: "趨勢二" }, { theme: "", trend: "趨勢三" }, { theme: "x" }] };
  const c = monthlyCurrent(latest);
  assert.equal(c.title, "11 月 5 個趨勢"); assert.equal(c.no, 1); assert.equal(c.date, "2026.12.04");
  assert.equal(c.link, "/AllenI3Aurora/monthly.html?m=202611");
  assert.deepEqual(c.summary.split("\n"), ["2026 年 11 月號 · 彙整 11/1–11/30", "1. 理財｜趨勢一", "2. AI｜趨勢二", "3. 趨勢三"]);
  assert.equal(monthlyCurrent(null), null);
  assert.equal(monthlyCurrent({ month: "2026", headline: "x" }), null);
  assert.equal(monthlyCurrent({ month: "202611" }), null);
  assert.match(src, /cad === "month" && mo/);
});
