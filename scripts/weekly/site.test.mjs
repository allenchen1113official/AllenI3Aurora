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
