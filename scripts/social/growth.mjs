/* =====================================================================
   AI3A Agent · 粉專成長追蹤（FB 內容營利門檻）
   ---------------------------------------------------------------------
   目標（Meta 內容營利候補名單資格，專業儀表板顯示的同一組數字）：
     追蹤者 ≥ 10,000、過去 28 天不重複瀏覽 ≥ 150,000、過去 90 天 Reels ≥ 3 支
   每日由 sync-insights.mjs（social-insights.yml）呼叫：抓粉專層級數字，
   併入 aurora_social_meta/growth 的 history（台北日期一天一筆，保留 180 天），
   後台 PilotOne 內容中控台「AI3A Agent 成長看板」顯示。
   fetch 可注入（call 由 core.mjs 的 makeCaller 產生），測試不連外部服務。
   ===================================================================== */

export const GROWTH_GOAL = Object.freeze({ followers: 10000, views28: 150000, reels90: 3 });
export const HISTORY_KEEP = 180;
const DAY = 24 * 3600 * 1000;
const num = (v) => (typeof v === "number" && isFinite(v) ? v : Number(v) || 0);

/* 台北日期 YYYY-MM-DD（環境是 UTC，不可直接取 toISOString 的日期） */
export function tpDate(ms) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/* insights 單一數值：新版 total_value.value，舊版 values 取最後一筆 */
function metricValue(row) {
  if (!row) return null;
  if (row.total_value && row.total_value.value != null) return num(row.total_value.value);
  if (Array.isArray(row.values) && row.values.length) return num(row.values[row.values.length - 1].value);
  return null;
}

/* 28 天瀏覽：依序嘗試，記下實際用到的指標（page_impressions* 已被 Meta 移除，查詢只會回 #100，不再嘗試） */
export const VIEW_METRICS = ["page_total_media_view_unique", "page_media_view"];

/*
 * 抓粉專成長快照。call＝粉專 Token 的 Graph 呼叫器（me＝該粉專）。
 * 每一項各自取，取不到記 null 並留下錯誤訊息，不讓整體失敗；三項都取不到才丟出第一個錯誤。
 */
export async function fetchPageGrowth(call, now = Date.now()) {
  const errors = [];
  let followers = null, name = null;
  try {
    const p = await call("GET", "me", { fields: "name,followers_count,fan_count" });
    name = p.name || null;
    followers = p.followers_count != null ? num(p.followers_count) : p.fan_count != null ? num(p.fan_count) : null;
  } catch (e) { errors.push(`followers:${e.message || e}`); }

  // 先試 period=days_28；新指標（page_media_view 等）只支援 period=day 時，改抓近 28 天逐日值加總
  let views28 = null, viewsMetric = null, lastErr = null;
  const until = Math.floor(now / 1000), since = until - 28 * 86400;
  for (const m of VIEW_METRICS) {
    try {
      const r = await call("GET", "me/insights", { metric: m, period: "days_28" });
      const v = metricValue((r.data || [])[0]);
      if (v != null) { views28 = v; viewsMetric = m; break; }
    } catch (e) { lastErr = e; }
    try {
      const r = await call("GET", "me/insights", { metric: m, period: "day", since: String(since), until: String(until) });
      const row = (r.data || [])[0];
      if (row && Array.isArray(row.values) && row.values.length) {
        views28 = row.values.reduce((a, x) => a + num(typeof x.value === "object" && x.value ? Object.values(x.value).reduce((p, q) => p + num(q), 0) : x.value), 0);
        viewsMetric = `${m}（逐日加總）`; break;
      }
    } catch (e) { lastErr = e; }
  }
  // 缺 read_insights 或粉專讚數不足時，Meta 回空陣列而不是錯誤
  if (views28 == null) errors.push(`views28:${lastErr ? lastErr.message || lastErr : "Meta 回傳空資料（粉專 Token 缺 read_insights，或粉專未滿 100 個讚）"}`);

  let reels90 = null;
  try {
    const r = await call("GET", "me/video_reels", { fields: "id,created_time", limit: "50" });
    const since = now - 90 * DAY;
    reels90 = (r.data || []).filter((x) => Date.parse(x.created_time || "") >= since).length;
  } catch (e) { errors.push(`reels90:${e.message || e}`); }

  if (followers == null && views28 == null && reels90 == null) throw new Error(errors[0] || "粉專成長數字全部取不到");
  return { date: tpDate(now), at: new Date(now).toISOString(), name, followers, views28, viewsMetric, reels90, errors };
}

/* 併入歷史：同一台北日期以新值覆蓋，依日期排序，只留最近 keep 天 */
export function mergeHistory(history, snap, keep = HISTORY_KEEP) {
  const row = { date: snap.date, followers: snap.followers, views28: snap.views28, reels90: snap.reels90 };
  const rest = (Array.isArray(history) ? history : []).filter((h) => h && h.date !== snap.date);
  return [...rest, row].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-keep);
}

/* 往前 days 天的追蹤者淨增（找不到那天就用最早一筆；不足兩筆回 null） */
export function followerGain(history, days) {
  const xs = (history || []).filter((h) => h.followers != null);
  if (xs.length < 2) return null;
  const last = xs[xs.length - 1];
  const cut = tpDate(Date.parse(last.date + "T00:00:00+08:00") - days * DAY);
  const base = xs.find((h) => h.date >= cut) || xs[0];
  return base === last ? null : last.followers - base.followers;
}

/*
 * 進度與節奏：各指標達成率、是否達標、距期限每日需增追蹤者、以近 7 天速度推估達標日。
 * deadline 為台北日期字串（YYYY-MM-DD），可省略。
 */
export function growthProgress(snap, history, { goal = GROWTH_GOAL, deadline = null, now = Date.now() } = {}) {
  const pct = (v, g) => (v == null ? null : Math.min(100, Math.round((v / g) * 1000) / 10));
  const f = snap.followers, v = snap.views28, r = snap.reels90;
  const out = {
    followersPct: pct(f, goal.followers), views28Pct: pct(v, goal.views28),
    reelsOk: r == null ? null : r >= goal.reels90,
    eligible: f != null && v != null && r != null && f >= goal.followers && v >= goal.views28 && r >= goal.reels90,
    gain7: followerGain(history, 7), gain28: followerGain(history, 28),
    needPerDay: null, etaDate: null, daysLeft: null,
  };
  if (deadline && f != null) {
    const left = Math.ceil((Date.parse(deadline + "T23:59:59+08:00") - now) / DAY);
    out.daysLeft = left;
    out.needPerDay = left > 0 ? Math.max(0, Math.ceil((goal.followers - f) / left)) : null;
  }
  if (f != null && out.gain7 != null && out.gain7 > 0 && f < goal.followers) {
    const days = Math.ceil((goal.followers - f) / (out.gain7 / 7));
    out.etaDate = tpDate(now + days * DAY);
  }
  return out;
}
