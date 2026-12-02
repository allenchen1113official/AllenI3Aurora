/* SMTP 介接與「寄信主機層級失敗」的處理。node --test scripts/mail/smtp.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { smtpPlan, smtpProblems, createSmtpMailer, isConnectPhaseError } from "./adapters.mjs";
import { runTransactional, isTransportError, MAX_RETRIES } from "./core.mjs";

const envOf = (o) => (k) => (String(o[k] || "").trim() || null);
const connTimeout = () => Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT", command: "CONN" });

/** 假 nodemailer：okPorts 以外的埠一律連線逾時。 */
function fakeNodemailer({ okPorts = [587], sendError = null } = {}) {
  const made = [], sent = [];
  return {
    made, sent,
    createTransport(opt) {
      made.push(opt);
      const guard = () => { if (!okPorts.includes(opt.port)) throw connTimeout(); };
      return {
        async sendMail(m) { guard(); if (sendError) throw sendError; sent.push({ port: opt.port, ...m }); },
        async verify() { guard(); return true; },
      };
    },
  };
}
const mailerWith = (nm, e, logs = []) => createSmtpMailer({ loadNodemailer: async () => nm, get: envOf(e), log: (x) => logs.push(x) });
const BASE = { SMTP_HOST: "smtp.example.com", SMTP_USER: "u@example.com", SMTP_PASS: "abcd efgh ijkl mnop", MAIL_FROM: "A <a@example.com>" };

test("smtpPlan：清掉貼錯的主機格式、埠號無效退回 587、其餘標準埠當備援", () => {
  assert.deepEqual(smtpPlan(envOf({ SMTP_HOST: " smtp://smtp.example.com:465/ " })), { host: "smtp.example.com", ports: [465, 587, 2525] });
  assert.deepEqual(smtpPlan(envOf({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "abc" })).ports, [587, 465, 2525]);
  assert.deepEqual(smtpPlan(envOf({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "25" })).ports, [25, 587, 465, 2525]);
  assert.deepEqual(smtpPlan(envOf({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "587" })).ports, [587, 465, 2525]);
});

test("smtpProblems：指出 25 埠、夾帶協定、Email 當主機；訊息不含機密值", () => {
  const p = smtpProblems(envOf({ SMTP_HOST: "smtp://secret-host.example.com", SMTP_PORT: "25", SMTP_USER: "u" }));
  assert.ok(p.some((x) => x.includes("25")) && p.some((x) => x.includes("通訊協定")));
  assert.ok(!p.join("").includes("secret-host"));
  assert.ok(smtpProblems(envOf({ SMTP_HOST: "me@gmail.com" })).some((x) => x.includes("Email")));
  assert.deepEqual(smtpProblems(envOf({ ...BASE, SMTP_PORT: "587" })), []);
});

test("寄信：設定的埠連不上 → 自動改用可連上的標準埠，之後固定用它，並警告一次", async () => {
  const nm = fakeNodemailer({ okPorts: [465] }); const logs = [];
  const m = mailerWith(nm, { ...BASE, SMTP_PORT: "25" }, logs);
  await m.send({ to: "x@example.com", subject: "s", html: "h", text: "t" });
  await m.send({ to: "y@example.com", subject: "s", html: "h", text: "t" });
  assert.deepEqual(nm.sent.map((x) => x.port), [465, 465]);
  assert.equal(nm.made.find((o) => o.port === 465).secure, true);
  assert.equal(nm.made.find((o) => o.port === 587).secure, false);
  assert.equal(logs.filter((x) => x.includes("SMTP_PORT")).length, 1);
  assert.ok(nm.made.every((o) => o.connectionTimeout <= 20000 && o.auth.pass === "abcdefghijklmnop"), "逾時要短、應用程式密碼去空白");
});

test("寄信：所有埠都連不上 → 丟出原始的連線錯誤；信已交出後的錯誤不換埠重送", async () => {
  await assert.rejects(mailerWith(fakeNodemailer({ okPorts: [] }), BASE).send({ to: "x@example.com" }), /Connection timeout/);
  const rcpt = Object.assign(new Error("550 mailbox unavailable"), { code: "EENVELOPE", command: "RCPT TO" });
  const nm = fakeNodemailer({ okPorts: [587, 465, 2525], sendError: rcpt });
  await assert.rejects(mailerWith(nm, BASE).send({ to: "x@example.com" }), /550/);
  assert.equal(nm.made.length, 1, "只試了設定的埠");
  assert.equal(isConnectPhaseError(rcpt), false);
  assert.equal(isTransportError(rcpt), false);
});

test("verify：回報是否靠改埠才成功", async () => {
  assert.deepEqual(await mailerWith(fakeNodemailer({ okPorts: [587] }), BASE).verify(), { fallback: false });
  assert.deepEqual(await mailerWith(fakeNodemailer({ okPorts: [465] }), BASE).verify(), { fallback: true });
});

/* ---------- 佇列：主機層級失敗 ---------- */
function makeStore(rows) {
  const db = new Map(rows.map((r) => [r.token, { ...r }]));
  return {
    db,
    async listByField(f, v) { return [...db.values()].filter((r) => r[f] === v).map((r) => ({ ...r })); },
    async update(t, p) { db.set(t, { ...db.get(t), ...p }); },
  };
}
const row = (token, email, extra = {}) => ({ token, email, status: "pending", mailState: "need_confirm", cadence: { day: true, week: true, month: false }, createdAt: `2026-12-01T00:00:0${token.length}Z`, ...extra });

test("寄信主機連不上：不扣收件人重試次數、不標 failed、本輪中止並回報 transportError", async () => {
  const store = makeStore([row("a", "a@example.com"), row("bb", "b@example.com"), row("ccc", "c@example.com", { status: "confirmed", mailState: "need_welcome" })]);
  let calls = 0;
  const mailer = { async send() { calls++; throw connTimeout(); } };
  for (let i = 0; i < MAX_RETRIES + 2; i++) {
    const r = await runTransactional({ store, mailer });
    assert.equal(r.failed, 1); assert.match(r.transportError, /Connection timeout/);
  }
  assert.equal(calls, MAX_RETRIES + 2, "每輪只試一封就中止");
  assert.equal(store.db.get("a").mailState, "need_confirm");
  assert.ok(!store.db.get("a").retries);
  assert.equal(store.db.get("ccc").mailState, "need_welcome");
});

test("收件人層級的失敗仍累計 3 次後標 failed，且不會被復原機制撈回", async () => {
  const store = makeStore([row("a", "a@example.com")]);
  const mailer = { async send() { throw Object.assign(new Error("550 mailbox unavailable"), { code: "EENVELOPE" }); } };
  for (let i = 0; i < MAX_RETRIES + 1; i++) await runTransactional({ store, mailer });
  assert.equal(store.db.get("a").mailState, "failed");
  assert.equal(store.db.get("a").retries, MAX_RETRIES);
});

test("復原：先前因連線逾時被標 failed 的待確認／待歡迎紀錄重新排入並寄出；其他 failed 不動", async () => {
  const store = makeStore([
    row("a", "a@example.com", { mailState: "failed", retries: 3, lastError: "Connection timeout" }),
    row("bb", "b@example.com", { status: "confirmed", mailState: "failed", retries: 3, lastError: "Connection timeout" }),
    row("ccc", "c@example.com", { mailState: "failed", retries: 3, lastError: "550 mailbox unavailable" }),
    row("dddd", "d@example.com", { status: "unsubscribed", mailState: "failed", lastError: "Connection timeout" }),
    row("eeeee", "e@example.com", { status: "confirmed", mailState: "failed", lastError: "Connection timeout", welcomeSentAt: "2026-12-01T00:00:00Z" }),
  ]);
  const sent = [];
  const r = await runTransactional({ store, mailer: { async send(m) { sent.push(m.to); } } });
  assert.equal(r.requeued, 2);
  assert.deepEqual(sent.sort(), ["a@example.com", "b@example.com"]);
  assert.equal(store.db.get("a").mailState, "idle"); assert.ok(store.db.get("a").confirmSentAt);
  assert.equal(store.db.get("bb").mailState, "idle"); assert.ok(store.db.get("bb").welcomeSentAt);
  for (const t of ["ccc", "dddd", "eeeee"]) assert.equal(store.db.get(t).mailState, "failed");
  // dry-run 不復原
  const s2 = makeStore([row("a", "a@example.com", { mailState: "failed", lastError: "Connection timeout" })]);
  await runTransactional({ store: s2, mailer: { async send() {} }, dryRun: true });
  assert.equal(s2.db.get("a").mailState, "failed");
});

test("workflow：常駐輪詢會處理確認信佇列；subscriber-mail.yml 有診斷模式且固定套件版本", () => {
  const sp = readFileSync(new URL("../../.github/workflows/social-publish.yml", import.meta.url), "utf8");
  assert.match(sp, /submail_once\(\) \{[\s\S]*send-transactional\.mjs/);
  assert.match(sp, /submail_once\n\s+digest_once\n\s+\(\( \$\(date/);
  const sm = readFileSync(new URL("../../.github/workflows/subscriber-mail.yml", import.meta.url), "utf8");
  assert.match(sm, /diagnose:/); assert.match(sm, /smtp-check\.mjs/); assert.match(sm, /nodemailer@6/);
});

/* ---------- 週報＝艾倫極光週報（data/weekly.json） ---------- */
import { runWeekly, selectWeekly } from "./core.mjs";
import { weeklyMail } from "./template.mjs";
const WEEKLY = JSON.parse(readFileSync(new URL("../../data/weekly.json", import.meta.url), "utf8"));
const wkStore = (subs) => {
  const campaigns = {};
  return { campaigns, async listByField(f, v) { return subs.filter((r) => r[f] === v); }, async getCampaign(id) { return campaigns[id] || null; }, async setCampaign(id, d) { campaigns[id] = { ...(campaigns[id] || {}), ...d }; } };
};
const WSUBS = [
  { token: "t1", email: "w1@example.com", status: "confirmed", cadence: { week: true }, confirmedAt: "2026-11-01T00:00:00Z" },
  { token: "t2", email: "d@example.com", status: "confirmed", cadence: { day: true }, confirmedAt: "2026-11-01T00:00:00Z" },
  { token: "t3", email: "w1@example.com", status: "confirmed", cadence: { week: true }, confirmedAt: "2026-11-02T00:00:00Z" },
  { token: "t4", email: "p@example.com", status: "pending", cadence: { week: true } },
];

test("週報信件：實際 data/weekly.json 可產出主旨／內文／各自的管理連結；來源只接受 http(s)", () => {
  const wk = selectWeekly(WEEKLY).weekly;
  const m = weeklyMail(wk, "TOK");
  assert.match(m.subject, /^艾倫極光週報 第 \d+ 週｜/);
  assert.ok(m.html.includes("manage.html?t=TOK") && m.html.includes(`weekly.html?wk=${wk.runDate}`));
  for (const n of wk.news.slice(0, 3)) assert.ok(m.html.includes(n.title.replace(/&/g, "&amp;")) || m.text.includes(n.title));
  assert.ok(!/var\(--/.test(m.html), "信件不可用 CSS 變數");
  const bad = weeklyMail({ ...wk, news: [{ title: "<x>", why: "y", source: "javascript:alert(1)" }] }, "T");
  assert.ok(!bad.html.includes("javascript:") && !bad.html.includes("<x>"));
});

test("selectWeekly：留空取最新；可用期別日期或第幾週；找不到回報錯誤", () => {
  const l = WEEKLY.latest;
  assert.equal(selectWeekly(WEEKLY).weekly.runDate, l.runDate);
  assert.equal(selectWeekly(WEEKLY, `weekly-${l.runDate}`).weekly.runDate, l.runDate);
  assert.equal(selectWeekly(WEEKLY, String(l.no)).weekly.runDate, l.runDate);
  assert.match(selectWeekly(WEEKLY, "19990101").error, /找不到/);
  assert.match(selectWeekly({}).error, /沒有已出刊/);
});

test("runWeekly：只寄訂週報的已確認讀者、同 Email 一封、重跑不重複；試寄與 dry-run 不留紀錄", async () => {
  const store = wkStore(WSUBS); const sent = [];
  const mailer = { async send(m) { sent.push(m); } };
  const loadWeekly = async () => WEEKLY;
  const t = await runWeekly({ store, mailer, loadWeekly, testTo: "me@example.com" });
  assert.ok(t.test); assert.deepEqual(Object.keys(store.campaigns), []);
  await runWeekly({ store, mailer, loadWeekly, dryRun: true });
  assert.equal(sent.length, 1); assert.deepEqual(Object.keys(store.campaigns), []);
  const r = await runWeekly({ store, mailer, loadWeekly });
  assert.equal(r.sent, 1); assert.equal(sent[1].to, "w1@example.com");
  assert.ok(sent[1].headers["List-Unsubscribe"].includes("t1"));
  const id = `週報-weekly-${WEEKLY.latest.runDate}`;
  assert.deepEqual(store.campaigns[id].sentTo, ["w1@example.com"]); assert.ok(store.campaigns[id].finishedAt);
  const again = await runWeekly({ store, mailer, loadWeekly });
  assert.equal(again.sent, 0); assert.equal(sent.length, 2);
});

test("訂閱頁與偏好中心的週報說明與實際出刊日一致（每週六）", () => {
  for (const f of ["../../ui_kits/aurora/Subscribe.jsx", "../../manage.html"]) {
    const s = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.ok(!s.includes("每週一 09:00"), f); assert.ok(s.includes("每週六"), f);
  }
});
