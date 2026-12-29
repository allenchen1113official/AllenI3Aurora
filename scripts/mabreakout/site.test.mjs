/* 台股均線多頭突破：文案解析、成品資料、今日關注動態卡片與串接。執行：node --test scripts/mabreakout/site.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseBreakoutFb, buildBreakout, breakoutFocusItem, insertBreakoutFocus, MAB_PAGE, MAB_ROOT as R } from "./site-core.mjs";
import { DATA_CHECKS } from "../monitor/registry.mjs";
import { focusItems } from "../mail/core.mjs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const HIT = `多頭排列的有 9 檔（上市 6、上櫃 3），三項都符合的是上市 2 檔、上櫃 1 檔。

📊 上市
2412 中華電｜172.00｜🔺1.78%｜突破 5 日線
3661 世芯-KY｜4,665.00｜🔻0.64%｜突破 5 日線、突破 20 日線

📊 上櫃
3293 鈊象｜818.00｜0.00%｜突破 5 日線
`;
const NONE = `結果是三項都符合的 0 檔。光是第一關「多頭排列」，上市只有 1 檔、上櫃 1 檔；這幾檔今天都沒有出現新的均線突破。

📊 上市｜多頭排列 1 檔
2207 和泰車｜569.00｜🔺1.07%｜20 日均量未達 1,000 張

📊 上櫃｜多頭排列 1 檔
3105 穩懋｜518.00｜🔻9.91%｜當日無新突破
`;

test("parseBreakoutFb：有入選、0 檔兩種格式；檔數對不起來回 null", () => {
  const p = parseBreakoutFb(HIT);
  assert.deepEqual(p.bull, { twse: 6, tpex: 3 });
  assert.deepEqual(p.hits[1], { market: "上市", code: "3661", name: "世芯-KY", close: "4,665.00", chg: -0.64, note: "突破 5 日線、突破 20 日線" });
  assert.equal(p.hits[2].chg, 0);
  const z = parseBreakoutFb(NONE);
  assert.equal(z.hits.length, 0);
  assert.deepEqual(z.watch.map((r) => r.code), ["2207", "3105"]);
  assert.equal(parseBreakoutFb(HIT.replace(/^2412.*\n/m, "")), null);
  assert.equal(parseBreakoutFb("別的文案"), null);
  const one = parseBreakoutFb("多頭排列的有 10 檔（上市 7、上櫃 3），三項都符合的是上市 0 檔、上櫃 1 檔。\n📊 上市\n今日無符合\n📊 上櫃\n6245 立端｜159.00｜🔺6.71%｜突破 5 日線");
  assert.deepEqual(one.hits.map((h) => [h.market, h.code]), [["上櫃", "6245"]]);
});

test("buildBreakout：不收未來日期、壞掉的一期略過、圖卡用 _publish JPEG", () => {
  const tree = [`${R}/20261224/manifest.json`, `${R}/20261228/manifest.json`, `${R}/20261228/a.png`, `${R}/20261228/_publish/a.jpg`, `${R}/20261229/manifest.json`];
  const errs = [];
  const d = buildBreakout({ tree, today: "20261228", repo: "o/r", onError: (y) => errs.push(y),
    read: (p) => (p.endsWith("manifest.json") ? '{"platforms":{"fb":{"images":["a.png"]},"ig":{"images":["a.png"]}}}' : p.includes("20261228") ? HIT : "壞") });
  assert.equal(d.count, 1);
  assert.deepEqual(errs, ["20261224"]);
  assert.deepEqual(d.latest.cards, [`https://raw.githubusercontent.com/o/r/content/${R}/20261228/_publish/a.jpg`]);
});

test("補發包：依原刊出日補入，同日以 ma-breakout 為準，圖卡取補發包路徑", () => {
  const B = "content/fin-mabreakout-20261209/20261228";
  const tree = [`${R}/20261222/manifest.json`, "content/fin-mabreakout-20261222/20261228/manifest.json", `${B}/manifest.json`, `${B}/a.png`, "content/fin-mabreakout-20261210/20261231/manifest.json"];
  const read = (p) => (p.endsWith("manifest.json") ? '{"platforms":{"fb":{"images":["a.png"]}}}' : p.startsWith(R) ? HIT : NONE);
  const d = buildBreakout({ tree, today: "20261229", repo: "o/r", read });
  assert.deepEqual(d.history.map((h) => [h.ymd, h.hits.length]), [["20261222", 3], ["20261209", 0]]);
  assert.deepEqual(d.history[1].cards, [`https://raw.githubusercontent.com/o/r/content/${B}/a.png`]);
});

test("歷期彙整：maBreakoutIssue 卡片與分頁", () => {
  const src = read("ui_kits/aurora/kit.jsx").split("/* mabreakout-issue:start */")[1].split("/* mabreakout-issue:end */")[0];
  const f = new Function(src + "; return maBreakoutIssue;")();
  const it = f({ ymd: "20261209", date: "2026.12.09", title: "t", hits: [], cards: ["https://x/a.jpg"] });
  assert.deepEqual([it.no, it.kind, it.cover, it.items], ["mabreakout-20261209", "均線突破", "https://x/a.jpg", 0]);
  assert.equal(it.link, MAB_PAGE + "?d=20261209");
  assert.equal(f({}), null);
  assert.match(read("ui_kits/aurora/Archive.jsx"), /mabreakout: "均線突破"/);
});

test("卡片：排在產業之後、冪等、0 檔也顯示；是電子報日報的訂閱主題 breakout", () => {
  const mk = (fb) => ({ latest: { ymd: "20261228", date: "2026.12.28", ...parseBreakoutFb(fb) } });
  const it = breakoutFocusItem(mk(HIT), "20261228");
  assert.equal(it.link, MAB_PAGE);
  assert.equal(it.desc, "3 檔剛突破均線：中華電・世芯-KY・鈊象");
  assert.doesNotMatch(it.meta, /最新/);
  assert.match(breakoutFocusItem(mk(NONE), "20261229").desc, /今日無符合・多頭排列 2 檔/);
  assert.match(breakoutFocusItem(mk(NONE), "20261229").meta, /（最新）/);
  const base = [{ tag: "盤前" }, { tag: "理財" }, { tag: "產業" }, { tag: "選股" }];
  const once = insertBreakoutFocus(base, it);
  assert.deepEqual(once.map((x) => x.tag), ["盤前", "理財", "產業", "均線", "選股"]);
  assert.equal(insertBreakoutFocus(once, it).length, 5);
  assert.equal(breakoutFocusItem({}, "20261228"), null);
  assert.deepEqual(focusItems({ items: [it] }).map((x) => x.k), ["breakout"]);
});

test("串接：workflow 順序與提交清單、輪詢、監控、成品頁", () => {
  const wf = read(".github/workflows/focus-update.yml");
  const at = (s) => { const i = wf.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("git fetch --depth 1 origin content") < at("run: node scripts/mabreakout/update-mabreakout.mjs"));
  assert.ok(at("run: node scripts/mabreakout/update-mabreakout.mjs") < at("run: node scripts/update-focus.mjs"));
  assert.match(wf, /git status --porcelain [^\n]*data\/mabreakout\.json/);
  assert.match(wf, /git add data\/mabreakout\.json/);
  assert.ok(read(".github/workflows/social-publish.yml").includes("$(content_tree ma-breakout)"));
  assert.ok(DATA_CHECKS.some((c) => c.key === "mabreakout"));
  const html = read("mabreakout.html");
  assert.match(html, /data\/mabreakout\.json/);
  assert.doesNotMatch(html, /innerHTML\s*=|產業|IMS/);
  assert.match(read("scripts/update-focus.mjs"), /insertBreakoutFocus/);
});
