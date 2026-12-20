/* =====================================================================
   首頁「本週關注動態」— 純邏輯（update-weekly-focus.mjs 與測試共用）

   來源：
     艾倫極光週報      data/weekly.json 的 history（scripts/weekly/update-weekly.mjs 產出）
     台股大戶籌碼週報  content 分支 content/tw-whale-weekly/<YYYYMMDD>/manifest.json＋fb.txt
                       （StockAdvisor whale 週報經 PilotOne 送審包橋接進來）
   輸出 data/weekly-focus.json { items[], total }：欄位同 data/focus.json 的 items。
   規則：以最新一則的出刊日為準，往前 7 天內（不含第 7 天，即同一週）的兩種週報全部列入，依出刊日新到舊；
   兩種各至少列最新一期。首頁最多顯示 3 則，超過 3 則時附「歷期彙整」連結（total＝列入則數）。
   ===================================================================== */
export const WHALE_ROOT = "content/tw-whale-weekly";
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const ymd8 = (v) => /^\d{8}$/.test(String(v || ""));
const dot = (y) => `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`;
const days = (y) => Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) / 864e5;
const enc = (p) => p.split("/").map(encodeURIComponent).join("/");

export function weeklyItem(w) {
  if (!w || !ymd8(w.runDate) || !w.headline) return null;
  return {
    tag: "週報", tone: "insight", icon: "paper",
    title: `艾倫極光週報 第 ${str(w.no, 6)} 週｜${str(w.headline, 80)}`,
    desc: [w.theme ? `本週主題：${str(w.theme, 20)}` : "", w.rangeShort ? `${str(w.rangeShort, 20)} 日報精選` : ""].filter(Boolean).join("・"),
    summary: [
      (Array.isArray(w.news) ? w.news : []).map((n) => n && n.title).filter(Boolean).join("；"),
      w.action && w.action.title ? `行動方案：${str(w.action.title, 80)}` : "",
    ].filter(Boolean).join("。"),
    meta: `${dot(w.runDate)} · 每週日出刊`,
    link: `${SITE}weekly.html?wk=${w.runDate}`,
    date: w.runDate,
  };
}

/* 大戶籌碼週報：title 取 manifest，達標檔數與前幾檔取自 fb.txt（「【上市｜達標 N 檔】」段落的 🟡 列） */
export function whaleItem({ folder, manifest, fb, tree, repo, ref = "content" }) {
  if (!ymd8(folder) || !manifest || !manifest.title) return null;
  const text = String(fb || "");
  const hits = (mk) => {
    const m = text.match(new RegExp(`【${mk}｜達標 (\\d+) 檔】([\\s\\S]*?)(?:\\n\\s*\\n|$)`));
    if (!m) return null;
    const top = [...m[2].matchAll(/🟡\s*(\d{4,6})\s+(\S+)\s+Δ([+-][\d.]+pp)/g)].map((x) => `${x[1]} ${x[2]} ${x[3]}`);
    return { n: +m[1], top };
  };
  const twse = hits("上市"), tpex = hits("上櫃");
  const desc = [twse && `上市達標 ${twse.n} 檔`, tpex && `上櫃達標 ${tpex.n} 檔`].filter(Boolean).join("、");
  const top = [...(twse ? twse.top : []), ...(tpex ? tpex.top : [])].slice(0, 6);
  const fbImg = ((manifest.platforms && manifest.platforms.fb && manifest.platforms.fb.images) || [])[0];
  const jpg = fbImg && `${WHALE_ROOT}/${folder}/_publish/${String(fbImg).replace(/\.png$/i, ".jpg")}`;
  const png = fbImg && `${WHALE_ROOT}/${folder}/${fbImg}`;
  const card = (tree || []).includes(jpg) ? jpg : (tree || []).includes(png) ? png : null;
  return {
    tag: "大戶籌碼", tone: "illumination", icon: "chart",
    title: `台股大戶籌碼週報｜${str(manifest.title, 80)}`,
    desc: desc ? `≥400 張大戶持股一週增幅 > 3 個百分點：${desc}` : "",
    summary: top.length ? `達標個股：${top.join("、")}。資料來源：集保結算所。非投資建議。` : "資料來源：集保結算所。非投資建議。",
    meta: `${dot(folder)} · 每週集保公布後出刊`,
    link: card ? `https://raw.githubusercontent.com/${repo}/${ref}/${enc(card)}` : "",
    date: folder,
  };
}

/* weekly＝data/weekly.json（讀不到傳 null）；whales＝whaleItem 的輸入陣列 */
export function buildWeeklyFocus({ weekly, whales }) {
  const ws = (weekly && Array.isArray(weekly.history) ? weekly.history : []).map(weeklyItem).filter(Boolean);
  const hs = (whales || []).map(whaleItem).filter(Boolean);
  const all = [...ws, ...hs].sort((a, b) => b.date.localeCompare(a.date));
  if (!all.length) return null;
  const newest = days(all[0].date);
  const latest = (xs) => xs.slice().sort((a, b) => b.date.localeCompare(a.date))[0];
  const keep = new Set(all.filter((x) => newest - days(x.date) < 7));
  [latest(ws), latest(hs)].forEach((x) => x && keep.add(x));
  const items = all.filter((x) => keep.has(x)).map(({ date, ...rest }) => rest);
  return { updatedAt: new Date().toISOString(), total: items.length, items };
}
