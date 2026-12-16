/* PilotOne 手動發布模式（admin/admin.jsx 的 soc-manual 區塊，純函式）。
   標記已手動發布＝該平台寫成 published（manual: true）；排程器看到 published 即不處理。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nextQueueState, planPost, CHANNELS, autoOffChannels, AUTO_CHANNELS } from "./core.mjs";

const src = readFileSync(new URL("../../admin/admin.jsx", import.meta.url), "utf8");
const body = src.split("/* soc-manual:start */")[1].split("/* soc-manual:end */")[0];
const M = new Function(body + "; return { SOC_MANUAL_CH, SOC_MANUAL_FROM, SOC_Q_CHANNELS, SOC_Q_ACTIVE, socQueueState, socManualText, socManualBlock, socManualUrl, socManualPatch, socManualUndoPatch, socManualFileName, SOC_AUTO_CH, socAutoOff, socAutoPayload };")();

const NOW = Date.parse("2026-12-05T15:00:00Z");
const post = (o = {}) => ({
  id: "cs_daily_20261205", title: "艾倫極光日報", queueState: "pending", scheduledAt: "2026-12-05T00:00:00Z", lock: { by: null, at: null },
  fb: { enabled: true, state: "approved", caption: "FB 文案", link: "https://example.com/a" },
  ig: { enabled: true, state: "approved", caption: "IG 文案" },
  th: { enabled: true, state: "approved", caption: "Threads 文案" },
  ...o,
});
/* 把 'fb.state' 這類欄位路徑套到物件上（模擬 Firestore update） */
const apply = (p, upd) => {
  const out = JSON.parse(JSON.stringify(p));
  for (const [k, v] of Object.entries(upd)) {
    const [a, b] = k.split(".");
    if (b) out[a] = { ...(out[a] || {}), [b]: v }; else out[a] = v;
  }
  return out;
};

test("queueState 規則與排程器 nextQueueState 一致（頻道清單與各種狀態組合）", () => {
  assert.deepEqual(M.SOC_Q_CHANNELS, CHANNELS);
  const states = ["draft", "approved", "processing", "publishing", "scheduled", "cancel_requested", "published", "failed", "skipped", undefined];
  for (const a of states) for (const b of states) for (const c of states) {
    const p = post({ fb: { enabled: true, state: a }, ig: { enabled: true, state: b }, th: { enabled: b !== "skipped", state: c }, pc: { enabled: a === "published", state: c } });
    assert.equal(M.socQueueState(p), nextQueueState(p), `${a}/${b}/${c}`);
  }
});

test("文案：FB 連結接在內文最後（同排程器照片貼文），IG／Threads 用各自文案", () => {
  assert.equal(M.socManualText(post(), "fb"), "FB 文案\n\nhttps://example.com/a");
  assert.equal(M.socManualText(post({ fb: { enabled: true, caption: "只有內文", link: "" } }), "fb"), "只有內文");
  assert.equal(M.socManualText(post(), "ig"), "IG 文案");
  assert.equal(M.socManualText(post(), "th"), "Threads 文案");
  assert.equal(M.socManualText({}, "ig"), "");
});

test("待審核、已核准、失敗可標記；送出中、已交 Meta 排程、取消中、已發布、未啟用、已退回、鎖定中不可", () => {
  for (const st of ["draft", "approved", "failed", undefined]) assert.equal(M.socManualBlock(post({ fb: { enabled: true, state: st } }), "fb", NOW), "", String(st));
  for (const st of ["publishing", "scheduled", "cancel_requested", "published"]) assert.ok(M.socManualBlock(post({ fb: { enabled: true, state: st } }), "fb", NOW), st);
  assert.ok(M.socManualBlock(post({ ig: { enabled: true, state: "processing" } }), "ig", NOW));
  assert.match(M.socManualBlock(post({ fb: { enabled: true, state: "scheduled" } }), "fb", NOW), /取消排程/);
  assert.ok(M.socManualBlock(post({ th: { enabled: false, state: "draft" } }), "th", NOW));
  assert.ok(M.socManualBlock(post({ th: null }), "th", NOW));
  assert.ok(M.socManualBlock(post({ queueState: "rejected" }), "fb", NOW));
  assert.ok(M.socManualBlock(post({ lock: { by: "run-1", at: new Date(NOW - 60000).toISOString() } }), "fb", NOW));
  assert.equal(M.socManualBlock(post({ lock: { by: "run-1", at: new Date(NOW - 16 * 60000).toISOString() } }), "fb", NOW), ""); // 鎖已過期
});

test("標記後該平台為 published（manual），排程器不再處理；其餘平台照舊", () => {
  const p0 = post();
  const p1 = apply(p0, M.socManualPatch(p0, "fb", { url: "https://www.facebook.com/p/1", by: "a@b.c", now: NOW }));
  assert.equal(p1.fb.state, "published");
  assert.equal(p1.fb.manual, true);
  assert.equal(p1.fb.permalink, "https://www.facebook.com/p/1");
  assert.equal(p1.fb.error, null);
  assert.equal(p1.fb.publishedAt, new Date(NOW).toISOString());
  assert.equal(p1.review.manualBy, "a@b.c");
  assert.equal(p1.queueState, "pending"); // IG／Threads 仍待排程器
  assert.equal(p1.queueState, nextQueueState(p1));
  const graphs = { fb: {}, ig: {}, th: {} };
  assert.equal(planPost(p1, NOW, { graphs }).fb, "noop");
  assert.notEqual(planPost(p1, NOW, { graphs }).ig, "noop");
});

test("三個平台都標記後整筆 done；Token 異常時卡在已核准或失敗的貼文因此結案", () => {
  let p = post({ fb: { enabled: true, state: "failed", error: "Error validating application." }, th: { enabled: true, state: "draft", caption: "t" } });
  for (const ch of M.SOC_MANUAL_CH) p = apply(p, M.socManualPatch(p, ch, { now: NOW }));
  assert.equal(p.queueState, "done");
  assert.equal(nextQueueState(p), "done");
  for (const ch of M.SOC_MANUAL_CH) assert.equal(planPost(p, NOW, { graphs: {}, paused: ["fb", "ig", "th"] })[ch], "noop");
  assert.equal(p.fb.error, null);
  assert.equal(p.fb.permalink, null); // 沒填連結
});

test("貼文連結只收 https", () => {
  assert.equal(M.socManualUrl(" https://www.threads.com/@a/post/x "), "https://www.threads.com/@a/post/x");
  for (const bad of ["", "http://a.b", "javascript:alert(1)", "https://a b", null]) assert.equal(M.socManualUrl(bad), "");
  const p = post();
  assert.equal(apply(p, M.socManualPatch(p, "ig", { url: "javascript:alert(1)", now: NOW })).ig.permalink, null);
});

test("取消手動標記：只對手動標記的平台有效，退回草稿並重算 queueState", () => {
  const p0 = post({ fb: { enabled: true, state: "draft" }, ig: { enabled: true, state: "draft" }, th: { enabled: true, state: "draft" }, queueState: "draft" });
  const p1 = apply(p0, M.socManualPatch(p0, "th", { now: NOW }));
  assert.equal(p1.queueState, "done");
  const p2 = apply(p1, M.socManualUndoPatch(p1, "th", NOW));
  assert.equal(p2.th.state, "draft");
  assert.equal(p2.th.manual, false);
  assert.equal(p2.queueState, "draft");
  assert.equal(M.socManualUndoPatch(post({ fb: { enabled: true, state: "published", postId: "1_2" } }), "fb", NOW), null); // API 發布的不能取消
  assert.equal(M.socManualUndoPatch(p0, "fb", NOW), null);
});

test("下載檔名：貼文代號＋平台＋序號，副檔名取自網址", () => {
  assert.equal(M.socManualFileName({ id: "cs_daily_20261205" }, "ig", 0, "https://raw.githubusercontent.com/o/r/sha/content/daily/20261205/_publish/IG_1.jpg"), "cs_daily_20261205_IG_01.jpg");
  assert.equal(M.socManualFileName({ id: "cs_x" }, "fb", 9, "https://a.b/c.PNG?x=1"), "cs_x_FB_10.png");
  assert.equal(M.socManualFileName({ title: "週報 第 2 期／AI" }, "th", 0, "https://a.b/c"), "週報_第_2_期_AI_TH_01.jpg");
  assert.equal(M.socManualFileName({}, "fb", 0, "https://a.b/c.jpeg"), "post_FB_01.jpg");
});

/* ---- 各平台自動發布開關（2026-12-16） ---- */
test("自動發布開關：後台 socAutoOff 與排程器 autoOffChannels 判讀一致（只有明確 false 才關閉）", () => {
  assert.deepEqual(M.SOC_AUTO_CH, AUTO_CHANNELS);
  const cases = [null, undefined, {}, { auto: null }, { auto: "x" }, { auto: {} }, { auto: { ig: false } },
    { auto: { fb: true, ig: false, th: true } }, { auto: { fb: false, ig: false, th: false } }, { auto: { ig: 0, th: "false" } }];
  for (const c of cases) assert.deepEqual(M.socAutoOff(c), autoOffChannels(c), JSON.stringify(c));
  assert.deepEqual(autoOffChannels({ auto: { ig: false } }), ["ig"]);
  assert.deepEqual(autoOffChannels(null), []);
});

test("自動發布開關：寫入 payload 三平台皆為布林值，只改指定平台", () => {
  const d = M.socAutoPayload({}, "ig", false, "a@b", "2026-12-16T03:00:00Z");
  assert.deepEqual(d, { auto: { fb: true, ig: false, th: true }, updatedAt: "2026-12-16T03:00:00Z", updatedBy: "a@b" });
  const d2 = M.socAutoPayload(d, "th", false, "", "t");
  assert.deepEqual(d2.auto, { fb: true, ig: false, th: false });
  assert.deepEqual(M.socAutoPayload(d2, "ig", true, null, "t").auto, { fb: true, ig: true, th: false });
});

test("自動發布關閉的平台：排程器當成暫停，已核准的貼文該平台等待、其他平台照常發", () => {
  const p = post();
  const plan = planPost(p, NOW, { graphs: { fb: {}, ig: {}, th: {} }, paused: autoOffChannels({ auto: { ig: false } }) });
  assert.equal(plan.ig, "wait");
  assert.equal(plan.fb, "publish_now");
  assert.notEqual(plan.th, "wait");
  // IG 手動標記後即結案
  const done = { ...p, fb: { ...p.fb, state: "published" }, th: { ...p.th, state: "published" }, ig: { ...p.ig, state: "published", manual: true } };
  assert.equal(nextQueueState(done), "done");
});

test("firestore.rules：publish_settings 允許管理者寫入，欄位與前端 payload 一致", () => {
  const rules = readFileSync(new URL("../../firebase/firestore.rules", import.meta.url), "utf8");
  const blk = rules.split("match /aurora_social_meta/publish_settings")[1].split("}")[0];
  assert.match(blk, /isOwner\(\)/);
  assert.match(blk, /hasOnly\(\['auto', 'updatedAt', 'updatedBy'\]\)/);
  assert.match(blk, /auto\.keys\(\)\.hasOnly\(\['fb', 'ig', 'th'\]\)/);
  assert.deepEqual(Object.keys(M.socAutoPayload({}, "fb", true, "x", "t")).sort(), ["auto", "updatedAt", "updatedBy"]);
  assert.ok(src.includes('const SOC_SETTINGS_DOC = "aurora_social_meta/publish_settings"'));
  const pub = readFileSync(new URL("./publish-social-posts.mjs", import.meta.url), "utf8");
  assert.ok(pub.includes('const SETTINGS_DOC = "aurora_social_meta/publish_settings"'));
});
