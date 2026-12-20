import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildWeeklyFocus, whaleDesc, whaleItem, weeklyItem, SHOW } from "./weekly-focus-core.mjs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const REPO = "o/r";
const wk = (no, runDate) => ({ no, runDate, headline: `第${no}期`, theme: "AI", range: "r", rangeShort: "12/1–12/5", insights: ["甲", "乙"], action: { title: "行動" } });
const whale = (folder) => ({ folder, manifest: { title: `${folder} 大戶`, platforms: { fb: { caption: "fb.txt", images: [`WhaleWeekly_FB_${folder}.png`] } } }, fb: "標題\n副標\n品牌\n\n📊 集保 A vs B，上市 4 檔\n" });

test("whaleDesc 取 📊 摘要行", () => {
  assert.equal(whaleDesc(whale("20261219").fb), "集保 A vs B，上市 4 檔");
  assert.equal(whaleDesc(""), "");
});

test("whaleItem：連 _publish JPEG，沒有圖卡就不給連結", () => {
  const w = whale("20261219");
  const tree = [`content/tw-whale-weekly/20261219/_publish/WhaleWeekly_FB_20261219.jpg`];
  assert.match(whaleItem({ ...w, tree, repo: REPO }).link, /_publish\/WhaleWeekly_FB_20261219\.jpg$/);
  assert.equal(whaleItem({ ...w, tree: [], repo: REPO }).link, "");
  assert.equal(whaleItem({ folder: "x", manifest: {}, fb: "", tree: [], repo: REPO }), null);
});

test("buildWeeklyFocus：兩系列合併依日期新到舊，前 3 則顯示、其餘進歷期彙整", () => {
  const weekly = { history: [wk(4, "20261220"), wk(3, "20261213"), wk(2, "20261206")] };
  const whales = [whale("20261219"), whale("20261212")];
  const d = buildWeeklyFocus({ weekly, whales, tree: [], repo: REPO });
  assert.equal(d.items.length, SHOW);
  assert.deepEqual(d.items.map((x) => x.tag), ["週報", "籌碼", "週報"]);
  assert.equal(d.archive.length, 2);
  assert.deepEqual(d.archive.map((x) => x.date), ["2026.12.12", "2026.12.06"]);
  for (const x of d.items) assert.deepEqual(Object.keys(x).sort(), ["desc", "icon", "link", "meta", "summary", "tag", "title", "tone"]);
  assert.match(d.items[0].link, /weekly\.html\?wk=20261220$/);
  assert.equal(buildWeeklyFocus({ weekly: null, whales: [], tree: [], repo: REPO }), null);
  assert.equal(weeklyItem({ runDate: "bad" }), null);
});

test("串接：首頁讀 weekly-focus.json、focus-update 在週報後執行並提交、social-publish 偵測大戶週報", () => {
  const dash = read("ui_kits/aurora/Dashboard.jsx");
  assert.match(dash, /data\/weekly-focus\.json/);
  assert.match(dash, /title="本週關注動態"/);
  const fu = read(".github/workflows/focus-update.yml");
  assert.ok(fu.indexOf("update-weekly.mjs") < fu.indexOf("update-weekly-focus.mjs"));
  assert.match(fu, /git add data\/weekly\.json data\/weekly-focus\.json/);
  assert.match(read(".github/workflows/social-publish.yml"), /content_tree tw-whale-weekly/);
  const j = JSON.parse(read("data/weekly-focus.json"));
  assert.ok(j.items.length >= 1 && j.items.length <= SHOW);
});
