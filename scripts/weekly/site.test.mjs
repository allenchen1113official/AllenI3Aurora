// node --test scripts/weekly/site.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWeekly, issueFrom, archiveCard, cardUrls } from "./site-core.mjs";

const REPO = "o/r";
const site = (over = {}) => ({
  no: 1, runDate: "20261128", theme: "理財", headline: "標題 3 件事", range: "11/22（日）–11/27（五）", rangeShort: "11/22–11/27",
  news: [1, 2, 3].map((i) => ({ title: `新聞${i}`, why: "重點", cause: "原因", date: "2026-11-2" + i, sourceName: "來源", source: i === 3 ? "javascript:alert(1)" : "https://x.example/" + i })),
  insights: [1, 2].map((i) => ({ title: `啟發${i}`, think: "想", opportunity: "機會", advice: "我建議" })),
  action: { title: "行動", goal: "目標", steps: ["一", "二"], owner: "你自己", when: "11/30（一）晚上前", metric: "指標", review: "回顧" },
  hashtags: ["#艾倫極光週報", "bad tag", "#理財"], cards: ["A_Cover.png", "A_News.png", "../evil.png"], fbCard: "A_FB.png", ...over,
});
const tree = ["content/weekly/20261202/manifest.json", "content/weekly/20261202/A_Cover.png", "content/weekly/20261202/_publish/A_Cover.jpg",
  "content/weekly/20261202/A_News.png", "content/weekly/20261202/A_FB.png"];

test("issueFrom：清洗欄位、非 http 來源清空、圖卡優先 _publish jpg、擋路徑穿越", () => {
  const it = issueFrom({ site: site() }, "20261202", tree, REPO);
  assert.equal(it.no, 1);
  assert.equal(it.date, "2026.11.28");
  assert.equal(it.dateLabel, "2026/11/28（六）");
  assert.equal(it.news[2].source, "");
  assert.deepEqual(it.hashtags, ["#艾倫極光週報", "#理財"]);
  assert.deepEqual(it.cards, ["https://raw.githubusercontent.com/o/r/content/content/weekly/20261202/_publish/A_Cover.jpg",
    "https://raw.githubusercontent.com/o/r/content/content/weekly/20261202/A_News.png"]);
  assert.equal(it.fbCard, "https://raw.githubusercontent.com/o/r/content/content/weekly/20261202/A_FB.png");
  assert.equal(issueFrom({ site: site({ news: [] }) }, "20261202", tree, REPO), null);
  assert.equal(issueFrom({}, "20261202", tree, REPO), null);
  assert.deepEqual(cardUrls(tree, "20261202", ["nope.png"], REPO), []);
});

test("buildWeekly：依期別新到舊、同期取較新的資料夾、保留既有期別與圖卡", () => {
  const prev = { history: [{ runDate: "20261121", no: 0, headline: "舊", theme: "AI", rangeShort: "", news: [], action: { title: "" }, cards: [] }] };
  const d = buildWeekly({
    manifests: [{ folder: "20261202", manifest: { site: site() } }, { folder: "20261205", manifest: { site: site({ no: 2, runDate: "20261205", headline: "第二期 5 件事" }) } },
      { folder: "20261128", manifest: { site: site({ headline: "較舊的同期" }) } }, { folder: "20261203", manifest: { topic: "weekly" } }],
    tree, repo: REPO, prev,
  });
  assert.deepEqual(d.history.map((x) => x.runDate), ["20261205", "20261128", "20261121"]);
  assert.equal(d.latest.no, 2);
  assert.equal(d.history[1].headline, "標題 3 件事");
  assert.equal(d.count, 3);
  assert.equal(d.archive[1].link, "https://allenchen1113official.github.io/AllenI3Aurora/weekly.html?wk=20261128");
  assert.equal(d.archive[1].kind, "週報");
  // 同一資料夾下一輪圖卡暫時讀不到 → 保留
  const again = buildWeekly({ manifests: [{ folder: "20261202", manifest: { site: site() } }], tree: [], repo: REPO, prev: d });
  assert.equal(again.history.find((x) => x.runDate === "20261128").cards.length, 2);
  assert.equal(buildWeekly({ manifests: [], tree: [], repo: REPO, prev: null }), null);
});

test("archiveCard：歷期彙整卡片", () => {
  const c = archiveCard(issueFrom({ site: site() }, "20261202", tree, REPO));
  assert.equal(c.no, "weekly-20261128");
  assert.match(c.title, /^艾倫極光週報 第 1 週｜/);
  assert.match(c.summary, /行動方案：行動$/);
});

/* ---------- 首頁側欄「本週報報」卡（ui_kits/aurora/kit.jsx 的 weeklyTeaser，純函式） ---------- */
import { readFileSync } from "node:fs";
const kitSrc = readFileSync(new URL("../../ui_kits/aurora/kit.jsx", import.meta.url), "utf8");
const teaserSrc = kitSrc.split("/* weekly-teaser:start */")[1].split("/* weekly-teaser:end */")[0];
const weeklyTeaser = new Function(teaserSrc + "; return weeklyTeaser;")();
const tpe = (s) => Date.parse(s + "+08:00");
const L1 = { no: 1, runDate: "20261128", headline: "標題" };

test("weeklyTeaser：出刊後第 4 天起預告下一期（期別 +1、下個週日），按鈕連到最新一期", () => {
  const t = weeklyTeaser(L1, tpe("2026-12-02T01:35:00"));
  assert.equal(t.state, "upcoming");
  assert.equal(t.title, "週報 · 第 2 期");
  assert.equal(t.sub, "12/06（日） 08:00 發送");
  assert.equal(t.href, "/AllenI3Aurora/weekly.html?wk=20261128");
  assert.match(t.cta, /第 1 期/);
});

test("weeklyTeaser：新一期產出後自動換成該期（出刊當天起 3 天），之後再預告下一期", () => {
  const L2 = { no: 2, runDate: "20261205", headline: "第二期標題" };
  for (const d of ["2026-12-05T08:30:00", "2026-12-06T12:00:00", "2026-12-07T23:59:00"]) {
    const t = weeklyTeaser(L2, tpe(d));
    assert.equal(t.state, "published", d);
    assert.equal(t.title, "週報 · 第 2 期");
    assert.equal(t.sub, "第二期標題");
    assert.equal(t.href, "/AllenI3Aurora/weekly.html?wk=20261205");
  }
  const t = weeklyTeaser(L2, tpe("2026-12-08T00:01:00"));
  assert.equal(t.title, "週報 · 第 3 期");
  assert.equal(t.sub, "12/13（日） 08:00 發送");
  // 週日出刊（2026-12-05 起）：週日～週二顯示已出刊，週三起預告下個週日；週六不可預告成當天發送
  const L4 = { no: 4, runDate: "20261220", headline: "第四期標題" };
  assert.equal(weeklyTeaser(L4, tpe("2026-12-22T23:59:00")).state, "published");
  for (const d of ["2026-12-23T00:01:00", "2026-12-26T12:00:00", "2026-12-27T07:30:00"]) {
    const u = weeklyTeaser(L4, tpe(d));
    assert.equal(u.title, "週報 · 第 5 期", d);
    assert.equal(u.sub, "12/27（日） 08:00 發送", d);
  }
});

test("weeklyTeaser：週日當天新一期尚未進站仍預告當天；跳過一週時期別照日曆週遞增；台北換日", () => {
  assert.equal(weeklyTeaser(L1, tpe("2026-12-06T07:00:00")).title, "週報 · 第 2 期");
  assert.equal(weeklyTeaser(L1, tpe("2026-12-06T07:00:00")).sub, "12/06（日） 08:00 發送");
  assert.equal(weeklyTeaser(L1, tpe("2026-12-09T10:00:00")).title, "週報 · 第 3 期");
  assert.equal(weeklyTeaser(L1, Date.parse("2026-11-30T16:30:00Z")).state, "upcoming");   // 台北 12/01 00:30
  assert.equal(weeklyTeaser(L1, Date.parse("2026-11-30T15:30:00Z")).state, "published");  // 台北 11/30 23:30
});

test("weeklyTeaser：沒有週報資料時退回通用預告，不會壞版", () => {
  const t = weeklyTeaser(null, tpe("2026-12-02T10:00:00"));
  assert.equal(t.title, "艾倫極光週報");
  assert.equal(t.href, "/AllenI3Aurora/weekly.html");
  assert.equal(weeklyTeaser({ no: "x", runDate: "bad" }, tpe("2026-12-02T10:00:00")).state, "upcoming");
});

/* ---------- 週報來源＝PilotOne 發布的各期（kit.jsx 的 listedIssues、admin.jsx 的 nlWeeklyRows） ---------- */
const srcSection = kitSrc.split("/* weekly-source:start */")[1].split("/* weekly-source:end */")[0];
const { isLegacyWeekly, isLegacyMonthly, listedIssues } = new Function(srcSection + "; return { isLegacyWeekly, isLegacyMonthly, listedIssues };")();
const adminSrc = readFileSync(new URL("../../admin/admin.jsx", import.meta.url), "utf8");
const nlSection = adminSrc.split("/* nl-weekly:start */")[1].split("/* nl-weekly:end */")[0];
const { nlWeeklyRows, nlSplitIssues, nlMonthlyRows, nlPostPublished } = new Function(nlSection + "; return { nlWeeklyRows, nlSplitIssues, nlMonthlyRows, nlPostPublished };")();

test("listedIssues：前台清單的週報只留 PilotOne 各期，舊手動週報不列，其他期別不受影響", () => {
  const list = [
    { no: 26, kind: "週報", title: "舊手動週報" }, { no: "06", kind: "月報" }, { no: "183", kind: "日報" },
    { no: "weekly-20261128", kind: "週報", link: "x" }, { no: "weekly-bad", kind: "週報" }, null,
    { no: "monthly-202611", kind: "月報", link: "y" }, { no: "monthly-2026", kind: "月報" },
  ];
  // 月報比照週報（2026-12-04）：只留 PilotOne 各期（monthly-<YYYYMM>），舊手動月報不列
  assert.deepEqual(listedIssues(list).map((i) => String(i.no)), ["183", "weekly-20261128", "monthly-202611"]);
  assert.equal(isLegacyMonthly({ no: "06", kind: "月報" }), true);
  assert.equal(isLegacyMonthly({ no: "monthly-202611", kind: "月報" }), false);
  assert.equal(isLegacyMonthly({ no: "06", kind: "週報" }), false);
  assert.equal(isLegacyWeekly({ no: 26, kind: "週報" }), true);
  assert.equal(isLegacyWeekly({ no: 26, kind: "月報" }), false);
  assert.deepEqual(listedIssues(null), []);
});

test("archiveCard 產出的週報卡片一定通過 listedIssues（兩邊的 no 格式要一致）", () => {
  const it = issueFrom({ site: site() }, "20261202", tree, REPO);
  assert.equal(listedIssues([archiveCard(it)]).length, 1);
  const wk = JSON.parse(readFileSync(new URL("../../data/weekly.json", import.meta.url), "utf8"));
  assert.equal(listedIssues(wk.archive).length, wk.archive.length);
});

test("nlWeeklyRows：後台週報清單讀 data/weekly.json 各期（新到舊），審核貼文 id 用送審資料夾日期", () => {
  const rows = nlWeeklyRows({ history: [
    { no: 1, runDate: "20261128", date: "2026.11.28", theme: "理財", headline: "第一週", rangeShort: "11/22–11/27", cards: ["a", "b"], folder: "20261202" },
    { no: 2, runDate: "20261205", date: "2026.12.05", theme: "AI", headline: "第二週", cards: [], folder: "20261205" },
    { no: 3, runDate: "bad", headline: "壞資料" }, { no: 4, runDate: "20261212" },
  ] });
  assert.deepEqual(rows.map((r) => r.no), [2, 1]);
  assert.equal(rows[1].postId, "cs_weekly_20261202");
  assert.equal(rows[1].link, "/AllenI3Aurora/weekly.html?wk=20261128");
  assert.equal(rows[1].cards, 2);
  assert.deepEqual(nlWeeklyRows(null), []);
  const wk = JSON.parse(readFileSync(new URL("../../data/weekly.json", import.meta.url), "utf8"));
  assert.equal(nlWeeklyRows(wk).length, wk.count);
});

test("nlSplitIssues：aurora_issues 的手動週報收進舊版區；後台預設資料不再帶範例週報", () => {
  const { rows, legacyWeekly, legacyMonthly } = nlSplitIssues([{ id: "a", kind: "週報" }, { id: "b", kind: "月報" }, { id: "c", kind: "日報" }]);
  assert.deepEqual(rows.map((r) => r.id), ["c"]);
  assert.deepEqual(legacyWeekly.map((r) => r.id), ["a"]);
  assert.deepEqual(legacyMonthly.map((r) => r.id), ["b"]);   // 月報比照週報（2026-12-04）
  const seed = adminSrc.split("const SEED = {")[1].split("\n};")[0];
  assert.doesNotMatch(seed, /kind: "(週報|月報)"/);
});

test("nlMonthlyRows：後台月報清單讀 data/monthly.json 各期（月份新到舊），審核貼文 id 用送審資料夾日期", () => {
  const rows = nlMonthlyRows({ history: [
    { no: 1, month: "202611", label: "2026 年 11 月號", runDate: "20261204", date: "2026.12.04", headline: "十一月", range: "11/1–11/30",
      stats: { items: 252 }, trends: [1, 2, 3, 4, 5], weeklies: [1], cards: ["a", "b"], folder: "20261204" },
    { no: 2, month: "202612", label: "2026 年 12 月號", runDate: "20270101", headline: "十二月" },
    { no: 3, month: "bad", headline: "壞資料" }, { no: 4, month: "202701" }, null,
  ] });
  assert.deepEqual(rows.map((r) => r.no), [2, 1]);
  assert.equal(rows[0].postId, "cs_monthly_20270101");   // 沒有 folder 時退回執行日
  assert.equal(rows[1].postId, "cs_monthly_20261204");
  assert.equal(rows[1].link, "/AllenI3Aurora/monthly.html?m=202611");
  assert.deepEqual([rows[1].trends, rows[1].items, rows[1].weeklies, rows[1].cards], [5, 252, 1, 2]);
  assert.deepEqual(nlMonthlyRows(null), []);
  const mo = JSON.parse(readFileSync(new URL("../../data/monthly.json", import.meta.url), "utf8"));
  assert.equal(nlMonthlyRows(mo).length, mo.count);
});

test("nlPostPublished：FB／IG／Threads 任一平台已發布才算已發布", () => {
  assert.equal(nlPostPublished({ fb: { state: "draft" }, ig: { state: "published" } }), true);
  assert.equal(nlPostPublished({ fb: { state: "published", enabled: false } }), false);
  assert.equal(nlPostPublished({ fb: { state: "scheduled" } }), false);
  assert.equal(nlPostPublished(null), false);
});
