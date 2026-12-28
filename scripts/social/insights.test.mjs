/* 社群成效同步測試：node --test scripts/social/insights.test.mjs（不連外部服務） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInsightsClients, channelsToSync, syncInsights, totalStats, mediaIdOf, missingFbScopes, missingIgScopes, fbReachGate } from "./insights.mjs";

const T0 = Date.parse("2026-10-28T01:00:00Z");
const DAY = 24 * 3600 * 1000;

/* 依路徑回應的假 fetch；未列出的路徑回 Graph 錯誤 */
function routeFetch(routes) {
  const reqs = [];
  const f = async (url) => {
    reqs.push(url);
    const u = new URL(url);
    const key = u.pathname.replace(/^\/v[\d.]+\//, "") + (u.searchParams.get("metric") ? "?" + u.searchParams.get("metric") : "");
    const body = routes[key];
    if (body === undefined) return { ok: false, status: 400, json: async () => ({ error: { message: "(#100) unsupported " + key, code: 100 } }) };
    return { ok: true, status: 200, json: async () => body };
  };
  f.reqs = reqs;
  return f;
}

test("FB：心情＋留言＋分享為互動；觸及取第一個可用的指標", async () => {
  const f = routeFetch({
    "PG_1": { reactions: { summary: { total_count: 40 } }, comments: { summary: { total_count: 5 } }, shares: { count: 3 } },
    // post_total_media_view_unique 取不到（空陣列）→ 改用 post_media_view
    "PG_1/insights?post_total_media_view_unique": { data: [] },
    "PG_1/insights?post_media_view": { data: [{ name: "post_media_view", values: [{ value: 1200 }] }] },
  });
  const c = createInsightsClients({ metaToken: "T", fetchImpl: f });
  assert.deepEqual(await c.fb("PG_1"), { reach: 1200, likes: 40, comments: 5, shares: 3, engagement: 48 });
});

test("IG：讚＋留言＋分享＋收藏；不支援的指標略過", async () => {
  const f = routeFetch({
    "IGM1": { like_count: 80, comments_count: 6 },
    "IGM1/insights?reach": { data: [{ name: "reach", total_value: { value: 2300 } }] },
    "IGM1/insights?saved": { data: [{ name: "saved", values: [{ value: 9 }] }] },
  });
  const c = createInsightsClients({ metaToken: "T", fetchImpl: f });
  const r = await c.ig("IGM1");
  assert.equal(r.reach, 2300);
  assert.equal(r.shares, 0);
  assert.equal(r.engagement, 80 + 6 + 9);
});

test("Threads：views 為觸及，讚＋回覆＋轉發＋引用為互動", async () => {
  const f = routeFetch({
    "THM1/insights?views,likes,replies,reposts,quotes": { data: [
      { name: "views", values: [{ value: 900 }] }, { name: "likes", values: [{ value: 30 }] },
      { name: "replies", values: [{ value: 4 }] }, { name: "reposts", values: [{ value: 2 }] }, { name: "quotes", values: [{ value: 1 }] },
    ] },
  });
  const c = createInsightsClients({ threadsToken: "T", fetchImpl: f });
  const r = await c.th("THM1");
  assert.equal(f.reqs[0].startsWith("https://graph.threads.net/v1.0/THM1/insights?"), true);
  assert.deepEqual(r, { reach: 900, likes: 30, comments: 4, shares: 3, engagement: 37 });
});

test("只同步 30 天內已發布、有平台 ID 的頻道", () => {
  const p = {
    fb: { enabled: true, state: "published", postId: "PG_1", publishedAt: new Date(T0 - 2 * DAY).toISOString() },
    ig: { enabled: true, state: "failed", mediaId: null },
    th: { enabled: true, state: "published", mediaId: "THM1", publishedAt: new Date(T0 - 40 * DAY).toISOString() },
  };
  assert.deepEqual(channelsToSync(p, T0), ["fb"]);
  assert.equal(mediaIdOf(p, "fb"), "PG_1");
});

test("totalStats：觸及只加有值的頻道，全部沒有時為 null", () => {
  assert.deepEqual(totalStats({ fb: { reach: 100, engagement: 5 }, ig: { reach: null, engagement: 3 } }), { reach: 100, engagement: 8 });
  assert.deepEqual(totalStats({ th: { reach: null, engagement: 2 } }), { reach: null, engagement: 2 });
  assert.deepEqual(totalStats({ fb: { reach: null, engagement: null } }), { reach: null, engagement: null });
});

test("syncInsights：寫回 stats、保留其他頻道舊值、單一頻道失敗不影響其他", async () => {
  const pub = (d) => new Date(T0 - d * DAY).toISOString();
  const posts = [
    { id: "a", fb: { enabled: true, state: "published", postId: "PG_1", publishedAt: pub(1) },
      ig: { enabled: true, state: "published", mediaId: "IGM1", publishedAt: pub(1) },
      stats: { channels: { th: { reach: 7, engagement: 1 } } } },
    { id: "old", fb: { enabled: true, state: "published", postId: "PG_9", publishedAt: pub(60) } },
  ];
  const updates = [];
  const store = { listPublished: async () => posts, update: async (id, patch) => updates.push([id, patch]) };
  const clients = {
    fb: async () => ({ reach: 100, engagement: 10 }),
    ig: async () => { throw Object.assign(new Error("Unsupported get request"), { code: 100 }); },
  };
  const r = await syncInsights({ store, clients, now: T0, log: () => {} });
  assert.equal(r.updated, 1);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].ch, "ig");
  const [id, patch] = updates[0];
  assert.equal(id, "a");
  assert.equal(patch.stats.channels.fb.reach, 100);
  assert.deepEqual(patch.stats.channels.th, { reach: 7, engagement: 1 }, "保留先前的 Threads 數字");
  assert.equal(patch.stats.reach, 107);
  assert.equal(patch.stats.engagement, 11);
});

test("syncInsights：DRY-RUN 不寫入；未設定平台的頻道略過", async () => {
  const posts = [{ id: "a", th: { enabled: true, state: "published", mediaId: "THM1", publishedAt: new Date(T0).toISOString() } }];
  const updates = [];
  const r = await syncInsights({ store: { listPublished: async () => posts, update: async (...a) => updates.push(a) }, clients: { fb: async () => ({}) }, now: T0, log: () => {} });
  assert.equal(r.updated, 0);
  const r2 = await syncInsights({ store: { listPublished: async () => posts, update: async (...a) => updates.push(a) }, clients: { th: async () => ({ reach: 1, engagement: 1 }) }, now: T0, dryRun: true, log: () => {} });
  assert.equal(r2.updated, 1);
  assert.equal(updates.length, 0);
});

/* 比照 Meta 實際行為：帶 reactions／comments 欄位就回 #10，只讀 shares 會成功；影片節點另有 views */
function fbFetch({ shares = {}, videos = {}, insights = {} } = {}) {
  const reqs = [];
  const f = async (url) => {
    const u = new URL(url), path = u.pathname.replace(/^\/v[\d.]+\//, ""), fields = u.searchParams.get("fields") || "", metric = u.searchParams.get("metric");
    reqs.push(path + "?" + (metric || fields));
    const ok = (b) => ({ ok: true, status: 200, json: async () => b });
    if (metric) return ok({ data: insights[path + "?" + metric] ? [insights[path + "?" + metric]] : [] });
    if (videos[path]) return ok(videos[path]);
    if (/reactions|comments/.test(fields)) return { ok: false, status: 400, json: async () => ({ error: { message: "(#10) This endpoint requires the 'pages_read_user_content' permission", code: 10 } }) };
    return ok(shares[path] ? { id: path, shares: { count: shares[path] } } : { id: path });
  };
  f.reqs = reqs;
  return f;
}

test("FB：缺 pages_read_user_content 時，心情改用 insights，分享數單獨讀；被拒的欄位同一輪不再請求", async () => {
  const f = fbFetch({ shares: { PG_2: 4 }, insights: {
    "PG_2/insights?post_reactions_by_type_total": { name: "post_reactions_by_type_total", values: [{ value: { like: 12, love: 3 } }] },
    "PG_2/insights?post_total_media_view_unique": { name: "post_total_media_view_unique", values: [{ value: 500 }] } } });
  const c = createInsightsClients({ metaToken: "T", fetchImpl: f });
  assert.deepEqual(await c.fb("PG_2"), { reach: 500, likes: 15, comments: null, shares: 4, engagement: 19 });
  await c.fb("PG_3");
  assert.equal(f.reqs.filter((r) => /reactions\.summary/.test(r)).length, 1);
});

test("FB：兩項權限都缺時貼文記為無資料（null），不是 0，也不發注定失敗的請求", async () => {
  const f = fbFetch({ shares: { PG_5: 2 } });
  const c = createInsightsClients({ metaToken: "T", fbScopes: ["pages_read_engagement"], fetchImpl: f });
  assert.deepEqual(await c.fb("PG_4"), { reach: null, likes: null, comments: null, shares: null, engagement: null });
  assert.deepEqual(await c.fb("PG_5"), { reach: null, likes: null, comments: null, shares: 2, engagement: 2 });
  assert.deepEqual(f.reqs, ["PG_4?shares", "PG_5?shares"]);
  assert.deepEqual(missingFbScopes(["pages_read_engagement"]), ["read_insights", "pages_read_user_content"]);
  assert.deepEqual(missingFbScopes(null), []);
});

test("FB Reels：讀影片節點的 views／likes／comments", async () => {
  const f = fbFetch({ videos: { "991": { id: "991", views: 215, likes: { data: [], summary: { total_count: 3 } }, comments: { data: [], summary: { total_count: 0 } } } } });
  const c = createInsightsClients({ metaToken: "T", fbScopes: ["pages_read_engagement"], fetchImpl: f });
  assert.deepEqual(await c.fb("991", { kind: "reel" }), { reach: 215, likes: 3, comments: 0, shares: null, engagement: 3 });
});

test("syncInsights：FB 貼文被拒不影響 Reels；全部讀不到時保留先前數字", async () => {
  const pub = new Date(T0 - DAY).toISOString();
  const fb = (postId, kind) => ({ enabled: true, state: "published", postId, publishedAt: pub, ...(kind ? { kind } : {}) });
  const posts = [{ id: "a", fb: fb("P_1") }, { id: "b", fb: fb("P_2") }, { id: "r", fb: fb("991", "reel") },
    { id: "k", fb: fb("992", "reel"), stats: { channels: { fb: { reach: 9, engagement: 1 } } } }];
  const updates = {};
  let postCalls = 0;
  const clients = { fb: async (id, c) => {
    if (c.kind !== "reel") { postCalls++; throw Object.assign(new Error("(#10) requires the 'x' permission"), { code: 10 }); }
    return id === "991" ? { reach: 215, engagement: 0 } : { reach: null, engagement: null };
  } };
  const r = await syncInsights({ store: { listPublished: async () => posts, update: async (id, p) => { updates[id] = p; } }, clients, now: T0, log: () => {} });
  assert.equal(postCalls, 1);
  assert.ok(r.denied.fb);
  assert.deepEqual(Object.keys(updates), ["r"]);
  assert.equal(updates.r.stats.reach, 215);
});

/* 後台「近 30 天成效」卡（admin/content-hub.jsx 的 hub-perf 區段） */
const hubSrc = readFileSync(new URL("../../admin/content-hub.jsx", import.meta.url), "utf8");
const hubBody = hubSrc.split("/* hub-perf:start")[1].split("/* hub-perf:end */")[0].replace(/^[^\n]*\n/, "");
const { hubPerf, hubPerfNotes } = new Function(hubBody + "; return { hubPerf, hubPerfNotes };")();

test("成效卡：FB 計入總數；讀不到的平台為 null，不是 0", () => {
  const rows = [
    { stats: { channels: { fb: { reach: null, engagement: null }, ig: { reach: null, engagement: 9 }, th: { reach: 100, engagement: 1 } } } },
    { stats: { channels: { fb: { reach: 215, engagement: 3 } } } },
  ];
  const p = hubPerf(rows, ["fb", "ig", "th", "yt"]);
  assert.deepEqual(p.per.map((x) => [x.ch, x.posts, x.reachPosts, x.reach, x.eng]), [["fb", 2, 1, 215, 3], ["ig", 1, 0, null, 9], ["th", 1, 1, 100, 1]]);
  assert.equal(p.reach, 315);
  assert.equal(p.eng, 13);
  assert.equal(hubPerf([{ stats: { channels: { ig: { reach: null, engagement: 0 } } } }], ["ig"]).reach, null);
});

test("成效卡說明：依缺少的權限列出讀不到的項目；都有時不顯示", () => {
  assert.deepEqual(hubPerfNotes(undefined), []);
  assert.deepEqual(hubPerfNotes({ fb: [], ig: [] }), []);
  const [fb, ig] = hubPerfNotes({ fb: ["read_insights", "pages_read_user_content"], ig: ["instagram_business_manage_insights"] });
  assert.match(fb, /觸及、心情與留言讀不到，粉專 Token 缺 read_insights、pages_read_user_content/);
  assert.match(ig, /IG 觸及讀不到，IG_TOKEN 可能缺 instagram_business_manage_insights/);
  assert.deepEqual(hubPerfNotes({ fb: [], ig: ["instagram_manage_insights"] }), ["IG 觸及讀不到，粉專 Token 缺 instagram_manage_insights"]);
  assert.deepEqual(hubPerfNotes({ fb: [], ig: [] }, { likes: 28, need: 100 }), ["FB 一般貼文的觸及還沒有數字：Meta 只對 100 個讚以上的粉專提供洞察報告，目前 28 個"]);
  assert.deepEqual(hubPerfNotes({ fb: [], ig: [] }, null), []);
});

test("IG 沿用粉專 Token：缺 instagram_manage_insights 時只讀讚／留言，不發注定被拒的請求；補上後讀得到觸及", async () => {
  const routes = { "IGM3": { like_count: 4, comments_count: 1 }, "IGM3/insights?reach": { data: [{ name: "reach", values: [{ value: 88 }] }] } };
  const f = routeFetch(routes);
  const c = createInsightsClients({ metaToken: "PAGE", fbScopes: ["instagram_basic"], fetchImpl: f });
  const r = await c.ig("IGM3");
  assert.equal(r.reach, null);
  assert.equal(r.engagement, 5);
  assert.equal(f.reqs.length, 1);
  const f2 = routeFetch(routes);
  const c2 = createInsightsClients({ metaToken: "PAGE", fbScopes: ["instagram_basic", "instagram_manage_insights"], fetchImpl: f2 });
  assert.equal((await c2.ig("IGM3")).reach, 88);
  assert.ok(f2.reqs[0].startsWith("https://graph.facebook.com/"));
});

test("missingIgScopes：依實際使用的 Token 報對的權限名稱", () => {
  assert.deepEqual(missingIgScopes({ igToken: false, scopes: ["instagram_basic"] }), ["instagram_manage_insights"]);
  assert.deepEqual(missingIgScopes({ igToken: false, scopes: ["instagram_manage_insights"], denied: true }), []);
  assert.deepEqual(missingIgScopes({ igToken: false, scopes: null, denied: true }), ["instagram_manage_insights"]);
  assert.deepEqual(missingIgScopes({ igToken: false, scopes: null }), []);
  assert.deepEqual(missingIgScopes({ igToken: true, scopes: ["instagram_basic"], denied: true }), ["instagram_business_manage_insights"]);
  assert.deepEqual(missingIgScopes({ igToken: true, scopes: ["instagram_basic"] }), []);
});

test("fbReachGate：權限齊全、一般貼文全無觸及且未滿 100 讚才成立", () => {
  const base = { scopes: ["read_insights"], likes: 28, fbPosts: 10, fbPostReach: 0 };
  assert.deepEqual(fbReachGate(base), { likes: 28, need: 100 });
  assert.equal(fbReachGate({ ...base, scopes: [] }), null, "缺權限時由缺權限的說明處理");
  assert.equal(fbReachGate({ ...base, fbPostReach: 1 }), null);
  assert.equal(fbReachGate({ ...base, likes: 100 }), null);
  assert.equal(fbReachGate({ ...base, likes: null }), null);
  assert.equal(fbReachGate({ ...base, fbPosts: 0 }), null);
});

test("syncInsights：回報 FB 一般貼文篇數與有觸及的篇數（不含 Reels）；FB 觸及被拒會通知呼叫端", async () => {
  const pub = new Date(T0 - DAY).toISOString();
  const fb = (postId, kind) => ({ enabled: true, state: "published", postId, publishedAt: pub, ...(kind ? { kind } : {}) });
  const posts = [{ id: "a", fb: fb("P1") }, { id: "b", fb: fb("P2") }, { id: "r", fb: fb("V1", "reel") }];
  const clients = { fb: async (id) => ({ reach: id === "P2" || id === "V1" ? 5 : null, engagement: 1 }) };
  const r = await syncInsights({ store: { listPublished: async () => posts, update: async () => {} }, clients, now: T0, log: () => {} });
  assert.deepEqual([r.fbPosts, r.fbPostReach], [2, 1]);
  const seen = [];
  const c = createInsightsClients({ metaToken: "T", fbScopes: ["read_insights", "pages_read_user_content"], onFbInsightsError: (e) => seen.push(e.code),
    fetchImpl: routeFetch({ "P1": { reactions: { summary: { total_count: 2 } }, comments: { summary: { total_count: 0 } } } }) });
  assert.deepEqual(await c.fb("P1"), { reach: null, likes: 2, comments: 0, shares: 0, engagement: 2 });
  assert.deepEqual(seen, [100, 100]);
});

test("FB：存的是照片 ID 時先換成貼文 ID 再讀", async () => {
  const f = async (url) => {
    const u = new URL(url), path = u.pathname.replace(/^\/v[\d.]+\//, ""), fields = u.searchParams.get("fields");
    if (path === "777" && fields === "page_story_id") return { ok: true, status: 200, json: async () => ({ id: "777", page_story_id: "PG_777" }) };
    if (path === "PG_777") return { ok: true, status: 200, json: async () => ({ id: path, shares: { count: 2 } }) };
    return { ok: false, status: 400, json: async () => ({ error: { message: "(#100) Tried accessing nonexisting field (shares)", code: 100 } }) };
  };
  const c = createInsightsClients({ metaToken: "T", fbScopes: [], fetchImpl: f });
  assert.equal((await c.fb("777")).shares, 2);
  await assert.rejects(() => c.fb("888"), /nonexisting field/);
});

test("FB：欄位與 insights 全部取不到才丟錯", async () => {
  const c = createInsightsClients({ metaToken: "T", fetchImpl: routeFetch({}) });
  await assert.rejects(() => c.fb("PG_3"));
});

test("IG：有 igToken 時走 graph.instagram.com；只有讚／留言也算成功", async () => {
  const f = routeFetch({ "IGM2": { like_count: 7, comments_count: 2 } });
  const c = createInsightsClients({ metaToken: "PAGE", igToken: "IGT", fetchImpl: f });
  const r = await c.ig("IGM2");
  assert.ok(f.reqs[0].startsWith("https://graph.instagram.com/v25.0/IGM2?"));
  assert.ok(f.reqs[0].includes("access_token=IGT"));
  assert.equal(r.reach, null);
  assert.equal(r.engagement, 9);
});

test("syncInsights：平台權限不足後同一輪不再請求該平台，並回報 denied", async () => {
  const pub = new Date(T0 - DAY).toISOString();
  const posts = ["a", "b", "c"].map((id) => ({ id,
    fb: { enabled: true, state: "published", postId: "P" + id, publishedAt: pub },
    th: { enabled: true, state: "published", mediaId: "T" + id, publishedAt: pub } }));
  let thCalls = 0;
  const clients = {
    fb: async () => ({ reach: 1, engagement: 1 }),
    th: async () => { thCalls++; throw Object.assign(new Error("Application does not have permission for this action"), { code: 10 }); },
  };
  const r = await syncInsights({ store: { listPublished: async () => posts, update: async () => {} }, clients, now: T0, log: () => {} });
  assert.equal(thCalls, 1);
  assert.equal(r.updated, 3);
  assert.ok(r.denied.th);
});
