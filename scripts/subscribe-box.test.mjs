/* 文章頁訂閱框：node --test scripts/subscribe-box.test.mjs（不連外部服務） */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const w = { crypto: globalThis.crypto };
new Function("window", "location", "document", read("subscribe-box.js"))(w, { pathname: "/AllenI3Aurora/" }, {});
new Function("window", "location", read("subscriber-data.js"))(w, { hostname: "x", pathname: "/", origin: "" });
const { PLANS, INTERESTS, pageOf, choice } = w.AURORA_SUBBOX, SUB = w.AURORA_SUB;
const DEFS = { day: SUB.DAILY_TOPICS, week: SUB.WEEKLY_TOPICS, month: SUB.MONTHLY_TOPICS };

test("每個欄目的主題 key 都存在，且頁面有載入一次", () => {
  for (const [page, [c, k]] of Object.entries(PLANS)) {
    assert.ok(DEFS[c].some((t) => t.k === k), page);
    assert.equal(read(page + ".html").split("/AllenI3Aurora/subscribe-box.js").length, 2, page + ".html");
  }
  for (const d of readdirSync(new URL("../issues/", import.meta.url))) assert.ok(PLANS[d], "issues/" + d);
});

test("來源標記：欄目頁、單期頁、其他頁", () => {
  assert.equal(pageOf("/AllenI3Aurora/weekly.html").source, "page:weekly");
  assert.equal(pageOf("/AllenI3Aurora/issues/dailypick/20261229-2330.html").source, "issue:dailypick/20261229-2330");
  for (const p of ["/AllenI3Aurora/", "/AllenI3Aurora/confirm.html", "/AllenI3Aurora/constructor.html"]) assert.equal(pageOf(p), null);
});

test("只訂閱該欄目；加選週報；未開的節奏不留空白清單", () => {
  const a = choice(SUB, PLANS.noon, false, null);
  assert.deepEqual(a.cadence, { day: true, week: false, month: false });
  assert.deepEqual(Object.keys(a.daily).filter((k) => a.daily[k]), ["noon"]);
  assert.equal(a.weekly, undefined);
  const b = choice(SUB, PLANS.noon, true, null);
  assert.deepEqual(b.weekly, { aurora: true, whale: false });
});

test("尚未確認的訂閱：合併先前的選擇，不覆蓋", () => {
  const prev = { cadence: { day: true, week: true, month: false }, daily: { noon: true }, weekly: undefined };
  const c = choice(SUB, PLANS.heatmap, false, prev);
  assert.ok(c.daily.noon && c.daily.heatmap && !c.daily.pick);
  assert.deepEqual(c.weekly, { aurora: true, whale: true }); // 舊資料沒有此欄位＝全收
});

test("不使用 innerHTML", () => assert.ok(!/innerHTML\s*=|insertAdjacentHTML/.test(read("subscribe-box.js"))));

test("產品候補：頁面按鈕的項目都在選單裡，來源不超過 40 字", () => {
  const keys = INTERESTS.map((x) => x[0]), used = [...read("products.html").matchAll(/data-interest="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...used].sort(), [...keys].sort());
  for (const k of keys) assert.ok((pageOf("/AllenI3Aurora/products.html").source + "/" + k).length <= 40);
});
