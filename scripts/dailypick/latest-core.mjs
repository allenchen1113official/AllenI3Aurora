/* =====================================================================
   極光日報・每日來一股 — 前台「分析成果」純邏輯（無 IO，供測試）。

   資料來源（皆為本 repo 內的公開資料，不讀 StockAdvisor 私人 repo）：
   - data/dailypick/history.json：每次分析完追加的一筆摘要（分數、燈號、判讀）。
   - content 分支 content/dailypick/<YYYYMMDD>/：PilotOne 送審包（manifest.json、
     fb.txt 文案、圖卡 PNG；ingest 後另有 _publish/*.jpg）。

   產出 data/dailypick/latest.json：
     { latest: {…最新一檔的完整成果}, history: [{…歷期摘要＋封面圖}], updatedAt }
   送審包還沒到（分析剛完成、Drive 橋接未跑）時，latest 只有 history.json 的摘要，
   面向分數／重點／圖卡留空，下一輪更新補上。
   ===================================================================== */

export const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
export const PAGE_URL = SITE_URL + "dailypick.html";
export const CONTENT_ROOT = "content/dailypick";
export const SUMMARY_MAX = 125;   // 與 update-focus.mjs 的社群摘要上限一致

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
export const ymdOf = (date) => String(date || "").replace(/\D/g, "").slice(0, 8);          // 2026-11-27 → 20261127
export const dotDate = (date) => { const y = ymdOf(date); return y.length === 8 ? `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}` : ""; };
/* M/D（週X）——以日期字面計算星期（與時區無關）。 */
export function mdWeek(date) {
  const y = ymdOf(date);
  if (y.length !== 8) return "";
  const d = new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)));
  return `${+y.slice(4, 6)}/${+y.slice(6, 8)}（週${WEEK[d.getUTCDay()]}）`;
}

const num = (s) => { const n = Number(String(s == null ? "" : s).replace(/,/g, "")); return Number.isFinite(n) ? n : null; };
const f1 = (n) => (typeof n === "number" && Number.isFinite(n) ? n.toFixed(1) : String(n == null ? "" : n));   // 分數一律 1 位小數（36 → 36.0）
const clean = (s) => String(s || "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩";

/* 解析 FB 文案（StockAdvisor daily_pick/copywriter.py 產出的固定版型）。
   每一段各自容錯：解析不到的欄位留 null／空陣列，不丟例外。 */
export function parseFbCaption(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim());
  const out = { headline: "", close: null, chgPct: "", strongest: null, weakest: null, sections: [], dims: [], levels: null, indicators: "", basis: "" };
  out.headline = clean(lines.find((l) => l) || "");

  for (const l of lines) {
    let m;
    if (!out.basis && (m = l.match(/資料基準[:：]\s*(.+?)收盤/))) out.basis = clean(m[1]);
    if (out.close == null && (m = l.match(/收\s*([\d,]+(?:\.\d+)?)\s*元[（(]\s*([+\-−]?\d+(?:\.\d+)?%)\s*[）)]/))) { out.close = num(m[1]); out.chgPct = m[2].replace("−", "-"); }
    if (!out.strongest && (m = l.match(/最強[:：]\s*(.+?)\s*(\d+(?:\.\d+)?)\s*分[；;，,]\s*最弱[:：]\s*(.+?)\s*(\d+(?:\.\d+)?)\s*分/))) {
      out.strongest = { name: clean(m[1]), score: num(m[2]) };
      out.weakest = { name: clean(m[3]), score: num(m[4]) };
    }
    if ((m = l.match(/D(\d{2})\s*([^：:]+)[：:]\s*(\d+(?:\.\d+)?)\s*分/))) {
      const code = "D" + m[1];
      if (!out.dims.some((d) => d.code === code)) out.dims.push({ code, name: clean(m[2]), score: num(m[3]) });
    }
    if (!out.levels && /合理價/.test(l) && /停損/.test(l)) {
      const pick = (re) => { const x = l.match(re); return x ? num(x[1]) : null; };
      const zone = l.match(/買進區\s*([\d,]+(?:\.\d+)?)\s*[～~\-–]\s*([\d,]+(?:\.\d+)?)/);
      out.levels = {
        fair: pick(/合理價\s*([\d,]+(?:\.\d+)?)/),
        entryLow: zone ? num(zone[1]) : null, entryHigh: zone ? num(zone[2]) : null,
        stop: pick(/停損\s*([\d,]+(?:\.\d+)?)/),
        tp1: pick(/停利一\s*([\d,]+(?:\.\d+)?)/),
        target: pick(/目標價?\s*([\d,]+(?:\.\d+)?)/),
      };
    }
    if (!out.indicators && /項指標/.test(l) && /資料完整度/.test(l)) out.indicators = clean(l.replace(/^[^共\d]*/, ""));
  }

  // ①～⑤ 分段重點：段名行以圈號開頭，其後「・」開頭的行為該段條列，遇空行或下一段結束。
  let cur = null;
  for (const l of lines) {
    if (l && CIRCLED.includes(l[0])) {
      const m = l.slice(1).trim().match(/^(.+?)(?:[（(]\s*(\d+(?:\.\d+)?)\s*分\s*[）)])?$/);
      cur = { title: clean(m ? m[1] : l.slice(1)), score: m && m[2] ? num(m[2]) : null, points: [] };
      out.sections.push(cur);
    } else if (cur && /^[・•·]/.test(l)) {
      cur.points.push(clean(l.replace(/^[・•·]\s*/, "")));
    } else if (cur && l) {
      cur = null;
    }
  }
  return out;
}

/* 燈號 → 前台色彩語意（CSS class）。 */
export function lightTone(light) {
  const s = String(light || "");
  if (/綠/.test(s)) return "green";
  if (/黃/.test(s)) return "yellow";
  if (/橘|橙/.test(s)) return "orange";
  if (/紅/.test(s)) return "red";
  return "gray";
}

/* 由 content 分支檔案清單挑出某日送審包的圖卡網址（優先 ingest 轉好的 _publish/*.jpg，
   沒有才用原始 PNG）。順序依 manifest 的 fb.images；無 manifest 時依檔名排序（FB 總覽在前）。 */
export function pickCards({ ymd, tree, manifest, repo, ref = "content", dir = `${CONTENT_ROOT}/${ymd}/` }) {
  const have = new Set((tree || []).filter((p) => p.startsWith(dir)).map((p) => p.slice(dir.length)));
  let names = [];
  try { names = (manifest && manifest.platforms && manifest.platforms.fb && manifest.platforms.fb.images) || []; } catch { names = []; }
  if (!Array.isArray(names) || !names.length) {
    names = [...have].filter((n) => !n.includes("/") && /\.(png|jpe?g)$/i.test(n))
      .sort((a, b) => (/_FB_/.test(b) - /_FB_/.test(a)) || a.localeCompare(b));
  }
  const url = (rel) => `https://raw.githubusercontent.com/${repo}/${ref}/${dir}${rel.split("/").map(encodeURIComponent).join("/")}`;
  const cards = [];
  for (const n of names) {
    const jpg = "_publish/" + String(n).replace(/\.(png|jpe?g)$/i, ".jpg");
    const rel = have.has(jpg) ? jpg : (have.has(n) ? n : "");
    if (!rel) continue;
    const kind = /_FB_/.test(n) ? "fb" : "ig";
    const m = String(n).match(/_IG_(\d)_([^_]+)_/);
    const label = kind === "fb" ? "總覽（FB 版）" : (m ? (m[2] === "總覽" ? "總覽" : m[2].replace("-", "～") + " 逐項指標") : "圖卡");
    cards.push({ kind, label, url: url(rel) });
  }
  return cards;
}

/* 送審包資料夾日期：以分析紀錄的 folder（daily_pick/<YYYYMMDD>，＝產出當天）為準，
   沒有才退回資料基準日。週末或補跑時兩者不同（例：基準 11/27、資料夾 20261129）。 */
export function pkgYmd(r) {
  const m = String((r && r.folder) || "").match(/(\d{8})\/?$/);
  return m ? m[1] : ymdOf(r && r.date);
}

/* ── 分析紀錄自動補登（2026-12-03） ───────────────────────────────
   Claude 排程分析完應追加 history.json 並推送 main；實際多次發生「送審包已進 content 分支、
   history.json 卻沒推上來」（12/1 南亞、12/2 國泰金），前台與後台因此停在上一檔。
   這裡以送審包 fb.txt（固定版型）還原一筆分析紀錄，由 focus-update.yml 自動補上。 */
export const BACKFILL_GRACE_MIN = 45;   // 送審包產出後先等排程自己推 history.json，逾時才補登

/* 由 fb.txt 還原 history.json 的一筆紀錄；必要欄位（代號、名稱、分數、燈號）缺任何一項回傳 null。 */
export function recordFromCaption({ text, ymd, date = "", lookup = null }) {
  const t = String(text || "");
  const m = t.match(/^\s*(.+?)[（(]\s*(\d{4,6}[A-Z]?)\s*[）)]\s*收\s*[\d,.]+\s*元.*?綜合評分\s*(\d+(?:\.\d+)?)\s*[／\/]\s*100[，,]\s*([^・･·\s]+燈)\s*[・･·]\s*([^；;，,。\s]+)[；;]\s*模型判讀[:：]\s*([^。\s]+)/m);
  if (!m) return null;
  const trio = t.match(/公司品質\s*(\d+(?:\.\d+)?)\s*分[、,，]\s*投資時機\s*(\d+(?:\.\d+)?)\s*分[、,，]\s*投資安全\s*(\d+(?:\.\d+)?)\s*分/);
  const cov = t.match(/資料完整度\s*(\d+(?:\.\d+)?)\s*%/);
  const basis = t.match(/資料基準[:：]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  const iso = basis ? `${basis[1]}-${basis[2].padStart(2, "0")}-${basis[3].padStart(2, "0")}`
    : (ymdOf(date).length === 8 ? `${ymdOf(date).slice(0, 4)}-${ymdOf(date).slice(4, 6)}-${ymdOf(date).slice(6, 8)}` : "");
  if (!iso) return null;
  const code = m[2];
  const q = (lookup && lookup(code)) || {};
  return {
    date: iso, code, name: clean(m[1]), market: String(q.market || ""), industry: String(q.industry || ""),
    score: num(m[3]), light: m[4], rating: m[5],
    quality: trio ? num(trio[1]) : null, timing: trio ? num(trio[2]) : null, risk: trio ? num(trio[3]) : null,
    coverage: cov ? Math.round(num(cov[1]) * 10) / 1000 : null,
    action: m[6], folder: `daily_pick/${ymd}`, backfilled: true,
  };
}

/* 找出 content 分支有送審包、history.json 卻沒有對應紀錄的日期，回傳要補登的紀錄（舊到新）。
   條件：manifest topic＝dailypick、圖卡檔名帶代號、該代號不在 history、資料夾日期晚於 history 最後一筆的資料夾、
   且送審包已產出超過 BACKFILL_GRACE_MIN 分鐘（producedAt 讀不到視為已逾時）。 */
export function missingRecords({ history, tree = [], readText = () => "", lookup = null, now = new Date(), graceMin = BACKFILL_GRACE_MIN }) {
  const rows = (Array.isArray(history) ? history : []).filter((r) => r && r.code);
  const done = new Set(rows.map((r) => String(r.code)));
  const lastYmd = rows.map(pkgYmd).sort().pop() || "";
  const days = [...new Set((tree || []).map((p) => (p.match(new RegExp(`^${CONTENT_ROOT}/(\\d{8})/`)) || [])[1]).filter(Boolean))].sort();
  const out = [];
  for (const ymd of days) {
    if (ymd <= lastYmd) continue;
    const dir = `${CONTENT_ROOT}/${ymd}/`;
    let manifest = null;
    try { const t = readText(dir + "manifest.json"); manifest = t ? JSON.parse(t) : null; } catch { manifest = null; }
    if (!manifest || manifest.topic !== "dailypick") continue;
    const at = Date.parse(manifest.producedAt || "");
    if (Number.isFinite(at) && now.getTime() - at < graceMin * 60000) continue;
    const rec = recordFromCaption({ text: readText(dir + "fb.txt"), ymd, date: manifest.date, lookup });
    if (!rec || done.has(rec.code)) continue;
    if (!(tree || []).some((p) => p.startsWith(dir) && p.slice(dir.length).replace(/^_publish\//, "").startsWith(rec.code + "_"))) continue;
    done.add(rec.code);
    out.push(rec);
  }
  return out;
}

/* 把紀錄接到 history.json 原文尾端（不重排既有內容：既有列由 Python 產出，36.0 這類寫法要原樣保留）。 */
export function appendHistoryText(text, records) {
  const line = (r) => " {" + Object.entries(r).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ") + "}";
  const body = String(text || "").replace(/\s*\]\s*$/, "");
  if (!records.length || body === String(text || "")) return String(text || "");
  const sep = /\[\s*$/.test(body) ? "\n" : ",\n";
  return body + sep + records.map(line).join(",\n") + "\n]\n";
}

/* ── 歷期每一檔的獨立頁（2026-12-10，歷期彙整「每日來一股」分頁） ─────────────
   每檔一個 id＝<送審包資料夾 YYYYMMDD>-<代號>（同一基準日多檔時仍唯一），
   完整成果寫 data/dailypick/picks/<id>.json（與 latest.json 的 latest 同形），
   前台 dailypick.html?id=<id> 讀取；歷期彙整卡片連到該頁。 */
export const pickId = (r) => `${pkgYmd(r)}-${String((r && r.code) || "")}`;
export const pickUrl = (id) => `${PAGE_URL}?id=${encodeURIComponent(id)}`;
export const PICK_ID_RE = /^\d{8}-[0-9A-Z]{4,6}$/;

/* 補發送審包的資料夾：事後補發走理財專題管線，放在 content/fin-dailypick-<原日期>/<補發日>/，
   不在 content/dailypick/<原日期>/（2026-12-28 補發欣興、華碩、長榮，前台因此缺圖卡）。多次補發取最新一次。 */
export const REISSUE_PREFIX = "content/fin-dailypick-";
export function reissueDirs(ymd, tree = []) {
  const re = new RegExp(`^${REISSUE_PREFIX}${ymd}/\\d{8}/`);
  return [...new Set((tree || []).map((p) => (p.match(re) || [])[0]).filter(Boolean))].sort().reverse();
}

/* 某檔的送審包（圖卡）；送審包必須是同一檔（避免補產出時日期資料夾與分析紀錄對不上）。
   先找當日送審包，沒有該檔圖卡才退回補發送審包。dir＝實際採用的資料夾。 */
export function pickPkg(r, { tree = [], readText = () => "", repo = "allenchen1113official/AllenI3Aurora", ref = "content" } = {}) {
  const ymd = pkgYmd(r);
  const main = `${CONTENT_ROOT}/${ymd}/`;
  for (const dir of [main, ...reissueDirs(ymd, tree)]) {
    let manifest = null;
    try { const t = readText(`${dir}manifest.json`); manifest = t ? JSON.parse(t) : null; } catch { manifest = null; }
    const cards = pickCards({ ymd, tree, manifest, repo, ref, dir }).filter((c) => decodeURIComponent(c.url).includes(`/${r.code}_`));
    if (cards.length) return { ymd, dir, cards };
  }
  return { ymd, dir: main, cards: [] };
}

/* 送審包文案的資料基準日 →「M/D（週X）」。文案寫法不一（「（週五，最近交易日）收盤」等），只取日期、星期自行換算；
   沒有完整年月日時回傳空字串。 */
export function captionBasis(text) {
  const m = String(text || "").match(/資料基準[:：]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  return m ? mdWeek(`${m[1]}${m[2].padStart(2, "0")}${m[3].padStart(2, "0")}`) : "";
}

/* 分析紀錄的摘要欄位。date 在休市日是發布日、不是交易日，所以資料基準日依序取：
   紀錄手動填的 basis → 送審包文案（caption）的基準日 → date（送審包還沒到時）。 */
export function pickBase(r, caption = "") {
  return {
    date: String(r.date), dateLabel: dotDate(r.date), basis: String(r.basis || "") || captionBasis(caption) || mdWeek(r.date),
    code: String(r.code), name: String(r.name || ""), market: String(r.market || ""), industry: String(r.industry || ""),
    score: num(r.score), light: String(r.light || ""), rating: String(r.rating || ""), tone: lightTone(r.light),
    quality: num(r.quality), timing: num(r.timing), risk: num(r.risk),
    coverage: num(r.coverage), action: String(r.action || ""),
  };
}

/* 送審包的 fb.txt；沒有該檔圖卡（送審包未到或不是同一檔）或讀不到時回傳空字串。 */
function pkgCaption(p, readText) {
  if (!p.cards.length) return "";
  try { return String(readText(`${p.dir}fb.txt`) || ""); } catch { return ""; }
}

/* 某檔的完整成果（摘要＋送審包 fb.txt 解析的面向分數、分段重點、參考價位＋圖卡）。
   送審包未到時面向／重點／圖卡留空。 */
export function buildPick(r, { tree = [], readText = () => "", repo = "allenchen1113official/AllenI3Aurora", ref = "content" } = {}) {
  const p = pickPkg(r, { tree, readText, repo, ref });
  const text = pkgCaption(p, readText);
  const cap = parseFbCaption(text);
  const id = pickId(r);
  const l = Object.assign(pickBase(r, text), {
    id, link: pickUrl(id),
    headline: cap.headline, close: cap.close, chgPct: cap.chgPct,
    strongest: cap.strongest, weakest: cap.weakest,
    dims: cap.dims, sections: cap.sections, levels: cap.levels, indicators: cap.indicators,
    cards: p.cards,
  });
  l.summary = summaryOf(l);
  l.hashtags = `#${l.name} #${l.code} #台股 #個股分析 #極光日報 #每日來一股 #艾倫極光報報`;
  return l;
}

/* 組出 data/dailypick/latest.json。
   history：history.json 陣列；tree：content 分支 content/dailypick/ 下的檔案路徑；
   readText(path)：讀 content 分支檔案內容（讀不到回傳空字串）。 */
export function buildLatest({ history, tree = [], readText = () => "", repo = "allenchen1113official/AllenI3Aurora", ref = "content", now = new Date() }) {
  // 新到舊：先比資料基準日，同日再比產出資料夾日期（補跑／假日加跑時同一基準日會有多檔），
  // 仍相同則以 history.json 中較後面（較晚追加）的一筆為新。
  const rows = (Array.isArray(history) ? history : []).map((r, i) => ({ r, i }))
    .filter(({ r }) => r && r.code && ymdOf(r.date).length === 8)
    .sort((a, b) => (ymdOf(b.r.date).localeCompare(ymdOf(a.r.date))) || pkgYmd(b.r).localeCompare(pkgYmd(a.r)) || (b.i - a.i))
    .map(({ r }) => r);
  if (!rows.length) return null;

  const latest = buildPick(rows[0], { tree, readText, repo, ref });

  const hist = rows.map((r) => {
    const p = pickPkg(r, { tree, readText, repo, ref }); const c = p.cards; const id = pickId(r);
    const b = pickBase(r, pkgCaption(p, readText));
    return Object.assign(b, { id, link: pickUrl(id), cover: (c.find((x) => x.kind === "fb") || c[0] || {}).url || "" });
  });
  return { latest, history: hist, count: hist.length, page: PAGE_URL, updatedAt: now.toISOString() };
}

/* 社群分享／首頁卡片用的摘要（約 125 字元內；數字全部取自分析結果，不重算）。 */
export function summaryOf(l) {
  const head = `${l.name}（${l.code}）12 面向健檢：綜合 ${f1(l.score)} 分、${l.light}・${l.rating}，模型判讀「${l.action}」`;
  const trio = (l.quality != null && l.timing != null && l.risk != null) ? `品質 ${f1(l.quality)}／時機 ${f1(l.timing)}／安全 ${f1(l.risk)}` : "";
  const edge = (l.strongest && l.weakest) ? `最強 ${l.strongest.name} ${f1(l.strongest.score)} 分、最弱 ${l.weakest.name} ${f1(l.weakest.score)} 分` : "";
  const tail = `資料基準 ${l.basis}收盤，非投資建議`;
  // 超過 125 字元時依序捨去次要段落（三項子分數 → 最強最弱），不截斷數字。
  // basis 比 date 的 M/D（週X）長的部分不計入上限，避免更正基準日時擠掉子分數。
  const max = SUMMARY_MAX + Math.max(0, String(l.basis || "").length - mdWeek(l.date).length);
  for (const parts of [[head, trio, edge, tail], [head, edge, tail], [head, tail]]) {
    const out = parts.filter(Boolean).join("；") + "。";
    if (out.length <= max) return out;
  }
  return [head, tail].join("；") + "。";
}

/* 首頁「今日關注動態」卡片（data/focus.json 的一則）。today：台北今日 YYYYMMDD。 */
export function focusItem(data, today) {
  const l = data && data.latest;
  if (!l || !l.code || l.score == null) return null;
  const isToday = ymdOf(l.date) === String(today || "");
  return {
    tag: "個股", tone: "intelligence", icon: "wallet",
    title: `每日來一股｜${l.name} ${l.code}`,
    desc: `綜合 ${f1(l.score)} 分・${l.light}${l.rating}・${l.action}`,
    summary: l.summary || summaryOf(l),
    meta: `${l.dateLabel} · 12 面向健檢${isToday ? "" : "（最新）"}`,
    link: PAGE_URL,
  };
}

/* 把每日來一股卡片放進 focus items：排在「選股」之後、無選股則在「日報」之前、再無則最後。
   已存在同 tag 者先移除（冪等）。 */
export function insertFocus(items, item) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && x.tag !== "個股");
  if (!item) return list;
  let at = list.findIndex((x) => x.tag === "選股");
  if (at >= 0) at += 1;
  else { at = list.findIndex((x) => x.tag === "日報"); if (at < 0) at = list.length; }
  list.splice(at, 0, item);
  return list;
}
