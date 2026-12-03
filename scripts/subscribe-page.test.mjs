// 訂閱頁的資料層：凡是載入 Subscribe.jsx 的入口頁，都必須載入 subscriber-data.js。
// 少了它 window.AURORA_SUB 不存在，訂閱頁會顯示「訂閱服務尚未啟用」且無法送出
// （2026-12-03：ui_kits/aurora/index.html 漏載，從該網址進站就會出現）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRIES = [
  ...readdirSync(ROOT).filter((f) => f.endsWith(".html")),
  ...readdirSync(join(ROOT, "ui_kits/aurora")).filter((f) => f.endsWith(".html")).map((f) => "ui_kits/aurora/" + f),
];
const srcs = (html) => [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
const idx = (list, name) => list.findIndex((s) => s.split("?")[0].endsWith(name));

test("載入 Subscribe.jsx 的入口頁都載入訂閱資料層，且順序正確", () => {
  const pages = ENTRIES.filter((p) => idx(srcs(readFileSync(join(ROOT, p), "utf8")), "Subscribe.jsx") >= 0);
  assert.ok(pages.includes("index.html") && pages.includes("ui_kits/aurora/index.html"), "兩個入口頁都應在檢查範圍內");
  for (const p of pages) {
    const list = srcs(readFileSync(join(ROOT, p), "utf8"));
    const sub = idx(list, "subscriber-data.js");
    assert.ok(sub >= 0, `${p} 沒有載入 subscriber-data.js`);
    assert.ok(idx(list, "firebase-firestore-compat.js") >= 0 && idx(list, "firebase-firestore-compat.js") < sub, `${p}：Firestore SDK 須在 subscriber-data.js 之前`);
    assert.ok(idx(list, "firebase-config.js") >= 0 && idx(list, "firebase-config.js") < sub, `${p}：firebase-config.js 須在 subscriber-data.js 之前`);
    assert.ok(sub < idx(list, "Subscribe.jsx"), `${p}：subscriber-data.js 須在 Subscribe.jsx 之前`);
  }
});

test("firebase-config.js 已填入專案設定（空白時訂閱頁會顯示尚未啟用）", () => {
  const window = {};
  new Function("window", readFileSync(join(ROOT, "firebase-config.js"), "utf8"))(window);
  assert.ok(window.FIREBASE_CONFIG.apiKey && window.FIREBASE_CONFIG.projectId);
});
