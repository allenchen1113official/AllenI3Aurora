import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRow, parseOthers, parseWhaleFb, whaleIssue, buildWhale, cardUrls, manifestCards } from "./whale-core.mjs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const FB = `7 檔大戶一週加碼超過 3 個百分點！
今日關注動態｜台股大戶籌碼週報 2026/12/19
艾倫極光報報 ALLEN I³ AURORA

📊 集保 12/11（週五） vs 12/18（週五），≥400 張大戶持股比率：上市 4 檔、上櫃 3 檔一週增加超過 3 個百分點。

【上市｜達標 6 檔】
🟡 2471 資通 Δ+6.68pp（24.24%→30.92%）
🟡 4927 泰鼎-KY Δ+5.00pp（36.76%→41.76%）
▫️ 3167 大量 Δ+2.60pp（48.66%→51.26%）（未達 3pp）

上市其他達標：2355 敬鵬 +5.79pp、6456 GIS-KY +3.89pp

【上櫃｜達標 0 檔】
本期上櫃無大戶增幅超過 3 個百分點個股，以下為增幅前 5 名
▫️ 8472 納維康 Δ+2.72pp（63.09%→65.81%）（未達 3pp）

⚠ 股本變動、不列入排名：6108 競國、7801 華芸科技

🔍 方法：比較兩期集保 400 張以上大戶持股比率；完整表格見 GitHub。
🔗 資料來源
https://opendata.tdcc.com.tw/getOD.ashx?id=1-5
#台股 #大戶籌碼`;

test("parseRow：達標／未達、KY 名稱", () => {
  assert.deepEqual(parseRow("🟡 2471 資通 Δ+6.68pp（24.24%→30.92%）"), { code: "2471", name: "資通", prev: 24.24, now: 30.92, delta: 6.68, qualified: true });
  assert.equal(parseRow("▫️ 3167 大量 Δ+2.60pp（48.66%→51.26%）（未達 3pp）").qualified, false);
  assert.equal(parseRow("🟡 4927 泰鼎-KY Δ+5.00pp（36.76%→41.76%）").name, "泰鼎-KY");
  assert.equal(parseRow("隨便一行"), null);
});

test("parseOthers", () => {
  assert.deepEqual(parseOthers("2355 敬鵬 +5.79pp、6456 GIS-KY +3.89pp"), [{ code: "2355", name: "敬鵬", delta: 5.79 }, { code: "6456", name: "GIS-KY", delta: 3.89 }]);
});

test("parseWhaleFb：兩市場、其他達標、不列入、無達標說明", () => {
  const b = parseWhaleFb(FB);
  assert.equal(b.tdccPrev, "12/11"); assert.equal(b.tdccNow, "12/18");
  assert.equal(b.twse.qualified, 6); assert.equal(b.twse.top.length, 3); assert.equal(b.twse.others.length, 2);
  assert.equal(b.tpex.qualified, 0); assert.equal(b.tpex.top.length, 1); assert.match(b.tpex.note, /無大戶增幅/);
  assert.deepEqual(b.excluded.map((x) => x.code), ["6108", "7801"]);
  assert.match(b.summary, /^集保 12\/11/);
  assert.equal(parseWhaleFb("沒有表格"), null);
});

test("whaleIssue／buildWhale：圖卡 _publish JPEG 優先、FB→IG 去重、依日期新到舊", () => {
  const manifest = { title: "標題", platforms: { fb: { images: ["F.png", "T.png"] }, ig: { images: ["C.png", "T.png"] } } };
  assert.deepEqual(manifestCards(manifest), ["F.png", "T.png", "C.png"]);
  const dir = "content/tw-whale-weekly/20261219/";
  const tree = [dir + "_publish/F.jpg", dir + "T.png", dir + "C.png"];
  const urls = cardUrls(tree, "20261219", manifestCards(manifest), "o/r");
  assert.equal(urls.length, 3); assert.match(urls[0], /_publish\/F\.jpg$/); assert.match(urls[1], /\/T\.png$/);
  const it = whaleIssue({ folder: "20261219", manifest, fb: FB, tree, repo: "o/r" });
  assert.equal(it.total, 6); assert.equal(it.fbCard, urls[0]); assert.match(it.link, /whale\.html\?wk=20261219$/);
  assert.equal(it.dateLabel, "2026/12/19（六）");
  assert.equal(whaleIssue({ folder: "20261219", manifest, fb: "", tree, repo: "o/r" }), null);
  const d = buildWhale({ whales: [{ folder: "20261212", manifest, fb: FB }, { folder: "20261219", manifest, fb: FB }], tree, repo: "o/r" });
  assert.deepEqual(d.history.map((x) => x.folder), ["20261219", "20261212"]);
  assert.equal(d.latest.folder, "20261219");
  assert.equal(buildWhale({ whales: [], tree: [], repo: "o/r" }), null);
});

test("串接：whale.html 讀 data/whale.json、DOM API、focus-update 提交 whale.json", () => {
  const html = read("whale.html");
  assert.match(html, /\/AllenI3Aurora\/data\/whale\.json/);
  assert.ok(!/\binnerHTML\s*=|insertAdjacentHTML/.test(html));
  assert.match(read(".github/workflows/focus-update.yml"), /scripts\/weekly\/whale-core\.mjs/);
  const j = JSON.parse(read("data/whale.json"));
  assert.ok(j.history.length >= 1 && j.latest.twse && j.latest.tpex);
});
