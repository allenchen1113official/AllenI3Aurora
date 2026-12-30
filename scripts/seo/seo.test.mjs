import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE, STATIC_PAGES, buildFeed, buildSitemap, collectIssues, isoDay, rssDate } from "./seo-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const data = {
  daily: [
    { date: "2026.12.30", title: "艾倫極光日報｜2026.12.30", subtitle: "A & B <C>", summary: "摘要" },
    { date: "2026.12.29", title: "艾倫極光日報｜2026.12.29" },
  ],
  weekly: { history: [{ runDate: "20261227", date: "2026.12.27", headline: "3 則新聞", news: [{ title: "甲" }, { title: "乙" }] }] },
  heatmap: { date: "2026.12.30" },
};

test("isoDay 接受三種寫法、拒絕無效日期", () => {
  assert.equal(isoDay("2026.12.30"), "2026-12-30");
  assert.equal(isoDay("20261230"), "2026-12-30");
  assert.equal(isoDay("2026-02-31"), "");
  assert.equal(isoDay(undefined), "");
});

test("沒有完整內容檔的日報不收錄；來源缺漏不會丟例外", () => {
  const got = collectIssues(data, (_k, y) => y === "20261230");
  assert.deepEqual(got.map((x) => x.url), [SITE + "daily.html?d=20261230", SITE + "heatmap.html", SITE + "weekly.html?wk=20261227"]);
  assert.deepEqual(collectIssues({}), []);
});

test("sitemap：首頁在前、欄目頁取最新日期、網址不重複、不含私密頁", () => {
  const s = buildSitemap(collectIssues(data));
  assert.match(s, new RegExp(`<url><loc>${SITE}</loc><lastmod>2026-12-30</lastmod>`));
  assert.match(s, /daily\.html<\/loc><lastmod>2026-12-30/);
  const locs = [...s.matchAll(/<loc>([^<]+)/g)].map((m) => m[1]);
  assert.equal(new Set(locs).size, locs.length);
  assert.ok(!/confirm\.html|manage\.html|admin/.test(s));
  assert.equal(s, buildSitemap(collectIssues(data)));
});

test("feed：跳脫特殊字元，沒有標題的欄目頁不列", () => {
  const f = buildFeed(collectIssues(data));
  assert.match(f, /A &amp; B &lt;C&gt;/);
  assert.ok(!f.includes("heatmap.html"));
  assert.equal(rssDate("2026-12-30"), "Wed, 30 Dec 2026 00:00:00 GMT"); // ＝台北 08:00
});

test("靜態頁都存在，首頁有搜尋與分享資訊、RSS 連結", () => {
  for (const p of STATIC_PAGES) assert.ok(fs.existsSync(path.join(ROOT, p)), p);
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const s of ['name="description"', 'property="og:image"', 'rel="canonical"', "feed.xml", "application/ld+json", "<noscript>"]) assert.ok(html.includes(s), s);
  JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  for (const m of html.match(/<noscript>[\s\S]*?<\/noscript>/)[0].matchAll(/href="\/AllenI3Aurora\/([^"]+)"/g)) assert.ok(fs.existsSync(path.join(ROOT, m[1])), m[1]);
});

test("focus-update.yml 會重產並提交這兩個檔案", () => {
  const y = fs.readFileSync(path.join(ROOT, ".github/workflows/focus-update.yml"), "utf8");
  assert.ok(y.indexOf("scripts/seo/build-seo.mjs\n") > y.indexOf("update-feeds.mjs\n"));
  assert.match(y, /git status --porcelain [^)]*sitemap\.xml feed\.xml/);
  assert.match(y, /git add sitemap\.xml feed\.xml/);
});
