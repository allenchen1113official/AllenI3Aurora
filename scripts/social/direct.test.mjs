/* PilotOne 直接發布（免人工核准）：類別判斷、品質檢查、排程與通知。執行：node --test scripts/social/direct.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KNOWN_TOPICS, TOPIC_FAMILIES, topicInfo, buildPost, planIngest } from "./ingest-core.mjs";
import { DIRECT_DOC, DIRECT_BY, GRACE_CHOICES, directKeyOf, normalizeDirect, isDirect, directIssues, directScheduledAt, aiMarksIn, MAX_AGE_MS } from "./direct-core.mjs";
import { planPost } from "./core.mjs";
import { reviewItemOf, directResultOf, pendingNotices, markSent, buildReviewMessage, buildDirectMessage } from "./notify-core.mjs";
import { skipReason } from "./reels-core.mjs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const jsx = read("admin/direct-publish.jsx");
const U = new Function(jsx.split("/* direct-topics:start")[1].split("*/").slice(1).join("*/").split("/* direct-topics:end")[0]
  + "; return { DP_DOC, DP_TOPICS, DP_GRACE, dpKeyOf, dpNormalize, dpPayload, dpActive, dpChanges, dpStats };")();

const NOW = Date.parse("2026-12-31T12:00:00Z");
const iso = (d = 0) => new Date(NOW + d).toISOString();
const CAP = "台股熱力圖 2026/12/31 本內容僅供研究參考，非投資建議";
const M = (o = {}) => ({ version: 1, topic: "heatmap", date: "2026-12-31", title: "T", autoPublish: false, verified: true, producedAt: iso(-600000), ...o });
const CH = (o = {}) => ({ fb: { caption: CAP, images: ["a.png"] }, ig: { caption: CAP, images: ["b.png"] }, th: { caption: CAP, images: ["b.png"] }, ...o });
const IMG = { "a.png": { width: 1200, height: 630, marks: [] }, "b.png": { width: 1080, height: 1350, marks: [] } };
const issues = (o = {}) => directIssues({ m: M(), channels: CH(), images: IMG, now: NOW, ...o });
const ON = { enabled: true, direct: ["heatmap", "pn"], graceMinutes: 0, notify: true };
const GRAPHS = { graphs: { fb: {}, ig: {}, th: {} } };
const post = (o = {}) => ({ id: "cs_heatmap_20261231", ...buildPost(M(), { topic: "heatmap", ymd: "20261231" }, CH(), { urlOf: (f) => "https://x/" + f, auto: true, by: DIRECT_BY, notify: true, nowIso: iso(), scheduledAt: iso() }), ...o });

test("後台類別清單涵蓋全部排程主題與主題家族，名稱一致", () => {
  const known = U.DP_TOPICS.filter((t) => !t.family), fam = U.DP_TOPICS.filter((t) => t.family);
  assert.deepEqual(known.map((t) => t.key).sort(), Object.keys(KNOWN_TOPICS).sort());
  for (const t of known) assert.equal(t.label, KNOWN_TOPICS[t.key].label);
  const samples = ["stock-2330", "yt-abc12345678", "pc-ep01", "pn-gooaye-20261231", "fin-defensive", "book-atomic"];
  assert.equal(samples.length, TOPIC_FAMILIES.length, "新增主題家族時同步 admin/direct-publish.jsx 與這裡");
  assert.deepEqual(fam.map((t) => t.key).sort(), samples.map((s) => topicInfo(s).family).sort());
  for (const s of [...samples, ...Object.keys(KNOWN_TOPICS)]) assert.equal(U.dpKeyOf(s), directKeyOf(s), s);
  assert.equal(directKeyOf("unknown"), null);
  assert.equal(directKeyOf("constructor"), null);
});

test("安全預設：沒有設定、總開關關閉、類別不在清單、格式不對 → 一律人工核准", () => {
  for (const s of [null, undefined, {}, { direct: ["heatmap"] }, { enabled: "true", direct: ["heatmap"] }, { enabled: false, direct: ["heatmap"] }, { enabled: true }, { enabled: true, direct: "heatmap" }, { enabled: true, direct: ["daily"] }])
    assert.equal(isDirect(s, "heatmap"), false, JSON.stringify(s));
  assert.equal(isDirect(ON, "heatmap"), true);
  assert.equal(isDirect(ON, "pn-gooaye-20261231"), true, "家族共用一個開關");
  assert.equal(isDirect(ON, "yt-abc12345678"), false);
});

test("後台與排程器對設定的解讀一致；payload 欄位符合 firestore.rules", () => {
  assert.equal(U.DP_DOC, DIRECT_DOC);
  assert.deepEqual(U.DP_GRACE, GRACE_CHOICES);
  for (const s of [null, {}, ON, { ...ON, graceMinutes: 7, notify: false }, { enabled: true, direct: ["daily"], graceMinutes: 30 }]) {
    const { direct, ...a } = U.dpNormalize(s), { direct: d2, ...b } = normalizeDirect(s);
    assert.deepEqual(a, b); assert.deepEqual([...direct].sort(), [...d2].sort());
  }
  const p = U.dpPayload(ON, "a@b", "t");
  const blk = read("firebase/firestore.rules").split("match /aurora_social_meta/direct_publish")[1].split("\n    }")[0];
  assert.match(blk, /isOwner\(\)/);
  assert.deepEqual(blk.match(/hasOnly\(\[([^\]]+)\]/)[1].replace(/['\s]/g, "").split(",").sort(), Object.keys(p).sort());
  assert.ok(blk.includes(`graceMinutes in [${GRACE_CHOICES.join(", ")}]`));
  for (const f of ["admin/index.html", "admin/pilotone/index.html"]) assert.match(read(f), /admin\.jsx \S*direct-publish\.jsx \S*content-hub\.jsx/);
});

test("品質檢查：正常素材通過；manifest 的 autoPublish:false 不影響管理者的選擇", () => {
  assert.deepEqual(issues(), []);
});
test("品質檢查：未驗證、過時、缺時間、曾退回或封存 → 改人工", () => {
  assert.match(issues({ m: M({ verified: false }) }).join(), /verified/);
  assert.match(issues({ m: M({ verified: "true" }) }).join(), /verified/);
  assert.match(issues({ m: M({ producedAt: iso(-MAX_AGE_MS - 1000) }) }).join(), /超過 6 小時/);
  assert.match(issues({ m: M({ producedAt: "" }) }).join(), /產出時間/);
  assert.match(issues({ m: M({ producedAt: iso(7200000) }) }).join(), /未來/);
  assert.match(issues({ existing: { queueState: "rejected" } }).join(), /退回/);
  assert.match(issues({ existing: { queueState: "draft", hub: { archived: true } } }).join(), /封存/);
  assert.deepEqual(issues({ existing: { queueState: "draft" } }), []);
});
test("品質檢查：文案殘缺、隱形字元、缺免責", () => {
  for (const x of ["漲跌 NaN", "收盤 undefined", "{{title}}", "${n}", "[object Object]", "壞字\uFFFD", "TODO"]) assert.match(issues({ channels: CH({ fb: { caption: CAP + " " + x, images: ["a.png"] } }) }).join(), /FB 文案含未完成/, x);
  assert.match(issues({ channels: CH({ th: { caption: CAP + "\u200B", images: ["b.png"] } }) }).join(), /Threads 文案含隱形字元/);
  const plain = { fb: { caption: "2026/12/31 日報", images: ["a.png"] } };
  assert.match(issues({ channels: plain }).join(), /免責聲明/);
  assert.deepEqual(issues({ m: M({ topic: "daily" }), channels: plain }), [], "非股市類不要求");
});
test("品質檢查：圖卡讀不到、過小、IG 比例、AI 標記", () => {
  assert.match(issues({ images: { "a.png": IMG["a.png"], "b.png": null } }).join(), /無法讀取：b\.png/);
  assert.match(issues({ images: { ...IMG, "a.png": { width: 100, height: 100 } } }).join(), /過小/);
  assert.match(issues({ images: { ...IMG, "b.png": { width: 1080, height: 1920, marks: [] } } }).join(), /IG 圖卡比例/);
  assert.match(issues({ images: { ...IMG, "b.png": { ...IMG["b.png"], marks: ["C2PA"] } } }).join(), /AI 標記（C2PA）/);
  assert.match(issues({ channels: CH({ fb: { caption: CAP, images: [] } }) }).join(), /FB 沒有圖卡/);
  assert.deepEqual(aiMarksIn(Buffer.from("xxjumbc2paxx")), ["C2PA"]);
  assert.deepEqual(aiMarksIn(Buffer.from("plain")), []);
});

test("直接發布：立即 → 本輪就送；緩衝期內三平台都不動、可撤回；到期才送；逾 6 小時不再自動發", () => {
  assert.equal(directScheduledAt(ON, NOW), iso());
  const plan = (p, t) => { const x = planPost(p, t, GRAPHS); return [x.fb, x.ig, x.th]; };
  assert.deepEqual(plan(post(), NOW), ["publish_now", "create", "create"]);
  for (const g of [10, 30]) {
    const p = post({ scheduledAt: directScheduledAt({ ...ON, graceMinutes: g }, NOW) });
    assert.deepEqual(plan(p, NOW), ["wait", "wait", "wait"]);
    assert.deepEqual(plan(p, NOW + g * 60000 - 1000), ["wait", "wait", "wait"]);
    assert.deepEqual(plan(p, NOW + g * 60000), ["publish_now", "create", "create"]);
  }
  assert.deepEqual(plan(post(), NOW + 7 * 3600000), ["overdue", "overdue", "overdue"]);
  // 人工核准的貼文行為不變
  const human = post({ review: { by: "a@b" } });
  assert.deepEqual(plan(human, NOW + 7 * 3600000), ["publish_now", "create", "create"]);
  assert.equal(planPost({ ...human, scheduledAt: iso(10 * 60000) }, NOW, GRAPHS).fb, "publish_now");
  // 關閉自動發布的平台照樣不送
  assert.equal(planPost(post(), NOW, { ...GRAPHS, paused: ["ig"] }).ig, "wait");
});

test("匯入：直發貼文標記來源；檢查未過成為草稿並留原因；重產通過後清掉", () => {
  const p = post();
  assert.equal(p.queueState, "pending"); assert.equal(p.review.by, DIRECT_BY); assert.deepEqual(p.autoHold, []);
  const held = buildPost(M(), { topic: "heatmap", ymd: "20261231" }, CH(), { urlOf: (f) => f, auto: false, nowIso: iso(), hold: ["原因"] });
  assert.equal(held.queueState, "draft"); assert.equal(held.fb.state, "draft"); assert.deepEqual(held.autoHold, ["原因"]);
  assert.equal(planIngest(p, M({ producedAt: iso() })).action, "skip", "已核准的不會被重產素材覆蓋、也不重發");
});

test("Reels：直發貼文等 FB 真的發出才產片", () => {
  assert.match(skipReason("x", post(), NOW), /尚未發布/);
  const p = post({ queueState: "done" }); p.fb = { ...p.fb, state: "published", publishedAt: iso() };
  assert.equal(skipReason("x", p, NOW), null);
});

test("通知：檢查未過的審核信寫明原因；發布結果只在全部平台有結果後寄一次", () => {
  const held = buildPost(M(), { topic: "heatmap", ymd: "20261231" }, CH(), { urlOf: (f) => f, auto: false, nowIso: iso(), hold: ["FB 文案含 <b>"] });
  const msg = buildReviewMessage([reviewItemOf("cs_a", held, NOW)]);
  assert.match(msg.text, /品質檢查未過，改送審核：FB 文案含/); assert.match(msg.html, /&lt;b&gt;/);
  const p = post();
  assert.equal(reviewItemOf("x", p, NOW), null, "直發的不寄待審核信");
  assert.equal(directResultOf("x", p), null, "還在送");
  const done = { ...p, queueState: "done", fb: { ...p.fb, state: "published", postId: "1_2" }, ig: { ...p.ig, state: "published", permalink: "https://ig/p" }, th: { ...p.th, state: "failed", error: "壞了" } };
  assert.equal(directResultOf("x", { ...done, th: { ...p.th, state: "processing" } }), null);
  assert.ok(directResultOf("x", { ...done, queueState: "pending", th: { ...p.th, state: "approved" } }, ["th"]), "關閉自動發布的平台不必等");
  assert.equal(directResultOf("x", { ...done, source: { ...done.source, notify: false } }), null, "可關閉通知");
  assert.equal(directResultOf("x", { ...done, review: { by: "a@b" } }), null, "人工核准的不寄");
  assert.equal(directResultOf("x", { ...p, queueState: "draft", fb: { ...p.fb, state: "draft" } }), null, "緩衝期撤回的不寄");
  const opt = { channels: ["email"], now: NOW, pick: (id, d) => directResultOf(id, d) };
  const items = pendingNotices([{ id: "x", data: done }], {}, opt).email;
  const m2 = buildDirectMessage(items);
  assert.match(m2.subject, /需處理/); assert.match(m2.text, /facebook\.com\/1_2/); assert.match(m2.text, /✕ Threads：發布失敗：壞了/); assert.match(m2.text, /#publish/);
  assert.equal(pendingNotices([{ id: "x", data: done }], markSent({}, items, "email", NOW), opt).email.length, 0, "不重寄");
});

test("後台：變更摘要與近期統計", () => {
  assert.deepEqual(U.dpChanges({}, { enabled: true, direct: ["heatmap"], graceMinutes: 0, notify: true }), { on: [KNOWN_TOPICS.heatmap.label], off: [], other: ["開啟總開關"] });
  assert.deepEqual(U.dpChanges(ON, { ...ON, enabled: false }).off.length, 2, "關總開關＝全部改回人工");
  assert.deepEqual(U.dpChanges(ON, ON), { on: [], off: [], other: [] });
  const row = (topic, o) => ({ source: { type: "claude-schedule", topic }, createdAt: iso(), ...o });
  const st = U.dpStats([row("pn-a-20261231", { queueState: "draft", autoHold: ["x"] }), row("pn-b-20261230", { queueState: "rejected" }), { source: { type: "hub" } }]);
  assert.deepEqual([st.pn.total, st.pn.rejected, st.pn.held, st.pn.waiting], [2, 1, 1, 1]);
});
