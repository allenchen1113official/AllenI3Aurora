/* 回饋蜂測試：node --test scripts/hive/hive.test.mjs（不連外部服務） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { accessToken, createGoogle, SITE_URL } from "./google.mjs";
import { readPageviews } from "./cloudflare.mjs";
import { searchRanges, webRanges, pageGroups, socialWeek, columns, suggestTopics, suggestAdjustment, signupFunnel, waitlist, buildReport, buildMail, change } from "./report-core.mjs";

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

test("網站瀏覽：以台北整日計算、開始蒐集前不比較、欄目合計文章頁", () => {
  assert.deepEqual(webRanges(now), { current: { start: "2026-12-27T16:00:00.000Z", end: "2027-01-03T16:00:00.000Z" }, previous: { start: "2026-12-20T16:00:00.000Z", end: "2026-12-27T16:00:00.000Z" } });
  const B = "/AllenI3Aurora/", pages = [{ path: B, views: 5 }, { path: B + "index.html", views: 2 }, { path: B + "weekly.html", views: 3 }, { path: B + "issues/weekly/20261227.html", views: 6 }, { path: "/blog/", views: 99 }];
  assert.deepEqual(pageGroups(pages), [{ label: "艾倫極光週報", views: 9 }, { label: "首頁", views: 7 }]);
  const web = { current: { views: 16, visits: 8 }, previous: { views: 10, visits: 8 }, pages };
  const text = (n) => buildMail(buildReport({ search: null, posts: [], growth: null, subscribers: { total: 4, new7: 1, funnel: [{ label: "艾倫極光週報", sent: 1, confirmed: 1 }] }, web, now: n })).text;
  assert.match(text(now), /網站瀏覽：16（12\/31 才開始統計/);
  assert.match(text(now), /艾倫極光週報：瀏覽 9 次，送出 1 人/);
  assert.match(text(now + 7 * 86400e3), /網站瀏覽：16\n/); // 前一週不完整，不比較
  assert.match(text(now + 14 * 86400e3), /網站瀏覽：16（比前一週多 6）/);
});

test("Cloudflare：帶入區間與主機；GraphQL 錯誤與找不到帳戶都要丟出", async () => {
  const reply = (body, seen = {}) => async (u, o) => { Object.assign(seen, JSON.parse(o.body)); return new Response(JSON.stringify(body)); };
  const call = (f) => readPageviews({ token: "t", account: "a", ranges: webRanges(now), fetchImpl: f });
  const seen = {};
  const r = await call(reply({ data: { viewer: { accounts: [{ current: [{ count: 9, sum: { visits: 4 } }], previous: [], pages: [{ count: 9, dimensions: { requestPath: "/AllenI3Aurora/" } }] }] } }, errors: null }, seen));
  assert.deepEqual(r, { current: { views: 9, visits: 4 }, previous: { views: 0, visits: 0 }, pages: [{ path: "/AllenI3Aurora/", views: 9 }] });
  assert.equal(seen.variables.cur.requestHost, "allenchen1113official.github.io");
  await assert.rejects(call(reply({ data: null, errors: [{ message: "not authorized" }] })), /not authorized/);
  await assert.rejects(call(reply({ data: { viewer: { accounts: [] } } })), /找不到帳戶/);
});

test("產品候補：只累計已確認的人，依項目分開", () => {
  const w = waitlist([{ source: "page:products/toolkit", status: "confirmed" }, { source: "page:products/toolkit", status: "confirmed" }, { source: "page:products/ebook", status: "confirmed" },
    { source: "page:products/ebook", status: "pending" }, { source: "page:weekly", status: "confirmed" }]);
  assert.deepEqual(w, [{ label: "AI 內容自動化工具包", count: 2 }, { label: "電子書實戰版", count: 1 }]);
  assert.match(buildMail(buildReport({ search: null, posts: [], growth: null, subscribers: { total: 4, new7: 0, waitlist: w }, now })).text, /產品候補名單（累計）\nAI 內容自動化工具包：2 人/);
});

test("試產發現的問題：補發包算回原欄目、互動太低不建議減量、小樣本註明、不列法務頁", () => {
  const re = post("fin-noon-20261225", 3, 9), p = post("pn-gooaye-20261228", 3, 2);
  const c = columns([re, post("fin-mabreakout-20261209", 3, 1)], now);
  assert.deepEqual(c.map((x) => [x.key, x.family]), [["noon", ""], ["ma-breakout", ""]]);
  const t = suggestTopics({ queries: [], posts: [re, p], cols: [], now });
  assert.equal(t.length, 1); assert.match(t[0].why, /樣本很小/);
  const cols = [1, 0.25, 0].map((median, i) => ({ label: "x" + i, posts: 6, median }));
  assert.match(suggestAdjustment({ pages: [], cols }).title, /先不調整/);
  assert.deepEqual(pageGroups([{ path: "/AllenI3Aurora/privacy.html", views: 9 }]), []);
});
