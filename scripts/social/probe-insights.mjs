/* 一次性唯讀診斷：列出各成效端點實際回應（不寫入、不印 Token／貼文內容） */
import { threadsToken, instagramToken } from "./threads-token.mjs";
import { makeCaller } from "./core.mjs";
const env = (n) => (process.env[n] || "").trim();
const { initializeApp, cert } = await import("firebase-admin/app");
const { getFirestore } = await import("firebase-admin/firestore");
initializeApp({ credential: cert(JSON.parse(env("FIREBASE_SERVICE_ACCOUNT"))) });
const db = getFirestore();
const token = env("META_PAGE_TOKEN") || env("FB_PAGE_TOKEN");
const V = env("META_GRAPH_VERSION") || "v25.0";
console.log("graph version", V);
const fb = makeCaller(`https://graph.facebook.com/${V}`, token, fetch);
const clean = (s) => String(s).split(token).join("***").slice(0, 260);
const show = async (label, call, path, params, pick) => {
  try { const r = await call("GET", path, params); console.log(`OK   ${label} → ${clean(JSON.stringify(pick ? pick(r) : r))}`); return r; }
  catch (e) { console.log(`FAIL ${label} → code ${e.code} sub ${e.subcode || "-"} ${clean(e.message)}`); return null; }
};
const ins = (r) => ({ n: (r.data || []).length, d: (r.data || []).map((x) => ({ m: x.name, p: x.period, v: (x.values || []).map((y) => y.value).slice(0, 30), t: x.total_value })) });
await show("debug_token", fb, "debug_token", { input_token: token }, (r) => ({ type: r.data.type, valid: r.data.is_valid, scopes: r.data.scopes, exp: r.data.expires_at }));
await show("page counts", fb, "me", { fields: "followers_count,fan_count" }, (r) => ({ followers: r.followers_count, fans: r.fan_count }));
const until = Math.floor(Date.now() / 1000), since = until - 28 * 86400;
for (const m of ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_views_total", "page_follows", "page_video_views"]) {
  await show(`page ${m} days_28`, fb, "me/insights", { metric: m, period: "days_28" }, ins);
  await show(`page ${m} day`, fb, "me/insights", { metric: m, period: "day", since, until }, ins);
}
const snap = await db.collection("aurora_social_posts").where("queueState", "==", "done").get();
const posts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const cut = Date.now() - 30 * 864e5;
const recent = (ch) => posts.filter((p) => p[ch] && p[ch].enabled && p[ch].state === "published" && Date.parse(p[ch].publishedAt || p.scheduledAt || "") >= cut);
for (const ch of ["fb", "ig", "th"]) { const r = recent(ch); console.log(`count ${ch}: published30d=${r.length} withId=${r.filter((p) => ch === "fb" ? p.fb.postId : p[ch].mediaId).length} manual=${r.filter((p) => p[ch].manual).length} reel=${r.filter((p) => p[ch].kind === "reel").length}`); }
const F = recent("fb").filter((p) => p.fb.postId).sort((a, b) => String(b.fb.publishedAt).localeCompare(String(a.fb.publishedAt)));
const older = (xs) => [xs[2], xs[Math.floor(xs.length / 2)], xs[xs.length - 1]].filter(Boolean);
for (const p of [...older(F.filter((x) => x.fb.kind !== "reel")), ...older(F.filter((x) => x.fb.kind === "reel"))]) {
  const id = p.fb.postId, reel = p.fb.kind === "reel";
  console.log(`--- ${p.id} ${reel ? "REEL" : "POST"} idform=${/_/.test(id) ? "page_post" : "single"}`);
  for (const f of ["reactions.summary(total_count).limit(0)", "likes.summary(true).limit(0)", "comments.summary(total_count).limit(0)", "shares", "views", "post_id"]) await show(f, fb, id, { fields: f }, (r) => { const { id: _, ...x } = r; return x; });
  for (const m of ["post_media_view", "post_total_media_view_unique", "post_impressions_unique", "post_reactions_by_type_total", "post_activity_by_action_type", "post_clicks", "post_video_views"]) await show(m, fb, `${id}/insights`, { metric: m }, ins);
  if (reel) { await show("video_insights all", fb, `${id}/video_insights`, {}, ins);
    for (const m of ["fb_reels_total_plays", "blue_reels_play_count", "post_impressions_unique", "post_total_media_view_unique", "post_video_likes_by_reaction_type", "post_video_social_actions"]) await show("video " + m, fb, `${id}/video_insights`, { metric: m }, ins); }
}
await show("published_posts edge", fb, "me/published_posts", { fields: "id,shares,reactions.summary(total_count).limit(0)", limit: 3 }, (r) => (r.data || []).map((x) => ({ s: x.shares, r: x.reactions && x.reactions.summary })));
const ig = await instagramToken(db, env("IG_TOKEN"), { refresh: false }).catch(() => null);
if (ig) { const c = makeCaller(`https://graph.instagram.com/${V}`, ig.token, fetch);
  for (const p of older(recent("ig").filter((x) => x.ig.mediaId))) { console.log("--- IG", p.id);
    for (const m of ["reach", "views", "shares", "saved", "total_interactions"]) await show(m, c, `${p.ig.mediaId}/insights`, { metric: m }, ins); } }
