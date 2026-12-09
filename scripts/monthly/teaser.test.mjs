/* 首頁側欄「本月報報」卡（ui_kits/aurora/kit.jsx 的 monthlyTeaser，純函式） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kitSrc = readFileSync(new URL("../../ui_kits/aurora/kit.jsx", import.meta.url), "utf8");
const src = kitSrc.split("/* monthly-teaser:start */")[1].split("/* monthly-teaser:end */")[0];
const monthlyTeaser = new Function(src + "; return monthlyTeaser;")();
const tpe = (s) => Date.parse(s + "+08:00");
const M1 = { no: 1, month: "202611", runDate: "20261204", headline: "11 月標題" };

test("monthlyTeaser：出刊後第 4 天起預告下一期（期別 +1、下個月 1 日 07:00），按鈕連到最新一期", () => {
  const t = monthlyTeaser(M1, tpe("2026-12-09T16:30:00"));
  assert.equal(t.state, "upcoming");
  assert.equal(t.label, "本月報報即將發送");
  assert.equal(t.title, "月報 · 第 2 期");
  assert.equal(t.sub, "01/01（五） 07:00 發送（12 月號）");
  assert.equal(t.cta, "預覽上一期（第 1 期）");
  assert.equal(t.href, "/AllenI3Aurora/monthly.html?m=202611");
});

test("monthlyTeaser：出刊當天起 3 天顯示已出刊，第 4 天起改預告", () => {
  for (const d of ["2026-12-04T09:00:00", "2026-12-06T23:59:00"]) {
    const t = monthlyTeaser(M1, tpe(d));
    assert.equal(t.state, "published", d);
    assert.equal(t.title, "月報 · 第 1 期");
    assert.equal(t.sub, "11 月標題");
    assert.equal(t.cta, "立即閱讀");
  }
  assert.equal(monthlyTeaser(M1, tpe("2026-12-07T00:01:00")).state, "upcoming");
});

test("monthlyTeaser：每月 1 日新一期尚未進站仍預告當天；新一期進站後換成該期；跨年與跳月", () => {
  const M2 = { no: 2, month: "202612", runDate: "20270101", headline: "12 月" };
  assert.equal(monthlyTeaser(M1, tpe("2027-01-01T06:00:00")).sub, "01/01（五） 07:00 發送（12 月號）");
  assert.equal(monthlyTeaser(M2, tpe("2027-01-01T07:05:00")).state, "published");
  const t = monthlyTeaser(M2, tpe("2027-01-05T10:00:00"));
  assert.equal(t.title, "月報 · 第 3 期");
  assert.equal(t.sub, "02/01（一） 07:00 發送（1 月號）");
  assert.equal(monthlyTeaser(M1, tpe("2027-02-10T10:00:00")).title, "月報 · 第 4 期");      // 漏了 12、1 月仍依月份遞增
  assert.equal(monthlyTeaser(M1, Date.parse("2026-12-31T16:30:00Z")).sub, "01/01（五） 07:00 發送（12 月號）"); // 台北 1/1 00:30
});

test("monthlyTeaser：沒有月報資料時退回通用預告，不會壞版", () => {
  const t = monthlyTeaser(null, tpe("2026-12-09T10:00:00"));
  assert.equal(t.state, "upcoming");
  assert.equal(t.title, "艾倫極光月報");
  assert.equal(t.sub, "01/01（五） 07:00 發送");
  assert.equal(t.href, "/AllenI3Aurora/monthly.html");
  assert.equal(monthlyTeaser({ no: "x", month: "bad" }, tpe("2026-12-09T10:00:00")).state, "upcoming");
});
