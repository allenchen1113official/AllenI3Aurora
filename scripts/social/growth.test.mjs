/* AI3A Agent 粉專成長追蹤測試：node --test scripts/social/growth.test.mjs（不連外部服務） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchPageGrowth, mergeHistory, followerGain, growthProgress, tpDate, GROWTH_GOAL } from "./growth.mjs";

const NOW = Date.parse("2026-12-18T01:00:00Z"); // 台北 12/18 09:00
const DAY = 24 * 3600 * 1000;

/* 依路徑（＋metric）回應的假 call；未列出的丟 Graph 錯誤 */
function fakeCall(routes) {
  return async (method, path, params = {}) => {
    const key = path + (params.metric ? "?" + params.metric : "") + (params.period === "day" ? "@day" : "");
    if (!(key in routes)) { const e = new Error("(#100) unsupported " + key); e.code = 100; throw e; }
    return routes[key];
  };
}

test("台北日期：UTC 前一天 16:00 以後算台北隔天", () => {
  assert.equal(tpDate(Date.parse("2026-12-17T16:30:00Z")), "2026-12-18");
  assert.equal(tpDate(Date.parse("2026-12-17T15:59:00Z")), "2026-12-17");
});

test("快照：追蹤者、28 天瀏覽改用可用指標、90 天內 Reels 計數", async () => {
  const call = fakeCall({
    "me": { name: "艾倫報報", followers_count: 25, fan_count: 20 },
    // page_total_media_view_unique 不支援 → 改用 page_media_view
    "me/insights?page_media_view": { data: [{ name: "page_media_view", values: [{ value: 700 }, { value: 787 }] }] },
    "me/video_reels": { data: [{ id: "1", created_time: "2026-12-10T00:00:00+0000" }, { id: "2", created_time: "2026-08-01T00:00:00+0000" }] },
  });
  const s = await fetchPageGrowth(call, NOW);
  assert.equal(s.date, "2026-12-18");
  assert.equal(s.followers, 25);
  assert.equal(s.views28, 787);
  assert.equal(s.viewsMetric, "page_media_view");
  assert.equal(s.reels90, 1);
  assert.deepEqual(s.errors, []);
});

test("快照：days_28 不支援時改抓逐日值加總（含分項物件值）", async () => {
  const call = fakeCall({
    "me": { followers_count: 27 },
    "me/insights?page_total_media_view_unique@day": { data: [{ name: "page_total_media_view_unique", values: [{ value: 10 }, { value: 20 }, { value: { paid: 1, organic: 4 } }] }] },
  });
  const s = await fetchPageGrowth(call, NOW);
  assert.equal(s.views28, 35);
  assert.equal(s.viewsMetric, "page_total_media_view_unique（逐日加總）");
});

test("快照：沒有 followers_count 時用 fan_count；個別項目失敗只記錯誤", async () => {
  const call = fakeCall({ "me": { name: "艾倫報報", fan_count: 30 } });
  const s = await fetchPageGrowth(call, NOW);
  assert.equal(s.followers, 30);
  assert.equal(s.views28, null);
  assert.equal(s.reels90, null);
  assert.equal(s.errors.length, 2);
});

test("快照：Meta 回空資料時說明原因，不查已移除的 page_impressions_unique", async () => {
  const asked = [];
  const call = async (m, path, params = {}) => {
    if (params.metric) { asked.push(params.metric); return { data: [] }; }
    return path === "me" ? { followers_count: 28 } : { data: [] };
  };
  const s = await fetchPageGrowth(call, NOW);
  assert.equal(s.views28, null);
  assert.equal(s.errors.length, 1);
  assert.match(s.errors[0], /read_insights.*100 個讚/);
  assert.ok(!asked.includes("page_impressions_unique"));
});

test("快照：三項都取不到才丟錯", async () => {
  await assert.rejects(fetchPageGrowth(fakeCall({}), NOW), /unsupported me/);
});

test("歷史：同日覆蓋、排序、只留最近 N 天", () => {
  const h = [{ date: "2026-12-16", followers: 20 }, { date: "2026-12-18", followers: 24 }, { date: "2026-12-17", followers: 22 }];
  const m = mergeHistory(h, { date: "2026-12-18", followers: 25, views28: 787, reels90: 0 }, 2);
  assert.deepEqual(m.map((x) => [x.date, x.followers]), [["2026-12-17", 22], ["2026-12-18", 25]]);
  assert.deepEqual(mergeHistory(null, { date: "2026-12-18", followers: 1 }).length, 1);
});

test("淨增：近 7 天以 7 天前（或最早）那筆為基準；不足兩筆為 null", () => {
  assert.equal(followerGain([{ date: "2026-12-18", followers: 25 }], 7), null);
  const h = [];
  for (let i = 10; i >= 0; i--) h.push({ date: tpDate(NOW - i * DAY), followers: 100 - i * 2 });
  assert.equal(followerGain(h, 7), 14);
  assert.equal(followerGain(h, 28), 20);
});

test("進度：達成率、每日需增、以近 7 天速度推估達標日、資格判定", () => {
  const h = [];
  for (let i = 7; i >= 0; i--) h.push({ date: tpDate(NOW - i * DAY), followers: 9300 + (7 - i) * 100 });
  const snap = { followers: 10000 - 300, views28: 75000, reels90: 2 };
  const p = growthProgress(snap, h, { deadline: "2026-12-27", now: NOW });
  assert.equal(p.followersPct, 97);
  assert.equal(p.views28Pct, 50);
  assert.equal(p.reelsOk, false);
  assert.equal(p.eligible, false);
  assert.equal(p.gain7, 700);
  assert.equal(p.daysLeft, 10);
  assert.equal(p.needPerDay, 30);
  assert.equal(p.etaDate, "2026-12-21");
  const ok = growthProgress({ followers: GROWTH_GOAL.followers, views28: GROWTH_GOAL.views28, reels90: 3 }, [], { now: NOW });
  assert.equal(ok.eligible, true);
  assert.equal(ok.followersPct, 100);
});
