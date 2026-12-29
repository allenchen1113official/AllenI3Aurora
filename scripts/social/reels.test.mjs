/* PilotOne Reels 純邏輯測試：node --test scripts/social/reels.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { skipReason, reelText, reelCaption, buildReelPost, reelIdOf, scanSince, reelsEnabled, reelPaths, isReelPost, fbImages, reelSlot, REEL_DAILY_MAX, REEL_AUTO_BY } from "./reels-core.mjs";
import { planPost, createFbGraph } from "./core.mjs";
import { reviewItemOf } from "./notify-core.mjs";

const NOW = Date.parse("2026-12-20T09:00:00Z");
const iso = (dt) => new Date(NOW + dt).toISOString();
const base = (o = {}) => ({
  title: "加權大漲 1,400.71 點：給期貨交易人的 3 個籌碼訊號", queueState: "pending", createdAt: iso(-3600e3), updatedAt: iso(-3600e3),
  source: { type: "claude-schedule", topic: "txf-flash", date: "2026-12-17" },
  fb: { enabled: true, state: "approved", caption: "加權大漲…\n\n本內容非投資建議", imageUrls: ["https://raw.githubusercontent.com/a/b/c/1.jpg"] }, ...o,
});

test("候選：已核准的 FB 貼文要產；Reels 本身、已產生、未發 FB、草稿未送審、超過 72 小時、佔位未託管都略過", () => {
  assert.equal(skipReason("cs_txf_1", base(), NOW), null);
  assert.equal(skipReason("reel_cs_txf_1", base(), NOW), "本身是 Reels");
  assert.equal(skipReason("x", base({ reel: { id: "reel_x" } }), NOW), "已產生");
  assert.equal(skipReason("x", base({ fb: { enabled: false } }), NOW), "未發 FB");
  assert.equal(skipReason("x", base({ source: { type: "hub" }, hub: { stage: "draft" } }), NOW), "中控台草稿未送審");
  assert.equal(skipReason("x", base({ createdAt: iso(-80 * 3600e3) }), NOW), "超過 72 小時");
  assert.equal(skipReason("x", base({ fb: { enabled: true, state: "approved", imageUrls: ["p1up:abc"] } }), NOW), "上傳圖尚未託管");
  assert.equal(skipReason("x", base({ queueState: "pending", fb: { enabled: true, state: "approved", imageUrls: [] } }), NOW), null);
});

test("候選：來源沒核准、退回、取消、失敗都不產；剛發布的要產、發布超過 24 小時不補", () => {
  const fb = (o) => ({ ...base().fb, ...o });
  assert.equal(skipReason("x", base({ queueState: "draft", fb: fb({ state: "draft" }) }), NOW), "來源貼文尚未核准");
  assert.equal(skipReason("x", base({ queueState: undefined }), NOW), "來源貼文尚未核准");
  assert.equal(skipReason("x", base({ queueState: "rejected", fb: fb({ state: "draft" }) }), NOW), "非排程中／已發布");
  assert.equal(skipReason("x", base({ fb: fb({ state: "draft" }) }), NOW), "FB 未核准或已結案");
  assert.equal(skipReason("x", base({ fb: fb({ state: "cancel_requested" }) }), NOW), "FB 未核准或已結案");
  assert.equal(skipReason("x", base({ queueState: "done", fb: fb({ state: "failed" }) }), NOW), "FB 未核准或已結案");
  assert.equal(skipReason("x", base({ fb: fb({ state: "scheduled" }) }), NOW), null);
  assert.equal(skipReason("x", base({ queueState: "done", fb: fb({ state: "published", publishedAt: iso(-10 * 60e3) }) }), NOW), null);
  assert.equal(skipReason("x", base({ queueState: "done", fb: fb({ state: "published", publishedAt: iso(-25 * 3600e3) }) }), NOW), "發布超過 24 小時");
  assert.equal(skipReason("x", base({ queueState: "done", fb: fb({ state: "published" }) }), NOW), "發布超過 24 小時");
  // 草稿放了 4 天才核准：以核准時間起算
  assert.equal(skipReason("x", base({ createdAt: iso(-96 * 3600e3), review: { approvedAt: iso(-60e3) } }), NOW), null);
});

test("直接發布：建好即已核准，不進待審、不寄審核通知，排程器立刻發", () => {
  const p = buildReelPost("cs_1", base(), { videoUrl: "https://x/v.mp4", coverUrl: "", track: null, nowIso: iso(0) });
  assert.deepEqual(p.review, { approvedAt: iso(0), by: REEL_AUTO_BY });
  assert.equal(planPost(p, NOW, { graphs: { fb: {} } }).fb, "publish_now");
  assert.equal(reviewItemOf("reel_cs_1", p, NOW + 3600e3), null);
});

test("發布時間：跟來源同時或立即；24 小時內滿額就順延到有空位", () => {
  assert.equal(reelSlot("", [], NOW), "");
  assert.equal(reelSlot(iso(-3600e3), [], NOW), "");
  assert.equal(reelSlot(iso(3 * 3600e3), [], NOW), iso(3 * 3600e3));
  const full = Array.from({ length: REEL_DAILY_MAX }, (_, i) => iso(-20 * 3600e3 + i * 60e3));
  assert.equal(reelSlot("", full.slice(1), NOW), "");
  assert.equal(reelSlot("", full, NOW), iso(4 * 3600e3 + 5 * 60e3));
  // 已有一支順延過去 → 再下一支要等下一個空位，不會擠在同一格
  const next = reelSlot("", [...full, reelSlot("", full, NOW)], NOW);
  const at = Date.parse(next);
  assert.ok([...full, iso(4 * 3600e3 + 5 * 60e3)].filter((t) => Date.parse(t) > at - 24 * 3600e3 && Date.parse(t) <= at).length < REEL_DAILY_MAX);
});

test("鉤子：以「：」切大字與副標，副標附來源日期", () => {
  const t = reelText(base());
  assert.equal(t.hook, "加權大漲 1,400.71 點");
  assert.equal(t.sub, "給期貨交易人的 3 個籌碼訊號｜2026/12/17");
  assert.ok(t.kicker && t.kicker.length > 0);
  assert.deepEqual(reelText({ title: "", fb: { caption: "#tag\n今天台股熱力圖 #台股" } }), { hook: "今天台股熱力圖", sub: "", kicker: "艾倫報報精選" });
});

test("說明文字：沿用 FB 文案並補追蹤呼籲；不重複補", () => {
  assert.match(reelCaption(base()), /本內容非投資建議\n\n🎬 追蹤「艾倫報報」/);
  const c = reelCaption({ fb: { caption: "請追蹤「艾倫報報」" } });
  assert.equal(c, "請追蹤「艾倫報報」");
});

test("Reels 貼文：只開 FB、kind＝reel、帶影片與配樂授權、排程與來源同步", () => {
  const p = buildReelPost("cs_1", base({ scheduledAt: iso(3600e3) }), { videoUrl: "https://x/v.mp4", coverUrl: "https://x/c.jpg", track: { id: "aurora-dawn", title: "極光晨曦", license: "original", credit: "原創" }, nowIso: iso(0), scheduledAt: iso(3600e3) });
  assert.equal(p.fb.kind, "reel");
  assert.equal(p.fb.videoUrl, "https://x/v.mp4");
  assert.equal(p.ig.enabled, false);
  assert.equal(p.th.enabled, false);
  assert.equal(p.queueState, "pending");
  assert.equal(p.fb.state, "approved");
  assert.equal(p.source.type, "reel");
  assert.equal(p.music.license, "original");
  assert.equal(p.scheduledAt, iso(3600e3));
  assert.ok(p.title.startsWith("［Reels］"));
  assert.ok(isReelPost("x", p));
});

test("輔助：id、掃描起點、開關、路徑、取圖", () => {
  assert.equal(reelIdOf("cs_txf-flash_20261217"), "reel_cs_txf-flash_20261217");
  assert.equal(scanSince(null, NOW), iso(-72 * 3600e3));
  assert.equal(scanSince({ scanAt: iso(-3600e3) }, NOW), iso(-75 * 60e3));
  assert.equal(reelsEnabled(null), true);
  assert.equal(reelsEnabled({ enabled: false }), false);
  assert.deepEqual(reelPaths("reel_x", NOW), { video: "content/_reels/20261220/reel_x.mp4", cover: "content/_reels/20261220/reel_x.jpg" });
  assert.deepEqual(fbImages({ imageUrl: "https://a" }), ["https://a"]);
});

test("排程器：Reels 不交 Meta 原生排程，到期前 5 分鐘內才發布", () => {
  const reel = (dt) => ({ scheduledAt: iso(dt), fb: { enabled: true, kind: "reel", state: "approved", videoUrl: "https://x/v.mp4" } });
  const g = { graphs: { fb: {} } };
  assert.equal(planPost(reel(3 * 3600e3), NOW, g).fb, "wait");
  assert.equal(planPost(reel(2 * 60e3), NOW, g).fb, "publish_now");
  // 一般 FB 貼文同樣 3 小時後仍交原生排程
  assert.equal(planPost({ scheduledAt: iso(3 * 3600e3), fb: { enabled: true, state: "approved" } }, NOW, g).fb, "schedule_native");
});

test("FB Reels API：start → rupload（file_url）→ finish，回傳影片 id", async () => {
  const calls = [];
  const fetchImpl = async (url, opt = {}) => {
    calls.push({ url, opt });
    if (url.includes("rupload.facebook.com")) return { ok: true, status: 200, json: async () => ({ success: true }) };
    const body = String(opt.body || url);
    if (body.includes("upload_phase=start")) return { ok: true, status: 200, json: async () => ({ video_id: "V1", upload_url: "https://rupload.facebook.com/video-upload/v25.0/V1" }) };
    if (body.includes("upload_phase=finish")) return { ok: true, status: 200, json: async () => ({ success: true }) };
    return { ok: false, status: 400, json: async () => ({ error: { message: "unexpected" } }) };
  };
  const g = createFbGraph({ token: "TK", pageId: "P1", fetchImpl });
  const r = await g.publish({ message: "說明", videoUrl: "https://x/v.mp4" });
  assert.equal(r.postId, "V1");
  assert.equal(calls.length, 3);
  assert.equal(calls[1].opt.headers.file_url, "https://x/v.mp4");
  assert.equal(calls[1].opt.headers.Authorization, "OAuth TK");
  assert.match(String(calls[2].opt.body), /video_state=PUBLISHED/);
  assert.match(String(calls[2].opt.body), /description=/);
});

test("FB Reels API：rupload 失敗丟錯，不送 finish", async () => {
  let n = 0;
  const fetchImpl = async (url) => {
    n++;
    if (url.includes("rupload")) return { ok: false, status: 400, json: async () => ({ debug_info: { message: "file_url 無法下載" } }) };
    return { ok: true, status: 200, json: async () => ({ video_id: "V2" }) };
  };
  const g = createFbGraph({ token: "TK", pageId: "P1", fetchImpl });
  await assert.rejects(g.publish({ message: "x", videoUrl: "https://x/v.mp4" }), /Reels 影片上傳失敗/);
  assert.equal(n, 2);
});

test("手動 Reels 送審包：檢查欄位、建出只發 FB 的 Reels 草稿", async () => {
  const { manualReelError, buildManualReelPost, manualReelIdOf } = await import("./reels-core.mjs");
  const m = { id: "intro-ai3a", title: "品牌介紹", caption: "上班族沒空盯盤？", videoUrl: "https://raw.githubusercontent.com/a/b/main/assets/reels/manual/x.mp4", coverUrl: "https://raw.githubusercontent.com/a/b/main/x.jpg" };
  assert.equal(manualReelError(m), null);
  assert.equal(manualReelError({ ...m, id: "a b" }), "id 需為 2～60 個英數、底線或連字號");
  assert.equal(manualReelError({ ...m, videoUrl: "http://x/y.mp4" }), "videoUrl 需為 https 開頭的 .mp4");
  assert.equal(manualReelError({ ...m, caption: " " }), "缺少 caption");
  assert.equal(manualReelError({ ...m, scheduledAt: "nope" }), "scheduledAt 不是有效時間");
  assert.equal(manualReelIdOf("intro-ai3a"), "reel_manual_intro-ai3a");
  const p = buildManualReelPost(m, "2026-12-23T14:00:00.000Z");
  assert.equal(p.title, "［Reels］品牌介紹");
  assert.equal(p.queueState, "draft");
  assert.equal(p.scheduledAt, "");
  assert.deepEqual([p.fb.enabled, p.fb.kind, p.fb.videoUrl, p.fb.state], [true, "reel", m.videoUrl, "draft"]);
  assert.deepEqual([p.ig.enabled, p.th.enabled, p.yt.enabled], [false, false, false]);
  assert.equal(p.source.type, "reel");
  assert.ok(isReelPost(manualReelIdOf(m.id), p));
  assert.equal(skipReason(manualReelIdOf(m.id), p, NOW), "本身是 Reels");
});
