/* =====================================================================
   艾倫極光日報 — 每日 08:00 定時更新腳本（伺服器端，由 GitHub Actions 執行）。

   讀取 Google Drive 當日（台北時區）newsletter/day/YYYYMMDD 資料夾內的日報原文，
   解析成七大主題的一頁式內容，寫入同源 data/daily.json。來源優先序（2026-12-02）：
     1. 「艾倫極光日報_YYYYMMDD.md」（日報排程的主要成品；parseDailyMd）
     2. Google 文件「…_無樣式版」或「艾倫極光日報_YYYYMMDD」（匯出 text/markdown；parseDailyMarkdown）
   Drive 上同一天可能有兩個同名日期資料夾（桌面版同步建一個放 md／pdf、連接器另建
   一個放 Google 文件），所以**同名資料夾全部都要讀**，不能只取第一個。
   產出：
     - sections：主題區塊（標題＋條列內容，每則附原始來源連結）
     - focusNote：今日重點
     - summary／hashtags：社群分享摘要與關鍵字（daily.html 顯示）
   當日日報一讀到就寫入 data/daily-archive.json（歷期彙整「日報」分頁當天即出現，
   不必等隔日換日；同一天重跑以 no 覆寫），同時同步首頁「今日關注動態」focus.json
   的日報卡片摘要。

   補登歷期：node scripts/update-daily.mjs --backfill 14（或環境變數 BACKFILL_DAYS）
   依 Drive 原文重建最近 N 天的歷期彙整卡片（不動 data/daily.json 的日期）。

   授權：需以 Google 服務帳戶（Service Account）唯讀存取 AllenI3Aurora 資料夾，
   金鑰（JSON 全文）由 GitHub Actions Secrets 提供：GDRIVE_SERVICE_ACCOUNT。
   詳見 docs/GDRIVE_SETUP_SOP.md。未設定或讀取失敗時，維持現有檔案不變（不會失敗）。
   ===================================================================== */
import { dayFolderIds } from "./drive-days.mjs";
import { writeFileSync, readFileSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAILY = "data/daily.json";
const ARCHIVE = "data/daily-archive.json";
const FOCUS = "data/focus.json";
const DAY_DIR = "data/daily"; // 每日完整內容 data/daily/<YYYYMMDD>.json（daily.html?d= 讀取）
const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
const SUMMARY_MAX = 150; // 摘要主體（今日重點濃縮）上限
const TONES = ["insight", "intelligence", "illumination"];

/* 台北時區今日 YYYYMMDD。 */
function taipeiYmd(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}`;
}
const ymdDisplay = (ymd) => `${ymd.slice(0, 4)}.${ymd.slice(4, 6)}.${ymd.slice(6, 8)}`;
function weekdayZh(ymd) {
  const wd = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8), 12)).getUTCDay();
  return "日一二三四五六"[wd];
}

/* 去除 markdown 粗體／跳脫記號，保留文字。 */
function stripMd(s) {
  return String(s == null ? "" : s)
    .replace(/\\([*_[\]()])/g, "$1") // 跳脫字元 \* \_ 等
    .replace(/\*\*/g, "")             // 粗體
    .replace(/^#+\s*/, "")            // 標題井號
    .trim();
}
/* 移除標題前殘留的表情符號／亂碼位元組（無樣式版通常已乾淨，樣式版可能夾帶）。 */
function cleanTitle(s) {
  return stripMd(s).replace(/^[^一-鿿（\w【]+/, "").trim();
}

/* 將今日重點濃縮為 ~150 字摘要主體，於句末標點收尾。 */
function condense(text, max = SUMMARY_MAX) {
  const t = String(text || "").replace(/\s+/g, " ").trim(); // 收斂空白但保留英文詞間空格
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const cut = Math.max(head.lastIndexOf("。"), head.lastIndexOf("；"), head.lastIndexOf("，"));
  return (cut >= max * 0.5 ? head.slice(0, cut + 1) : head) + "…";
}

/* 主題標籤 → hashtag（無對應時由標題推導）。 */
const TAG_HASHTAG = {
  農業: "智慧農業", 家庭: "智慧家庭", 空拍: "無人機", 無人機: "無人機",
  旅行: "旅行", 冰島: "冰島旅行", 攝影: "攝影", 樂器: "薩克斯風",
  音樂: "薩克斯風", 網球: "網球", 科技: "科技",
};
function sectionHashtag(sec) {
  if (TAG_HASHTAG[sec.tag]) return "#" + TAG_HASHTAG[sec.tag];
  const t = String(sec.title || sec.tag || "").replace(/\s+/g, "").replace(/[\/·].*$/, "");
  return t ? "#" + t : "";
}

/* ---------- 解析（純函式，供測試重用） ----------
   無樣式版格式：
     **【TAG】TITLE**
     **<粗體引言>：**<內文>
     [來源：來源名](https://…)
     …（重複三則）
     **【重點】今日重點**
     <今日重點內文>
   回傳 { ymd, sections:[{tag,title,items:[{text,sourceName,source}]}], focusNote }。 */
export function parseDailyMarkdown(md) {
  const lines = String(md).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const srcRe = /\[來源[:：]\s*(.+?)\]\((https?:\/\/[^)]+)\)/;
  const headRe = /^\*{0,2}\\?【(.+?)】\s*(.*?)\s*\*{0,2}$/;
  const footRe = /(ALLEN\s*I|每日自動整理|點擊來源名稱|每日科技)/i;

  let ymd = null;
  const sections = [];
  let focusNote = "";
  let cur = null;         // 目前主題區塊
  let inFocus = false;    // 是否在「今日重點」段
  let pending = null;     // 等待來源配對的內文

  for (const ln of lines) {
    if (!ymd) { const m = ln.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/); if (m) ymd = m[1] + String(m[2]).padStart(2, "0") + String(m[3]).padStart(2, "0"); }

    // 主題標題行：（可選 **）【TAG】TITLE
    if (/^\*{0,2}\\?【/.test(ln)) {
      const h = ln.match(headRe);
      if (h) {
        const tag = cleanTitle(h[1]);
        const title = cleanTitle(h[2]) || tag;
        pending = null;
        if (/重點/.test(tag) || /今日重點/.test(title)) { inFocus = true; cur = null; }
        else { inFocus = false; cur = { tag, title, items: [] }; sections.push(cur); }
        continue;
      }
    }

    // 來源行：與前一則內文配對。
    const s = ln.match(srcRe);
    if (s && cur && pending) {
      cur.items.push({ text: pending, sourceName: stripMd(s[1]), source: s[2] });
      pending = null;
      continue;
    }
    if (s) continue; // 無配對內文的來源行，忽略

    // 頁首／頁尾／導言等雜訊行。
    if (footRe.test(ln) || /^艾倫極光日報\s*$/.test(stripMd(ln))) continue;

    // 一般內文行：主題段落存為待配對內文；今日重點段落累加為 focusNote。
    const text = stripMd(ln);
    if (!text) continue;
    if (inFocus) { focusNote += (focusNote ? "" : "") + text; }
    else if (cur) { pending = text; }
  }

  return { ymd, sections, focusNote: focusNote.trim() };
}

/* 主題標題 → 短標籤（daily.html 的主題導覽與區塊標籤用）。 */
const TITLE_TAG = [
  [/農業/, "農業"], [/家庭|IoT/i, "家庭"], [/無人機|UAV/i, "無人機"], [/冰島/, "冰島"], [/旅行/, "旅行"],
  [/攝影/, "攝影"], [/薩克斯風/, "薩克斯風"], [/樂器/, "樂器"], [/音樂/, "音樂"], [/網球/, "網球"], [/AI|人工智慧/i, "AI"],
];
export function tagForTitle(title) {
  const hit = TITLE_TAG.find(([re]) => re.test(title));
  return hit ? hit[1] : String(title || "").replace(/\s*[\/·].*$/, "").slice(0, 4);
}

/* ---------- 解析「艾倫極光日報_YYYYMMDD.md」（純函式，供測試重用） ----------
   md 版格式：
     # 艾倫極光日報 ALLEN I³ AURORA
     **2026-12-02**
     ## 🌾 智慧農業
     ### <標題>
     <內文>
     [來源：來源名](https://…)
     …
     ## 📌 今日重點
     > <今日重點內文>
   每則存成「標題：內文」，與 Google 文件版的「引言：內文」同形。 */
export function parseDailyMd(md) {
  const unesc = (s) => String(s).replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1");
  const lines = String(md).split(/\r?\n/).map((s) => unesc(s).trim()).filter(Boolean);
  const srcRe = /^\[來源[:：]\s*(.+?)\]\((https?:\/\/[^)\s]+)\)$/;
  let ymd = null;
  const sections = [];
  let focusNote = "";
  const footRe = /(ALLEN\s*I|每日自動整理|點擊來源名稱|洞察世界)/i;
  let cur = null, inFocus = false, focusQuoted = false, head = "", body = "";
  const reset = () => { head = ""; body = ""; };

  for (const ln of lines) {
    if (!ymd && !sections.length && !inFocus) { // 日期只認第一個主題之前的那一行
      const m = ln.match(/(\d{4})[-\/.年]\s*(\d{1,2})[-\/.月]\s*(\d{1,2})/);
      if (m) { ymd = m[1] + String(m[2]).padStart(2, "0") + String(m[3]).padStart(2, "0"); if (!/^#/.test(ln)) continue; }
    }
    if (/^#\s/.test(ln)) continue; // 文件大標
    if (/^##\s/.test(ln)) {
      const title = cleanTitle(ln.replace(/^##\s*/, ""));
      reset();
      if (/今日重點/.test(title)) { inFocus = true; cur = null; }
      else { inFocus = false; cur = { tag: tagForTitle(title), title, items: [] }; sections.push(cur); }
      continue;
    }
    if (/^###\s/.test(ln)) { reset(); head = stripMd(ln.replace(/^###\s*/, "")); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(ln)) { inFocus = false; cur = null; reset(); continue; } // 分隔線之後為頁尾
    const s = ln.match(srcRe);
    if (s) {
      if (cur && (head || body)) cur.items.push({ text: head && body ? `${head}：${body}` : (head || body), sourceName: stripMd(s[1]), source: s[2] });
      reset();
      continue;
    }
    const quoted = /^>/.test(ln);
    const text = stripMd(ln.replace(/^>\s*/, ""));
    if (!text) continue;
    if (inFocus) {
      // 今日重點以引言（>）為準；引言之後的一般行是頁尾說明，不收。
      if (quoted) { focusNote += text; focusQuoted = true; }
      else if (!focusQuoted && !footRe.test(text)) focusNote += text;
    } else if (cur) body += text;
  }
  return { ymd, sections: sections.filter((x) => x.items.length), focusNote: focusNote.trim() };
}

/* 依內容判斷格式：有「## 」主題標題者為 md 版，否則為 Google 文件無樣式版。 */
export function parseDaily(md) {
  const text = String(md || "");
  return /^\\?#\\?#\s+\S/m.test(text) ? parseDailyMd(text) : parseDailyMarkdown(text);
}

/* ---------- 由檔案清單挑出當日日報原文（純函式，供測試重用） ----------
   files：同一天所有同名日期資料夾內的檔案合併清單 [{id,name,mimeType,webViewLink}]。
   回傳 { kind:"md"|"doc", file, styled }；styled＝完整原文連結用的 Google 文件（沒有則為 null）。 */
const DOC_MIME = "application/vnd.google-apps.document";
export function pickDailySource(files, ymd) {
  const list = Array.isArray(files) ? files : [];
  const docs = list.filter((f) => f.mimeType === DOC_MIME);
  const styled = docs.find((f) => f.name === "艾倫極光日報_" + ymd) || null;
  const md = list.find((f) => f.name === `艾倫極光日報_${ymd}.md`)
    || list.find((f) => /^艾倫極光日報[^/]*\.md$/i.test(f.name) && f.mimeType !== DOC_MIME);
  if (md) return { kind: "md", file: md, styled };
  const doc = docs.find((f) => /無樣式版/.test(f.name)) || styled || docs.find((f) => /艾倫極光日報/.test(f.name));
  return doc ? { kind: "doc", file: doc, styled } : null;
}

/* ---------- 由解析結果組出 data/daily.json 物件（純函式，供測試重用） ---------- */
export function buildDailyJson(parsed, ymd, opts = {}) {
  const date = ymdDisplay(ymd);
  const sections = (parsed.sections || []).map((s, i) => ({
    tag: s.tag, tone: TONES[i % TONES.length], title: s.title,
    items: (s.items || []).map((it) => ({ text: it.text, sourceName: it.sourceName, source: it.source })),
  }));
  const lead = condense(parsed.focusNote || "");
  const summary = `【日報】艾倫極光日報｜${date} ${lead} 洞察世界·累積智慧·點亮未來，完整日報看這裡👇`;
  const secTags = sections.map(sectionHashtag).filter(Boolean);
  const hashtags = ["#艾倫極光日報", "#日報"].concat(secTags)
    .concat(["#艾倫報報", "#AllenI3Aurora", "#洞察世界", "#累積智慧", "#點亮未來"]).join(" ");
  // highlights（通用版面備援）：取前四區塊每則內文的引言（：之前）。
  const highlights = sections.slice(0, 4).map((s) => {
    const t = (s.items[0] && s.items[0].text) || "";
    return t.split("：")[0].slice(0, 60);
  }).filter(Boolean);

  return {
    date, dateLabel: `${ymd.slice(0, 4)}/${ymd.slice(4, 6)}/${ymd.slice(6, 8)}（${weekdayZh(ymd)}）`,
    asOf: date, title: "艾倫極光日報", subtitle: "每日科技與生活動態",
    summary, hashtags, focusNote: parsed.focusNote || "",
    sections, topics: [
      { key: "tech", label: "科技", desc: "AI、產品與產業動態，掌握趨勢先機" },
      { key: "travel", label: "旅行", desc: "路線、景點與旅途靈感，收藏下一段旅程" },
      { key: "photo", label: "攝影", desc: "影像、器材與構圖啟發，記錄生活視角" },
      { key: "music", label: "音樂", desc: "新曲、專輯與現場精選，為一天配上聲音" },
    ],
    highlights,
    cover: { title: "今日日報封面", drive: "", local: "assets/rabbit-reading.jpeg" },
    source: opts.source || "",
    note: "每日日報彙整科技與生活動態，每則附原始來源連結。完整內容以 Google Drive 當日日報原文為準；本頁為一頁式彙整呈現。",
    updatedAt: opts.updatedAt || new Date().toISOString(),
  };
}

/* ---------- 歷期彙整卡片（純函式，供測試重用） ---------- */
export function archiveEntry(d) {
  const headline = String(d.summary || "").replace(/^【[^】]*】/, "")
    .replace(/^\s*艾倫極光日報[｜|]\s*[\d.]+\s*/, "").replace(/。.*$/, "").trim();
  return {
    no: "daily-" + String(d.date).replace(/\D/g, ""), kind: "日報", date: d.date, tone: "illumination",
    title: `艾倫極光日報｜${d.date}`, subtitle: headline || (d.subtitle || ""),
    cover: (d.cover && d.cover.drive) || (SITE_URL + "assets/rabbit-reading.jpeg"),
    author: "Allen Chen 主編", readMinutes: 3, items: (d.sections && d.sections.length) || 4,
    summary: d.summary || "",
    // 卡片點擊開本站 daily.html?d=<YYYYMMDD>（與週報／月報同版面）；Drive 原文留在 source。
    link: pageLink(String(d.date).replace(/\D/g, "")),
    source: d.source || "",
  };
}
export const pageLink = (ymd) => `${SITE_URL}daily.html?d=${ymd}`;

/* 歷期卡片連結一律改連本站頁面（舊資料連的是 Google 文件／md 原文，移到 source）。
   只動 daily-<YYYYMMDD>；回傳 { list, changed }。 */
export function migrateArchive(arch) {
  let changed = false;
  const list = (Array.isArray(arch) ? arch : []).map((x) => {
    const m = String((x && x.no) || "").match(/^daily-(\d{8})$/);
    if (!m) return x;
    const want = pageLink(m[1]);
    if (x.link === want) return x;
    changed = true;
    const y = Object.assign({}, x, { link: want });
    if (x.link && !y.source && !String(x.link).startsWith(SITE_URL)) y.source = x.link;
    return y;
  });
  return { list, changed };
}

/* 每日完整內容檔（data/daily/<YYYYMMDD>.json）：內容相同不重寫。回傳是否有寫入。 */
export function writeDayFile(daily, dir = DAY_DIR) {
  const ymd = String((daily && daily.date) || "").replace(/\D/g, "");
  if (ymd.length !== 8 || !Array.isArray(daily.sections) || !daily.sections.length) return false;
  const strip = (o) => JSON.stringify(Object.assign({}, o, { updatedAt: "" }));
  const file = `${dir}/${ymd}.json`;
  try { if (strip(JSON.parse(readFileSync(file, "utf8"))) === strip(daily)) return false; } catch { /* 尚無檔案 */ }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(daily) + "\n");
  return true;
}

/* 歷期彙整中還沒有完整內容檔的日期（新到舊，最多 limit 筆、只看 maxDays 天內）。 */
export function missingDays(arch, haveYmds, todayYmd, { limit = 40, maxDays = 90 } = {}) {
  const have = new Set(haveYmds || []);
  const t = Date.UTC(+todayYmd.slice(0, 4), +todayYmd.slice(4, 6) - 1, +todayYmd.slice(6, 8));
  const out = [];
  for (const x of Array.isArray(arch) ? arch : []) {
    const m = String((x && x.no) || "").match(/^daily-(\d{8})$/);
    if (!m || have.has(m[1]) || m[1] === todayYmd) continue;
    const d = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8));
    if ((t - d) / 86400000 > maxDays) continue;
    out.push(m[1]);
  }
  return out.sort().reverse().slice(0, limit);
}
/* 以 no 新增或覆寫一筆，並維持日期新到舊。回傳 { list, changed }。 */
export function upsertArchive(arch, entry) {
  const list = (Array.isArray(arch) ? arch : []).slice();
  const i = list.findIndex((x) => String(x.no) === String(entry.no));
  if (i >= 0 && JSON.stringify(list[i]) === JSON.stringify(entry)) return { list, changed: false };
  if (i >= 0) list[i] = entry; else list.push(entry);
  const num = (x) => Number(String(x.date || "").replace(/\D/g, "")) || 0;
  list.sort((a, b) => num(b) - num(a));
  return { list, changed: true };
}
function readArchive() {
  try { const a = JSON.parse(readFileSync(ARCHIVE, "utf8")); return Array.isArray(a) ? a : []; } catch { return []; }
}
/* 把一期日報寫入歷期彙整（當日也寫，歷期彙整當天就看得到）。 */
export function archiveDaily(daily) {
  if (!daily || !daily.date) return false;
  const { list, changed } = upsertArchive(readArchive(), archiveEntry(daily));
  if (changed) writeFileSync(ARCHIVE, JSON.stringify(list, null, 2) + "\n");
  return changed;
}

/* ---------- 前一日移入歷期彙整（以 no 去重；已存在者不覆寫） ---------- */
export function rollArchive(prev) {
  if (!prev || !prev.date) return false;
  const arch = readArchive();
  const entry = archiveEntry(prev);
  if (arch.some((x) => String(x.no) === entry.no)) return false;
  writeFileSync(ARCHIVE, JSON.stringify(upsertArchive(arch, entry).list, null, 2) + "\n");
  return true;
}

/* ---------- 同步首頁 focus.json 的日報卡片 ---------- */
export function patchFocus(daily) {
  let focus;
  try { focus = JSON.parse(readFileSync(FOCUS, "utf8")); } catch { return false; }
  if (!focus || !Array.isArray(focus.items)) return false;
  const it = focus.items.find((x) => x.tag === "日報" || (x.title || "").includes("艾倫極光日報"));
  if (!it) return false;
  // 卡片簡述：取前三個主題標題（去除「 / IoT」等後綴）串接，約 10 餘字。
  const desc = (daily.sections || []).slice(0, 3).map((s) => String(s.title || "").replace(/\s*[\/·].*$/, "").trim()).filter(Boolean).join("・").slice(0, 18);
  it.desc = desc || it.desc;
  it.summary = daily.summary;
  it.meta = `${daily.date} · 每日速報`;
  it.link = SITE_URL + "daily.html";
  focus.updatedAt = new Date().toISOString();
  writeFileSync(FOCUS, JSON.stringify(focus, null, 2) + "\n");
  return true;
}

/* ---------- 伺服器端主流程（讀 Drive → 更新檔案） ---------- */
async function main() {
  const SA = process.env.GDRIVE_SERVICE_ACCOUNT;
  const keep = (reason) => { console.error(reason + " → 維持現有 " + DAILY + " 不變。"); process.exit(0); };
  if (!SA) keep("未提供 GDRIVE_SERVICE_ACCOUNT");

  let google;
  try { ({ google } = await import("googleapis")); } catch (e) { keep("無法載入 googleapis：" + e.message); }

  let drive;
  try {
    const auth = new google.auth.GoogleAuth({ credentials: JSON.parse(SA), scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
    drive = google.drive({ version: "v3", auth });
  } catch (e) { keep("服務帳戶金鑰無效：" + e.message); }

  const list = async (q, fields) => (await drive.files.list({
    q: q + " and trashed=false", fields: `files(${fields})`, pageSize: 1000,
    supportsAllDrives: true, includeItemsFromAllDrives: true,
  })).data.files || [];
  const childFolder = async (name, parentId) => {
    const l = await list(`name='${name.replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name");
    return l[0] ? l[0].id : null;
  };
  const exportDoc = async (fileId) => {
    const res = await drive.files.export({ fileId, mimeType: "text/markdown" }, { responseType: "text" });
    return typeof res.data === "string" ? res.data : String(res.data || "");
  };

  let rootId;
  try {
    const roots = await list("name='AllenI3Aurora' and mimeType='application/vnd.google-apps.folder'", "id,name");
    if (!roots.length) keep("找不到（或未分享）AllenI3Aurora 資料夾給服務帳戶");
    rootId = roots[0].id;
  } catch (e) { keep("Drive 讀取失敗：" + e.message); }

  let dayParent = rootId;
  for (const seg of ["newsletter", "day"]) { dayParent = dayParent && (await childFolder(seg, dayParent)); }
  if (!dayParent) keep("找不到 newsletter/day 資料夾");

  // 同一天的資料夾全部都要（Drive 上可能有兩個，撞名的會被改成「20261229 2」）。
  let dayFolders = null;
  const childFolders = async (ymd) => {
    if (!dayFolders) dayFolders = await list(`'${dayParent}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name");
    return dayFolderIds(dayFolders, ymd);
  };
  const filesOf = async (ymd) => {
    const out = [];
    for (const id of await childFolders(ymd)) out.push(...await list(`'${id}' in parents`, "id,name,mimeType,webViewLink"));
    return out;
  };
  const downloadText = async (fileId) => {
    const res = await drive.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "text" });
    return typeof res.data === "string" ? res.data : String(res.data || "");
  };
  /* 讀某一天的日報 → data/daily.json 形狀的物件；讀不到或解析不出來回傳 { error }。 */
  const loadDay = async (ymd) => {
    const src = pickDailySource(await filesOf(ymd), ymd);
    if (!src) return { error: `newsletter/day/${ymd} 內找不到艾倫極光日報（md 或 Google 文件）` };
    let text;
    try { text = src.kind === "md" ? await downloadText(src.file.id) : await exportDoc(src.file.id); }
    catch (e) { return { error: `讀取 ${ymd} 日報原文失敗：` + e.message }; }
    const parsed = parseDaily(text);
    if (!parsed.sections.length) return { error: `解析 ${ymd} 日報內容失敗（無主題區塊）` };
    const link = (src.styled && src.styled.webViewLink) || src.file.webViewLink || "";
    // 日期一律以資料夾（台北日）為準；內文日期只在資料夾讀不到時才用。
    return { daily: buildDailyJson(parsed, ymd, { source: link }), kind: src.kind };
  };

  // ---- 補登歷期：只重建歷期彙整卡片，不動 data/daily.json ----
  const backfill = Number(process.env.BACKFILL_DAYS || (process.argv.includes("--backfill") ? process.argv[process.argv.indexOf("--backfill") + 1] : 0)) || 0;
  if (backfill > 0) {
    let n = 0;
    for (let i = Math.min(backfill, 60); i >= 1; i--) {
      const ymd = taipeiYmd(new Date(Date.now() - i * 86400000));
      const r = await loadDay(ymd);
      if (r.error) { console.log("補登略過：" + r.error); continue; }
      writeDayFile(r.daily);
      if (archiveDaily(r.daily)) { n++; console.log(`已補登歷期彙整：${r.daily.date}（${r.kind}）`); }
    }
    console.log(`補登完成：更新 ${n} 筆。`);
  }

  // ---- 歷期卡片改連站內頁面＋自動補齊每日完整內容檔（daily.html?d= 讀取；每輪最多 40 天） ----
  const today = taipeiYmd();
  try {
    const mig = migrateArchive(readArchive());
    if (mig.changed) { writeFileSync(ARCHIVE, JSON.stringify(mig.list, null, 2) + "\n"); console.log("歷期彙整卡片已改連站內 daily.html?d="); }
    let have = [];
    try { have = readdirSync(DAY_DIR).map((f) => (f.match(/^(\d{8})\.json$/) || [])[1]).filter(Boolean); } catch { have = []; }
    for (const ymd of missingDays(mig.list, have, today)) {
      const r0 = await loadDay(ymd);
      if (r0.error) { console.log("完整內容略過：" + r0.error); continue; }
      if (writeDayFile(r0.daily)) console.log(`已寫入 ${DAY_DIR}/${ymd}.json（${r0.kind}）`);
    }
  } catch (e) { console.error("補齊每日完整內容失敗（略過）：" + e.message); }

  // ---- 當日 ----
  const r = await loadDay(today);
  if (r.error) keep(r.error);
  const daily = r.daily;

  let prev = null;
  try { prev = JSON.parse(readFileSync(DAILY, "utf8")); } catch { prev = null; }
  // 前一日若還沒進歷期彙整（例如當天沒讀到原文）才補一筆；已存在者不覆寫。
  if (prev && prev.date && prev.date !== daily.date) { if (rollArchive(prev)) console.log("已將前一日移入 data/daily-archive.json：", prev.date); }

  // 內容沒變就不重寫（避免只有 updatedAt 不同的空提交）。
  const same = (a, b) => JSON.stringify(Object.assign({}, a, { updatedAt: "" })) === JSON.stringify(Object.assign({}, b, { updatedAt: "" }));
  if (prev && same(prev, daily)) console.log(`${DAILY} 已是 ${daily.date} 最新內容，不重寫。`);
  else {
    writeFileSync(DAILY, JSON.stringify(daily, null, 2) + "\n");
    console.log(`已更新 ${DAILY}（${daily.date}，${daily.sections.length} 個主題區塊，來源 ${r.kind}）`);
    if (patchFocus(daily)) console.log("已同步 focus.json 日報卡片");
  }
  if (writeDayFile(daily)) console.log(`已寫入 ${DAY_DIR}/${today}.json`);
  if (archiveDaily(daily)) console.log("已將當日日報寫入歷期彙整：", daily.date);
}

// 僅在直接執行時跑主流程；被 import（測試）時只匯出純函式。
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e); try { readFileSync(DAILY); process.exit(0); } catch { process.exit(1); } });
}
