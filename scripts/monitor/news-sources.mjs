/* =====================================================================
   排程新聞來源 · 純邏輯（瀏覽器與 Node 共用，無相依、無 I/O）（2026-12-18）

   資料流：
     後台「排程監控 › 新聞來源」編修 → Firestore aurora_news_sources/config（單一文件，
       開頁讀 1 次、按儲存寫 1 次，不即時訂閱）
     → 監控代理（run-monitor.mjs）每輪讀該文件 1 次，內容與 repo 的 data/news-sources.json
       不同時以 GitHub Contents API 提交 → 網站 data/news-sources.json（Claude 排程從這裡讀來源）
     各 Claude 排程每輪結束寫 Drive ops/fetch/fetch_report_<排程id>.json（逐筆來源成敗）
     → 監控代理讀入成快照 schedule_status.newsFetch → 後台顯示「最近抓取」。
     排程尚未回報前，退回 data/news-sources.json 內每筆來源的 audit（2026-12-18 人工盤點）。
   ===================================================================== */

export const CONFIG_DOC = "aurora_news_sources/config";
export const DATA_FILE = "data/news-sources.json";
export const REPORT_PREFIX = "fetch_report_";       // Drive ops/fetch/fetch_report_<id>.json
export const LIMITS = { schedules: 40, sources: 60, name: 60, url: 400, note: 200, when: 40 };

/* 抓取結果：key → [顯示、色調、嚴重度] */
export const RESULTS = {
  ok:      ["成功", "success", 0],
  assumed: ["推定成功", "info", 1],
  skipped: ["本輪沒抓", "muted", 2],
  partial: ["部分／過期", "warning", 3],
  unknown: ["讀不到明細", "muted", 2],
  fail:    ["失敗", "danger", 4],
  none:    ["尚無紀錄", "muted", 1],
};
const RESULT_ALIAS = {
  success: "ok", succeeded: "ok", "✅": "ok", "成功": "ok",
  inferred: "assumed", "🟡": "assumed", "推定成功": "assumed",
  stale: "partial", warn: "partial", warning: "partial", "⚠️": "partial", "部分成功": "partial",
  error: "fail", failed: "fail", failure: "fail", blocked: "fail", "🔴": "fail", "失敗": "fail",
  skip: "skipped", "略過": "skipped", "❓": "unknown",
};
export function normResult(r) {
  const k = String(r == null ? "" : r).trim();
  const low = k.toLowerCase();
  if (RESULTS[low]) return low;
  return RESULT_ALIAS[low] || RESULT_ALIAS[k] || (k ? "unknown" : "none");
}

export const KINDS = { claude: "Claude 排程", actions: "GitHub Actions", mac: "Mac mini" };

const str = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const isoOrNull = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

export function slugify(s) {
  const a = String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return a || "src";
}
export function uniqueId(base, taken) {
  const set = taken instanceof Set ? taken : new Set(taken || []);
  let id = slugify(base), i = 2;
  while (set.has(id)) id = `${slugify(base)}-${i++}`;
  return id;
}
function idFromUrl(url) {
  try { const u = new URL(url); return u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, ""); } catch { return ""; }
}

/* 網址：允許空白（網路搜尋、無固定網址），否則須為 http(s) */
export function validUrl(url) {
  if (!url) return true;
  try { const u = new URL(url); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}
export function validateSource(src) {
  if (!str(src && src.name, LIMITS.name)) return "請填來源名稱";
  if (!validUrl(str(src.url, LIMITS.url))) return "網址須以 http:// 或 https:// 開頭（沒有固定網址可留空）";
  return "";
}
export function validateSchedule(s) {
  if (!str(s && s.name, LIMITS.name)) return "請填排程名稱";
  return "";
}

function normAudit(a) {
  if (!a || typeof a !== "object") return null;
  const out = { at: isoOrNull(a.at), result: normResult(a.result), note: str(a.note, LIMITS.note) };
  return out.result === "none" && !out.at && !out.note ? null : out;
}
export function normalizeSource(s, taken = new Set()) {
  const name = str(s && s.name, LIMITS.name);
  const url = str(s && s.url, LIMITS.url);
  let id = str(s && s.id, 60).replace(/[^a-z0-9-]/gi, "").toLowerCase();
  if (!id || taken.has(id)) id = uniqueId(id || idFromUrl(url) || name, taken);
  taken.add(id);
  const out = { id, name, url: validUrl(url) ? url : "", note: str(s && s.note, LIMITS.note), enabled: !(s && s.enabled === false) };
  const audit = normAudit(s && s.audit);
  if (audit) out.audit = audit;
  return out;
}
export function normalizeSchedule(s, taken = new Set()) {
  let id = str(s && s.id, 40).replace(/[^a-z0-9-]/gi, "").toLowerCase();
  if (!id || taken.has(id)) id = uniqueId(id || (slugify(s && s.name) === "src" ? "sched" : s.name), taken);
  taken.add(id);
  const srcIds = new Set();
  return {
    id, name: str(s && s.name, LIMITS.name), when: str(s && s.when, LIMITS.when),
    kind: KINDS[s && s.kind] ? s.kind : "claude", note: str(s && s.note, LIMITS.note),
    sources: (Array.isArray(s && s.sources) ? s.sources : []).slice(0, LIMITS.sources).map((x) => normalizeSource(x, srcIds)).filter((x) => x.name),
  };
}
export function normalizeConfig(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const taken = new Set();
  return {
    version: 1,
    updatedAt: isoOrNull(r.updatedAt),
    updatedBy: str(r.updatedBy, 120),
    schedules: (Array.isArray(r.schedules) ? r.schedules : []).slice(0, LIMITS.schedules).map((s) => normalizeSchedule(s, taken)).filter((s) => s.name),
  };
}

/* 只比較內容（不含 updatedAt／updatedBy），用來決定要不要同步到 repo */
export function configKey(cfg) { return JSON.stringify(normalizeConfig(cfg).schedules); }
export function sameContent(a, b) { return configKey(a) === configKey(b); }
export function toFileJson(cfg) { return JSON.stringify(normalizeConfig(cfg), null, 2) + "\n"; }
export function countSources(cfg) { return (cfg.schedules || []).reduce((n, s) => n + s.sources.length, 0); }

/* ---------------- 編修（不改動原物件） ---------------- */
const clone = (o) => JSON.parse(JSON.stringify(o));
export function upsertSchedule(cfg, sched) {
  const c = clone(cfg), i = c.schedules.findIndex((s) => s.id === sched.id);
  const taken = new Set(c.schedules.filter((s) => s.id !== sched.id).map((s) => s.id));
  const n = normalizeSchedule({ ...(i >= 0 ? c.schedules[i] : {}), ...sched, sources: i >= 0 ? c.schedules[i].sources : sched.sources || [] }, taken);
  if (i >= 0) c.schedules[i] = n; else c.schedules.push(n);
  return { cfg: c, id: n.id };
}
export function removeSchedule(cfg, id) { const c = clone(cfg); c.schedules = c.schedules.filter((s) => s.id !== id); return c; }
export function upsertSource(cfg, schedId, src) {
  const c = clone(cfg), s = c.schedules.find((x) => x.id === schedId);
  if (!s) throw new Error("找不到排程");
  const i = s.sources.findIndex((x) => x.id === src.id);
  if (i < 0 && s.sources.length >= LIMITS.sources) throw new Error(`每個排程最多 ${LIMITS.sources} 筆來源`);
  const taken = new Set(s.sources.filter((x) => x.id !== src.id).map((x) => x.id));
  const n = normalizeSource({ ...(i >= 0 ? s.sources[i] : {}), ...src }, taken);
  if (i >= 0) s.sources[i] = n; else s.sources.push(n);
  return { cfg: c, id: n.id };
}
export function removeSource(cfg, schedId, srcId) {
  const c = clone(cfg), s = c.schedules.find((x) => x.id === schedId);
  if (s) s.sources = s.sources.filter((x) => x.id !== srcId);
  return c;
}
/* 寫入 Firestore 的 payload（欄位須與 firebase/firestore.rules 的 newsSourcesFields 一致） */
export function buildConfigDoc(cfg, email, now = Date.now()) {
  const n = normalizeConfig(cfg);
  return { version: 1, updatedAt: new Date(now).toISOString(), updatedBy: str(email, 120), schedules: n.schedules };
}

/* ---------------- 排程回報（Drive ops/fetch/fetch_report_<id>.json） ----------------
   {
     "schedule": "noon", "runAt": "2026-12-18T11:30:00+08:00", "finishedAt": "…",
     "sources": [ { "id": "hn-buzzing", "url": "https://…", "name": "…", "result": "ok|partial|fail|skipped|unknown", "at": "…", "note": "…" } ]
   } */
export function normalizeFetchReport(json) {
  if (!json || typeof json !== "object") return null;
  const schedule = str(json.schedule, 40).toLowerCase();
  const runAt = isoOrNull(json.runAt || json.startedAt || json.generatedAt);
  if (!schedule || !runAt || !Array.isArray(json.sources)) return null;
  return {
    schedule, runAt, finishedAt: isoOrNull(json.finishedAt),
    sources: json.sources.slice(0, 80).map((s) => ({
      id: str(s && s.id, 60).toLowerCase(), url: str(s && s.url, LIMITS.url), name: str(s && s.name, LIMITS.name),
      result: normResult(s && s.result), at: isoOrNull(s && s.at) || runAt, note: str(s && s.note, LIMITS.note),
    })).filter((s) => s.id || s.url || s.name),
  };
}

const urlKey = (u) => { const k = idFromUrl(u); return k ? k.toLowerCase() : ""; };
/* 合併：設定 × 最新排程回報 × 盤點基準 → 每筆來源的最近抓取狀態 */
export function mergeStatus(cfg, reports = [], now = Date.now()) {
  const bySched = new Map();
  for (const r of reports || []) {
    const n = r && r.sources ? r : normalizeFetchReport(r);
    if (!n) continue;
    const prev = bySched.get(n.schedule);
    if (!prev || Date.parse(n.runAt) > Date.parse(prev.runAt)) bySched.set(n.schedule, n);
  }
  return normalizeConfig(cfg).schedules.map((s) => {
    const rep = bySched.get(s.id) || null;
    const rows = s.sources.map((src) => {
      let hit = null;
      if (rep) hit = rep.sources.find((x) => x.id && x.id === src.id)
        || (src.url && rep.sources.find((x) => x.url && urlKey(x.url) === urlKey(src.url)))
        || rep.sources.find((x) => x.name && x.name === src.name) || null;
      let latest;
      if (hit) latest = { at: hit.at, result: hit.result, note: hit.note, from: "report" };
      else if (rep && src.enabled) latest = { at: rep.runAt, result: "skipped", note: "本輪回報沒有這個來源", from: "report" };
      else if (src.audit) latest = { ...src.audit, from: "audit" };
      else latest = { at: null, result: "none", note: "", from: "none" };
      if (!src.enabled) latest = { ...latest, result: latest.from === "report" ? latest.result : "none" };
      const ageH = latest.at ? (now - Date.parse(latest.at)) / 3600000 : NaN;
      return { ...src, latest, ageH };
    });
    // 回報裡有、設定沒有的來源（排程臨時加的），列出供參考
    const extra = rep ? rep.sources.filter((x) => !rows.some((r) => (x.id && r.id === x.id) || (x.url && r.url && urlKey(x.url) === urlKey(r.url)) || (x.name && r.name === x.name))) : [];
    return { ...s, report: rep ? { runAt: rep.runAt, finishedAt: rep.finishedAt } : null, rows, extra };
  });
}
export function summarize(merged) {
  const c = { total: 0, ok: 0, warn: 0, fail: 0, none: 0, disabled: 0 };
  for (const s of merged || []) for (const r of s.rows) {
    c.total++;
    if (!r.enabled) { c.disabled++; continue; }
    const k = r.latest.result;
    if (k === "fail") c.fail++;
    else if (k === "partial" || k === "skipped" || k === "unknown") c.warn++;
    else if (k === "none") c.none++;
    else c.ok++;
  }
  return c;
}
export const severity = (k) => (RESULTS[k] || RESULTS.unknown)[2];
