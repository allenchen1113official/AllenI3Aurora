// 艾倫極光日報：md 版解析、來源挑選（同名資料夾合併）、歷期彙整當日即寫入。
// 執行：node --test scripts/update-daily.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { parseDailyMd, parseDaily, parseDailyMarkdown, pickDailySource, buildDailyJson, archiveEntry, upsertArchive, tagForTitle, migrateArchive, missingDays, writeDayFile, pageLink } from "./update-daily.mjs";

const MD = `# 艾倫極光日報 ALLEN I³ AURORA

**2026-12-02**

## 🌾 智慧農業

### 中國東北黑土地無人機植保普及

中國已有逾 30 萬架農業無人機在役，省水逾 50%。

[來源：光明網 Guangming Online](https://en.gmw.cn/2026-11/30/content_39128710.htm)

### 全球農業 UAV 市場 2030 年上看 54.6 億美元

2026 年市場規模 29.4 億美元。

[來源：GlobeNewswire](https://www.globenewswire.com/a_b.html)

## 🏠 智慧家庭 / IoT

### Home Assistant 2026.12 今日正式版

Matter Hub 需 2.1.0 以上。

[來源：Home Assistant](https://rc.home-assistant.io/blog/2026/11/25/release-202612)

## 📌 今日重點

> 義大利完成台維斯盃四連霸。FAA 的 Part 108 規則將迎 12/7 法定期限。

---

每日自動整理 · 點擊來源名稱可開啟原文
`;
const DOC = "application/vnd.google-apps.document";

test("md 版：主題、每則「標題：內文」＋來源、今日重點、日期", () => {
  const p = parseDailyMd(MD);
  assert.equal(p.ymd, "20261202");
  assert.deepEqual(p.sections.map((s) => [s.tag, s.title, s.items.length]), [["農業", "智慧農業", 2], ["家庭", "智慧家庭 / IoT", 1]]);
  assert.deepEqual(p.sections[0].items[0], {
    text: "中國東北黑土地無人機植保普及：中國已有逾 30 萬架農業無人機在役，省水逾 50%。",
    sourceName: "光明網 Guangming Online", source: "https://en.gmw.cn/2026-11/30/content_39128710.htm",
  });
  assert.equal(p.focusNote, "義大利完成台維斯盃四連霸。FAA 的 Part 108 規則將迎 12/7 法定期限。"); // 頁尾不混入
});

test("md 版：跳脫字元（\\# \\[ \\_）也能解析", () => {
  const esc = MD.replace(/^(#+)/gm, (m) => m.replace(/#/g, "\\#")).replace(/\[來源/g, "\\[來源").replace(/\]\(/g, "\\](").replace(/_/g, "\\_").replace(/^>/gm, "\\>");
  const p = parseDaily(esc);
  assert.equal(p.sections.length, 2);
  assert.equal(p.sections[0].items[1].source, "https://www.globenewswire.com/a_b.html");
  assert.ok(p.focusNote.startsWith("義大利"));
});

test("parseDaily：依格式分流，Google 文件無樣式版仍可解析", () => {
  const doc = "艾倫極光日報\n2026年12月2日\n**【農業】智慧農業**\n**引言：**內文一\n[來源：甲](https://a.example/x)\n**【重點】今日重點**\n重點內文";
  assert.deepEqual(parseDaily(doc), parseDailyMarkdown(doc));
  assert.equal(parseDaily(doc).sections[0].items.length, 1);
  assert.equal(parseDaily(MD).sections.length, 2);
});

test("來源挑選：md 與 Google 文件分屬兩個同名資料夾時，合併清單取 md、原文連結用 Google 文件", () => {
  const files = [
    { id: "m", name: "艾倫極光日報_20261202.md", mimeType: "text/markdown", webViewLink: "md-link" },
    { id: "p", name: "艾倫極光日報_20261202.pdf", mimeType: "application/pdf" },
    { id: "s", name: "SocialPost_AuroraDaily_20261202.md", mimeType: "text/markdown" },
    { id: "g", name: "艾倫極光日報_20261202", mimeType: DOC, webViewLink: "doc-link" },
  ];
  const src = pickDailySource(files, "20261202");
  assert.equal(src.kind, "md"); assert.equal(src.file.id, "m"); assert.equal(src.styled.id, "g");
  // 只有 Google 文件 → 退回文件；只有社群文案 md → 不誤用
  assert.equal(pickDailySource([files[3]], "20261202").kind, "doc");
  assert.equal(pickDailySource([files[1], files[2]], "20261202"), null);
  assert.equal(pickDailySource([], "20261202"), null);
});

test("歷期彙整：當日即寫入、同日重跑覆寫不重複、日期新到舊", () => {
  const daily = buildDailyJson(parseDailyMd(MD), "20261202", { source: "doc-link", updatedAt: "x" });
  assert.equal(daily.date, "2026.12.02"); assert.equal(daily.dateLabel, "2026/12/02（三）");
  const e = archiveEntry(daily);
  assert.equal(e.no, "daily-20261202"); assert.equal(e.kind, "日報"); assert.equal(e.link, "https://allenchen1113official.github.io/AllenI3Aurora/daily.html?d=20261202"); assert.equal(e.source, "doc-link"); assert.equal(e.items, 2);
  assert.equal(e.subtitle, "義大利完成台維斯盃四連霸");
  const old = [{ no: "daily-20261201", kind: "日報", date: "2026.12.01" }, { no: "daily-20261130", kind: "日報", date: "2026.11.30" }];
  const a = upsertArchive(old, e);
  assert.equal(a.changed, true);
  assert.deepEqual(a.list.map((x) => x.no), ["daily-20261202", "daily-20261201", "daily-20261130"]);
  assert.equal(upsertArchive(a.list, e).changed, false); // 內容相同不重寫
  const b = upsertArchive(a.list, Object.assign({}, e, { summary: "改" }));
  assert.equal(b.changed, true); assert.equal(b.list.length, 3); assert.equal(b.list[0].summary, "改");
  assert.equal(old.length, 2); // 不改動傳入陣列
});

test("主題標籤對應", () => {
  assert.deepEqual(["智慧農業", "智慧家庭 / IoT", "無人機系統", "冰島旅行", "攝影", "薩克斯風", "網球"].map(tagForTitle), ["農業", "家庭", "無人機", "冰島", "攝影", "薩克斯風", "網球"]);
});

test("歷期卡片改連站內 daily.html?d=、每日完整內容檔與待補日期", async () => {
  const m = migrateArchive([{ no: "daily-20261201", link: "https://docs.google.com/document/d/x/edit" }, { no: "42", link: "k" }]);
  assert.equal(m.changed, true);
  assert.deepEqual(m.list[0], { no: "daily-20261201", link: pageLink("20261201"), source: "https://docs.google.com/document/d/x/edit" });
  assert.deepEqual(m.list[1], { no: "42", link: "k" });
  assert.equal(migrateArchive(m.list).changed, false);
  const arch = ["20261203", "20261202", "20260701", "20261204"].map((y) => ({ no: "daily-" + y }));
  assert.deepEqual(missingDays(arch, ["20261202"], "20261204"), ["20261203"]); // 當日由主流程寫，不算待補
  const { mkdtempSync, readFileSync } = await import("node:fs"); const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(tmpdir() + "/daily-");
  const daily = buildDailyJson(parseDailyMd(MD), "20261202", { source: "doc-link", updatedAt: "a" });
  assert.equal(writeDayFile(daily, dir), true);
  assert.equal(JSON.parse(readFileSync(dir + "/20261202.json", "utf8")).sections.length, daily.sections.length);
  assert.equal(writeDayFile(Object.assign({}, daily, { updatedAt: "b" }), dir), false); // 只有時間戳不同不重寫
  assert.equal(writeDayFile({ date: "2026.12.02", sections: [] }, dir), false);
});
