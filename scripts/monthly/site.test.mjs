// node --test scripts/monthly/site.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMonthly, issueFrom, archiveCard, cardUrls } from "./site-core.mjs";

const REPO = "o/r";
const site = (over = {}) => ({
  no: 1, month: "202611", label: "2026 年 11 月號", runDate: "20261204", range: "11/1–11/30", headline: "11 月 5 個趨勢",
  stats: { dailyDays: 30, noonDays: 17, noonFrom: "11/14", items: 252, weeklies: 1, byTheme: { AI: 51 } },
  trends: ["理財", "AI"].map((t, i) => ({ theme: t, trend: `${t}趨勢`, point: "補充", news: [
    { title: `${t}新聞`, date: "2026-11-2" + i, sourceName: "來源", source: i ? "javascript:alert(1)" : "https://x.example/" + i }, { title: "" }] })),
  weeklies: [{ no: 1, runDate: "20261128", theme: "理財", headline: "週報標題", insights: ["啟發一", "啟發二"], action: "小抄", when: "11/30", review: "首週" }, { runDate: "bad", headline: "x" }],
  weeklyNote: "週報本月創刊", insight: { title: "啟發", think: "想", opportunity: "機會", advice: "我建議" },
  action: { title: "行動", goal: "目標", steps: ["一", "二"], owner: "你自己", when: "12/31（四）前", metric: "指標", review: "回顧" },
  watch: [{ when: "12/7", what: "期限", sourceName: "S", source: "https://w.example/" }, { when: "x", what: "壞連結", source: "ftp://x" }],
  hashtags: ["#艾倫極光月報", "bad tag", "#AI"], cards: ["M_Cover.png", "M_Trends1.png", "../evil.png"], fbCard: "M_FB.png", ...over,
});
const dir = "content/monthly/20261204/";
const tree = [dir + "manifest.json", dir + "M_Cover.png", dir + "_publish/M_Cover.jpg", dir + "M_Trends1.png", dir + "M_FB.png"];

test("issueFrom：清洗欄位、非 http 來源清空、圖卡優先 _publish jpg、擋路徑穿越", () => {
  const it = issueFrom({ site: site() }, "20261204", tree, REPO);
  assert.equal(it.no, 1); assert.equal(it.month, "202611"); assert.equal(it.date, "2026.12.04");
  assert.equal(it.dateLabel, "2026/12/04（五）");
  assert.deepEqual(it.stats, { dailyDays: 30, noonDays: 17, noonFrom: "11/14", items: 252, weeklies: 1 });
  assert.equal(it.trends[0].news.length, 1); assert.equal(it.trends[0].news[0].source, "https://x.example/0");
  assert.equal(it.trends[1].news[0].source, "");
  assert.deepEqual(it.weeklies.map((w) => w.runDate), ["20261128"]);
  assert.equal(it.watch[1].source, "");
  assert.deepEqual(it.hashtags, ["#艾倫極光月報", "#AI"]);
  assert.deepEqual(it.cards, [`https://raw.githubusercontent.com/o/r/content/${dir}_publish/M_Cover.jpg`, `https://raw.githubusercontent.com/o/r/content/${dir}M_Trends1.png`]);
  assert.equal(it.fbCard, `https://raw.githubusercontent.com/o/r/content/${dir}M_FB.png`);
  for (const bad of [{ trends: [] }, { month: "2026" }, { no: 0 }, { headline: "" }, { insight: {} }, { action: {} }])
    assert.equal(issueFrom({ site: site(bad) }, "20261204", tree, REPO), null, JSON.stringify(bad));
  assert.equal(issueFrom({}, "20261204", tree, REPO), null);
  assert.deepEqual(cardUrls(tree, "20261204", ["nope.png"], REPO), []);
});

test("buildMonthly：依月份新到舊、同月取較新的資料夾、保留既有期別；沒有任何一期回 null", () => {
  const prev = { history: [{ month: "202610", no: 0, headline: "舊", label: "2026 年 10 月號", trends: [], insight: { title: "" }, action: { title: "" }, cards: [] }] };
  const d = buildMonthly({
    manifests: [{ folder: "20261204", manifest: { site: site() } }, { folder: "20270101", manifest: { site: site({ no: 2, month: "202612", runDate: "20270101", headline: "12 月 3 件事" }) } },
      { folder: "20261203", manifest: { site: site({ headline: "較舊的同月" }) } }, { folder: "20261205", manifest: { topic: "monthly" } }],
    tree, repo: REPO, prev,
  });
  assert.deepEqual(d.history.map((x) => x.month), ["202612", "202611", "202610"]);
  assert.equal(d.latest.no, 2); assert.equal(d.count, 3);
  assert.equal(d.history[1].headline, "11 月 5 個趨勢"); assert.equal(d.history[1].folder, "20261204");
  assert.equal(buildMonthly({ manifests: [], tree: [], repo: REPO, prev: null }), null);
});

test("archiveCard：歷期彙整卡片 kind「月報」、no＝monthly-<YYYYMM>、連到 monthly.html?m=", () => {
  const c = archiveCard(issueFrom({ site: site() }, "20261204", tree, REPO));
  assert.equal(c.no, "monthly-202611"); assert.equal(c.kind, "月報");
  assert.equal(c.link, "https://allenchen1113official.github.io/AllenI3Aurora/monthly.html?m=202611");
  assert.match(c.title, /艾倫極光月報 2026 年 11 月號｜/); assert.equal(c.cover, `https://raw.githubusercontent.com/o/r/content/${dir}M_FB.png`);
  // kit.jsx 的 listedIssues 只留 no 為 monthly-<YYYYMM> 的月報：兩邊格式要一致
  const kit = readFileSync(new URL("../../ui_kits/aurora/kit.jsx", import.meta.url), "utf8");
  const sec = kit.split("/* weekly-source:start */")[1].split("/* weekly-source:end */")[0];
  const { listedIssues } = new Function(sec + "; return { listedIssues };")();
  assert.equal(listedIssues([c]).length, 1);
  assert.match(kit, /extra\("\/AllenI3Aurora\/data\/monthly\.json"\)/);
});

test("make_monthly.py 產出的 site 區塊欄位與 site-core 讀取的欄位一致", () => {
  const py = readFileSync(new URL("./make_monthly.py", import.meta.url), "utf8");
  const block = py.slice(py.indexOf("site = {"), py.indexOf("manifest = {"));
  for (const k of ["no", "month", "label", "runDate", "range", "headline", "stats", "trends", "weeklies", "weeklyNote", "insight", "action", "watch", "hashtags", "cards", "fbCard"])
    assert.ok(block.includes(`"${k}"`), k);
});

test("前台與 workflow 都接上月報", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
  const html = read("monthly.html");
  assert.match(html, /data\/monthly\.json/); assert.match(html, /support-link\.js/);
  assert.ok(!/\.innerHTML\s*=/.test(html), "monthly.html 不可用 innerHTML 寫入資料");
  const fu = read(".github/workflows/focus-update.yml");
  assert.match(fu, /node scripts\/monthly\/update-monthly\.mjs/); assert.match(fu, /git add data\/monthly\.json/);
  assert.match(read(".github/workflows/social-publish.yml"), /content_tree monthly/);
});
