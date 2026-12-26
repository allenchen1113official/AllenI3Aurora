/* 週報 · 台股大戶籌碼週報／月報 · 極光月報・營收三升選股 的信件、收件人與自動寄送。
   node --test scripts/mail/series.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SERIES, selectSeries, runSeries, runSeriesAuto, seriesAutoCandidate, SERIES_MAX_TRIES } from "./series.mjs";
import { whaleMail, revenue3upMail, cadenceLabel, normalizeWeekly, normalizeMonthly } from "./template.mjs";
import { topicTargets } from "./core.mjs";
import { runWeekly } from "./core.mjs";
import { runMonthly } from "./monthly.mjs";

const tpe = (s) => Date.parse(s + "+08:00");
const WHALE = { folder: "20261219", title: "台股大戶籌碼週報｜7 檔大戶加碼 <b>", headline: "7 檔大戶加碼 <b>", desc: "上市 4 檔、上櫃 3 檔", summary: "x", meta: "2026.12.19（六）", image: "https://raw.githubusercontent.com/x/y/content/a.jpg" };
const WF = { items: [], whales: [WHALE, { ...WHALE, folder: "20261212", headline: "上週" }] };
const PICK = { code: "2471", name: "資通", industry: "資訊服務業", close: 95.2, mom: 1.14, yoy: 1.83, cumYoy: 6.35, eps: 1.48, gm: 55.88, gmPrev: 44.74, om: 28.46, omPrev: 19.81, nm: 26.99, nmPrev: 21.58 };
const REV = { month: "202611", label: "2026 年 11 月營收", runDate: "20261220", folder: "20261220", dateLabel: "2026/12/20（日）",
  funnel: { universe: 1990, rev3: 711, margin3: 245, eps: 219, volume: 96, ma: 1 }, criteria: ["營收三升"], picks: [PICK], watch: [{ ...PICK, code: "3044", name: "健鼎" }],
  fbCard: "javascript:alert(1)" };
const RF = { latest: REV, history: [REV, { ...REV, month: "202610", runDate: "20261120", folder: "20261120" }] };

const SUBS = [
  { token: "a", email: "legacy@example.com", status: "confirmed", cadence: { week: true, month: true } },              // 舊訂閱：全收
  { token: "b", email: "aurora@example.com", status: "confirmed", cadence: { week: true, month: true }, weekly: { aurora: true, whale: false }, monthly: { aurora: true, rev3: false } },
  { token: "c", email: "stock@example.com", status: "confirmed", cadence: { week: true, month: true }, weekly: { aurora: false, whale: true }, monthly: { aurora: false, rev3: true } },
  { token: "d", email: "day@example.com", status: "confirmed", cadence: { day: true }, weekly: { whale: true }, monthly: { rev3: true } },  // 沒開週報／月報
  { token: "e", email: "p@example.com", status: "pending", cadence: { week: true, month: true } },
];
function makeStore(post, subs = SUBS) {
  const st = { campaigns: {}, meta: {} };
  st.listByField = async (f, v) => subs.filter((r) => r[f] === v);
  st.getCampaign = async (id) => st.campaigns[id] || null;
  st.setCampaign = async (id, d) => { st.campaigns[id] = { ...(st.campaigns[id] || {}), ...d }; };
  st.getMeta = async () => st.meta;
  st.setMeta = async (p) => { st.meta = { ...st.meta, ...p }; };
  st.getSocialPost = async (id) => (typeof post === "function" ? post(id) : post);
  return st;
}
const PUB = { fb: { state: "published" } };

test("週報／月報主題：舊訂閱全收；cadenceLabel 只在部分勾選時列出項目", () => {
  assert.deepEqual(normalizeWeekly(undefined), { aurora: true, whale: true });
  assert.deepEqual(normalizeMonthly({ rev3: true }), { aurora: false, rev3: true });
  assert.equal(cadenceLabel({ week: true, month: true }), "週報、月報");
  assert.equal(cadenceLabel({ week: true, month: true }, null, { whale: true }, { aurora: true }), "週報（台股大戶籌碼週報）、月報（艾倫極光月報）");
});

test("topicTargets：先看節奏再看項目，沒開週報的人不會因勾了 whale 收到", () => {
  const em = (l) => l.map((r) => r.email).sort();
  assert.deepEqual(em(topicTargets(SUBS, "週報", "whale")), ["legacy@example.com", "stock@example.com"]);
  assert.deepEqual(em(topicTargets(SUBS, "週報", "aurora")), ["aurora@example.com", "legacy@example.com"]);
  assert.deepEqual(em(topicTargets(SUBS, "月報", "rev3")), ["legacy@example.com", "stock@example.com"]);
});

test("艾倫極光週報／月報只寄給勾了 aurora 的讀者", async () => {
  const sent = [], mailer = { async send(m) { sent.push(m.to); } };
  const wk = { latest: { no: 4, runDate: "20261220", headline: "h", theme: "AI", news: [] } };
  await runWeekly({ store: makeStore(PUB), mailer, loadWeekly: async () => wk });
  assert.deepEqual(sent.sort(), ["aurora@example.com", "legacy@example.com"]);
  sent.length = 0;
  const mo = { latest: { no: 1, month: "202611", runDate: "20261201", label: "11 月號", headline: "h" } };
  await runMonthly({ store: makeStore(PUB), mailer, loadMonthly: async () => mo });
  assert.deepEqual(sent.sort(), ["aurora@example.com", "legacy@example.com"]);
});

test("大戶籌碼週報信件：主旨、圖卡、跳脫、非投資建議與管理連結", () => {
  const m = whaleMail(WHALE, "TOK");
  assert.equal(m.subject, "台股大戶籌碼週報 2026/12/19｜7 檔大戶加碼 <b>");
  assert.ok(m.html.includes("manage.html?t=TOK") && m.html.includes(WHALE.image) && !m.html.includes("<b>"));
  assert.ok(m.html.includes("非投資建議") && m.text.includes("非投資建議") && m.text.includes("上市 4 檔"));
});

test("營收三升選股信件：入選與觀察名單、漏斗、只接受 http(s) 圖片", () => {
  const m = revenue3upMail(REV, "TOK");
  assert.equal(m.subject, "極光月報・營收三升選股｜2026 年 11 月營收：1 檔入選");
  for (const s of ["2471 資通", "3044 健鼎", "月增 +1.14%", "1990", "revenue3up.html?m=202611", "非投資建議"]) assert.ok(m.html.includes(s) && m.text.includes(s) || m.html.includes(s), s);
  assert.ok(!m.html.includes("javascript:"));
  assert.ok(revenue3upMail({ ...REV, picks: [] }, "T").html.includes("本期沒有同時符合"));
});

test("selectSeries：留空取最新、可指定期別、找不到回報錯誤", () => {
  assert.equal(selectSeries(SERIES.whale, WF).issue.folder, "20261219");
  assert.equal(selectSeries(SERIES.whale, WF, "20261212").issue.headline, "上週");
  assert.equal(selectSeries(SERIES.rev3, RF).issue.month, "202611");
  assert.equal(selectSeries(SERIES.rev3, RF, "202610").issue.runDate, "20261120");
  assert.equal(SERIES.rev3.list(RF).length, 2, "latest 與 history[0] 同一期不重複");
  assert.match(selectSeries(SERIES.rev3, RF, "199901").error, /找不到/);
  assert.match(selectSeries(SERIES.whale, null).error, /沒有已出刊/);
});

test("runSeries：只寄勾選者、重跑不重複、試寄與 dry-run 不留紀錄", async () => {
  const store = makeStore(PUB), sent = [], mailer = { async send(m) { sent.push(m.to); } };
  const r = await runSeries({ def: SERIES.whale, store, mailer, load: async () => WF });
  assert.equal(r.sent, 2); assert.ok(r.done);
  assert.deepEqual(store.campaigns["週報-whale-20261219"].sentTo.sort(), ["legacy@example.com", "stock@example.com"]);
  assert.equal((await runSeries({ def: SERIES.whale, store, mailer, load: async () => WF })).sent, 0);
  const s2 = makeStore(PUB);
  await runSeries({ def: SERIES.rev3, store: s2, mailer, load: async () => RF, testTo: "me@example.com" });
  await runSeries({ def: SERIES.rev3, store: s2, mailer, load: async () => RF, dryRun: true });
  assert.deepEqual(s2.campaigns, {});
});

test("seriesAutoCandidate／runSeriesAuto：時段、期限、PilotOne 發布才寄、每期一次", async () => {
  assert.equal(seriesAutoCandidate({ def: SERIES.whale, nowMs: tpe("2026-12-20T07:59:00"), data: WF }).reason, "時段外");
  assert.equal(seriesAutoCandidate({ def: SERIES.whale, nowMs: tpe("2026-12-23T09:00:00"), data: WF }).action, "idle");   // 4 天
  const c = seriesAutoCandidate({ def: SERIES.rev3, nowMs: tpe("2026-12-21T09:00:00"), data: RF });
  assert.equal(c.action, "check"); assert.equal(c.postId, "cs_revenue3up_20261220");
  assert.equal(seriesAutoCandidate({ def: SERIES.whale, nowMs: tpe("2026-12-21T09:00:00"), data: WF }).postId, "cs_tw-whale-weekly_20261219");

  const now = tpe("2026-12-21T09:00:00"), sent = [], mailer = { async send(m) { sent.push(m.to); } };
  const wait = makeStore({ fb: { state: "pending" } });
  assert.equal((await runSeriesAuto({ def: SERIES.rev3, store: wait, mailer, load: async () => RF, nowMs: now })).action, "wait");
  const store = makeStore(PUB);
  assert.equal((await runSeriesAuto({ def: SERIES.rev3, store, mailer, load: async () => RF, nowMs: now })).action, "sent");
  assert.equal(store.meta.rev3Auto.id, "202611"); assert.ok(store.meta.rev3Auto.done);
  assert.equal((await runSeriesAuto({ def: SERIES.rev3, store, mailer, load: async () => RF, nowMs: now })).action, "done");
  assert.deepEqual(sent.sort(), ["legacy@example.com", "stock@example.com"]);

  const bad = makeStore(PUB), boom = { async send() { throw new Error("550 rejected"); } };
  for (let i = 0; i < SERIES_MAX_TRIES; i++) await runSeriesAuto({ def: SERIES.whale, store: bad, mailer: boom, load: async () => WF, nowMs: now });
  assert.equal(bad.meta.whaleAuto.tries, SERIES_MAX_TRIES);
  assert.equal((await runSeriesAuto({ def: SERIES.whale, store: bad, mailer: boom, load: async () => WF, nowMs: now })).action, "done");
});
