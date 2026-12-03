/* 常聽 Podcast · 重點筆記 合併清單（ui_kits/aurora/Dashboard.jsx 的 mergedPodcastList）：
   未轉錄成功（只有 RSS 節目說明）的集數不發布。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../ui_kits/aurora/Dashboard.jsx", import.meta.url), "utf8");
const body = src.split("/* podcast-merge:start */")[1].split("/* podcast-merge:end */")[0];
const run = (win) => new Function("window", body + "; return mergedPodcastList();")(win);

const podcasts = [
  { title: "游庭皓的財經皓角 — 早晨財經速解讀", url: "https://example.com/a" },
  { title: "Acquired", url: "https://example.com/b" },
];
const note = (id, date) => ({ id, show: "游庭皓的財經皓角", title: "t" + id, date, status: "published", source: "notes" });
const rss = (show, date) => ({ id: "rss-" + show + date, show, title: "rss", date, source: "rss", summary: "主題：節目說明" });

test("當天集數只有 RSS 節目說明（尚未轉錄）→ 不發布，改顯示上一集已完成的筆記", () => {
  const list = run({ KIT: { podcasts, podcastEpisodes: [] },
    AURORA: { podNotes: [note("yutinghao-20261202", "2026.12.02")], rssEpisodes: [rss("游庭皓的財經皓角", "2026.12.03"), rss("Acquired", "2026.10.19")] } });
  assert.equal(list.length, 2);
  assert.equal(list[0].ep.id, "yutinghao-20261202");
  assert.equal(list[1].ep, null);            // 沒有任何筆記的節目退回連結卡
  assert.equal(list[1].p.title, "Acquired");
  assert.ok(!list.some((x) => x.ep && x.ep.source === "rss"));
});

test("完全沒有筆記時：不出現任何 RSS 集數，只剩連結卡", () => {
  const list = run({ KIT: { podcasts, podcastEpisodes: [] }, AURORA: { podNotes: [], rssEpisodes: [rss("游庭皓的財經皓角", "2026.12.03"), rss("沒在常聽清單的節目", "2026.12.03")] } });
  assert.deepEqual(list.map((x) => x.ep), [null, null]);
});

test("後台編修的集數與逐字稿筆記照常顯示；同日以逐字稿筆記優先；草稿不顯示", () => {
  const list = run({ KIT: { podcasts, podcastEpisodes: [
    { id: "kit-1", show: "游庭皓的財經皓角", date: "2026.12.02", status: "published" },
    { id: "kit-2", show: "Acquired", date: "2026.11.01" },
    { id: "kit-3", show: "Acquired", date: "2026.11.20", status: "draft" } ] },
    AURORA: { podNotes: [note("yutinghao-20261202", "2026.12.02")], rssEpisodes: [] } });
  assert.deepEqual(list.map((x) => x.ep.id), ["yutinghao-20261202", "kit-2"]);
});
