import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { parseReport, parseHtml, runsOf, decodeEntities, archiveEntryOf, migrateArchive, upsertArchive, missingDays, pageLink } from "./report-core.mjs";

const HTML = `<!DOCTYPE html><html><head><title>x</title><style>.a{color:red}</style></head><body>
<div class="hero"><div class="hero-in"><h1>台股盤前速報</h1>
<div class="sub">2026 年 12 月 4 日（週五）· 台股尚未開盤</div>
<div class="basis"><b>資料基準：</b>上一交易日 2026/12/03</div></div></div>
<div class="wrap">
<div class="sec"><h2><span class="n">1</span>一句話開盤觀點</h2><div class="lead">量縮強彈 &amp; 重回 42K</div></div>
<div class="sec"><h2><span class="n">2</span>收盤回顧</h2>
  <h3>加權指數</h3>
  <div class="kpi"><div><b>收盤</b><span>42,043.09</span><i class="up">＋791.08 點</i></div><div><b>開盤</b><span>41,212.15</span><i>開低走高</i></div></div>
  <div class="sw"><div><b class="up">塑膠 ＋6.30%</b><br><span class="note">南亞領軍</span></div></div>
  <table><tr><th>法人</th><th class="num">買賣超</th></tr>
  <tr><td>外資</td><td class="num up">＋363.21 億</td></tr>
  <tr><td><b>合計</b></td><td class="num dn"><b>−1 億</b></td></tr></table>
  <div class="caveat"><b>口徑：</b>兩套並列</p></div>
  <p>金融<span class="dn">均跌逾 1%</span>，5MA &gt; 20MA。</p>
  <div class="verdict">今日無符合條件之標的</div>
  <div class="flow"><span>名單 150 檔</span><em>→</em><span class="z">交集：0 檔</span></div>
  <ul><li><b>量能。</b>觀察</li><li>輪動</li></ul>
  <script>alert(1)</script>
</div>
<div class="sec"><h2><span class="n">3</span>資料來源</h2><p class="src">中央社〈A〉。<br>鉅亨網〈B〉。</p></div>
<div class="foot">非投資建議</div></div></body></html>`;

test("完整報告 HTML → 段落與區塊", () => {
  const r = parseReport(HTML, "20261204");
  assert.equal(r.ymd, "20261204"); assert.equal(r.date, "2026.12.04");
  assert.equal(r.title, "台股盤前速報");
  assert.match(r.sub, /週五/); assert.equal(r.basis, "資料基準：上一交易日 2026/12/03");
  assert.deepEqual(r.sections.map((s) => [s.no, s.title]), [["1", "一句話開盤觀點"], ["2", "收盤回顧"], ["3", "資料來源"]]);
  assert.deepEqual(r.sections[0].blocks, [{ t: "lead", runs: [{ s: "量縮強彈 & 重回 42K" }] }]);
  const b = r.sections[1].blocks;
  assert.deepEqual(b.map((x) => x.t), ["h", "kpi", "kpi", "table", "caveat", "p", "verdict", "flow", "list"]);
  assert.deepEqual(b[1].rows[0], { k: "收盤", v: "42,043.09", note: "＋791.08 點", dir: "up" });
  assert.deepEqual(b[2].rows[0], { k: "塑膠 ＋6.30%", v: "", note: "南亞領軍", dir: "up" });
  assert.deepEqual(b[3].head, [{ text: "法人", num: false }, { text: "買賣超", num: true }]);
  assert.deepEqual(b[3].rows[0][1], { runs: [{ s: "＋363.21 億" }], num: true, dir: "up" });
  assert.deepEqual(b[3].rows[1][0].runs, [{ s: "合計", b: true }]);
  assert.deepEqual(b[5].runs, [{ s: "金融" }, { s: "均跌逾 1%", d: "dn" }, { s: "，5MA > 20MA。" }]);
  assert.deepEqual(b[7].steps, [{ text: "名單 150 檔", z: false }, { text: "交集：0 檔", z: true }]);
  assert.deepEqual(b[8].items[0], [{ s: "量能。", b: true }, { s: "觀察" }]);
  assert.deepEqual(r.sections[2].blocks, [{ t: "src", lines: ["中央社〈A〉。", "鉅亨網〈B〉。"] }]);
  // script／style／頁尾不進內容
  assert.ok(!JSON.stringify(r).includes("alert")); assert.ok(!JSON.stringify(r.sections).includes("非投資建議"));
});

test("沒有 class 的報告也能依 h2 分段；沒有段落回傳 null", () => {
  const r = parseReport("<body><h1>T</h1><h2>甲</h2><p>一</p><div><p>二</p></div><h2>乙</h2><ul><li>三</li></ul></body>", "20261201");
  assert.deepEqual(r.sections.map((s) => [s.no, s.title, s.blocks.length]), [["1", "甲", 2], ["2", "乙", 1]]);
  assert.equal(parseReport("<body><p>沒有標題</p></body>", "20261201"), null);
  assert.equal(parseReport("", "20261201"), null);
});

test("HTML 寬鬆解析與字元實體", () => {
  assert.equal(decodeEntities("&lt;a&gt; &amp; &#x4E2D;&#25991; &nbsp;&unknown;"), "<a> & 中文  &unknown;");
  const root = parseHtml("<p>一<b>二</p><p>三");
  assert.equal(root.kids.length, 2);
  assert.deepEqual(runsOf(root.kids[0]), [{ s: "一" }, { s: "二", b: true }]);
});

test("歷期卡片：連結改連本站、原始報告移到 source", () => {
  const e = archiveEntryOf({ date: "2026.12.04", desc: "d", summary: "s", source: "https://drive.google.com/file/d/x/view", image: "img", highlights: [1, 2] });
  assert.equal(e.no, "prebrief-20261204"); assert.equal(e.link, pageLink("20261204")); assert.equal(e.source, "https://drive.google.com/file/d/x/view"); assert.equal(e.items, 2);
  assert.equal(archiveEntryOf({}), null);
  const m = migrateArchive([{ no: "prebrief-20261203", link: "https://drive.google.com/file/d/y/view" }, { no: "other", link: "z" }]);
  assert.equal(m.changed, true);
  assert.deepEqual(m.list[0], { no: "prebrief-20261203", link: pageLink("20261203"), source: "https://drive.google.com/file/d/y/view" });
  assert.deepEqual(m.list[1], { no: "other", link: "z" });
  assert.equal(migrateArchive(m.list).changed, false);
  const u = upsertArchive([{ no: "prebrief-20261203", date: "2026.12.03" }], e);
  assert.equal(u.list[0].no, "prebrief-20261204"); assert.equal(upsertArchive(u.list, e).changed, false);
});

test("待補的日期：新到舊、略過已有檔案與太久以前", () => {
  const arch = ["20261203", "20261202", "20260801", "20261130"].map((y) => ({ no: "prebrief-" + y }));
  assert.deepEqual(missingDays(arch, ["20261202"], "20261204"), ["20261203", "20261130"]);
  assert.deepEqual(missingDays(arch, [], "20261204", { limit: 1 }), ["20261203"]);
});

test("repo 內的歷期卡片都連本站頁面；頁面讀每日檔", () => {
  for (const [file, re, page] of [["data/prebrief-archive.json", /^prebrief-(\d{8})$/, "prebrief.html?d="], ["data/daily-archive.json", /^daily-(\d{8})$/, "daily.html?d="]]) {
    const arch = JSON.parse(readFileSync(new URL("../../" + file, import.meta.url), "utf8"));
    for (const x of arch) { const m = String(x.no).match(re); if (m) assert.ok(String(x.link).endsWith(page + m[1]), `${x.no} → ${x.link}`); }
  }
  assert.match(readFileSync(new URL("../../prebrief.html", import.meta.url), "utf8"), /data\/prebrief\/" \+ ymd \+ "\.json/);
  assert.match(readFileSync(new URL("../../daily.html", import.meta.url), "utf8"), /data\/daily\/" \+ want \+ "\.json/);
  for (const f of ["data/prebrief", "data/daily"]) assert.ok(existsSync(new URL("../../" + f, import.meta.url)));
});
