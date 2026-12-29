/* =====================================================================
   排程監控 · 純邏輯（瀏覽器與 Node 共用，無相依、無 I/O）

   - cron：解析 5 欄位 cron（支援 * , - / 與 CRON_TZ=Asia/Taipei 前綴），
     推算上一次／下一次應觸發時間；GitHub Actions 的 cron 一律 UTC。
   - evaluateWorkflow：依最近執行紀錄＋排程推算健康度（ok／running／warn／fail／idle／disabled）。
   - evaluateDataCheck：依 data/*.json 的日期或時間戳判斷產出是否新鮮（台北時間）。
   - 後台頁（admin/schedule-monitor.jsx）以 <script type="module"> 載入本檔，
     監控代理（run-monitor.mjs）在 Node 端使用同一份邏輯，兩邊判斷一致。
   ===================================================================== */
import { policyFor, DATA_CHECKS, CLAUDE_TASKS, AGENT_REPORT, MACMINI } from "./registry.mjs";

export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
const TPE = 8 * HOUR; // 台北 = UTC+8，無日光節約

/* ---------------- 時間格式（台北） ---------------- */
const pad = (n) => String(n).padStart(2, "0");
const WD = ["日", "一", "二", "三", "四", "五", "六"];
export function tpeParts(ms) {
  const d = new Date(ms + TPE);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes(), wd: d.getUTCDay() };
}
export function fmtTpe(ms, withDate = true) {
  if (!Number.isFinite(ms)) return "—";
  const p = tpeParts(ms);
  return (withDate ? `${pad(p.m)}/${pad(p.d)}（${WD[p.wd]}）` : "") + `${pad(p.hh)}:${pad(p.mm)}`;
}
/* 精簡版（卡片用）：今天／明天 HH:mm，其餘 MM/DD HH:mm */
export function fmtShort(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return "—";
  const a = tpeParts(ms), d = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(...(() => { const b = tpeParts(now); return [b.y, b.m - 1, b.d]; })())) / DAY);
  const hm = `${pad(a.hh)}:${pad(a.mm)}`;
  return d === 0 ? `今天 ${hm}` : d === 1 ? `明天 ${hm}` : d === -1 ? `昨天 ${hm}` : `${pad(a.m)}/${pad(a.d)} ${hm}`;
}
export function tpeDateStr(ms) { const p = tpeParts(ms); return `${p.y}.${pad(p.m)}.${pad(p.d)}`; }
export function ago(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return "—";
  const s = Math.round((now - ms) / 1000);
  if (s < 0) { const f = -s; return f < 3600 ? `${Math.ceil(f / 60)} 分後` : f < 86400 ? `${Math.round(f / 3600)} 小時後` : `${Math.round(f / 86400)} 天後`; }
  if (s < 60) return "剛剛";
  if (s < 3600) return `${Math.floor(s / 60)} 分前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  return `${Math.floor(s / 86400)} 天前`;
}
export function fmtDuration(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  if (sec < 60) return `${Math.round(sec)} 秒`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m < 60 ? `${m} 分 ${s} 秒` : `${Math.floor(m / 60)} 時 ${m % 60} 分`;
}
const toMs = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : NaN; };

/* ---------------- cron ---------------- */
const RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
function parseField(src, [lo, hi], isDow) {
  const set = new Set();
  for (const part of src.split(",")) {
    const m = part.match(/^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/);
    if (!m) throw new Error(`無法解析 cron 欄位：${src}`);
    let a, b;
    if (m[1] === "*") { a = lo; b = hi; } else { a = +m[1]; b = m[2] != null ? +m[2] : (m[3] ? hi : a); }
    if (isDow) { if (a === 7) a = 0; if (b === 7) b = 6; }
    const step = m[3] ? +m[3] : 1;
    if (!(step > 0) || a < lo || b > hi || a > b) throw new Error(`cron 欄位超出範圍：${src}`);
    for (let v = a; v <= b; v += step) set.add(v);
    if (isDow && m[2] === "7") set.add(0);
  }
  return set;
}
export function parseCron(expr) {
  let s = String(expr || "").trim(), offset = 0, tz = "UTC";
  const tzm = s.match(/^CRON_TZ=(\S+)\s+/);
  if (tzm) {
    tz = tzm[1]; s = s.slice(tzm[0].length);
    if (/^(Asia\/Taipei|Asia\/Shanghai|Asia\/Hong_Kong|Asia\/Singapore)$/.test(tz)) offset = TPE;
    else if (tz !== "UTC" && tz !== "Etc/UTC") throw new Error(`不支援的時區：${tz}`);
  }
  const f = s.split(/\s+/);
  if (f.length !== 5) throw new Error(`cron 需為 5 個欄位：${expr}`);
  const sets = f.map((x, i) => parseField(x, RANGES[i], i === 4));
  return { expr: String(expr), tz, offset, sets, domStar: f[2] === "*", dowStar: f[4] === "*" };
}
export function cronMatches(c, ms) {
  const d = new Date(ms + c.offset);
  const [mi, ho, dom, mon, dow] = c.sets;
  if (!mi.has(d.getUTCMinutes()) || !ho.has(d.getUTCHours()) || !mon.has(d.getUTCMonth() + 1)) return false;
  const a = dom.has(d.getUTCDate()), b = dow.has(d.getUTCDay());
  // 標準 cron：日與星期都有限定時，任一符合即可
  return c.domStar || c.dowStar ? a && b : a || b;
}
/* 上一次（≤ now）／下一次（> now）應觸發時間；跳過整小時以加速 */
export function prevFire(c, now, limitDays = 9) {
  let t = Math.floor(now / MIN) * MIN;
  const stop = t - limitDays * DAY;
  while (t >= stop) {
    const d = new Date(t + c.offset);
    if (!c.sets[1].has(d.getUTCHours())) { t -= (d.getUTCMinutes() + 1) * MIN; continue; }
    if (cronMatches(c, t)) return t;
    t -= MIN;
  }
  return NaN;
}
export function nextFire(c, now, limitDays = 9) {
  let t = Math.floor(now / MIN) * MIN + MIN;
  const stop = t + limitDays * DAY;
  while (t <= stop) {
    const d = new Date(t + c.offset);
    if (!c.sets[1].has(d.getUTCHours())) { t += (60 - d.getUTCMinutes()) * MIN; continue; }
    if (cronMatches(c, t)) return t;
    t += MIN;
  }
  return NaN;
}
/* 典型觸發間隔（取接下來兩次觸發的差，最小者） */
export function typicalInterval(crons, now) {
  let best = Infinity;
  for (const c of crons) {
    const a = nextFire(c, now), b = Number.isFinite(a) ? nextFire(c, a) : NaN;
    if (Number.isFinite(b)) best = Math.min(best, b - a);
  }
  return best;
}
function firesBetween(crons, from, to, cap = 60) {
  const out = [];
  for (const c of crons) {
    let t = from;
    while (out.length < cap) { t = nextFire(c, t); if (!Number.isFinite(t) || t > to) break; out.push(t); }
  }
  return out.sort((x, y) => x - y);
}

/* ---------------- workflow YAML 解析（只取監控需要的資訊） ---------------- */
export function parseWorkflowYaml(text) {
  const name = (text.match(/^name:\s*(.+)$/m) || [])[1];
  const crons = [];
  for (const m of text.matchAll(/^\s*-\s*cron:\s*["']([^"']+)["']\s*(?:#\s*(.*))?$/gm)) crons.push({ expr: m[1].trim(), note: (m[2] || "").trim() });
  return {
    name: name ? name.trim().replace(/^["']|["']$/g, "") : "",
    crons,
    dispatch: /^\s*workflow_dispatch\s*:/m.test(text),
    push: /^\s*push\s*:/m.test(text),
  };
}

/* workflow 識別鍵：.github/workflows/x.yml → x.yml；dynamic/pages/pages-build-deployment → pages-build-deployment */
export const workflowKey = (path) => String(path || "").replace(/@.*$/, "").split("/").pop();

/* ---------------- 執行紀錄精簡（GitHub API run → 快照） ---------------- */
export function slimRun(r) {
  return {
    id: r.id, status: r.status, conclusion: r.conclusion || null, event: r.event,
    attempt: r.run_attempt || 1, number: r.run_number || null,
    created: r.created_at, started: r.run_started_at || r.created_at, updated: r.updated_at,
    url: r.html_url, sha: (r.head_sha || "").slice(0, 7), title: (r.display_title || "").slice(0, 120),
    path: workflowKey(r.path),
  };
}
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
const IGNORED = new Set(["cancelled", "skipped", "neutral", "stale"]);
export const runFailed = (r) => r && r.status === "completed" && FAILED.has(r.conclusion);
export const runDuration = (r) => { const a = toMs(r.started), b = toMs(r.updated); return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 1000 : NaN; };

/* ---------------- 健康度 ---------------- */
export const LEVEL = { fail: 4, disabled: 4, warn: 3, running: 2, ok: 1, idle: 0, unknown: 0 };
export const STATUS_META = {
  ok:       { label: "正常",   tone: "success" },
  running:  { label: "執行中", tone: "info" },
  warn:     { label: "注意",   tone: "warning" },
  fail:     { label: "異常",   tone: "danger" },
  disabled: { label: "已停用", tone: "danger" },
  idle:     { label: "待命",   tone: "muted" },
  unknown:  { label: "未知",   tone: "muted" },
};
const worse = (a, b) => (LEVEL[b] > LEVEL[a] ? b : a);

function graceFor(interval) {
  if (!Number.isFinite(interval)) return 2 * HOUR;
  if (interval <= 15 * MIN) return 40 * MIN;  // GitHub 尖峰時排程常延遲或被丟棄
  if (interval <= 3 * HOUR) return 60 * MIN;
  return 2 * HOUR;
}

/* wf: { file, state, crons:[{expr,note}], runs:[slimRun…]（新→舊） }
   回傳 { status, reasons[], lastRun, lastDone, lastSuccess, successRate, consecutiveFailures,
          avgDuration, prevExpected, nextExpected, missed, retry:{eligible, runId, why} }
   ctx.coveredBy：此 workflow 的工作已由另一支常駐 workflow 代為執行（policy.coveredBy），
                  傳入 { file, active } —— active 時不計漏跑、不補跑（2026-12-15）。 */
export function evaluateWorkflow(wf, now = Date.now(), ctx = {}) {
  const pol = policyFor(wf.file);
  const runs = [...(wf.runs || [])].sort((a, b) => toMs(b.created) - toMs(a.created));
  const reasons = [];
  let status = "ok";

  const crons = [];
  for (const c of wf.crons || []) { try { crons.push(parseCron(c.expr)); } catch (e) { reasons.push(`排程設定無法解析：${c.expr}`); status = worse(status, "warn"); } }

  const lastRun = runs[0] || null;
  const done = runs.filter((r) => r.status === "completed" && !IGNORED.has(r.conclusion));
  const lastDone = done[0] || null;
  const lastSuccess = done.find((r) => r.conclusion === "success") || null;
  let consecutiveFailures = 0;
  for (const r of done) { if (runFailed(r)) consecutiveFailures++; else break; }
  const window = done.slice(0, 20);
  const successRate = window.length ? window.filter((r) => r.conclusion === "success").length / window.length : NaN;
  const durs = done.slice(0, 10).map(runDuration).filter(Number.isFinite);
  const avgDuration = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : NaN;
  const running = runs.find((r) => r.status === "in_progress" || r.status === "queued" || r.status === "waiting" || r.status === "pending") || null;

  const prevExpected = crons.length ? Math.max(...crons.map((c) => prevFire(c, now)).filter(Number.isFinite), -Infinity) : NaN;
  const nextExpected = crons.length ? Math.min(...crons.map((c) => nextFire(c, now)).filter(Number.isFinite), Infinity) : NaN;
  // 以「目前所在時段」的間隔判斷頻率（例：TAIEX 盤中每 5 分、盤後數小時一次）
  const interval = Number.isFinite(prevExpected) && Number.isFinite(nextExpected) ? nextExpected - prevExpected : typicalInterval(crons, now);

  // 自動重試資格（代理用）：排程觸發、首次嘗試失敗、3 小時內、目前沒有在跑
  const retry = { eligible: false, runId: null, why: "" };
  if (lastDone && runFailed(lastDone)) {
    if (!pol.autoRetry) retry.why = "此排程不自動重試";
    else if (lastDone.event !== "schedule") retry.why = "非排程觸發";
    else if ((lastDone.attempt || 1) >= 2) retry.why = "已自動重試過";
    else if (now - toMs(lastDone.updated) > 3 * HOUR) retry.why = "失敗已超過 3 小時";
    else if (running) retry.why = "已有新一輪執行中";
    else { retry.eligible = true; retry.runId = lastDone.id; }
  }

  if (wf.state === "unknown") {
    reasons.push("GitHub 尚未登錄此 workflow（推送到 main 後生效）");
  } else if (wf.state && wf.state !== "active") {
    status = "disabled";
    reasons.push(wf.state === "disabled_inactivity" ? "GitHub 因 60 天無活動停用排程，需到 Actions 頁重新啟用" : `workflow 已停用（${wf.state}）`);
  }

  // 1) 最近一次結果
  if (lastDone && runFailed(lastDone)) {
    const when = fmtTpe(toMs(lastDone.updated));
    if (retry.eligible) { status = worse(status, "warn"); reasons.push(`最近一次失敗（${when}），監控代理將自動重試一次`); }
    else if (consecutiveFailures >= 2 || !crons.length || !pol.autoRetry || (lastDone.attempt || 1) >= 2) {
      status = worse(status, crons.length ? "fail" : "warn");
      reasons.push(consecutiveFailures >= 2 ? `連續 ${consecutiveFailures} 次失敗（最近 ${when}）` : `最近一次失敗（${when}${(lastDone.attempt || 1) >= 2 ? "，重試後仍失敗" : ""}）`);
    } else { status = worse(status, "warn"); reasons.push(`最近一次失敗（${when}）`); }
  }

  // 2) 排程是否有按時觸發。GitHub 尖峰時會延遲甚至丟棄排程（*/10 的工作實測常數小時才跑一次），
  //    所以「排程或手動觸發」任一執行出現在應觸發時間之後，都視為已涵蓋該次排程。
  let missed = 0, lastCover = NaN;
  const catchUp = { eligible: false, why: "" };
  if (crons.length && status !== "disabled") {
    const cover = runs.filter((r) => r.event === "schedule" || r.event === "workflow_dispatch");
    lastCover = cover[0] ? toMs(cover[0].created) : NaN;
    const grace = graceFor(interval);
    const from = Number.isFinite(lastCover) ? lastCover + 2 * MIN : (runs.length ? toMs(runs[runs.length - 1].created) : NaN);
    // 有一輪正在執行（常駐輪詢 5.5 小時、TAIEX 盤中常駐）時，期間的排程本來就會被 concurrency 排隊／取代，不算漏跑（2026-12-15）
    const covered = !!(ctx.coveredBy && ctx.coveredBy.active);
    // 卡住的執行不算：排隊超過 1 小時、或開始超過 6 小時（GitHub job 上限）仍未結束，照常計漏跑
    const liveRun = running && (running.status === "in_progress"
      ? now - toMs(running.started) <= 6 * HOUR : now - toMs(running.created) <= HOUR);
    if (Number.isFinite(from) && !liveRun && !covered) missed = firesBetween(crons, from, now - grace).length;
    const frequent = interval <= 30 * MIN;
    if (missed) {
      const lvl = frequent ? (missed >= 12 ? "fail" : missed >= 3 ? "warn" : "") : (missed >= 2 ? "fail" : "warn");
      if (lvl) { status = worse(status, lvl); reasons.push(`排程應觸發 ${missed >= 60 ? "60+" : missed} 次未見執行（上次執行 ${Number.isFinite(lastCover) ? fmtTpe(lastCover) : "不在紀錄內"}）`); }
    }
    if (!runs.length) { status = worse(status, "warn"); reasons.push("尚無執行紀錄"); }
    // 補跑資格（代理用）：以 workflow_dispatch 補上被 GitHub 丟棄的排程（dispatch 事件不受排程節流影響）
    const overdue = frequent ? (Number.isFinite(lastCover) && now - lastCover > Math.max(25 * MIN, 2 * interval)) : missed >= 1;
    if (!pol.catchUp) catchUp.why = "此排程不自動補跑";
    else if (covered) catchUp.why = `已由 ${ctx.coveredBy.file} 常駐輪詢代為執行`;
    else if (!overdue) catchUp.why = "排程正常";
    else if (running) catchUp.why = "已有執行中";
    else if (retry.eligible) catchUp.why = "改走自動重試";
    else catchUp.eligible = true;
  }

  // 3) 成功率偏低
  if (Number.isFinite(successRate) && window.length >= 5 && successRate < 0.7 && status === "ok") {
    status = "warn"; reasons.push(`近 ${window.length} 次成功率 ${Math.round(successRate * 100)}%`);
  }

  if (!crons.length && status === "ok") status = lastDone ? "ok" : "idle";
  if (running && (status === "ok" || status === "idle")) status = "running";
  if (!reasons.length) {
    if (status === "running") reasons.push(`執行中（${ago(toMs(running.started), now)}開始）`);
    else if (status === "idle") reasons.push(crons.length ? "等待下次排程" : "僅手動／push 觸發");
    else if (lastDone) reasons.push(`最近一次成功 ${ago(toMs(lastDone.updated), now)}`);
    if (ctx.coveredBy && ctx.coveredBy.active) reasons.push(`由 ${ctx.coveredBy.file} 常駐輪詢每 2 分鐘代為處理`);
  }

  return {
    status, reasons, lastRun, lastDone, lastSuccess, running,
    successRate, sampleSize: window.length, consecutiveFailures, avgDuration,
    interval, prevExpected, nextExpected, missed, lastCover, retry, catchUp, policy: pol,
  };
}

/* ---------------- 資料新鮮度 ---------------- */
const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
const dayNum = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / DAY);
function parseDot(s) { const m = String(s || "").match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/); return m ? dayNum(+m[1], +m[2], +m[3]) : NaN; }
const isWeekday = (dn) => { const w = new Date(dn * DAY).getUTCDay(); return w >= 1 && w <= 5; };

/* 依 cadence 與 readyAt 推算「現在應該已經有」的最新一期（日序號，以台北日曆計） */
export function expectedDay(chk, now) {
  const p = tpeParts(now);
  let dn = dayNum(p.y, p.m, p.d);
  const [rh, rm] = String(chk.readyAt || "00:00").split(":").map(Number);
  if (p.hh * 60 + p.mm < rh * 60 + rm) dn -= 1;
  if (chk.cadence === "weekday") while (!isWeekday(dn)) dn -= 1;
  return dn;
}
function lagUnits(chk, actual, expected) {
  if (actual >= expected) return 0;
  let n = 0;
  for (let d = actual + 1; d <= expected; d++) if (chk.cadence !== "weekday" || isWeekday(d)) n++;
  return n;
}

/* data：該 JSON 檔內容（讀取失敗傳 null，並以 err 說明） */
export function evaluateDataCheck(chk, data, now = Date.now(), err = "") {
  const out = { key: chk.key, status: "ok", reason: "", value: "", expected: "" };
  if (!data) { out.status = "warn"; out.reason = err ? `讀取失敗：${err}` : "讀取失敗"; return out; }
  const v = getPath(data, chk.field);
  out.value = v == null ? "" : String(v);
  if (chk.type === "age") {
    const t = toMs(v);
    if (!Number.isFinite(t)) { out.status = "idle"; out.reason = "尚無時間戳（可能未設定來源或 Secrets）"; return out; }
    const h = (now - t) / HOUR;
    out.value = fmtTpe(t);
    out.expected = `${chk.warnHours} 小時內`;
    if (h > chk.failHours) { out.status = "fail"; out.reason = `已 ${Math.floor(h)} 小時未更新`; }
    else if (h > chk.warnHours) { out.status = "warn"; out.reason = `已 ${Math.floor(h)} 小時未更新`; }
    else out.reason = `更新於 ${ago(t, now)}`;
    return out;
  }
  const actual = parseDot(v), expected = expectedDay(chk, now);
  out.expected = tpeDateStr(expected * DAY - TPE + 12 * HOUR); // 該日中午，避免時區邊界
  if (!Number.isFinite(actual)) { out.status = "warn"; out.reason = `日期欄位無法解析（${out.value || "空"}）`; return out; }
  const lag = lagUnits(chk, actual, expected);
  const graceDays = chk.lagGraceDays || 0;
  if (lag === 0) out.reason = "已是最新一期";
  else if (lag <= 1 + graceDays) { out.status = "warn"; out.reason = `落後 ${lag} 期（預期 ${out.expected}${chk.cadence === "weekday" ? "；若為休市日可忽略" : ""}）`; }
  else { out.status = "fail"; out.reason = `落後 ${lag} 期（預期 ${out.expected}）`; }
  return out;
}

/* ---------------- Mac mini → Google Drive 同步（2026-12-29） ---------------- */
/* m：{ updatedAt }＝雲端讀到的 progress.json 引擎時間；null＝本輪讀不到 Drive（不列入，避免誤報） */
export function evaluateMacMini(m, now = Date.now()) {
  if (!m) return null;
  const { steps, drivePath, ...chk } = MACMINI;
  const ev = evaluateDataCheck({ ...chk, type: "age", field: "updatedAt" }, m, now);
  if (ev.status === "idle") { ev.status = "warn"; ev.reason = "進度檔沒有時間戳"; }
  if (ev.status === "fail" || ev.status === "warn") ev.reason = `Mac mini 最後回報 ${ev.value || "不明"}（台北），${ev.reason}`;
  return { ...chk, eval: ev };
}
export function macMiniMessage(chk, { runUrl = "", adminUrl = "" } = {}) {
  const lines = [
    "⚠️ 艾倫報報 Mac mini 的雲端硬碟停止同步",
    chk.eval.reason,
    "影響：常看 YouTube 重點筆記收不到新草稿，其他在 Mac mini 產出的文章也進不了 PilotOne。",
    ...MACMINI.steps.map((s, i) => `${i + 1}. ${s}`),
    "恢復上傳後 YouTube 筆記會自動補做；其他送審包只會自動匯入今天和昨天的，更早的要另外補送。",
    adminUrl ? `後台監控頁：${adminUrl}` : "",
    runUrl ? `監控代理：${runUrl}` : "",
  ].filter(Boolean);
  return { subject: "【艾倫報報】Mac mini 雲端硬碟停止同步", text: lines.join("\n"), html: linesToHtml(lines) };
}

/* ---------------- AllenI3Aurora Agent 巡檢報告 ---------------- */
/* 報告由 Claude 排程寫入 Drive，屬外部輸入：只保留白名單欄位、限制長度與筆數，再進 Firestore／畫面。 */
const AGENT_STATUS = new Set(["ok", "warn", "fail", "pending", "running", "idle", "skipped"]);
const POST_STATE = new Set(["published", "pending", "failed", "missing", "skipped", "na", "unknown"]);
const str = (v, n = 160) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, n);
const int = (v) => (Number.isFinite(+v) ? Math.max(0, Math.min(99, Math.round(+v))) : 0);
export function normalizeAgentReport(json) {
  if (!json || typeof json !== "object" || !Array.isArray(json.tasks)) return null;
  const at = Date.parse(json.generatedAt);
  if (!Number.isFinite(at)) return null;
  const posts = (p) => {
    const o = {};
    for (const k of ["fb", "ig", "threads"]) if (p && p[k] != null) o[k] = POST_STATE.has(p[k]) ? p[k] : "unknown";
    return o;
  };
  const tasks = json.tasks.slice(0, 20).map((t) => ({
    id: str(t && t.id, 60), status: AGENT_STATUS.has(t && t.status) ? t.status : "idle", reason: str(t && t.reason, 240),
    targetDate: str(t && t.targetDate, 10),
    files: t && t.files ? { expected: int(t.files.expected), found: int(t.files.found), missing: (Array.isArray(t.files.missing) ? t.files.missing : []).slice(0, 12).map((x) => str(x, 90)) } : null,
    social: t && t.social ? posts(t.social) : null,
    posts: t && t.posts ? posts(t.posts) : null,
    urls: t && t.urls ? Object.fromEntries(["fb", "ig", "threads"].filter((k) => /^https:\/\//.test(t.urls[k] || "")).map((k) => [k, str(t.urls[k], 300)])) : null,
    attempts: int(t && t.attempts), lastAction: str(t && t.lastAction, 160),
  })).filter((t) => t.id);
  const actions = (Array.isArray(json.actions) ? json.actions : []).slice(0, 30).map((a) => ({
    at: str(a && a.at, 30), kind: str(a && a.kind, 20), task: str(a && a.task, 60), ok: !!(a && a.ok), detail: str(a && a.detail, 200),
  }));
  return {
    version: int(json.version) || 1, generatedAt: new Date(at).toISOString(), checkpoint: str(json.checkpoint, 8), date: str(json.date, 10),
    device: { online: !!(json.device && json.device.online), note: str(json.device && json.device.note, 160) },
    summary: str(json.summary, 300), tasks, actions,
  };
}

/* 巡檢報告的任務狀態 → 監控狀態：pending（待 Allen 確認發文）視為執行中，skipped（休市等）視為待命 */
const fromAgent = (s) => (s === "pending" ? "running" : s === "skipped" ? "idle" : s);
export function agentFreshness(report, now = Date.now()) {
  if (!report) return { status: "unknown", reason: "尚未收到 AllenI3Aurora Agent 巡檢報告", ageH: NaN };
  const ageH = (now - Date.parse(report.generatedAt)) / HOUR;
  const base = `最近巡檢 ${fmtTpe(Date.parse(report.generatedAt))}${report.device && !report.device.online ? "（電腦離線）" : ""}`;
  if (ageH > AGENT_REPORT.failHours) return { status: "fail", reason: `${base}，已超過 ${AGENT_REPORT.failHours} 小時未巡檢`, ageH };
  if (ageH > AGENT_REPORT.warnHours) return { status: "warn", reason: `${base}，已超過 ${AGENT_REPORT.warnHours} 小時未巡檢`, ageH };
  if (report.device && !report.device.online) return { status: "warn", reason: `${base}；${report.device.note || "無法存取 Mac mini"}`, ageH };
  return { status: "ok", reason: base + (report.summary ? `：${report.summary}` : ""), ageH };
}

/* ---------------- Claude 排程任務 ---------------- */
export function evaluateClaudeTask(task, checks, now = Date.now(), report = null) {
  let c = null;
  try { c = parseCron(task.cron); } catch { /* 註冊表錯誤 */ }
  const prev = c ? prevFire(c, now) : NaN, next = c ? nextFire(c, now) : NaN;
  if (task.onDemand && !task.cron) {
    const a0 = report && agentFreshness(report, now).ageH <= AGENT_REPORT.failHours ? (report.tasks || []).find((t) => t.id === task.id) : null;
    return { status: a0 ? fromAgent(a0.status) : "idle", reason: a0 ? `Agent：${a0.reason || a0.status}` : "不定時任務，需要時手動觸發（附股票代號）", prevExpected: NaN, nextExpected: NaN, agent: a0 };
  }
  if (task.agent) { const f = agentFreshness(report, now); return { status: f.status, reason: f.reason, prevExpected: prev, nextExpected: next, agent: null }; }
  const fresh = report && agentFreshness(report, now).ageH <= AGENT_REPORT.failHours;
  const a = fresh ? report.tasks.find((t) => t.id === task.id) : null;
  if (a) return { status: fromAgent(a.status), reason: `Agent：${a.reason || a.status}`, prevExpected: prev, nextExpected: next, agent: a };
  const chk = task.check ? checks.find((x) => x.key === task.check) : null;
  let status = "unknown", reason = task.manual ? "發文需人工確認；等待 Agent 巡檢回報" : "無對應產出可驗證；等待 Agent 巡檢回報";
  if (chk && chk.eval) { status = chk.eval.status === "idle" ? "unknown" : chk.eval.status; reason = `產出：${chk.label} · ${chk.eval.reason}`; }
  return { status, reason, prevExpected: prev, nextExpected: next, agent: null };
}

/* 常駐輪詢 workflow 是否仍在運作：只認排程／dispatch 觸發的輪次——有一輪執行中（6 小時內開始），
   或剛結束（30 分鐘內）且跑了 1 小時以上的常駐輪次（自我接力之間的空檔）。
   push、dry_run、單輪模式跑不到 1 小時，不算代管；workflow 停用時一律不算。 */
export function loopActive(wf, now = Date.now()) {
  if (!wf || !Array.isArray(wf.runs) || (wf.state && wf.state !== "active")) return false;
  return wf.runs.some((r) => {
    if (r.event !== "schedule" && r.event !== "workflow_dispatch") return false;
    if (r.status === "in_progress") return now - toMs(r.started) <= 6 * HOUR;
    if (r.status !== "completed") return false;
    return runDuration(r) >= 3600 && now - toMs(r.updated) <= 30 * MIN;
  });
}

/* ---------------- Firestore 每日配額（2026-12-15） ----------------
   Spark 方案：每日 5 萬次讀取／2 萬次寫入，用完後所有讀寫回 RESOURCE_EXHAUSTED（gRPC code 8），
   直到美西午夜（America/Los_Angeles 00:00＝台北 16:00，夏令 15:00）重置。 */
export function isQuotaError(e) {
  if (e && (e.code === 8 || e.code === "resource-exhausted")) return true;
  const s = `${(e && e.message) || (typeof e === "string" ? e : "")}`;
  return /RESOURCE_EXHAUSTED|resource-exhausted|quota exceeded/i.test(s);
}
export function nextQuotaReset(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23" })
    .formatToParts(new Date(now)).map((x) => [x.type, +x.value]));
  for (const off of [7, 8]) {
    const t = Date.UTC(p.year, p.month - 1, p.day + 1, off);
    const h = +new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(new Date(t));
    if (h === 0) return t;
  }
  return Date.UTC(p.year, p.month - 1, p.day + 1, 8);
}
/* q：{ checked（本輪 Firestore 讀寫有成功）, exhausted, error } → 告警項目 */
export function evaluateQuota(q, now = Date.now()) {
  const reset = nextQuotaReset(now);
  if (q && q.exhausted) {
    return { status: "fail", reset,
      reason: `Firestore 今日免費配額已用完（${String(q.error || "RESOURCE_EXHAUSTED").slice(0, 80)}），所有讀寫暫停，預計 ${fmtTpe(reset)}（台北）重置` };
  }
  if (q && q.checked) return { status: "ok", reset, reason: "Firestore 讀寫正常" };
  return { status: "idle", reset, reason: "本輪未連線 Firestore" };
}
function linesToHtml(lines) {
  return lines.map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/(https:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`).join("");
}
export function quotaMessage(ev, { runUrl = "", consoleUrl = "" } = {}) {
  const lines = [
    "⚠️ 艾倫報報 Firestore 每日配額已用完",
    ev.reason,
    "影響：PilotOne 發文、訂閱確認信、後台各頁、前台 Firebase 資料（改用內建預設）在重置前都無法讀寫。",
    consoleUrl ? `用量：${consoleUrl}` : "",
    runUrl ? `監控代理：${runUrl}` : "",
  ].filter(Boolean);
  return { subject: "【艾倫報報】Firestore 每日配額已用完", text: lines.join("\n"), html: linesToHtml(lines) };
}

/* ---------------- Firebase 使用情形（2026-12-17） ----------------
   監控代理以 Cloud Monitoring API 讀 Firestore 每小時讀／寫／刪次數（與 Firebase 控制台「使用情形」同源），
   依「配額日」（美西午夜起算，與每日免費配額同一個邊界）彙整今日用量、近 7 日與近 24 小時。
   數字約有數分鐘延遲，僅供觀察趨勢；配額是否真的用完仍以 evaluateQuota 為準。 */
export const FIRESTORE_FREE = { reads: 50000, writes: 20000, deletes: 20000 };
export const USAGE_METRICS = ["reads", "writes", "deletes"];
/* 目前配額日的起點（上一個美西午夜） */
export function quotaDayStart(now = Date.now()) {
  let s = nextQuotaReset(now - 26 * HOUR);
  while (nextQuotaReset(s) <= now) s = nextQuotaReset(s);
  return s;
}
/* 配額日標籤（美西日期 MM/DD） */
function quotaDayLabel(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${pad(+p.month)}/${pad(+p.day)}`;
}
/* hourly：{ reads:[{t,v}], writes:[…], deletes:[…] }，t＝該小時區間的結束時間（ms），v＝該小時次數
   gauges：{ connections:{latest,max}, listeners:{latest,max} }（選用）
   → { asOf, dayStart, reset, today:{reads,writes,deletes}, pct, status, reason, hourly:[24], daily:[7] } */
export function summarizeFirestoreUsage(hourly, now = Date.now(), gauges = null) {
  const dayStart = quotaDayStart(now), reset = nextQuotaReset(now);
  const today = { reads: 0, writes: 0, deletes: 0 };
  const hours = new Map(); // 小時起點 → 次數
  const days = new Map();  // 配額日起點 → 次數
  const starts = [dayStart];
  for (let i = 0; i < 6; i++) starts.unshift(quotaDayStart(starts[0] - 1));
  let last = NaN;
  for (const k of USAGE_METRICS) {
    for (const p of (hourly && hourly[k]) || []) {
      const t = +p.t, v = +p.v;
      if (!Number.isFinite(t) || !Number.isFinite(v) || t > now + HOUR) continue;
      const at = t - 1; // 區間 (t-1h, t]
      if (!(last >= t)) last = t;
      if (at >= dayStart) today[k] += v;
      const h = Math.floor(at / HOUR) * HOUR;
      if (h > now - 24 * HOUR) { const o = hours.get(h) || { reads: 0, writes: 0, deletes: 0 }; o[k] += v; hours.set(h, o); }
      const ds = starts.filter((s) => at >= s).pop();
      if (ds != null) { const o = days.get(ds) || { reads: 0, writes: 0, deletes: 0 }; o[k] += v; days.set(ds, o); }
    }
  }
  const pct = Object.fromEntries(USAGE_METRICS.map((k) => [k, Math.round((today[k] / FIRESTORE_FREE[k]) * 1000) / 10]));
  const top = USAGE_METRICS.reduce((a, k) => (pct[k] > pct[a] ? k : a), "reads");
  const NAME = { reads: "讀取", writes: "寫入", deletes: "刪除" };
  const status = pct[top] >= 100 ? "fail" : pct[top] >= 80 ? "warn" : "ok";
  const reason = status === "ok"
    ? `今日用量正常（${NAME[top]}最高，${pct[top]}%）`
    : `今日${NAME[top]}已用 ${today[top].toLocaleString("en-US")} 次（免費額度 ${pct[top]}%），${fmtTpe(reset)}（台北）重置`;
  const curH = Math.floor(now / HOUR) * HOUR;
  const hourlyOut = [];
  for (let h = curH - 23 * HOUR; h <= curH; h += HOUR) hourlyOut.push({ t: h, ...(hours.get(h) || { reads: 0, writes: 0, deletes: 0 }) });
  return {
    asOf: Number.isFinite(last) ? last : null, dayStart, reset, today, pct, free: FIRESTORE_FREE, status, reason,
    hourly: hourlyOut,
    daily: starts.map((s) => ({ start: s, day: quotaDayLabel(s), ...(days.get(s) || { reads: 0, writes: 0, deletes: 0 }) })),
    gauges: gauges || null,
  };
}
/* 快照中的用量若已跨過配額日（代理太久沒回報），今日數字歸零顯示 */
export function usageIsStale(u, now = Date.now()) {
  return !u || !Number.isFinite(u.reset) || now >= u.reset;
}

/* ---------------- 整體彙整 ---------------- */
/* snap：{ workflows:[{file,name,state,crons,runs,html}], data:{ "data/x.json": {json|null, err} }, claudeAgent?: 巡檢報告（已 normalize）, macMini?: { updatedAt } } */
export function evaluateAll(snap, now = Date.now()) {
  const byFile = new Map((snap.workflows || []).map((w) => [w.file, w]));
  const workflows = (snap.workflows || []).map((w) => {
    const pol = policyFor(w.file);
    const ctx = pol.coveredBy ? { coveredBy: { file: pol.coveredBy, active: loopActive(byFile.get(pol.coveredBy), now) } } : {};
    return { ...w, label: pol.label || w.name || w.file, category: pol.category, policy: pol, eval: evaluateWorkflow(w, now, ctx) };
  });
  const data = snap.data || {};
  const checks = DATA_CHECKS.map((chk) => {
    const d = data[chk.file] || {};
    return { ...chk, eval: evaluateDataCheck(chk, d.json || null, now, d.err || "") };
  });
  const mac = evaluateMacMini(snap.macMini || null, now);
  if (mac) checks.push(mac);
  const report = snap.claudeAgent || null;
  const claude = CLAUDE_TASKS.map((t) => ({ ...t, eval: evaluateClaudeTask(t, checks, now, report) }));
  const counts = { ok: 0, running: 0, warn: 0, fail: 0, idle: 0 };
  const bump = (s) => { const k = s === "disabled" ? "fail" : s === "unknown" ? "idle" : s; counts[k] = (counts[k] || 0) + 1; };
  workflows.forEach((w) => bump(w.eval.status)); checks.forEach((c) => bump(c.eval.status)); claude.forEach((c) => bump(c.eval.status));
  const overall = counts.fail ? "fail" : counts.warn ? "warn" : counts.running ? "running" : "ok";
  return { workflows, checks, claude, claudeAgent: report, counts, overall, now };
}

/* ---------------- 重跑請求驗證（代理與後台共用） ---------------- */
export const REQUEST_ACTIONS = ["dispatch", "rerun_failed", "rerun"];
export function sanitizeInputs(file, inputs) {
  const pol = policyFor(file), out = {};
  for (const [k, spec] of Object.entries(pol.inputs || {})) {
    if (!inputs || !(k in inputs)) continue;
    const v = inputs[k];
    if (spec.type === "boolean") out[k] = v === true || v === "true" ? "true" : "false";
    else if (typeof v === "string" && v.length <= 200) out[k] = v;
  }
  return out;
}
export function validateRequest(req, knownFiles) {
  if (!req || typeof req !== "object") return "請求格式錯誤";
  if (!/^[a-z0-9][a-z0-9-]{0,60}\.ya?ml$/.test(req.workflow || "")) return "workflow 名稱不合法";
  if (knownFiles && !knownFiles.includes(req.workflow)) return `找不到 workflow：${req.workflow}`;
  if (!REQUEST_ACTIONS.includes(req.action)) return `不支援的動作：${req.action}`;
  const pol = policyFor(req.workflow);
  if (req.action === "dispatch" && !pol.dispatch) return pol.reason || "此 workflow 不開放自後台觸發";
  if (req.action !== "dispatch" && !Number.isInteger(req.runId)) return "重跑需指定 runId";
  if (req.action !== "dispatch" && !pol.dispatch && !pol.autoRetry) return pol.reason || "此 workflow 不開放自後台重跑";
  return "";
}
