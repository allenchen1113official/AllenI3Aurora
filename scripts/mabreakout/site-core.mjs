/* =====================================================================
   台股均線多頭突破 — 成品頁 mabreakout.html 與今日關注動態卡片的純邏輯（無 I/O）

   來源：content 分支 content/ma-breakout/<YYYYMMDD>/manifest.json＋fb.txt＋圖卡
   （Claude 排程交易日 16:08 產出的 PilotOne 送審包）；12/9～12/21 各期當時未匯入，讀 12/28 的補發包
   content/fin-mabreakout-<原刊出日>/<補發日>/。同一天兩邊都有時以前者為準。fb.txt 兩種格式：
     有入選：多頭排列的有 9 檔（上市 6、上櫃 3），三項都符合的是上市 5 檔、上櫃 1 檔。
             📊 上市 / 2412 中華電｜172.00｜🔺1.78%｜突破 5 日線（該市場 0 檔時寫「今日無符合」）
     0 檔　：結果是三項都符合的 0 檔。…「多頭排列」，上市只有 7 檔、上櫃 3 檔；…
             📊 上市｜多頭排列 7 檔 / 2412 中華電｜169.50｜🔻1.74%｜當日無新突破
   輸出 data/mabreakout.json：{ updatedAt, count, latest, history[] }（日期新到舊）。
   ===================================================================== */
import { imageUrl, packageDates } from "../content-package.mjs";
import { ymdDisplay, dateLabel } from "../industryflow/site-core.mjs";

export const MAB_ROOT = "content/ma-breakout";
export const MAB_PAGE = "https://allenchen1113official.github.io/AllenI3Aurora/mabreakout.html";
const REISSUE = /^content\/fin-mabreakout-(\d{8})\/(\d{8})\/manifest\.json$/;
export const HISTORY_MAX = 250; // 約一年交易日；歷期彙整「均線突破」分頁讀同一份
const TAG = "均線";
const str = (v, max = 80) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);

/* fb.txt → { bull:{twse,tpex}, hits[], watch[] }。名單檔數與內文寫的檔數對不起來就回 null（不上半套資料）。
   hits＝三項都符合；watch＝0 檔入選日列出的多頭排列名單（附未入選原因）。 */
export function parseBreakoutFb(fb) {
  const text = String(fb || "");
  const rows = [];
  let market = "";
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    const h = l.match(/^📊\s*(上市|上櫃)/u);
    if (h) { market = h[1]; continue; }
    const m = l.match(/^(\d{4,6}[A-Z]?)\s+([^｜]+)｜([\d,]+(?:\.\d+)?)｜(🔺|🔻)?\s*(\d+(?:\.\d+)?)%｜(.+)$/u);
    if (m && market) rows.push({ market, code: m[1], name: str(m[2], 20), close: m[3], chg: (m[4] === "🔻" ? -1 : 1) * Number(m[5]) || 0, note: str(m[6], 60) });
  }
  const of = (list, k) => list.filter((r) => r.market === k).length;
  const some = text.match(/多頭排列的有\s*(\d+)\s*檔（上市\s*(\d+)、上櫃\s*(\d+)）[^\n]*?三項都符合的是上市\s*(\d+)\s*檔、上櫃\s*(\d+)\s*檔/);
  if (some) {
    const [, all, twse, tpex, a, b] = some.map(Number);
    if (all !== twse + tpex || of(rows, "上市") !== a || of(rows, "上櫃") !== b) return null;
    return { bull: { twse, tpex }, hits: rows, watch: [] };
  }
  const none = /三項都符合的\s*0\s*檔/.test(text) && text.match(/上市只有\s*(\d+)\s*檔、上櫃\s*(\d+)\s*檔/);
  if (none) {
    const twse = Number(none[1]), tpex = Number(none[2]);
    if (of(rows, "上市") !== twse || of(rows, "上櫃") !== tpex) return null;
    return { bull: { twse, tpex }, hits: [], watch: rows };
  }
  return null;
}

/* 各期資料夾 [{ ymd, dir }]，日期新到舊、同日只留一份（不收未來日期）。 */
export function issueDirs(tree, today) {
  const out = packageDates(tree, MAB_ROOT, today).map((ymd) => ({ ymd, dir: `${MAB_ROOT}/${ymd}` }));
  for (const p of [...tree].sort().reverse()) {
    const m = p.match(REISSUE);
    if (m && m[1] <= today && m[2] <= today && !out.some((x) => x.ymd === m[1])) out.push({ ymd: m[1], dir: p.slice(0, -"/manifest.json".length) });
  }
  return out.sort((a, b) => (a.ymd < b.ymd ? 1 : -1));
}

export function buildIssue({ ymd, dir = `${MAB_ROOT}/${ymd}`, manifest, fb, tree, repo }) {
  const p = parseBreakoutFb(fb);
  if (!p) return null;
  const pf = (manifest && manifest.platforms) || {};
  const names = [...new Set([pf.fb, pf.ig, pf.threads].flatMap((x) => (x && Array.isArray(x.images) ? x.images : [])).map(String))];
  const cards = names.map((n) => imageUrl(tree, dir, n, repo)).filter(Boolean);
  const bull = p.bull.twse + p.bull.tpex;
  const title = p.hits.length ? `${bull} 檔多頭排列中，${p.hits.length} 檔剛突破均線` : `${bull} 檔多頭排列，當日 0 檔符合突破條件`;
  return { ymd, date: ymdDisplay(ymd), dateLabel: dateLabel(ymd), title, ...p, cards };
}

/* read(path) 讀 content 分支檔案；單一期壞掉只略過該期。沒有任何一期回 null。 */
export function buildBreakout({ tree, today, repo, read, onError = () => {} }) {
  const history = [];
  for (const { ymd, dir } of issueDirs(tree, today)) {
    if (history.length >= HISTORY_MAX) break;
    try {
      const manifest = JSON.parse(read(`${dir}/manifest.json`));
      const issue = buildIssue({ ymd, dir, manifest, fb: read(`${dir}/fb.txt`), tree, repo });
      if (issue) history.push(issue); else onError(ymd, new Error("fb.txt 名單與檔數解析不出來或對不起來"));
    } catch (e) { onError(ymd, e); }
  }
  return history.length ? { updatedAt: new Date().toISOString(), count: history.length, latest: history[0], history } : null;
}

/* ---------- 首頁「今日關注動態」卡片 ---------- */
export function breakoutFocusItem(data, today) {
  const l = data && data.latest;
  if (!l || !l.ymd || !Array.isArray(l.hits) || !l.bull) return null;
  const bull = l.bull.twse + l.bull.tpex, n = l.hits.length;
  const pct = (x) => (x > 0 ? "+" : "") + x.toFixed(2) + "%";
  const lead = l.hits.slice(0, 3).map((h) => h.name).join("・");
  return {
    tag: TAG, tone: "insight", icon: "chart",
    title: "台股均線多頭突破",
    desc: n ? `${n} 檔剛突破均線：${lead}${n > 3 ? " 等" : ""}` : `今日無符合・多頭排列 ${bull} 檔`,
    summary: `【台股均線多頭突破】${l.date} 上市市值前 100 大、上櫃前 50 大中，五條均線多頭排列 ${bull} 檔（上市 ${l.bull.twse}、上櫃 ${l.bull.tpex}），`
      + (n ? `其中 ${n} 檔 20 日均量達 1,000 張且收盤剛突破均線：` + l.hits.map((h) => `${h.name} ${h.code}（${pct(h.chg)}，${h.note}）`).join("、") : "當日沒有個股同時符合量能與突破條件")
      + "。僅供研究參考，非投資建議。",
    meta: `${l.date} · 盤後均線篩選${l.ymd === String(today || "") ? "" : "（最新）"}`,
    link: MAB_PAGE,
  };
}

/* 卡片排在產業資金動能之後（無則熱力圖、盤前之後，再無則最前）；已存在者先移除（冪等）。 */
export function insertBreakoutFocus(items, item) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && x.tag !== TAG);
  if (!item) return list;
  let at = -1;
  for (const t of ["產業", "理財", "盤前"]) { at = list.findIndex((x) => x.tag === t); if (at >= 0) break; }
  list.splice(at + 1, 0, item);
  return list;
}
