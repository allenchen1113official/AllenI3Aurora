/* =====================================================================
   台股盤前速報 — 完整報告 HTML → 前台可讀的結構化內容（純函式，無相依）。

   Drive `finance/TSMPreBrief/<YYYYMMDD>/台股盤前速報_<YYYYMMDD>.html` 是排程產出的
   完整報告。Drive 檢視器只會顯示 HTML 原始碼，讀者看不懂；這裡把它解析成
   `data/prebrief/<YYYYMMDD>.json`，由 `prebrief.html?d=<YYYYMMDD>` 以與週報／月報
   相同的版面呈現（一律 DOM API 建節點，不把報告的 HTML 直接塞進頁面）。

   輸出：
     { ymd, date, title, sub, basis, note,
       sections: [{ no, title, blocks: [...] }] }
   blocks：
     { t:"h", text }                         小標（h3／h4）
     { t:"lead"|"p"|"note"|"caveat"|"verdict"|"formula", runs }   段落
     { t:"kpi", rows:[{ k, v, note, dir }] } 指標格（.kpi／.sw）
     { t:"table", head:[runs…], rows:[[{ runs, num, dir }]] }
     { t:"flow", steps:[{ text, z }] }       漏斗
     { t:"list", ordered, items:[runs…] }
     { t:"src", lines:[text…] }              資料來源
   runs：[{ s, b?, d? }]（b＝粗體；d＝"up"｜"dn"，台股慣例紅漲綠跌由前台上色）
   ===================================================================== */

const VOID = new Set(["br", "img", "hr", "meta", "link", "input", "col", "wbr"]);
const SKIP = new Set(["script", "style", "head", "title", "noscript", "svg", "template"]);
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", times: "×", minus: "−", rarr: "→", larr: "←", ge: "≥", le: "≤", ne: "≠", plusmn: "±", deg: "°", hellip: "…", mdash: "—", ndash: "–", cap: "∩" };

export function decodeEntities(s) {
  return String(s == null ? "" : s).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    const k = e.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENT, k) ? ENT[k] : m;
  });
}

/* 寬鬆的 HTML → 節點樹（{tag, cls:[…], kids:[…]}｜{text}）。標籤沒配對也不丟例外。 */
export function parseHtml(html) {
  const src = String(html || "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!doctype[^>]*>/gi, "");
  const root = { tag: "#root", cls: [], kids: [] };
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+|<)/g;
  let skip = null, m;
  while ((m = re.exec(src))) {
    if (m[4] != null) { if (!skip) stack[stack.length - 1].kids.push({ text: decodeEntities(m[4]) }); continue; }
    const close = m[1] === "/", tag = m[2].toLowerCase();
    if (skip) { if (close && tag === skip) skip = null; continue; }
    if (close) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; }
      continue;
    }
    if (SKIP.has(tag)) { if (!/\/\s*$/.test(m[3])) skip = tag; continue; }
    const cm = m[3].match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const node = { tag, cls: cm ? (cm[1] || cm[2] || cm[3] || "").split(/\s+/).filter(Boolean) : [], kids: [] };
    // <p> 不能巢狀：遇到新的區塊標籤先收掉還開著的 <p>
    if (/^(p|div|table|ul|ol|h[1-6]|section)$/.test(tag) && stack[stack.length - 1].tag === "p") stack.pop();
    stack[stack.length - 1].kids.push(node);
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) stack.push(node);
  }
  return root;
}

const has = (n, c) => !!(n && n.cls && n.cls.includes(c));
const dirOf = (n) => (has(n, "up") ? "up" : has(n, "dn") || has(n, "down") ? "dn" : "");
const squash = (s) => String(s).replace(/[ \t\r\n ]+/g, " ");

/* 行內內容 → runs（合併相鄰同樣式、收斂空白；<br> 轉成換行）。 */
export function runsOf(node) {
  const out = [];
  const push = (s, b, d) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && !!last.b === !!b && (last.d || "") === (d || "")) last.s += s;
    else { const r = { s }; if (b) r.b = true; if (d) r.d = d; out.push(r); }
  };
  const walk = (n, b, d) => {
    if (n.text != null) { push(squash(n.text), b, d); return; }
    if (n.tag === "br") { push("\n", b, d); return; }
    const nb = b || n.tag === "b" || n.tag === "strong" || n.tag === "th";
    const nd = dirOf(n) || d;
    for (const k of n.kids) walk(k, nb, nd);
  };
  for (const k of node.kids || []) walk(k, false, "");
  for (const r of out) r.s = r.s.replace(/ *\n */g, "\n").replace(/ {2,}/g, " ");
  if (out.length) { out[0].s = out[0].s.replace(/^\s+/, ""); out[out.length - 1].s = out[out.length - 1].s.replace(/\s+$/, ""); }
  return out.filter((r) => r.s);
}
export const textOf = (node) => runsOf(node).map((r) => r.s).join("").trim();
const els = (n) => (n.kids || []).filter((k) => k.tag);
const find = (n, pred) => { for (const k of els(n)) { if (pred(k)) return k; const d = find(k, pred); if (d) return d; } return null; };

function kpiRows(node) {
  const rows = [];
  for (const cell of els(node)) {
    const kids = els(cell);
    const kEl = kids.find((x) => x.tag === "b" || x.tag === "strong");
    const noteEl = kids.find((x) => x.tag === "i" || x.tag === "em" || has(x, "note"));
    const vEl = kids.find((x) => x !== kEl && x !== noteEl && x.tag === "span");
    const k = kEl ? textOf(kEl) : "";
    const v = vEl ? textOf(vEl) : "";
    const note = noteEl ? textOf(noteEl) : "";
    const dir = dirOf(noteEl) || dirOf(vEl) || dirOf(kEl) || dirOf(cell);
    if (k || v || note) rows.push({ k: k || (v ? "" : textOf(cell)), v, note, dir });
    else { const t = textOf(cell); if (t) rows.push({ k: t, v: "", note: "", dir: dirOf(cell) }); }
  }
  return rows;
}

function tableOf(node) {
  const trs = [];
  const collect = (n) => { for (const k of els(n)) { if (k.tag === "tr") trs.push(k); else if (/^(thead|tbody|tfoot)$/.test(k.tag)) collect(k); } };
  collect(node);
  let head = [];
  const rows = [];
  trs.forEach((tr, i) => {
    const cells = els(tr).filter((c) => c.tag === "th" || c.tag === "td");
    if (!cells.length) return;
    if (i === 0 && cells.every((c) => c.tag === "th")) { head = cells.map((c) => ({ text: textOf(c), num: has(c, "num") })); return; }
    rows.push(cells.map((c) => {
      const cell = { runs: runsOf(c) };
      if (has(c, "num")) cell.num = true;
      const d = dirOf(c); if (d) cell.dir = d;
      return cell;
    }));
  });
  return { t: "table", head, rows };
}

const BLOCK_CLS = [["lead", "lead"], ["caveat", "caveat"], ["verdict", "verdict"], ["formula", "formula"], ["note", "note"]];

/* 一個區塊節點 → blocks（看不懂的容器往下走，文字一律保留，不漏內容）。 */
function blocksOf(node, out) {
  for (const n of node.kids || []) {
    if (n.text != null) { const s = squash(n.text).trim(); if (s) out.push({ t: "p", runs: [{ s }] }); continue; }
    const tag = n.tag;
    if (tag === "h3" || tag === "h4" || tag === "h5") { const text = textOf(n); if (text) out.push({ t: "h", text }); continue; }
    if (tag === "table") { const tb = tableOf(n); if (tb.rows.length || tb.head.length) out.push(tb); continue; }
    if (tag === "ul" || tag === "ol") {
      const items = els(n).filter((k) => k.tag === "li").map(runsOf).filter((r) => r.length);
      if (items.length) out.push({ t: "list", ordered: tag === "ol", items });
      continue;
    }
    if (has(n, "kpi") || has(n, "sw")) { const rows = kpiRows(n); if (rows.length) out.push({ t: "kpi", rows }); continue; }
    if (has(n, "flow")) {
      const steps = els(n).filter((k) => k.tag !== "em" && k.tag !== "i").map((k) => ({ text: textOf(k), z: has(k, "z") })).filter((s) => s.text && !/^[→>➜]+$/.test(s.text));
      if (steps.length) out.push({ t: "flow", steps });
      continue;
    }
    if (has(n, "src")) {
      const lines = textOf(n).split(/\n+/).map((s) => s.trim()).filter(Boolean);
      if (lines.length) out.push({ t: "src", lines });
      continue;
    }
    const cls = BLOCK_CLS.find(([c]) => has(n, c));
    if (cls || tag === "p" || tag === "blockquote") {
      const runs = runsOf(n);
      if (runs.length) out.push({ t: cls ? cls[1] : "p", runs });
      continue;
    }
    if (tag === "div" || tag === "section" || tag === "article" || tag === "main" || tag === "figure") {
      // 沒有區塊子節點的 div 當成一段文字；否則往下走
      if (!els(n).some((k) => /^(div|p|table|ul|ol|h[1-6]|section)$/.test(k.tag))) { const runs = runsOf(n); if (runs.length) out.push({ t: "p", runs }); }
      else blocksOf(n, out);
      continue;
    }
    if (tag === "br" || tag === "hr" || tag === "img") continue;
    const runs = runsOf(n);
    if (runs.length) out.push({ t: "p", runs });
  }
}

/* 完整報告 HTML → 結構化內容。解析不出任何段落時回傳 null（呼叫端保留原狀）。 */
export function parseReport(html, ymd) {
  const root = parseHtml(html);
  const body = find(root, (n) => n.tag === "body") || root;
  const h1 = find(body, (n) => n.tag === "h1");
  const sub = find(body, (n) => has(n, "sub"));
  const basis = find(body, (n) => has(n, "basis"));
  const foot = find(body, (n) => has(n, "foot") || n.tag === "footer");

  const sections = [];
  let cur = null;
  const walk = (node) => {
    for (const n of node.kids || []) {
      if (n.text != null) { if (cur) { const s = squash(n.text).trim(); if (s) cur.blocks.push({ t: "p", runs: [{ s }] }); } continue; }
      if (n === foot || has(n, "hero") || n.tag === "h1" || n.tag === "header") continue;
      if (n.tag === "h2") {
        const noEl = els(n).find((k) => has(k, "n"));
        const no = noEl ? textOf(noEl) : "";
        const title = textOf({ kids: n.kids.filter((k) => k !== noEl) });
        cur = { no, title: title || textOf(n), blocks: [] };
        sections.push(cur);
        continue;
      }
      if ((n.tag === "div" || n.tag === "section" || n.tag === "main" || n.tag === "article") && find(n, (k) => k.tag === "h2")) { walk(n); continue; }
      if (cur) blocksOf({ kids: [n] }, cur.blocks);
    }
  };
  walk(body);
  const kept = sections.filter((s) => s.blocks.length);
  if (!kept.length) return null;
  kept.forEach((s, i) => { if (!s.no) s.no = String(i + 1); });
  const y = String(ymd || "").replace(/\D/g, "");
  return {
    ymd: y,
    date: y.length === 8 ? `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}` : "",
    title: (h1 && textOf(h1)) || "台股盤前速報",
    sub: sub ? textOf(sub) : "",
    basis: basis ? textOf(basis) : "",
    note: "本內容為資料彙整，非投資建議。",
    sections: kept,
  };
}

/* ---------- 歷期彙整卡片 ---------- */
export const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
export const pageLink = (ymd) => `${SITE_URL}prebrief.html?d=${ymd}`;
const LOCAL_CARD = "/AllenI3Aurora/assets/prebrief/prebrief-card.png";

/* data/prebrief.json（最新一日）→ 歷期彙整卡片：點擊開本站 prebrief.html?d=，原始報告留在 source。 */
export function archiveEntryOf(cur) {
  const ymd = String((cur && cur.date) || "").replace(/\D/g, "");
  if (ymd.length !== 8) return null;
  return {
    no: "prebrief-" + ymd, kind: "盤前速報", date: cur.date, tone: "insight",
    title: `台股盤前速報｜${cur.date}`,
    desc: cur.desc || "", cover: cur.image || LOCAL_CARD,
    link: pageLink(ymd), source: cur.source || "",
    summary: cur.summary || "",
    items: Array.isArray(cur.highlights) ? cur.highlights.length : 0,
  };
}

/* 歷期卡片的連結一律改連本站頁面（舊資料連的是 Drive 上的 HTML 原始檔，移到 source）。
   回傳 { list, changed }；不是 prebrief-<YYYYMMDD> 的卡片不動。 */
export function migrateArchive(arch) {
  let changed = false;
  const list = (Array.isArray(arch) ? arch : []).map((x) => {
    const m = String((x && x.no) || "").match(/^prebrief-(\d{8})$/);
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

/* 以 no 新增或覆寫一筆並維持日期新到舊。 */
export function upsertArchive(arch, entry) {
  const list = (Array.isArray(arch) ? arch : []).slice();
  const i = list.findIndex((x) => String(x.no) === String(entry.no));
  if (i >= 0 && JSON.stringify(list[i]) === JSON.stringify(entry)) return { list, changed: false };
  if (i >= 0) list[i] = entry; else list.push(entry);
  const num = (x) => Number(String(x.date || "").replace(/\D/g, "")) || 0;
  list.sort((a, b) => num(b) - num(a));
  return { list, changed: true };
}

/* 還沒有 data/prebrief/<ymd>.json 的日期（新到舊，最多 limit 筆、只看 maxDays 天內）。 */
export function missingDays(arch, haveYmds, todayYmd, { limit = 40, maxDays = 90 } = {}) {
  const have = new Set(haveYmds || []);
  const t = Date.UTC(+todayYmd.slice(0, 4), +todayYmd.slice(4, 6) - 1, +todayYmd.slice(6, 8));
  const out = [];
  for (const x of Array.isArray(arch) ? arch : []) {
    const m = String((x && x.no) || "").match(/^prebrief-(\d{8})$/);
    if (!m || have.has(m[1])) continue;
    const d = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8));
    if ((t - d) / 86400000 > maxDays) continue;
    out.push(m[1]);
  }
  return out.sort().reverse().slice(0, limit);
}
