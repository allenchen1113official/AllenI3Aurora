import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIssues, localFetch, renderIssue } from "./build-issues.mjs";
import { SITE, STATIC_PAGES, buildFeed, buildSitemap, collectIssues, isoDay, preferStatic, rssDate } from "./seo-core.mjs";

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

const PAGES = ["daily", "prebrief", "noon", "weekly", "monthly", "whale", "industryflow", "mabreakout", "revenue3up", "dailypick"];

test("單期靜態頁：存在才改用靜態網址；已移出歷期的舊頁仍列入 sitemap", () => {
  const got = preferStatic(collectIssues(data), (p) => p === "issues/daily/20261230.html");
  assert.equal(got[0].url, SITE + "issues/daily/20261230.html");
  assert.ok(got.some((x) => x.url === SITE + "daily.html?d=20261229"));
  assert.match(buildSitemap(got, [], ["issues/noon/20261101.html"]), /issues\/noon\/20261101\.html/);
  assert.deepEqual(collectIssues({ noon: [{ ymd: "../../x", date: "2026.12.30", highlights: [] }] }), []);
});

test("欄目頁：內嵌程式前載入 issue-link.js、沒有相對的 .html 連結、focus-update 會重產", () => {
  const y = fs.readFileSync(path.join(ROOT, ".github/workflows/focus-update.yml"), "utf8");
  assert.ok(y.indexOf("scripts/seo/build-issues.mjs ||") < y.indexOf("run: node scripts/seo/build-seo.mjs"));
  assert.match(y, /git add issues/);
  for (const p of PAGES) {
    const h = fs.readFileSync(path.join(ROOT, p + ".html"), "utf8");
    assert.ok(h.indexOf("issue-link.js") > 0 && h.indexOf("issue-link.js") < h.indexOf("<script>\n(function"), p);
    assert.ok(!/href(?: = |=)["'](?:[a-z0-9]+\.html)?\?/.test(h), p);
    assert.ok(y.includes(`- "${p}.html"`), p);
  }
});

test("localFetch 只讀 data/ 底下的檔案", async () => {
  const f = localFetch(ROOT);
  assert.equal((await f("/AllenI3Aurora/data/daily.json")).ok, true);
  assert.equal((await f("/AllenI3Aurora/data/../package.json")).ok, false);
  assert.equal((await f("https://example.com/etc/passwd")).ok, false);
});

test("renderIssue：換上該期標題與 canonical；退回別期內容時拒絕", async (t) => {
  let JSDOM; try { ({ JSDOM } = await import("jsdom")); } catch { return t.skip("沒有 jsdom"); }
  const tpl = `<!DOCTYPE html><html><head><title>x</title><meta name="description" content="d"><meta property="og:image" content="https://a/b.png"></head><body><div class="wrap"><p id="t"></p><a href="weekly.html?wk=1">w</a><div id="histPanel">2026.12.30</div></div><div id="toast"></div><script>document.getElementById("t").textContent="2026.12.29 <b>";</script></body></html>`;
  const [bad, ok] = collectIssues({ daily: [{ date: "2026.12.30", title: "甲" }, { date: "2026.12.29", title: "乙</script>" }] });
  await assert.rejects(renderIssue(JSDOM, tpl, bad), /內容不是/);
  const h = await renderIssue(JSDOM, tpl, ok, { newer: bad });
  assert.ok(h.includes(`<link rel="canonical" href="${SITE}issues/daily/20261229.html">`));
  assert.ok(h.includes('href="/AllenI3Aurora/weekly.html?wk=1"') && !h.includes("histPanel") && h.includes("2026.12.29 &lt;b&gt;"));
  JSON.parse(h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(h, await renderIssue(JSDOM, tpl, ok, { newer: bad }));
});

test("buildIssues：某期失敗時，鄰期跳過它接到再前一期", async (t) => {
  let JSDOM; try { ({ JSDOM } = await import("jsdom")); } catch { return t.skip("沒有 jsdom"); }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "issues-"));
  fs.writeFileSync(path.join(root, "daily.html"), `<!DOCTYPE html><html><head><title>x</title><meta name="description" content="d"><meta property="og:image" content="https://a/b.png"></head><body><div class="wrap">2026.12.30 2026.12.28</div><div id="toast"></div></body></html>`);
  const r = await buildIssues(JSDOM, collectIssues({ daily: ["30", "29", "28"].map((d) => ({ date: "2026.12." + d, title: d })) }), { root });
  assert.deepEqual([r.written, r.failed.length], [2, 1]);
  const h = fs.readFileSync(path.join(root, "issues/daily/20261230.html"), "utf8");
  assert.ok(h.includes("issues/daily/20261228.html") && !h.includes("20261229"));
  fs.rmSync(root, { recursive: true });
});
