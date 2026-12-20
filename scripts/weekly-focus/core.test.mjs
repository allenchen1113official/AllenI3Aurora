import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWeeklyFocus, whaleItem, weeklyItem } from "./core.mjs";

const fb = `標題\n\n【上市｜達標 4 檔】\n🟡 2471 資通 Δ+6.68pp（24.24%→30.92%）\n🟡 6614 資拓宏宇 Δ+4.68pp（73.01%→77.69%）\n▫️ 3167 大量 Δ+2.60pp（未達 3pp）\n\n【上櫃｜達標 3 檔】\n🟡 7767 仁大資訊 Δ+4.46pp（61.08%→65.54%）\n\n⚠ 股本變動`;
const W = (folder, title = "7 檔大戶加碼") => ({ folder, manifest: { title, platforms: { fb: { images: [`WhaleWeekly_FB_${folder}.png`] } } }, fb, repo: "o/r",
  tree: [`content/tw-whale-weekly/${folder}/_publish/WhaleWeekly_FB_${folder}.jpg`] });
const wk = (runDate, no) => ({ no, runDate, headline: `週報${no}`, theme: "智慧水務", rangeShort: "12/13–12/18", news: [{ title: "新聞A" }], action: { title: "行動" } });

test("whaleItem：解析達標檔數與 🟡 個股、連 _publish JPEG", () => {
  const it = whaleItem(W("20261219"));
  assert.equal(it.desc, "≥400 張大戶持股一週增幅 > 3 個百分點：上市達標 4 檔、上櫃達標 3 檔");
  assert.match(it.summary, /2471 資通 \+6\.68pp、6614 資拓宏宇 \+4\.68pp、7767 仁大資訊 \+4\.46pp/);
  assert.doesNotMatch(it.summary, /3167/);
  assert.equal(it.link, "https://raw.githubusercontent.com/o/r/content/content/tw-whale-weekly/20261219/_publish/WhaleWeekly_FB_20261219.jpg");
});

test("weeklyItem：標題、連結", () => {
  const it = weeklyItem(wk("20261220", "4"));
  assert.equal(it.title, "艾倫極光週報 第 4 週｜週報4");
  assert.equal(it.link, "https://allenchen1113official.github.io/AllenI3Aurora/weekly.html?wk=20261220");
});

test("buildWeeklyFocus：同一週（7 天內）全列、新到舊，上週不列；兩種各保底一期", () => {
  const d = buildWeeklyFocus({ weekly: { history: [wk("20261220", "4"), wk("20261213", "3")] }, whales: [W("20261212"), W("20261219"), W("20261216", "盤中加發")] });
  assert.deepEqual(d.items.map((x) => x.meta.slice(0, 10)), ["2026.12.20", "2026.12.19", "2026.12.16"]);
  assert.equal(d.total, 3);
  const old = buildWeeklyFocus({ weekly: { history: [wk("20261220", "4")] }, whales: [W("20261101")] });
  assert.equal(old.total, 2);
  assert.equal(buildWeeklyFocus({ weekly: null, whales: [] }), null);
});
