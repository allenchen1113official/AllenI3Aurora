/* =====================================================================
   極光日報・產業資金動能 — 成品頁 industryflow.html 與今日關注動態卡片的純邏輯（無 I/O）

   來源：content 分支 content/industryflow/<YYYYMMDD>/manifest.json＋fb.txt＋圖卡
   （StockAdvisor industry_flow/pilotone.py 每交易日產出的 PilotOne 送審包）。fb.txt 格式：
     【34 大產業資金動能排行：電子通路業 85 分居冠】
     （一行引言）
     📅 2026/12/28（一）收盤｜加權 …、櫃買 …，成交 … 億，漲跌家數 …；三大法人 …
     🏆 產業資金動能 IMS 前 5
     1. 電子通路業 85 分｜強勢流入｜5 日 +6.9%
     　龍頭：3036 文曄、3702 大聯大
     🧊 動能墊底
     ・造紙工業 28 分｜弱勢
     💡 今日主流：…  🔄 可能接棒：…  💸 資金相對移動（估算）：…  ⚠️ 風險：…  👀 明日觀察：…
     📌 持續強勢：A、B｜新轉強：C｜…
   輸出 data/industryflow.json：{ updatedAt, count, latest, history[] }（日期新到舊）。
   ===================================================================== */
import { imageUrl, packageDates } from "../content-package.mjs";

export const FLOW_ROOT = "content/industryflow";
export const FLOW_PAGE = "https://allenchen1113official.github.io/AllenI3Aurora/industryflow.html";
export const HISTORY_MAX = 30;
const TAG = "產業";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const num = (v) => Number(String(v).replace("−", "-"));
export const ymdDisplay = (y) => `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`;
export const dateLabel = (y) => `${y.slice(0, 4)}/${y.slice(4, 6)}/${y.slice(6, 8)}（${"日一二三四五六"[new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8))).getUTCDay()]}）`;

/* fb.txt → 內容；前 5 名解析不出來回 null（不上半套資料）。 */
const NOTES = [["💡", "今日主流"], ["🔄", "可能接棒"], ["💸", "資金相對移動（估算）"], ["⚠", "風險"], ["👀", "明日觀察"]];
export function parseFlowFb(fb) {
  const lines = String(fb || "").split(/\r?\n/).map((l) => l.replace(/^[\s　]+|[\s　]+$/g, ""));
  const out = { headline: "", hook: "", market: "", top: [], bottom: [], notes: [], states: [] };
  const h = lines.findIndex((l) => /^【.+】$/.test(l));
  if (h >= 0) { out.headline = str(lines[h].slice(1, -1), 80); if (lines[h + 1] && !lines[h + 1].startsWith("📅")) out.hook = str(lines[h + 1], 120); }
  for (const l of lines) {
    if (l.startsWith("📅")) { out.market = str(l.replace(/^📅\s*/u, "").replace(/^[^｜]*｜/, "")); continue; }
    let m = l.match(/^\d+\.\s*(.+?)\s+(\d+)\s*分｜([^｜]+)｜5\s*日\s*([+\-−]?\d+(?:\.\d+)?)%$/);
    if (m) { out.top.push({ name: str(m[1], 20), score: num(m[2]), state: str(m[3], 12), chg5: num(m[4]), leaders: [] }); continue; }
    m = l.match(/^龍頭[:：](.+)$/);
    if (m && out.top.length) { out.top[out.top.length - 1].leaders = m[1].split("、").map((s) => str(s, 24)).filter(Boolean); continue; }
    m = l.match(/^・\s*(.+?)\s+(\d+)\s*分｜(.+)$/);
    if (m) { out.bottom.push({ name: str(m[1], 20), score: num(m[2]), state: str(m[3], 12) }); continue; }
    if (l.startsWith("📌")) {
      out.states = l.replace(/^📌\s*/u, "").split("｜").map((s) => { const [label, list] = s.split(/[:：]/); return { label: str(label, 12), names: String(list || "").split("、").map((x) => str(x, 20)).filter(Boolean) }; }).filter((x) => x.names.length);
      continue;
    }
    const n = NOTES.find(([e]) => l.startsWith(e));
    if (n) { const text = str(l.replace(/^[^:：]*[:：]\s*/, ""), 400); if (text) out.notes.push({ label: n[1], text }); }
  }
  return out.top.length ? out : null;
}

export function buildIssue({ ymd, manifest, fb, tree, repo }) {
  const p = parseFlowFb(fb);
  if (!p) return null;
  const pf = (manifest && manifest.platforms) || {};
  const names = [...new Set([pf.fb, pf.ig, pf.threads].flatMap((x) => (x && Array.isArray(x.images) ? x.images : [])).map(String))];
  const cards = names.map((n) => imageUrl(tree, `${FLOW_ROOT}/${ymd}`, n, repo)).filter(Boolean);
  return { ymd, date: ymdDisplay(ymd), dateLabel: dateLabel(ymd), title: p.headline || `產業資金動能：${p.top[0].name} ${p.top[0].score} 分居冠`, ...p, cards };
}

/* read(path) 讀 content 分支檔案；單一期壞掉只略過該期。沒有任何一期回 null。 */
export function buildFlow({ tree, today, repo, read, onError = () => {} }) {
  const history = [];
  for (const ymd of packageDates(tree, FLOW_ROOT, today)) {
    if (history.length >= HISTORY_MAX) break;
    try {
      const manifest = JSON.parse(read(`${FLOW_ROOT}/${ymd}/manifest.json`));
      const issue = buildIssue({ ymd, manifest, fb: read(`${FLOW_ROOT}/${ymd}/fb.txt`), tree, repo });
      if (issue) history.push(issue); else onError(ymd, new Error("fb.txt 解析不到前 5 名"));
    } catch (e) { onError(ymd, e); }
  }
  return history.length ? { updatedAt: new Date().toISOString(), count: history.length, latest: history[0], history } : null;
}

/* ---------- 首頁「今日關注動態」卡片 ---------- */
export function industryFocusItem(data, today) {
  const l = data && data.latest;
  if (!l || !l.ymd || !Array.isArray(l.top) || !l.top.length) return null;
  const lead = l.top.slice(0, 3).map((t) => `${t.name} ${t.score}`).join("・");
  return {
    tag: TAG, tone: "insight", icon: "chart",
    title: "極光日報・產業資金動能",
    desc: `IMS 前 3：${lead}`,
    summary: `【產業資金動能】${l.date} 34 大產業 IMS 前 5：` + l.top.map((t, i) => `${i + 1}. ${t.name} ${t.score} 分（${t.state}）`).join("、") + "。僅供研究參考，非投資建議。",
    meta: `${l.date} · 盤後資金動能${l.ymd === String(today || "") ? "" : "（最新）"}`,
    link: FLOW_PAGE,
  };
}

/* 卡片排在熱力圖（理財）之後，無熱力圖則在盤前之後，再無則最前；已存在者先移除（冪等）。 */
export function insertIndustryFocus(items, item) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && x.tag !== TAG);
  if (!item) return list;
  let at = list.findIndex((x) => x.tag === "理財");
  if (at < 0) at = list.findIndex((x) => x.tag === "盤前");
  list.splice(at + 1, 0, item);
  return list;
}
