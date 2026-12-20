/* =====================================================================
   極光月報・營收三升選股 — 前台資料純邏輯（update-revenue3up.mjs 與測試共用）

   來源：content 分支 content/revenue3up/<YYYYMMDD>/manifest.json 的 `site` 區塊
   （StockAdvisor revenue_screen/pilotone.py 產出；資料夾日期＝每月 20 日送審日）。
   輸出：
     data/revenue3up.json     { latest, history[] }：revenue3up.html 讀取（依營收月份 month 新到舊）
     data/monthly-focus.json  { items[] }：首頁「本月關注動態」讀取，欄位同 data/focus.json 的 items
                              （營收三升＋艾倫極光月報 data/monthly.json 最新一期，依出刊日新到舊）
   同一營收月份出現在多個資料夾時取資料夾日期最新者（重產）。
   沒有 `site` 區塊的舊送審包（2026-12-20 首期）只用來補圖卡網址，內容沿用既有 data/revenue3up.json。
   ===================================================================== */
export const CONTENT_ROOT = "content/revenue3up";
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
const WD = "日一二三四五六";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const NAME = /^[^/\\]+\.(png|jpe?g)$/i;
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const int = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
const arr = (v) => (Array.isArray(v) ? v : []);
const ymd8 = (v) => /^\d{8}$/.test(String(v || ""));
const FUNNEL = ["universe", "rev3", "margin3", "eps", "volume", "ma"];

export const pct = (v, nd = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(nd)}%`);
export const dateLabel = (y) => {
  const d = new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)));
  return `${y.slice(0, 4)}/${y.slice(4, 6)}/${y.slice(6, 8)}（${WD[d.getUTCDay()]}）`;
};

export function cardUrls(tree, folder, names, repo, ref = "content") {
  const dir = `${CONTENT_ROOT}/${folder}/`;
  const url = (rel) => `https://raw.githubusercontent.com/${repo}/${ref}/${dir}${rel.split("/").map(encodeURIComponent).join("/")}`;
  const out = [];
  for (const n of names || []) {
    if (!NAME.test(String(n))) continue;
    const jpg = "_publish/" + String(n).replace(/\.(png|jpe?g)$/i, ".jpg");   // ingest 轉好的 JPEG 優先（檔案較小）
    if (tree.includes(dir + jpg)) out.push(url(jpg));
    else if (tree.includes(dir + n)) out.push(url(n));
  }
  return [...new Set(out)];
}

function stock(s, watch) {
  const o = {
    code: str(s.code, 6), name: str(s.name, 16), industry: str(s.industry, 16), close: num(s.close),
    mom: num(s.mom), yoy: num(s.yoy), cumYoy: num(s.cumYoy), eps: num(s.eps),
    gm: num(s.gm), gmPrev: num(s.gmPrev), om: num(s.om), omPrev: num(s.omPrev), nm: num(s.nm), nmPrev: num(s.nmPrev),
    volAvg: int(s.volAvg),
  };
  if (watch) o.maOk = int(s.maOk);
  return o;
}
const okStock = (s) => /^\d{4,6}[A-Z]?$/.test(s.code) && s.name;

/* manifest 的 site 區塊 → 一期（格式不符回 null；欄位全部清洗） */
export function issueFrom(manifest, folder, tree, repo) {
  const s = manifest && manifest.site;
  if (!s || !/^\d{4}-\d{2}$/.test(String(s.ym || "")) || !ymd8(s.runDate)) return null;
  const f = s.funnel || {};
  const funnel = {};
  for (const k of FUNNEL) funnel[k] = int(f[k]);
  if (!funnel.universe) return null;
  const picks = arr(s.picks).slice(0, 20).map((p) => stock(p, false)).filter(okStock);
  const watch = arr(s.watch).slice(0, 5).map((p) => stock(p, true)).filter(okStock);
  const y = String(s.runDate), ym = String(s.ym);
  const cards = cardUrls(tree, folder, s.cards, repo);
  return {
    month: ym.replace("-", ""), ym, label: `${+ym.slice(0, 4)} 年 ${+ym.slice(5)} 月營收`,
    runDate: y, date: `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`, dateLabel: dateLabel(y),
    priceDate: ymd8(s.priceDate) ? String(s.priceDate) : "",
    season: str(s.season, 8), seasonPrev: str(s.seasonPrev, 8),
    funnel, criteria: arr(s.criteria).slice(0, 8).map((c) => str(c, 120)).filter(Boolean),
    picks, watch,
    cards, fbCard: cardUrls(tree, folder, [s.fbCard], repo)[0] || cards[0] || "",
    folder,
  };
}

/* 沒有 site 區塊的送審包：從 manifest.platforms 取圖卡檔名（FB 圖在前、去重） */
export function manifestCards(manifest) {
  const p = (manifest && manifest.platforms) || {};
  return [...new Set([...arr(p.fb && p.fb.images), ...arr(p.ig && p.ig.images)].map(String))];
}

/* manifests：[{ folder:"YYYYMMDD", manifest }]；prev＝既有 data/revenue3up.json */
export function buildRevenue3up({ manifests, tree, repo, prev }) {
  const byMonth = new Map();
  for (const it of arr(prev && prev.history)) if (it && it.month) byMonth.set(it.month, it);
  for (const { folder, manifest } of [...manifests].sort((a, b) => a.folder.localeCompare(b.folder))) {
    const it = issueFrom(manifest, folder, tree, repo);
    if (it) {
      const old = byMonth.get(it.month);
      if (old && old.folder === it.folder && (old.cards || []).length && !it.cards.length) { it.cards = old.cards; it.fbCard = it.fbCard || old.fbCard || ""; }   // 圖卡暫時讀不到時保留
      byMonth.set(it.month, it);
      continue;
    }
    // 舊格式（無 site）：只補同一送審資料夾那期的圖卡
    const old = [...byMonth.values()].find((x) => x.folder === folder);
    if (old) {
      const cards = cardUrls(tree, folder, manifestCards(manifest), repo);
      if (cards.length) byMonth.set(old.month, { ...old, cards, fbCard: cards[0] });
    }
  }
  const history = [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month));
  if (!history.length) return null;
  return { updatedAt: new Date().toISOString(), count: history.length, latest: history[0], history };
}

/* ── 首頁「本月關注動態」卡片（欄位同 data/focus.json 的 items） ── */
const pickBrief = (p) => `${p.code} ${p.name}（年增 ${pct(p.yoy)}、EPS ${p.eps == null ? "—" : p.eps.toFixed(2)}）`;

export function revenueFocusItem(it) {
  const n = it.picks.length;
  const head = n ? `入選：${it.picks.slice(0, 3).map(pickBrief).join("、")}${n > 3 ? ` 等 ${n} 檔` : ""}` : "本月無個股同時過五關";
  const watch = it.watch.length ? `觀察名單：${it.watch.map((w) => `${w.code} ${w.name}`).join("、")}` : "";
  const f = it.funnel;
  const funnel = `全市場 ${f.universe.toLocaleString("en-US")} 檔 → 營收三升 ${f.rev3} → 三率三升 ${f.margin3} → EPS>0 ${f.eps} → 量≥1000 張 ${f.volume} → 均線多頭 ${f.ma}`;
  return {
    tag: "月營收", tone: "illumination", icon: "chart",
    title: `極光月報・營收三升選股｜${it.label} ${n} 檔過五關`,
    desc: [head, watch].filter(Boolean).join("｜"),
    summary: `${it.label}選股（${it.dateLabel}）：${funnel}。${head}。${watch ? watch + "。" : ""}條件：營收三升、三率三升、EPS>0、20 日均量≥1000 張、均線多頭排列。非投資建議。`,
    meta: `${it.date} · 每月 20 日更新（最新）`,
    link: `${SITE}revenue3up.html?m=${it.month}`,
    date: it.runDate,
  };
}

export function monthlyFocusItem(m) {
  if (!m || !m.month || !ymd8(m.runDate) || !m.headline) return null;
  const themes = arr(m.trends).map((t) => t && t.theme).filter(Boolean);
  return {
    tag: "月報", tone: "intelligence", icon: "paper",
    title: `艾倫極光月報 ${str(m.label, 20)}｜${str(m.headline, 80)}`,
    desc: themes.length ? `${themes.length} 個月度趨勢：${themes.join("、")}` : "",
    summary: `${arr(m.trends).map((t) => `${t.theme}：${t.trend}`).join("；")}。月度啟發：${(m.insight && m.insight.title) || ""}。下月行動：${(m.action && m.action.title) || ""}`,
    meta: `${m.date} · 每月 1 日出刊（最新）`,
    link: `${SITE}monthly.html?m=${m.month}`,
    date: m.runDate,
  };
}

/* revenue3up／monthly＝各自 data/*.json（讀不到傳 null）；依出刊日新到舊 */
export function buildMonthlyFocus({ revenue3up, monthly }) {
  const items = [];
  if (revenue3up && revenue3up.latest) items.push(revenueFocusItem(revenue3up.latest));
  const mi = monthly && monthly.latest ? monthlyFocusItem(monthly.latest) : null;
  if (mi) items.push(mi);
  if (!items.length) return null;
  items.sort((a, b) => b.date.localeCompare(a.date));
  return { updatedAt: new Date().toISOString(), items: items.map(({ date, ...rest }) => rest) };
}
