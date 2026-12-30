// 贊助連結 Buy Me a Coffee：三處網址一致、獨立頁面都有載入頁尾腳本、信件只在訂閱後的信出現。
// 執行：node --test scripts/support-link.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SUPPORT_URL, SUPPORT_ICON, SITE, confirmMail, welcomeMail, duplicateMail, issueMail, digestMail } from "./mail/template.mjs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const urlIn = (src) => (src.match(/SUPPORT_URL = "([^"]+)"/) || [])[1];
const PAGES = ["daily", "weekly", "monthly", "revenue3up", "noon", "prebrief", "heatmap", "stockradar", "dailypick", "podcast", "vlog", "ytnotes", "sunzi-cards", "tennovaq", "atomic-habits", "naval-almanack", "whale", "industryflow", "mabreakout", "products"];

test("網址為 https 的 buymeacoffee.com 個人頁，三處一致", () => {
  assert.match(SUPPORT_URL, /^https:\/\/buymeacoffee\.com\/[A-Za-z0-9_.-]+$/);
  assert.equal(urlIn(read("ui_kits/aurora/kit.jsx")), SUPPORT_URL);
  assert.equal(urlIn(read("support-link.js")), SUPPORT_URL);
});

test("獨立頁面都載入 support-link.js（各一次）", () => {
  for (const p of PAGES) {
    const n = (read(p + ".html").match(/\/AllenI3Aurora\/support-link\.js/g) || []).length;
    assert.equal(n, 1, p + ".html");
  }
});

test("頁尾腳本：新分頁＋noopener noreferrer、不用 innerHTML", () => {
  const js = read("support-link.js");
  assert.ok(js.includes('a.target = "_blank"') && js.includes('a.rel = "noopener noreferrer"'));
  assert.ok(!/\binnerHTML\s*=|insertAdjacentHTML/.test(js));
});

test("頁尾腳本在假 DOM 上只掛一次，連結正確", async () => {
  const made = [];
  const el = (tag) => ({ tag, style: {}, children: [], attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, appendChild(c) { this.children.push(c); } });
  const wrap = el("div");
  const doc = { readyState: "complete", getElementById: (id) => made.find((x) => x.id === id) || null, querySelector: () => wrap, body: el("body"),
    createElement: (t) => { const e = el(t); made.push(e); return e; }, addEventListener() {} };
  const run = new Function("window", "document", read("support-link.js"));
  const win = {};
  run(win, doc); run(win, doc);
  assert.equal(wrap.children.length, 1);
  const a = wrap.children[0].children.find((c) => c.tag === "a");
  assert.equal(a.href, SUPPORT_URL);
  assert.equal(win.SUPPORT_URL, SUPPORT_URL);
  const img = a.children.find((c) => c.tag === "img");
  assert.equal(img && img.src, "/AllenI3Aurora/assets/bmc-cup.svg");
});

test("信件：歡迎信／各期電子報／今日關注動態有贊助連結（HTML 與純文字），確認信與已在名單通知沒有", () => {
  const rec = { token: "tok_x", email: "reader@example.com", cadence: "weekly" };
  const yes = [
    welcomeMail(rec),
    issueMail({ kind: "週報", no: "27", date: "2026.10.17", title: "測試" }, [{ t: "lead", text: "內文" }], "tok_x"),
    digestMail([{ label: "艾倫極光日報", date: "2026.12.02", title: "標題", summary: "摘要", link: "https://example.com/" }], "tok_x", "20261202"),
  ];
  for (const m of yes) { assert.ok(m.html.includes(SUPPORT_URL)); assert.ok(m.text.includes(SUPPORT_URL)); assert.ok(m.html.includes(SUPPORT_ICON)); assert.ok(!m.html.includes("☕ 請艾倫")); }
  for (const m of [confirmMail(rec), duplicateMail(rec, "tok_y")]) { assert.ok(!m.html.includes("buymeacoffee")); assert.ok(!m.text.includes("buymeacoffee")); }
});

test("品牌咖啡杯 icon：首頁 AuroraCoffeeIcon、assets/bmc-cup.svg 同款，信件用同站 PNG", () => {
  const CUP = "M9 20h28v11a12 12 0 0 1-12 12h-4A12 12 0 0 1 9 31z";
  const HEART = "M28.5 11.6c-1.3-1.4-3.3-.2-2.6 1.5.4 1 2.6 2.6 2.6 2.6s2.2-1.6 2.6-2.6c.7-1.7-1.3-2.9-2.6-1.5z";
  for (const f of ["ui_kits/aurora/kit.jsx", "assets/bmc-cup.svg"]) { assert.ok(read(f).includes(CUP), f); assert.ok(read(f).includes(HEART), f); }
  assert.equal(SUPPORT_ICON, SITE + "assets/bmc-cup.png");
  const png = readFileSync(new URL("assets/bmc-cup.png", root));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
});
