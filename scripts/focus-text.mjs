/* 今日關注動態：來源文字檔 → 卡片說明／摘要／重點（純函式，供 update-focus.mjs 與測試共用）。 */
import { cutInternalTail } from "./mail/reader-safe.mjs";

const DESC_MAX = 18; // 約 10 餘字上限
const SUMMARY_MAX = 125; // 社群分享文字摘要上限（約 125 字元）

/** 日期資料夾清單 → 最新一天與其全部資料夾 id。同名資料夾可能不只一個（Mac 同步與雲端連接器各建一個、
    成品分散在兩邊），要一起讀，不能只取第一個。today 有資料夾就用 today。 */
export function mergeDayFolders(folders, today) {
  const days = folders.filter((f) => /^\d{8}$/.test(f.name));
  const ymd = days.some((f) => f.name === today) ? today : days.map((f) => f.name).sort().pop();
  return ymd ? { ymd, ids: days.filter((f) => f.name === ymd).map((f) => f.id) } : null;
}

/* 清理一行文字：移除 URL、markdown 記號、表情符號、多餘空白。 */
export function cleanLine(s) {
  return String(s)
    .replace(/https?:\/\/\S+/g, "")
    .replace(/🔺\s*(?=\d)/gu, "+").replace(/🔻\s*(?=\d)/gu, "-") // 漲跌箭頭緊接數字 → 正負號，去 emoji 後仍看得出方向
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "") // emoji（代理對）
    .replace(/[#>*_`~\\]/g, "")
    .replace(/[｜|─—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* 自來源文字內容擷取「約 10 字」的簡要內容；找不到合適內容回傳空字串。
   策略：跳過標題／分隔／宣告等非內文行（含中文字數不足者），取首個內文行，
   於 8～上限字之間的標點處收尾，形成通順短句。 */
const SKIP = /(社群分享文案|社群文案|每日分析報表|K 值由下往上|且皆向上|季達標|建議搭配圖片|盤後速報|盤前速報|每日科技|資料日期說明|資料說明|目標日期|補產出|發布日|休市|本篇|提示|重點摘要|今日重點|三項訊號|風險提醒|非投資建議|艾倫極光日報|艾倫極光報報|艾倫報報|ALLEN|排行總覽|Facebook|Instagram|建議|來源[:：]|版$)/;
export function extractDesc(raw) {
  const lines = cutInternalTail(raw).split(/\r?\n/).map(cleanLine).filter(Boolean);
  for (const ln of lines) {
    if (SKIP.test(ln)) continue;
    const cjk = (ln.match(/[一-鿿]/g) || []).length;
    if (cjk < 6) continue;                       // 需足夠中文，濾掉標籤／分隔行
    // 開頭就有完整一句（。！）→ 整句收尾、不加「…」。
    const head = ln.slice(0, DESC_MAX + 4);
    const full = head.match(/^.{5,}?[。！]/);
    if (full) return full[0].slice(0, -1);
    // 否則於 6～上限字之間最後一個標點處收尾；無標點則硬切（不切在數字中間）。
    let cut = -1, re = /[，。！、；：]/g, m;
    while ((m = re.exec(head))) { if (m.index >= 6 && m.index <= DESC_MAX) cut = m.index; }
    let out = cut >= 0 ? head.slice(0, cut) : ln.slice(0, DESC_MAX);
    if (cut < 0 && /[\d.,]$/.test(out) && /^[\d.,%]/.test(ln.slice(DESC_MAX))) out = out.replace(/[（(]?[-+−]?[\d.,]+$/, "").trim() || out;
    if (ln.length > out.length) out += "…";
    return out;
  }
  return "";
}

/* 自來源文字內容擷取「約 125 字元」的社群分享摘要；找不到合適內容回傳空字串。
   累積數行內文（跳過標題／宣告等非內文行）串成通順短文，於上限處收尾。 */
export function extractSummary(raw) {
  const lines = cutInternalTail(raw).split(/\r?\n/).map(cleanLine).filter(Boolean);
  const picked = [];
  let total = 0;
  for (const ln of lines) {
    if (SKIP.test(ln)) continue;
    if ((ln.match(/[一-鿿]/g) || []).length < 6) continue; // 需足夠中文，濾掉標籤／分隔行
    picked.push(ln);
    total += ln.length + 1;
    if (total >= SUMMARY_MAX) break;
  }
  if (!picked.length) return "";
  let out = picked.reduce((a, b) => a + (/[，。！？；：、]$/.test(a) ? "" : "，") + b);
  if (out.length > SUMMARY_MAX) out = out.slice(0, SUMMARY_MAX - 1) + "…";
  return out;
}

/* 自來源文字內容擷取數行「內文重點」，供日報頁面（daily.html）條列顯示。
   逐行清理、跳過標題／宣告等非內文行，回傳前幾行足夠中文的內文。 */
const HL_MAX = 60; // 單則重點字數上限
export function extractLines(raw, max = 4) {
  const lines = cutInternalTail(raw).split(/\r?\n/).map(cleanLine).filter(Boolean);
  const picked = [];
  for (const ln of lines) {
    if (SKIP.test(ln)) continue;
    if ((ln.match(/[一-鿿]/g) || []).length < 6) continue; // 需足夠中文，濾掉標籤／分隔行
    picked.push(ln.length > HL_MAX ? ln.slice(0, HL_MAX) + "…" : ln);
    if (picked.length >= max) break;
  }
  return picked;
}
