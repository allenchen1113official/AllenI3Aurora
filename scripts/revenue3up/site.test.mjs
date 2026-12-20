import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { issueFrom, buildRevenue3up, buildMonthlyFocus, revenueFocusItem, manifestCards, cardUrls, pct } from "./site-core.mjs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const REPO = "o/r";
const stock = (code, name, extra = {}) => ({ code, name, industry: "電子", close: 95.2, mom: 1.14, yoy: 1.83, cumYoy: 6.35, eps: 1.48, gm: 55.9, gmPrev: 44.7, om: 28.5, omPrev: 19.8, nm: 27, nmPrev: 21.6, volAvg: 26954, ...extra });
const site = (over = {}) => ({
  ym: "2026-11", runDate: "20261220", priceDate: "20261218", season: "2026Q3", seasonPrev: "2026Q2",
  funnel: { universe: 1990, rev3: 711, margin3: 245, eps: 219, volume: 96, ma: 1 },
  criteria: ["營收三升：…", "均線多頭：收盤 > MA5 > MA10 > MA20 > MA60 > MA120 > MA240"],
  picks: [stock("2471", "資通")], watch: [stock("3715", "定穎投控", { maOk: 5 })],
  fbCard: "FB_1200x630_20261220.png", cards: ["FB_1200x630_20261220.png", "IG_1_封面漏斗_1080x1350_20261220.png"], ...over,
});
const dir = "content/revenue3up/20261220/";

test("issueFrom：site 區塊 → 一期；_publish JPEG 優先、中文檔名編碼", () => {
  const tree = [dir + "_publish/FB_1200x630_20261220.jpg", dir + "IG_1_封面漏斗_1080x1350_20261220.png"];
  const it = issueFrom({ site: site() }, "20261220", tree, REPO);
  assert.equal(it.month, "202611");
  assert.equal(it.label, "2026 年 11 月營收");
  assert.equal(it.dateLabel, "2026/12/20（日）");
  assert.equal(it.picks[0].code, "2471");
  assert.equal(it.watch[0].maOk, 5);
  assert.equal(it.cards.length, 2);
  assert.match(it.cards[0], /_publish\/FB_1200x630_20261220\.jpg$/);
  assert.match(it.cards[1], /%E5%B0%81/);
  assert.equal(it.fbCard, it.cards[0]);
});

test("issueFrom：格式不符回 null；代號不合法的列被濾掉", () => {
  assert.equal(issueFrom({}, "20261220", [], REPO), null);
  assert.equal(issueFrom({ site: site({ ym: "202611" }) }, "20261220", [], REPO), null);
  assert.equal(issueFrom({ site: site({ funnel: {} }) }, "20261220", [], REPO), null);
  const it = issueFrom({ site: site({ picks: [stock("<b>", "x"), stock("2330", "台積電")] }) }, "20261220", [], REPO);
  assert.deepEqual(it.picks.map((p) => p.code), ["2330"]);
});

test("buildRevenue3up：同月份取資料夾最新；無 site 的舊送審包只補圖卡", () => {
  const seed = issueFrom({ site: site() }, "20261220", [], REPO);
  const prev = { history: [seed] };
  const oldManifest = { platforms: { fb: { images: ["FB_1200x630_20261220.png", "IG_1_a.png"] }, ig: { images: ["IG_1_a.png"] } } };
  assert.deepEqual(manifestCards(oldManifest), ["FB_1200x630_20261220.png", "IG_1_a.png"]);
  const tree = [dir + "_publish/FB_1200x630_20261220.jpg", dir + "IG_1_a.png"];
  const d = buildRevenue3up({ manifests: [{ folder: "20261220", manifest: oldManifest }], tree, repo: REPO, prev });
  assert.equal(d.latest.picks[0].code, "2471");
  assert.equal(d.latest.cards.length, 2);
  // 下一期有 site → 排最前
  const next = { site: site({ ym: "2026-12", runDate: "20270120" }) };
  const d2 = buildRevenue3up({ manifests: [{ folder: "20270120", manifest: next }], tree, repo: REPO, prev: d });
  assert.deepEqual(d2.history.map((x) => x.month), ["202612", "202611"]);
  assert.equal(d2.history[1].cards.length, 2);
  assert.equal(buildRevenue3up({ manifests: [], tree: [], repo: REPO, prev: null }), null);
});

test("本月關注動態：營收三升＋月報，依出刊日新到舊，欄位同 focus.json", () => {
  const it = issueFrom({ site: site() }, "20261220", [], REPO);
  const monthly = { latest: { month: "202611", runDate: "20261204", date: "2026.12.04", label: "2026 年 11 月號", headline: "五個趨勢", trends: [{ theme: "AI", trend: "t" }], insight: { title: "i" }, action: { title: "a" } } };
  const f = buildMonthlyFocus({ revenue3up: { latest: it }, monthly });
  assert.equal(f.items.length, 2);
  assert.equal(f.items[0].tag, "月營收");
  assert.equal(f.items[1].tag, "月報");
  for (const x of f.items) {
    assert.deepEqual(Object.keys(x).sort(), ["desc", "icon", "link", "meta", "summary", "tag", "title", "tone"]);
    assert.match(x.link, /^https:\/\//);
  }
  assert.match(f.items[0].title, /1 檔過五關/);
  assert.match(f.items[0].link, /revenue3up\.html\?m=202611$/);
  assert.match(f.items[0].summary, /非投資建議/);
  assert.match(f.items[0].desc, /觀察名單：3715 定穎投控/);
  assert.equal(buildMonthlyFocus({ revenue3up: null, monthly: null }), null);
  assert.match(revenueFocusItem({ ...it, picks: [] }).desc, /本月無個股同時過五關/);
  assert.equal(pct(-2.345), "-2.3%");
});

test("cardUrls 擋路徑穿越檔名", () => {
  assert.deepEqual(cardUrls([dir + "../x.png"], "20261220", ["../x.png"], REPO), []);
});

test("data 檔與串接：首頁讀 monthly-focus.json、focus-update 跑腳本並提交、social-publish 偵測 content/revenue3up", () => {
  const mf = JSON.parse(read("data/monthly-focus.json"));
  assert.ok(mf.items.length >= 1);
  const rv = JSON.parse(read("data/revenue3up.json"));
  assert.equal(rv.latest.month, rv.history[0].month);
  assert.match(read("ui_kits/aurora/Dashboard.jsx"), /data\/monthly-focus\.json/);
  assert.match(read("ui_kits/aurora/Dashboard.jsx"), /title="本月關注動態"/);
  const fu = read(".github/workflows/focus-update.yml");
  assert.ok(fu.indexOf("update-monthly.mjs") < fu.indexOf("update-revenue3up.mjs"), "須在月報之後");
  assert.match(fu, /git add data\/revenue3up\.json data\/monthly-focus\.json/);
  assert.match(read(".github/workflows/social-publish.yml"), /content_tree revenue3up/);
  assert.match(read("revenue3up.html"), /support-link\.js/);
});
