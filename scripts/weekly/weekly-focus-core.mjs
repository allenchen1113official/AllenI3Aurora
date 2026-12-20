/* =====================================================================
   首頁「本週關注動態」— 純邏輯（update-weekly-focus.mjs 與測試共用）

   來源：
     艾倫極光週報      data/weekly.json 的 history（update-weekly.mjs 已從 content 分支產出），連 weekly.html?wk=
     台股大戶籌碼週報  content 分支 content/tw-whale-weekly/<YYYYMMDD>/manifest.json＋fb.txt，連 FB 圖卡（_publish JPEG 優先）
   輸出 data/weekly-focus.json：
     items[]   最新 3 則（兩系列合併、依日期新到舊），欄位同 data/focus.json 的 items
     archive[] 第 4 則起的歷期（最多 20 則）：{ date, tag, title, link }，首頁以「歷期彙整」可展開清單呈現
     whales[]  台股大戶籌碼週報最新幾期（新到舊，最多 WHALE_KEEP 期）：{ folder, title, headline, desc, summary, meta, image }，
               供電子報「週報 · 台股大戶籌碼週報」寄信（scripts/mail/series.mjs）
   ===================================================================== */
export const WHALE_ROOT = "content/tw-whale-weekly";
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
export const SHOW = 3;
export const ARCHIVE_MAX = 20;
export const WHALE_KEEP = 6;
const WD = "日一二三四五六";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const isHttp = (u) => /^https?:\/\//i.test(String(u || ""));
const arr = (v) => (Array.isArray(v) ? v : []);
const ymd8 = (v) => /^\d{8}$/.test(String(v || ""));
const dot = (y) => `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`;
const wd = (y) => WD[new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8))).getUTCDay()];
const NAME = /^[^/\\]+\.(png|jpe?g)$/i;

export function weeklyItem(w) {
  if (!w || !ymd8(w.runDate) || !w.headline) return null;
  const insights = arr(w.insights).map((x) => str(typeof x === "string" ? x : x && (x.title || x.text), 80)).filter(Boolean);
  return {
    tag: "週報", tone: "insight", icon: "paper",
    title: `艾倫極光週報 第 ${w.no} 週｜${str(w.headline, 80)}`,
    desc: [w.theme ? `本週主題：${str(w.theme, 12)}` : "", w.rangeShort ? `${str(w.rangeShort, 20)} 日報精選` : ""].filter(Boolean).join("・"),
    summary: `艾倫極光週報 第 ${w.no} 週（${str(w.range, 30)}）：${str(w.headline, 80)}。${insights.length ? "艾倫啟發：" + insights.join("；") + "。" : ""}${w.action && w.action.title ? "本週行動：" + str(w.action.title, 80) : ""}`,
    meta: `${dot(w.runDate)} · 每週六出刊`,
    link: `${SITE}weekly.html?wk=${w.runDate}`,
    date: w.runDate,
  };
}

/* fb.txt 取 📊 開頭的摘要行；沒有就取第 4 行起第一個非空行 */
export function whaleDesc(fb) {
  const lines = String(fb || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const hit = lines.find((l) => l.startsWith("📊")) || lines[3] || "";
  return str(hit.replace(/^📊\s*/, ""), 120);
}

export function whaleItem({ folder, manifest, fb, tree, repo, ref = "content" }) {
  if (!ymd8(folder) || !manifest || !manifest.title) return null;
  const dir = `${WHALE_ROOT}/${folder}/`;
  const url = (rel) => `https://raw.githubusercontent.com/${repo}/${ref}/${dir}${rel.split("/").map(encodeURIComponent).join("/")}`;
  const imgs = arr(manifest.platforms && manifest.platforms.fb && manifest.platforms.fb.images).map(String).filter((n) => NAME.test(n));
  let link = "";
  for (const n of imgs) {
    const jpg = "_publish/" + n.replace(/\.(png|jpe?g)$/i, ".jpg");
    if (tree.includes(dir + jpg)) { link = url(jpg); break; }
    if (tree.includes(dir + n)) { link = url(n); break; }
  }
  const desc = whaleDesc(fb);
  return {
    tag: "籌碼", tone: "intelligence", icon: "compass",
    title: `台股大戶籌碼週報｜${str(manifest.title, 80)}`,
    desc,
    summary: `台股大戶籌碼週報 ${folder.slice(0, 4)}/${folder.slice(4, 6)}/${folder.slice(6)}：${str(manifest.title, 80)}。${desc}。集保 ≥400 張大戶持股比率週變化，公開資料彙整，非投資建議。`,
    meta: `${dot(folder)}（${wd(folder)}） · 每週集保資料更新`,
    link: isHttp(link) ? link : "",
    date: folder,
  };
}

/* weekly＝data/weekly.json（可為 null）；whales＝[{ folder, manifest, fb }]；回傳 null 表示沒有任何來源 */
export function buildWeeklyFocus({ weekly, whales, tree, repo }) {
  const all = [], whaleList = [];
  for (const w of arr(weekly && weekly.history)) { const it = weeklyItem(w); if (it) all.push(it); }
  for (const x of arr(whales)) {
    const it = whaleItem({ ...x, tree, repo });
    if (!it) continue;
    all.push(it);
    whaleList.push({ folder: it.date, title: it.title, headline: str(x.manifest.title, 120), desc: it.desc, summary: it.summary, meta: it.meta, image: it.link });
  }
  if (!all.length) return null;
  all.sort((a, b) => b.date.localeCompare(a.date) || a.tag.localeCompare(b.tag));
  const strip = ({ date, ...rest }) => rest;
  return {
    updatedAt: new Date().toISOString(),
    items: all.slice(0, SHOW).map(strip),
    archive: all.slice(SHOW, SHOW + ARCHIVE_MAX).map((x) => ({ date: dot(x.date), tag: x.tag, title: x.title, link: x.link })),
    total: all.length,
    whales: whaleList.sort((a, b) => b.folder.localeCompare(a.folder)).slice(0, WHALE_KEEP),
  };
}
