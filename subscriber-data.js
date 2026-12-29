/* =====================================================================
   電子報訂閱者資料層（前台共用）
   ---------------------------------------------------------------------
   1. 文件 ID 即「私密 token」（16 bytes 亂數 → 32 hex）。讀者不需註冊帳號，
      憑信中連結（?t=token）即可確認訂閱、調整節奏、退訂（capability URL）。
   2. 規則只開放 get（單筆，需知道 token），不開放 list，因此名單無法被列舉，
      也不能像舊版那樣「輸入別人的 Email 就把他退訂」或探測某 Email 是否在名單上。
   3. 訂閱送出後狀態為 pending，等讀者點確認信才轉 confirmed（Double Opt-in），
      確認信由 GitHub Actions 每 10 分鐘掃描 mailState 佇列寄出。
   4. 優先沿用 aurora-data.js 建立的 window.AURORA.db；獨立頁面（confirm／manage）
      沒有它時自行初始化。未設定 Firebase 時 configured = false，前台顯示替代說明。
   ===================================================================== */
(function () {
  var COL = "aurora_subscribers";
  var LS_KEY = "aurora.subscriber.token";
  var SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
  var API = (window.AURORA_SUB = window.AURORA_SUB || {});

  function siteBase() {
    try {
      var h = location.hostname;
      if (h === "localhost" || h === "127.0.0.1" || h === "") {
        var m = location.pathname.match(/^(.*?\/AllenI3Aurora\/)/);
        return location.origin + (m ? m[1] : "/");
      }
    } catch { /* 非瀏覽器環境 */ }
    return SITE;
  }
  API.siteBase = siteBase;
  API.confirmUrl = function (t) { return siteBase() + "confirm.html?t=" + encodeURIComponent(t); };
  API.manageUrl = function (t) { return siteBase() + "manage.html?t=" + encodeURIComponent(t); };
  API.privacyUrl = function () { return siteBase() + "privacy.html"; };

  /* ---------- 純函式（不依賴 Firebase） ---------- */
  API.EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  API.normalizeEmail = function (s) { return String(s == null ? "" : s).trim().toLowerCase(); };
  API.validEmail = function (s) {
    var e = API.normalizeEmail(s);
    return e.length > 0 && e.length <= 254 && API.EMAIL_RE.test(e);
  };
  API.normalizeCadence = function (c) {
    c = c || {};
    return { day: !!c.day, week: !!c.week, month: !!c.month };
  };
  /* 日報＝今日關注動態，可逐項選擇要收哪些主題（key 與 scripts/mail/template.mjs、firestore.rules 一致）。
     舊訂閱沒有 daily 欄位 → 視為全收。 */
  API.DAILY_TOPICS = [
    { k: "prebrief", label: "台股盤前速報", desc: "開盤前的美股、夜盤與法人動向重點。" },
    { k: "heatmap", label: "台股熱力圖 · 上市／上櫃", desc: "收盤後的大型股市值熱力圖與盤勢摘要。" },
    { k: "flow", label: "極光日報・產業資金動能", desc: "收盤後 34 大產業的資金動能排行與輪動。" },
    { k: "breakout", label: "台股均線多頭突破", desc: "收盤後均線多頭排列、量能足夠且剛突破均線的個股名單。" },
    { k: "radar", label: "台股選股雷達", desc: "技術面與基本面訊號的每日排行。" },
    { k: "aurora", label: "艾倫極光日報", desc: "科技、旅行、攝影與音樂的每日精選速報。" },
    { k: "noon", label: "艾倫極光午報", desc: "AI、智慧交通、水資源、科技與財經的午間重點。" },
    { k: "pick", label: "每日來一股", desc: "每個交易日一檔個股的 12 面向健檢。" },
  ];
  API.normalizeDaily = function (d) {
    var out = {}, legacy = !d || typeof d !== "object";
    API.DAILY_TOPICS.forEach(function (t) { out[t.k] = legacy ? true : !!d[t.k]; });
    return out;
  };
  API.anyDaily = function (d) {
    var n = API.normalizeDaily(d);
    return API.DAILY_TOPICS.some(function (t) { return n[t.k]; });
  };
  API.dailyLabel = function (d) {
    var n = API.normalizeDaily(d);
    var on = API.DAILY_TOPICS.filter(function (t) { return n[t.k]; });
    if (on.length === API.DAILY_TOPICS.length) return "全部主題";
    return on.map(function (t) { return t.label; }).join("、");
  };
  /* 週報／月報也可逐項選擇（2026-12-20；key 與 scripts/mail/template.mjs、admin.jsx、firestore.rules 一致）。
     舊訂閱沒有 weekly／monthly 欄位 → 全收。 */
  API.WEEKLY_TOPICS = [
    { k: "aurora", label: "艾倫極光週報", desc: "一週日報的精選：3 則重點新聞、艾倫啟發與一個行動方案。每週日。" },
    { k: "whale", label: "台股大戶籌碼週報", desc: "集保 400 張以上大戶持股比率週變化，一週加碼最多的個股。每週六。" },
  ];
  API.MONTHLY_TOPICS = [
    { k: "aurora", label: "艾倫極光月報", desc: "成長回顧與下月計畫，附年輪新刻度。每月 1 號。" },
    { k: "rev3", label: "極光月報・營收三升選股", desc: "月營收三升 × 三率三升 × 均線多頭的選股名單。每月 20 日。" },
  ];
  function normalizeBy(defs) {
    return function (d) {
      var out = {}, legacy = !d || typeof d !== "object";
      defs.forEach(function (t) { out[t.k] = legacy ? true : !!d[t.k]; });
      return out;
    };
  }
  function anyBy(defs, norm) {
    return function (d) { var n = norm(d); return defs.some(function (t) { return n[t.k]; }); };
  }
  API.normalizeWeekly = normalizeBy(API.WEEKLY_TOPICS);
  API.normalizeMonthly = normalizeBy(API.MONTHLY_TOPICS);
  API.anyWeekly = anyBy(API.WEEKLY_TOPICS, API.normalizeWeekly);
  API.anyMonthly = anyBy(API.MONTHLY_TOPICS, API.normalizeMonthly);
  function partLabel(defs, n) {
    var on = defs.filter(function (t) { return n[t.k]; });
    return on.length === defs.length ? "" : "（" + on.map(function (t) { return t.label; }).join("、") + "）";
  }
  API.cadenceLabel = function (c, daily, weekly, monthly) {
    var n = API.normalizeCadence(c), out = [];
    if (n.day) out.push("日報（" + API.dailyLabel(daily) + "）");
    if (n.week) out.push("週報" + partLabel(API.WEEKLY_TOPICS, API.normalizeWeekly(weekly)));
    if (n.month) out.push("月報" + partLabel(API.MONTHLY_TOPICS, API.normalizeMonthly(monthly)));
    return out.length ? out.join(" · ") : "（未選擇）";
  };
  API.newToken = function () {
    var a = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  };
  API.tokenFromUrl = function () {
    try { return (new URLSearchParams(location.search).get("t") || "").trim(); } catch { return ""; }
  };
  API.rememberToken = function (t) { try { localStorage.setItem(LS_KEY, t); } catch { /* 隱私模式 */ } };
  API.savedToken = function () { try { return localStorage.getItem(LS_KEY) || ""; } catch { return ""; } };
  API.forgetToken = function () { try { localStorage.removeItem(LS_KEY); } catch { /* 隱私模式 */ } };

  /* ---------- Firebase ---------- */
  var db = window.AURORA && window.AURORA.db;
  if (!db) {
    var cfg = window.FIREBASE_CONFIG;
    var ok = !!(cfg && cfg.apiKey && cfg.projectId && window.firebase && window.firebase.firestore);
    if (ok) {
      if (!window.firebase.apps.length) window.firebase.initializeApp(cfg);
      db = window.firebase.firestore();
    }
  }
  API.configured = !!db;
  if (!db) return;
  API.db = db;

  var nowIso = function () { return new Date().toISOString(); };
  var docRef = function (token) { return db.collection(COL).doc(String(token || "")); };

  /** 建立訂閱（pending，等確認信）。回傳的 existing＝"confirmed"｜"pending" 表示這台裝置已訂閱過同一個 Email，未新增。 */
  API.subscribe = async function (opts) {
    opts = opts || {};
    var email = API.normalizeEmail(opts.email);
    if (!API.validEmail(email)) throw new Error("EMAIL_INVALID");
    var cadence = API.normalizeCadence(opts.cadence);
    if (!cadence.day && !cadence.week && !cadence.month) throw new Error("CADENCE_EMPTY");
    var daily = API.normalizeDaily(opts.daily);
    if (cadence.day && !API.anyDaily(daily)) throw new Error("DAILY_EMPTY");
    var weekly = API.normalizeWeekly(opts.weekly), monthly = API.normalizeMonthly(opts.monthly);
    if (cadence.week && !API.anyWeekly(weekly)) throw new Error("WEEKLY_EMPTY");
    if (cadence.month && !API.anyMonthly(monthly)) throw new Error("MONTHLY_EMPTY");
    // 同 Email 防呆（本機）：這台裝置訂閱過同一個 Email 就不再建立第二筆。
    // 只查自己的 token 那一筆；別台裝置的重複由寄信 worker 併入原本那一筆（前台不能查名單）。
    var prev = null;
    try { prev = await API.get(API.savedToken()); } catch { prev = null; }
    if (prev && prev.email === email && prev.status === "confirmed") {
      return { token: prev.token, email: email, cadence: API.normalizeCadence(prev.cadence), daily: API.normalizeDaily(prev.daily), weekly: API.normalizeWeekly(prev.weekly), monthly: API.normalizeMonthly(prev.monthly), existing: "confirmed" };
    }
    if (prev && prev.email === email && prev.status === "pending") {
      // 還沒點確認信：更新成這次勾選的內容並重新排入確認信（worker 有 10 分鐘冷卻，不會連發）
      await docRef(prev.token).update({ cadence: cadence, daily: daily, weekly: weekly, monthly: monthly, mailState: "need_confirm", updatedAt: nowIso() });
      return { token: prev.token, email: email, cadence: cadence, daily: daily, weekly: weekly, monthly: monthly, existing: "pending" };
    }
    var token = API.newToken();
    var ts = nowIso();
    await docRef(token).set({
      email: email, status: "pending", cadence: cadence, mailState: "need_confirm",
      daily: daily, weekly: weekly, monthly: monthly, consent: true, source: String(opts.source || "web").slice(0, 40), locale: "zh-Hant",
      createdAt: ts, updatedAt: ts,
    });
    API.rememberToken(token);
    return { token: token, email: email, cadence: cadence, daily: daily, weekly: weekly, monthly: monthly };
  };

  API.get = async function (token) {
    if (!token) return null;
    var snap = await docRef(token).get();
    return snap.exists ? Object.assign({ token: snap.id }, snap.data()) : null;
  };

  /** 確認：pending → confirmed，排入歡迎信。 */
  API.confirm = async function (token) {
    var cur = await API.get(token);
    if (!cur) throw new Error("NOT_FOUND");
    if (cur.status === "confirmed") return cur;
    if (cur.status === "duplicate") throw new Error("DUPLICATE");
    await docRef(token).update({
      status: "confirmed",
      mailState: cur.status === "pending" ? "need_welcome" : "idle",
      confirmedAt: cur.confirmedAt || nowIso(),
      updatedAt: nowIso(),
    });
    return await API.get(token);
  };

  /** 調整節奏與日報／週報／月報主題；全關等同退訂。某節奏的主題全關＝不收該節奏。 */
  API.updateCadence = async function (token, cadence, daily, weekly, monthly) {
    var cur = await API.get(token);
    if (!cur) throw new Error("NOT_FOUND");
    var n = API.normalizeCadence(cadence);
    var d = API.normalizeDaily(daily || cur.daily);
    var w = API.normalizeWeekly(weekly || cur.weekly);
    var m = API.normalizeMonthly(monthly || cur.monthly);
    if (n.day && !API.anyDaily(d)) n.day = false;
    if (n.week && !API.anyWeekly(w)) n.week = false;
    if (n.month && !API.anyMonthly(m)) n.month = false;
    if (!n.day && !n.week && !n.month) return await API.unsubscribe(token);
    await docRef(token).update({ cadence: n, daily: d, weekly: w, monthly: m, updatedAt: nowIso() });
    return await API.get(token);
  };

  /** 退訂：保留紀錄（同意／撤回軌跡），不刪除。 */
  API.unsubscribe = async function (token) {
    var cur = await API.get(token);
    if (!cur) throw new Error("NOT_FOUND");
    await docRef(token).update({ status: "unsubscribed", mailState: "idle", unsubscribedAt: nowIso(), updatedAt: nowIso() });
    return await API.get(token);
  };

  /** 復訂：還原上次的節奏；全空時給合理預設。 */
  API.resubscribe = async function (token, cadence) {
    var cur = await API.get(token);
    if (!cur) throw new Error("NOT_FOUND");
    var pick = cadence && (cadence.day || cadence.week || cadence.month) ? cadence : cur.cadence;
    var n = API.normalizeCadence(pick);
    if (!n.day && !n.week && !n.month) n = { day: false, week: true, month: true };
    await docRef(token).update({ status: "confirmed", cadence: n, mailState: "idle", updatedAt: nowIso() });
    return await API.get(token);
  };
})();
