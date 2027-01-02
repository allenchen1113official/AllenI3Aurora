import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { recordFromCaption, missingRecords, appendHistoryText, pkgYmd, parseFbCaption, buildLatest, focusItem, insertFocus, pickCards, lightTone, mdWeek, summaryOf, PAGE_URL, buildPick, pickId, pickUrl, PICK_ID_RE } from "./latest-core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

const FB = `台達電2308健檢57.5分：產業面最強、資金與市場面最弱｜下一步怎麼看？

📊 極光日報・每日來一股｜資料基準：2026/11/27（週五）收盤
台達電（2308）收 1,125.0 元（+0.45%），綜合評分 57.5／100，黃燈・中性；模型判讀：觀察。

為什麼值得看？
・公司品質 68.5 分、投資時機 50.7 分、投資安全 36.0 分
・最強：產業面 75.6 分；最弱：資金與市場面 31.1 分

① 基本面（65.9 分）
・10月營收 746.66 億元，年增 30.11%、月增 14.17%
・單季 EPS 9.04 元（去年同季 7.16 元）、累計 26.64 元

② 籌碼面（47.3 分）
・近 5 日外資 -7,337 張、投信 +3,156 張、自營商 -784 張

⑤ 市場與風險
・資金與市場面 31.1 分：加權指數 39,308

📋 12 面向分數
🟡 D01 基本面：65.9 分
🟠 D02 籌碼面：47.3 分
🔴 D07 資金與市場面：31.1 分
🟢 D12 交易策略與投資適配面：73.0 分

🔑 模型參考價位（非下單指令）
合理價 1900.0｜參考買進區 993.0～1125.0｜停損 856.0｜停利一 1660.0｜目標價 2140.0

ℹ️ 共 113 項指標：官方資料重算 64 項、AI 依公開資訊評估 35 項（圖卡標 ◇）、資料未取得 14 項（不當 0 分）。資料完整度 92%。

📎 資料來源
・證交所 個股日成交資訊：https://www.twse.com.tw/zh/trading/historical/stock-day.html
`;

const HIST = [
  { date: "2026-11-26", code: "2317", name: "鴻海", market: "TWSE", industry: "其他電子業", score: 62.6, light: "黃燈", rating: "中性", quality: 65.4, timing: 57.9, risk: 57.0, coverage: 0.919, action: "觀察" },
  { date: "2026-11-27", code: "2308", name: "台達電", market: "TWSE", industry: "電子零組件業", score: 57.5, light: "黃燈", rating: "中性", quality: 68.5, timing: 50.7, risk: 36.0, coverage: 0.922, action: "觀察" },
  { date: "2026-11-25", code: "2454", name: "聯發科", market: "TWSE", industry: "半導體業", score: 51.9, light: "橘燈", rating: "偏弱", quality: 65.3, timing: 40.8, risk: 39.3, coverage: 0.903, action: "暫避" },
];
const IMGS = ["2308_FB_1200x630_20261127.png", "2308_IG_1_總覽_1080x1350_20261127.png", "2308_IG_2_D01-D04_1080x1350_20261127.png"];
const MANIFEST = JSON.stringify({ topic: "dailypick", platforms: { fb: { caption: "fb.txt", images: IMGS } } });
const D = "content/dailypick/20261127/";
const TREE = [D + "manifest.json", D + "fb.txt", ...IMGS.map((n) => D + n), ...IMGS.slice(0, 2).map((n) => D + "_publish/" + n.replace(".png", ".jpg")),
  "content/dailypick/20261126/manifest.json", "content/dailypick/20261126/2317_FB_1200x630_20261126.png"];
const FILES = { [D + "manifest.json"]: MANIFEST, [D + "fb.txt"]: FB };
const readText = (p) => FILES[p] || "";

test("parseFbCaption：收盤、最強最弱、面向、分段、參考價位", () => {
  const c = parseFbCaption(FB);
  assert.equal(c.close, 1125); assert.equal(c.chgPct, "+0.45%");
  assert.deepEqual(c.strongest, { name: "產業面", score: 75.6 });
  assert.deepEqual(c.weakest, { name: "資金與市場面", score: 31.1 });
  assert.deepEqual(c.dims.map((d) => d.code), ["D01", "D02", "D07", "D12"]);
  assert.equal(c.dims[3].name, "交易策略與投資適配面"); assert.equal(c.dims[3].score, 73);
  assert.equal(c.sections.length, 3);
  assert.deepEqual(c.sections[0], { title: "基本面", score: 65.9, points: ["10月營收 746.66 億元，年增 30.11%、月增 14.17%", "單季 EPS 9.04 元（去年同季 7.16 元）、累計 26.64 元"] });
  assert.equal(c.sections[2].title, "市場與風險"); assert.equal(c.sections[2].score, null);
  assert.deepEqual(c.levels, { fair: 1900, entryLow: 993, entryHigh: 1125, stop: 856, tp1: 1660, target: 2140 });
  assert.match(c.indicators, /^共 113 項指標/);
  // 資料來源的「・」行不可混進分段重點
  assert.ok(!c.sections.some((s) => s.points.some((p) => /證交所 個股日成交/.test(p))));
});

test("parseFbCaption：空字串與跌幅不丟例外", () => {
  const e = parseFbCaption("");
  assert.equal(e.close, null); assert.deepEqual(e.dims, []); assert.equal(e.levels, null);
  assert.equal(parseFbCaption("聯發科（2454）收 980.0 元（-1.25%），綜合").chgPct, "-1.25%");
});

test("pickCards：優先 _publish JPG、沒有才用 PNG，中文檔名需編碼", () => {
  const cards = pickCards({ ymd: "20261127", tree: TREE, manifest: JSON.parse(MANIFEST), repo: "o/r" });
  assert.equal(cards.length, 3);
  assert.equal(cards[0].kind, "fb");
  assert.equal(cards[0].url, "https://raw.githubusercontent.com/o/r/content/content/dailypick/20261127/_publish/2308_FB_1200x630_20261127.jpg");
  assert.ok(cards[1].url.includes("%E7%B8%BD%E8%A6%BD") && cards[1].url.endsWith(".jpg"));
  assert.ok(cards[2].url.endsWith("2308_IG_2_D01-D04_1080x1350_20261127.png"));   // 尚未轉檔 → 原 PNG
  assert.equal(cards[2].label, "D01～D04 逐項指標");
  // 無 manifest：依檔名、FB 在前
  assert.equal(pickCards({ ymd: "20261126", tree: TREE, manifest: null, repo: "o/r" })[0].kind, "fb");
});

test("buildLatest：取日期最新一檔、帶入送審包、歷期依日期新到舊", () => {
  const d = buildLatest({ history: HIST, tree: TREE, readText, repo: "o/r", now: new Date("2026-11-29T00:00:00Z") });
  assert.equal(d.latest.code, "2308"); assert.equal(d.latest.dateLabel, "2026.11.27"); assert.equal(d.latest.basis, "11/27（週五）");
  assert.equal(d.latest.tone, "yellow"); assert.equal(d.latest.cards.length, 3); assert.equal(d.latest.dims.length, 4);
  assert.deepEqual(d.history.map((h) => h.code), ["2308", "2317", "2454"]);
  assert.ok(d.history[0].cover.includes("_FB_")); assert.ok(d.history[1].cover.includes("2317_FB")); assert.equal(d.history[2].cover, "");
  assert.equal(d.history[2].tone, "orange");
  assert.match(d.latest.summary, /綜合 57\.5 分、黃燈・中性，模型判讀「觀察」/);
  assert.match(d.latest.summary, /安全 36\.0/);          // 分數固定 1 位小數
  assert.match(d.latest.summary, /非投資建議/);
  assert.equal(buildLatest({ history: [], tree: [], readText }), null);
});

test("buildLatest：送審包未到或不是同一檔 → 只有摘要、不帶別檔的圖卡", () => {
  const d = buildLatest({ history: HIST, tree: [], readText: () => "", repo: "o/r" });
  assert.equal(d.latest.code, "2308"); assert.deepEqual(d.latest.cards, []); assert.deepEqual(d.latest.dims, []); assert.equal(d.latest.levels, null);
  assert.equal(focusItem(d, "20261127").desc, "綜合 57.5 分・黃燈中性・觀察");
  // 同日資料夾放的是別檔（補產出放錯日期）→ 不採用
  const wrong = [{ ...HIST[1], code: "9999", name: "別檔" }];
  const w = buildLatest({ history: wrong, tree: TREE, readText, repo: "o/r" });
  assert.deepEqual(w.latest.cards, []); assert.deepEqual(w.latest.dims, []);
});

test("focusItem／insertFocus：卡片內容、位置與冪等", () => {
  const d = buildLatest({ history: HIST, tree: TREE, readText, repo: "o/r" });
  const it = focusItem(d, "20261129");
  assert.equal(it.title, "每日來一股｜台達電 2308"); assert.equal(it.meta, "2026.11.27 · 12 面向健檢（最新）"); assert.equal(it.link, PAGE_URL);
  assert.equal(focusItem(d, "20261127").meta, "2026.11.27 · 12 面向健檢");
  assert.equal(focusItem(null, "20261127"), null);
  const base = [{ tag: "盤前" }, { tag: "理財" }, { tag: "選股" }, { tag: "日報" }];
  const once = insertFocus(base, it);
  assert.deepEqual(once.map((x) => x.tag), ["盤前", "理財", "選股", "個股", "日報"]);
  assert.deepEqual(insertFocus(once, it), once);                                             // 重跑不重複
  assert.deepEqual(insertFocus([{ tag: "盤前" }, { tag: "日報" }], it).map((x) => x.tag), ["盤前", "個股", "日報"]);
  assert.deepEqual(insertFocus([{ tag: "盤前" }], it).map((x) => x.tag), ["盤前", "個股"]);
  assert.deepEqual(insertFocus(once, null).map((x) => x.tag), ["盤前", "理財", "選股", "日報"]);
});

test("小工具：燈號色、星期、摘要長度", () => {
  assert.equal(lightTone("綠燈"), "green"); assert.equal(lightTone("紅燈"), "red"); assert.equal(lightTone(""), "gray");
  assert.equal(mdWeek("2026-11-29"), "11/29（週日）"); assert.equal(mdWeek("x"), "");
  const d = buildLatest({ history: HIST, tree: TREE, readText, repo: "o/r" });
  assert.ok(summaryOf(d.latest).length <= 125, "摘要需在 125 字元內：" + summaryOf(d.latest).length);
  const long = { ...d.latest, name: "名稱很長的控股公司", strongest: { name: "交易策略與投資適配面", score: 73 }, weakest: { name: "總體經濟與政策面", score: 31.1 } };
  assert.ok(summaryOf(long).length <= 125); assert.match(summaryOf(long), /非投資建議。$/);
});

test("update-latest.mjs：實跑（無 content 分支）寫 latest.json 並同步 focus.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "dp-latest-"));
  mkdirSync(join(dir, "data/dailypick"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(join(dir, "data/dailypick/history.json"), JSON.stringify(HIST));
  writeFileSync(join(dir, "data/focus.json"), JSON.stringify({ items: [{ tag: "選股", title: "x" }, { tag: "日報", title: "y" }], asOf: "2026.11.29" }));
  const run = () => execFileSync("node", [join(HERE, "update-latest.mjs"), "--today", "20261129"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  run();
  const out = JSON.parse(readFileSync(join(dir, "data/dailypick/latest.json"), "utf8"));
  assert.equal(out.latest.code, "2308"); assert.equal(out.count, 3);
  const focus = JSON.parse(readFileSync(join(dir, "data/focus.json"), "utf8"));
  assert.deepEqual(focus.items.map((x) => x.tag), ["選股", "個股", "日報"]);
  const before = readFileSync(join(dir, "data/dailypick/latest.json"), "utf8");
  assert.match(run(), /無變動/);                                                              // 內容相同不重寫
  assert.equal(readFileSync(join(dir, "data/dailypick/latest.json"), "utf8"), before);
  // 歷期每一檔：data/dailypick/picks/<id>.json（無送審包 → 只有摘要）
  const pick = JSON.parse(readFileSync(join(dir, "data/dailypick/picks", pickId(HIST[0]) + ".json"), "utf8"));
  assert.equal(pick.code, HIST[0].code); assert.deepEqual(pick.cards, []);
});

test("buildPick／pickId：歷期單檔完整成果、id 與站內連結", () => {
  const r = HIST.find((h) => h.code === "2308");
  assert.equal(pickId(r), "20261127-2308"); assert.match(pickId(r), PICK_ID_RE);
  assert.equal(pickUrl("20261127-2308"), PAGE_URL + "?id=20261127-2308");
  assert.equal(pickId({ date: "2026-11-27", code: "2881", folder: "daily_pick/20261128" }), "20261128-2881");   // 以送審包資料夾為準
  const p = buildPick(r, { tree: TREE, readText, repo: "o/r" });
  assert.equal(p.id, "20261127-2308"); assert.equal(p.link, PAGE_URL + "?id=20261127-2308");
  assert.equal(p.cards.length, 3); assert.equal(p.dims.length, 4); assert.match(p.summary, /非投資建議/);
  const d = buildLatest({ history: HIST, tree: TREE, readText, repo: "o/r" });
  assert.deepEqual(d.latest, p);                                   // latest 與單檔同形
  assert.deepEqual(d.history.map((h) => h.id), d.history.map((h) => pickId(HIST.find((x) => x.code === h.code))));
  assert.ok(d.history.every((h) => h.link === pickUrl(h.id)));
});

test("同一基準日多檔（假日加跑／補推）：最新＝產出資料夾最晚的一檔，圖卡依 folder 找送審包", () => {
  const hist = [
    { date: "2026-11-27", code: "2308", name: "台達電", score: 57.5, light: "黃燈", rating: "中性", action: "觀察", folder: "daily_pick/20261127" },
    { date: "2026-11-27", code: "2881", name: "富邦金", score: 61.5, light: "黃燈", rating: "中性", action: "觀察", folder: "daily_pick/20261128" },
    { date: "2026-11-27", code: "3711", name: "日月光投控", score: 60.5, light: "黃燈", rating: "中性", action: "觀察", folder: "daily_pick/20261129" },
  ];
  const d29 = "content/dailypick/20261129/", d28 = "content/dailypick/20261128/";
  const tree = [...TREE, d29 + "fb.txt", d29 + "3711_FB_1200x630_20261129.png", d29 + "_publish/3711_FB_1200x630_20261129.jpg", d28 + "2881_FB_1200x630_20261128.png"];
  const files = { ...FILES, [d29 + "fb.txt"]: FB.replace(/台達電/g, "日月光投控").replace(/2308/g, "3711") };
  const out = buildLatest({ history: hist, tree, readText: (p) => files[p] || "" });
  assert.equal(out.latest.code, "3711");
  assert.equal(out.latest.date, "2026-11-27");          // 資料基準日不變
  assert.match(out.latest.cards[0].url, /20261129\/_publish\/3711_FB_1200x630_20261129\.jpg$/);
  assert.equal(out.latest.dims.length > 0, true);
  assert.deepEqual(out.history.map((r) => r.code), ["3711", "2881", "2308"]);
  assert.match(out.history[1].cover, /20261128\/2881_FB/);
  assert.match(out.history[2].cover, /20261127\/_publish\/2308_FB/);
  assert.equal(pkgYmd({ date: "2026-11-27" }), "20261127");   // 沒有 folder 退回基準日
  // 沒有 folder、同日兩筆 → 後追加者為新
  const o2 = buildLatest({ history: [{ date: "2026-11-27", code: "1111", score: 1 }, { date: "2026-11-27", code: "2222", score: 2 }] });
  assert.equal(o2.latest.code, "2222");
});


/* ── 分析紀錄自動補登 ── */
const HIST_TXT = `[
 {"date": "2026-11-27", "code": "2308", "name": "台達電", "score": 57.5, "risk": 36.0, "folder": "daily_pick/20261127"}
]
`;
const bfTree = (ymd, code = "2308") => [`content/dailypick/${ymd}/manifest.json`, `content/dailypick/${ymd}/fb.txt`, `content/dailypick/${ymd}/${code}_FB_1200x630_${ymd}.png`];
const bfRead = (producedAt) => (p) => p.endsWith("manifest.json") ? JSON.stringify({ topic: "dailypick", date: "2026-11-27", producedAt }) : (p.endsWith("fb.txt") ? FB : "");
const NOW = new Date("2026-11-28T12:00:00+08:00");

test("recordFromCaption：由 fb.txt 還原分析紀錄", () => {
  const r = recordFromCaption({ text: FB, ymd: "20261128", lookup: () => ({ market: "TWSE", industry: "電子零組件業" }) });
  assert.deepEqual(r, { date: "2026-11-27", code: "2308", name: "台達電", market: "TWSE", industry: "電子零組件業", score: 57.5, light: "黃燈", rating: "中性",
    quality: 68.5, timing: 50.7, risk: 36, coverage: 0.92, action: "觀察", folder: "daily_pick/20261128", backfilled: true });
  assert.equal(recordFromCaption({ text: "沒有版型的文字", ymd: "20261128" }), null);
});

test("missingRecords：送審包有、紀錄沒有才補；已有、太新、同代號都不補", () => {
  const old = "2026-11-28T09:00:00+08:00";
  const hist = [{ date: "2026-11-26", code: "2330", folder: "daily_pick/20261126" }];
  const miss = missingRecords({ history: hist, tree: bfTree("20261128"), readText: bfRead(old), now: NOW });
  assert.equal(miss.length, 1);
  assert.equal(miss[0].code, "2308");
  // 產出未滿等待時間：留給排程自己推
  assert.equal(missingRecords({ history: hist, tree: bfTree("20261128"), readText: bfRead("2026-11-28T11:40:00+08:00"), now: NOW }).length, 0);
  // 代號已在紀錄
  assert.equal(missingRecords({ history: [{ date: "2026-11-27", code: "2308", folder: "daily_pick/20261127" }], tree: bfTree("20261128"), readText: bfRead(old), now: NOW }).length, 0);
  // 資料夾不晚於最後一筆紀錄
  assert.equal(missingRecords({ history: [{ date: "2026-11-27", code: "2330", folder: "daily_pick/20261128" }], tree: bfTree("20261128"), readText: bfRead(old), now: NOW }).length, 0);
  // 圖卡不是同一檔代號
  assert.equal(missingRecords({ history: hist, tree: bfTree("20261128", "9999"), readText: bfRead(old), now: NOW }).length, 0);
  // 非每日來一股主題
  assert.equal(missingRecords({ history: hist, tree: bfTree("20261128"), readText: (p) => p.endsWith("manifest.json") ? '{"topic":"weekly"}' : FB, now: NOW }).length, 0);
});

test("資料基準日：自動採用送審包文案的基準日（休市日發布），單檔與歷期一致", () => {
  const r = { date: "2026-12-27", code: "2059", name: "川湖", score: 62.8, light: "黃燈", rating: "中性", action: "觀察", folder: "daily_pick/20261227" };
  const dir = "content/dailypick/20261227/", tree = [dir + "2059_FB_1200x630_20261227.png", dir + "fb.txt"];
  const io = (basis) => ({ tree, repo: "o/r", readText: (p) => (p === dir + "fb.txt" ? `極光日報｜2026/12/27（週日）發布｜資料基準：${basis}` : "") });
  for (const t of ["2026/12/24（週四）收盤", "2026/12/24（週四，最近交易日）收盤", "2026/12/24（週四）收盤（最近交易日）"]) {
    const p = buildPick(r, io(t));
    assert.equal(p.basis, "12/24（週四）"); assert.match(p.summary, /資料基準 12\/24（週四）收盤/);
    assert.equal(p.date, "2026-12-27");   // 發布日不變：排序與日報信去重靠它
    assert.equal(buildLatest({ history: [r], ...io(t) }).history[0].basis, "12/24（週四）");
  }
  assert.equal(buildPick({ ...r, basis: "12/24（週四）封關" }, io("2026/12/24（週四）收盤")).basis, "12/24（週四）封關");   // 手動優先
  assert.equal(buildPick({ ...r, code: "9999" }, io("2026/12/24（週四）收盤")).basis, "12/27（週日）");   // 別檔的文案不採用
});

test("資料基準日：紀錄有填 basis（休市日發布）時以 basis 為準，沒填用 date", () => {
  const r = { date: "2027-01-01", code: "2890", name: "永豐金", score: 63.7, light: "黃燈", rating: "中性", action: "觀察", folder: "daily_pick/20270101" };
  const p = buildPick({ ...r, basis: "12/31（週四）封關" });
  assert.match(p.summary, /資料基準 12\/31（週四）封關收盤，非投資建議。$/);
  const full = { ...p, quality: 72.4, timing: 52.6, risk: 61.8, strongest: { name: "交易策略與投資適配面", score: 87.9 }, weakest: { name: "技術面", score: 36.3 } };
  assert.equal(summaryOf(full), summaryOf({ ...full, basis: "1/1（週五）" }).replace("1/1（週五）", "12/31（週四）封關"));   // 只換基準日，其餘不變
  assert.equal(p.date, "2027-01-01"); assert.equal(p.id, "20270101-2890");
  assert.equal(buildPick(r).basis, "1/1（週五）");
});

test("appendHistoryText：接在尾端、既有內容原樣保留", () => {
  const out = appendHistoryText(HIST_TXT, [{ date: "2026-11-28", code: "2881", score: 61.5 }]);
  assert.ok(out.startsWith(HIST_TXT.replace(/\n\]\n$/, "")));
  assert.ok(out.includes('"risk": 36.0'));
  const arr = JSON.parse(out);
  assert.equal(arr.length, 2);
  assert.equal(arr[1].code, "2881");
  assert.equal(JSON.parse(appendHistoryText("[]\n", [{ code: "1" }])).length, 1);
  assert.equal(appendHistoryText(HIST_TXT, []), HIST_TXT);
});

test("補發送審包（content/fin-dailypick-<原日期>/<補發日>/）：當日資料夾沒有圖卡時採用，當日有圖卡時不採用", () => {
  const r = { date: "2026-12-26", code: "2603", name: "長榮", score: 73.7, light: "綠燈", rating: "偏多", folder: "daily_pick/20261226" };
  const re = (day) => `content/fin-dailypick-20261226/${day}/`;
  const tree = [re("20261228") + "2603_FB_1200x630_20261226.png", re("20261228") + "fb.txt", re("20261230") + "2603_FB_1200x630_20261226.png", re("20261230") + "fb.txt"];
  const readText = (p) => (p === re("20261230") + "fb.txt" ? "長榮（2603）收 256.0 元（-0.19%），綜合評分 73.7／100" : "");
  const p = buildPick(r, { tree, readText, repo: "o/r" });
  assert.equal(p.cards.length, 1);
  assert.match(p.cards[0].url, /fin-dailypick-20261226\/20261230\/2603_FB/);   // 多次補發取最新
  assert.equal(p.close, 256);
  assert.match(buildLatest({ history: [r], tree, readText, repo: "o/r" }).history[0].cover, /fin-dailypick-20261226/);
  const both = [...tree, "content/dailypick/20261226/2603_FB_1200x630_20261226.png"];
  assert.match(buildPick(r, { tree: both, readText, repo: "o/r" }).cards[0].url, /content\/dailypick\/20261226\//);
  assert.equal(buildPick({ ...r, code: "2609" }, { tree, readText, repo: "o/r" }).cards.length, 0);   // 不帶別檔的圖卡
});
