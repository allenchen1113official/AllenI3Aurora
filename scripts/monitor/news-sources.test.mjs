/* 排程新聞來源（scripts/monitor/news-sources.mjs）行為測試，以及後台寫入 payload 與
   firebase/firestore.rules 白名單、data/news-sources.json 種子檔的靜態比對（2026-12-18）。
   執行：node --test scripts/monitor/news-sources.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as ns from "./news-sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const seed = JSON.parse(readFileSync(join(ROOT, ns.DATA_FILE), "utf8"));
/* 行為測試用的固定副本：所有來源一律啟用。data/news-sources.json 會隨後台開關同步變動
   （例如 2026-12-18 停用 reddit、dcard-stock），不能讓使用者在後台關一個來源就讓排程監控的測試失敗。 */
const allOn = JSON.parse(JSON.stringify(seed));
for (const s of allOn.schedules) for (const x of s.sources) x.enabled = true;

test("種子檔：正規化後不變、id 唯一、網址合法", () => {
  assert.equal(ns.toFileJson(seed), readFileSync(join(ROOT, ns.DATA_FILE), "utf8"));
  const ids = seed.schedules.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of seed.schedules) {
    const sid = s.sources.map((x) => x.id);
    assert.equal(new Set(sid).size, sid.length, `${s.id} 來源 id 重複`);
    for (const x of s.sources) assert.ok(ns.validUrl(x.url), `${s.id}/${x.id} 網址不合法`);
  }
  assert.ok(seed.schedules.find((s) => s.id === "noon").sources.some((x) => x.url === "https://news.ycombinator.com/news"));
});

test("正規化：截斷長度、丟掉不合法網址、補 id、停用旗標", () => {
  const c = ns.normalizeConfig({ schedules: [
    { name: "午報", sources: [{ name: "A", url: "javascript:alert(1)" }, { name: "B", url: "https://x.com/a", enabled: false }, { name: "" }, { id: "dup", name: "C" }, { id: "dup", name: "D" }] },
    { name: "午報二" },
  ] });
  const s = c.schedules[0];
  assert.equal(s.id, "sched");
  assert.equal(c.schedules[1].id, "sched-2");
  assert.equal(s.sources.length, 4);
  assert.equal(s.sources[0].url, "");
  assert.equal(s.sources[1].enabled, false);
  assert.equal(s.sources[1].id, "x-com-a");
  assert.deepEqual(s.sources.slice(2).map((x) => x.id), ["dup", "dup-2"]);
  assert.equal(ns.normalizeConfig({ schedules: [{ name: "x".repeat(200) }] }).schedules[0].name.length, ns.LIMITS.name);
});

test("驗證：名稱必填、網址須 http(s) 或空白", () => {
  assert.equal(ns.validateSource({ name: "HN", url: "https://news.ycombinator.com/news" }), "");
  assert.equal(ns.validateSource({ name: "搜尋", url: "" }), "");
  assert.match(ns.validateSource({ name: "", url: "" }), /名稱/);
  assert.match(ns.validateSource({ name: "x", url: "ftp://a" }), /http/);
  assert.match(ns.validateSchedule({ name: " " }), /排程名稱/);
});

test("CRUD：新增／修改／刪除來源與排程，不改動原物件", () => {
  const base = ns.normalizeConfig(seed);
  const before = JSON.stringify(base);
  const { cfg: a, id } = ns.upsertSource(base, "noon", { name: "Lobsters", url: "https://lobste.rs/" });
  assert.equal(id, "lobste-rs");
  assert.equal(JSON.stringify(base), before);
  assert.ok(a.schedules.find((s) => s.id === "noon").sources.some((x) => x.id === "lobste-rs"));
  const { cfg: b } = ns.upsertSource(a, "noon", { id: "lobste-rs", name: "Lobsters 首頁", url: "https://lobste.rs/", note: "英文" });
  const lob = b.schedules.find((s) => s.id === "noon").sources.find((x) => x.id === "lobste-rs");
  assert.equal(lob.name, "Lobsters 首頁"); assert.equal(lob.note, "英文");
  // 修改時保留盤點紀錄
  const { cfg: c } = ns.upsertSource(b, "noon", { id: "buzzing", name: "Buzzing 總覽（改）" });
  const bz = c.schedules.find((s) => s.id === "noon").sources.find((x) => x.id === "buzzing");
  assert.equal(bz.url, "https://www.buzzing.cc/zh-Hant/"); assert.ok(bz.audit);
  const d = ns.removeSource(c, "noon", "lobste-rs");
  assert.ok(!d.schedules.find((s) => s.id === "noon").sources.some((x) => x.id === "lobste-rs"));
  const { cfg: e, id: sid } = ns.upsertSchedule(d, { name: "Lab 排程", id: "lab", when: "每日 09:00" });
  assert.equal(sid, "lab");
  const { cfg: f } = ns.upsertSchedule(e, { id: "lab", name: "Lab 排程（改）" });
  assert.equal(f.schedules.find((s) => s.id === "lab").when, "每日 09:00");
  assert.ok(!ns.removeSchedule(f, "lab").schedules.some((s) => s.id === "lab"));
  assert.throws(() => ns.upsertSource(base, "nope", { name: "x" }), /找不到排程/);
});

test("同步判斷：只比內容，不看 updatedAt／updatedBy", () => {
  const a = ns.normalizeConfig(seed);
  assert.ok(ns.sameContent(a, { ...a, updatedAt: "2030-01-01T00:00:00Z", updatedBy: "x@y" }));
  assert.ok(!ns.sameContent(a, ns.removeSource(a, "noon", "hn")));
});

test("排程回報：正規化與合併（id／網址／名稱對應、本輪沒回報、清單外來源、退回盤點）", () => {
  const now = Date.parse("2026-12-19T04:00:00Z");
  const rep = ns.normalizeFetchReport({
    schedule: "noon", runAt: "2026-12-19T11:30:00+08:00",
    sources: [
      { id: "hn", result: "success", note: "30 則" },
      { url: "https://www.reddit.com/r/stocks", result: "blocked" },
      { name: "阮一峰網誌", result: "⚠️", at: "2026-12-19T11:31:00+08:00" },
      { name: "Lobsters", url: "https://lobste.rs/", result: "ok" },
    ],
  });
  assert.equal(rep.sources[0].result, "ok");
  assert.equal(rep.sources[1].result, "fail");
  assert.equal(rep.sources[2].result, "partial");
  assert.equal(ns.normalizeFetchReport({ schedule: "noon" }), null);
  const m = ns.mergeStatus(allOn, [rep, { ...rep, runAt: "2026-12-18T03:30:00.000Z", sources: [] }], now);
  const noon = m.find((s) => s.id === "noon");
  assert.equal(noon.report.runAt, "2026-12-19T03:30:00.000Z");
  const row = (id) => noon.rows.find((r) => r.id === id);
  assert.equal(row("hn").latest.result, "ok");
  assert.equal(row("hn").latest.from, "report");
  assert.equal(row("reddit").latest.result, "fail");
  assert.equal(row("ruanyifeng").latest.result, "partial");
  assert.equal(row("dcard-stock").latest.result, "skipped");
  assert.equal(noon.extra.length, 1);
  const pre = m.find((s) => s.id === "prebrief");
  assert.equal(pre.report, null);
  assert.equal(pre.rows.find((r) => r.id === "minkabu").latest.from, "audit");
  const sum = ns.summarize(m);
  assert.equal(sum.total, ns.countSources(allOn));
  assert.ok(sum.fail >= 1 && sum.ok >= 1);
});

test("結果別名", () => {
  assert.equal(ns.normResult("✅"), "ok");
  assert.equal(ns.normResult("🟡"), "assumed");
  assert.equal(ns.normResult("FAILED"), "fail");
  assert.equal(ns.normResult(""), "none");
  assert.equal(ns.normResult("怪值"), "unknown");
});

/* ---------------- 後台 payload ↔ firestore.rules ---------------- */
const rules = readFileSync(join(ROOT, "firebase/firestore.rules"), "utf8");
test("firestore.rules：aurora_news_sources 只允許管理者寫 config、欄位白名單與 payload 一致、不可刪除", () => {
  const fields = new Set([...rules.match(/function newsSourcesFields\(\)\s*\{\s*return \[([^\]]+)\]/s)[1].matchAll(/'([a-zA-Z]+)'/g)].map((x) => x[1]));
  const doc = ns.buildConfigDoc(seed, "allenchen1113.official@gmail.com", Date.parse("2026-12-18T03:00:00Z"));
  assert.deepEqual(Object.keys(doc).sort(), [...fields].sort());
  assert.ok(doc.updatedAt.length <= 40);
  assert.ok(doc.schedules.length <= 40);
  const block = rules.match(/match \/aurora_news_sources\/\{doc\} \{([\s\S]*?)\n    \}/)[1];
  assert.match(block, /allow read: if isOwner\(\);/);
  assert.match(block, /allow create, update: if isOwner\(\) && doc == 'config'/);
  assert.match(block, /updatedBy == request\.auth\.token\.email/);
  assert.doesNotMatch(block, /allow (write|delete)/);
  // Firestore 單一文件上限 1 MiB：種子清單遠低於此
  assert.ok(Buffer.byteLength(JSON.stringify(doc)) < 200 * 1024);
});

test("後台面板：寫入一律經 buildConfigDoc、讀取用 get() 不即時訂閱", () => {
  const jsx = readFileSync(join(ROOT, "admin/news-sources.jsx"), "utf8");
  assert.match(jsx, /ns\.buildConfigDoc\(/);
  assert.match(jsx, /db\.doc\(ns\.CONFIG_DOC\)\.get\(\)/);
  assert.doesNotMatch(jsx, /onSnapshot/);
  for (const p of ["admin/index.html", "admin/monitor/index.html"]) {
    const html = readFileSync(join(ROOT, p), "utf8");
    assert.match(html, /news-sources\.mjs/);
    assert.match(html, /news-sources\.jsx/);
  }
});
