import { test } from "node:test";
import assert from "node:assert/strict";
import { extractDesc, extractSummary, extractLines } from "./focus-text.mjs";
import { dayOf, mergeDayFolders } from "./drive-days.mjs";
import { parseRadarCaption } from "./content-package.mjs";

const HEAT = `【台股上市｜2026-12-29 社群文案】
建議配圖：FB 用 1200x630；IG 用 1080x1080

══ FB 版 ══
📊 台股上市熱力圖｜12/29盤後速報

加權指數收38,774.44點，大漲904.10點（+2.39%）。電子零組件、半導體封測/材料族群領漲。

焦點個股（已查證收盤）：欣興 +9.95%、台光電 +8.79%
`;
const RADAR = `📊 台股每日分析報表 TOP 10｜2026-12-28（星期一）

【重點摘要】
TOP 10 中 3 檔上漲、7 檔下跌。漲幅最大為 3653 健策 🔺3.96%，跌幅最大為 3661 世芯-KY 🔻7.64%。

【今日排行】
1. 2464 盟立　193.00 元　🔺2.39%
2. 2609 陽明　59.90 元　🔻0.83%
3. 7765 中華資安　643.00 元　🔻6.54%
4. 2395 研華　806.00 元　🔻0.12%
5. 3653 健策　5,120.00 元　🔺3.96%
6. 3029 零壹　164.00 元　🔻0.91%
7. 6526 達發　878.00 元　🔺0.80%
8. 3661 世芯-KY　3,810.00 元　🔻7.64%
9. 6285 啟碁　262.00 元　🔻5.92%
10. 2603 長榮　255.50 元　🔻0.20%

【五項訊號】
🔸 KD 黃金交叉（K 值由下往上穿越 D 值）：無
🔸 均線多頭（月>季>半年>年線且皆向上）：7765 中華資安、2395 研華
🔸 營益率>10%（近 4 季至少 3 季達標）：2395 研華、3661 世芯-KY
🔸 營收年增>20%（近 4 季至少 3 季達標）：無
🔸 EPS 年增>10%（近 4 季至少 3 季達標）：2464 盟立、2395 研華
`;

test("熱力圖文案：檔頭「社群文案」不進卡片說明與摘要", () => {
  assert.equal(extractDesc(HEAT), "加權指數收38,774.44點…");
  assert.match(extractSummary(HEAT), /^加權指數收38,774\.44點，大漲904\.10點（\+2\.39%）。.*領漲。焦點個股/);
  assert.match(extractLines(HEAT)[0], /^加權指數/);
});

test("選股雷達文案：跳過報表標題、整句收尾、箭頭轉正負號", () => {
  assert.equal(extractDesc(RADAR), "TOP 10 中 3 檔上漲、7 檔下跌");
  assert.match(extractSummary(RADAR), /健策 \+3\.96%，跌幅最大為 3661 世芯-KY -7\.64%/);
  assert.doesNotMatch(extractSummary(RADAR), /K 值|季達標/);
});

test("說明：整句不加「…」、短句在標點收尾、硬切不切斷數字", () => {
  assert.equal(extractDesc("夜盤與美股訊號分歧，開盤先驗證價差。\n"), "夜盤與美股訊號分歧，開盤先驗證價差");
  assert.equal(extractDesc("封關倒數週開局，加權指數收37,870.34點、跌169.68點"), "封關倒數週開局…");
  assert.equal(extractDesc("本日加權指數終場收在歷史新高 138,774.44 點附近"), "本日加權指數終場收在歷史新高…");
});

test("dayOf：桌面版改名的「20261229 2」視為同一天；其他名稱不收", () => {
  assert.deepEqual(["20261229", "20261229 2", "20261229 (1)", "20261229(1)", "20261229-old", "pilotone", "2026122", "202612290"].map(dayOf), ["20261229", "20261229", "20261229", "20261229", "", "", "", ""]);
  assert.deepEqual(mergeDayFolders([{ id: "b", name: "20261229 2" }, { id: "a", name: "20261229" }, { id: "o", name: "20261228" }], "20261230"), { ymd: "20261229", ids: ["a", "b"] });
});

test("mergeDayFolders：同名日期資料夾全部納入；沒有今日取最近一天", () => {
  const f = [{ id: "a", name: "20261228" }, { id: "b", name: "20261229" }, { id: "c", name: "20261229" }, { id: "x", name: "pilotone" }];
  assert.deepEqual(mergeDayFolders(f, "20261229"), { ymd: "20261229", ids: ["b", "c"] });
  assert.deepEqual(mergeDayFolders(f, "20261230"), { ymd: "20261229", ids: ["b", "c"] });
  assert.equal(mergeDayFolders([], "20261230"), null);
});

test("parseRadarCaption：12/28 起的編號格式；缺項不猜", () => {
  const r = parseRadarCaption(RADAR);
  assert.equal(r.length, 10);
  assert.deepEqual(r[3], { code: "2395", name: "研華", changePct: "-0.12%", up: false, signals: ["ma", "om", "eps"] });
  assert.deepEqual(parseRadarCaption(RADAR.replace(/🔸 營收年增.*\n/u, "")), []);
  assert.deepEqual(parseRadarCaption(RADAR.replace(/^10\..*\n/mu, "")), []);
});

/* ---------- 選股雷達 HTML 報表 ---------- */
import { parseStockradarTop10, reconcileSignals } from "./stockradar-report.mjs";
const TH = ["日期", "排名<small>StockList</small>", "股票代碼", "股票名稱", "產業", "股價（元）", "漲跌幅", "KD(9,3,3)<small>TWSE</small>", "大戶/散戶連買週數", "均線多頭排列", "營益率&gt;10%", "營收年增&gt;20%", "EPS年增&gt;10%", "客觀短評"];
const tr = (code, name, pct, gc, ma, om, rev, eps) => "<tr>" + ["2026-12-28", "1", `TPE:${code}`, `某某科技(${name})`, "半導體業", "100.00", pct, `K 69 / D 66<br>K&gt;50：<b>是</b><br>黃金交叉：<span>${gc}</span>`, "大戶 2 週", `<b>${ma}</b><div>月 1↗</div>`, `${om}/4　x`, `${rev}/4　x`, `${eps}/4　x`, "當日下跌 0.12%。"].map((c) => `<td>${c}</td>`).join("") + "</tr>";
const page = (rows) => `<table><thead><tr>${TH.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;

test("parseStockradarTop10：14 欄報表依表頭取五項訊號", () => {
  const r = parseStockradarTop10(page([tr("2395", "研華", "▼0.12%", "否", "是", 4, 2, 4), tr("2464", "盟立", "▲2.39%", "是", "否", 0, 3, 3)]));
  assert.deepEqual(r[0], { code: "2395", name: "研華", changePct: "-0.12%", up: false, signals: ["ma", "om", "eps"] });
  assert.deepEqual(r[1], { code: "2464", name: "盟立", changePct: "+2.39%", up: true, signals: ["gc", "rev", "eps"] });
});

test("reconcileSignals：報表漏訊號時依文案補；十檔不同批就不動", () => {
  const cap = parseRadarCaption(RADAR), bare = cap.map((r) => ({ ...r, signals: [] }));
  assert.deepEqual(reconcileSignals(bare, cap), cap);
  assert.equal(reconcileSignals(cap, bare), cap);
  const other = bare.map((r, i) => (i ? r : { ...r, code: "9999" }));
  assert.equal(reconcileSignals(other, cap), other);
});
