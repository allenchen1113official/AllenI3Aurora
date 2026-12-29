/* 艾倫極光午報上網站：解析、data/noon.json、歷期、今日關注動態卡片。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNoonMarkdown, buildNoonJson, mergeArchive, noonFocusItem, insertNoonFocus, sectionTag, NOON_PAGE, ARCHIVE_MAX } from "./noon-core.mjs";
import { focusItems } from "../mail/core.mjs";

// 格式取自 Drive newsletter/noon/20261201/艾倫極光午報_20261201.md（節錄）。
const MD = `# 艾倫極光午報｜2026/12/01（週二）

艾倫極光報報 ALLEN I³ AURORA BRIEF · SIGNAL ARCHIVE · 光譜觀測系統

## 午間重點

1. 台股收復 4 萬點與年線，市場焦點在黃仁勳國會聽證。
2. AI 算力的「價格訊號」轉弱：租金數週內跌 30%–40%。
3. ITS 與智慧水務都在從試點走向規模採購。

## 🤖 AI

**OpenAI 反訴蘋果：指控以採購力施壓供應商、阻撓 AI 裝置量產**
OpenAI 與裝置子公司於 11/27 在加州聯邦法院提出反訴。
\`來源：[WinBuzzer](https://winbuzzer.com/2026/11/30/openai-countersues-apple/)\`

**Google DeepCrossAttention：同等模型品質下訓練最快 3 倍**
Google Research 發表改良 Transformer 殘差連接的 DeepCrossAttention。
\`來源：[Google Research](https://research.google/blog/supercharging-transformer-residual-connections/)\`

## 🚦 ITS 智慧型運輸

**第 21 屆中國智能交通大會廣州落幕**
大會於 11/20–22 在廣州舉行。
\`來源：[科技日報](https://www.stdaily.com/web/gdxw/2026-11/22/content_617313.html)\`

## 💧 智慧水資源

**深圳 2026 環境水務科技博覽會：115 家參展**
主題「數智融合，水潤未來」。
\`來源：[搜狐／新浪財經](https://www.sohu.com/a/1108143985_122014422)\`

## 📈 財經

**台股收復 4 萬點後續攻：今早暫報 41,307 點**
台股 11/30 大漲 1,811.47 點收 41,119.55 點。
\`來源：[中央社](https://www.cna.com.tw/news/afe/202612010011.aspx)、[壹蘋新聞網](https://news.nextapple.com/finance/20261201/582CC1C0)\`

**社群熱議：PTT 股票板**
以上為社群觀點，非事實陳述。
\`來源：[PTT 股票板](https://www.ptt.cc/bbs/Stock/M.1796089369.A.C64.html)\`、\`[Yahoo Finance](https://finance.yahoo.com/markets/x.html)\`

---

本文僅供資訊參考，非投資建議。

艾倫極光報報 ALLEN I³ AURORA BRIEF
`;

test("parseNoonMarkdown：日期、午間重點、主題、每則標題＋內文＋多個來源", () => {
  const p = parseNoonMarkdown(MD);
  assert.equal(p.ymd, "20261201");
  assert.equal(p.highlights.length, 3);
  assert.match(p.highlights[1], /^AI 算力/);
  assert.deepEqual(p.sections.map((s) => s.title), ["AI", "ITS 智慧型運輸", "智慧水資源", "財經"]);
  assert.deepEqual(p.sections.map((s) => s.tag), ["AI", "ITS", "水資源", "財經"]);
  assert.equal(p.sections[0].items.length, 2);
  const it = p.sections[0].items[0];
  assert.match(it.title, /^OpenAI 反訴蘋果/);
  assert.match(it.text, /加州聯邦法院/);
  assert.deepEqual(it.sources, [{ name: "WinBuzzer", url: "https://winbuzzer.com/2026/11/30/openai-countersues-apple/" }]);
  const fin = p.sections[3].items;
  assert.equal(fin[0].sources.length, 2);              // 同一組反引號內兩個來源
  assert.equal(fin[1].sources.length, 2);              // 分成兩組反引號
  assert.match(p.sections[2].items[0].sources[0].url, /_122014422$/); // 網址底線保留
  assert.match(p.disclaimer, /非投資建議/);
});

test("parseNoonMarkdown：跳脫過的 markdown（\\# \\*\\* \\[ \\_）與亂碼表情符號也能解析", () => {
  const esc = MD.replace(/([#*\[\]`_])/g, "\\$1").replace("🤖", "ð\u009f¤\u0096");
  const p = parseNoonMarkdown(esc);
  assert.equal(p.sections.length, 4);
  assert.equal(p.sections[0].title, "AI");
  assert.equal(p.sections[0].items[0].sources[0].name, "WinBuzzer");
  assert.match(p.sections[2].items[0].sources[0].url, /_122014422$/);
});

test("parseNoonMarkdown：空內容、沒有來源的新聞、非 http 連結都不會壞", () => {
  assert.deepEqual(parseNoonMarkdown("").sections, []);
  const p = parseNoonMarkdown("## AI\n**標題**\n內文\n\`來源：[x](javascript:alert(1))\`\n**第二則**\n內文二");
  assert.equal(p.sections[0].items.length, 2);
  assert.deepEqual(p.sections[0].items[0].sources, []);
});

test("buildNoonJson：前台欄位齊全、則數正確", () => {
  const d = buildNoonJson(parseNoonMarkdown(MD), "20261201", { source: "https://drive.google.com/file/d/x/view", updatedAt: "t" });
  assert.equal(d.date, "2026.12.01");
  assert.equal(d.dateLabel, "2026/12/01（二）");
  assert.equal(d.count, 6);
  assert.equal(d.subtitle, "AI・ITS・水資源・財經");
  assert.match(d.summary, /^【午報】艾倫極光午報｜2026\.12\.01 台股收復/);
  assert.match(d.hashtags, /#艾倫極光午報 .*#ITS/);
  assert.equal(d.sections[0].tone, "intelligence");
});

test("mergeArchive：最新在前、同日覆寫、上限 30 期", () => {
  const mk = (ymd, n = 1) => ({ ymd, count: n });
  let a = mergeArchive([mk("20261130")], mk("20261201"));
  assert.deepEqual(a.map((x) => x.ymd), ["20261201", "20261130"]);
  a = mergeArchive(a, mk("20261201", 9));
  assert.equal(a.length, 2); assert.equal(a[0].count, 9);
  const many = Array.from({ length: 40 }, (_, i) => mk(String(20260101 + i)));
  assert.equal(mergeArchive(many, mk("20261201")).length, ARCHIVE_MAX);
  assert.deepEqual(mergeArchive(null, null), []);
});

test("noonFocusItem／insertNoonFocus：卡片排在日報之後、冪等、沒資料不加", () => {
  const d = buildNoonJson(parseNoonMarkdown(MD), "20261201");
  const it = noonFocusItem(d, "20261201");
  assert.equal(it.tag, "午報"); assert.equal(it.link, NOON_PAGE);
  assert.equal(it.meta, "2026.12.01 · 午間速報");
  assert.match(noonFocusItem(d, "20261202").meta, /（最新）$/);
  assert.match(it.summary, /午間重點：1\. 台股收復/);
  const base = [{ tag: "盤前" }, { tag: "日報" }];
  const once = insertNoonFocus(base, it);
  assert.deepEqual(once.map((x) => x.tag), ["盤前", "日報", "午報"]);
  assert.deepEqual(insertNoonFocus(once, it).map((x) => x.tag), ["盤前", "日報", "午報"]);
  assert.deepEqual(insertNoonFocus(once, null).map((x) => x.tag), ["盤前", "日報"]);
  assert.equal(noonFocusItem(null, "20261201"), null);
  assert.equal(noonFocusItem({ ymd: "20261201", sections: [] }, "20261201"), null);
});

test("午報卡片是電子報日報的訂閱主題 noon，寄送時會帶到", () => {
  const d = buildNoonJson(parseNoonMarkdown(MD), "20261201");
  const focus = { items: insertNoonFocus([
    { tag: "日報", title: "艾倫極光日報", meta: "2026.12.01 · 每日速報", link: "https://allenchen1113official.github.io/AllenI3Aurora/daily.html", summary: "s" },
  ], noonFocusItem(d, "20261201")) };
  assert.deepEqual(focusItems(focus).map((x) => x.k), ["aurora", "noon"]);
});

test("sectionTag", () => {
  assert.equal(sectionTag("科技"), "科技");
  assert.equal(sectionTag("UAV 無人機"), "UAV");
});
