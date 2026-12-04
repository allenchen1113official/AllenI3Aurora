/* 月報＝艾倫極光月報的信件與自動寄送。node --test scripts/mail/monthly.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { selectMonthly, runMonthly, runMonthlyAuto, monthlyAutoCandidate, MONTHLY_MAX_TRIES } from "./monthly.mjs";
import { monthlyMail } from "./template.mjs";
import { maskedLog } from "./core.mjs";

const tpe = (s) => Date.parse(s + "+08:00");
const connTimeout = () => Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT", command: "CONN" });
const ISSUE = {
  no: 1, month: "202611", label: "2026 年 11 月號", runDate: "20261204", folder: "20261204", date: "2026.12.04", dateLabel: "2026/12/04（五）",
  range: "11/1–11/30", headline: "11 月 5 個趨勢 <b>",
  trends: [{ theme: "理財", trend: "趨勢一", point: "補充", news: [{ title: "新聞 A", sourceName: "來源", source: "https://a.example/1" }, { title: "壞連結", source: "javascript:alert(1)" }] }],
  weeklies: [{ no: 1, runDate: "20261128", theme: "理財", headline: "週報標題", action: "小抄", when: "11/30", review: "首週" }],
  insight: { title: "啟發", think: "想", opportunity: "機會", advice: "我建議" },
  action: { title: "行動", goal: "目標", steps: ["一", "二"], when: "12/31（四）前" },
  watch: [{ when: "12/7", what: "期限" }],
};
const MO = { latest: ISSUE, history: [ISSUE, { ...ISSUE, no: 0, month: "202610", runDate: "20261101", headline: "十月" }] };
const SUBS = [
  { token: "t1", email: "m1@example.com", status: "confirmed", cadence: { month: true }, confirmedAt: "2026-11-01T00:00:00Z" },
  { token: "t2", email: "w@example.com", status: "confirmed", cadence: { week: true }, confirmedAt: "2026-11-01T00:00:00Z" },
  { token: "t3", email: "m1@example.com", status: "confirmed", cadence: { month: true }, confirmedAt: "2026-11-02T00:00:00Z" },
  { token: "t4", email: "p@example.com", status: "pending", cadence: { month: true } },
];
function makeStore(post, subs = SUBS) {
  const st = { campaigns: {}, meta: {}, reads: 0 };
  st.listByField = async (f, v) => subs.filter((r) => r[f] === v);
  st.getCampaign = async (id) => st.campaigns[id] || null;
  st.setCampaign = async (id, d) => { st.campaigns[id] = { ...(st.campaigns[id] || {}), ...d }; };
  st.getMeta = async () => { st.reads++; return st.meta; };
  st.setMeta = async (p) => { st.meta = { ...st.meta, ...p }; };
  st.getSocialPost = async (id) => { st.reads++; return typeof post === "function" ? post(id) : post; };
  return st;
}
const PUB = { fb: { state: "published" }, ig: { state: "pending" } };

test("月報信件：主旨／內文／管理連結；內容跳脫、來源只接受 http(s)、一律加註非投資建議", () => {
  const m = monthlyMail(ISSUE, "TOK");
  assert.equal(m.subject, "艾倫極光月報 2026 年 11 月號｜11 月 5 個趨勢 <b>");
  assert.ok(m.html.includes("manage.html?t=TOK") && m.html.includes("monthly.html?m=202611"));
  assert.ok(m.html.includes("https://a.example/1") && !m.html.includes("javascript:") && !m.html.includes("<b>"));
  assert.ok(m.html.includes("非投資建議") && m.text.includes("非投資建議"));
  for (const s of ["趨勢一", "週報標題", "行動覆盤：首週", "啟發", "完成期限：12/31（四）前", "12/7｜期限"]) assert.ok(m.html.includes(s) && m.text.includes(s), s);
  assert.ok(!/\n\n\n/.test(m.text));
});

test("selectMonthly：留空取最新；可用月份或第幾期；找不到回報錯誤", () => {
  assert.equal(selectMonthly(MO).monthly.month, "202611");
  assert.equal(selectMonthly(MO, "monthly-202610").monthly.month, "202610");
  assert.equal(selectMonthly(MO, "1").monthly.month, "202611");
  assert.match(selectMonthly(MO, "199901").error, /找不到/);
  assert.match(selectMonthly({}).error, /沒有已出刊/);
  assert.match(selectMonthly(null).error, /沒有已出刊/);
});

test("runMonthly：只寄訂月報的已確認讀者、同 Email 一封、重跑不重複；試寄與 dry-run 不留紀錄", async () => {
  const store = makeStore(PUB), sent = [];
  const mailer = { async send(m) { sent.push(m.to); } }, loadMonthly = async () => MO;
  assert.equal((await runMonthly({ store, mailer, loadMonthly, testTo: "me@example.com" })).test, true);
  await runMonthly({ store, mailer, loadMonthly, dryRun: true });
  assert.deepEqual(sent, ["me@example.com"]); assert.deepEqual(Object.keys(store.campaigns), []);
  const r = await runMonthly({ store, mailer, loadMonthly });
  assert.equal(r.sent, 1); assert.deepEqual(sent.slice(1), ["m1@example.com"]);
  const c = store.campaigns["月報-monthly-202611"];
  assert.equal(c.cadenceKey, "month"); assert.ok(c.finishedAt);
  assert.equal((await runMonthly({ store, mailer, loadMonthly })).sent, 0); assert.equal(sent.length, 2);
});

test("月報自動寄送前置判斷：時段外、出刊超過 7 天、日期在未來、沒有月報都不檢查；送審資料夾決定貼文 id", () => {
  const cand = (at, monthly = MO) => monthlyAutoCandidate({ nowMs: tpe(at), monthly });
  assert.equal(cand("2026-12-04T07:59:00").action, "idle");
  assert.equal(cand("2026-12-04T22:00:00").action, "idle");
  assert.equal(cand("2026-12-12T10:00:00").action, "idle");
  assert.equal(cand("2026-12-03T10:00:00").action, "idle");
  assert.equal(cand("2026-12-04T10:00:00", {}).action, "idle");
  const c = cand("2026-12-11T21:59:00", { latest: { ...ISSUE, folder: "20261205" } });
  assert.equal(c.action, "check"); assert.equal(c.postId, "cs_monthly_20261205"); assert.equal(c.month, "202611");
});

test("月報自動寄送：PilotOne 未發布不寄；發布後寄一次，之後不再寄；時段外不碰 Firestore", async () => {
  let post = { fb: { state: "draft" } }; const sent = [];
  const store = makeStore(() => post), mailer = { async send(m) { sent.push(m.to); } };
  const run = (at) => runMonthlyAuto({ store, mailer, loadMonthly: async () => MO, nowMs: tpe(at) });
  assert.equal((await run("2026-12-04T07:00:00")).action, "idle"); assert.equal(store.reads, 0);
  assert.equal((await run("2026-12-04T15:00:00")).action, "wait"); assert.equal(sent.length, 0);
  post = PUB;
  assert.equal((await run("2026-12-04T15:10:00")).action, "sent"); assert.deepEqual(sent, ["m1@example.com"]);
  assert.equal(store.meta.monthlyAuto.done, true); assert.equal(store.meta.monthlyAuto.month, "202611");
  assert.equal((await run("2026-12-04T15:12:00")).action, "done"); assert.equal(sent.length, 1);
});

test("月報自動寄送：寄信主機失敗最多試 3 次就停；dry-run 不寄不留紀錄；日誌不含讀者 Email", async () => {
  const store = makeStore(PUB); let calls = 0;
  const bad = { async send() { calls++; throw connTimeout(); } };
  for (let i = 0; i < MONTHLY_MAX_TRIES + 2; i++) await runMonthlyAuto({ store, mailer: bad, loadMonthly: async () => MO, nowMs: tpe("2026-12-04T10:00:00") });
  assert.equal(calls, MONTHLY_MAX_TRIES); assert.equal(store.meta.monthlyAuto.done, false);
  const d = makeStore(PUB), sent = [];
  await runMonthlyAuto({ store: d, mailer: { async send(m) { sent.push(m.to); } }, loadMonthly: async () => MO, nowMs: tpe("2026-12-04T10:00:00"), dryRun: true });
  assert.equal(sent.length, 0); assert.deepEqual(d.meta, {}); assert.deepEqual(Object.keys(d.campaigns), []);
  const logs = [], s2 = makeStore(PUB);
  await runMonthlyAuto({ store: s2, mailer: { async send() { throw new Error("550 m1@example.com rejected"); } }, loadMonthly: async () => MO, nowMs: tpe("2026-12-04T10:00:00"), log: maskedLog((x) => logs.push(x)) });
  assert.ok(logs.length && !logs.join("\n").includes("m1@example.com"));
});

test("workflow 與寄送腳本都接上月報", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
  const sp = read(".github/workflows/social-publish.yml");
  assert.match(sp, /weekly_mail_once\(\) \{[\s\S]*monthly-auto\.mjs/); assert.match(sp, /MONTHLY_AUTO: \$\{\{ vars\.MONTHLY_AUTO \}\}/);
  assert.match(read("scripts/mail/send-issue.mjs"), /kind === "月報" \? await runMonthly/);
  const auto = read("scripts/mail/monthly-auto.mjs");
  assert.match(auto, /maskedLog\(console\.log\)/); assert.match(auto, /MONTHLY_AUTO/);
});
