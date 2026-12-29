/* 產業資金動能成品頁與卡片、content 分支送審包備援（熱力圖／選股雷達／午報）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFlowFb, buildFlow, industryFocusItem, insertIndustryFocus, FLOW_PAGE } from "./site-core.mjs";
import { packageDates, packageFiles, preferPackage, imageUrl, parseRadarCaption } from "../content-package.mjs";
import { parseNoonCaption, buildNoonJson, noonFocusItem } from "../noon/noon-core.mjs";
import { DATA_CHECKS } from "../monitor/registry.mjs";
import { focusItems } from "../mail/core.mjs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const FB = `【34 大產業資金動能排行：電子通路業 85 分居冠】
為什麼資金轉向生技醫療業？5 個產業站上偏多區

📅 2026/12/28（一）收盤｜加權 37870（-0.45%）、櫃買 288.87（-0.47%）

🏆 產業資金動能 IMS 前 5
1. 電子通路業 85 分｜強勢流入｜5 日 +6.9%
　龍頭：3036 文曄、3702 大聯大
2. 電機機械 65 分｜偏多｜5 日 -1.7%
　龍頭：1519 華城

🧊 動能墊底
・造紙工業 28 分｜弱勢

💡 今日主流：電子通路業 IMS 85
⚠️ 風險：動能衰退／資金撤出：資訊服務業（動能衰退）

📌 持續強勢：電子通路業、電機機械｜新轉強：生技醫療業
`;
const REPO = "o/r";
const R = "content/industryflow";
const tree = [`${R}/20261224/manifest.json`, `${R}/20261228/manifest.json`, `${R}/20261228/圖.png`, `${R}/20261228/_publish/圖.jpg`, `${R}/20261229/manifest.json`, `${R}/20261227/圖.png`];

test("parseFlowFb：前五名、龍頭、墊底、重點、輪動狀態", () => {
  const p = parseFlowFb(FB);
  assert.deepEqual(p.top[0], { name: "電子通路業", score: 85, state: "強勢流入", chg5: 6.9, leaders: ["3036 文曄", "3702 大聯大"] });
  assert.equal(p.top[1].chg5, -1.7);
  assert.equal(p.market, "加權 37870（-0.45%）、櫃買 288.87（-0.47%）");
  assert.deepEqual(p.bottom, [{ name: "造紙工業", score: 28, state: "弱勢" }]);
  assert.deepEqual(p.notes.map((n) => n.label), ["今日主流", "風險"]);
  assert.equal(p.notes[1].text, "動能衰退／資金撤出：資訊服務業（動能衰退）");
  assert.deepEqual(p.states[1], { label: "新轉強", names: ["生技醫療業"] });
  assert.equal(parseFlowFb("別的文案"), null);
});

test("buildFlow：不收未來日期，壞掉的一期略過，圖卡用 _publish JPEG", () => {
  const errs = [];
  const d = buildFlow({ tree, today: "20261228", repo: REPO, onError: (y) => errs.push(y),
    read: (p) => (p.endsWith("manifest.json") ? '{"platforms":{"fb":{"images":["圖.png"]}}}' : p.includes("20261228") ? FB : "壞") });
  assert.equal(d.count, 1);
  assert.equal(d.latest.date, "2026.12.28");
  assert.deepEqual(errs, ["20261224"]);
  assert.deepEqual(d.latest.cards, [`https://raw.githubusercontent.com/o/r/content/${R}/20261228/_publish/${encodeURIComponent("圖")}.jpg`]);
});

test("今日關注動態卡片：排在熱力圖之後、冪等，並是電子報日報的訂閱主題 flow", () => {
  const d = { latest: { ymd: "20261228", date: "2026.12.28", ...parseFlowFb(FB) } };
  const it = industryFocusItem(d, "20261229");
  assert.equal(it.link, FLOW_PAGE);
  assert.match(it.meta, /2026\.12\.28.*（最新）/);
  assert.doesNotMatch(industryFocusItem(d, "20261228").meta, /最新/);
  const base = [{ tag: "盤前" }, { tag: "理財" }, { tag: "選股" }];
  const once = insertIndustryFocus(base, it);
  assert.deepEqual(once.map((x) => x.tag), ["盤前", "理財", "產業", "選股"]);
  assert.equal(insertIndustryFocus(once, it).length, 4);
  assert.deepEqual(insertIndustryFocus([{ tag: "選股" }], it).map((x) => x.tag), ["產業", "選股"]);
  assert.equal(industryFocusItem({}, "20261228"), null);
  assert.deepEqual(focusItems({ items: [it] }).map((x) => x.k), ["flow"]);
});

test("送審包備援：日期較新、或同日 Drive 資料夾不齊全才採用", () => {
  assert.deepEqual(packageDates(tree, R, "20261228"), ["20261228", "20261224"]);
  assert.equal(preferPackage("20261228", "20261224", true), true);
  assert.equal(preferPackage("20261228", "20261228", true), false);
  assert.equal(preferPackage("20261228", "20261228", false), true);
  assert.equal(preferPackage("20261224", "20261228", false), false);
  assert.equal(preferPackage(undefined, "20261224", false), false);
  assert.equal(imageUrl(tree, `${R}/20261228`, "../x.png", REPO), "");
});

test("packageFiles：圖排 IG 優先、不列 _publish，文案去掉貼文抬頭", () => {
  const root = "content/stockradar";
  const t = ["FB_a.png", "StockRadar_Top10_Facebook_2026-12-24.png", "StockRadar_Top10_Instagram_2026-12-24.png", "_publish/StockRadar_Top10_Instagram_2026-12-24.jpg", "ig.txt"].map((n) => `${root}/20261224/${n}`);
  const f = packageFiles({ tree: t, root, ymd: "20261224", repo: REPO, textName: "caption_ig.txt", text: "今日關注動態｜台股選股雷達 2026/12/24（週四）\n\n內文" });
  assert.deepEqual(f.map((x) => x.name), ["StockRadar_Top10_Instagram_2026-12-24.png", "FB_a.png", "StockRadar_Top10_Facebook_2026-12-24.png", "caption_ig.txt"]);
  assert.match(f[0].url, /_publish\/.*\.jpg$/);
  assert.equal(f[3].text.trim(), "內文");
});

const IG = `▸ 收漲 7 檔：正新(2105) 🔺8.12%、盟立(2464) 🔺7.10%、上銀(2049) 🔺4.09%、中華資安(7765) 🔺1.93%（漲停）、零壹(3029) 🔺0.61%、陽明(2609) 🔺0.33%、東洋(4105) 🔺0.11%
▸ 收跌 3 檔：達發(6526) 🔻3.65%、啟碁(6285) 🔻1.24%、研華(2395) 🔻0.74%
▸ KD 黃金交叉：正新
▸ 均線多頭排列：零壹、中華資安、東洋、達發、研華
▸ 營益率達標：中華資安、東洋、達發、研華
▸ 營收年增達標：本期無
▸ EPS 年增達標：盟立、零壹、啟碁、上銀、研華
▸ 基本面三項全達標：本期無`;
test("parseRadarCaption：還原十檔漲跌與訊號（與 12/24 HTML 報表一致）；缺項不猜", () => {
  const rows = parseRadarCaption(IG);
  assert.equal(rows.length, 10);
  assert.deepEqual(rows[0], { code: "2105", name: "正新", changePct: "+8.12%", up: true, signals: ["gc"] });
  assert.deepEqual(rows.find((r) => r.code === "2395"), { code: "2395", name: "研華", changePct: "-0.74%", up: false, signals: ["ma", "om", "eps"] });
  assert.deepEqual(parseRadarCaption(IG.replace("▸ 營收年增達標：本期無\n", "")), []);
  assert.deepEqual(parseRadarCaption(IG.replace("、東洋(4105) 🔺0.11%", "")), []);
});

test("parseNoonCaption：前言成重點、五主題各一則附來源；標示摘要版", () => {
  const p = parseNoonCaption(`標題？
今日關注動態｜艾倫極光午報 2026/12/28

封關週第一天就不平靜。川普改口「不簽也不否決」美國晶片出口管制法案。AI 治理同步收緊，美國擬要求下載特定外國 AI 模型須實名登記。

🤖 AI：開放模型：約 11 個月追上
🔗 https://epoch.ai/x
⚙️ 科技：沒有連結的一則
💧 智慧水務：AI 為水管打分數
🔗 https://www.example.com/y

你覺得呢？

本文僅供資訊參考，非投資建議。`);
  assert.equal(p.ymd, "20261228");
  assert.equal(p.highlights.length, 2);
  assert.deepEqual(p.sections.map((s) => [s.tag, s.items[0].title, s.items[0].sources[0].name]), [["AI", "開放模型：約 11 個月追上", "epoch.ai"], ["水資源", "AI 為水管打分數", "example.com"]]);
  const j = buildNoonJson(p, p.ymd, { digest: true });
  assert.equal(j.digest, true);
  assert.match(noonFocusItem(j, "20261228").meta, /^2026\.12\.28 · 午間速報$/);
  assert.equal("digest" in buildNoonJson(p, p.ymd), false);
  assert.equal(parseNoonCaption("沒有抬頭").sections.length, 0);
});

test("串接：workflow 順序與提交清單、輪詢、監控、成品頁", () => {
  const wf = read(".github/workflows/focus-update.yml");
  const at = (s) => { const i = wf.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("git fetch --depth 1 origin content") < at("run: node scripts/industryflow/update-industryflow.mjs"));
  assert.ok(at("run: node scripts/industryflow/update-industryflow.mjs") < at("run: node scripts/update-focus.mjs"));
  assert.match(wf, /git status --porcelain [^\n]*data\/industryflow\.json/);
  assert.match(wf, /git add data\/industryflow\.json/);
  const poll = read(".github/workflows/social-publish.yml");
  for (const t of ["industryflow", "heatmap", "stockradar", "noon"]) assert.ok(poll.includes(`$(content_tree ${t})`), t);
  assert.equal(DATA_CHECKS.find((c) => c.key === "industryflow").field, "latest.date");
  const html = read("industryflow.html");
  assert.match(html, /data\/industryflow\.json/);
  assert.doesNotMatch(html, /innerHTML\s*=/);
  assert.match(read("scripts/update-focus.mjs"), /insertIndustryFocus/);
});
