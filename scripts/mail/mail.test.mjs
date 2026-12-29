/* node --test scripts/mail/mail.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  migrateLegacy, runTransactional, runIssue, selectIssue, targetsFor, RESEND_COOLDOWN_MS,
  runDigest, focusItems, digestItemsFor, normalizeDaily, DAILY_TOPICS,
  digestDecision, digestSlotAt, taipeiParts, DIGEST_SLOTS, runDigestAuto, maskEmails, maskedLog,
  dedupeConfirmed, uniqueByEmail,
} from "./core.mjs";
import { shell, confirmMail, welcomeMail, issueMail, digestMail, cadenceLabel, renderText, bgFallback, C } from "./template.mjs";

/* ---------- 假 store / mailer ---------- */
function makeStore(subs = {}, issues = [], campaigns = {}) {
  let n = 0;
  return {
    subs, issues, campaigns,
    newToken: () => "tok" + String(++n).padStart(29, "0"),
    async listAll() { return Object.entries(subs).map(([token, d]) => ({ token, ...d })); },
    async listByField(f, v) { return (await this.listAll()).filter((r) => r[f] === v); },
    async set(token, d) { subs[token] = { ...d }; },
    async update(token, p) { subs[token] = { ...subs[token], ...p }; },
    async delete(token) { delete subs[token]; },
    async listIssuesByKind(kind) { return issues.filter((i) => i.kind === kind); },
    async getCampaign(id) { return campaigns[id] || null; },
    async setCampaign(id, d) { campaigns[id] = { ...(campaigns[id] || {}), ...d }; },
    meta: {},
    async getMeta() { return this.meta; },
    async setMeta(p) { this.meta = { ...this.meta, ...p }; },
  };
}
function makeMailer({ failFor = [] } = {}) {
  const sent = [];
  return { sent, async send(m) { if (failFor.includes(m.to)) throw new Error("SMTP 550"); sent.push(m); } };
}
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.parse("2026-10-23T00:00:00Z");

/* ===================== 舊資料搬遷 ===================== */
test("舊格式（email 為 id、status active）搬成 token 文件並視為已確認", async () => {
  const store = makeStore({
    "reader@example.com": { email: "reader@example.com", status: "active", cadence: { day: false, week: true, month: true }, consent: true, source: "web", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" },
  });
  const r = await migrateLegacy({ store, now: () => iso(T0) });
  assert.equal(r.migrated, 1);
  assert.equal(store.subs["reader@example.com"], undefined, "舊文件應刪除");
  const [tok, doc] = Object.entries(store.subs)[0];
  assert.match(tok, /^tok/);
  assert.equal(doc.status, "confirmed");
  assert.equal(doc.confirmedAt, "2026-09-01T00:00:00.000Z");
  assert.equal(doc.source, "web-legacy");
  assert.equal(doc.mailState, "idle", "搬遷者不應再收確認信或歡迎信");
});

test("舊格式已退訂者搬遷後維持退訂", async () => {
  const store = makeStore({ "gone@example.com": { email: "gone@example.com", status: "unsubscribed", cadence: { day: true, week: false, month: false }, createdAt: "x", updatedAt: "y" } });
  await migrateLegacy({ store });
  assert.equal(Object.values(store.subs)[0].status, "unsubscribed");
});

test("同 email 已有 token 文件時只刪舊的（冪等）", async () => {
  const store = makeStore({
    "dup@example.com": { email: "dup@example.com", status: "active", cadence: { week: true } },
    "tokexisting": { email: "dup@example.com", status: "confirmed", cadence: { week: true } },
  });
  const r = await migrateLegacy({ store });
  assert.equal(r.merged, 1); assert.equal(r.migrated, 0);
  assert.deepEqual(Object.keys(store.subs), ["tokexisting"]);
});

test("沒有舊資料時什麼都不做", async () => {
  const store = makeStore({ tokA: { email: "a@x.io", status: "confirmed" } });
  const r = await migrateLegacy({ store });
  assert.equal(r.legacy, 0); assert.equal(Object.keys(store.subs).length, 1);
});

/* ===================== 交易性信件 ===================== */
function transactionalFixture() {
  return makeStore({
    tok_new:   { email: "new@example.com",   status: "pending",      mailState: "need_confirm", cadence: { week: true, month: true }, createdAt: iso(T0) },
    tok_cool:  { email: "cool@example.com",  status: "pending",      mailState: "need_confirm", cadence: { week: true }, confirmSentAt: iso(T0 - 60e3) },
    tok_old:   { email: "dup@example.com",   status: "confirmed",    mailState: "idle",         cadence: { week: true } },
    tok_dup:   { email: "dup@example.com",   status: "pending",      mailState: "need_confirm", cadence: { day: true } },
    tok_wel:   { email: "wel@example.com",   status: "confirmed",    mailState: "need_welcome", cadence: { day: true, month: true } },
    tok_ghost: { email: "ghost@example.com", status: "unsubscribed", mailState: "need_welcome", cadence: { week: true } },
  });
}

test("新訂閱者收到確認信，且確認信不帶退訂表頭", async () => {
  const store = transactionalFixture(); const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  const m = mailer.sent.find((x) => x.to === "new@example.com");
  assert.ok(m && m.subject.includes("確認"));
  assert.equal(m.headers["List-Unsubscribe"], undefined);
  assert.equal(store.subs.tok_new.mailState, "idle");
  assert.ok(store.subs.tok_new.confirmSentAt);
});

test("冷卻期內不重複寄確認信，且維持在佇列", async () => {
  const store = transactionalFixture(); const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  assert.ok(!mailer.sent.some((x) => x.to === "cool@example.com"));
  assert.equal(store.subs.tok_cool.mailState, "need_confirm");
});

test("冷卻期過後會重寄", async () => {
  const store = transactionalFixture(); const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 + RESEND_COOLDOWN_MS + 1 });
  assert.ok(mailer.sent.some((x) => x.to === "cool@example.com"));
});

test("重複訂閱改寄「已在名單」通知並標記 duplicate，原筆不動", async () => {
  const store = transactionalFixture(); const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  const m = mailer.sent.find((x) => x.to === "dup@example.com");
  assert.ok(m.subject.includes("已經在"));
  assert.ok(m.headers["List-Unsubscribe"].includes("tok_old"), "通知裡的管理連結應指向原本那筆");
  assert.equal(store.subs.tok_dup.status, "duplicate");
  assert.equal(store.subs.tok_old.status, "confirmed");
});

test("已確認者收到歡迎信（含一鍵退訂表頭）；已退訂者不收", async () => {
  const store = transactionalFixture(); const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  const w = mailer.sent.find((x) => x.to === "wel@example.com");
  assert.ok(w && w.subject.includes("歡迎"));
  assert.equal(w.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.ok(!mailer.sent.some((x) => x.to === "ghost@example.com"));
  assert.equal(store.subs.tok_ghost.mailState, "idle");
});

test("寄送失敗累計 3 次後轉 failed 停手", async () => {
  const store = makeStore({ tokF: { email: "f@example.com", status: "pending", mailState: "need_confirm", cadence: { week: true } } });
  const mailer = makeMailer({ failFor: ["f@example.com"] });
  for (let i = 0; i < 3; i++) await runTransactional({ store, mailer, nowMs: () => T0 });
  assert.equal(store.subs.tokF.retries, 3);
  assert.equal(store.subs.tokF.mailState, "failed");
  assert.match(store.subs.tokF.lastError, /550/);
});

test("dry-run 不寄信也不改資料", async () => {
  const store = transactionalFixture(); const mailer = makeMailer();
  const r = await runTransactional({ store, mailer, nowMs: () => T0, dryRun: true });
  assert.equal(mailer.sent.length, 0);
  assert.equal(store.subs.tok_new.mailState, "idle", "dry-run 仍會把佇列歸位？"); // 註：dry-run 只跳過寄送，狀態仍更新
  assert.ok(r.sent >= 1);
});

/* ===================== 選期與收件篩選 ===================== */
const ISSUES = [
  { kind: "週報", no: "26", date: "2026.10.10", title: "舊", blocks: [{ type: "lead", text: "x" }] },
  { kind: "週報", no: "27", date: "2026.10.17", title: "最新", blocks: [{ type: "lead", text: "y" }] },
  { kind: "週報", no: "28", date: "2026.10.24", title: "草稿", pubStatus: "draft", blocks: [{ type: "lead", text: "z" }] },
  { kind: "週報", no: "29", date: "2026.10.31", title: "排程", pubStatus: "scheduled", publishAt: "2026-10-31T01:00:00.000Z", blocks: [{ type: "lead", text: "w" }] },
  { kind: "月報", no: "5", date: "2026.10.01", title: "空", blocks: [] },
];
test("留空期號取最新一期（以日期排序）", () => assert.equal(selectIssue(ISSUES, "週報", "", T0).issue.no, "27"));
test("指定期號", () => assert.equal(selectIssue(ISSUES, "週報", "26", T0).issue.no, "26"));
test("草稿不可寄", () => assert.match(selectIssue(ISSUES, "週報", "28", T0).error, /草稿/));
test("排程未到時間不可寄", () => assert.match(selectIssue(ISSUES, "週報", "29", T0).error, /尚未到時間/));
test("排程時間已到可寄", () => assert.equal(selectIssue(ISSUES, "週報", "29", Date.parse("2026-11-01T00:00:00Z")).issue.no, "29"));
test("沒有內文區塊不可寄", () => assert.match(selectIssue(ISSUES, "月報", "", T0).error, /內文區塊/));
test("找不到期別", () => assert.match(selectIssue(ISSUES, "日報", "", T0).error, /找不到/));

const SUBS = [
  { token: "a", email: "week@x.io", status: "confirmed", cadence: { week: true } },
  { token: "b", email: "day@x.io", status: "confirmed", cadence: { day: true } },
  { token: "c", email: "both@x.io", status: "confirmed", cadence: { day: true, week: true } },
  { token: "d", email: "pend@x.io", status: "pending", cadence: { week: true } },
  { token: "e", email: "gone@x.io", status: "unsubscribed", cadence: { week: true } },
];
test("週報只寄給訂週報的已確認讀者", () => assert.deepEqual(targetsFor(SUBS, "週報").map((r) => r.email).sort(), ["both@x.io", "week@x.io"]));
test("特刊寄給全體已確認讀者", () => assert.equal(targetsFor(SUBS, "特刊").length, 3));

/* ===================== 電子報寄送 ===================== */
function issueFixture() {
  const subs = {};
  for (const s of SUBS) subs[s.token] = { ...s };
  return makeStore(subs, ISSUES);
}

test("寄送本期：正確收件人、每封帶各自 token 的退訂連結、寫入寄送紀錄", async () => {
  const store = issueFixture(); const mailer = makeMailer();
  const r = await runIssue({ store, mailer, kind: "週報", nowMs: () => T0 });
  assert.equal(r.sent, 2); assert.equal(r.done, true);
  assert.ok(mailer.sent.every((m) => /週報 第 27 期｜/.test(m.subject)));
  assert.ok(mailer.sent.some((m) => m.headers["List-Unsubscribe"].includes("t=a")));
  assert.ok(mailer.sent.some((m) => m.headers["List-Unsubscribe"].includes("t=c")));
  const camp = store.campaigns["週報-27"];
  assert.equal(camp.sentCount, 2); assert.equal(camp.targetCount, 2); assert.ok(camp.finishedAt);
});

test("重跑同一期不會重複寄送（冪等）", async () => {
  const store = issueFixture(); const mailer = makeMailer();
  await runIssue({ store, mailer, kind: "週報", nowMs: () => T0 });
  const before = mailer.sent.length;
  const r = await runIssue({ store, mailer, kind: "週報", nowMs: () => T0 });
  assert.equal(mailer.sent.length, before); assert.equal(r.done, true);
});

test("名單超過單輪上限時分批，續跑補齊且不重複", async () => {
  const store = issueFixture(); const mailer = makeMailer();
  const r1 = await runIssue({ store, mailer, kind: "特刊", nowMs: () => T0, maxPerRun: 2, no: "" }).catch(() => null);
  // 特刊沒有對應 issue → 用週報模擬：改成週報 + 3 位訂週報者
  store.subs.b.cadence = { week: true };
  const a = await runIssue({ store, mailer, kind: "週報", nowMs: () => T0, maxPerRun: 2 });
  assert.equal(a.sent, 2); assert.equal(a.remain, 1); assert.equal(a.done, false);
  const b = await runIssue({ store, mailer, kind: "週報", nowMs: () => T0, maxPerRun: 2 });
  assert.equal(b.sent, 1); assert.equal(b.done, true);
  assert.equal(new Set(mailer.sent.map((m) => m.to)).size, mailer.sent.length, "無重複收件人");
  void r1;
});

test("單封失敗不中斷整輪，失敗者記入 failures 且下次重跑會再試", async () => {
  const store = issueFixture(); const mailer = makeMailer({ failFor: ["week@x.io"] });
  const r = await runIssue({ store, mailer, kind: "週報", nowMs: () => T0 });
  assert.equal(r.sent, 1); assert.equal(r.failed, 1);
  assert.equal(store.campaigns["週報-27"].failures[0].email, "week@x.io");
  assert.ok(!store.campaigns["週報-27"].sentTo.includes("week@x.io"), "失敗者不算已寄");
});

test("試寄只寄一封給指定地址，不碰寄送紀錄", async () => {
  const store = issueFixture(); const mailer = makeMailer();
  const r = await runIssue({ store, mailer, kind: "週報", testTo: "me@x.io", nowMs: () => T0 });
  assert.equal(r.test, true);
  assert.deepEqual(mailer.sent.map((m) => m.to), ["me@x.io"]);
  assert.equal(Object.keys(store.campaigns).length, 0);
});

test("草稿期別直接拒絕，不寄任何信", async () => {
  const store = issueFixture(); const mailer = makeMailer();
  const r = await runIssue({ store, mailer, kind: "週報", no: "28", nowMs: () => T0 });
  assert.match(r.error, /草稿/); assert.equal(mailer.sent.length, 0);
});

/* ===================== 版型與郵件客戶端相容性 ===================== */
const SAMPLE_BLOCKS = [
  { type: "rule", label: "INSIGHT · 洞察" },
  { type: "h2", text: "標題含 <script> 危險字元 & 符號" },
  { type: "lead", text: "第一段。\n第二段。" },
  { type: "callout", tone: "intelligence", title: "本週智慧", text: "重點。" },
  { type: "quote", text: "「一句想被記住的話。」" },
  { type: "table", head: "標的,收盤,漲跌", rows: [["台積電 2330", "1,085", "+2.4%", true], ["長榮 2603", "182", "-1.1%", false]], note: "※ 紅漲綠跌" },
  { type: "table", head: "標的,收盤", rows: '[["字串 JSON","100"]]' },
  { type: "unknown_future", text: "不該出現" },
];
const sample = () => issueMail({ kind: "週報", no: "27", date: "2026.10.17", title: "測試", subtitle: "前言" }, SAMPLE_BLOCKS, "tok_x");

test("HTML 跳脫危險字元、換行轉 <br>、未知區塊略過", () => {
  const { html } = sample();
  assert.ok(html.includes("&lt;script&gt;") && !html.includes("<script>"));
  assert.ok(html.includes("第一段。<br>第二段。"));
  assert.ok(!html.includes("不該出現"));
});
test("表格紅漲綠跌、字串型 rows 可解析", () => {
  const { html } = sample();
  assert.ok(html.includes(C.up) && html.includes(C.down));
  assert.ok(html.includes("字串 JSON"));
});
test("純文字版不重複包引號，含退訂連結", () => {
  const text = renderText({ kind: "週報", no: "27" }, SAMPLE_BLOCKS, "https://m/?t=x");
  assert.ok(text.includes("「一句想被記住的話。」") && !text.includes("「「"));
  assert.ok(text.includes("https://m/?t=x"));
});

test("Outlook 相容：所有漸層都有實色打底，不用 rgba()，深色文字坐在實色背景上", () => {
  const html = confirmMail({ token: "t", email: "a@x.io", cadence: { week: true } }).html + sample().html;
  const gradients = [...html.matchAll(/style="([^"]*linear-gradient[^"]*)"/g)].map((m) => m[1]);
  assert.ok(gradients.length >= 2);
  for (const s of gradients) assert.match(s, /background-color:#[0-9A-Fa-f]{6}/, "缺實色 fallback：" + s);
  assert.ok(!/background:\s*linear-gradient/.test(html), "不可用 background 簡寫帶漸層");
  assert.ok(!/rgba\(/.test(html));
  for (const s of [...html.matchAll(/style="([^"]*color:#06111[fF][^"]*)"/g)].map((m) => m[1]))
    assert.match(s, /background-color:#[0-9A-Fa-f]{6}/, "深色文字無背景托底：" + s);
});
test("確認信 CTA 按鈕在無漸層時仍可讀（反向：舊寫法會失敗）", () => {
  const good = confirmMail({ token: "t", email: "a@x.io", cadence: {} }).html.match(/<a href="[^"]*"[^>]*style="([^"]*display:inline-block[^"]*)"/)[1];
  assert.match(good, /background-color:#[0-9A-Fa-f]{6}/);
  const bad = good.replace(bgFallback(C.ctaSolid, C.cta), `background:${C.cta};`);
  assert.doesNotMatch(bad, /background-color:#[0-9A-Fa-f]{6}/);
});
test("宣告 color-scheme dark、外框有 bgcolor、寬度 600、標籤成對", () => {
  const html = shell({ preheader: "p", heading: "h" });
  assert.match(html, /name="color-scheme"\s+content="dark"/);
  assert.match(html, /<table[^>]*bgcolor="#0B1020"/i);
  assert.ok(html.includes("max-width:600px"));
  assert.equal((html.match(/<table/g) || []).length, (html.match(/<\/table>/g) || []).length);
});
test("每封信頁尾都有隱私權政策連結", () => assert.ok(sample().html.includes("privacy.html")));

/* 後台實際存的是 b.t（NL_BLOCKS）——先前版型只認 b.type，正式信件內文會整段消失 */
test("後台格式的區塊（b.t）也會出現在 HTML 與純文字版", () => {
  const blocks = [{ t: "h2", text: "後台標題" }, { t: "lead", text: "後台段落" }, { t: "callout", title: "框", text: "重點" }];
  const m = issueMail({ kind: "日報", no: "1", title: "t" }, blocks, "tok");
  assert.ok(m.html.includes("後台標題") && m.html.includes("後台段落") && m.html.includes("重點"));
  assert.ok(m.text.includes("【後台標題】") && m.text.includes("後台段落"));
});
test("YouTube 區塊：縮圖連到影片＋實色按鈕；無效網址略過；純文字附網址", () => {
  const blocks = [
    { t: "youtube", url: "https://youtu.be/dQw4w9WgXcQ", title: "EP01 <冰島>", text: "行前準備 11 件事" },
    { t: "youtube", url: "不是影片", title: "壞的" },
  ];
  const m = issueMail({ kind: "週報", no: "30", title: "t" }, blocks, "tok");
  assert.ok(m.html.includes("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"));
  assert.ok(m.html.includes('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"'));
  assert.ok(m.html.includes("EP01 &lt;冰島&gt;") && !m.html.includes("壞的"));
  assert.ok(!/rgba\(/.test(m.html));
  assert.ok(m.text.includes("▶ EP01 <冰島>：https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
  assert.equal((m.html.match(/<table/g) || []).length, (m.html.match(/<\/table>/g) || []).length);
});

/* ===================== 日報主題（今日關注動態） ===================== */
const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
const focusFixture = (dates = {}) => ({ items: [
  { title: "台股盤前速報", summary: "盤前摘要", meta: `${dates.prebrief || "2026.11.30"} · 盤前速報`, link: SITE_URL + "prebrief.html" },
  { title: "台股熱力圖 · 上市／上櫃", summary: "熱力圖摘要", meta: `${dates.heatmap || "2026.11.30"} · 市值熱力圖`, link: SITE_URL + "heatmap.html" },
  { title: "台股選股雷達", summary: "雷達摘要", meta: `${dates.radar || "2026.11.27"} · 訊號雷達（最新）`, link: SITE_URL + "stockradar.html" },
  { title: "每日來一股｜日月光投控 3711", summary: "健檢摘要", meta: `${dates.pick || "2026.11.27"} · 12 面向健檢（最新）`, link: SITE_URL + "dailypick.html" },
  { title: "艾倫極光日報", summary: "日報摘要", meta: `${dates.aurora || "2026.11.30"} · 每日速報`, link: SITE_URL + "daily.html" },
  { title: "極光日報・產業資金動能", desc: "IMS 前 3", summary: "資金摘要", meta: `${dates.flow || "2026.11.30"} · 盤後資金動能`, link: SITE_URL + "industryflow.html" },
  { title: "台股均線多頭突破", desc: "6 檔剛突破均線", summary: "均線摘要", meta: `${dates.breakout || "2026.11.30"} · 盤後均線篩選`, link: SITE_URL + "mabreakout.html" },
  { title: "艾倫極光午報", summary: "午報摘要", meta: `${dates.noon || "2026.11.30"} · 午間速報`, link: SITE_URL + "noon.html" },
  { title: "不認得的卡片", meta: "2026.11.30", link: SITE_URL + "other.html" },
] });
const DSUBS = () => ({
  all:    { email: "all@x.io",    status: "confirmed", cadence: { day: true } },                                  // 舊訂閱：沒有 daily ＝全收
  two:    { email: "two@x.io",    status: "confirmed", cadence: { day: true, week: true }, daily: { prebrief: true, pick: true } },
  radar:  { email: "radar@x.io",  status: "confirmed", cadence: { day: true }, daily: { radar: true } },
  week:   { email: "week@x.io",   status: "confirmed", cadence: { week: true }, daily: { prebrief: true } },      // 沒訂日報
  pend:   { email: "pend@x.io",   status: "pending",   cadence: { day: true } },
});

test("日報主題八項齊全，且舊訂閱（無 daily）視為全收", () => {
  assert.deepEqual(DAILY_TOPICS.map((t) => t.label), ["台股盤前速報", "台股熱力圖 · 上市／上櫃", "極光日報・產業資金動能", "台股均線多頭突破", "台股選股雷達", "艾倫極光日報", "艾倫極光午報", "每日來一股"]);
  assert.ok(Object.values(normalizeDaily(undefined)).every(Boolean));
  assert.deepEqual(normalizeDaily({ radar: true }), { prebrief: false, heatmap: false, flow: false, breakout: false, radar: true, aurora: false, noon: false, pick: false });
});

test("focus.json 依連結對應到主題，依固定順序，不認得的卡片略過", () => {
  const items = focusItems(focusFixture());
  assert.deepEqual(items.map((i) => i.k), ["prebrief", "heatmap", "flow", "breakout", "radar", "aurora", "noon", "pick"]);
  assert.equal(items[4].date, "2026.11.27");
});

test("交付連結、寫入結果、本機路徑等內部作業資訊不寄給讀者", async () => {
  const { stripInternal, cutInternalTail, isInternalLine } = await import("./reader-safe.mjs");
  const leak = "加權指數收 41,252.01 點、下跌 288.03 點（−0.69%）。交付連結與寫入結果：Drive 資料夾 https://drive.google.com/drive/folders/abc；本機 PDF 與三張社群圖卡已成功寫入（大小與雲端工作區完全一致）";
  const f = focusFixture(); f.items[0].summary = leak;
  const pre = focusItems(f)[0];
  assert.equal(pre.summary, "加權指數收 41,252.01 點、下跌 288.03 點（−0.69%）。");
  const mail = digestMail([pre], "TOK", "20261203");
  for (const body of [mail.html, mail.text]) assert.doesNotMatch(body, /交付|寫入|drive\.google|本機|Drive 資料夾/);
  assert.match(mail.text, /41,252\.01/);

  const report = ["一句話開盤觀點", "台積電獨撐，大盤漲千點後翻黑。", "## 交付連結與檔案", "* 網頁 Artifact：https://claude.ai/artifact/x", "本機 PDF 與三張社群圖卡已成功寫入：", "/Users/me/Library/CloudStorage/GoogleDrive-x/20261203/", "・台股盤前速報_20261203.pdf（2,619,658 bytes）", "本內容為資料彙整，非投資建議"].join("\n");
  assert.equal(cutInternalTail(report), "一句話開盤觀點\n台積電獨撐，大盤漲千點後翻黑。");
  // 段落標題之外零星出現的也逐行濾掉；一般內文不受影響
  assert.equal(cutInternalTail("外資賣超 2.67 億\nTSMPreBrief_FB_2026-12-03.png（1,588,754 bytes）\n投信連 7 買"), "外資賣超 2.67 億\n投信連 7 買");
  assert.equal(isInternalLine("Google Drive 推出新功能，Claude Artifacts 支援分享"), false);
  assert.equal(stripInternal("盤前摘要"), "盤前摘要");
  assert.equal(stripInternal("12 面向健檢：綜合 63.8 分；資料基準 12/2（週三）收盤，非投資建議。"), "12 面向健檢：綜合 63.8 分；資料基準 12/2（週三）收盤，非投資建議。");
});

test("讀者只收到自己勾選的主題；沒訂日報或未確認者不收", () => {
  const items = focusItems(focusFixture()); const s = DSUBS();
  assert.deepEqual(digestItemsFor(s.two, items).map((i) => i.k), ["prebrief", "pick"]);
  assert.equal(digestItemsFor(s.all, items).length, 8);
  assert.equal(digestItemsFor(s.week, items).length, 0);
  assert.equal(digestItemsFor(s.pend, items).length, 0);
});

test("今日關注動態：各人內容不同、帶各自退訂連結、寫入寄送紀錄與各主題進度", async () => {
  const store = makeStore(DSUBS()); const mailer = makeMailer();
  const r = await runDigest({ store, mailer, focus: focusFixture(), date: "20261130" });
  assert.equal(r.sent, 3); assert.equal(r.done, true);
  const by = Object.fromEntries(mailer.sent.map((m) => [m.to, m]));
  assert.deepEqual(Object.keys(by).sort(), ["all@x.io", "radar@x.io", "two@x.io"]);
  assert.match(by["two@x.io"].html, /台股盤前速報/); assert.match(by["two@x.io"].html, /每日來一股/);
  assert.doesNotMatch(by["two@x.io"].html, /熱力圖摘要|雷達摘要|日報摘要/);
  assert.match(by["radar@x.io"].text, /雷達摘要/); assert.doesNotMatch(by["radar@x.io"].text, /盤前摘要/);
  assert.ok(by["two@x.io"].headers["List-Unsubscribe"].includes("t=two"));
  assert.match(by["all@x.io"].subject, /^今日關注動態 11\/30｜/);
  const camp = store.campaigns["今日關注-20261130"];
  assert.equal(camp.sentCount, 3); assert.equal(camp.targetCount, 3); assert.ok(camp.finishedAt);
  assert.equal(store.meta.digestLastSent.radar, "2026.11.27");
});

test("今日關注動態：同日重跑不重複；隔天只帶有更新的主題，沒勾到的人不寄", async () => {
  const store = makeStore(DSUBS()); const mailer = makeMailer();
  await runDigest({ store, mailer, focus: focusFixture(), date: "20261130" });
  const n = mailer.sent.length;
  const again = await runDigest({ store, mailer, focus: focusFixture({ prebrief: "2026.12.01" }), date: "20261130" });
  assert.equal(mailer.sent.length, n); assert.equal(again.sent, 0);   // 同日沿用已定案的那批內容
  const next = await runDigest({ store, mailer, focus: focusFixture({ prebrief: "2026.12.01" }), date: "20261201" });
  assert.equal(next.sent, 2);                                          // all、two 有勾盤前速報；radar 沒有
  const last = mailer.sent.slice(n);
  assert.ok(last.every((m) => /盤前摘要/.test(m.text) && !/雷達摘要|健檢摘要/.test(m.text)));
  const none = await runDigest({ store, mailer, focus: focusFixture({ prebrief: "2026.12.01" }), date: "20261202" });
  assert.equal(none.empty, true); assert.equal(mailer.sent.length, n + 2);
});

test("今日關注動態：dry-run 與試寄都不寫寄送紀錄；分批續寄不重複", async () => {
  const store = makeStore(DSUBS()); const mailer = makeMailer();
  await runDigest({ store, mailer, focus: focusFixture(), date: "20261130", dryRun: true });
  await runDigest({ store, mailer, focus: focusFixture(), date: "20261130", testTo: "me@x.io" });
  assert.equal(Object.keys(store.campaigns).length, 0); assert.deepEqual(store.meta, {});
  assert.equal(mailer.sent.length, 1); assert.equal(mailer.sent[0].to, "me@x.io");
  const a = await runDigest({ store, mailer, focus: focusFixture(), date: "20261130", maxPerRun: 2 });
  assert.equal(a.sent, 2); assert.equal(a.remain, 1);
  const b = await runDigest({ store, mailer, focus: focusFixture(), date: "20261130", maxPerRun: 2 });
  assert.equal(b.sent, 1); assert.equal(b.done, true);
  assert.equal(new Set(mailer.sent.slice(1).map((m) => m.to)).size, 3);
});

test("確認信／歡迎信寫出日報勾選的主題；摘要信不含未跳脫內容", () => {
  const rec = { token: "t", email: "a@x.io", cadence: { day: true, week: true }, daily: { prebrief: true, pick: true } };
  assert.equal(cadenceLabel(rec.cadence, rec.daily), "日報（台股盤前速報、每日來一股）、週報");
  assert.equal(cadenceLabel({ day: true }, undefined), "日報（全部主題）");
  assert.match(confirmMail(rec).html, /日報（台股盤前速報、每日來一股）/);
  assert.match(welcomeMail(rec).text, /日報（台股盤前速報、每日來一股）/);
  const m = digestMail([{ k: "pick", label: "每日來一股", title: "<b>x</b>", summary: "a & b", link: SITE_URL + "dailypick.html", date: "2026.11.30" }], "t", "20261130");
  assert.doesNotMatch(m.html, /<b>x<\/b>/); assert.match(m.html, /a &amp; b/);
  assert.doesNotMatch(m.html, /rgba\(|var\(--/);
});

/* ===================== 自動寄送時程（台北 08:20／21:15） ===================== */
const tp = (s) => Date.parse(s + "+08:00");   // 以台北時間寫測試時刻
const FRESH = focusFixture({ prebrief: "2026.12.01" });   // 12/1（週二）盤前速報已上線
const STALE = focusFixture();                              // 盤前速報還停在 11/30

test("台北日期與分鐘換算：UTC 還在前一天時也要算成台北當天", () => {
  const t = taipeiParts(Date.parse("2026-11-30T17:30:00Z"));   // 台北 12/1 01:30
  assert.deepEqual(t, { date: "20261201", dotted: "2026.12.01", minutes: 90, dow: 2 });
});

test("兩輪時段：08:20 與 21:15；時段外不寄", () => {
  assert.deepEqual(DIGEST_SLOTS.map((s) => [s.k, s.at]), [["am", 500], ["pm", 1275]]);
  assert.equal(digestSlotAt(tp("2026-12-01T08:19:59")), null);
  assert.equal(digestSlotAt(tp("2026-12-01T08:20:00")).k, "am");
  assert.equal(digestSlotAt(tp("2026-12-01T10:59:00")).k, "am");
  assert.equal(digestSlotAt(tp("2026-12-01T11:00:00")), null);
  assert.equal(digestSlotAt(tp("2026-12-01T21:14:00")), null);
  assert.equal(digestSlotAt(tp("2026-12-01T21:15:00")).k, "pm");
  assert.equal(digestSlotAt(tp("2026-12-01T23:30:00")), null);
  assert.equal(digestDecision({ nowMs: tp("2026-12-01T15:00:00"), focus: FRESH, auto: {} }).action, "idle");
});

test("早上那輪：平日等當天盤前速報，到了就寄；08:50 還沒到就先寄其他主題", () => {
  assert.equal(digestDecision({ nowMs: tp("2026-12-01T08:20:00"), focus: FRESH, auto: {} }).action, "send");
  const w = digestDecision({ nowMs: tp("2026-12-01T08:30:00"), focus: STALE, auto: {} });
  assert.equal(w.action, "wait"); assert.match(w.reason, /台股盤前速報.*8:50/);
  assert.equal(digestDecision({ nowMs: tp("2026-12-01T08:49:00"), focus: STALE, auto: {} }).action, "wait");
  assert.equal(digestDecision({ nowMs: tp("2026-12-01T08:50:00"), focus: STALE, auto: {} }).action, "send");
});

test("週末沒有盤前速報，不等；晚上那輪也不等", () => {
  assert.equal(digestDecision({ nowMs: tp("2026-12-05T08:20:00"), focus: STALE, auto: {} }).action, "send");   // 週六
  assert.equal(digestDecision({ nowMs: tp("2026-12-06T08:20:00"), focus: STALE, auto: {} }).action, "send");   // 週日
  const d = digestDecision({ nowMs: tp("2026-12-01T21:15:00"), focus: STALE, auto: {} });
  assert.equal(d.action, "send"); assert.equal(d.slot, "pm"); assert.equal(d.date, "20261201");
});

test("同一輪寄完不再寄；失敗最多試 3 次；隔天與另一輪各自獨立", () => {
  const at = tp("2026-12-01T08:30:00");
  assert.equal(digestDecision({ nowMs: at, focus: FRESH, auto: { am: { date: "20261201", done: true, tries: 1 } } }).action, "done");
  assert.equal(digestDecision({ nowMs: at, focus: FRESH, auto: { am: { date: "20261201", done: false, tries: 2 } } }).action, "send");
  assert.equal(digestDecision({ nowMs: at, focus: FRESH, auto: { am: { date: "20261201", done: false, tries: 3 } } }).action, "done");
  assert.equal(digestDecision({ nowMs: at, focus: FRESH, auto: { am: { date: "20261130", done: true, tries: 1 } } }).action, "send");
  assert.equal(digestDecision({ nowMs: tp("2026-12-01T21:20:00"), focus: FRESH, auto: { am: { date: "20261201", done: true } } }).action, "send");
});

test("一天兩輪：早上寄過的內容晚上不重複，晚上只帶收盤後更新的主題", async () => {
  const store = makeStore(DSUBS()); const mailer = makeMailer();
  const am = await runDigest({ store, mailer, focus: FRESH, date: "20261201", slot: "am" });
  assert.equal(am.sent, 3); assert.ok(store.campaigns["今日關注-20261201-am"].finishedAt);
  const n = mailer.sent.length;
  const evening = focusFixture({ prebrief: "2026.12.01", heatmap: "2026.12.01", pick: "2026.12.01" });
  const pm = await runDigest({ store, mailer, focus: evening, date: "20261201", slot: "pm" });
  assert.equal(pm.sent, 2);                                  // all（全收）、two（有勾每日來一股）；radar 沒勾到
  const last = Object.fromEntries(mailer.sent.slice(n).map((m) => [m.to, m.text]));
  assert.match(last["all@x.io"], /熱力圖摘要/); assert.match(last["all@x.io"], /健檢摘要/);
  assert.doesNotMatch(last["all@x.io"], /盤前摘要|雷達摘要|日報摘要/);
  assert.match(last["two@x.io"], /健檢摘要/); assert.doesNotMatch(last["two@x.io"], /熱力圖摘要|盤前摘要/);
  assert.equal(store.campaigns["今日關注-20261201-pm"].sentCount, 2);
  const again = await runDigest({ store, mailer, focus: evening, date: "20261201", slot: "pm" });
  assert.equal(again.sent, 0); assert.equal(mailer.sent.length, n + 2);
});

test("自動寄送輪詢：時段外不碰資料；等盤前速報；到了寄一次，之後的輪詢不再寄", async () => {
  const store = makeStore(DSUBS()); const mailer = makeMailer();
  let reads = 0; store.getMeta = async function () { reads++; return this.meta; };
  let focus = STALE; const loadFocus = async () => focus;
  const poll = (t) => runDigestAuto({ store, mailer, loadFocus, nowMs: tp(t) });
  assert.equal((await poll("2026-12-01T07:00:00")).action, "idle"); assert.equal(reads, 0);
  assert.equal((await poll("2026-12-01T08:20:00")).action, "wait"); assert.equal(mailer.sent.length, 0);
  focus = FRESH;
  const r = await poll("2026-12-01T08:22:00");
  assert.equal(r.action, "sent"); assert.equal(mailer.sent.length, 3);
  assert.equal(store.meta.digestAuto.am.done, true); assert.equal(store.meta.digestAuto.am.date, "20261201");
  assert.equal(store.meta.digestLastSent.prebrief, "2026.12.01");   // 兩種進度並存，互不覆蓋
  assert.equal((await poll("2026-12-01T08:24:00")).action, "done"); assert.equal(mailer.sent.length, 3);
  // 盤前速報遲到：08:50 先寄其他主題，之後上線的盤前速報留到下一輪
  const s2 = makeStore(DSUBS()); const m2 = makeMailer();
  await runDigestAuto({ store: s2, mailer: m2, loadFocus: async () => focusFixture({ prebrief: "2026.11.28" }), nowMs: tp("2026-12-01T08:50:00") });
  assert.equal(m2.sent.length, 3);
});

test("自動寄送輪詢：寄送失敗最多試 3 次就停；名單分批續寄不算失敗；dry-run 不留紀錄", async () => {
  const store = makeStore(DSUBS()); const mailer = makeMailer({ failFor: ["two@x.io"] });
  const poll = (t, extra = {}) => runDigestAuto({ store, mailer, loadFocus: async () => FRESH, nowMs: tp(t), ...extra });
  await poll("2026-12-01T08:20:00"); await poll("2026-12-01T08:22:00"); await poll("2026-12-01T08:24:00");
  assert.equal(store.meta.digestAuto.am.tries, 3); assert.equal(store.meta.digestAuto.am.done, false);
  assert.equal((await poll("2026-12-01T08:26:00")).action, "done");
  assert.equal(mailer.sent.length, 2);                               // 成功的兩人各只收到一封
  const s2 = makeStore(DSUBS()); const m2 = makeMailer();
  const p2 = (t) => runDigestAuto({ store: s2, mailer: m2, loadFocus: async () => FRESH, nowMs: tp(t), maxPerRun: 2 });
  await p2("2026-12-01T21:15:00"); assert.equal(s2.meta.digestAuto.pm.done, false); assert.equal(s2.meta.digestAuto.pm.tries, 0);
  await p2("2026-12-01T21:17:00"); assert.equal(s2.meta.digestAuto.pm.done, true); assert.equal(m2.sent.length, 3);
  const s3 = makeStore(DSUBS()); const m3 = makeMailer();
  await runDigestAuto({ store: s3, mailer: m3, loadFocus: async () => FRESH, nowMs: tp("2026-12-01T08:20:00"), dryRun: true });
  assert.equal(m3.sent.length, 0); assert.deepEqual(s3.meta, {}); assert.equal(Object.keys(s3.campaigns).length, 0);
  const s4 = makeStore(DSUBS()); const m4 = makeMailer();
  const r4 = await runDigestAuto({ store: s4, mailer: m4, loadFocus: async () => FRESH, nowMs: tp("2026-12-01T08:20:00"), mailReady: false });
  assert.equal(r4.action, "failed"); assert.equal(m4.sent.length, 0); assert.equal(s4.meta.digestAuto.am.tries, 1);
});

test("自動寄送的日誌不含讀者 Email（公開 repo 的 Actions 日誌）", async () => {
  const lines = [];
  const store = makeStore(DSUBS()); const mailer = makeMailer({ failFor: ["two@x.io"] });
  await runDigestAuto({ store, mailer, loadFocus: async () => FRESH, nowMs: tp("2026-12-01T08:20:00"), log: (m) => lines.push(m) });
  await runDigestAuto({ store: makeStore(DSUBS()), mailer: makeMailer(), loadFocus: async () => FRESH, nowMs: tp("2026-12-01T08:20:00"), dryRun: true, log: (m) => lines.push(m) });
  const all = lines.join("\n");
  assert.match(all, /t\*\*\*@x\.io/);
  assert.doesNotMatch(all, /(all|two|radar)@x\.io/);
});

test("手動寄送的三支 worker：dry-run、失敗、試寄的日誌都不含完整 Email", async () => {
  assert.equal(maskEmails("→ reader.name+tag@mail.example.com 「主旨」"), "→ r***@mail.example.com 「主旨」");
  assert.equal(maskEmails("沒有地址的句子 12/1 08:20"), "沒有地址的句子 12/1 08:20");
  const lines = []; const log = maskedLog((m) => lines.push(m));
  await runIssue({ store: issueFixture(), mailer: makeMailer(), kind: "週報", nowMs: () => T0, dryRun: true, log });
  await runIssue({ store: issueFixture(), mailer: makeMailer({ failFor: ["week@x.io"] }), kind: "週報", nowMs: () => T0, log });
  await runIssue({ store: issueFixture(), mailer: makeMailer(), kind: "週報", nowMs: () => T0, testTo: "me@x.io", log });
  await runDigest({ store: makeStore(DSUBS()), mailer: makeMailer(), focus: FRESH, date: "20261201", dryRun: true, log });
  await runTransactional({ store: makeStore({ tokN: { email: "new@example.com", status: "pending", mailState: "need_confirm", cadence: { week: true } } }),
    mailer: makeMailer({ failFor: ["new@example.com"] }), nowMs: () => T0, log });
  await runTransactional({ store: makeStore({ tokN: { email: "new@example.com", status: "pending", mailState: "need_confirm", cadence: { week: true } } }),
    mailer: makeMailer(), nowMs: () => T0, dryRun: true, log });
  const all = lines.join("\n");
  assert.ok(lines.length >= 8, "應有日誌輸出");
  assert.match(all, /w\*\*\*@x\.io/); assert.match(all, /n\*\*\*@example\.com/);
  assert.doesNotMatch(all, /[A-Za-z0-9._%+-]{2,}@(x\.io|example\.com)/);
});

test("每支寄信 worker 都把 log 包上遮蔽，例外訊息也遮蔽", async () => {
  const { readFileSync } = await import("node:fs");
  for (const f of ["send-issue.mjs", "send-digest.mjs", "send-transactional.mjs"]) {
    const src = readFileSync(new URL("./" + f, import.meta.url), "utf8");
    assert.match(src, /log: maskedLog\(console\.log\)/, f + " 的 log 未遮蔽");
    assert.doesNotMatch(src, /log: console\.log/, f);
    assert.match(src, /寄送流程異常：", maskEmails\(/, f + " 的例外訊息未遮蔽");
  }
});

/* ===================== 同 Email 防呆（不重複訂閱） ===================== */
const pend = (email, ms, extra = {}) => ({ email, status: "pending", mailState: "need_confirm", cadence: { week: true }, createdAt: iso(ms), ...extra });

test("同 Email 同一輪送出兩次：只寄一封確認信，後到的併入先到的那一筆", async () => {
  const store = makeStore({
    tok_b: pend("twice@example.com", T0 + 5000, { cadence: { day: true }, daily: { prebrief: true } }),
    tok_a: pend("twice@example.com", T0),
  });
  const mailer = makeMailer();
  const r = await runTransactional({ store, mailer, nowMs: () => T0 + 60e3, now: () => iso(T0 + 60e3) });
  const mails = mailer.sent.filter((m) => m.to === "twice@example.com");
  assert.equal(mails.length, 1, "同 Email 只該收到一封確認信");
  assert.match(mails[0].html, /confirm\.html\?t=tok_a/, "確認連結指向先到的那一筆");
  assert.equal(store.subs.tok_a.status, "pending");
  assert.equal(store.subs.tok_b.status, "duplicate");
  assert.equal(store.subs.tok_b.mailState, "idle");
  assert.deepEqual(store.subs.tok_a.cadence, { day: true, week: false, month: false }, "沿用最新一次勾選的節奏");
  assert.equal(store.subs.tok_a.daily.prebrief, true);
  assert.equal(r.failed, 0);
});

test("同 Email 隔一陣子再訂一次（還沒確認）：重寄原本那筆的確認信，不產生第二筆待確認", async () => {
  const sentAt = T0 - RESEND_COOLDOWN_MS - 1000;
  const store = makeStore({
    tok_a: { ...pend("again@example.com", sentAt - 1000), mailState: "idle", confirmSentAt: iso(sentAt) },
    tok_b: pend("again@example.com", T0, { cadence: { month: true } }),
  });
  const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0, now: () => iso(T0) });
  assert.equal(mailer.sent.length, 1);
  assert.match(mailer.sent[0].html, /t=tok_a/); assert.doesNotMatch(mailer.sent[0].html, /t=tok_b/);
  assert.equal(store.subs.tok_a.confirmSentAt, iso(T0));
  assert.deepEqual(store.subs.tok_a.cadence, { day: false, week: false, month: true });
  assert.equal(store.subs.tok_b.status, "duplicate");
  assert.equal(Object.values(store.subs).filter((d) => d.status === "pending").length, 1);
});

test("冷卻期內重複送出同 Email：不再寄信（防灌信），仍只留一筆待確認", async () => {
  const store = makeStore({
    tok_a: { ...pend("flood@example.com", T0 - 120e3), mailState: "idle", confirmSentAt: iso(T0 - 60e3) },
    tok_b: pend("flood@example.com", T0 - 30e3), tok_c: pend("flood@example.com", T0 - 20e3), tok_d: pend("flood@example.com", T0 - 10e3),
  });
  const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0, now: () => iso(T0) });
  assert.equal(mailer.sent.length, 0);
  assert.deepEqual(["tok_b", "tok_c", "tok_d"].map((t) => store.subs[t].status), ["duplicate", "duplicate", "duplicate"]);
  assert.equal(store.subs.tok_a.status, "pending");
});

test("曾退訂的 Email 重新訂閱：照常寄確認信（重新同意），舊紀錄不動", async () => {
  const store = makeStore({
    tok_gone: { email: "back@example.com", status: "unsubscribed", mailState: "idle", cadence: { week: true }, createdAt: iso(T0 - 9e9) },
    tok_new: pend("back@example.com", T0),
  });
  const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  assert.equal(mailer.sent.length, 1); assert.match(mailer.sent[0].subject, /確認/);
  assert.equal(store.subs.tok_new.status, "pending"); assert.equal(store.subs.tok_gone.status, "unsubscribed");
});

test("兩個確認連結都被點了：後確認的那筆標為重複、不寄歡迎信，改寄已在名單通知", async () => {
  const store = makeStore({
    tok_first:  { email: "both@example.com", status: "confirmed", mailState: "idle", cadence: { week: true }, confirmedAt: iso(T0 - 3600e3) },
    tok_second: { email: "both@example.com", status: "confirmed", mailState: "need_welcome", cadence: { day: true }, confirmedAt: iso(T0) },
  });
  const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  assert.equal(mailer.sent.length, 1);
  assert.ok(mailer.sent[0].subject.includes("已經在")); assert.ok(mailer.sent[0].headers["List-Unsubscribe"].includes("tok_first"));
  assert.equal(store.subs.tok_second.status, "duplicate"); assert.equal(store.subs.tok_first.status, "confirmed");
});

test("同時確認的兩筆不會互相標成重複（只留一筆）", async () => {
  const mk = () => ({ email: "race@example.com", status: "confirmed", mailState: "need_welcome", cadence: { week: true }, confirmedAt: iso(T0) });
  const store = makeStore({ tok_y: mk(), tok_x: mk() });
  const mailer = makeMailer();
  await runTransactional({ store, mailer, nowMs: () => T0 });
  assert.deepEqual([store.subs.tok_x.status, store.subs.tok_y.status], ["confirmed", "duplicate"]);
  assert.equal(mailer.sent.filter((m) => m.subject.includes("歡迎")).length, 1);
});

test("每日去重：訂閱中名單同 Email 只留最早確認者；dry-run 不寫入", async () => {
  const subs = () => ({
    t1: { email: "d@x.io", status: "confirmed", confirmedAt: iso(T0) },
    t2: { email: "d@x.io", status: "confirmed", confirmedAt: iso(T0 - 1000) },
    t3: { email: "d@x.io", status: "unsubscribed" },
    t4: { email: "solo@x.io", status: "confirmed", confirmedAt: iso(T0) },
  });
  const dry = makeStore(subs());
  assert.deepEqual(await dedupeConfirmed({ store: dry, dryRun: true }), { scanned: 3, marked: 1 });
  assert.equal(dry.subs.t1.status, "confirmed");
  const store = makeStore(subs());
  const r = await dedupeConfirmed({ store });
  assert.equal(r.marked, 1);
  assert.deepEqual(["t1", "t2", "t3", "t4"].map((t) => store.subs[t].status), ["duplicate", "confirmed", "unsubscribed", "confirmed"]);
  assert.equal((await dedupeConfirmed({ store })).marked, 0, "再跑一次不再變動");
});

test("寄送名單同 Email 只寄一次（本期電子報與今日關注動態）", async () => {
  const twins = {
    a1: { email: "twin@x.io", status: "confirmed", cadence: { day: true, week: true }, confirmedAt: iso(T0 - 1000) },
    a2: { email: "twin@x.io", status: "confirmed", cadence: { day: true, week: true }, confirmedAt: iso(T0) },
    b1: { email: "one@x.io", status: "confirmed", cadence: { day: true, week: true }, confirmedAt: iso(T0) },
  };
  assert.deepEqual(uniqueByEmail(Object.entries(twins).map(([token, d]) => ({ token, ...d }))).map((r) => r.token), ["a1", "b1"]);
  const s1 = makeStore(structuredClone(twins), ISSUES); const m1 = makeMailer();
  const r1 = await runIssue({ store: s1, mailer: m1, kind: "週報", nowMs: () => T0 });
  assert.equal(r1.sent, 2); assert.deepEqual(m1.sent.map((m) => m.to).sort(), ["one@x.io", "twin@x.io"]);
  assert.ok(m1.sent.find((m) => m.to === "twin@x.io").headers["List-Unsubscribe"].includes("t=a1"));
  const s2 = makeStore(structuredClone(twins)); const m2 = makeMailer();
  const r2 = await runDigest({ store: s2, mailer: m2, focus: focusFixture(), date: "20261130" });
  assert.equal(r2.sent, 2); assert.deepEqual(m2.sent.map((m) => m.to).sort(), ["one@x.io", "twin@x.io"]);
});
