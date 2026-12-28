/* =====================================================================
   今日關注動態 — 定時更新腳本（伺服器端，由 GitHub Actions 執行）。

   比照 TAIEX／運動：伺服器端讀取 Google Drive，將「今日」的內容彙整成
   同源 data/focus.json 供前端讀取，作為儀表板「今日關注動態」的資料來源。

   每一則除標題外，另附：
   - link：連結到該來源當日的代表檔案（可點擊開啟內容）。
   - desc：約 10 字的簡要內容（自來源文字檔擷取，失敗則用預設）。

   資料來源（Google Drive，皆以 YYYYMMDD＝今日 命名的日期資料夾）：
     AllenI3Aurora/finance/TSMPreBrief/YYYYMMDD/  台股盤前速報
     AllenI3Aurora/finance/heatmap/YYYYMMDD/      台股熱力圖
     AllenI3Aurora/finance/stockradar/YYYYMMDD/   選股雷達
     AllenI3Aurora/newsletter/day/YYYYMMDD/       每日日報
   另有第五則「每日來一股」：讀同源 data/dailypick/latest.json（不經 Drive）。
   產業資金動能（data/industryflow.json）與午報（data/noon.json）同樣讀同源檔。
   熱力圖、選股雷達另以 content 分支送審包備援：日期比 Drive 新時採用（見 content-package.mjs）。
   若當日資料夾尚未產生，該來源退回「最近一個日期資料夾」，並於說明標註
   實際日期；全部皆無則保留現有 data/focus.json（不覆蓋）。

   授權：需以 Google 服務帳戶（Service Account）唯讀存取上述資料夾，
   金鑰（JSON 全文）由 GitHub Actions Secrets 提供：GDRIVE_SERVICE_ACCOUNT。
   詳見 docs/GDRIVE_SETUP_SOP.md。未設定或讀取失敗時，維持現有檔案不變。
   ===================================================================== */
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { focusItem as dailypickFocusItem, insertFocus } from "./dailypick/latest-core.mjs";
import { noonFocusItem, insertNoonFocus } from "./noon/noon-core.mjs";
import { industryFocusItem, insertIndustryFocus } from "./industryflow/site-core.mjs";
import { listTree, readBlob, packageDates, packageFiles, preferPackage, parseRadarCaption } from "./content-package.mjs";
import { cutInternalTail } from "./mail/reader-safe.mjs";
import { parseTaiex, parseTpex, buildNote } from "./heatmap/index-parse.mjs";

const OUT = "data/focus.json";
const REPO = process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora";
const SA = process.env.GDRIVE_SERVICE_ACCOUNT;
const DESC_MAX = 18; // 約 10 餘字上限
const SUMMARY_MAX = 125; // 社群分享文字摘要上限（約 125 字元）
// 本站前台網址：熱力圖等來源會連此處的站內頁面（HTML）。
// 艾倫極光日報則直接連 Google Drive 最近一日的日報文章（見 SOURCES.newsletter）。
const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";

function keepExisting(reason) {
  console.error(reason + " → 維持現有 " + OUT + " 不變。");
  process.exit(0);
}

/* 台北時區今日 YYYYMMDD。 */
function taipeiYmd(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}`;
}
const ymdDisplay = (ymd) => `${ymd.slice(0, 4)}.${ymd.slice(4, 6)}.${ymd.slice(6, 8)}`;

/* 四個來源：Drive 路徑、卡片樣式、代表檔（link）與文字檔（desc）挑選規則。 */
const SOURCES = [
  {
    key: "prebrief", path: ["finance", "TSMPreBrief"], tag: "盤前", tone: "insight", icon: "bell",
    title: "台股盤前速報", note: "盤前速報", descFallback: "台股開盤前重點速報",
    // 連結連本站前台盤前速報頁面（prebrief.html：摘要＋盤前重點條列＋開啟完整速報）。
    site: true, sitePath: "prebrief.html",
    // Drive 當日成品：完整報告為「台股盤前速報_YYYYMMDD.html」（另有 .md 與 Google 文件）
    // ——data/prebrief.json 的 source（完整速報連結）依此挑選。
    linkPatterns: [/盤前速報_\d{8}\.html?$/i, /盤前速報.*\.html?$/i, /PreBrief.*\.html?$/i],
    sourcePatterns: [/盤前速報_\d{8}\.html?$/i, /盤前速報.*\.html?$/i, /PreBrief.*\.html?$/i, /盤前速報.*\.md$/i],
    textPatterns: [/SocialPost.*PreBrief.*\.txt$/i, /SocialPost.*\.txt$/i, /盤前速報.*\.txt$/i, /\.txt$/i],
    // 前台頁面以 data/prebrief.json 的 image 顯示「Drive 當日圖卡」；以下樣式挑出代表圖檔
    // （優先 FB 版）。當日資料夾沒有圖檔時 image 留空，前台退回站內品牌圖卡
    // assets/prebrief/prebrief-card.png（scripts/prebrief/render_prebrief_card.py 產出）。
    imgCard: [/PreBrief.*FB.*\.(png|jpe?g)$/i, /盤前速報.*FB.*\.(png|jpe?g)$/i, /PreBrief.*\.(png|jpe?g)$/i, /盤前速報.*\.(png|jpe?g)$/i, /\.(png|jpe?g)$/i],
  },
  {
    key: "heatmap", path: ["finance", "heatmap"], tag: "理財", tone: "insight", icon: "chart",
    title: "台股熱力圖 · 上市／上櫃", note: "市值熱力圖", descFallback: "台股上市櫃市值熱力圖",
    // 連結改連本站前台熱力圖頁面（HTML 連結說明＋上市/上櫃熱力圖）；linkPatterns 僅供退回。
    site: true, sitePath: "heatmap.html",
    pkg: { root: "content/heatmap", caption: "fb.txt", textName: "SocialPost_Listed_fb.txt" },
    linkPatterns: [/Heatmap.*Listed.*FB.*\.png$/i, /Heatmap.*\.png$/i],
    textPatterns: [/SocialPost.*Listed.*\.txt$/i, /SocialPost.*\.txt$/i],
    // 前台頁面以 data/heatmap.json 取得「Drive 最新圖」；以下樣式挑出上市／上櫃 FB 圖檔。
    imgListed: [/Heatmap.*Listed.*FB.*\.png$/i, /Heatmap.*(TWSE|上市).*FB.*\.png$/i, /Heatmap.*FB.*\.png$/i],
    imgOtc: [/Heatmap.*(OTC|TPEx|上櫃).*FB.*\.png$/i],
  },
  {
    key: "stockradar", path: ["finance", "stockradar"], tag: "選股", tone: "intelligence", icon: "compass",
    title: "台股選股雷達", note: "訊號雷達", descFallback: "台股 TOP10 訊號排行",
    // 連結改連本站前台選股雷達頁面（HTML 說明 TOP10 分析＋一鍵分享）；linkPatterns 供 stockradar.json 挑圖與退回。
    site: true, sitePath: "stockradar.html",
    pkg: { root: "content/stockradar", caption: "ig.txt", textName: "caption_ig.txt" },
    linkPatterns: [/StockRadar_IG_\d{4}-\d{2}-\d{2}\.png$/i, /StockRadar.*\d{4}-\d{2}-\d{2}\.png$/i, /StockRadar.*\.png$/i],
    // stockradar.json 的 source（前台「查看完整訊號雷達原始資料」連結）優先指向當日
    // 完整 HTML 報表 StockRadar_TOP_YYYY-MM-DD.html，其次任一 StockRadar_TOP*.html。
    sourcePatterns: [/StockRadar_TOP_\d{4}-\d{2}-\d{2}\.html?$/i, /StockRadar_TOP.*\.html?$/i],
    textPatterns: [/caption.*\.txt$/i, /\.txt$/i],
    // 前台頁面以 data/stockradar.json 取得「Drive 最新雷達圖」；以下樣式挑出代表圖檔（優先 IG 版）。
    imgRadar: [/StockRadar_IG_\d{4}-\d{2}-\d{2}\.png$/i, /StockRadar.*IG.*\.png$/i, /StockRadar.*\d{4}-\d{2}-\d{2}\.png$/i, /StockRadar.*\.png$/i],
  },
  {
    key: "newsletter", path: ["newsletter", "day"], tag: "日報", tone: "illumination", icon: "paper",
    title: "艾倫極光日報", note: "每日速報", descFallback: "每日科技旅行攝影音樂動態",
    // 連結改連本站前台日報頁面（daily.html：顯示摘要內容與關鍵字 hashtag，附一鍵分享）。
    // linkPatterns 供 data/daily.json 挑出 Drive 當日代表文章（source，可看完整原文）與退回。
    site: true, sitePath: "daily.html",
    // Drive 當日 newsletter/day/YYYYMMDD 的代表文章：優先「艾倫極光日報_YYYYMMDD.pdf」品牌成品，
    // 其次任一 PDF，再退回品牌 HTML／markdown。註：日期資料夾內另有 email_draft.html／
    // pdf_source.html 等內部草稿檔，故不採一般 .html 樣式，避免連到草稿而非成品。
    linkPatterns: [/艾倫極光日報.*\.pdf$/i, /日報.*\.pdf$/i, /\.pdf$/i, /艾倫極光日報.*\.html?$/i, /日報.*\.html?$/i, /\.md$/i],
    // 摘要／內文重點自當日文字檔擷取：日報成品為 PDF（無法以文字讀取），故比照
    // 熱力圖／選股雷達，優先讀社群貼文文字檔（SocialPost／caption／日報 .txt），
    // 再退回任一 .txt 或 .md；找不到才用通用速報摘要。
    textPatterns: [/SocialPost.*\.txt$/i, /caption.*\.txt$/i, /艾倫極光日報.*\.txt$/i, /日報.*\.txt$/i, /\.txt$/i, /\.md$/i],
    // 前台頁面以 data/daily.json 取得「Drive 最新封面圖」；以下樣式挑出代表封面圖檔。
    imgCover: [/艾倫極光日報.*\.(png|jpe?g)$/i, /日報.*\.(png|jpe?g)$/i, /cover.*\.(png|jpe?g)$/i, /\.(png|jpe?g)$/i],
  },
];

/* 清理一行文字：移除 URL、markdown 記號、表情符號、多餘空白。 */
function cleanLine(s) {
  return String(s)
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "") // emoji（代理對）
    .replace(/[#>*_`~\\]/g, "")
    .replace(/[｜|─—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* 自來源文字內容擷取「約 10 字」的簡要內容；找不到合適內容回傳空字串。
   策略：跳過標題／分隔／宣告等非內文行（含中文字數不足者），取首個內文行，
   於 8～上限字之間的標點處收尾，形成通順短句。 */
const SKIP = /(社群分享文案|建議搭配圖片|盤後速報|盤前速報|每日科技|資料日期說明|資料說明|目標日期|補產出|發布日|休市|本篇|提示|重點摘要|今日重點|三項訊號|風險提醒|非投資建議|艾倫極光日報|艾倫極光報報|艾倫報報|ALLEN|排行總覽|Facebook|Instagram|建議|來源[:：]|版$)/;
function extractDesc(raw) {
  const lines = cutInternalTail(raw).split(/\r?\n/).map(cleanLine).filter(Boolean);
  for (const ln of lines) {
    if (SKIP.test(ln)) continue;
    const cjk = (ln.match(/[一-鿿]/g) || []).length;
    if (cjk < 6) continue;                       // 需足夠中文，濾掉標籤／分隔行
    // 於 8～上限字之間的最後一個標點處收尾；無標點則硬切。
    const head = ln.slice(0, DESC_MAX + 4);
    let cut = -1, re = /[，。！、；：]/g, m;
    while ((m = re.exec(head))) { if (m.index >= 8 && m.index <= DESC_MAX) cut = m.index; }
    let out = cut >= 0 ? head.slice(0, cut) : ln.slice(0, DESC_MAX);
    if (ln.length > out.length) out += "…";
    return out;
  }
  return "";
}

/* 自來源文字內容擷取「約 125 字元」的社群分享摘要；找不到合適內容回傳空字串。
   累積數行內文（跳過標題／宣告等非內文行）串成通順短文，於上限處收尾。 */
function extractSummary(raw) {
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
  let out = picked.join("，");
  if (out.length > SUMMARY_MAX) out = out.slice(0, SUMMARY_MAX - 1) + "…";
  return out;
}

/* 自來源文字內容擷取數行「內文重點」，供日報頁面（daily.html）條列顯示。
   逐行清理、跳過標題／宣告等非內文行，回傳前幾行足夠中文的內文。 */
const HL_MAX = 60; // 單則重點字數上限
function extractLines(raw, max = 4) {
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

/* 自來源文字內容擷取 hashtag 列（供盤前速報頁分享文案）：由後往前找
   含兩個以上「#標籤」的行，回傳以空白相連的標籤字串；找不到回傳空字串。 */
function extractHashtags(raw) {
  const lines = String(raw).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const tags = lines[i].match(/#[^\s#，。、]+/g);
    if (tags && tags.length >= 2) return tags.join(" ");
  }
  return "";
}

/* 自選股雷達當日完整 HTML 報表（StockRadar_TOP_YYYY-MM-DD.html）解析 TOP10 明細，
   供 data/stockradar.json 前台頁面條列顯示個股與五項訊號（gc/ma/om/rev/eps）。
   報表版型會隨產出批次不同而變動，故同時支援兩種版型並自動判別，解析不出足夠
   列數時回傳空陣列（呼叫端會保留原有 top10 不覆蓋）：
   (A) 分欄版：每列約 18+ 個 <td>，五項訊號各自獨立成欄（儲存格內容以「是／否」開頭）。
   (B) 標籤版：每列約 10~12 個 <td>，KD／均線／營益率等訊號以「標籤：是／否」形式
       集中於少數儲存格（如「營益率>10%：4/4 是」「黃金交叉：否」）。 */
function parseStockradarTop10(html) {
  const stripTags = (s) => String(s)
    .replace(/<[^>]*>/g, " ")
    .replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim();
  const startsYes = (s) => String(s).trim().charAt(0) === "是";
  const shortName = (cell) => {
    // 先去除市場別標記（上市／上櫃／上市櫃／興櫃），避免併入股名（如「聯茂 上市」）。
    const s = String(cell).replace(/[\s（(]*(上市櫃|上市|上櫃|興櫃)[\s）)]*/g, " ").trim();
    const paren = s.match(/[（(]([^）)]{1,12})[）)]\s*$/) || s.match(/[（(]([^）)]{1,12})[）)]/);
    if (paren) return paren[1];
    return s.replace(/(股份有限公司|股份|有限公司|控股).*$/, "").trim();
  };
  const changeOf = (cell) => {
    const pv = String(cell).match(/([-+]?\d+(?:\.\d+)?)\s*%/);
    const neg = /▼/.test(cell) || (pv && pv[1].startsWith("-"));
    return { changePct: pv ? (neg ? "-" : "+") + pv[1].replace(/^[-+]/, "") + "%" : "", up: !neg };
  };
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(html))) {
    const cells = [];
    const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let c;
    while ((c = cellRe.exec(m[1]))) cells.push(stripTags(c[1]));
    if (cells.length < 6) continue;                     // 表頭（<th>）或不完整列
    // 代碼與其欄位索引：含 TPE/TWSE 等前綴或純數字代碼的儲存格。
    const codeIdx = cells.findIndex((x) => /(?:TPE|TWSE|TWO|TPO|OTC)[：:]?\s*\d{4,6}/.test(x) || /^\s*\d{4,6}\s*$/.test(x));
    const codeCell = codeIdx >= 0 ? cells[codeIdx] : (cells[2] || cells[1] || "");
    const codeMatch = String(codeCell).match(/(\d{4,6})/);
    if (!codeMatch) continue;
    let name, changePct, up, signals = [];
    // 單一訊號儲存格是否「達標」：以「是」開頭為真；「否／資料不足／無資料／N/A」為否；
    // 否則看 x/4 達標季數（≥3 為達標）。
    const cellMet = (s) => {
      s = String(s).trim();
      if (s.charAt(0) === "是") return true;
      if (s.charAt(0) === "否" || /資料不足|無資料|N\/?A/i.test(s)) return false;
      const cnt = s.match(/([0-4])\s*\/\s*4/);
      return cnt ? Number(cnt[1]) >= 3 : false;
    };
    if (cells.length >= 15) {
      // 版型 A：分欄（每項訊號各自成欄）。前段欄數會因是否含「日期」欄而不同，故一律
      // 以「自右往左」定位訊號欄：倒數 1=短評、2=EPS年增、3=營收年增、4=營益率、
      // 5=均線多頭、6=散戶、7=大戶、8=KD黃金交叉。名稱取代碼欄的下一欄。
      const L = cells.length;
      name = shortName(cells[codeIdx >= 0 ? codeIdx + 1 : 3]);
      const pctCell = cells.find((x) => /[▲▼]/.test(x)) || cells[codeIdx >= 0 ? codeIdx + 4 : 6] || "";
      ({ changePct, up } = changeOf(pctCell));
      if (cellMet(cells[L - 8])) signals.push("gc");
      if (cellMet(cells[L - 5])) signals.push("ma");
      if (cellMet(cells[L - 4])) signals.push("om");
      if (cellMet(cells[L - 3])) signals.push("rev");
      if (cellMet(cells[L - 2])) signals.push("eps");
    } else {
      // 版型 B：標籤（少數儲存格集中呈現，以「標籤：是/否」或「x/4」表示）。
      const nameCell = cells.find((x) => /[（(][^）)]{1,12}[）)]/.test(x) && /[一-鿿]/.test(x) && !/[：:]/.test(x)) || cells[2] || "";
      name = shortName(nameCell);
      const pctCell = cells.find((x) => /[▲▼]/.test(x)) || cells.find((x) => /[-+]?\d+(?:\.\d+)?\s*%[）)]/.test(x)) || "";
      ({ changePct, up } = changeOf(pctCell));
      const rowText = cells.join(" ");
      const met = (label) => {
        const seg = (rowText.match(new RegExp(label + "[^\\n]{0,26}")) || [""])[0];
        const tail = seg.replace(new RegExp("^.*?" + label), "");
        const yn = tail.match(/(是|否)/);
        if (yn) return yn[1] === "是";
        const cnt = tail.match(/([0-4])\s*\/\s*4/);
        return cnt ? Number(cnt[1]) >= 3 : false;
      };
      const gseg = (rowText.match(/黃金交叉[^\n]{0,8}/) || [""])[0];
      if (/是/.test(gseg) && !/否/.test(gseg)) signals.push("gc");
      const maCell = cells.find((x) => /(半年線|半年|四線|多頭排列|均線)/.test(x));
      if ((maCell && (startsYes(maCell) || /多頭[^否]{0,8}是/.test(maCell) || /是[^否]{0,8}(月|季|均)/.test(maCell))) || met("均線多頭") || met("均線")) signals.push("ma");
      if (met("營益率")) signals.push("om");
      if (met("營收年增")) signals.push("rev");
      if (met("EPS年增") || met("EPS")) signals.push("eps");
    }
    rows.push({ code: codeMatch[1], name, changePct, up: !!up, signals });
    if (rows.length >= 10) break;
  }
  return rows;
}

async function main() {
  if (!SA) keepExisting("未提供 GDRIVE_SERVICE_ACCOUNT");

  let google;
  try { ({ google } = await import("googleapis")); }
  catch (e) { keepExisting("無法載入 googleapis 套件：" + e.message); }

  let drive;
  try {
    const credentials = JSON.parse(SA);
    const auth = new google.auth.GoogleAuth({
      credentials, scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    });
    drive = google.drive({ version: "v3", auth });
  } catch (e) { keepExisting("服務帳戶金鑰無效：" + e.message); }

  const listChildren = async (q, fields) => {
    const res = await drive.files.list({
      q: q + " and trashed=false", fields: `files(${fields})`, pageSize: 200,
      supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    return res.data.files || [];
  };
  const childFolder = async (name, parentId) => {
    const esc = name.replace(/'/g, "\\'");
    const l = await listChildren(`name='${esc}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name");
    return l[0] ? l[0].id : null;
  };
  const readText = async (fileId) => {
    const res = await drive.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "text" });
    return typeof res.data === "string" ? res.data : String(res.data || "");
  };

  let rootId;
  try {
    const roots = await listChildren("name='AllenI3Aurora' and mimeType='application/vnd.google-apps.folder'", "id,name");
    if (!roots.length) keepExisting("找不到（或未分享）AllenI3Aurora 資料夾給服務帳戶");
    rootId = roots[0].id;
  } catch (e) { keepExisting("Drive 讀取失敗：" + e.message); }

  const today = taipeiYmd();
  const driveThumb = (f) => (f && f.url) || (f && f.id ? `https://drive.google.com/thumbnail?id=${f.id}&sz=w1600` : "");
  const textOf = (f) => (f.text != null ? f.text : readText(f.id));
  const items = [];

  for (const src of SOURCES) {
    try {
      let parent = rootId;
      for (const seg of src.path) { parent = parent && (await childFolder(seg, parent)); }
      if (!parent) continue;

      // 優先今日；否則取最近一個 YYYYMMDD 日期資料夾。
      let dateId = await childFolder(today, parent);
      let dateYmd = today;
      if (!dateId) {
        const dates = (await listChildren(`'${parent}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name"))
          .filter((f) => /^\d{8}$/.test(f.name)).sort((a, b) => (a.name < b.name ? 1 : -1));
        if (!dates.length) continue;
        dateId = dates[0].id; dateYmd = dates[0].name;
      }

      let files = await listChildren(`'${dateId}' in parents`, "id,name,mimeType,webViewLink");

      // 備援：content 分支送審包比 Drive 新（Drive 同步中斷）→ 改用送審包的圖卡與文案。
      let fromPkg = false;
      if (src.pkg) {
        try {
          const tree = listTree(src.pkg.root);
          const ymd = packageDates(tree, src.pkg.root, today)[0];
          const has = (pats) => !pats || files.some((f) => pats.some((p) => p.test(f.name)));
          const ready = [src.imgListed, src.imgOtc, src.imgRadar, src.textPatterns].every(has);
          if (preferPackage(ymd, dateYmd, ready)) {
            const text = readBlob(`${src.pkg.root}/${ymd}/${src.pkg.caption}`);
            files = packageFiles({ tree, ymd, repo: REPO, text, ...src.pkg });
            console.log(`來源 ${src.key}：Drive 停在 ${dateYmd}，改用 content 分支送審包 ${ymd}`);
            dateYmd = ymd; fromPkg = true;
          }
        } catch (e) { console.error(`來源 ${src.key} 送審包備援失敗（沿用 Drive）：`, e.message); }

        // 不倒退：已上線的日期比這輪讀到的還新（content 分支偶發讀不到）→ 沿用已上線內容。
        let live = null;
        try { live = JSON.parse(readFileSync(`data/${src.key}.json`, "utf8")); } catch { live = null; }
        const liveYmd = String((live && live.date) || "").replace(/\D/g, "");
        if (/^\d{8}$/.test(liveYmd) && liveYmd > dateYmd && liveYmd <= today) {
          console.log(`來源 ${src.key}：已上線 ${liveYmd} 比本輪讀到的 ${dateYmd} 新，沿用已上線內容`);
          items.push({
            tag: src.tag, tone: src.tone, title: src.title, desc: live.desc || src.descFallback, summary: live.summary || "",
            meta: `${ymdDisplay(liveYmd)} · ${src.note}${liveYmd === today ? "" : "（最新）"}`, icon: src.icon, link: `${SITE_URL}${src.sitePath}`,
          });
          continue;
        }
      }

      // 連結：熱力圖等 site 來源連本站前台頁面；其餘（含艾倫極光日報）
      // 連 Drive 最近一日資料夾的代表檔，找不到就連到當日資料夾本身。
      let link = "";
      if (src.site && src.sitePath) {
        link = `${SITE_URL}${src.sitePath}`;
      } else if (src.site) {
        link = `${SITE_URL}?issue=${dateYmd.slice(0, 4)}-${dateYmd.slice(4, 6)}-${dateYmd.slice(6, 8)}`;
      } else {
        for (const pat of src.linkPatterns) { const f = files.find((x) => pat.test(x.name)); if (f) { link = f.webViewLink || ""; break; } }
        if (!link) {
          try { link = (await drive.files.get({ fileId: dateId, fields: "webViewLink", supportsAllDrives: true })).data.webViewLink || ""; } catch { /* 忽略 */ }
        }
      }

      // 簡要內容（desc，約 10 字）與社群摘要（summary，約 125 字元）：自文字檔擷取，失敗用預設。
      let desc = src.descFallback;
      let summary = "";
      let summaryLines = [];
      let rawText = "";
      try {
        let tf = null;
        for (const pat of src.textPatterns) { tf = files.find((x) => pat.test(x.name)); if (tf) break; }
        if (tf) {
          const raw = await textOf(tf);
          rawText = raw;
          const ex = extractDesc(raw); if (ex) desc = ex;
          summary = extractSummary(raw);
          summaryLines = extractLines(raw, 4);
        }
      } catch (e) { console.error(`來源 ${src.key} 擷取簡要失敗：`, e.message); }

      const meta = `${ymdDisplay(dateYmd)} · ${src.note}${dateYmd === today ? "" : "（最新）"}`;
      items.push({ tag: src.tag, tone: src.tone, title: src.title, desc, summary, meta, icon: src.icon, link });

      // 盤前速報：另更新 data/prebrief.json，供前台 prebrief.html 顯示摘要、
      // 盤前重點條列與「開啟完整速報」（Drive 當日完整 HTML 報告）。
      // 全程 try/catch，任何失敗都不影響 focus.json 產出。
      if (src.key === "prebrief") {
        try {
          const pick = (pats) => { for (const p of (pats || [])) { const f = files.find((x) => p.test(x.name)); if (f) return f; } return null; };
          const fCard = pick(src.imgCard);
          const PB = "data/prebrief.json";
          const LOCAL_CARD = "/AllenI3Aurora/assets/prebrief/prebrief-card.png";
          let cur = {};
          try { cur = JSON.parse(readFileSync(PB, "utf8")); } catch { cur = {}; }

          // 今日關注動態的盤前速報每更新到「新的一日」，前一日即移入
          // data/prebrief-archive.json（歷期彙整頁以 kind「盤前速報」呈現，卡片
          // 點擊開啟該日完整速報）。以 no 去重，任何失敗都不影響主流程。
          const newDate = ymdDisplay(dateYmd);
          if (cur.date && cur.date !== newDate) {
            try {
              const PA = "data/prebrief-archive.json";
              let arch = [];
              try { arch = JSON.parse(readFileSync(PA, "utf8")); } catch { arch = []; }
              if (!Array.isArray(arch)) arch = [];
              const prevNo = "prebrief-" + String(cur.date).replace(/\D/g, "");
              if (!arch.some((x) => String(x.no) === prevNo)) {
                arch.unshift({
                  no: prevNo, kind: "盤前速報", date: cur.date, tone: "insight",
                  title: `台股盤前速報｜${cur.date}`,
                  desc: cur.desc || "",
                  cover: cur.image || LOCAL_CARD,
                  // 卡片點擊開本站 prebrief.html?d=（與週報／月報同版面）；Drive 原始報告留在 source。
                  link: `${SITE_URL}prebrief.html?d=${prevNo.slice(9)}`, source: cur.source || "",
                  summary: cur.summary || "",
                  items: Array.isArray(cur.highlights) ? cur.highlights.length : 0,
                });
                writeFileSync(PA, JSON.stringify(arch, null, 2) + "\n");
                console.log("已將前一日盤前速報移入 data/prebrief-archive.json：", prevNo);
              }
            } catch (e) { console.error("更新 data/prebrief-archive.json 失敗（略過）：", e.message); }
          }

          cur.date = ymdDisplay(dateYmd);
          cur.dateLabel = `${ymdDisplay(dateYmd)}${dateYmd === today ? "" : "（最新）"}`;
          cur.asOf = ymdDisplay(today);
          if (desc) cur.desc = desc;
          if (summary) cur.summary = summary;
          // 盤前重點條列（比 focus 卡片的 4 行多取到 6 行）與 hashtag 自社群文字檔擷取，
          // 擷取不到則保留原值（不覆蓋）。
          if (rawText) {
            const hl = extractLines(rawText, 6);
            if (hl.length) cur.highlights = hl;
            const tags = extractHashtags(rawText);
            if (tags) cur.hashtags = tags;
          }
          // 完整速報連結（source）：優先當日完整 HTML 報告，找不到退回當日資料夾。
          let srcLink = "";
          for (const pat of (src.sourcePatterns || [])) { const f = files.find((x) => pat.test(x.name)); if (f) { srcLink = f.webViewLink || ""; break; } }
          if (!srcLink) { try { srcLink = (await drive.files.get({ fileId: dateId, fields: "webViewLink", supportsAllDrives: true })).data.webViewLink || ""; } catch { /* 忽略 */ } }
          if (srcLink) cur.source = srcLink;
          // 當日圖卡（image）：僅採「同一個當日資料夾」內的圖檔，避免沿用前一日
          // 圖卡與新文字內容不一致；資料夾沒有圖檔時留空，前台退回站內品牌圖卡。
          cur.image = driveThumb(fCard);
          cur.updatedAt = new Date().toISOString();
          writeFileSync(PB, JSON.stringify(cur, null, 2) + "\n");
          console.log("已更新 data/prebrief.json（Drive 最新盤前速報）");
        } catch (e) { console.error("更新 data/prebrief.json 失敗（略過）：", e.message); }
      }

      // 熱力圖：另更新 data/heatmap.json，讓前台頁面優先顯示「Drive 最新圖」。
      // 全程 try/catch，任何失敗都不影響 focus.json 產出。
      if (src.key === "heatmap") {
        try {
          const pick = (pats) => { for (const p of (pats || [])) { const f = files.find((x) => p.test(x.name)); if (f) return f; } return null; };
          const fListed = pick(src.imgListed);
          const fOtc = pick(src.imgOtc);
          const HM = "data/heatmap.json";
          let cur = {};
          try { cur = JSON.parse(readFileSync(HM, "utf8")); } catch { cur = {}; }

          // 今日關注動態的熱力圖每更新到「新的一日」，前一日即移入 data/heatmap-archive.json
          // （歷期彙整頁以 kind「熱力圖」呈現）。以 no 去重，任何失敗都不影響主流程。
          const newDate = ymdDisplay(dateYmd);
          if (cur.date && cur.date !== newDate) {
            try {
              const HA = "data/heatmap-archive.json";
              let arch = [];
              try { arch = JSON.parse(readFileSync(HA, "utf8")); } catch { arch = []; }
              if (!Array.isArray(arch)) arch = [];
              const prevNo = "heatmap-" + String(cur.date).replace(/\D/g, "");
              if (!arch.some((x) => String(x.no) === prevNo)) {
                const prevListed = (cur.listed && cur.listed.drive) || "";
                const prevOtc = (cur.otc && cur.otc.drive) || "";
                arch.unshift({
                  no: prevNo, kind: "熱力圖", date: cur.date, tone: "insight",
                  title: `台股熱力圖 · 上市／上櫃｜${cur.date}`,
                  cover: prevListed || prevOtc,
                  link: prevListed || prevOtc,
                  listed: prevListed, otc: prevOtc,
                  summary: cur.summary || "", items: 2,
                });
                writeFileSync(HA, JSON.stringify(arch, null, 2) + "\n");
                console.log("已將前一日熱力圖移入 data/heatmap-archive.json：", prevNo);
              }
            } catch (e) { console.error("更新 data/heatmap-archive.json 失敗（略過）：", e.message); }
          }

          cur.date = newDate;
          cur.dateLabel = `${ymdDisplay(dateYmd)}${dateYmd === today ? "" : "（最新）"}`;
          cur.asOf = ymdDisplay(today);
          if (summary) cur.summary = summary;
          cur.listed = Object.assign({ title: "上市 · TWSE", subtitle: "市值前 100 大代表股", local: "assets/heatmap/twse-heatmap-fb.png" }, cur.listed || {});
          cur.otc = Object.assign({ title: "上櫃 · TPEx", subtitle: "市值前 50 大代表股", local: "assets/heatmap/tpex-heatmap-fb.png" }, cur.otc || {});
          if (fListed) cur.listed.drive = driveThumb(fListed);
          if (fOtc) cur.otc.drive = driveThumb(fOtc);
          // 加權／櫃買指數與備註（2026-12-16）：從當日 SocialPost_Listed／OTC 文案解析；
          // 取不到就清空（前台該卡自動隱藏），不再沿用舊值或 08/14 範例值。
          try {
            const fOtcTxt = files.find((x) => /SocialPost.*(OTC|TPEx|上櫃).*\.txt$/i.test(x.name));
            let otcText = "";
            if (fOtcTxt) { try { otcText = await textOf(fOtcTxt); } catch { otcText = ""; } }
            const tx = parseTaiex(rawText) || parseTaiex(otcText);
            const tp = parseTpex(otcText) || parseTpex(rawText);
            const blank = { index: "", change: "", changePct: "", up: true };
            cur.taiex = { name: "加權指數 TAIEX", ...(tx || blank) };
            cur.tpex = { name: "櫃買指數 TPEx", ...(tp || blank) };
            cur.indexDate = newDate;
            cur.note = buildNote(dateYmd, tx, tp);
            console.log(`熱力圖指數：加權 ${tx ? tx.index + " " + tx.changePct : "（文案取不到）"}／櫃買 ${tp ? tp.index + " " + tp.changePct : "（文案取不到）"}`);
          } catch (e) { console.error("解析熱力圖指數失敗（略過）：", e.message); }
          cur.updatedAt = new Date().toISOString();
          writeFileSync(HM, JSON.stringify(cur, null, 2) + "\n");
          console.log("已更新 data/heatmap.json（Drive 最新熱力圖）");
        } catch (e) { console.error("更新 data/heatmap.json 失敗（略過）：", e.message); }
      }

      // 選股雷達：另更新 data/stockradar.json，讓前台頁面優先顯示「Drive 最新雷達圖」，
      // 並保留原始資料連結（source）。全程 try/catch，任何失敗都不影響 focus.json 產出。
      if (src.key === "stockradar") {
        try {
          const pick = (pats) => { for (const p of (pats || [])) { const f = files.find((x) => p.test(x.name)); if (f) return f; } return null; };
          const fRadar = pick(src.imgRadar);
          const SR = "data/stockradar.json";
          let cur = {};
          try { cur = JSON.parse(readFileSync(SR, "utf8")); } catch { cur = {}; }

          // 圖表一致性防呆：TOP10 表格（source／top10）與雷達圖卡（radar.drive）必須
          // 同源於「同一個當日資料夾」。若該資料夾缺代表圖卡（IG 圖，fRadar 為空），
          // 表示這批報表沒有對應圖卡，若仍更新表格會與（沿用舊值的）圖卡指向不同版本
          // 而不一致——故整則略過更新，保留原本一致的內容。
          if (!fRadar) {
            console.error("選股雷達：當日資料夾缺代表圖卡（IG 圖），為維持 TOP10 表格與雷達圖卡一致，本次略過更新。");
          } else {

          // 今日關注動態的選股雷達每更新到「新的一日」，前一日即移入
          // data/stockradar-archive.json（歷期彙整以 kind「選股」呈現，卡片點擊
          // 開啟該日雷達圖）。以 no 去重，任何失敗都不影響主流程。
          const newDate = ymdDisplay(dateYmd);
          if (cur.date && cur.date !== newDate) {
            try {
              const SA2 = "data/stockradar-archive.json";
              let arch = [];
              try { arch = JSON.parse(readFileSync(SA2, "utf8")); } catch { arch = []; }
              if (!Array.isArray(arch)) arch = [];
              const prevNo = "stockradar-" + String(cur.date).replace(/\D/g, "");
              if (!arch.some((x) => String(x.no) === prevNo)) {
                const prevCover = (cur.radar && cur.radar.drive) || "";
                arch.unshift({
                  no: prevNo, kind: "選股", date: cur.date, tone: "intelligence",
                  title: `台股選股雷達 · TOP 10 訊號排行｜${cur.date}`,
                  desc: cur.desc || "",
                  cover: prevCover,
                  link: prevCover || cur.source || "",
                  summary: cur.summary || "", items: 10,
                });
                writeFileSync(SA2, JSON.stringify(arch, null, 2) + "\n");
                console.log("已將前一日選股雷達移入 data/stockradar-archive.json：", prevNo);
              }
            } catch (e) { console.error("更新 data/stockradar-archive.json 失敗（略過）：", e.message); }
          }

          cur.date = ymdDisplay(dateYmd);
          cur.dateLabel = `${ymdDisplay(dateYmd)}${dateYmd === today ? "" : "（最新）"}`;
          cur.asOf = ymdDisplay(today);
          if (desc) cur.desc = desc;
          if (summary) cur.summary = summary;
          cur.radar = Object.assign({ title: "TOP 10 訊號雷達", subtitle: "技術面轉強名單 · 依綜合訊號強度排序", local: "assets/stockradar/stockradar-ig.png" }, cur.radar || {});
          if (fRadar) cur.radar.drive = driveThumb(fRadar);
          // 原始資料連結（source）與 TOP10 明細：當日資料夾可能同時存在多份
          // StockRadar_TOP_*.html（例如「完整版」與「資料不足補產出版」），若選錯會與
          // 雷達圖卡（由完整版產生）不一致。故收集所有候選報表、逐一解析，挑「訊號最
          // 完整」（各檔訊號數總和最高）那份作為 source 與 top10 來源，使表格與圖卡一致。
          let srcLink = "";
          try {
            const cands = [];
            for (const pat of (src.sourcePatterns || [])) {
              for (const f of files.filter((x) => pat.test(x.name))) { if (!cands.some((c) => c.id === f.id)) cands.push(f); }
            }
            let best = null, bestScore = -1;
            for (const f of cands) {
              let rows = [];
              try { rows = parseStockradarTop10(await readText(f.id)); } catch { rows = []; }
              if (rows.length < 8) continue;
              const score = rows.reduce((a, r) => a + ((r.signals || []).length), 0);
              if (score > bestScore) { bestScore = score; best = { f, rows }; }
            }
            if (best) { srcLink = best.f.webViewLink || ""; cur.top10 = best.rows; console.log(`選股雷達 TOP10：採用訊號最完整報表 ${best.f.name}（訊號總數 ${bestScore}）`); }
            else if (fromPkg) {
              // 送審包沒有 HTML 報表：由文案還原；還原不了就清空（不讓舊名單掛新日期）。
              cur.top10 = parseRadarCaption(rawText);
              console.log(`選股雷達 TOP10：由送審包文案還原 ${cur.top10.length} 檔`);
            }
            else console.error("選股雷達 TOP10：無可解析報表（皆 <8 列），保留原 top10 不覆蓋。");
          } catch (e) { console.error("選股雷達 TOP10（多候選挑選）失敗（略過）：", e.message); }
          // source 退回：無完整報表候選時，用代表圖檔連結或當日資料夾。
          if (!srcLink) { for (const pat of src.linkPatterns) { const f = files.find((x) => pat.test(x.name)); if (f) { srcLink = f.webViewLink || ""; break; } } }
          if (!srcLink) { try { srcLink = (await drive.files.get({ fileId: dateId, fields: "webViewLink", supportsAllDrives: true })).data.webViewLink || ""; } catch { /* 忽略 */ } }
          if (srcLink) cur.source = srcLink;

          cur.updatedAt = new Date().toISOString();
          writeFileSync(SR, JSON.stringify(cur, null, 2) + "\n");
          console.log("已更新 data/stockradar.json（Drive 最新選股雷達）");
          } // end if (fRadar)
        } catch (e) { console.error("更新 data/stockradar.json 失敗（略過）：", e.message); }
      }

      // 艾倫極光日報：data/daily.json 與 data/daily-archive.json 由 scripts/update-daily.mjs
      // （每日 08:00 排程）讀取當日日報 Google 文件產出並「單獨擁有」，此處不再寫入，
      // 僅讓 focus.json 的日報卡片與 data/daily.json 保持一致（單一真實來源）。
      if (src.key === "newsletter") {
        try {
          const d = JSON.parse(readFileSync("data/daily.json", "utf8"));
          const it = items.find((x) => x.tag === "日報");
          if (it && d) {
            if (d.summary) it.summary = d.summary;
            if (Array.isArray(d.sections) && d.sections.length) {
              const desc = d.sections.slice(0, 3).map((s) => String(s.title || "").replace(/\s*[\/·].*$/, "").trim()).filter(Boolean).join("・").slice(0, 18);
              if (desc) it.desc = desc;
            }
            if (d.date) it.meta = `${d.date} · 每日速報`;
          }
        } catch (e) { console.error("同步 focus 日報卡片（data/daily.json）失敗（略過）：", e.message); }
      }
    } catch (e) {
      console.error(`來源 ${src.key} 讀取失敗：`, e.message);
    }
  }

  if (!items.length) keepExisting("所有來源皆無可用資料夾");

  // 極光日報・每日來一股：分析成果不在 Drive 日期資料夾，改讀同源 data/dailypick/latest.json
  // （scripts/dailypick/update-latest.mjs 由分析紀錄＋content 分支送審包產出），
  // 卡片排在「選股」之後，連到前台 dailypick.html。讀不到就不加，不影響其他來源。
  let finalItems = items;
  try {
    const dp = JSON.parse(readFileSync("data/dailypick/latest.json", "utf8"));
    finalItems = insertFocus(items, dailypickFocusItem(dp, today));
  } catch (e) { console.error("每日來一股卡片（data/dailypick/latest.json）讀取失敗（略過）：", e.message); }

  // 極光日報・產業資金動能：讀同源 data/industryflow.json（scripts/industryflow/update-industryflow.mjs
  // 於本腳本之前由 content 分支送審包產出），卡片排在熱力圖之後，連到前台 industryflow.html。
  try {
    finalItems = insertIndustryFocus(finalItems, industryFocusItem(JSON.parse(readFileSync("data/industryflow.json", "utf8")), today));
  } catch (e) { console.error("產業資金動能卡片（data/industryflow.json）讀取失敗（略過）：", e.message); }

  // 艾倫極光午報：讀同源 data/noon.json（scripts/noon/update-noon.mjs 於本腳本之前產出），
  // 卡片排在「日報」之後，連到前台 noon.html。讀不到就不加，不影響其他來源。
  try {
    finalItems = insertNoonFocus(finalItems, noonFocusItem(JSON.parse(readFileSync("data/noon.json", "utf8")), today));
  } catch (e) { console.error("午報卡片（data/noon.json）讀取失敗（略過）：", e.message); }

  const result = { items: finalItems, asOf: ymdDisplay(today), updatedAt: new Date().toISOString() };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(result, null, 2) + "\n");
  console.log("已寫入", OUT, "→", finalItems.length, "則關注動態");
}

main().catch((e) => {
  console.error(e);
  try { readFileSync(OUT); process.exit(0); } catch { process.exit(1); }
});
