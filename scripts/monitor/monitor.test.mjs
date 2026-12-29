/* node --test scripts/monitor/monitor.test.mjs
   排程監控：cron 推算、健康度、資料新鮮度、請求驗證，以及後台寫入 payload 與 firestore.rules 白名單的靜態比對
   （本環境無法起 Firestore 模擬器，比照 scripts/mail/rules-shape.test.mjs）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as core from "./core.mjs";
import { WORKFLOWS, DATA_CHECKS, CLAUDE_TASKS, MACMINI, policyFor } from "./registry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const T = (s) => Date.parse(s);            // ISO（UTC）
const TPE = (s) => Date.parse(s + "+08:00"); // 台北時間字串

/* ---------------- cron ---------------- */
test("cron：UTC 排程推算上一次／下一次觸發", () => {
  const c = core.parseCron("0 0 * * *"); // 台北 08:00
  assert.equal(core.prevFire(c, TPE("2026-10-30T16:00")), TPE("2026-10-30T08:00"));
  assert.equal(core.nextFire(c, TPE("2026-10-30T16:00")), TPE("2026-10-31T08:00"));
});

test("cron：步進範圍、星期與 CRON_TZ=Asia/Taipei", () => {
  const taiex = core.parseCron("*/5 1-5 * * 1-5"); // 台北週一至五 09:00–13:55
  assert.equal(core.nextFire(taiex, TPE("2026-10-30T13:57")), TPE("2026-11-02T09:00")); // 週五收盤後 → 下週一
  const m = core.parseCron("3-58/5 * * * *");
  assert.equal(core.nextFire(m, T("2026-10-30T08:00:00Z")), T("2026-10-30T08:03:00Z"));
  const claude = core.parseCron("CRON_TZ=Asia/Taipei 30 21 * * 1-5");
  assert.equal(core.nextFire(claude, TPE("2026-10-30T22:00")), TPE("2026-11-02T21:30"));
  const weekly = core.parseCron("0 20 * * 0"); // 台北週一 04:00
  assert.equal(core.nextFire(weekly, TPE("2026-10-30T12:00")), TPE("2026-11-02T04:00"));
});

test("時間格式：台北今天／明天", () => {
  const now = TPE("2026-10-30T23:30");
  assert.equal(core.fmtShort(TPE("2026-10-30T23:50"), now), "今天 23:50");
  assert.equal(core.fmtShort(TPE("2026-10-31T08:00"), now), "明天 08:00");
  assert.equal(core.fmtShort(TPE("2026-11-02T09:00"), now), "11/02 09:00");
  assert.equal(core.fmtTpe(TPE("2026-10-30T08:05")), "10/30（五）08:05");
});

test("cron：不合法的表示式會丟錯", () => {
  assert.throws(() => core.parseCron("61 * * * *"));
  assert.throws(() => core.parseCron("* * *"));
  assert.throws(() => core.parseCron("CRON_TZ=America/New_York 0 9 * * *"));
});

test("所有 workflow 的 cron 都能解析，且排程行附台北時間註解（CLAUDE.md 規範）", () => {
  const dir = join(ROOT, ".github/workflows");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
    const y = core.parseWorkflowYaml(readFileSync(join(dir, f), "utf8"));
    for (const c of y.crons) assert.doesNotThrow(() => core.parseCron(c.expr), `${f}: ${c.expr}`);
    if (y.crons.length) assert.ok(y.name, `${f} 缺 name`);
  }
  for (const t of CLAUDE_TASKS) {
    if (t.onDemand && !t.cron) continue; // 不定時任務（手動觸發）沒有 cron
    assert.doesNotThrow(() => core.parseCron(t.cron), t.name);
  }
});

test("不定時 Claude 任務：無 cron 時為待命，不誤判為逾期", () => {
  const t = CLAUDE_TASKS.find((x) => x.onDemand);
  assert.ok(t, "registry 應有不定時任務（個股交易診斷）");
  const e = core.evaluateClaudeTask(t, [], Date.parse("2026-11-20T02:00:00Z"), null);
  assert.equal(e.status, "idle");
  assert.match(e.reason, /手動觸發/);
});

/* ---------------- 健康度 ---------------- */
const run = (o) => ({ id: o.id || Math.floor(Math.random() * 1e9), status: "completed", conclusion: "success", event: "schedule", attempt: 1,
  created: o.at, started: o.at, updated: new Date(Date.parse(o.at) + 60000).toISOString(), url: "https://example/run", ...o });

test("健康度：最近成功且按時觸發 → ok", () => {
  const now = TPE("2026-10-30T16:00");
  const ev = core.evaluateWorkflow({ file: "annuli-update.yml", state: "active", crons: [{ expr: "0 17 * * *" }],
    runs: [run({ at: "2026-10-29T17:02:00Z" })] }, now);
  assert.equal(ev.status, "ok");
  assert.equal(ev.nextExpected, TPE("2026-10-31T01:00"));
});

test("健康度：排程失敗一次且可自動重試 → warn＋retry.eligible", () => {
  const now = T("2026-10-30T00:30:00Z");
  const ev = core.evaluateWorkflow({ file: "daily-rollover.yml", state: "active", crons: [{ expr: "0 0 * * *" }],
    runs: [run({ id: 42, at: "2026-10-30T00:05:00Z", conclusion: "failure" }), run({ at: "2026-10-29T00:03:00Z" })] }, now);
  assert.equal(ev.status, "warn");
  assert.equal(ev.retry.eligible, true);
  assert.equal(ev.retry.runId, 42);
});

test("健康度：重試後仍失敗 → fail，不再重試", () => {
  const now = T("2026-10-30T01:00:00Z");
  const ev = core.evaluateWorkflow({ file: "daily-rollover.yml", state: "active", crons: [{ expr: "0 0 * * *" }],
    runs: [run({ at: "2026-10-30T00:05:00Z", conclusion: "failure", attempt: 2 })] }, now);
  assert.equal(ev.status, "fail");
  assert.equal(ev.retry.eligible, false);
});

test("健康度：不自動重試的工作（社群發文）失敗即 fail", () => {
  const now = T("2026-10-30T00:12:00Z");
  const ev = core.evaluateWorkflow({ file: "social-publish.yml", state: "active", crons: [{ expr: "*/10 * * * *" }],
    runs: [run({ at: "2026-10-30T00:10:00Z", conclusion: "failure" })] }, now);
  assert.equal(ev.status, "fail");
  assert.equal(ev.retry.eligible, false);
});

test("健康度：GitHub 丟棄高頻排程 → 依漏跑次數 warn／fail，且可補跑", () => {
  const wf = { file: "social-publish.yml", state: "active", crons: [{ expr: "*/10 * * * *" }], runs: [run({ at: "2026-10-30T02:40:00Z" })] };
  const a = core.evaluateWorkflow(wf, T("2026-10-30T03:40:00Z")); // 漏 2 次（扣寬限 40 分）
  assert.equal(a.status, "ok");
  assert.equal(a.catchUp.eligible, true, "超過 25 分鐘沒跑就補");
  const b = core.evaluateWorkflow(wf, T("2026-10-30T05:00:00Z"));
  assert.equal(b.status, "warn");
  const c = core.evaluateWorkflow(wf, T("2026-10-30T08:00:00Z"));
  assert.equal(c.status, "fail");
});

test("健康度：補跑（workflow_dispatch）的執行算是涵蓋了被丟棄的排程", () => {
  const wf = { file: "social-publish.yml", state: "active", crons: [{ expr: "*/10 * * * *" }],
    runs: [run({ at: "2026-10-30T07:55:00Z", event: "workflow_dispatch" }), run({ at: "2026-10-30T02:40:00Z" })] };
  const ev = core.evaluateWorkflow(wf, T("2026-10-30T08:00:00Z"));
  assert.equal(ev.status, "ok");
  assert.equal(ev.catchUp.eligible, false);
});

test("健康度：盤後時段的 TAIEX 不因 5 分鐘排程而誤判漏跑", () => {
  const wf = { file: "taiex-update.yml", state: "active",
    crons: [{ expr: "*/5 1-5 * * 1-5" }, { expr: "35 5 * * 1-5" }, { expr: "0 7 * * 1-5" }, { expr: "0 12 * * *" }],
    runs: [run({ at: "2026-10-30T06:40:00Z" })] };
  const ev = core.evaluateWorkflow(wf, TPE("2026-10-30T16:08"));
  assert.equal(ev.catchUp.eligible, false, "15:00 那次還在 2 小時寬限內");
  assert.equal(ev.status, "ok");
});

test("健康度：workflow 被停用 → disabled；執行中 → running；手動 workflow 無排程 → idle", () => {
  const now = T("2026-10-30T08:00:00Z");
  assert.equal(core.evaluateWorkflow({ file: "x.yml", state: "disabled_inactivity", crons: [{ expr: "0 0 * * *" }], runs: [] }, now).status, "disabled");
  const r = core.evaluateWorkflow({ file: "taiex-update.yml", state: "active", crons: [{ expr: "0 12 * * *" }],
    runs: [run({ at: "2026-10-30T07:59:00Z", status: "in_progress", conclusion: null }), run({ at: "2026-10-29T12:01:00Z" })] }, now);
  assert.equal(r.status, "running");
  assert.equal(core.evaluateWorkflow({ file: "newsletter-send.yml", state: "active", crons: [], runs: [] }, now).status, "idle");
});

/* ---------------- 資料新鮮度 ---------------- */
const chk = (k) => DATA_CHECKS.find((c) => c.key === k);
test("資料：交易日型產出在就緒時間前只要求前一交易日", () => {
  const heat = chk("heatmap"); // 就緒 23:45
  assert.equal(core.evaluateDataCheck(heat, { date: "2026.10.29" }, TPE("2026-10-30T16:00")).status, "ok");
  assert.equal(core.evaluateDataCheck(heat, { date: "2026.10.29" }, TPE("2026-10-30T23:50")).status, "warn");
  assert.equal(core.evaluateDataCheck(heat, { date: "2026.10.27" }, TPE("2026-10-30T23:50")).status, "fail");
  // 週一早上，上一期是上週五
  assert.equal(core.evaluateDataCheck(heat, { date: "2026.10.30" }, TPE("2026-11-02T10:00")).status, "ok");
});

test("資料：每日型與巢狀欄位（newsletter-current day.date）", () => {
  const d = chk("daily");
  assert.equal(core.evaluateDataCheck(d, { day: { date: "2026.10.30" } }, TPE("2026-10-30T16:00")).status, "ok");
  assert.equal(core.evaluateDataCheck(d, { day: { date: "2026.10.28" } }, TPE("2026-10-30T16:00")).status, "fail");
});

test("資料：時間戳型（空值＝待設定、逾時 warn／fail）與讀取失敗", () => {
  const t = chk("taiex");
  assert.equal(core.evaluateDataCheck(t, { updatedAt: "" }, Date.now()).status, "idle");
  assert.equal(core.evaluateDataCheck(t, { updatedAt: "2026-10-30T06:41:06Z" }, T("2026-10-31T06:00:00Z")).status, "ok");
  assert.equal(core.evaluateDataCheck(t, { updatedAt: "2026-10-30T06:41:06Z" }, T("2026-10-31T10:00:00Z")).status, "warn");
  assert.equal(core.evaluateDataCheck(t, { updatedAt: "2026-10-30T06:41:06Z" }, T("2026-11-03T10:00:00Z")).status, "fail");
  assert.equal(core.evaluateDataCheck(t, null, Date.now(), "檔案不存在").status, "warn");
});

test("資料：data/*.json 現況都能被解析（欄位路徑正確）", () => {
  for (const c of DATA_CHECKS) {
    const json = JSON.parse(readFileSync(join(ROOT, c.file), "utf8"));
    const r = core.evaluateDataCheck(c, json, Date.now());
    assert.notEqual(r.reason, "", c.key);
    assert.ok(!/無法解析/.test(r.reason), `${c.key}: ${r.reason}`);
  }
});

/* ---------------- 請求驗證 ---------------- */
test("請求：只允許註冊為可觸發的 workflow，寄信類一律拒絕", () => {
  const files = Object.keys(WORKFLOWS);
  assert.equal(core.validateRequest({ workflow: "taiex-update.yml", action: "dispatch" }, files), "");
  assert.match(core.validateRequest({ workflow: "newsletter-send.yml", action: "dispatch" }, files), /寄信不可逆/);
  assert.match(core.validateRequest({ workflow: "../evil.yml", action: "dispatch" }, files), /不合法/);
  assert.match(core.validateRequest({ workflow: "taiex-update.yml", action: "rerun_failed" }, files), /runId/);
  assert.equal(core.validateRequest({ workflow: "taiex-update.yml", action: "rerun_failed", runId: 123 }, files), "");
  assert.match(core.validateRequest({ workflow: "taiex-update.yml", action: "rm" }, files), /不支援/);
});

test("請求：inputs 只保留白名單並轉成字串", () => {
  assert.deepEqual(core.sanitizeInputs("social-publish.yml", { dry_run: true, evil: "x" }), { dry_run: "true" });
  assert.deepEqual(core.sanitizeInputs("taiex-update.yml", { dry_run: true }), {});
  assert.equal(policyFor("unknown.yml").dispatch, false);
});

/* ---------------- 後台 payload ↔ firestore.rules ---------------- */
const rules = readFileSync(join(ROOT, "firebase/firestore.rules"), "utf8");
const panel = readFileSync(join(ROOT, "admin/schedule-monitor.jsx"), "utf8");
const fields = new Set([...rules.match(/function opsReqFields\(\)\s*\{\s*return \[([^\]]+)\]/s)[1].matchAll(/'([a-zA-Z]+)'/g)].map((x) => x[1]));

test("規則：快照只給管理者讀、前端不可寫；請求只能由管理者建立", () => {
  assert.match(rules, /match \/aurora_ops\/\{doc\} \{ allow read: if isOwner\(\); allow write: if false; \}/);
  assert.match(rules, /allow create: if isOwner\(\) && validOpsRequest\(\);/);
  assert.match(rules, /resource\.data\.state == 'queued'[\s\S]*request\.resource\.data\.state == 'cancelled'/);
});

test("後台建立請求的 payload 全在規則白名單內，且 state／mode 組合符合規則", () => {
  const m = panel.match(/function buildOpsRequest\([^)]*\)\s*\{[\s\S]*?const req = \{([\s\S]*?)\};/);
  assert.ok(m, "找不到 buildOpsRequest");
  const flat = m[1].replace(/\{[^{}]*\}/g, "{}").replace(/\([^()]*\)/g, "()").replace(/\?[^:,]*:/g, "?:");
  const keys = [...flat.matchAll(/(?:^|[,{]\s*|\n\s*)([a-zA-Z]+)\s*(?=[:,])/g)].map((x) => x[1]);
  assert.ok(keys.length >= 5);
  for (const k of keys) assert.ok(fields.has(k), `欄位 ${k} 不在 opsReqFields 白名單`);
  for (const must of ["workflow", "action", "state", "mode", "requestedAt"]) assert.ok(keys.includes(must), "缺必填 " + must);
  assert.match(panel, /direct \? "dispatched" : "queued"/);
  assert.match(panel, /direct \? "direct" : "queue"/);
  // 取消只改 state＋updatedAt
  assert.match(panel, /\.update\(\{ state: "cancelled", updatedAt: [^}]+\}\)/);
});

/* ---------------- AllenI3Aurora Agent 巡檢報告 ---------------- */
test("Agent 報告：白名單正規化，非法欄位與長字串被剔除／截斷", () => {
  const rep = core.normalizeAgentReport({
    version: 1, generatedAt: "2026-11-11T13:41:00Z", checkpoint: "21:41", date: "2026-11-11",
    device: { online: true }, summary: "x".repeat(999), evil: "<script>",
    tasks: [{ id: "trig_0134Mk14zpeYqRZmF81d3hCS", status: "hacked", reason: "ok", files: { expected: 10, found: 9, missing: ["a.png"] },
      posts: { fb: "published", ig: "weird" }, urls: { fb: "https://facebook.com/p/1", ig: "javascript:alert(1)" } }],
  });
  assert.equal(rep.summary.length, 300);
  assert.equal(rep.evil, undefined);
  assert.equal(rep.tasks[0].status, "idle");
  assert.deepEqual(rep.tasks[0].posts, { fb: "published", ig: "unknown" });
  assert.deepEqual(Object.keys(rep.tasks[0].urls), ["fb"]);
  assert.equal(core.normalizeAgentReport({ tasks: [] }), null); // 無 generatedAt
  assert.equal(core.normalizeAgentReport(null), null);
});

test("Agent 報告：新鮮報告優先於 data 新鮮度；pending 視為執行中；過期退回 data 判斷", () => {
  const now = TPE("2026-11-11T21:50");
  const rep = core.normalizeAgentReport({ generatedAt: new Date(TPE("2026-11-11T21:41")).toISOString(), device: { online: true },
    tasks: [{ id: "trig_01KeuuacckZZsdd8UgCpd3dk", status: "pending", reason: "三平台已備稿，待 Allen 回覆發布" },
            { id: "trig_0134Mk14zpeYqRZmF81d3hCS", status: "fail", reason: "缺 2 張 Threads 圖，已補跑" }] });
  const r = core.evaluateAll({ workflows: [], data: {}, claudeAgent: rep }, now);
  const by = (id) => r.claude.find((c) => c.id === id).eval;
  assert.equal(by("trig_01KeuuacckZZsdd8UgCpd3dk").status, "running");
  assert.equal(by("trig_0134Mk14zpeYqRZmF81d3hCS").status, "fail");
  assert.equal(by("aurora-agent").status, "ok");
  const later = core.evaluateAll({ workflows: [], data: {}, claudeAgent: rep }, now + 30 * core.HOUR);
  assert.equal(later.claude.find((c) => c.id === "aurora-agent").eval.status, "fail");
  assert.notEqual(later.claude.find((c) => c.id === "trig_0134Mk14zpeYqRZmF81d3hCS").eval.reason.slice(0, 6), "Agent：");
});

test("Agent 報告：電腦離線時代理本身標示注意；無報告時為待命", () => {
  const now = TPE("2026-11-11T08:00");
  const rep = core.normalizeAgentReport({ generatedAt: new Date(TPE("2026-11-11T07:41")).toISOString(), device: { online: false, note: "Mac mini 未回應" }, tasks: [] });
  assert.equal(core.agentFreshness(rep, now).status, "warn");
  assert.equal(core.agentFreshness(null, now).status, "unknown");
});

test("健康度：有一輪執行中（常駐輪詢）時期間的排程不算漏跑（2026-12-15）", () => {
  const wf = { file: "social-publish.yml", state: "active", crons: [{ expr: "7,37 * * * *" }],
    runs: [run({ at: "2026-12-14T21:17:00Z", status: "in_progress", conclusion: null, event: "workflow_dispatch" })] };
  const ev = core.evaluateWorkflow(wf, T("2026-12-15T00:40:00Z"));
  assert.equal(ev.missed, 0);
  assert.ok(!ev.reasons.some((r) => /未見執行/.test(r)));
});

test("健康度：coveredBy 的常駐輪詢運作中 → 不計漏跑、不補跑；停擺時照常判斷（2026-12-15）", () => {
  const now = T("2026-12-15T00:40:00Z");
  const sub = { file: "subscriber-mail.yml", name: "x", state: "active", crons: [{ expr: "*/10 * * * *" }],
    runs: [run({ at: "2026-12-14T11:03:00Z" })] };
  const loop = { file: "social-publish.yml", name: "y", state: "active", crons: [{ expr: "7,37 * * * *" }],
    runs: [run({ at: "2026-12-14T21:17:00Z", status: "in_progress", conclusion: null, event: "workflow_dispatch" })] };
  const a = core.evaluateAll({ workflows: [sub, loop] }, now).workflows.find((w) => w.file === "subscriber-mail.yml").eval;
  assert.equal(a.missed, 0);
  assert.equal(a.catchUp.eligible, false);
  assert.equal(a.status, "ok");
  const stale = { ...loop, runs: [run({ at: "2026-12-14T08:00:00Z" })] };
  const b = core.evaluateAll({ workflows: [sub, stale] }, now).workflows.find((w) => w.file === "subscriber-mail.yml").eval;
  assert.ok(b.missed > 0);
  assert.equal(b.catchUp.eligible, true);
});

test("loopActive：只認常駐輪次；push／單輪與停用不算代管；卡住的執行照常計漏跑（2026-12-15 審查修正）", () => {
  const now = T("2026-12-15T00:40:00Z");
  const loop = (runs, state = "active") => ({ file: "social-publish.yml", state, runs });
  const ip = run({ at: "2026-12-14T21:17:00Z", status: "in_progress", conclusion: null, event: "workflow_dispatch" });
  assert.equal(core.loopActive(loop([ip]), now), true);
  assert.equal(core.loopActive(loop([ip], "disabled_manually"), now), false);
  const push = { ...run({ at: "2026-12-15T00:30:00Z", event: "push" }), updated: "2026-12-15T00:32:00Z" };
  assert.equal(core.loopActive(loop([push]), now), false);
  const longDone = { ...run({ at: "2026-12-14T19:00:00Z", event: "workflow_dispatch", conclusion: "failure" }), started: "2026-12-14T19:00:00Z", updated: "2026-12-15T00:30:00Z" };
  assert.equal(core.loopActive(loop([longDone]), now), true, "常駐輪次剛結束（失敗也算，寄信不受發文失敗影響）");
  const stuck = { ...run({ at: "2026-12-14T10:00:00Z", status: "queued", conclusion: null }) };
  const ev = core.evaluateWorkflow({ file: "annuli-update.yml", state: "active", crons: [{ expr: "0 17 * * *" }],
    runs: [stuck, run({ at: "2026-12-13T17:05:00Z" })] }, now);
  assert.ok(ev.missed >= 1, "排隊超過 1 小時的執行不壓掉漏跑");
});

test("Firestore 配額：辨識 RESOURCE_EXHAUSTED、算出美西午夜重置（台北 16:00／夏令 15:00）、告警訊息（2026-12-15）", () => {
  assert.ok(core.isQuotaError(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.")));
  assert.ok(core.isQuotaError({ code: 8, message: "" }));
  assert.ok(core.isQuotaError({ code: "resource-exhausted", message: "x" }));
  assert.ok(!core.isQuotaError(new Error("7 PERMISSION_DENIED")));
  assert.equal(core.fmtTpe(core.nextQuotaReset(T("2026-12-15T01:00:00Z"))), "12/15（二）16:00");
  assert.equal(core.fmtTpe(core.nextQuotaReset(T("2026-12-15T08:30:00Z"))), "12/16（三）16:00");
  assert.equal(core.fmtTpe(core.nextQuotaReset(T("2026-07-01T10:00:00Z"))), "07/02（四）15:00");
  const bad = core.evaluateQuota({ exhausted: true, error: "8 RESOURCE_EXHAUSTED: Quota exceeded." }, T("2026-12-15T01:00:00Z"));
  assert.equal(bad.status, "fail");
  assert.match(bad.reason, /16:00/);
  assert.equal(core.evaluateQuota({ checked: true }).status, "ok");
  assert.equal(core.evaluateQuota({}).status, "idle");
  const m = core.quotaMessage(bad, { consoleUrl: "https://console.firebase.google.com/x" });
  assert.match(m.subject, /配額/);
  assert.match(m.html, /<a href="https:\/\/console\.firebase\.google\.com\/x">/);
});

/* ---------------- Firebase 使用情形（2026-12-17） ---------------- */
test("Firebase 使用情形：依美西午夜切配額日並彙整今日、近 24 小時與近 7 日", () => {
  const now = T("2026-12-17T01:30:00Z"); // 台北 12/17 09:30；配額日自台北 12/16 16:00（UTC 08:00）起
  assert.equal(core.quotaDayStart(now), T("2026-12-16T08:00:00Z"));
  assert.equal(core.quotaDayStart(T("2026-12-16T08:00:00Z")), T("2026-12-16T08:00:00Z"));
  assert.equal(core.quotaDayStart(T("2026-07-01T06:59:00Z")), T("2026-06-30T07:00:00Z")); // 夏令
  const hourly = {
    reads: [
      { t: T("2026-12-16T08:00:00Z"), v: 999 },   // 區間 07:00–08:00 → 前一配額日
      { t: T("2026-12-16T09:00:00Z"), v: 30000 },
      { t: T("2026-12-17T01:00:00Z"), v: 12000 },
      { t: T("2026-12-12T12:00:00Z"), v: 5 },
    ],
    writes: [{ t: T("2026-12-17T00:00:00Z"), v: 400 }],
    deletes: [],
  };
  const u = core.summarizeFirestoreUsage(hourly, now, { connections: { latest: 3, max: 9 } });
  assert.deepEqual(u.today, { reads: 42000, writes: 400, deletes: 0 });
  assert.equal(u.pct.reads, 84);
  assert.equal(u.status, "warn");
  assert.match(u.reason, /讀取已用 42,000 次/);
  assert.equal(u.reset, T("2026-12-17T08:00:00Z"));
  assert.equal(u.hourly.length, 24);
  assert.equal(u.hourly.reduce((s, h) => s + h.reads, 0), 42000 + 999);
  assert.equal(u.daily.length, 7);
  assert.equal(u.daily[6].reads, 42000);
  assert.equal(u.daily[5].reads, 999);
  assert.equal(u.daily[5].day, "12/15");
  assert.equal(u.daily.reduce((s, d) => s + d.reads, 0), 42000 + 999 + 5);
  assert.equal(u.asOf, T("2026-12-17T01:00:00Z"));
  assert.deepEqual(u.gauges.connections, { latest: 3, max: 9 });
  assert.equal(core.summarizeFirestoreUsage({ reads: [{ t: now, v: 50000 }] }, now).status, "fail");
  assert.equal(core.summarizeFirestoreUsage({}, now).status, "ok");
  assert.ok(!core.usageIsStale(u, now));
  assert.ok(core.usageIsStale(u, T("2026-12-17T08:00:00Z")));
});

/* ---------------- Mac mini → Google Drive 同步（2026-12-29） ---------------- */
test("Mac mini 同步：12/25 14:23 停擺的情境會判異常並附處理步驟；正常與讀不到時不誤報", () => {
  const last = "2026-12-25T14:23:43+08:00";
  const at = (s) => core.evaluateMacMini({ updatedAt: last }, TPE(s)).eval;
  assert.equal(at("2026-12-25T14:40").status, "ok");           // 每 15 分鐘回報一次
  assert.equal(at("2026-12-25T17:00").status, "warn");
  const bad = core.evaluateMacMini({ updatedAt: last }, TPE("2026-12-25T21:00"));
  assert.equal(bad.eval.status, "fail");                        // 當晚就告警，不必等 4 天
  assert.match(bad.eval.reason, /12\/25（五）14:23/);
  const msg = core.macMiniMessage(bad, { adminUrl: "https://example.com/admin/" });
  assert.match(msg.text, /1\. .*Google Drive/);
  assert.match(msg.html, /<a href="https:\/\/example\.com\/admin\/">/);
  assert.equal(core.evaluateMacMini(null, TPE("2026-12-29T12:00")), null);   // Drive 讀不到：不列入
  assert.equal(core.evaluateMacMini({ updatedAt: "" }, TPE("2026-12-29T12:00")).eval.status, "warn");
});

test("Mac mini 同步：整體彙整有資料才多一列，且計入異常數", () => {
  const now = TPE("2026-12-29T12:00"), base = core.evaluateAll({ workflows: [], data: {} }, now);
  assert.ok(!base.checks.some((c) => c.key === MACMINI.key));
  const r = core.evaluateAll({ workflows: [], data: {}, macMini: { updatedAt: "2026-12-25T14:23:43+08:00" } }, now);
  assert.equal(r.checks.length, base.checks.length + 1);
  assert.equal(r.counts.fail, base.counts.fail + 1);
  assert.equal(r.overall, "fail");
});

test("Mac mini 同步：監控代理會讀進度檔、存進快照，後台面板讀同一欄位", () => {
  const run = readFileSync(join(ROOT, "scripts/monitor/run-monitor.mjs"), "utf8"), ui = readFileSync(join(ROOT, "admin/schedule-monitor.jsx"), "utf8");
  assert.match(run, /macMini: snap\.macMini \|\| null/);
  assert.match(ui, /macMini: \(snap && snap\.macMini\) \|\| null/);
  assert.deepEqual(MACMINI.drivePath, ["notes", "youtube", "_engine", "progress.json"]);
});
