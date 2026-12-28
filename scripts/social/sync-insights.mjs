/* =====================================================================
   社群成效同步（GitHub Actions：social-insights.yml 每日台北 09:00 前後執行）

   掃描 aurora_social_posts 中 queueState == 'done' 的貼文，對近 30 天已發布的
   FB／IG／Threads 頻道抓取觸及與互動，寫回各貼文的 stats 欄位；
   執行摘要寫入 aurora_social_meta/insights，後台內容中控台顯示。

   環境變數：與 publish-social-posts.mjs 相同（未設定的平台自動略過）
     FIREBASE_SERVICE_ACCOUNT、META_PAGE_TOKEN、IG_TOKEN、THREADS_TOKEN、META_GRAPH_VERSION
     FB 貼文需 read_insights（觸及）與 pages_read_user_content（心情／留言）；缺權限時仍會讀 Reels
     （觀看／按讚／留言）與貼文分享數，缺哪些權限寫入 aurora_social_meta/insights.missing 供後台說明；
     IG 沒設 IG_TOKEN 時沿用粉專 Token（讚／留言 instagram_basic，觸及／分享／收藏需 instagram_manage_insights）；
     有 IG_TOKEN 時走 Instagram 登入（instagram_business_basic／instagram_business_manage_insights）；
     Threads 需 threads_manage_insights。
     缺權限的指標會被略過；某平台權限不足只停用該平台並發警告，其他平台照常寫入。
     SOCIAL_DRY_RUN = '1' 時只印出結果，不寫入。
   ===================================================================== */
import { createInsightsClients, syncInsights, missingFbScopes, missingIgScopes, fbReachGate, isPermissionError } from "./insights.mjs";
import { threadsToken, instagramToken } from "./threads-token.mjs";
import { makeCaller, debugMetaToken } from "./core.mjs";
import { fetchPageGrowth, mergeHistory, growthProgress, GROWTH_GOAL } from "./growth.mjs";

const COLL = "aurora_social_posts";
const META_DOC = "aurora_social_meta/insights";
const GROWTH_DOC = "aurora_social_meta/growth"; // AI3A Agent 成長看板（粉專追蹤者／28 天瀏覽／90 天 Reels）
const DEFAULT_DEADLINE = "2027-06-30"; // 達標期限（台北日期）；可用 repo 變數 AI3A_GROWTH_DEADLINE 覆蓋
const env = (name) => (process.env[name] || "").trim();

async function main() {
  const dryRun = process.env.SOCIAL_DRY_RUN === "1";
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  const metaToken = env("META_PAGE_TOKEN") || env("FB_PAGE_TOKEN"), thSeed = env("THREADS_TOKEN"), igSeed = env("IG_TOKEN");
  if (!sa || (!metaToken && !thSeed && !igSeed)) {
    console.log("::warning::未設定 FIREBASE_SERVICE_ACCOUNT 或任何平台 Token，略過成效同步。見 docs/SOCIAL_SOP.md。");
    return;
  }
  const { initializeApp, cert } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  initializeApp({ credential: cert(JSON.parse(sa)) });
  const db = getFirestore();
  const col = db.collection(COLL);

  // 成效同步不續期 Token（交給發文排程器），只讀取目前有效的那一把
  const th = thSeed ? await threadsToken(db, thSeed, { refresh: false }) : null;
  // 粉專未連結 IG：IG 貼文只能用 Instagram 登入的 Token 讀（與發文排程器相同）
  const ig = igSeed ? await instagramToken(db, igSeed, { refresh: false }) : null;
  const version = env("META_GRAPH_VERSION") || "v25.0";
  let fbScopes = null, fbDataUntil = null;
  if (metaToken) {
    try { const d = await debugMetaToken({ token: metaToken, version }); fbScopes = d.scopes; fbDataUntil = `Token ${d.neverExpires ? "不會過期" : `到期 ${d.expiresAt || "未知"}`}；資料存取到期 ${d.dataAccessExpiresAt || "無期限"}`; }
    catch (e) { console.log(`::warning::查不到粉專 Token 的權限清單，改為逐項嘗試：${(e && e.message) || e}`); }
  }
  const missing = { fb: missingFbScopes(fbScopes), ig: [] };
  // IG／FB 觸及被拒時，記下第一個權限錯誤（讚／留言可能仍讀得到）
  let igErr = null, fbErr = null;
  const clients = createInsightsClients({ metaToken, fbScopes, igToken: ig && ig.token, threadsToken: th && th.token, version,
    onIgInsightsError: (e) => { if (!igErr && isPermissionError(e)) igErr = e; },
    onFbInsightsError: (e) => { if (!fbErr && isPermissionError(e)) fbErr = e; } });
  const store = {
    async listPublished() {
      const snap = await col.where("queueState", "==", "done").get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async update(id, patch) { await col.doc(id).update(patch); },
  };

  const r = await syncInsights({ store, clients, dryRun });
  missing.ig = metaToken || igSeed ? missingIgScopes({ igToken: !!igSeed, scopes: fbScopes, denied: !!igErr }) : [];
  let likes = null;
  if (metaToken && r.fbPosts && !r.fbPostReach) {
    try { const p = await makeCaller(`https://graph.facebook.com/${version}`, metaToken, fetch)("GET", "me", { fields: "fan_count" }); likes = p.fan_count ?? null; }
    catch (e) { console.log(`::warning::查不到粉專讚數：${(e && e.message) || e}`); }
  }
  const gate = fbReachGate({ scopes: fbScopes, likes, fbPosts: r.fbPosts, fbPostReach: r.fbPostReach });
  if (metaToken) console.log(`粉專 Token 權限：${fbScopes ? fbScopes.join("、") : "（查不到）"}${fbDataUntil ? `｜${fbDataUntil}` : ""}`);
  if (missing.fb.length) console.log(`::warning::FB 一般貼文的觸及／心情／留言讀不到：粉專 Token 缺 ${missing.fb.join("、")}（SOCIAL_SOP 第九之一節）；Reels 與分享數照常同步。`);
  if (fbErr) console.log(`::warning::FB 一般貼文觸及被拒：${fbErr.message}`);
  if (gate) console.log(`::warning::FB 一般貼文沒有觸及數字：Meta 只對 ${gate.need} 個讚以上的粉專提供洞察報告，目前 ${gate.likes} 個。`);
  if (missing.ig.length || igErr) console.log(`::warning::IG 觸及／分享／收藏讀不到：${igSeed ? "IG_TOKEN" : "粉專 Token"} 缺 ${missing.ig.join("、") || "（權限清單齊全，仍被拒）"}（SOCIAL_SOP 第九之一節）${igErr ? `：${igErr.message}` : ""}`);
  if (!dryRun) {
    await db.doc(META_DOC).set({
      lastRunAt: new Date().toISOString(),
      scanned: r.scanned, updated: r.updated, denied: r.denied, missing, fbReachGate: gate,
      errors: r.errors.slice(0, 20).map((e) => `${e.id}:${e.ch}:${e.error}`),
    });
  }
  // AI3A Agent：粉專層級成長快照（一天一筆；失敗只發警告，不影響貼文成效同步）
  if (metaToken) {
    try {
      const call = makeCaller(`https://graph.facebook.com/${version}`, metaToken, fetch);
      const snap = await fetchPageGrowth(call);
      const deadline = env("AI3A_GROWTH_DEADLINE") || DEFAULT_DEADLINE;
      const ref = db.doc(GROWTH_DOC);
      const prev = (await ref.get()).data() || {};
      const history = mergeHistory(prev.history, snap);
      const progress = growthProgress(snap, history, { deadline });
      console.log(`成長快照 ${snap.date}：追蹤者 ${snap.followers ?? "—"}／28 天瀏覽 ${snap.views28 ?? "—"}（${snap.viewsMetric || "無指標"}）／90 天 Reels ${snap.reels90 ?? "—"}；近 7 天 +${progress.gain7 ?? "—"}`);
      for (const e of snap.errors) console.log(`::warning::成長快照部分數字取不到：${e}`);
      if (!dryRun) await ref.set({ goal: GROWTH_GOAL, deadline, latest: snap, progress, history, updatedAt: new Date().toISOString() });
    } catch (e) { console.log(`::warning::成長快照失敗（粉專 Token 需 read_insights／pages_read_engagement）：${(e && e.message) || e}`); }
  }
  console.log(`掃描 ${r.scanned} 筆，更新 ${r.updated} 筆成效；讀取失敗 ${r.errors.length} 次${dryRun ? "（DRY-RUN）" : ""}`);
  const NEED = {
    fb: "粉專 Token 需 read_insights（心情／留言另需 pages_read_user_content）",
    ig: igSeed ? "IG_TOKEN 需 instagram_business_basic（觸及另需 instagram_business_manage_insights）" : "粉專 Token 需 instagram_basic（觸及另需 instagram_manage_insights）",
    th: "THREADS_TOKEN 需 threads_manage_insights（App 使用案例加權限後重新產生 Token，更新 Secret）",
  };
  for (const [ch, msg] of Object.entries(r.denied)) console.log(`::warning::${ch.toUpperCase()} 成效權限不足，本輪略過：${msg}｜${NEED[ch] || ""}`);
  // 全部頻道都讀不到才讓 workflow 失敗；個別平台權限不足或貼文被刪除只發警告
  if (r.errors.length && !r.updated) {
    console.log(`::error::成效全部讀取失敗（${Object.keys(r.denied).join("、") || "非權限錯誤"}），請見上方各平台警告。`);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error("執行失敗：", e); console.log(`::error::成效同步執行失敗：${(e && e.message) || e}`); process.exitCode = 1; });
