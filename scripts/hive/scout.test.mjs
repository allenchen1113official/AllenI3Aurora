/* 偵察蜂測試：node --test scripts/hive/scout.test.mjs（不連外部服務） */
import { test } from "node:test";
import assert from "node:assert/strict";
import { shares, SOURCES, parseTrendsRss, accumulate, parseThreads, readable, topTags, rank, fit, buildScoutMail, dueToday, waitMs } from "./scout-core.mjs";
import { decide } from "./scout-slot.mjs";

const now = Date.parse("2027-01-02T23:29:00Z"); // 台北 1/3 07:29
const g = (name, volume, h = 1, extra = {}) => ({ name, volume, at: now - h * 3600e3, news: "", url: "", ...extra });

test("權重：搜尋與社群各自合計 1，Google 與 LINE 最高", () => {
  const s = shares();
  for (const grp of ["search", "social"]) assert.ok(Math.abs(SOURCES.filter((x) => x.group === grp).reduce((a, x) => a + s[x.key], 0) - 1) < 1e-9);
  assert.equal(Math.round(s.google * 100), 80); assert.equal(Math.round(s.line * 100), 27);
});

test("RSS：讀出搜尋量、時間與第一則新聞，還原跳脫字元，擋掉非 http 連結", () => {
  const item = (u) => `<item><title>A &amp; B</title><ht:approx_traffic>2,000+</ht:approx_traffic><pubDate>Sat, 2 Jan 2027 06:10:00 -0800</pubDate><ht:news_item><ht:news_item_title>標題</ht:news_item_title><ht:news_item_url>${u}</ht:news_item_url></ht:news_item></item>`;
  const [a, b] = parseTrendsRss(`<rss>${item("https://x.tw/1")}${item("javascript:1")}</rss>`);
  assert.deepEqual(a, { name: "A & B", volume: 2000, at: Date.parse("2027-01-02T14:10:00Z"), news: "標題", url: "https://x.tw/1" });
  assert.equal(b.url, ""); assert.deepEqual(parseTrendsRss("<html>"), []);
});

test("累積：同詞取最高搜尋量、超過 24 小時移除、依搜尋量排序", () => {
  assert.deepEqual(accumulate([g("油價", 5000, 5), g("舊聞", 9000, 25)], [g("油 價", 200), g("寒流", 1000)], now).map((i) => [i.name, i.volume]), [["油價", 5000], ["寒流", 1000]]);
});

test("計分：市佔加權、同題合併；只有一組有資料時滿分仍是 100", () => {
  const one = rank({ google: [g("油價", 9), g("寒流", 5), g("澳網", 1)] });
  assert.deepEqual(one.map((t) => Math.round(t.score)), [100, 67, 33]);
  const two = rank({ google: [g("寒流", 9)], threads: [{ name: "跨年" }, { name: "#寒流來襲" }], x: [{ name: "#CES2027" }] });
  assert.equal(two[0].name, "寒流"); assert.equal(two[0].from.length, 2); assert.ok(two[0].score > 50);
  assert.ok(two.find((t) => t.name === "跨年").score > two.find((t) => t.name === "#CES2027").score); // Threads 市佔高於 X
});

test("標籤優先，不足再用話題補", () => assert.deepEqual(topTags([{ name: "甲" }, { name: "#乙" }, { name: "丙" }, { name: "#丁" }]).map((t) => t.name), ["#乙", "#丁", "甲"]));

test("適合度：傷亡與報明牌不跟、政治保持中立、欄目相關才推薦", () => {
  assert.equal(fit("河口湖命案 日本").fit, "avoid"); assert.equal(fit("某公司 漲停").fit, "avoid");
  assert.equal(fit("台北市長候選人").fit, "care"); assert.match(fit("油價急漲對台股的影響").label, /理財/);
  assert.equal(fit("ios 27.2").fit, "good"); assert.equal(fit("山本由伸 躍居日本一哥").fit, "none"); assert.equal(fit("Brentford captain").fit, "none");
});

test("信件：沒有官方榜的平台寫明原因、內容跳脫、顯示涵蓋率", () => {
  const m = buildScoutMail({ results: { google: [g("<b>油價</b>", 2000)] }, errors: { threads: "今天讀取失敗" }, now });
  assert.match(m.subject, /1\/3 熱門議題/); assert.doesNotMatch(m.html, /<b>油價/);
  assert.match(m.text, /Instagram（市佔 17%）：官方只能查指定標籤/); assert.match(m.text, /Threads（市佔 12%）：今天讀取失敗/); assert.match(m.text, /X（市佔 8%）：尚未設定金鑰/);
  assert.match(m.text, /搜尋市場 80%、社群 0%/);
});

test("寄送時間：台北 05:00 後每天一次；04:40 起啟動則等到 05:00", () => {
  const t = (h) => Date.parse(`2027-01-03T${h}:00+08:00`);
  assert.ok(dueToday({}, t("05:00"))); assert.ok(!dueToday({}, t("04:59"))); assert.ok(!dueToday({ sent: "2027-01-03" }, t("05:00"))); assert.ok(dueToday({ sent: "2027-01-02" }, t("23:00")));
  assert.equal(waitMs(t("04:39")), 0); assert.equal(waitMs(t("04:40")), 20 * 60e3); assert.equal(waitMs(t("04:59")), 60e3); assert.equal(waitMs(t("05:00")), 0);
});

test("補位：04:40 起當天沒跑過就觸發，其餘每 110 分鐘累積一次", () => {
  const t = (h) => `2027-01-03T${h}:00+08:00`, d = (h, ...runs) => decide(Date.parse(t(h)), runs.map(t));
  assert.equal(d("04:38", "03:30"), ""); assert.equal(d("04:41", "03:30", "04:39"), "今天寄信"); assert.equal(d("04:45", "04:41"), "");
  assert.equal(d("06:40", "04:41"), "累積熱搜"); assert.equal(decide(Date.parse(t("12:00")), []), "今天寄信");
  const f = (h) => `${t(h)},failure`, e = (h, ...runs) => decide(Date.parse(t(h)), runs);
  assert.equal(e("04:50", f("04:45")), ""); assert.equal(e("04:56", f("04:45")), "今天寄信失敗，重試"); assert.equal(e("05:20", f("04:45"), `${t("04:56")},success`), "");
  assert.equal(e("05:30", f("04:45"), f("04:56"), f("05:08")), "");
});

test("略過越南文、泰文關鍵字；前三名以外挑出與欄目相關的", () => {
  assert.deepEqual(["thứ hạng của brighton", "ผลบอล", "gracie abrams", "寒流", "こたつ"].map((name) => readable({ name })), [false, false, true, true, true]);
  const m = buildScoutMail({ results: { google: [g("甲隊", 9), g("乙隊", 8), g("丙隊", 7), g("丁隊", 6), g("台積電股價", 5), g("高鐵延誤", 4)] }, now });
  assert.match(m.text, /可以考慮「高鐵延誤」/); assert.match(m.text, /前三名以外，適合你寫的\n・高鐵延誤/); assert.doesNotMatch(m.text, /丁隊|台積電/);
});

test("Threads 回應：trends 陣列，或包在 data 內", () => {
  const trends = [{ title: "跨年煙火", description: "說明", trend_id: "1" }, { trend_id: "2" }], want = [{ name: "跨年煙火", news: "說明" }];
  for (const j of [{ trends }, { data: [{ trends }] }, { data: trends }]) assert.deepEqual(parseThreads(j), want);
  assert.deepEqual(parseThreads({}), []);
});
