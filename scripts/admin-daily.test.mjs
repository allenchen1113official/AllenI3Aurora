/* 後台電子報 · 日報分頁併入 PilotOne 已發布的日報（admin/admin.jsx 的 pilotOneDaily，純函式）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KNOWN_TOPICS } from "./social/ingest-core.mjs";

const src = readFileSync(new URL("../admin/admin.jsx", import.meta.url), "utf8");
const body = src.split("/* nl-pilotone:start */")[1].split("/* nl-pilotone:end */")[0];
const { pilotOneDaily, NL_P1_DAILY } = new Function(body + "; return { pilotOneDaily, NL_P1_DAILY };")();

const post = (id, topic, date, ch) => ({ id, title: topic + " " + date, source: { topic, date }, fb: { enabled: true, state: "draft", caption: topic + " " + date + "\n\n第一段重點\n第二段" }, ig: { enabled: true, state: "draft" }, th: { enabled: true, state: "draft" }, ...ch });

test("日報主題都是 PilotOne 的固定主題，且涵蓋今日關注動態七則", () => {
  for (const k of Object.keys(NL_P1_DAILY)) assert.ok(KNOWN_TOPICS[k], k);
  assert.deepEqual(Object.keys(NL_P1_DAILY).sort(), ["daily", "dailypick", "heatmap", "industryflow", "ma-breakout", "noon", "stockradar", "tsm-prebrief"]);
});

test("只列已發布的日報主題；草稿、排程中、週報與其他主題不列", () => {
  const pub = { enabled: true, state: "published", publishedAt: "2026-12-02T00:05:00.000Z", permalink: "https://www.facebook.com/p/1", caption: "daily 2026-12-02\n\n重點摘要" };
  const d = pilotOneDaily([
    post("cs_daily_20261202", "daily", "2026-12-02", { fb: pub }),
    post("cs_noon_20261202", "noon", "2026-12-02", {}),                                    // 草稿
    post("cs_heatmap_20261201", "heatmap", "2026-12-01", { fb: { enabled: true, state: "scheduled" } }),
    post("cs_weekly_20261128", "weekly", "2026-11-28", { fb: pub }),                       // 週報不屬於日報
    post("cs_yt-abc12345_20261202", "yt-abc12345", "2026-12-02", { fb: pub }),
    { id: "manual", title: "手動貼文", fb: pub },                                           // 無 source
  ]);
  assert.deepEqual(d.map((x) => x.id), ["cs_daily_20261202"]);
  assert.equal(d[0].label, "艾倫極光日報");
  assert.equal(d[0].date, "2026.12.02");
  assert.equal(d[0].text, "重點摘要");
  assert.deepEqual(d[0].channels.map((c) => c.ch), ["fb"]);
});

test("依日期新到舊；任一平台已發布即列入；連結只收 https，FB 無 permalink 用 postId", () => {
  const d = pilotOneDaily([
    post("cs_stockradar_20261130", "stockradar", "2026-11-30", { ig: { enabled: true, state: "published", permalink: "javascript:alert(1)", publishedAt: "2026-11-30T15:00:00Z" } }),
    post("cs_tsm-prebrief_20261202", "tsm-prebrief", "", { fb: { enabled: true, state: "published", postId: "123_456", publishedAt: "2026-12-01T23:01:00Z" }, th: { enabled: true, state: "published", permalink: "https://www.threads.net/t/x", publishedAt: "2026-12-01T23:02:00Z" } }),
    post("cs_dailypick_20261201", "dailypick", "2026-12-01", { th: { enabled: false, state: "published" }, fb: { enabled: true, state: "published", permalink: "https://www.facebook.com/p/2" } }),
  ]);
  assert.deepEqual(d.map((x) => x.topic), ["tsm-prebrief", "dailypick", "stockradar"]);
  assert.equal(d[0].date, "2026.12.02");                       // source.date 缺 → 由文件 ID 取
  assert.equal(d[0].channels[0].url, "https://www.facebook.com/123_456");
  assert.equal(d[0].publishedAt, "2026-12-01T23:01:00Z");
  assert.equal(d[2].channels[0].url, "");                      // 可疑連結不輸出
  assert.deepEqual(d[1].channels.map((c) => c.ch), ["fb"]);    // 停用的平台不算
});

test("沒有資料或格式不對不會壞", () => {
  assert.deepEqual(pilotOneDaily(null), []);
  assert.deepEqual(pilotOneDaily([null, {}, { source: {} }]), []);
});
