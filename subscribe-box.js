/* 文章頁訂閱框（2026-12-31）— 欄目頁與單期靜態頁（issues/**）在 </body> 前載入本檔。
   內容之後插入一個 Email 欄，預設只訂閱讀者正在看的那個欄目；頁首另放一個「免費訂閱」連結。
   寫入沿用 subscriber-data.js（Double Opt-in，規則不變）；Firebase 等讀者點進欄位才載入，不拖慢閱讀。
   source 記錄從哪一頁訂閱：page:<欄目> 或 issue:<欄目>/<期別>（≤40 字，firestore.rules 有上限）。
   products.html 是產品候補名單：訂閱極光週報，source 為 page:products/<有興趣的項目>。
   一律 DOM API 建節點、不用 innerHTML。測試：node --test scripts/subscribe-box.test.mjs */
(function () {
  "use strict";
  var BASE = "/AllenI3Aurora/";
  // 欄目頁 → 節奏與主題 key（key 須存在於 subscriber-data.js 的 *_TOPICS）
  var PLANS = {
    daily: ["day", "aurora", "艾倫極光日報", "每天"], noon: ["day", "noon", "艾倫極光午報", "每天"],
    prebrief: ["day", "prebrief", "台股盤前速報", "每個交易日"], heatmap: ["day", "heatmap", "台股熱力圖", "每個交易日"],
    stockradar: ["day", "radar", "台股選股雷達", "每個交易日"], industryflow: ["day", "flow", "產業資金動能", "每個交易日"],
    mabreakout: ["day", "breakout", "台股均線多頭突破", "每個交易日"], dailypick: ["day", "pick", "每日來一股", "每個交易日"],
    weekly: ["week", "aurora", "艾倫極光週報", "每週日"], whale: ["week", "whale", "台股大戶籌碼週報", "每週六"],
    monthly: ["month", "aurora", "艾倫極光月報", "每月 1 號"], revenue3up: ["month", "rev3", "營收三升選股", "每月 20 日"],
    products: ["week", "aurora", "艾倫極光週報", "每週日"],
  };
  var INTERESTS = [["toolkit", "AI 內容自動化工具包"], ["ebook", "《先勝而後持盈保泰》實戰版"], ["talk", "講座與內訓"]];
  var TOPICS = { day: ["daily", "DAILY_TOPICS"], week: ["weekly", "WEEKLY_TOPICS"], month: ["monthly", "MONTHLY_TOPICS"] };

  /** 由路徑判斷欄目與來源標記；不是欄目頁回傳 null。 */
  function pageOf(pathname) {
    var m = /\/issues\/([a-z0-9]+)\/([0-9A-Za-z-]+)\.html$/.exec(pathname), k = m ? m[1] : (/\/([a-z0-9]+)\.html$/.exec(pathname) || [])[1];
    if (!Object.prototype.hasOwnProperty.call(PLANS, k || "")) return null;
    return { key: k, plan: PLANS[k], source: (m ? "issue:" + k + "/" + m[2] : "page:" + k).slice(0, 40) };
  }

  /** 組出 AURORA_SUB.subscribe 的參數；prev＝這台裝置上同 Email、還沒確認的訂閱，合併而不覆蓋先前的選擇。 */
  function choice(SUB, plan, withWeekly, prev) {
    var out = { cadence: SUB.normalizeCadence(prev && prev.cadence) };
    Object.keys(TOPICS).forEach(function (c) {
      var name = TOPICS[c][0], on = {};
      SUB[TOPICS[c][1]].forEach(function (t) { on[t.k] = !!(prev && out.cadence[c] && (!prev[name] || prev[name][t.k])); });
      out[name] = on;
    });
    var add = function (c, k) { out.cadence[c] = true; out[TOPICS[c][0]][k] = true; };
    add(plan[0], plan[1]);
    if (withWeekly) add("week", "aurora");
    // 沒開的節奏不留空白清單：之後在管理頁打開時預設全收
    Object.keys(TOPICS).forEach(function (c) { if (!out.cadence[c]) out[TOPICS[c][0]] = undefined; });
    return out;
  }
  window.AURORA_SUBBOX = { PLANS: PLANS, INTERESTS: INTERESTS, pageOf: pageOf, choice: choice };

  var page = pageOf(location.pathname);
  if (!page) return;

  var loading = null;
  function script(src) {
    return new Promise(function (ok, bad) {
      var s = document.createElement("script"); s.src = src; s.onload = ok;
      s.onerror = function () { s.remove(); bad(new Error("LOAD")); };
      document.head.appendChild(s);
    });
  }
  function load() {
    if (!loading) {
      loading = ["https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js", "https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore-compat.js", BASE + "firebase-config.js", BASE + "subscriber-data.js"]
        .reduce(function (p, src) { return p.then(function () { return script(src); }); }, Promise.resolve())
        .then(function () { if (!window.AURORA_SUB || !window.AURORA_SUB.configured) throw new Error("LOAD"); return window.AURORA_SUB; });
      loading.catch(function () { loading = null; }); // 下次再試
    }
    return loading;
  }

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) { if (k in e) e[k] = props[k]; else e.setAttribute(k, props[k]); });
    (kids || []).forEach(function (c) { e.append(c); });
    return e;
  }

  function mount() {
    var wrap = document.querySelector(".wrap");
    if (!wrap || document.getElementById("subscribe-box")) return;
    var name = page.plan[2], weeklyPage = page.plan[0] === "week" && page.plan[1] === "aurora";
    document.head.append(el("style", { textContent:
      "#subscribe-box{margin:32px 0;padding:22px;border:1px solid var(--border-aurora,rgba(45,212,191,.4));border-radius:var(--radius-xl,24px);background:var(--night-800,#141c33);scroll-margin-top:16px}" +
      "#subscribe-box h2{margin:0 0 6px;font-family:var(--font-display,system-ui);font-weight:900;font-size:1.3rem;line-height:1.35;color:var(--text-1,#f4f6fb)}" +
      "#subscribe-box p{margin:0;font-size:14px;line-height:1.7;color:var(--text-2,#c6d0e8)}" +
      "#subscribe-box .row{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0 12px}" +
      "#subscribe-box input[type=email],#subscribe-box select{flex:1 1 220px;min-width:0;box-sizing:border-box;height:48px;padding:0 14px;font:inherit;font-size:16px;color:var(--text-1,#f4f6fb);background:var(--night-900,#0b1020);border:1px solid var(--border-strong,rgba(255,255,255,.28));border-radius:12px}" +
      "#subscribe-box button{flex:0 0 auto;height:48px;padding:0 24px;font:inherit;font-weight:800;color:var(--text-on-accent,#06131a);background:var(--aurora-gradient,#2dd4bf);border:0;border-radius:12px;cursor:pointer}" +
      "#subscribe-box button:disabled{opacity:.6;cursor:default}" +
      "#subscribe-box :focus-visible,.sub-jump:focus-visible{outline:2px solid var(--insight,#7ed9a8);outline-offset:2px}" +
      "#subscribe-box label.opt{display:flex;gap:10px;align-items:center;min-height:32px;margin:0 0 8px;font-size:14px;color:var(--text-2,#c6d0e8);cursor:pointer}" +
      "#subscribe-box label.opt input{width:18px;height:18px;flex:none;accent-color:var(--insight,#7ed9a8)}" +
      "#subscribe-box .fine{font-size:12.5px;color:var(--text-3,#8fa0c4)}#subscribe-box a{color:var(--text-1,#f4f6fb);text-decoration:underline}" +
      "#subscribe-box .msg{margin-top:10px;font-weight:700;color:var(--text-1,#f4f6fb)}#subscribe-box .msg:empty{display:none}" +
      "#subscribe-box .trap{position:absolute;left:-9999px}@media(max-width:480px){#subscribe-box button{flex:1 1 100%}}" }));

    var email = el("input", { type: "email", required: true, autocomplete: "email", placeholder: "你的 Email", maxLength: 254, "aria-label": "Email" });
    var trap = el("input", { type: "text", tabIndex: -1, autocomplete: "off", className: "trap", "aria-hidden": "true" });
    var weekly = el("input", { type: "checkbox" });
    var wait = page.key === "products";
    var want = el("select", { "aria-label": "有興趣的項目" }, INTERESTS.map(function (x) { return el("option", { value: x[0], textContent: x[1] }); }));
    var btn = el("button", { type: "submit", textContent: wait ? "加入候補" : "免費訂閱" });
    var msg = el("p", { className: "msg", role: "status", "aria-live": "polite" });
    var form = el("form", { noValidate: true }, [el("div", { className: "row" }, wait ? [want, email, trap, btn] : [email, trap, btn])]);
    if (!weeklyPage) form.append(el("label", { className: "opt" }, [weekly, "也收每週日的艾倫極光週報（一週精選）"]));
    form.append(el("p", { className: "fine" }, ["送出即同意接收這份電子報。會先寄確認信，點了才生效；每封信都能退訂。", el("a", { href: BASE + "privacy.html", textContent: "隱私權政策" })]));
    var box = el("section", { id: "subscribe-box", "aria-label": "訂閱電子報" }, [
      el("h2", { textContent: wait ? "加入候補名單" : "把「" + name + "」寄到你的信箱" }),
      el("p", { textContent: wait ? "上架消息會寫在每週日的艾倫極光週報，所以加入候補也會免費訂閱週報。" : page.plan[3] + "出刊後寄出，免費。" }), form, msg]);

    // 放在內容之後、其他期別與歷期清單之前
    var next = wrap.querySelector(wait ? ".note" : '#histPanel, #past-box, nav[aria-label="其他期別"], #support-footer');
    while (next && next.parentNode !== wrap) next = next.parentNode;
    wrap.insertBefore(box, next || null);
    var top = wrap.querySelector(".top");
    if (top) {
      var jump = el("a", { className: "back sub-jump", href: "#subscribe-box", textContent: wait ? "加入候補" : "免費訂閱" });
      jump.addEventListener("click", function () { setTimeout(function () { email.focus({ preventScroll: true }); }, 0); });
      var back = top.querySelector(".back");
      if (back && back.parentNode === top) { var g = el("span", {}); g.style.cssText = "display:inline-flex;gap:8px;flex-wrap:wrap"; top.insertBefore(g, back); g.append(jump, back); }
      else top.append(jump);
    }

    // 產品頁各項目的按鈕：帶入該項目後跳到表單
    if (wait) document.querySelectorAll("[data-interest]").forEach(function (a) {
      a.addEventListener("click", function () { want.value = a.getAttribute("data-interest"); setTimeout(function () { email.focus({ preventScroll: true }); }, 0); });
    });
    email.addEventListener("focus", function () { load().catch(function () {}); }, { once: true });
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      if (btn.disabled) return;
      var v = email.value.trim().toLowerCase();
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) { msg.textContent = "請輸入有效的 Email 地址。"; email.focus(); return; }
      var done = function (text, link) { form.hidden = true; msg.textContent = text; if (link) msg.append(" ", link); };
      var sent = "確認信會寄到 " + v + "，最久約 10 分鐘。點信裡的連結，訂閱才會生效。";
      if (trap.value) return done(sent); // 機器人：不寫入
      btn.disabled = true; msg.textContent = "送出中…";
      try {
        var SUB = await load(), prev = null;
        try { prev = await SUB.get(SUB.savedToken()); } catch { /* 查不到就當新訂閱 */ }
        if (!prev || prev.email !== v || prev.status !== "pending") prev = null;
        var opts = choice(SUB, page.plan, weekly.checked, prev);
        opts.email = v; opts.source = wait ? page.source + "/" + want.value : page.source;
        var r = await SUB.subscribe(opts);
        if (r.existing === "confirmed") done(wait ? "這個 Email 已經是訂閱者。上架消息會寫在艾倫極光週報，還沒收週報的話請到" : "這個 Email 已經訂閱了。想加收「" + name + "」，請到", el("a", { href: SUB.manageUrl(r.token), textContent: "管理訂閱" }));
        else done(sent);
      } catch { msg.textContent = "訂閱沒有成功，請稍後再試一次。"; btn.disabled = false; }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
