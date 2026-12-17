/* Drive 橋接與審核通知的行為測試（不連外部服務）：node --test scripts/social/bridge.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DRIVE_PATHS, DRIVE_FAMILIES, familyTopic, referencedFiles, needsSync, pickFile, pickFolder, q } from "./drive-bridge-core.mjs";
import { reviewItems, buildReviewMessage, lineText, REVIEW_URL, reviewItemOf, pendingNotices, markSent, seedLedger, SETTLE_MS, scanSince, shouldAdvanceScan, NOTIFY_OVERLAP_MS, SCAN_ADVANCE_MS, NOTIFY_WINDOW_MS } from "./notify-core.mjs";
import { KNOWN_TOPICS, topicInfo, docIdOf } from "./ingest-core.mjs";

const manifest = () => ({
  version: 1, topic: "heatmap", date: "2026-11-19", title: "今日關注動態｜台股熱力圖．上市／上櫃 2026/11/19（週四）",
  autoPublish: false, verified: true, producedAt: "2026-11-19T20:05:00+08:00",
  platforms: {
    fb: { caption: "fb.txt", images: ["Listed_FB.png", "OTC_FB.png"] },
    ig: { caption: "ig.txt", images: ["Listed_IG.png", "OTC_IG.png"] },
    threads: { caption: "threads.txt", images: ["Listed_IG.png"] },
  },
});

test("Drive 路徑涵蓋所有已知主題", () => {
  assert.deepEqual(Object.keys(DRIVE_PATHS).sort(), Object.keys(KNOWN_TOPICS).sort());
  assert.deepEqual(DRIVE_PATHS["txf-flash"], ["finance", "twex"]);
  assert.deepEqual(DRIVE_PATHS["tw-whale-weekly"], ["finance", "whale"]);
  assert.deepEqual(DRIVE_PATHS.weekly, ["newsletter", "week"]);
  assert.deepEqual(DRIVE_PATHS.monthly, ["newsletter", "month"]);
});

test("referencedFiles：文案與圖卡去重，擋下路徑穿越與子資料夾", () => {
  const r = referencedFiles(manifest());
  assert.deepEqual(r.bad, []);
  assert.deepEqual(r.files.sort(), ["Listed_FB.png", "Listed_IG.png", "OTC_FB.png", "OTC_IG.png", "fb.txt", "ig.txt", "threads.txt"]);
  const evil = manifest();
  evil.platforms.fb.images = ["../secret.png", "a/b.png", "manifest.json"];
  assert.deepEqual(referencedFiles(evil).bad, ["../secret.png", "a/b.png", "manifest.json"]);
});

test("needsSync：新送審包同步、producedAt 相同略過、變更才重新同步", () => {
  const m = manifest();
  assert.equal(needsSync(null, m).sync, true);
  assert.equal(needsSync(m, m).sync, false);
  assert.equal(needsSync(m, { ...m, producedAt: "2026-11-19T20:40:00+08:00" }).sync, true);
  assert.equal(needsSync(m, null).sync, false);
  const noTs = { ...m, producedAt: undefined };
  assert.equal(needsSync(noTs, { ...noTs }).sync, false);
  assert.equal(needsSync(noTs, { ...noTs, title: "改" }).sync, true);
});

test("pickFile／pickFolder：完全同名才算；檔案取最新、資料夾取最早（避開「20261119 2」）", () => {
  const files = [
    { id: "a", name: "fb.txt", modifiedTime: "2026-11-19T12:00:00Z" },
    { id: "b", name: "fb.txt", modifiedTime: "2026-11-19T12:30:00Z" },
    { id: "c", name: "fb (1).txt", modifiedTime: "2026-11-19T13:00:00Z" },
  ];
  assert.equal(pickFile(files, "fb.txt").id, "b");
  assert.equal(pickFile(files, "ig.txt"), null);
  const dirs = [
    { id: "x", name: "20261119", createdTime: "2026-11-19T10:00:00Z" },
    { id: "y", name: "20261119 2", createdTime: "2026-11-19T09:00:00Z" },
    { id: "z", name: "20261119", createdTime: "2026-11-19T11:00:00Z" },
  ];
  assert.equal(pickFolder(dirs, "20261119").id, "x");
});

test("Drive 查詢字串跳脫單引號", () => {
  assert.equal(q("O'Neil"), "O\\'Neil");
});

test("審核通知：只通知新建／重產的人工審核草稿", () => {
  const results = [
    { id: "cs_heatmap_20261119", topic: "heatmap", date: "20261119", status: "created", auto: false, title: "熱力圖標題", channels: ["fb", "ig", "th"] },
    { id: "cs_noon_20261119", topic: "noon", date: "20261119", status: "updated", auto: false, title: "午報", channels: ["fb", "th"] },
    { id: "cs_daily_20261119", topic: "daily", date: "20261119", status: "skipped", reason: "素材未變更" },
    { id: "cs_txf-flash_20261119", topic: "txf-flash", date: "20261119", status: "created", auto: true },
    { id: "cs_x", topic: "stockradar", date: "20261119", status: "invalid", errors: ["缺圖"] },
  ];
  const items = reviewItems(results);
  assert.deepEqual(items.map((r) => r.id), ["cs_heatmap_20261119", "cs_noon_20261119"]);
  const msg = buildReviewMessage(items);
  assert.match(msg.subject, /PilotOne 待審核/);
  assert.match(msg.text, /2 則貼文待審核/);
  assert.match(msg.text, /台股熱力圖．上市／上櫃 2026\/11\/19｜FB＋IG＋Threads/);
  assert.match(msg.text, /艾倫極光午報 2026\/11\/19｜FB＋Threads（素材已重產）/);
  assert.ok(msg.text.includes(REVIEW_URL) && msg.html.includes(REVIEW_URL));
  assert.equal(buildReviewMessage([]), null);
});

test("審核通知 HTML 跳脫標題、LINE 文字不超過上限", () => {
  const msg = buildReviewMessage([{ topic: "daily", date: "20261119", status: "created", title: "<b>x</b>", channels: ["fb"] }]);
  assert.ok(msg.html.includes("&lt;b&gt;x&lt;/b&gt;") && !msg.html.includes("<b>x</b>"));
  assert.ok(lineText({ text: "字".repeat(6000) }).length <= 4900);
});

/* ---------- 審核通知：以佇列狀態為準（2026-12-03） ---------- */
const NOW = Date.parse("2026-12-03T02:00:00Z");
const old = new Date(NOW - 30 * 60000).toISOString();
const chD = (o = {}) => ({ enabled: true, caption: "文案", state: "draft", ...o });
const sched = (topic, o = {}) => ({ title: "標題 " + topic, queueState: "draft", createdAt: old, updatedAt: old,
  source: { type: "claude-schedule", topic, date: "2026-12-03", producedAt: "2026-12-03T01:00:00Z" }, fb: chD(), ig: chD(), th: chD(), pc: { enabled: false, state: "draft" }, ...o });
const manual = (type, o = {}) => ({ title: "手動 " + type, queueState: "draft", createdAt: old, updatedAt: old, source: { type }, fb: chD(), ig: { enabled: false, state: "skipped" }, ...o });

test("審核通知：所有來源的待審貼文都列入，標籤／日期／平台正確", () => {
  const a = reviewItemOf("cs_stock-3661_20261203", sched("stock-3661"), NOW);
  assert.deepEqual([a.label, a.date, a.channels.join(), a.key], ["個股交易診斷 3661", "20261203", "fb,ig,th", "p:2026-12-03T01:00:00Z"]);
  assert.equal(reviewItemOf("x", sched("pn-gooaye-20261203"), NOW).label, "常聽 Podcast 重點筆記 gooaye-20261203");
  assert.equal(reviewItemOf("x", sched("yt-abc12345678"), NOW).label, "常看 YouTube 重點筆記 abc12345678");
  assert.equal(reviewItemOf("x", sched("weekly"), NOW).label, "艾倫極光週報");
  assert.equal(reviewItemOf("x", sched("monthly"), NOW).label, "艾倫極光月報");
  assert.equal(reviewItemOf("x", manual("issue"), NOW).label, "電子報送審");
  assert.equal(reviewItemOf("x", manual("manual"), NOW).label, "手動新增貼文");
  const v = reviewItemOf("x", manual("vlog", { fb: { enabled: false, state: "skipped" }, yt: chD() }), NOW);
  assert.deepEqual([v.label, v.channels.join(), v.date], ["Vlog 影片系列", "yt", "20261203"]);
  assert.equal(reviewItemOf("x", manual("hub", { hub: { stage: "review" } }), NOW).label, "中控台建立內容");
  assert.equal(reviewItemOf("x", { ...sched("pc-ep1"), fb: { enabled: false }, ig: { enabled: false }, th: { enabled: false }, pc: chD() }, NOW).channels.join(), "pc");
});

test("審核通知：不該通知的情況", () => {
  assert.equal(reviewItemOf("x", sched("daily", { queueState: "pending" }), NOW), null, "已核准");
  assert.equal(reviewItemOf("x", sched("daily", { queueState: "rejected" }), NOW), null, "已退回");
  assert.equal(reviewItemOf("x", sched("daily", { hub: { archived: true } }), NOW), null, "已封存");
  assert.equal(reviewItemOf("x", manual("hub", { hub: { stage: "draft" } }), NOW), null, "中控台只存草稿");
  assert.equal(reviewItemOf("x", manual("copy", { hub: { stage: "draft" } }), NOW), null, "複製的草稿");
  assert.equal(reviewItemOf("x", manual("manual", { title: "", fb: chD({ caption: " " }) }), NOW), null, "空白貼文");
  assert.equal(reviewItemOf("x", manual("issue", { updatedAt: new Date(NOW - SETTLE_MS + 1000).toISOString() }), NOW), null, "剛儲存，還在編修");
  assert.ok(reviewItemOf("x", sched("daily", { updatedAt: new Date(NOW).toISOString() }), NOW), "排程素材不必等");
  assert.equal(reviewItemOf("x", null, NOW), null);
});

test("審核通知：寄過不重寄、失敗的管道下一輪重試、素材重產再通知一次", () => {
  const posts = [{ id: "a", data: sched("daily") }, { id: "b", data: manual("issue") }];
  let todo = pendingNotices(posts, {}, { now: NOW });
  assert.deepEqual([todo.email.map((x) => x.id), todo.line.map((x) => x.id)], [["a", "b"], ["a", "b"]]);
  assert.ok(todo.email.every((x) => x.status === "created"));
  // Email 成功、LINE 失敗 → 只有 LINE 下一輪還在
  let sent = markSent({}, todo.email, "email", NOW);
  todo = pendingNotices(posts, sent, { now: NOW });
  assert.deepEqual([todo.email.length, todo.line.length], [0, 2]);
  sent = markSent(sent, todo.line, "line", NOW);
  assert.deepEqual(sent.a, { key: "p:2026-12-03T01:00:00Z", email: true, line: true, at: new Date(NOW).toISOString() });
  todo = pendingNotices(posts, sent, { now: NOW });
  assert.deepEqual([todo.email.length, todo.line.length], [0, 0]);
  // 撤回核准回到待審核：同一版素材不重寄
  assert.equal(pendingNotices([{ id: "a", data: sched("daily", { updatedAt: new Date(NOW).toISOString() }) }], sent, { now: NOW }).email.length, 0);
  // 素材重產（producedAt 改變）→ 再通知，標「素材已重產」；舊 key 的管道紀錄不沿用
  const re = sched("daily"); re.source = { ...re.source, producedAt: "2026-12-03T01:40:00Z" };
  todo = pendingNotices([{ id: "a", data: re }], sent, { now: NOW });
  assert.equal(todo.email[0].status, "updated");
  assert.match(buildReviewMessage(todo.email).text, /艾倫極光日報 2026\/12\/03｜FB＋IG＋Threads（素材已重產）/);
  sent = markSent(sent, todo.email, "email", NOW);
  assert.deepEqual([sent.a.key, sent.a.email, sent.a.line], ["p:2026-12-03T01:40:00Z", true, undefined]);
  // 只設定 Email 時不產生 LINE 待辦
  assert.deepEqual(Object.keys(pendingNotices(posts, {}, { channels: ["email"], now: NOW })), ["email"]);
});

test("審核通知：首次啟用把現有待審記為已通知；帳本清掉 14 天前紀錄", () => {
  const posts = [{ id: "a", data: sched("daily") }, { id: "b", data: manual("issue", { updatedAt: new Date(NOW).toISOString() }) }, { id: "c", data: sched("noon", { queueState: "done" }) }];
  const sent = seedLedger(posts, ["email"], NOW);
  assert.deepEqual(Object.keys(sent).sort(), ["a", "b"]);
  assert.equal(pendingNotices(posts, sent, { channels: ["email"], now: NOW + SETTLE_MS }).email.length, 0);
  const pruned = markSent({ z: { key: "k", email: true, at: new Date(NOW - 15 * 86400000).toISOString() }, a: sent.a }, [], "email", NOW);
  assert.deepEqual(Object.keys(pruned), ["a"]);
});

test("審核通知信：與既有版型一致，發布目的地依啟用平台", () => {
  const it = reviewItemOf("cs_stock-3661_20261203", sched("stock-3661", { title: "世芯-KY 3661 交易診斷 2026/12/03" }), NOW);
  const msg = buildReviewMessage([{ ...it, status: "created" }]);
  assert.equal(msg.subject, "［PilotOne 待審核］個股交易診斷 3661 2026/12/03");
  assert.ok(msg.html.includes("PILOTONE · 艾倫報報 ALLEN I³ AURORA") && msg.html.includes("PilotOne 有 1 則貼文待審核") && msg.html.includes("前往 PilotOne 審核"));
  assert.ok(msg.html.includes("核准後由官方 API 發布到 FB 粉專「艾倫報報」 / Instagram / Threads；未核准的貼文不會發出，也不會過期。"));
  const yt = buildReviewMessage([{ ...reviewItemOf("v", manual("vlog", { fb: { enabled: false }, yt: chD() }), NOW), status: "created" }]);
  assert.ok(yt.html.includes("發布到 YouTube；") && /Vlog 影片系列 2026\/12\/03｜YouTube/.test(yt.text));
});

import { fbNameMismatch } from "./core.mjs";
test("粉專名稱防呆：名稱不符暫停 FB；相符、* 或 Token 本身失效時不另外處理", () => {
  assert.match(fbNameMismatch({ ok: true, name: "陳艾倫" }, "艾倫報報"), /不是預期的粉專「艾倫報報」/);
  assert.equal(fbNameMismatch({ ok: true, name: "艾倫報報" }, "艾倫報報"), null);
  assert.equal(fbNameMismatch({ ok: true, name: "艾倫 報報" }, "艾倫報報"), null);
  assert.equal(fbNameMismatch({ ok: true, name: "陳艾倫" }, "*"), null);
  assert.equal(fbNameMismatch({ ok: false, name: null, error: "190" }, "艾倫報報"), null);
  assert.equal(fbNameMismatch(undefined, "艾倫報報"), null);
});

test("主題家族 yt：每支影片一份送審包，子代碼須為影片 ID 格式，且 ingest 認得", () => {
  assert.deepEqual(DRIVE_FAMILIES.yt.path, ["notes", "youtube"]);
  assert.equal(familyTopic("yt", "dQw4w9WgXcQ"), "yt-dQw4w9WgXcQ");
  assert.equal(familyTopic("yt", "Ab_-12"), "yt-Ab_-12");
  assert.equal(familyTopic("yt", "../x"), null);
  assert.equal(familyTopic("yt", "a b c d e f"), null);
  assert.equal(familyTopic("yt", ""), null);
  assert.equal(familyTopic("nope", "dQw4w9WgXcQ"), null);
  assert.equal(topicInfo("yt-dQw4w9WgXcQ").family, "yt");
  assert.match(topicInfo("yt-dQw4w9WgXcQ").label, /常看 YouTube 重點筆記/);
  assert.notEqual(docIdOf("yt-aaaaaaaaaaa", "20261123"), docIdOf("yt-bbbbbbbbbbb", "20261123"));
});

test("主題家族 pn：常聽 Podcast 重點筆記每集一份，子代碼＝<節目代碼>-<YYYYMMDD>，且 ingest 認得", () => {
  assert.deepEqual(DRIVE_FAMILIES.pn.path, ["notes", "podcast"]);
  assert.equal(familyTopic("pn", "yutinghao-20261124"), "pn-yutinghao-20261124");
  assert.equal(familyTopic("pn", "ai-lanren-20261124"), "pn-ai-lanren-20261124");
  assert.equal(familyTopic("pn", "Yutinghao-20261124"), null);
  assert.equal(familyTopic("pn", "yutinghao-2026112"), null);
  assert.equal(familyTopic("pn", "../x-20261124"), null);
  assert.equal(topicInfo("pn-yutinghao-20261124").family, "pn");
  assert.match(topicInfo("pn-yutinghao-20261124").label, /常聽 Podcast 重點筆記 yutinghao-20261124/);
  assert.equal(topicInfo("pn-Bad"), null);
  assert.notEqual(docIdOf("pn-zhaohua-20261124", "20261124"), docIdOf("pn-yutinghao-20261124", "20261124"));
});

test("Podcast 送審包：音檔列入引用檔、pc 家族子代碼、指標檔內容", async () => {
  const { AUDIO_NAME, driveStub } = await import("./drive-bridge-core.mjs");
  const m = { version: 1, topic: "pc-ep001", platforms: { podcast: { caption: "podcast.txt", audio: "episode.mp3" } } };
  assert.deepEqual(referencedFiles(m).files.sort(), ["episode.mp3", "podcast.txt"]);
  assert.equal(AUDIO_NAME.test("episode.mp3"), true);
  assert.equal(AUDIO_NAME.test("card.png"), false);
  assert.equal(familyTopic("pc", "daily-1124"), "pc-daily-1124");
  assert.equal(familyTopic("pc", "a"), null);
  assert.deepEqual(DRIVE_FAMILIES.pc.path, ["podcast", "episodes"]);
  assert.deepEqual(driveStub({ id: "x", name: "episode.mp3", size: "99", mimeType: "audio/mpeg", modifiedTime: "t", trashed: false }),
    { id: "x", name: "episode.mp3", size: 99, mimeType: "audio/mpeg", modifiedTime: "t" });
  assert.equal(topicInfo("pc-ep001").label, "Podcast 單集 ep001");
});

test("審核通知增量掃描：從上次掃描點往前 overlap 讀起、最多 48 小時；失敗不推進、30 分鐘才推進一次", () => {
  const now = Date.parse("2026-12-17T10:00:00Z");
  const iso = (t) => new Date(t).toISOString();
  assert.equal(scanSince(null, now), iso(now - NOTIFY_WINDOW_MS));                       // 帳本沒有 scanAt：48 小時
  assert.equal(scanSince({ scanAt: iso(now - 20 * 60000) }, now), iso(now - 20 * 60000 - NOTIFY_OVERLAP_MS));
  assert.equal(scanSince({ scanAt: iso(now - 72 * 3600000) }, now), iso(now - NOTIFY_WINDOW_MS)); // 太舊仍以 48 小時為下限
  assert.equal(scanSince({ scanAt: "壞掉" }, now), iso(now - NOTIFY_WINDOW_MS));
  assert.ok(NOTIFY_OVERLAP_MS > SETTLE_MS + 6 * 60000, "overlap 須涵蓋 SETTLE_MS＋一輪間隔，未滿 3 分鐘的貼文下一輪仍掃得到");
  assert.equal(shouldAdvanceScan(null, now), true);
  assert.equal(shouldAdvanceScan({ scanAt: iso(now - 10 * 60000) }, now), false);
  assert.equal(shouldAdvanceScan({ scanAt: iso(now - SCAN_ADVANCE_MS) }, now), true);
  assert.equal(shouldAdvanceScan({ scanAt: iso(now - SCAN_ADVANCE_MS) }, now, { failed: true }), false);
  // 最壞情況：推進間隔＋overlap 內的異動都在掃描範圍內
  const led = { scanAt: iso(now - SCAN_ADVANCE_MS + 60000) };
  assert.ok(Date.parse(scanSince(led, now)) <= now - SCAN_ADVANCE_MS);
});
