/* =====================================================================
   前台資料層：若 Firebase 已設定，讀取各區塊資料並覆蓋 window.KIT；
   未設定或讀取失敗時，保留 kit.jsx 的內建預設資料（網站照常運作）。
   本檔於 <head> 載入（早於 kit.jsx），僅先啟動抓取並提供 ready promise，
   由 App 啟動時 await 後合併進 window.KIT。
   ===================================================================== */
(function () {
  window.AURORA = window.AURORA || {};

  // KIT 區塊鍵 → Firestore collection
  var COLLECTIONS = {
    stats: "aurora_stats",
    focus: "aurora_focus",
    reading: "aurora_reading",
    podcasts: "aurora_podcasts",
    podcastEpisodes: "aurora_podcast_episodes",
    links: "aurora_links",
    issues: "aurora_issues",
    annuli: "aurora_annuli",
  };

  /* 電子報發布狀態過濾：草稿不顯示；排程者到時間才顯示。
     無 pubStatus 欄位的舊文件視為已發布（向下相容）。 */
  function issueVisible(it, now) {
    var st = it && it.pubStatus;
    if (!st || st === "published") return true;
    if (st === "scheduled") {
      var t = Date.parse(it.publishAt || "");
      return isFinite(t) && t <= (now || Date.now());
    }
    return false; // draft 或未知狀態
  }
  window.AURORA.issueVisible = issueVisible;

  /* Podcast 各集：草稿不對前台顯示；無 status 欄位的舊文件視為已發布。 */
  function episodeVisible(it) {
    var st = it && it.status;
    return !st || st === "published";
  }
  window.AURORA.episodeVisible = episodeVisible;

  /* 常聽 Podcast 各節目最新一集（官方 RSS，focus-update.yml → scripts/podcast/update-feeds.mjs
     產出同源 data/podcast-episodes.json）。不覆蓋 KIT，由 Dashboard.jsx 與 Firestore／內建集數合併：
     同節目以日期新者為準。讀取失敗即為空陣列。 */
  window.AURORA.rssEpisodes = [];
  var rssReady = (window.fetch ? fetch("/AllenI3Aurora/data/podcast-episodes.json", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { if (d && Array.isArray(d.items)) window.AURORA.rssEpisodes = d.items.filter(episodeVisible); })
    .catch(function () {}) : Promise.resolve());

  /* 常聽 Podcast 重點筆記（Mac mini 轉錄 → Claude 校正與康乃爾筆記 → focus-update.yml →
     scripts/podnotes/update-podnotes.mjs 產出同源 data/podnotes.json；不含逐字稿）。
     轉成與 KIT.podcastEpisodes 相同欄位的集數（source:"notes"），由 Dashboard.jsx 合併：同節目同日優先於 RSS 節目說明。 */
  window.AURORA.podNotes = [];
  var notesReady = (window.fetch ? fetch("/AllenI3Aurora/data/podnotes.json", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d || !Array.isArray(d.items)) return;
      window.AURORA.podNotes = d.items.map(function (x) {
        return { id: x.id, show: x.show, title: x.title, date: x.date, duration: x.duration, url: x.url, tone: "intelligence",
          status: "published", source: "notes", headline: x.headline || "", summaryList: Array.isArray(x.summary) ? x.summary : [],
          summary: "", cornell: x.cornell || null, cards: x.cards || {}, category: x.category || "" };
      });
    })
    .catch(function () {}) : Promise.resolve());
  rssReady = Promise.all([rssReady, notesReady]);

  var cfg = window.FIREBASE_CONFIG;
  var ok = cfg && cfg.apiKey && cfg.projectId && window.firebase && window.firebase.firestore;

  if (!ok) {
    window.AURORA.configured = false;
    window.AURORA.ready = rssReady.then(function () { return null; });
    return;
  }

  window.AURORA.configured = true;
  if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
  var db = window.firebase.firestore();
  window.AURORA.db = db;

  /* 前台快取（2026-12-18，Firestore 免費額度每日 5 萬讀取）：每次開首頁或 Podcast 頁都要讀 8 個集合、約 40 筆文件。
     同一個瀏覽器 10 分鐘內再開（換頁、重新整理、回上一頁）直接用 localStorage 的副本，不再讀 Firestore。
     後台改了內容，回訪的讀者最晚 10 分鐘後看到；快取壞掉或瀏覽器不給存就照舊讀 Firestore。
     存的是過濾前的原始資料，issueVisible 這類依時間判斷的過濾每次載入都重新算。 */
  var CACHE_KEY = "aurora-data-cache-v1";
  var CACHE_TTL_MS = 10 * 60 * 1000;
  function readCache() {
    try {
      var c = JSON.parse(window.localStorage.getItem(CACHE_KEY) || "null");
      if (c && c.at && Date.now() - c.at < CACHE_TTL_MS && Date.now() >= c.at && c.data && typeof c.data === "object") return c.data;
    } catch (e) {}
    return null;
  }
  function writeCache(data) {
    try { window.localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data: data })); } catch (e) {}
  }

  window.AURORA.ready = (async function () {
    try {
      var out = {};
      var raw = readCache();
      if (!raw) {
        raw = {};
        await Promise.all(Object.keys(COLLECTIONS).map(async function (key) {
          var snap = await db.collection(COLLECTIONS[key]).orderBy("sort").get();
          raw[key] = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
        }));
        writeCache(raw);
      }
      Object.keys(COLLECTIONS).forEach(function (key) {
        var arr = Array.isArray(raw[key]) ? raw[key] : [];
        if (key === "issues") arr = arr.filter(function (it) { return issueVisible(it); });
        if (key === "podcastEpisodes") arr = arr.filter(function (it) { return episodeVisible(it); });
        if (arr.length) out[key] = arr;
      });
      window.AURORA.data = out;
      await rssReady;
      return out;
    } catch (e) {
      console.warn("[aurora] 讀取 Firebase 失敗，改用內建預設資料：", e);
      await rssReady;
      return null;
    }
  })();
})();
