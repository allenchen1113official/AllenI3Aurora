/* 回饋蜂測試：node --test scripts/hive/hive.test.mjs（不連外部服務） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { accessToken, createGoogle, SITE_URL } from "./google.mjs";
import { searchRanges, socialWeek, columns, suggestTopics, suggestAdjustment, signupFunnel, buildReport, buildMail, change } from "./report-core.mjs";

const now = Date.parse("2027-01-04T01:37:00Z"); // 台北週一 09:37
const ago = (d) => new Date(now - d * 86400e3).toISOString();
const post = (topic, d, engagement, extra = {}) => ({ title: topic + " 標題", source: { type: "claude-schedule", topic }, fb: { state: "published", publishedAt: ago(d) }, stats: { engagement, reach: null }, ...extra });
const q = (k, impressions, clicks = 0, position = 12) => ({ keys: [k], impressions, clicks, position });

test("搜尋區間：避開未定案的三天，兩週相鄰不重疊；台北清晨不會差一天", () => {
  const r = searchRanges(now);
  assert.deepEqual(r.current, { startDate: "2026-12-26", endDate: "2027-01-01" });
  assert.deepEqual(r.previous, { startDate: "2026-12-19", endDate: "2026-12-25" });
  assert.equal(r.month.startDate, "2026-12-05");
  assert.deepEqual(searchRanges(Date.parse("2027-01-03T20:00:00Z")).current, r.current); // 台北 1/4 04:00
});

test("社群週比較：讀不到觸及時是 null，不當成 0", () => {
  const s = socialWeek([post("daily", 1, 5), post("daily", 8, 2), post("daily", 20, 9)], now);
  assert.deepEqual(s.current, { posts: 1, reach: null, engagement: 5 });
  assert.equal(s.previous.engagement, 2);
});

test("欄目：排除 Reels、未滿一天與沒有互動數字的貼文", () => {
  const c = columns([post("daily", 2, 4), post("daily", 3, 8), post("daily", 0.5, 99), post("daily", 4, null),
    post("daily", 2, 99, { source: { type: "reel", topic: "daily" } })], now);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].posts, c[0].median], [2, 6]);
});

test("選題：搜尋需求優先，排除品牌字、股票代號與個股欄目，最多三個", () => {
  const posts = [post("yt-abcdef1", 3, 7), post("stock-2330", 3, 500), ...[2, 3, 4].flatMap((d) => [post("dailypick", d, 300), post("daily", d, 3)])];
  const t = suggestTopics({ queries: [q("艾倫報報", 900), q("2330", 800), q("台股 熱力圖", 40), q("少", 2)], posts, cols: columns(posts, now), now });
  assert.equal(t.length, 3);
  assert.match(t[0].title, /台股 熱力圖/);
  assert.match(t[1].title, /yt-abcdef1/);
  assert.match(t[2].title, /艾倫極光日報/);
});

test("調整：先看曝光高卻沒人點的頁面，再看欄目；資料不足就不調整", () => {
  assert.equal(suggestAdjustment({ pages: [q(SITE_URL + "noon.html", 200, 1)], cols: [] }).url, SITE_URL + "noon.html");
  const cols = [{ label: "A", posts: 6, median: 10 }, { label: "B", posts: 6, median: 8 }, { label: "C", posts: 6, median: 1 }];
  assert.match(suggestAdjustment({ pages: [], cols }).title, /「C」/);
  assert.match(suggestAdjustment({ pages: [q("x", 20)], cols: cols.slice(0, 2) }).title, /先不調整/);
});

test("信件：沒有任何資料也組得出來；內容跳脫；沒讀到的來源要寫明", () => {
  const m = buildMail(buildReport({ search: null, posts: [], growth: null, subscribers: null, now }), ["Google 搜尋讀取失敗"]);
  assert.match(m.text, /資料不足/); assert.match(m.html, /Google 搜尋讀取失敗/);
  const search = { current: [q("", 10, 2)], previous: [], queries: [q("<b>x</b>", 50)], pages: [q(SITE_URL, 10, 2)] };
  const r = buildMail(buildReport({ search, posts: [], growth: { followers: 28, gain7: null }, subscribers: { total: 3, new7: 1 }, now }));
  assert.doesNotMatch(r.html, /<b>x/); assert.match(r.html, /&lt;b&gt;x/);
  assert.match(r.text, /搜尋點擊：2（比前一週多 2）/);
  assert.equal(change(3, 3), "與前一週相同"); assert.equal(change(null, 3), "");
});

test("Google：簽章換 token、網址編碼、錯誤訊息", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const seen = [];
  const fetchImpl = async (url, o) => { seen.push([url, o]); return new Response(JSON.stringify(url.includes("oauth2") ? { access_token: "T" } : url.endsWith("/sites") ? { siteEntry: [{ siteUrl: SITE_URL, permissionLevel: "siteOwner" }] } : {}), { status: 200 }); };
  const g = createGoogle(await accessToken({ client_email: "a@b", private_key: privateKey }, ["s"], { fetchImpl }), { fetchImpl });
  assert.equal(await g.permission(), "siteOwner");
  assert.deepEqual(await g.query({}), []);
  assert.ok(seen[2][0].includes("https%3A%2F%2Fallenchen1113official.github.io%2FAllenI3Aurora%2F/searchAnalytics"));
  const bad = createGoogle("T", { fetchImpl: async () => new Response('{"error":{"message":"nope"}}', { status: 403 }) });
  await assert.rejects(bad.query({}), /HTTP 403）：nope/);
});

test("訂閱來源：依欄目彙整送出與確認人數，重複訂閱不計", () => {
  const f = signupFunnel([{ source: "issue:weekly/20261227", status: "confirmed" }, { source: "page:weekly", status: "pending" }, { source: "web", status: "unsubscribed" }, { source: "web", status: "duplicate" }, {}]);
  assert.deepEqual(f[0], { label: "艾倫極光週報", sent: 2, confirmed: 1 });
  assert.deepEqual(f.find((x) => x.label === "首頁訂閱管理"), { label: "首頁訂閱管理", sent: 1, confirmed: 1 });
  const m = buildMail(buildReport({ search: null, posts: [], growth: null, subscribers: { total: 4, new7: 1, funnel: f }, now }));
  assert.match(m.text, /艾倫極光週報：送出 2 人，已確認 1 人/);
});
