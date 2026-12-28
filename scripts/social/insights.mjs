/* =====================================================================
   社群成效同步 · 核心邏輯（FB／IG／Threads）
   ---------------------------------------------------------------------
   每日由 sync-insights.mjs（social-insights.yml）呼叫，抓近 30 天已發布貼文的
   觸及與互動，寫回 aurora_social_posts 的 stats 欄位，後台儀表板與內容庫顯示。
   與 core.mjs 相同：fetch 可注入、store 由呼叫端提供，測試不連外部服務。

   各平台指標（Meta 會不定期汰換指標名稱，所以每個指標個別請求、取不到就略過）：
     FB 貼文  reach = post_total_media_view_unique（或 post_media_view；需 read_insights），
              互動 = 心情＋留言（需 pages_read_user_content）＋分享
     FB Reels reach = 影片節點 views（觀看次數），互動 = 按讚＋留言；pages_read_engagement 即可
     IG       reach = reach，互動 = 讚＋留言＋分享＋收藏。IG 已連結粉專時沿用粉專 Token（graph.facebook.com，
              觸及需 instagram_manage_insights）；有 IG_TOKEN 時走 graph.instagram.com（觸及需 instagram_business_manage_insights）
     Threads  reach = views，互動 = 讚＋回覆＋轉發＋引用
   讀不到的數字一律記 null（後台顯示「—」），不記 0。
   ===================================================================== */
import { makeCaller, CHANNELS } from "./core.mjs";

export const INSIGHTS_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const num = (v) => (typeof v === "number" && isFinite(v) ? v : Number(v) || 0);
/* insights 回應的單一數值：新版 total_value.value，舊版 values[0].value */
function metricValue(row) {
  if (!row) return null;
  if (row.total_value && row.total_value.value != null) return num(row.total_value.value);
  if (Array.isArray(row.values) && row.values.length) return num(row.values[row.values.length - 1].value);
  return null;
}
/* 依序嘗試指標，回傳第一個取得的值（逐一請求，避免一個被汰換的指標讓整批失敗） */
async function firstMetric(call, id, names, onError = () => {}) {
  for (const m of names) {
    try {
      const r = await call("GET", `${id}/insights`, { metric: m });
      const v = metricValue((r.data || [])[0]);
      if (v != null) return v;
    } catch (e) { onError(e); /* 該指標不支援，試下一個 */ }
  }
  return null;
}
async function metrics(call, id, names, onError = () => {}) {
  const out = {};
  for (const m of names) {
    try {
      const r = await call("GET", `${id}/insights`, { metric: m });
      const v = metricValue((r.data || [])[0]);
      if (v != null) out[m] = v;
    } catch (e) { onError(e); /* 略過不支援的指標 */ }
  }
  return out;
}

/* insights 單一指標的數值；post_reactions_by_type_total 這類回傳物件（{like:3,love:1}）時加總 */
function metricNumber(row) {
  if (!row) return null;
  const raw = row.total_value && row.total_value.value != null ? row.total_value.value
    : Array.isArray(row.values) && row.values.length ? row.values[row.values.length - 1].value : null;
  if (raw == null) return null;
  if (typeof raw === "object") return Object.values(raw).reduce((a, b) => a + num(b), 0);
  return num(raw);
}
/* edge 的 summary.total_count；沒有該欄位時為 null */
const summaryCount = (edge) => (edge && edge.summary && edge.summary.total_count != null ? num(edge.summary.total_count) : null);
/* 只加總讀得到的值；全部讀不到時為 null */
function sumKnown(vals) {
  const xs = vals.filter((v) => v != null);
  return xs.length ? xs.reduce((a, b) => a + num(b), 0) : null;
}
async function tryCall(call, path, params) {
  try { return { ok: await call("GET", path, params) }; } catch (e) { return { err: e }; }
}
/* 權限類錯誤（10、200–299、或訊息明講沒有權限）：同一輪後續不必再試這個平台 */
export const isPermissionError = (e) => !!e && ((e.code === 10 || (e.code >= 200 && e.code < 300) || e.code === 190)
  || /does not have permission|requires the '.*' permission/i.test(e.message || ""));

/*
 * metaToken：粉專 Token（FB；未設定 igToken 時 IG 也沿用，走 graph.facebook.com）
 * fbScopes：粉專 Token 已授權的權限清單（debugMetaToken 的 scopes；查不到時傳 null）；IG 沿用粉專 Token 時也看這份
 * igToken：Instagram 登入的 IG Token（graph.instagram.com；粉專未連結 IG 時必須用這把）
 * 每個平台：能取得的欄位／指標各自取，只要有任何一項取得就算成功；全部取不到才丟出第一個錯誤。
 */
export function createInsightsClients({ metaToken, fbScopes = null, igToken, threadsToken, version = "v25.0", fetchImpl = fetch, onIgInsightsError, onFbInsightsError }) {
  const fbCall = metaToken ? makeCaller(`https://graph.facebook.com/${version}`, metaToken, fetchImpl) : null;
  const igCall = igToken ? makeCaller(`https://graph.instagram.com/${version}`, igToken, fetchImpl)
    : fbCall;
  const thCall = threadsToken ? makeCaller("https://graph.threads.net/v1.0", threadsToken, fetchImpl) : null;
  const clients = {};
  // fbScopes 未知（null）時照樣嘗試；已知缺權限就不發請求（缺 read_insights 時 insights 只會回空陣列，不會報錯）
  const can = (scope) => !fbScopes || fbScopes.includes(scope);
  if (fbCall) {
    let userContent = can("pages_read_user_content");
    /* Reels 的 ID 是影片節點，欄位與貼文不同：觀看／按讚／留言直接讀得到（分享數沒有欄位） */
    const reel = async (id) => {
      const r = await fbCall("GET", id, { fields: "views,likes.summary(true).limit(0),comments.summary(total_count).limit(0)" });
      const likes = summaryCount(r.likes), comments = summaryCount(r.comments);
      return { reach: r.views != null ? num(r.views) : null, likes, comments, shares: null, engagement: sumKnown([likes, comments]) };
    };
    /* 單張照片交給 Meta 原生排程時，發文 API 只回照片 ID（沒有底線、沒有 shares 等貼文欄位），先換成貼文 ID 再讀 */
    const storyId = async (id) => {
      if (String(id).includes("_")) return id;
      const p = await tryCall(fbCall, id, { fields: "page_story_id" });
      return (p.ok && p.ok.page_story_id) || id;
    };
    const feedPost = async (rawId) => {
      const id = await storyId(rawId);
      let f = null;
      if (userContent) {
        f = await tryCall(fbCall, id, { fields: "reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares" });
        if (isPermissionError(f.err)) userContent = false; // 同一輪其他貼文也一樣，直接改讀 shares
      }
      // 心情／留言需 pages_read_user_content；分享數不需要，單獨讀
      if (!userContent) f = await tryCall(fbCall, id, { fields: "shares" });
      if (f.err) throw f.err;
      let likes = summaryCount(f.ok.reactions);
      const comments = summaryCount(f.ok.comments);
      let reach = null;
      if (can("read_insights")) {
        if (likes == null) {
          const rx = await tryCall(fbCall, `${id}/insights`, { metric: "post_reactions_by_type_total" });
          if (rx.ok) likes = metricNumber((rx.ok.data || [])[0]);
        }
        reach = await firstMetric(fbCall, id, ["post_total_media_view_unique", "post_media_view"], onFbInsightsError);
      }
      // 沒有分享時 Graph 不回 shares 欄位；心情與留言都讀不到時無法確認，記為無資料而不是 0
      const shares = f.ok.shares ? num(f.ok.shares.count) : likes != null || comments != null ? 0 : null;
      return { reach, likes, comments, shares, engagement: sumKnown([likes, comments, shares]) };
    };
    clients.fb = (id, c = {}) => (c.kind === "reel" ? reel(id) : feedPost(id));
  }
  if (igCall) {
    const igInsights = !!igToken || can(IG_PAGE_INSIGHT_SCOPE);
    clients.ig = async (id) => {
      // like_count／comments_count 只需基本權限；reach／shares／saved 需 insights 權限，取不到就略過
      const f = await tryCall(igCall, id, { fields: "like_count,comments_count" });
      const m = igInsights ? await metrics(igCall, id, ["reach", "shares", "saved"], onIgInsightsError) : {};
      if (f.err && !Object.keys(m).length) throw f.err;
      const r = f.ok || {};
      const likes = num(r.like_count), comments = num(r.comments_count), shares = num(m.shares), saved = num(m.saved);
      return { reach: m.reach ?? null, likes, comments, shares, saved, engagement: likes + comments + shares + saved };
    };
  }
  if (thCall) {
    clients.th = async (id) => {
      const r = await thCall("GET", `${id}/insights`, { metric: "views,likes,replies,reposts,quotes" });
      const v = Object.fromEntries((r.data || []).map((row) => [row.name, metricValue(row)]));
      const likes = num(v.likes), comments = num(v.replies), shares = num(v.reposts) + num(v.quotes);
      return { reach: v.views ?? null, likes, comments, shares, engagement: likes + comments + shares };
    };
  }
  return clients;
}

/* 該頻道在平台上的貼文 ID（FB 照片貼文用 post_id，才查得到心情與留言） */
export function mediaIdOf(post, ch) {
  const c = post[ch] || {};
  return ch === "fb" ? c.postId || null : c.mediaId || null;
}

/* 需要同步的頻道：已發布、有平台 ID、發布時間在 30 天內 */
export function channelsToSync(post, now) {
  return CHANNELS.filter((ch) => {
    const c = post[ch] || {};
    if (!c.enabled || c.state !== "published" || !mediaIdOf(post, ch)) return false;
    const t = Date.parse(c.publishedAt || post.scheduledAt || "");
    return isFinite(t) && now - t <= INSIGHTS_WINDOW_MS;
  });
}

/* 後台成效卡要說明「為什麼沒有數字」：FB 成效需要、但 Token 沒有的權限（scopes 未知時不下結論） */
export const FB_INSIGHT_SCOPES = ["read_insights", "pages_read_user_content"];
export const missingFbScopes = (scopes) => (Array.isArray(scopes) ? FB_INSIGHT_SCOPES.filter((s) => !scopes.includes(s)) : []);

/* IG 觸及／分享／收藏的權限：依實際使用的 Token 而不同，名稱不可混用（粉專 Token 沒有 instagram_business_* 這組權限） */
export const IG_PAGE_INSIGHT_SCOPE = "instagram_manage_insights";
export const IG_LOGIN_INSIGHT_SCOPE = "instagram_business_manage_insights";
/* denied＝本輪讀 IG 觸及時遇到權限錯誤；粉專 Token 的權限清單已知時以清單為準 */
export function missingIgScopes({ igToken, scopes, denied = false } = {}) {
  if (igToken) return denied ? [IG_LOGIN_INSIGHT_SCOPE] : [];
  if (Array.isArray(scopes)) return scopes.includes(IG_PAGE_INSIGHT_SCOPE) ? [] : [IG_PAGE_INSIGHT_SCOPE];
  return denied ? [IG_PAGE_INSIGHT_SCOPE] : [];
}

/* Meta 只對 100 個讚以上的粉專提供 Page Insights：權限都有、一般貼文卻全部沒有觸及時，回傳目前讚數供後台說明；否則 null */
export const FB_INSIGHTS_MIN_LIKES = 100;
export function fbReachGate({ scopes, likes, fbPosts = 0, fbPostReach = 0 } = {}) {
  const granted = !scopes || scopes.includes("read_insights");
  return granted && fbPosts > 0 && fbPostReach === 0 && likes != null && likes < FB_INSIGHTS_MIN_LIKES ? { likes, need: FB_INSIGHTS_MIN_LIKES } : null;
}

/* 各頻道加總（只加有值的頻道；全部取不到時為 null） */
export function totalStats(byCh) {
  const vals = Object.values(byCh).filter(Boolean);
  const reachVals = vals.map((x) => x.reach).filter((x) => x != null);
  return {
    reach: reachVals.length ? reachVals.reduce((a, b) => a + b, 0) : null,
    engagement: sumKnown(vals.map((x) => x.engagement)),
  };
}

/*
 * 同步一輪。store 需提供：
 *   listPublished() → Promise<post[]>   queueState == 'done' 的貼文
 *   update(id, patch) → Promise
 */
export async function syncInsights({ store, clients, now = Date.now(), dryRun = false, log = console.log }) {
  const posts = await store.listPublished();
  let updated = 0, fbPosts = 0, fbPostReach = 0; // fbPosts：本輪讀到的 FB 一般貼文（不含 Reels），fbPostReach：其中有觸及的篇數
  const errors = [];
  const denied = {}; // 平台 → 權限錯誤訊息；同一輪不再對該平台發請求
  const blocked = new Set(); // FB 貼文與 Reels 走不同端點，一種被拒不連帶停掉另一種
  const kindOf = (post, ch) => (post[ch] && post[ch].kind === "reel" ? ch + ":reel" : ch);
  for (const post of posts) {
    const chs = channelsToSync(post, now).filter((ch) => clients[ch] && !blocked.has(kindOf(post, ch)));
    if (!chs.length) continue;
    const byCh = { ...((post.stats && post.stats.channels) || {}) };
    let changed = false;
    for (const ch of chs) {
      if (blocked.has(kindOf(post, ch))) continue;
      try {
        const s = await clients[ch](mediaIdOf(post, ch), post[ch]);
        if (kindOf(post, ch) === "fb") { fbPosts++; if (s.reach != null) fbPostReach++; }
        if (s.reach == null && s.engagement == null && byCh[ch]) continue; // 這次全部讀不到：保留先前的數字
        byCh[ch] = { ...s, at: new Date(now).toISOString() };
        changed = true;
      } catch (e) {
        errors.push({ id: post.id, ch, error: (e && e.message) || String(e), code: e && e.code });
        if (isPermissionError(e)) { denied[ch] = (e && e.message) || String(e); blocked.add(kindOf(post, ch)); }
        log(`[${post.id}] ${ch} 成效讀取失敗：${(e && e.message) || e}`);
      }
    }
    if (!changed) continue;
    const stats = { channels: byCh, ...totalStats(byCh), updatedAt: new Date(now).toISOString() };
    if (dryRun) log(`[${post.id}] DRY-RUN ${chs.map((ch) => `${ch} ${byCh[ch] ? `${byCh[ch].reach ?? "—"}/${byCh[ch].engagement ?? "—"}` : "無資料"}`).join("、")}；觸及 ${stats.reach ?? "—"}／互動 ${stats.engagement ?? "—"}`);
    else await store.update(post.id, { stats });
    updated++;
  }
  return { scanned: posts.length, updated, errors, denied, fbPosts, fbPostReach };
}
