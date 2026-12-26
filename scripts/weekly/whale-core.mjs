/* =====================================================================
   台股大戶籌碼週報 — 成品頁 whale.html 的資料純邏輯（update-weekly-focus.mjs 與測試共用）

   來源：content 分支 content/tw-whale-weekly/<YYYYMMDD>/manifest.json＋fb.txt＋圖卡
   （StockAdvisor whale/ 排程產出、PilotOne 送審包；StockAdvisor 為私有 repo，前台只能讀 content 分支）。
   fb.txt 格式（make_copy.py 產出，各期一致）：
     📊 集保 12/11（週五） vs 12/18（週五），≥400 張大戶持股比率：上市 4 檔、上櫃 3 檔一週增加超過 3 個百分點。
     【上市｜達標 4 檔】
     🟡 2471 資通 Δ+6.68pp（24.24%→30.92%）
     ▫️ 3167 大量 Δ+2.60pp（48.66%→51.26%）（未達 3pp）
     上市其他達標：2355 敬鵬 +5.79pp、4916 事欣科 +5.77pp
     ⚠ 股本變動、不列入排名：6108 競國、6141 柏承
   輸出 data/whale.json：{ updatedAt, count, latest, history[] }（依資料夾日期新到舊），whale.html?wk=<YYYYMMDD> 讀取。
   ===================================================================== */
export const WHALE_ROOT = "content/tw-whale-weekly";
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
export const HISTORY_MAX = 60;
const WD = "日一二三四五六";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const arr = (v) => (Array.isArray(v) ? v : []);
const ymd8 = (v) => /^\d{8}$/.test(String(v || ""));
const NAME = /^[^/\\]+\.(png|jpe?g)$/i;
const CODE = /^\d{4,6}[A-Z]?$/;
const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);

export const pageUrl = (folder) => `${SITE}whale.html?wk=${folder}`;
export const dateLabel = (y) => {
  const d = new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)));
  return `${y.slice(0, 4)}/${y.slice(4, 6)}/${y.slice(6, 8)}（${WD[d.getUTCDay()]}）`;
};

/* 圖卡網址：ingest 轉好的 _publish JPEG 優先，其次原檔；依 FB → IG → Threads 順序去重 */
export function cardUrls(tree, folder, names, repo, ref = "content") {
  const dir = `${WHALE_ROOT}/${folder}/`;
  const url = (rel) => `https://raw.githubusercontent.com/${repo}/${ref}/${dir}${rel.split("/").map(encodeURIComponent).join("/")}`;
  const out = [];
  for (const n of names || []) {
    if (!NAME.test(String(n))) continue;
    const jpg = "_publish/" + String(n).replace(/\.(png|jpe?g)$/i, ".jpg");
    if (tree.includes(dir + jpg)) out.push(url(jpg));
    else if (tree.includes(dir + n)) out.push(url(n));
  }
  return [...new Set(out)];
}

export function manifestCards(manifest) {
  const p = (manifest && manifest.platforms) || {};
  return [...new Set([...arr(p.fb && p.fb.images), ...arr(p.ig && p.ig.images), ...arr(p.threads && p.threads.images)].map(String))];
}

/* 🟡／▫️ 列 → { code, name, prev, now, delta, qualified } */
const ROW = /^(?:🟡|▫️|▫)\s*(\d{4,6}[A-Z]?)\s+(.+?)\s+Δ\s*([+\-−]?\d+(?:\.\d+)?)pp（\s*(\d+(?:\.\d+)?)%\s*→\s*(\d+(?:\.\d+)?)%\s*）(.*)$/u;
export function parseRow(line) {
  const m = String(line || "").trim().match(ROW);
  if (!m) return null;
  return {
    code: m[1], name: str(m[2], 16),
    prev: num(m[4]), now: num(m[5]), delta: num(m[3].replace("−", "-")),
    qualified: !/未達/.test(m[6]) && line.trim().startsWith("🟡"),
  };
}

/* 「上市其他達標：2355 敬鵬 +5.79pp、4916 事欣科 +5.77pp」→ [{ code, name, delta }] */
export function parseOthers(text) {
  return String(text || "").split(/[、,，]/).map((s) => s.trim().match(/^(\d{4,6}[A-Z]?)\s+(.+?)\s+([+\-]?\d+(?:\.\d+)?)pp$/))
    .filter(Boolean).map((m) => ({ code: m[1], name: str(m[2], 16), delta: num(m[3]) }));
}

/* fb.txt → 本期內容（格式不符回 null） */
export function parseWhaleFb(fb) {
  const lines = String(fb || "").split(/\r?\n/).map((l) => l.trim());
  const summaryLine = lines.find((l) => l.startsWith("📊")) || "";
  const summary = str(summaryLine.replace(/^📊\s*/, ""), 200);
  const period = summary.match(/集保\s*(\d{1,2}\/\d{1,2})[^v]*vs\s*(\d{1,2}\/\d{1,2})/);
  const mk = () => ({ qualified: 0, top: [], others: [], note: "" });
  const markets = { twse: mk(), tpex: mk() };
  let cur = null;
  const excluded = [];
  for (const l of lines) {
    const h = l.match(/^【(上市|上櫃)｜達標\s*(\d+)\s*檔】/);
    if (h) { cur = markets[h[1] === "上市" ? "twse" : "tpex"]; cur.qualified = +h[2]; continue; }
    const o = l.match(/^(上市|上櫃)其他達標[:：](.*)$/);
    if (o) { markets[o[1] === "上市" ? "twse" : "tpex"].others.push(...parseOthers(o[2])); cur = null; continue; }
    if (l.startsWith("⚠")) {
      const t = l.split(/[:：]/).slice(1).join("：");
      for (const s of t.split(/[、,，]/)) { const m = s.trim().match(/^(\d{4,6}[A-Z]?)\s+(.+)$/); if (m) excluded.push({ code: m[1], name: str(m[2], 16) }); }
      cur = null; continue;
    }
    if (/^(🔍|🔗|#)/.test(l)) { cur = null; continue; }
    if (!cur || !l) continue;
    const r = parseRow(l);
    if (r) { if (cur.top.length < 10) cur.top.push(r); }
    else if (!cur.top.length && /^本期/.test(l)) cur.note = str(l, 80);
  }
  if (!markets.twse.top.length && !markets.tpex.top.length) return null;
  return { summary, tdccPrev: period ? period[1] : "", tdccNow: period ? period[2] : "", twse: markets.twse, tpex: markets.tpex, excluded: excluded.slice(0, 30) };
}

/* 一期：{ folder, manifest, fb } → 前台資料（不合格回 null） */
export function whaleIssue({ folder, manifest, fb, tree, repo }) {
  if (!ymd8(folder) || !manifest || !manifest.title) return null;
  const body = parseWhaleFb(fb);
  if (!body) return null;
  const cards = cardUrls(tree, folder, manifestCards(manifest), repo);
  const fbCard = cardUrls(tree, folder, arr(manifest.platforms && manifest.platforms.fb && manifest.platforms.fb.images).slice(0, 1), repo)[0] || cards[0] || "";
  const y = folder;
  return {
    folder, runDate: y, date: `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`, dateLabel: dateLabel(y),
    title: str(manifest.title, 100),
    ...body,
    total: body.twse.qualified + body.tpex.qualified,
    cards, fbCard,
    link: pageUrl(folder),
  };
}

export function buildWhale({ whales, tree, repo }) {
  const history = arr(whales).map((x) => whaleIssue({ ...x, tree, repo })).filter(Boolean)
    .sort((a, b) => b.folder.localeCompare(a.folder)).slice(0, HISTORY_MAX);
  if (!history.length) return null;
  return { updatedAt: new Date().toISOString(), count: history.length, latest: history[0], history };
}
