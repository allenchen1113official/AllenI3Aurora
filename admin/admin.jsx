/* =====================================================================
   艾倫報報 · 後台管理 — 各區塊資料 CRUD（Firebase / Firestore）
   讀寫走 Firestore；寫入受安全規則保護，僅指定 email 登入後可異動。
   ===================================================================== */
const { useState, useEffect, useCallback, useRef } = React;

const FB = window.FIREBASE_CONFIG || {};
const configured = !!(FB.apiKey && FB.projectId && window.firebase && window.firebase.firestore);
if (configured && !window.firebase.apps.length) window.firebase.initializeApp(FB);
const auth = configured ? window.firebase.auth() : null;
const db = configured ? window.firebase.firestore() : null;

const OWNER_EMAIL = "allenchen1113.official@gmail.com"; // 需與 firebase/firestore.rules 一致

/* ---------- PilotOne：社群發文中控的產品名與品牌 ----------
   PilotOne＝內容中控台＋社群發文審核，同一份 aurora_social_posts 佇列。
   獨立入口 admin/pilotone/（window.PILOTONE=true 時以產品殼呈現）；後台管理的左側導覽也保留這兩項。 */
const IS_PILOTONE = !!window.PILOTONE;
const IS_MONITOR = !!window.AURORA_MONITOR; // admin/monitor/：只露出「排程監控」（admin/schedule-monitor.jsx）
const PILOTONE = {
  name: "PilotOne",
  zh: "社群發文中控",
  tagline: "一次製作 · 一鍵起飛",
  byline: "艾倫報報 · ALLEN I³ AURORA",
  mark: "/AllenI3Aurora/assets/pilotone/pilotone-mark.svg",
  url: "/AllenI3Aurora/admin/pilotone/",
};
/* PilotOne 標誌：圖＋字標（size 控制圖的邊長） */
function PilotOneLogo({ size = 36, dense }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: dense ? 8 : 10 }}>
      <img src={PILOTONE.mark} alt="" width={size} height={size} style={{ borderRadius: size * 0.25, boxShadow: "var(--glow-brand)", flex: "none" }} />
      <span style={{ display: "grid", lineHeight: 1.1 }}>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, color: "var(--text-1)", fontSize: dense ? 15 : 18, letterSpacing: ".01em" }}>
          Pilot<span style={{ background: "var(--aurora-gradient)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>One</span>
        </span>
        {!dense && <span style={{ color: "var(--text-3)", fontSize: 11.5 }}>{PILOTONE.zh} · {PILOTONE.tagline}</span>}
      </span>
    </span>
  );
}

/* 將 Firestore 錯誤轉為可操作訊息；permission-denied 給出明確排查方向 */
function errText(ex) {
  const code = ex && ex.code ? ex.code : "";
  const raw = ex && ex.message ? ex.message : String(ex);
  if (code === "permission-denied" || /insufficient permissions/i.test(raw)) {
    const who = (auth && auth.currentUser && auth.currentUser.email) || "（未登入）";
    if (who !== OWNER_EMAIL) {
      return `權限不足：目前登入為「${who}」，但安全規則僅允許「${OWNER_EMAIL}」寫入。請改用管理者帳號登入，或同步更新 firestore.rules 的 OWNER_EMAIL。`;
    }
    return `權限不足：登入身分正確（${who}），但 Firestore 尚未套用本專案的安全規則。請至 Firebase Console → Firestore Database → 規則，貼上 firebase/firestore.rules 全文並「發布」（或執行 firebase deploy --only firestore:rules）。`;
  }
  // 2026-12-15：Spark 方案每日免費配額用完時，所有讀寫都回 resource-exhausted，直到美西午夜（台北 15:00／16:00）重置
  if (code === "resource-exhausted" || /RESOURCE_EXHAUSTED|quota exceeded/i.test(raw)) {
    return "Firestore 今日免費配額已用完（resource-exhausted），讀寫暫停到台北 16:00（夏令 15:00）重置；期間後台顯示的是舊資料，排程監控已另以 Issue／LINE／Email 通知。用量見 Firebase Console → Firestore → 用量。";
  }
  return raw;
}

const TONE_OPTS = ["insight", "intelligence", "illumination", "neutral"];

/* 各區塊與欄位定義（type: text | number | textarea | json | tone | select） */
const SECTIONS = [
  { id: "stats", table: "aurora_stats", label: "統計數據", fields: [
    { k: "sort", t: "number" }, { k: "label", t: "text" }, { k: "value", t: "text" }, { k: "unit", t: "text" },
    { k: "delta", t: "text" }, { k: "tone", t: "tone" }, { k: "mode", t: "select", opts: ["finance", "semantic"] },
    { k: "data", t: "json" }, { k: "link", t: "text" },
  ] },
  { id: "focus", table: "aurora_focus", label: "今日關注", fields: [
    { k: "sort", t: "number" }, { k: "tag", t: "text" }, { k: "tone", t: "tone" },
    { k: "title", t: "text" }, { k: "meta", t: "text" }, { k: "icon", t: "text" },
  ] },
  { id: "reading", table: "aurora_reading", label: "閱讀．啟發．實踐", fields: [
    { k: "sort", t: "number", label: "排序" }, { k: "title", t: "text", label: "書名／標題" },
    { k: "src", t: "text", label: "副標／來源", ph: "原文書名、Kindle、產品規劃…" },
    { k: "pct", t: "number", label: "閱讀進度 %", ph: "留空＝不畫進度條", blankNull: true },
    { k: "url", t: "text", label: "成品頁／連結", ph: "留空＝依關鍵字自動對應站內成品頁", full: true },
  ] },
  { id: "podcasts", table: "aurora_podcasts", label: "Podcast", fields: [
    { k: "sort", t: "number" }, { k: "title", t: "text" }, { k: "meta", t: "text" }, { k: "tone", t: "tone" },
    { k: "url", t: "text" },
  ] },
  { id: "links", table: "aurora_links", label: "常用網站", fields: [
    { k: "sort", t: "number" }, { k: "label", t: "text" }, { k: "url", t: "text" },
    { k: "desc", t: "textarea" }, { k: "icon", t: "text" },
  ] },
  { id: "issues", table: "aurora_issues", label: "歷期報報", fields: [
    { k: "sort", t: "number" }, { k: "no", t: "text" }, { k: "kind", t: "text" }, { k: "date", t: "text" },
    { k: "tone", t: "tone" }, { k: "title", t: "text" }, { k: "items", t: "number" }, { k: "cover", t: "text" },
  ] },
  { id: "annuli", table: "aurora_annuli", label: "個人年輪", fields: [
    { k: "sort", t: "number" }, { k: "year", t: "text" }, { k: "tone", t: "tone" },
    { k: "title", t: "text" }, { k: "body", t: "textarea" },
  ] },
];

/* 財富自由指數：後台計算與更新設定 */
const WEALTH_LABEL = "財富自由指數";
const WEALTH_NAV = "__wealth";
// 於 aurora_stats 中辨識財富自由指數文件（同時相容舊字樣，供首次更新沿用同一筆）。
const isWealthDoc = (r) => /財富自由|本月結餘|每月結餘/.test((r && r.label) || "");

/* 預設種子資料（供空 collection 一鍵初始化） */
const SEED = {
  stats: [
    { sort: 1, label: "加權指數 TAIEX", value: "43,119.75", unit: "pt", delta: "+7.98% · +3,186.45", tone: "insight", mode: "finance", data: [44232.87, 44825.78, 44850.81, 43654.84, 43634.19, 41603.36, 40039.18, 39933.3, 43119.75], link: "https://tw.stock.yahoo.com/quote/%5ETWII" },
    { sort: 2, label: "財富自由指數", value: "68", unit: "%", delta: "+8.0%", tone: "intelligence", mode: "semantic", data: [4, 4.2, 4.1, 4.5, 4.4, 4.8, 5, 5.2], link: "" },
    { sort: 3, label: "運動", value: "26.5", unit: "hr", delta: "+12%", tone: "illumination", mode: "semantic", data: [3, 3.5, 3.2, 4, 3.8, 4.4, 4.6, 5], link: "https://connect.garmin.com/app/profile/50e697d9-3333-4ec3-a1e1-eebf531414c3" },
    /* 待讀清單：前台數值＝aurora_reading 筆數、點擊捲到「閱讀、啟發、實踐、進擊的艾倫」，value／delta／link 前台不採用 */
    { sort: 4, label: "閱讀．啟發．實踐", value: "3", unit: "篇", delta: "", tone: "insight", mode: "semantic", data: [82, 45], link: "" },
  ],
  focus: [
    { sort: 1, tag: "理財", tone: "insight", title: "外資投信「雙連買」新增 3 檔", meta: "半導體 · 航運 · 今日 09:41", icon: "chart" },
    { sort: 2, tag: "工作", tone: "intelligence", title: "Q3 產品藍圖評審會議前置準備", meta: "明日 14:00 · 附 3 份文件", icon: "briefcase" },
    { sort: 3, tag: "研究", tone: "illumination", title: "LLM Agent 記憶架構 — 讀書筆記整理", meta: "進度 60% · 待續 2 節", icon: "compass" },
    { sort: 4, tag: "興趣", tone: "insight", title: "薩克斯風 · 週末錄音清單", meta: "3 首待練 · 上次 06/28", icon: "sparkle" },
  ],
  reading: [
    { sort: 1, title: "原子習慣：微小改變的複利效應", src: "Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones", pct: 82, url: "https://allenchen1113official.github.io/AllenI3Aurora/atomic-habits.html" },
    { sort: 2, title: "The Almanack of Naval Ravikant：快樂實現自主富有", src: "納瓦爾寶典", pct: 45, url: "https://allenchen1113official.github.io/AllenI3Aurora/naval-almanack.html" },
    { sort: 3, title: "TENNOVAQ-智慧網球助理產品規劃", src: "產品規劃", pct: null, url: "https://allenchen1113official.github.io/AllenI3Aurora/tennovaq.html" },
  ],
  podcasts: [
    { sort: 1, title: "股癌 Gooaye — EP.整理盤心法", meta: "1h 12m · 昨天", tone: "insight", url: "https://player.soundon.fm/p/954689a5-3096-43a4-a80b-7810b219cef3" },
    { sort: 2, title: "曼報 Manny's Newsletter Radio", meta: "38m · 2 天前", tone: "intelligence", url: "https://open.spotify.com/show/0jMy3OygUQts67tHIYcufS" },
    { sort: 3, title: "Lex Fridman — Memory & Agents", meta: "2h 04m · 本週", tone: "illumination", url: "https://lexfridman.com/podcast/" },
  ],
  links: [
    { sort: 1, label: "Showmethemoney 看盤", url: "https://allenchen1113official.github.io/Showmethemoney/", desc: "台股即時看盤儀表板", icon: "chart" },
    { sort: 2, label: "TradingView", url: "https://www.tradingview.com/", desc: "全球市場圖表與技術分析", icon: "chart" },
    { sort: 3, label: "Notion 研究庫", url: "https://www.notion.so/", desc: "筆記與研究資料整理", icon: "book" },
    { sort: 4, label: "GitHub", url: "https://github.com/", desc: "程式碼與專案管理", icon: "link" },
    { sort: 5, label: "Medium 草稿", url: "https://medium.com/", desc: "文章寫作與發布平台", icon: "paper" },
    { sort: 6, label: "Google Scholar", url: "https://scholar.google.com/", desc: "學術論文檢索", icon: "compass" },
  ],
  issues: [ // 週報、月報不放範例：各期一律為透過 PilotOne 發布的艾倫極光週報／月報（data/weekly.json、data/monthly.json）
    { sort: 6, no: "183", kind: "日報", date: "2026.06.30", tone: "illumination", title: "週一速報：新的一週，三個先看的訊號", items: 3, cover: "../../assets/rabbit-golden.jpeg" },
  ],
  annuli: [
    { sort: 1, year: "1975", tone: "insight", title: "序章 · 出生", body: "一切的起點。" },
    { sort: 2, year: "1998", tone: "intelligence", title: "投入資訊科技", body: "以 ITS 專業踏入職場，開始累積系統思維。" },
    { sort: 3, year: "2011", tone: "illumination", title: "拿起薩克斯風", body: "音樂成為生活的另一種語言與節奏。" },
    { sort: 4, year: "2020", tone: "insight", title: "開始寫作與研究", body: "把每天的觀察，變成可累積的筆記與洞察。" },
    { sort: 5, year: "2024", tone: "intelligence", title: "Showmethemoney 上線", body: "開源台股看盤儀表板，工具服務更多人。" },
    { sort: 6, year: "2026", tone: "illumination", title: "艾倫報報 創刊", body: "洞察世界．累積智慧．點亮未來 — 個人品牌成形。" },
  ],
};

const wrap = { maxWidth: 1080, margin: "0 auto", padding: "0 20px" };

function Center({ children }) {
  return <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20 }}>{children}</div>;
}

/* ---------- 未設定 ---------- */
function Setup() {
  return (
    <Center>
      <div style={{ maxWidth: 460, textAlign: "center", color: "var(--text-2)" }}>
        <h1 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)" }}>後台尚未啟用</h1>
        <p style={{ lineHeight: 1.7, fontSize: 14 }}>請先在 <code>firebase-config.js</code> 填入 Firebase 專案設定
          （apiKey / projectId 等），並於 Firestore 部署 <code>firebase/firestore.rules</code> 安全規則。</p>
      </div>
    </Center>
  );
}

/* ---------- 登入 ---------- */
function Login() {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { await auth.signInWithEmailAndPassword(email, pw); }
    catch (ex) { setErr(ex && ex.message ? ex.message : "登入失敗"); }
    setBusy(false);
  };
  return (
    <Center>
      <form onSubmit={submit} style={{ width: 340, background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-xl)", padding: 28, boxShadow: "var(--shadow-lg)" }}>
        <div style={{ textAlign: "center", marginBottom: 22 }}>
          {IS_PILOTONE
            ? <img src={PILOTONE.mark} alt="PilotOne" width={56} height={56} style={{ borderRadius: 14, boxShadow: "var(--glow-brand)" }} />
            : <span style={{ display: "inline-grid", placeItems: "center", width: 44, height: 44, borderRadius: 12, background: "var(--aurora-gradient)", color: "var(--text-on-accent)", fontFamily: "var(--font-display)", fontWeight: 900, boxShadow: "var(--glow-brand)" }}>AI³A</span>}
          <h1 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 20, margin: "12px 0 2px" }}>
            {IS_PILOTONE ? <>Pilot<span style={{ background: "var(--aurora-gradient)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>One</span> 登入</> : IS_MONITOR ? "排程監控登入" : "後台管理登入"}
          </h1>
          <div style={{ color: "var(--text-3)", fontSize: 12.5 }}>{IS_PILOTONE ? PILOTONE.zh + " · " + PILOTONE.byline : "艾倫報報 · Allen I³ Aurora"}</div>
        </div>
        <label className="ad-lbl">Email</label>
        <input className="ad-in" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required style={{ marginBottom: 14 }} />
        <label className="ad-lbl">密碼</label>
        <input className="ad-in" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required style={{ marginBottom: 18 }} />
        {err && <div style={{ color: "var(--danger)", fontSize: 12.5, marginBottom: 14 }}>{err}</div>}
        <button className="ad-btn primary" type="submit" disabled={busy} style={{ width: "100%" }}>{busy ? "登入中…" : "登入"}</button>
        <p style={{ color: "var(--text-4)", fontSize: 11.5, marginTop: 16, lineHeight: 1.6 }}>帳號請於 Firebase → Authentication 建立（Email/密碼），email 需與安全規則中的管理者 email 一致。</p>
      </form>
    </Center>
  );
}

/* ---------- 待讀清單：前台實際連結提示 ----------
   前台 Dashboard 的規則：該列 url 優先；沒填就用 kit.jsx 的 readingLinks（標題含任一關鍵字即套用）；
   只接受 http(s) 或 /AllenI3Aurora/ 開頭。這裡直接讀 kit.jsx 原始碼解析 readingLinks，
   前台新增成品頁對應時後台自動跟上，不必兩邊同步維護。 */
const READING_URL_OK = /^(https?:\/\/|\/AllenI3Aurora\/)/i;
let readingLinksP = null;
const loadReadingLinks = () => readingLinksP || (readingLinksP = fetch("/AllenI3Aurora/ui_kits/aurora/kit.jsx", { cache: "no-store" })
  .then((r) => (r.ok ? r.text() : ""))
  .then((src) => {
    const m = src.match(/readingLinks\s*:\s*\[([\s\S]*?)\n\s*\]/);
    if (!m) return [];
    const out = [];
    const re = /keywords\s*:\s*\[([^\]]*)\]\s*,\s*url\s*:\s*"([^"]+)"/g;
    let x;
    while ((x = re.exec(m[1]))) out.push({ keywords: (x[1].match(/"([^"]*)"/g) || []).map((q) => q.slice(1, -1)), url: x[2] });
    return out;
  })
  .catch(() => []));

function ReadingLinkHint({ draft, set }) {
  const [links, setLinks] = useState(null);
  useEffect(() => { let on = true; loadReadingLinks().then((l) => { if (on) setLinks(l); }); return () => { on = false; }; }, []);
  const own = String(draft.url || "").trim();
  const titleL = String(draft.title || "").toLowerCase();
  const fixed = (links || []).find((x) => x.keywords.some((k) => k && titleL.includes(k.toLowerCase())));
  const kw = fixed ? fixed.keywords.find((k) => k && titleL.includes(k.toLowerCase())) : "";
  const box = { marginTop: 10, padding: "8px 12px", borderRadius: "var(--radius-md)", fontSize: 12.5, lineHeight: 1.6, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 };
  const a = (u) => <a href={u} target="_blank" rel="noopener noreferrer" style={{ color: "var(--illumination)", wordBreak: "break-all" }}>{u} ↗</a>;
  if (own && !READING_URL_OK.test(own)) {
    return <div style={{ ...box, background: "color-mix(in srgb, var(--danger) 12%, transparent)", color: "var(--danger)" }}>⚠ 前台只接受 https:// 或 /AllenI3Aurora/ 開頭的網址，這個連結不會顯示{fixed ? "，會改用自動對應的成品頁" : ""}。</div>;
  }
  if (own) {
    return <div style={{ ...box, background: "var(--night-700)", color: "var(--text-2)" }}>前台連到：{a(own)}{fixed && fixed.url !== own ? <span style={{ color: "var(--text-4)" }}>（已覆蓋自動對應的 {fixed.url}）</span> : null}</div>;
  }
  if (links === null) return <div style={{ ...box, color: "var(--text-4)" }}>讀取成品頁對應中…</div>;
  if (fixed) {
    return (
      <div style={{ ...box, background: "var(--night-700)", color: "var(--text-2)" }}>
        <span>前台自動連到成品頁（關鍵字「{kw}」）：</span>{a(fixed.url)}
        <button className="ad-btn" type="button" style={{ padding: "2px 10px", fontSize: 12 }} onClick={() => set("url", fixed.url)}>填入 url</button>
      </div>
    );
  }
  return <div style={{ ...box, color: "var(--text-4)" }}>目前沒有連結：前台只顯示標題。填入 url，或在 kit.jsx 的 readingLinks 加關鍵字對應。</div>;
}

/* ---------- 單筆列 ---------- */
function RowCard({ sec, row, onChanged }) {
  const init = () => {
    const d = {};
    sec.fields.forEach((f) => {
      let v = row[f.k];
      if (f.t === "json") v = v == null ? "[]" : (typeof v === "string" ? v : JSON.stringify(v));
      else v = v == null ? "" : v;
      d[f.k] = v;
    });
    return d;
  };
  const [draft, setDraft] = useState(init);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  const save = async () => {
    setBusy(true); setMsg("");
    const payload = {};
    for (const f of sec.fields) {
      let v = draft[f.k];
      if (f.t === "number") v = (v === "" || v == null) ? null : Number(v);
      if (f.t === "json") {
        try { v = JSON.parse(v || "[]"); }
        catch { setMsg("data 需為合法 JSON（例如 [1,2,3]）"); setBusy(false); return; }
      }
      payload[f.k] = v;
    }
    try {
      if (row.__new) await db.collection(sec.table).add(payload);
      else await db.collection(sec.table).doc(row.id).update(payload);
      // 先解除 busy 再重新載入：更新既有列時 key（row.id）不變、元件不會重掛，
      // 若不解除會讓「儲存／刪除」按鈕持續停在停用（處理中…）狀態。
      setBusy(false);
      onChanged();
    } catch (ex) { setMsg("儲存失敗：" + errText(ex)); setBusy(false); }
  };

  const del = async () => {
    if (row.__new) { onChanged(); return; }
    if (!window.confirm("確定刪除這一筆？")) return;
    setBusy(true);
    try { await db.collection(sec.table).doc(row.id).delete(); onChanged(); }
    catch (ex) { setMsg("刪除失敗：" + errText(ex)); setBusy(false); }
  };

  return (
    <div style={{ background: "var(--night-800)", border: "1px solid " + (row.__new ? "var(--border-aurora)" : "var(--border)"), borderRadius: "var(--radius-lg)", padding: 16, marginBottom: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        {sec.fields.map((f) => {
          const full = f.full || f.t === "textarea" || f.t === "json";
          return (
            <div key={f.k} style={{ gridColumn: full ? "1 / -1" : "auto" }}>
              <label className="ad-lbl">{f.label ? f.label + " · " + f.k : f.k}{f.t === "json" ? " (JSON)" : ""}</label>
              {f.t === "tone" ? (
                <select className="ad-in" value={draft[f.k]} onChange={(e) => set(f.k, e.target.value)}>
                  <option value="">—</option>
                  {TONE_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.t === "select" ? (
                <select className="ad-in" value={draft[f.k]} onChange={(e) => set(f.k, e.target.value)}>
                  <option value="">—</option>
                  {f.opts.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (f.t === "textarea" || f.t === "json") ? (
                <textarea className="ad-in" value={draft[f.k]} onChange={(e) => set(f.k, e.target.value)} />
              ) : (
                <input className="ad-in" type={f.t === "number" ? "number" : "text"} step="any" placeholder={f.ph || ""}
                  value={draft[f.k]} onChange={(e) => set(f.k, e.target.value)} />
              )}
            </div>
          );
        })}
      </div>
      {sec.id === "reading" && <ReadingLinkHint draft={draft} set={set} />}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14 }}>
        <button className="ad-btn primary" onClick={save} disabled={busy}>{busy ? "處理中…" : (row.__new ? "新增" : "儲存")}</button>
        <button className="ad-btn danger" onClick={del} disabled={busy}>{row.__new ? "取消" : "刪除"}</button>
        {msg && <span style={{ color: "var(--danger)", fontSize: 12.5 }}>{msg}</span>}
      </div>
    </div>
  );
}

/* ---------- 區塊編輯器 ---------- */
function SectionEditor({ sec }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [seeding, setSeeding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setErr(""); setNote("");
    try {
      const snap = await db.collection(sec.table).orderBy("sort").get();
      setRows(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())));
    } catch (ex) { setErr("讀取失敗：" + errText(ex)); setRows([]); }
  }, [sec.table]);

  useEffect(() => { setRows(null); load(); }, [load]);

  const addRow = () => {
    const blank = { __new: true };
    const maxSort = (rows || []).reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0);
    sec.fields.forEach((f) => { blank[f.k] = f.t === "number" ? (f.k === "sort" ? maxSort + 1 : (f.blankNull ? "" : 0)) : (f.t === "json" ? "[]" : ""); });
    setRows((r) => [...(r || []), blank]);
  };

  const seed = async () => {
    if (!window.confirm("寫入這個區塊的預設種子資料？")) return;
    setSeeding(true);
    try { await Promise.all((SEED[sec.id] || []).map((r) => db.collection(sec.table).add(r))); await load(); }
    catch (ex) { setErr("種子寫入失敗：" + errText(ex)); }
    setSeeding(false);
  };

  /* 從前台同源的 data/taiex.json（GitHub Actions 定時更新）將 TAIEX 即時值
     同步寫入 aurora_stats，讓後台資料與首頁一致。找不到 TAIEX 列則新增一筆。 */
  const syncTaiex = async () => {
    setSyncing(true); setErr(""); setNote("");
    try {
      const res = await fetch("/AllenI3Aurora/data/taiex.json", { cache: "no-store" });
      if (!res.ok) throw new Error("讀取 data/taiex.json 失敗（HTTP " + res.status + "）");
      const j = await res.json();
      if (!j || j.value == null) throw new Error("data/taiex.json 內容無效");
      const patch = { value: String(j.value), delta: String(j.delta || ""), data: Array.isArray(j.data) ? j.data : [] };
      const target = (rows || []).find((r) => !r.__new && (/TAIEX/i.test(r.label || "") || /TWII/i.test(r.link || "")));
      if (target) {
        await db.collection(sec.table).doc(target.id).update(patch);
      } else {
        const maxSort = (rows || []).reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0);
        await db.collection(sec.table).add({ sort: maxSort + 1, label: "加權指數 TAIEX", unit: "pt", tone: "insight", mode: "finance", link: "https://tw.stock.yahoo.com/quote/%5ETWII", ...patch });
      }
      await load();
      setNote(`已同步 TAIEX：${patch.value}（${patch.delta}${j.asOf ? "，" + j.asOf : ""}）`);
    } catch (ex) { setErr("TAIEX 同步失敗：" + errText(ex)); }
    setSyncing(false);
  };

  /* 首頁「待讀清單」卡片：前台數值固定＝aurora_reading 筆數、點擊捲到「閱讀、啟發、實踐、進擊的艾倫」。
     這裡把 aurora_stats 的待讀清單列同步成相同篇數（value）並清掉舊的 delta／link，後台與首頁一致。 */
  const [readingCount, setReadingCount] = useState(null);
  useEffect(() => {
    if (sec.id !== "stats") return;
    let on = true;
    db.collection("aurora_reading").get().then((q) => { if (on) setReadingCount(q.size); }).catch(() => {});
    return () => { on = false; };
  }, [sec.id, rows]);
  const readingRow = sec.id === "stats" ? (rows || []).find((r) => !r.__new && /待讀|閱讀．啟發/.test(r.label || "")) : null;
  const syncReading = async () => {
    setSyncing(true); setErr(""); setNote("");
    try {
      const n = (await db.collection("aurora_reading").get()).size;
      const patch = { label: "閱讀．啟發．實踐", value: String(n), unit: "篇", delta: "", link: "" };
      if (readingRow) await db.collection(sec.table).doc(readingRow.id).update(patch);
      else {
        const maxSort = (rows || []).reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0);
        await db.collection(sec.table).add({ sort: maxSort + 1, label: "閱讀．啟發．實踐", tone: "insight", mode: "semantic", data: [], ...patch });
      }
      await load();
      setNote(`已同步閱讀．啟發．實踐：${n} 篇`);
    } catch (ex) { setErr("閱讀．啟發．實踐同步失敗：" + errText(ex)); }
    setSyncing(false);
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>{sec.label}</h2>
          <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>{sec.table} · {rows ? rows.length : "…"} 筆</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {sec.id === "stats" && (
            <button className="ad-btn ghost" onClick={syncTaiex} disabled={syncing} title="從證交所即時資料（data/taiex.json）同步加權指數到後台">
              {syncing ? "同步中…" : "↻ 同步 TAIEX 即時值"}
            </button>
          )}
          {sec.id === "stats" && (
            <button className="ad-btn ghost" onClick={syncReading} disabled={syncing} title="把閱讀．啟發．實踐列的數值同步成「閱讀．啟發．實踐」區塊的實際篇數">
              {syncing ? "同步中…" : "↻ 同步閱讀篇數"}
            </button>
          )}
          <button className="ad-btn primary" onClick={addRow}>＋ 新增一筆</button>
        </div>
      </div>
      {sec.id === "reading" && rows && (
        <div style={{ marginBottom: 14, padding: "10px 14px", borderRadius: "var(--radius-md)", background: "var(--night-700)", color: "var(--text-2)", fontSize: 13, lineHeight: 1.6 }}>
          首頁「閱讀．啟發．實踐」卡片顯示本清單筆數（目前 <b style={{ color: "var(--illumination)" }}>{rows.filter((r) => !r.__new).length}</b> 篇），點擊會捲到「閱讀、啟發、實踐、進擊的艾倫」區塊；新增或刪除後首頁自動跟著變。
        </div>
      )}
      {sec.id === "stats" && readingRow && (
        <div style={{ marginBottom: 14, padding: "10px 14px", borderRadius: "var(--radius-md)", background: "var(--night-700)", color: "var(--text-2)", fontSize: 13, lineHeight: 1.6 }}>
          「閱讀．啟發．實踐」列：首頁數值自動＝閱讀．啟發．實踐篇數{readingCount != null ? <>（目前 <b style={{ color: "var(--illumination)" }}>{readingCount}</b> 篇）</> : null}，點擊捲到「閱讀、啟發、實踐、進擊的艾倫」；此列的 value／delta／link 首頁不採用，只沿用 label、unit、tone。
          {(readingCount != null && String(readingRow.value) !== String(readingCount)) || readingRow.label !== "閱讀．啟發．實踐" ? <span style={{ color: "var(--warning, var(--illumination))" }}> 後台這列（{readingRow.label}・{readingRow.value}）與首頁不一致，按「↻ 同步閱讀篇數」會一併更新名稱與篇數。</span> : null}
          <button className="ad-btn ghost" type="button" style={{ marginLeft: 8, padding: "2px 10px", fontSize: 12 }} onClick={() => { location.hash = "#reading"; location.reload(); }}>編輯閱讀．啟發．實踐 →</button>
        </div>
      )}
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {note && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{note}</div>}
      {rows == null ? (
        <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
      ) : rows.length === 0 ? (
        <div style={{ color: "var(--text-3)", padding: 20 }}>
          尚無資料，點「新增一筆」開始，或
          <button className="ad-btn ghost" onClick={seed} disabled={seeding} style={{ marginLeft: 8 }}>{seeding ? "寫入中…" : "載入預設種子資料"}</button>
        </div>
      ) : (
        rows.map((r, i) => <RowCard key={r.id || "new-" + i} sec={sec} row={r} onChanged={load} />)
      )}
    </div>
  );
}

/* ---------- 財富自由指數：計算與更新 ----------
   公式：財富自由指數 = 每月被動收入 ÷ 每月總支出 × 100%（≥100% 即達財富自由）。
   計算結果寫入 aurora_stats 中的財富自由指數文件（value/unit/delta/走勢），
   並保存原始輸入（passiveIncome / expense）以便下次沿用。首頁即讀此值顯示。 */
function WealthPanel() {
  const [loading, setLoading] = useState(true);
  const [docRow, setDocRow] = useState(null);
  const [passive, setPassive] = useState("");
  const [expense, setExpense] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setErr(""); setMsg("");
    try {
      const snap = await db.collection("aurora_stats").get();
      const docs = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
      const row = docs.find(isWealthDoc) || null;
      setDocRow(row);
      if (row) {
        if (row.passiveIncome != null) setPassive(String(row.passiveIncome));
        if (row.expense != null) setExpense(String(row.expense));
      }
    } catch (ex) { setErr("讀取失敗：" + errText(ex)); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const p = Number(passive), e = Number(expense);
  const valid = passive !== "" && expense !== "" && isFinite(p) && isFinite(e) && p >= 0 && e > 0;
  const index = valid ? Math.round((p / e) * 100) : null;
  const free = index != null && index >= 100;

  const save = async () => {
    if (!valid) { setMsg("請輸入有效的每月被動收入，以及大於 0 的每月支出。"); return; }
    setBusy(true); setMsg(""); setErr("");
    try {
      const prevData = Array.isArray(docRow && docRow.data)
        ? docRow.data.filter((n) => isFinite(Number(n))).map(Number) : [];
      const alreadyWealth = /財富自由/.test((docRow && docRow.label) || "");
      const prevIndex = alreadyWealth && isFinite(Number(docRow.value))
        ? Number(docRow.value)
        : (prevData.length ? prevData[prevData.length - 1] : null);
      const data = [...prevData, index].slice(-8);
      let delta = "";
      if (prevIndex != null && isFinite(prevIndex)) {
        const d = index - prevIndex;
        delta = (d >= 0 ? "+" : "-") + Math.abs(d).toFixed(1) + "%"; // 較上次的百分點變化
      }
      const payload = {
        label: WEALTH_LABEL, value: String(index), unit: "%", delta,
        tone: "intelligence", mode: "semantic", data,
        passiveIncome: p, expense: e, updatedAt: new Date().toISOString(),
      };
      if (docRow && docRow.id) {
        await db.collection("aurora_stats").doc(docRow.id).update(payload);
      } else {
        const snap = await db.collection("aurora_stats").get();
        const maxSort = snap.docs.reduce((m, d) => Math.max(m, Number((d.data() || {}).sort) || 0), 0);
        await db.collection("aurora_stats").add(Object.assign({ sort: maxSort + 1, link: "" }, payload));
      }
      setMsg("已更新！前往網站重新整理即可看到最新財富自由指數。");
      await load();
    } catch (ex) { setErr("儲存失敗：" + errText(ex)); }
    setBusy(false);
  };

  const box = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 18, marginBottom: 14 };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>財富自由指數</h2>
        <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>aurora_stats · 計算並更新首頁指數卡</div>
      </div>
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {loading ? (
        <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
      ) : (
        <>
          <div style={box}>
            <p style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.7, margin: "0 0 14px" }}>
              公式：<b style={{ color: "var(--text-1)" }}>財富自由指數 = 每月被動收入 ÷ 每月總支出 × 100%</b>。
              當被動收入足以覆蓋支出（指數 ≥ 100%）即達成財富自由。
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
              <div>
                <label className="ad-lbl">每月被動收入（TWD）</label>
                <input className="ad-in" type="number" step="any" min="0" inputMode="decimal"
                  value={passive} onChange={(ev) => setPassive(ev.target.value)} placeholder="例如 34000" />
              </div>
              <div>
                <label className="ad-lbl">每月總支出（TWD）</label>
                <input className="ad-in" type="number" step="any" min="0" inputMode="decimal"
                  value={expense} onChange={(ev) => setExpense(ev.target.value)} placeholder="例如 50000" />
              </div>
            </div>
          </div>

          <div style={{ ...box, display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
            <span style={{ color: "var(--text-3)", fontSize: 13 }}>計算結果</span>
            <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 40, lineHeight: 1,
              color: free ? "var(--illumination)" : "var(--intelligence)" }}>
              {index == null ? "—" : index}<span style={{ fontSize: 18, marginLeft: 2 }}>%</span>
            </span>
            {index != null && (
              <span style={{ color: free ? "var(--illumination)" : "var(--text-3)", fontSize: 13 }}>
                {free ? "已達財富自由 🎉" : `距財富自由還差 ${100 - index} 個百分點`}
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button className="ad-btn primary" onClick={save} disabled={busy || !valid}>{busy ? "更新中…" : "計算並更新首頁"}</button>
            <button className="ad-btn ghost" onClick={load} disabled={busy}>重新載入</button>
            {msg && <span style={{ color: "var(--illumination)", fontSize: 12.5 }}>{msg}</span>}
          </div>

          <div style={{ color: "var(--text-4)", fontSize: 11.5, marginTop: 16, lineHeight: 1.7 }}>
            目前首頁值：{docRow ? `${docRow.label ?? WEALTH_LABEL} · ${docRow.value ?? "—"}${docRow.unit || ""}` : "尚未建立（將於首次更新時建立）"}。
            每次更新會把新指數加入走勢，並依上次值計算漲跌。
          </div>
        </>
      )}
    </div>
  );
}

/* =====================================================================
   電子報編輯器 — 立即編修內文 / Facebook・Instagram 貼文，檢視成果並一鍵分享
   讀寫同一個 aurora_issues collection，欄位向下相容（歷期報報仍可用）。
   內文以結構化 blocks 儲存，前台 NewsletterIssue.jsx 會據此渲染。
   ===================================================================== */
const NL_NAV = "__newsletter";
const NL_KINDS = ["日報", "週報", "月報", "特刊"];

/* 發布狀態（無 pubStatus 的舊文件視為已發布；前台由 aurora-data.js 依此過濾） */
const PUB_META = {
  draft:     { label: "草稿",   color: "var(--text-3)",       bg: "var(--night-700)" },
  scheduled: { label: "已排程", color: "var(--illumination)", bg: "var(--illumination-soft)" },
  published: { label: "已發布", color: "var(--success)",      bg: "var(--insight-soft)" },
};
const pubStatusOf = (r) => (r && r.pubStatus) || "published";
function PubBadge({ status, small }) {
  const m = PUB_META[status] || PUB_META.published;
  return (
    <span style={{ padding: small ? "2px 9px" : "3px 10px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800,
      background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{m.label}</span>
  );
}
/* datetime-local ↔ ISO（皆以瀏覽器本地時區） */
function isoToLocalInput(iso) {
  const t = Date.parse(iso || "");
  if (!isFinite(t)) return "";
  const d = new Date(t), p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
}
function localInputToIso(v) { const t = Date.parse(v || ""); return isFinite(t) ? new Date(t).toISOString() : ""; }
const fmtLocal = (iso) => { const s = isoToLocalInput(iso); return s ? s.replace("T", " ") : "—"; };

/* 各內文區塊型別與可編欄位（與前台 Block 對應） */
const NL_BLOCKS = {
  rule:    { label: "分隔線／小標", fields: [{ k: "label", t: "text", ph: "例：INSIGHT · 洞察" }] },
  h2:      { label: "段落標題", fields: [{ k: "text", t: "text", ph: "例：一、記憶，是代理的護城河" }] },
  lead:    { label: "內文段落", fields: [{ k: "text", t: "area", ph: "一段內文…" }] },
  callout: { label: "重點框 Callout", fields: [{ k: "tone", t: "tone" }, { k: "title", t: "text", ph: "例：本週智慧 Intelligence" }, { k: "text", t: "area", ph: "重點一句話…" }] },
  quote:   { label: "引言 Quote", fields: [{ k: "text", t: "area", ph: "「一句想被記住的話。」" }] },
  note:    { label: "小字附註", fields: [{ k: "text", t: "area", ph: "※ 免責聲明或資料來源…" }] },
  youtube: { label: "YouTube 影片", fields: [{ k: "url", t: "text", ph: "影片網址或 ID（可用下方選單從頻道挑選）" }, { k: "title", t: "text", ph: "影片標題" }, { k: "text", t: "area", ph: "一句導讀（選填）" }] },
  table:   { label: "行情小表格", fields: [{ k: "head", t: "text", ph: "標的,收盤,漲跌" }, { k: "rows", t: "json", ph: '[["台積電 2330","1,085","+2.4%",true]]' }, { k: "note", t: "text", ph: "※ 台股慣例 紅漲綠跌…" }] },
};

/* 前台公開網址（分享用）；admin 在 /AllenI3Aurora/admin/ 下，origin 相同 */
function nlIssueUrl(issue) {
  return location.origin + "/AllenI3Aurora/?issue=" + encodeURIComponent(issue && issue.no != null ? issue.no : "");
}
async function nlCopy(text, okLabel, setToast) {
  try { await navigator.clipboard.writeText(text); setToast((okLabel || "已複製") + " ✓"); }
  catch (e) { window.prompt("手動複製：", text); }
  setTimeout(() => setToast(""), 2200);
}
function nlFacebookText(issue) {
  const s = issue.social || {};
  return [s.facebook || issue.title || "", nlIssueUrl(issue), s.hashtags || ""].filter(Boolean).join("\n\n");
}
function nlInstagramText(issue) {
  const s = issue.social || {};
  return [s.instagram || issue.title || "", s.hashtags || ""].filter(Boolean).join("\n\n");
}
async function nlShare(issue, setToast) {
  const url = nlIssueUrl(issue);
  const payload = { title: "艾倫報報 · " + (issue.title || ""), text: (issue.social && issue.social.facebook) || issue.subtitle || issue.title || "", url };
  if (navigator.share) {
    try { await navigator.share(payload); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  nlCopy(url, "已複製分享連結", setToast);
}

/* ---------- YouTube 區塊：從頻道同步的影片清單挑選（aurora_youtube/videos，youtube-sync 每日更新） ---------- */
const nlYtId = (s) => { const v = String(s || "").trim(); const m = v.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : (/^[A-Za-z0-9_-]{11}$/.test(v) ? v : ""); };
let nlYtCache = null;
function NlYtPicker({ onPick }) {
  const [vids, setVids] = useState(nlYtCache);
  useEffect(() => {
    if (nlYtCache) return;
    db.collection("aurora_youtube").doc("videos").get()
      .then((d) => { nlYtCache = ((d.exists && d.data().items) || []).filter((v) => v.privacy === "public" || v.publishAt); setVids(nlYtCache); })
      .catch(() => setVids([]));
  }, []);
  if (!vids) return <div style={{ color: "var(--text-4)", fontSize: 12, marginBottom: 8 }}>載入頻道影片…</div>;
  if (!vids.length) return <div style={{ color: "var(--text-4)", fontSize: 12, marginBottom: 8 }}>尚無同步的頻道影片（youtube-sync 執行後出現），可直接貼網址。</div>;
  return (
    <select className="ad-in" style={{ marginBottom: 8 }} value="" onChange={(e) => { const v = vids.find((x) => x.id === e.target.value); if (v) onPick(v); }}>
      <option value="">從頻道挑選影片…（{vids.length} 支）</option>
      {vids.map((v) => <option key={v.id} value={v.id}>{(v.publishedAt || "").slice(0, 10)} · {v.isShort ? "[Shorts] " : ""}{v.privacy !== "public" ? "[排程] " : ""}{v.title}</option>)}
    </select>
  );
}

/* ---------- 內文區塊編輯（單塊） ---------- */
function BlockRow({ block, idx, total, onChange, onMove, onDel }) {
  const def = NL_BLOCKS[block.t] || NL_BLOCKS.lead;
  const set = (k, v) => onChange({ ...block, [k]: v });
  return (
    <div style={{ background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", padding: 12, marginBottom: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
        <select className="ad-in" style={{ width: "auto", flex: "0 0 auto", padding: "6px 10px" }} value={block.t}
          onChange={(e) => onChange({ t: e.target.value })}>
          {Object.keys(NL_BLOCKS).map((k) => <option key={k} value={k}>{NL_BLOCKS[k].label}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        <button className="ad-btn ghost" style={{ padding: "5px 9px" }} disabled={idx === 0} onClick={() => onMove(idx, -1)} title="上移">↑</button>
        <button className="ad-btn ghost" style={{ padding: "5px 9px" }} disabled={idx === total - 1} onClick={() => onMove(idx, 1)} title="下移">↓</button>
        <button className="ad-btn danger" style={{ padding: "5px 9px" }} onClick={() => onDel(idx)} title="刪除">✕</button>
      </div>
      {block.t === "youtube" ? <NlYtPicker onPick={(v) => onChange({ ...block, url: v.url, title: block.title || v.title, videoId: v.id })} /> : null}
      <div style={{ display: "grid", gap: 8 }}>
        {def.fields.map((f) => {
          const val = block[f.k];
          const strVal = f.t === "json" ? (typeof val === "string" ? val : JSON.stringify(val || [])) : (val == null ? "" : val);
          if (f.t === "tone") {
            return (
              <div key={f.k}>
                <label className="ad-lbl">{f.k}</label>
                <select className="ad-in" value={strVal} onChange={(e) => set(f.k, e.target.value)}>
                  <option value="">—</option>
                  {TONE_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
            );
          }
          if (f.t === "area" || f.t === "json") {
            return (
              <div key={f.k}>
                <label className="ad-lbl">{f.k}{f.t === "json" ? " (JSON)" : ""}</label>
                <textarea className="ad-in" placeholder={f.ph || ""} value={strVal}
                  onChange={(e) => set(f.k, f.t === "json" ? tryJson(e.target.value) : e.target.value)} />
              </div>
            );
          }
          return (
            <div key={f.k}>
              <label className="ad-lbl">{f.k}</label>
              <input className="ad-in" placeholder={f.ph || ""} value={strVal} onChange={(e) => set(f.k, e.target.value)} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
/* table.rows 允許使用者暫時輸入非法 JSON（保留原字串直到合法） */
function tryJson(s) { try { return JSON.parse(s); } catch { return s; } }
function normHead(h) {
  if (Array.isArray(h)) return h;
  return String(h || "").split(",").map((x) => x.trim()).filter(Boolean);
}

/* ---------- 檢視成果（前台版型的忠實預覽） ---------- */
function NLPreview({ issue }) {
  const noText = issue.no != null && issue.no !== "" ? ("第 " + issue.no + " 期") : "";
  const badge = (txt, solid) => (
    <span style={{ padding: "4px 10px", borderRadius: "var(--radius-pill)", fontSize: 12, fontWeight: 800, fontFamily: "var(--font-display)",
      background: solid ? "var(--insight)" : "var(--night-700)", color: solid ? "var(--text-on-accent)" : "var(--text-2)", border: "1px solid var(--border)" }}>{txt}</span>
  );
  const toneColor = { insight: "var(--insight)", intelligence: "var(--intelligence)", illumination: "var(--illumination)", neutral: "var(--text-3)" };
  const renderBlock = (b, i) => {
    if (!b || !b.t) return null;
    if (b.t === "rule") return <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, margin: "28px 0 20px", color: "var(--text-3)", fontSize: 12, letterSpacing: ".12em", fontWeight: 700 }}><span style={{ flex: 1, height: 1, background: "var(--border)" }} />{b.label || ""}<span style={{ flex: 1, height: 1, background: "var(--border)" }} /></div>;
    if (b.t === "h2") return <h2 key={i} style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 24, color: "var(--text-1)", margin: "0 0 14px" }}>{b.text}</h2>;
    if (b.t === "lead") return <p key={i} style={{ color: "var(--text-2)", fontSize: 16, lineHeight: 1.72, margin: "0 0 14px", whiteSpace: "pre-wrap" }}>{b.text}</p>;
    if (b.t === "callout") return (
      <div key={i} style={{ borderRadius: "var(--radius-lg)", padding: 16, margin: "0 0 16px", background: "var(--night-800)", borderLeft: "3px solid " + (toneColor[b.tone] || toneColor.intelligence), border: "1px solid var(--border)" }}>
        {b.title ? <div style={{ fontWeight: 800, color: "var(--text-1)", marginBottom: 6, fontFamily: "var(--font-display)" }}>{b.title}</div> : null}
        <div style={{ color: "var(--text-2)", lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{b.text}</div>
      </div>
    );
    if (b.t === "quote") return <blockquote key={i} style={{ margin: "24px 0", padding: "4px 0 4px 22px", borderLeft: "3px solid var(--illumination)", fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, lineHeight: 1.45, color: "var(--text-1)", whiteSpace: "pre-wrap" }}>{b.text}</blockquote>;
    if (b.t === "note") return <div key={i} style={{ fontSize: 12.5, color: "var(--text-4)", marginBottom: 24, whiteSpace: "pre-wrap" }}>{b.text}</div>;
    if (b.t === "youtube") {
      const id = nlYtId(b.url || b.videoId);
      if (!id) return <div key={i} style={{ color: "var(--danger)", fontSize: 12.5, margin: "0 0 16px" }}>YouTube 區塊：影片網址無效</div>;
      return (
        <figure key={i} style={{ margin: "20px 0 24px" }}>
          <div style={{ aspectRatio: "16/9", borderRadius: "var(--radius-lg)", overflow: "hidden", border: "1px solid var(--border)", background: "#000" }}>
            <iframe title={b.title || "YouTube"} src={"https://www.youtube-nocookie.com/embed/" + id} style={{ width: "100%", height: "100%", border: 0 }} allowFullScreen loading="lazy" />
          </div>
          {(b.title || b.text) ? <figcaption style={{ marginTop: 10 }}>{b.title ? <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 16 }}>{b.title}</div> : null}{b.text ? <div style={{ color: "var(--text-3)", fontSize: 14, whiteSpace: "pre-wrap", marginTop: 4 }}>{b.text}</div> : null}</figcaption> : null}
        </figure>
      );
    }
    if (b.t === "table") {
      const head = normHead(b.head); const rows = Array.isArray(b.rows) ? b.rows : [];
      return (
        <div key={i} style={{ margin: "16px 0 24px" }}>
          <div style={{ border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", overflow: "hidden" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", padding: "12px 18px", background: "var(--night-850)", borderBottom: "1px solid var(--border)", fontSize: 12.5, color: "var(--text-3)", fontWeight: 700 }}>
              <span>{head[0] || "標的"}</span><span style={{ textAlign: "right" }}>{head[1] || "收盤"}</span><span style={{ textAlign: "right" }}>{head[2] || "漲跌"}</span>
            </div>
            {rows.map((r, j) => (
              <div key={j} style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", padding: "14px 18px", borderBottom: j < rows.length - 1 ? "1px solid var(--border-subtle)" : "none", alignItems: "center" }}>
                <span style={{ color: "var(--text-1)", fontWeight: 700 }}>{r[0]}</span>
                <span style={{ textAlign: "right", fontFamily: "var(--font-mono)", color: "var(--text-2)" }}>{r[1]}</span>
                <span style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700, color: r[3] ? "var(--finance-up)" : "var(--finance-down)" }}>{r[2]}</span>
              </div>
            ))}
          </div>
          {b.note ? <div style={{ fontSize: 12.5, color: "var(--text-4)", marginTop: 10 }}>{b.note}</div> : null}
        </div>
      );
    }
    return null;
  };
  return (
    <div style={{ maxWidth: 640, margin: "0 auto" }}>
      <div style={{ textAlign: "center", marginBottom: 28 }}>
        <div style={{ display: "flex", justifyContent: "center", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {issue.kind ? badge(issue.kind, true) : null}
          {noText ? badge(noText) : null}
          {issue.date ? badge(issue.date) : null}
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 32, lineHeight: 1.12, color: "var(--text-1)", margin: 0 }}>{issue.title || "（尚未輸入標題）"}</h1>
        <div style={{ marginTop: 14, color: "var(--text-3)", fontSize: 13 }}>{issue.author || "Allen Chen 主編"}{issue.readMinutes ? " · 閱讀約 " + issue.readMinutes + " 分鐘" : ""}</div>
      </div>
      {issue.cover ? (
        <div style={{ borderRadius: "var(--radius-xl)", overflow: "hidden", border: "1px solid var(--border)", marginBottom: 20, position: "relative" }}>
          <img src={issue.cover} alt="cover" style={{ width: "100%", height: 260, objectFit: "cover", display: "block" }} onError={(e) => { e.target.style.display = "none"; }} />
        </div>
      ) : null}
      {issue.subtitle ? <p style={{ color: "var(--text-3)", fontSize: 18, lineHeight: 1.6, margin: "0 0 24px" }}>{issue.subtitle}</p> : null}
      {(issue.blocks || []).map(renderBlock)}
    </div>
  );
}

/* ---------- 週報＝透過 PilotOne 發布的艾倫極光週報（2026-12-02） ----------
   各期讀同源 data/weekly.json（PilotOne 主題 weekly 送審包 → update-weekly.mjs），審核狀態讀
   aurora_social_posts/cs_weekly_<送審資料夾>；aurora_issues 裡手動建立的舊週報前台不再列出，
   後台收在「舊版手動週報」供檢視／刪除。純函式，測試 scripts/weekly/site.test.mjs 直接取這一段執行。 */
/* nl-weekly:start */
function nlWeeklyRows(data) {
  const hist = data && Array.isArray(data.history) ? data.history : [];
  const ymd = (v) => /^\d{8}$/.test(String(v || ""));
  return hist.filter((it) => it && ymd(it.runDate) && it.headline)
    .map((it) => {
      const folder = ymd(it.folder) ? String(it.folder) : String(it.runDate);
      return {
        runDate: String(it.runDate), no: it.no, date: it.date || "", theme: it.theme || "", headline: String(it.headline),
        range: it.rangeShort || it.range || "", cards: Array.isArray(it.cards) ? it.cards.length : 0,
        folder, postId: "cs_weekly_" + folder, link: "/AllenI3Aurora/weekly.html?wk=" + it.runDate,
      };
    })
    .sort((a, b) => b.runDate.localeCompare(a.runDate));
}
/* 月報比照週報（2026-12-04）：各期讀同源 data/monthly.json（PilotOne 主題 monthly 送審包 → update-monthly.mjs），
   審核狀態讀 aurora_social_posts/cs_monthly_<送審資料夾>；aurora_issues 的舊手動月報收在「舊版手動月報」。 */
function nlMonthlyRows(data) {
  const hist = data && Array.isArray(data.history) ? data.history : [];
  const ymd = (v) => /^\d{8}$/.test(String(v || ""));
  return hist.filter((it) => it && /^\d{6}$/.test(String(it.month || "")) && it.headline)
    .map((it) => {
      const folder = ymd(it.folder) ? String(it.folder) : (ymd(it.runDate) ? String(it.runDate) : "");
      const st = it.stats || {};
      return {
        month: String(it.month), no: it.no, label: it.label || "", date: it.date || "", headline: String(it.headline),
        range: it.range || "", trends: Array.isArray(it.trends) ? it.trends.length : 0, items: Number(st.items) || 0,
        weeklies: Array.isArray(it.weeklies) ? it.weeklies.length : 0, cards: Array.isArray(it.cards) ? it.cards.length : 0,
        folder, postId: folder ? "cs_monthly_" + folder : "", link: "/AllenI3Aurora/monthly.html?m=" + it.month,
      };
    })
    .sort((a, b) => b.month.localeCompare(a.month));
}
function nlSplitIssues(list) {
  const all = Array.isArray(list) ? list : [];
  const p1 = (r) => r.kind === "週報" || r.kind === "月報";
  return { rows: all.filter((r) => !p1(r)), legacyWeekly: all.filter((r) => r.kind === "週報"), legacyMonthly: all.filter((r) => r.kind === "月報") };
}
/* PilotOne 貼文是否已發布（FB／IG／Threads 任一平台）；月報信件自動寄送以此為準 */
function nlPostPublished(post) {
  return !!post && ["fb", "ig", "th"].some((ch) => post[ch] && post[ch].enabled !== false && post[ch].state === "published");
}
/* nl-weekly:end */

/* ---------- 電子報主面板 ---------- */
function blankIssue(maxSort, kind) {
  return { __new: true, sort: (maxSort || 0) + 1, no: "", kind: kind && kind !== "週報" && kind !== "月報" ? kind : "特刊", date: "", tone: "insight",
    title: "", subtitle: "", cover: "", coverCaption: "", author: "Allen Chen 主編", readMinutes: "", items: 0,
    blocks: [], social: { facebook: "", instagram: "", hashtags: "" },
    pubStatus: "draft", publishAt: "", publishedAt: "" }; // 新內容一律從草稿開始
}
/* nl-pilotone:start */
/* 電子報「日報」分頁：併入透過 PilotOne 發布的日報（aurora_social_posts 內已發布的今日關注動態主題）。
   主題與前台本期報報日報分頁（data/focus.json 八則）一致；純函式，測試 scripts/admin-daily.test.mjs。 */
const NL_P1_DAILY = {
  "tsm-prebrief": "台股盤前速報", heatmap: "台股熱力圖", industryflow: "產業資金動能", "ma-breakout": "台股均線多頭突破", stockradar: "台股選股雷達",
  dailypick: "每日來一股", daily: "艾倫極光日報", noon: "艾倫極光午報",
};
const NL_P1_CH = [["fb", "Facebook"], ["ig", "Instagram"], ["th", "Threads"]];
function pilotOneDaily(posts) {
  const safe = (u) => (/^https:\/\//.test(String(u || "")) ? String(u) : "");
  const out = [];
  for (const r of Array.isArray(posts) ? posts : []) {
    if (!r || !r.source) continue;
    const topic = String(r.source.topic || "");
    const label = NL_P1_DAILY[topic];
    if (!label) continue;
    const channels = [];
    for (const [ch, name] of NL_P1_CH) {
      const c = r[ch];
      if (!c || c.enabled === false || c.state !== "published") continue;
      const url = safe(c.permalink) || (ch === "fb" && /^\w+$/.test(String(c.postId || "")) ? "https://www.facebook.com/" + c.postId : "");
      channels.push({ ch, label: name, url, publishedAt: String(c.publishedAt || "") });
    }
    if (!channels.length) continue;   // 草稿／待審／已排程未送出都不算「已發布」
    const m = /(\d{4})-?(\d{2})-?(\d{2})/.exec(String(r.source.date || "")) || /_(\d{4})(\d{2})(\d{2})$/.exec(String(r.id || ""));
    const date = m ? m[1] + "." + m[2] + "." + m[3] : "";
    const publishedAt = channels.map((c) => c.publishedAt).filter(Boolean).sort()[0] || "";
    const body = String((r.fb && r.fb.caption) || (r.hub && r.hub.body) || "");
    const text = (body.split(/\n/).map((x) => x.trim()).filter(Boolean).find((x) => x !== String(r.title || "").trim()) || "").slice(0, 120);
    out.push({ id: String(r.id || ""), topic, label, date, title: String(r.title || label), text, channels, publishedAt });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.publishedAt.localeCompare(a.publishedAt));
}
/* nl-pilotone:end */
function NewsletterPanel() {
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(null);       // 目前編輯的 draft
  const [tab, setTab] = useState("content");   // content | social | preview
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [kindFilter, setKindFilter] = useState("全部");
  const [pubAt, setPubAt] = useState(""); // 發布分頁的 datetime-local 值
  const [weekly, setWeekly] = useState(null);     // PilotOne 週報各期（data/weekly.json）；null＝載入中
  const [wkPosts, setWkPosts] = useState({});     // postId → aurora_social_posts 文件（審核／發布狀態）
  const [monthly, setMonthly] = useState(null);   // PilotOne 月報各期（data/monthly.json）；null＝載入中
  const [showLegacy, setShowLegacy] = useState(false);
  const [p1, setP1] = useState(null);     // 透過 PilotOne 發布的日報（null＝載入中）
  const [p1Err, setP1Err] = useState("");
  const [p1More, setP1More] = useState(false);

  const load = useCallback(async () => {
    setErr("");
    try {
      const snap = await db.collection("aurora_issues").orderBy("sort").get();
      setList(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())));
    } catch (ex) { setErr("讀取失敗：" + errText(ex)); setList([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let alive = true;
    fetch("/AllenI3Aurora/data/weekly.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { if (alive) setWeekly(nlWeeklyRows(d)); });
    fetch("/AllenI3Aurora/data/monthly.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { if (alive) setMonthly(nlMonthlyRows(d)); });
    return () => { alive = false; };
  }, []);
  /* PilotOne 已發布的日報：與中控台同一份佇列，唯讀；讀不到不影響電子報列表 */
  useEffect(() => {
    let dead = false;
    const show = () => {
      const posts = socStore.peek({ all: true });
      if (dead || !posts) return;
      setP1(pilotOneDaily(posts));
      const wk = {}; for (const r of posts) if (/^cs_(weekly|monthly)_\d{8}$/.test(r.id)) wk[r.id] = r;   // 週報／月報各期的 PilotOne 審核狀態
      setWkPosts(wk);
    };
    (async () => {
      const user = (auth.currentUser && auth.currentUser.uid) || "";
      try {
        await socStore.hydrate(user); show();
        await socStore.sync({ user, days: SOC_SYNC_DAYS }); show();
        // 更早的日報：每台裝置只整包讀一次，之後都在快取裡
        if (!dead && !socStore.covers({ all: true })) { await socStore.sync({ user, all: true }); show(); }
      } catch (ex) { if (!dead) { setP1((x) => x || []); setP1Err("PilotOne 發布紀錄讀取失敗：" + errText(ex)); } }
    })();
    return () => { dead = true; };
  }, []);

  const maxSort = (list || []).reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0);

  const openIssue = (r) => {
    setSel({
      id: r.id, sort: r.sort ?? 0, no: r.no ?? "", kind: r.kind || "週報", tone: r.tone || "insight",
      date: r.date || "", title: r.title || "", subtitle: r.subtitle || "", cover: r.cover || "",
      coverCaption: r.coverCaption || "", author: r.author || "Allen Chen 主編",
      readMinutes: r.readMinutes ?? "", items: r.items ?? 0,
      blocks: Array.isArray(r.blocks) ? JSON.parse(JSON.stringify(r.blocks)) : [],
      social: { facebook: (r.social && r.social.facebook) || "", instagram: (r.social && r.social.instagram) || "", hashtags: (r.social && r.social.hashtags) || "" },
      pubStatus: pubStatusOf(r), publishAt: r.publishAt || "", publishedAt: r.publishedAt || "",
    });
    setPubAt(isoToLocalInput(r.publishAt));
    setTab("content");
  };
  const newIssue = () => { setSel(blankIssue(maxSort, NL_KINDS.includes(kindFilter) ? kindFilter : "")); setPubAt(""); setTab("content"); };
  const setF = (k, v) => setSel((s) => ({ ...s, [k]: v }));
  const setSocial = (k, v) => setSel((s) => ({ ...s, social: { ...s.social, [k]: v } }));

  const addBlock = () => setSel((s) => ({ ...s, blocks: [...(s.blocks || []), { t: "lead", text: "" }] }));
  const changeBlock = (i, nb) => setSel((s) => { const b = [...s.blocks]; b[i] = nb; return { ...s, blocks: b }; });
  const moveBlock = (i, d) => setSel((s) => { const b = [...s.blocks]; const j = i + d; if (j < 0 || j >= b.length) return s; const t = b[i]; b[i] = b[j]; b[j] = t; return { ...s, blocks: b }; });
  const delBlock = (i) => setSel((s) => ({ ...s, blocks: s.blocks.filter((_, x) => x !== i) }));

  /* 儲存；extra 供發布動作覆寫發布欄位，doneMsg 客製完成訊息 */
  const save = async (extra, doneMsg) => {
    if (!sel) return false;
    setBusy(true); setErr("");
    // table.rows 若仍是字串（未成合法 JSON）則擋下
    for (const b of sel.blocks || []) {
      if (b.t === "table" && b.rows != null && !Array.isArray(b.rows)) {
        setErr("有一個「行情小表格」的 rows 不是合法 JSON，請修正後再儲存。"); setBusy(false); setTab("content"); return false;
      }
    }
    const pub = { pubStatus: sel.pubStatus || "published", publishAt: sel.publishAt || "", publishedAt: sel.publishedAt || "", ...(extra || {}) };
    const payload = {
      sort: Number(sel.sort) || 0, no: sel.no, kind: sel.kind, tone: sel.tone, date: sel.date,
      title: sel.title, subtitle: sel.subtitle, cover: sel.cover, coverCaption: sel.coverCaption,
      author: sel.author, readMinutes: sel.readMinutes === "" ? null : Number(sel.readMinutes),
      items: Number(sel.items) || 0,
      blocks: (sel.blocks || []).map((b) => b.t === "table" ? { ...b, head: normHead(b.head) } : b),
      social: { facebook: sel.social.facebook || "", instagram: sel.social.instagram || "", hashtags: sel.social.hashtags || "" },
      ...pub,
      updatedAt: new Date().toISOString(),
    };
    try {
      if (sel.__new) { const ref = await db.collection("aurora_issues").add(payload); setSel((s) => ({ ...s, __new: false, id: ref.id, ...pub })); }
      else { await db.collection("aurora_issues").doc(sel.id).update(payload); setSel((s) => ({ ...s, ...pub })); }
      await load();
      setToast(doneMsg || "已儲存 ✓ 前台重新整理即可看到最新內容"); setTimeout(() => setToast(""), 3600);
      setBusy(false); return true;
    } catch (ex) { setErr("儲存失敗：" + errText(ex)); setBusy(false); return false; }
  };

  /* 發布動作（皆會連同目前編輯內容一併儲存） */
  const publishNow = async () => {
    if (!window.confirm("確認發布「" + (sel.title || "第 " + sel.no + " 期") + "」？發布後前台立即可見。")) return;
    await save({ pubStatus: "published", publishedAt: new Date().toISOString(), publishAt: "" }, "已發布 ✓ 前台重新整理即可看到本期內容");
  };
  const schedulePublish = async (localVal) => {
    const iso = localInputToIso(localVal);
    if (!iso) { setErr("請先選擇預計發布時間。"); return; }
    if (Date.parse(iso) <= Date.now()) { setErr("預計發布時間需晚於現在；若要立即發布請按「確認發布」。"); return; }
    await save({ pubStatus: "scheduled", publishAt: iso, publishedAt: "" }, "已排程 ✓ 前台將於 " + fmtLocal(iso) + " 起自動顯示本期");
  };
  const revertDraft = async () => {
    if (!window.confirm("將本期退回草稿？前台將不再顯示。")) return;
    await save({ pubStatus: "draft", publishAt: "" }, "已退回草稿，前台不再顯示本期");
  };
  /* 先儲存本期，再以 FB 貼文內文建立 aurora_social_posts 草稿，到「社群發文」審核排程 */
  const queueSocial = async () => {
    if (!sel.social.facebook && !sel.title) { setErr("請先填寫 Facebook 貼文內文或本期標題。"); return; }
    if (!(await save(null, "已儲存"))) return;
    try {
      await socCreateFromIssue(sel);
      setToast("已建立社群貼文草稿 ✓ 請到左側「PilotOne 審核」審核並排程"); setTimeout(() => setToast(""), 4200);
    } catch (ex) { setErr("建立社群草稿失敗：" + errText(ex)); }
  };
  const removeIssue = async () => {
    if (!sel || sel.__new) { setSel(null); return; }
    if (!window.confirm("確定刪除整期電子報「" + (sel.title || sel.no) + "」？")) return;
    setBusy(true);
    try { await db.collection("aurora_issues").doc(sel.id).delete(); setSel(null); await load(); }
    catch (ex) { setErr("刪除失敗：" + errText(ex)); }
    setBusy(false);
  };

  const box = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16, marginBottom: 14 };
  const tabBtn = (id, label) => (
    <button className={"ad-btn" + (tab === id ? " primary" : " ghost")} onClick={() => setTab(id)} style={{ padding: "8px 14px" }}>{label}</button>
  );

  /* --- 列表視圖（未選任何一期） --- */
  if (!sel) {
    const { rows, legacyWeekly, legacyMonthly } = nlSplitIssues(list);
    const wkRows = weekly || [];
    const moRows = monthly || [];
    const showWk = kindFilter === "全部" || kindFilter === "週報";
    const showMo = kindFilter === "全部" || kindFilter === "月報";
    const p1Kind = kindFilter === "週報" || kindFilter === "月報";
    const legacy = kindFilter === "週報" ? legacyWeekly : kindFilter === "月報" ? legacyMonthly : [];
    const pill = { padding: "2px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800 };
    const issueCard = (r) => {
      const st = pubStatusOf(r);
      return (
        <button key={r.id} onClick={() => openIssue(r)} style={{ textAlign: "left", cursor: "pointer", background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
            <span style={{ ...pill, background: "var(--night-700)", color: "var(--text-2)" }}>{r.kind || "—"}</span>
            <PubBadge status={st} small />
            {st === "scheduled" ? <span style={{ color: "var(--illumination)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>⏰ {fmtLocal(r.publishAt)}</span> : null}
            <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>第 {r.no ?? "—"} 期 · {r.date || "—"}</span>
            {Array.isArray(r.blocks) && r.blocks.length ? <span style={{ color: "var(--success)", fontSize: 11.5 }}>● 已編內文（{r.blocks.length} 塊）</span> : <span style={{ color: "var(--text-4)", fontSize: 11.5 }}>○ 尚未編內文</span>}
            {r.social && (r.social.facebook || r.social.instagram) ? <span style={{ color: "var(--intelligence)", fontSize: 11.5 }}>◆ 已備社群貼文</span> : null}
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 16 }}>{r.title || "（未命名）"}</div>
        </button>
      );
    };
    const weeklyCard = (w) => {
      const post = wkPosts[w.postId];
      const m = post ? (socIsRejected(post) ? { label: "已退回", color: "var(--danger)", bg: "var(--night-700)" } : (SOC_FB_META[socFbState(post)] || SOC_FB_META.draft)) : null;
      return (
        <div key={w.runDate} style={{ background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
            <span style={{ ...pill, background: "var(--night-700)", color: "var(--text-2)" }}>週報</span>
            <span style={{ ...pill, background: "var(--brand-soft)", color: "var(--text-1)", border: "1px solid var(--border-aurora)" }}>PilotOne</span>
            {m ? <span style={{ ...pill, background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{m.label}</span> : null}
            <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>第 {w.no} 週 · {w.date}</span>
            <span style={{ color: "var(--text-4)", fontSize: 11.5 }}>主題：{w.theme || "—"}{w.range ? "・" + w.range + " 日報精選" : ""}{w.cards ? "・圖卡 " + w.cards + " 張" : ""}</span>
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 16, marginBottom: 10 }}>{w.headline}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a className="ad-btn ghost" href={w.link} target="_blank" rel="noopener" style={{ padding: "6px 12px", fontSize: 12.5, textDecoration: "none" }}>閱讀全文 ↗</a>
            <a className="ad-btn ghost" href={PILOTONE.url + "#review"} target="_blank" rel="noopener" style={{ padding: "6px 12px", fontSize: 12.5, textDecoration: "none" }}>到 PilotOne 審核／發布 ↗</a>
          </div>
        </div>
      );
    };
    const monthlyCard = (w) => {
      const post = wkPosts[w.postId];
      const m = post ? (socIsRejected(post) ? { label: "已退回", color: "var(--danger)", bg: "var(--night-700)" }
        : nlPostPublished(post) ? SOC_FB_META.published : (SOC_FB_META[socFbState(post)] || SOC_FB_META.draft)) : null;
      return (
        <div key={w.month} style={{ background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
            <span style={{ ...pill, background: "var(--night-700)", color: "var(--text-2)" }}>月報</span>
            <span style={{ ...pill, background: "var(--brand-soft)", color: "var(--text-1)", border: "1px solid var(--border-aurora)" }}>PilotOne</span>
            {m ? <span style={{ ...pill, background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{m.label}</span> : null}
            <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>第 {w.no} 期 · {w.label || w.month} · {w.date}</span>
            <span style={{ color: "var(--text-4)", fontSize: 11.5 }}>{w.range ? w.range + " 彙整" : "月度彙整"}{w.trends ? "・趨勢 " + w.trends + " 個" : ""}{w.items ? "・新聞 " + w.items + " 則" : ""}{w.weeklies ? "・週報 " + w.weeklies + " 期" : ""}{w.cards ? "・圖卡 " + w.cards + " 張" : ""}</span>
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 16, marginBottom: 10 }}>{w.headline}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a className="ad-btn ghost" href={w.link} target="_blank" rel="noopener" style={{ padding: "6px 12px", fontSize: 12.5, textDecoration: "none" }}>閱讀全文 ↗</a>
            <a className="ad-btn ghost" href={PILOTONE.url + "#review"} target="_blank" rel="noopener" style={{ padding: "6px 12px", fontSize: 12.5, textDecoration: "none" }}>到 PilotOne 審核／發布 ↗</a>
          </div>
        </div>
      );
    };
    return (
      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>電子報</h2>
            <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>aurora_issues · {list ? rows.length : "…"} 期 ＋ PilotOne 週報 {weekly ? wkRows.length : "…"} 期、月報 {monthly ? moRows.length : "…"} 期 · 立即編修內文與社群貼文</div>
          </div>
          <button className="ad-btn primary" onClick={newIssue}>＋ 新增一期電子報</button>
        </div>
        {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {["全部", ...NL_KINDS].map((k) => (
            <button key={k} className="ad-btn ghost" onClick={() => setKindFilter(k)}
              style={{ padding: "6px 12px", fontSize: 12.5,
                borderColor: kindFilter === k ? "var(--border-aurora)" : "var(--border)",
                background: kindFilter === k ? "var(--brand-soft)" : "transparent",
                color: kindFilter === k ? "var(--text-1)" : "var(--text-4)" }}>
              {k}{k !== "全部" ? `（${k === "週報" ? wkRows.length : k === "月報" ? moRows.length : rows.filter((r) => r.kind === k).length + (k === "日報" ? (p1 || []).length : 0)}）` : ""}
            </button>
          ))}
        </div>
        {list == null ? <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div> : (
          <div style={{ display: "grid", gap: 10 }}>
            {kindFilter === "週報" ? (
              <div style={{ color: "var(--text-3)", fontSize: 12.5, lineHeight: 1.7 }}>
                週報各期＝透過 <b style={{ color: "var(--text-1)" }}>PilotOne</b> 發布的「艾倫極光週報」：每週日產出送審包，核准後發布到 FB／IG／Threads，前台 weekly.html 與歷期彙整同步顯示。
              </div>
            ) : null}
            {showWk ? (weekly == null ? <div style={{ color: "var(--text-3)", padding: 12 }}>週報載入中…</div>
              : wkRows.length === 0 ? (kindFilter === "週報" ? <div style={{ color: "var(--text-3)", padding: 12 }}>尚無透過 PilotOne 發布的週報；下一期於週日 08:00 產出。</div> : null)
              : wkRows.map(weeklyCard)) : null}
            {kindFilter === "月報" ? (
              <div style={{ color: "var(--text-3)", fontSize: 12.5, lineHeight: 1.7 }}>
                月報各期＝透過 <b style={{ color: "var(--text-1)" }}>PilotOne</b> 發布的「艾倫極光月報」：每月 1 日產出送審包，核准後發布到 FB／IG／Threads 並自動寄給訂月報的讀者，前台 monthly.html 與歷期彙整同步顯示。
              </div>
            ) : null}
            {showMo ? (monthly == null ? <div style={{ color: "var(--text-3)", padding: 12 }}>月報載入中…</div>
              : moRows.length === 0 ? (kindFilter === "月報" ? <div style={{ color: "var(--text-3)", padding: 12 }}>尚無透過 PilotOne 發布的月報；下一期於每月 1 日 07:00 產出。</div> : null)
              : moRows.map(monthlyCard)) : null}
            {!p1Kind ? rows.filter((r) => kindFilter === "全部" || r.kind === kindFilter).map(issueCard) : null}
            {kindFilter === "全部" && rows.length === 0 && wkRows.length === 0 && moRows.length === 0 ? <div style={{ color: "var(--text-3)", padding: 20 }}>尚無電子報，點右上角「新增一期電子報」開始。</div> : null}
            {p1Kind && legacy.length ? (
              <div style={{ marginTop: 6 }}>
                <button className="ad-btn ghost" onClick={() => setShowLegacy((v) => !v)} style={{ padding: "6px 12px", fontSize: 12.5 }}>
                  {showLegacy ? "▾" : "▸"} 舊版手動{kindFilter}（{legacy.length}）· 前台已不顯示
                </button>
                {showLegacy ? <div style={{ display: "grid", gap: 10, marginTop: 10, opacity: 0.8 }}>{legacy.map(issueCard)}</div> : null}
              </div>
            ) : null}
          </div>
        )}
        {kindFilter === "日報" ? (
          <div style={{ marginTop: 22 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
              <h3 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 16, margin: 0 }}>透過 PilotOne 發布的日報</h3>
              <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>aurora_social_posts · {p1 ? p1.length : "…"} 則 · 發布後自動列入</span>
            </div>
            {p1Err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{p1Err}</div>}
            {p1 == null ? <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
              : p1.length === 0 ? (p1Err ? null : <div style={{ color: "var(--text-3)", padding: 20 }}>尚無透過 PilotOne 發布的日報。</div>)
              : (
                <div style={{ display: "grid", gap: 10 }}>
                  {(p1More ? p1 : p1.slice(0, 12)).map((r) => (
                    <div key={r.id} style={{ background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
                        <span style={{ padding: "2px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800, background: "var(--night-700)", color: "var(--text-2)" }}>{r.label}</span>
                        <PubBadge status="published" small />
                        <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{r.date || "—"}{r.publishedAt ? " · 發布 " + fmtLocal(r.publishedAt) : ""}</span>
                      </div>
                      <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 16 }}>{r.title}</div>
                      {r.text ? <div style={{ color: "var(--text-3)", fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>{r.text}</div> : null}
                      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                        {r.channels.map((c) => c.url
                          ? <a key={c.ch} href={c.url} target="_blank" rel="noopener" className="ad-btn ghost" style={{ padding: "5px 11px", fontSize: 12, textDecoration: "none" }}>{c.label} ↗</a>
                          : <span key={c.ch} className="ad-btn ghost" style={{ padding: "5px 11px", fontSize: 12, color: "var(--text-4)", cursor: "default" }}>{c.label} 已發布</span>)}
                      </div>
                    </div>
                  ))}
                  {!p1More && p1.length > 12 ? <button className="ad-btn ghost" onClick={() => setP1More(true)}>顯示全部 {p1.length} 則</button> : null}
                </div>
              )}
          </div>
        ) : null}
      </div>
    );
  }

  /* --- 編輯視圖 --- */
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button className="ad-btn ghost" onClick={() => setSel(null)}>← 返回列表</button>
          <div>
            <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 20, margin: 0 }}>{sel.__new ? "新增電子報" : "編輯電子報"}</h2>
            <div style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{sel.kind} · 第 {sel.no || "—"} 期</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <PubBadge status={sel.pubStatus || "published"} />
          <button className="ad-btn primary" onClick={() => save()} disabled={busy}>{busy ? "儲存中…" : "儲存"}</button>
          <button className="ad-btn danger" onClick={removeIssue} disabled={busy}>{sel.__new ? "取消" : "刪除整期"}</button>
        </div>
      </div>
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {toast && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{toast}</div>}

      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        {tabBtn("content", "內文編輯")}
        {tabBtn("social", "Facebook / IG 貼文")}
        {tabBtn("preview", "檢視成果 · 分享")}
        {tabBtn("publish", "發布" + (sel.pubStatus === "draft" ? " ○" : sel.pubStatus === "scheduled" ? " ⏰" : " ●"))}
      </div>

      {tab === "content" && (
        <div>
          {sel.kind === "週報" || sel.kind === "月報" ? (
            <div style={{ ...box, borderColor: "var(--border-aurora)", color: "var(--text-2)", fontSize: 13, lineHeight: 1.7 }}>
              這是舊版手動{sel.kind}：{sel.kind}已改為透過 PilotOne 發布的「艾倫極光{sel.kind}」，本期不會出現在前台的歷期彙整與搜尋（原網址 ?issue={String(sel.no)} 仍可開啟）。要保留可把「期別」改為特刊；不需要可直接刪除。
            </div>
          ) : null}
          <div style={box}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
              <div><label className="ad-lbl">期別 kind</label>
                <select className="ad-in" value={sel.kind} onChange={(e) => setF("kind", e.target.value)}>{NL_KINDS.filter((k) => (k !== "週報" && k !== "月報") || sel.kind === k).map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
              <div><label className="ad-lbl">期號 no</label><input className="ad-in" value={sel.no} onChange={(e) => setF("no", e.target.value)} placeholder="27" /></div>
              <div><label className="ad-lbl">日期 date</label><input className="ad-in" value={sel.date} onChange={(e) => setF("date", e.target.value)} placeholder="2026.07.06" /></div>
              <div><label className="ad-lbl">色調 tone</label>
                <select className="ad-in" value={sel.tone} onChange={(e) => setF("tone", e.target.value)}>{TONE_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}</select></div>
              <div><label className="ad-lbl">排序 sort</label><input className="ad-in" type="number" value={sel.sort} onChange={(e) => setF("sort", e.target.value)} /></div>
              <div><label className="ad-lbl">閱讀分鐘 readMinutes</label><input className="ad-in" type="number" value={sel.readMinutes} onChange={(e) => setF("readMinutes", e.target.value)} placeholder="6" /></div>
              <div><label className="ad-lbl">彙整則數 items</label><input className="ad-in" type="number" value={sel.items} onChange={(e) => setF("items", e.target.value)} /></div>
            </div>
            <div style={{ marginTop: 12 }}><label className="ad-lbl">標題 title</label><input className="ad-in" value={sel.title} onChange={(e) => setF("title", e.target.value)} placeholder="本期主標題" /></div>
            <div style={{ marginTop: 12 }}><label className="ad-lbl">前言 subtitle（封面下方導言）</label><textarea className="ad-in" value={sel.subtitle} onChange={(e) => setF("subtitle", e.target.value)} /></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 12 }}>
              <div><label className="ad-lbl">封面圖 cover（URL 或 ../../assets/…）</label><input className="ad-in" value={sel.cover} onChange={(e) => setF("cover", e.target.value)} placeholder="../../assets/rabbit-reading.jpeg" /></div>
              <div><label className="ad-lbl">封面說明 coverCaption</label><input className="ad-in" value={sel.coverCaption} onChange={(e) => setF("coverCaption", e.target.value)} /></div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "0 0 10px" }}>
            <div style={{ color: "var(--text-2)", fontSize: 14, fontWeight: 700, fontFamily: "var(--font-display)" }}>內文區塊（{(sel.blocks || []).length}）</div>
            <button className="ad-btn primary" onClick={addBlock} style={{ padding: "7px 12px" }}>＋ 新增區塊</button>
          </div>
          {(sel.blocks || []).length === 0 ? (
            <div style={{ color: "var(--text-3)", fontSize: 13, padding: "14px 16px", border: "1px dashed var(--border)", borderRadius: "var(--radius-md)" }}>還沒有內文。點「新增區塊」加入小標、段落、重點框、引言或行情表格。</div>
          ) : (sel.blocks.map((b, i) => (
            <BlockRow key={i} block={b} idx={i} total={sel.blocks.length} onChange={(nb) => changeBlock(i, nb)} onMove={moveBlock} onDel={delBlock} />
          )))}
        </div>
      )}

      {tab === "social" && (
        <div>
          <div style={box}>
            <label className="ad-lbl">Facebook 貼文內文</label>
            <textarea className="ad-in" style={{ minHeight: 150 }} value={sel.social.facebook} onChange={(e) => setSocial("facebook", e.target.value)} placeholder="貼在 Facebook 的完整貼文文字…" />
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button className="ad-btn ghost" onClick={() => nlCopy(nlFacebookText(sel), "已複製 FB 貼文", setToast)}>複製 FB 貼文（含連結與標籤）</button>
              <button className="ad-btn ghost" onClick={() => window.open("https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(nlIssueUrl(sel)), "_blank", "noopener,width=640,height=640")}>開啟 Facebook 分享視窗 ↗</button>
              <button className="ad-btn primary" onClick={queueSocial} disabled={busy}>送進 PilotOne 審核（自動發 FB）</button>
            </div>
          </div>
          <div style={box}>
            <label className="ad-lbl">Instagram 貼文說明（Caption）</label>
            <textarea className="ad-in" style={{ minHeight: 150 }} value={sel.social.instagram} onChange={(e) => setSocial("instagram", e.target.value)} placeholder="貼在 Instagram 的說明文字…" />
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button className="ad-btn ghost" onClick={() => nlCopy(nlInstagramText(sel), "已複製 IG 貼文", setToast)}>複製 IG 貼文（含標籤）</button>
              <span style={{ color: "var(--text-4)", fontSize: 11.5, alignSelf: "center" }}>IG 無網頁直接發文；複製後於 App 貼上即可。</span>
            </div>
          </div>
          <div style={box}>
            <label className="ad-lbl">共用主題標籤 hashtags</label>
            <textarea className="ad-in" value={sel.social.hashtags} onChange={(e) => setSocial("hashtags", e.target.value)} placeholder="#艾倫報報 #AI #台股" />
          </div>
        </div>
      )}

      {tab === "publish" && (
        <div>
          <div style={box}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
              <span style={{ color: "var(--text-3)", fontSize: 13 }}>目前狀態</span>
              <PubBadge status={sel.pubStatus || "published"} />
              {sel.pubStatus === "scheduled" && sel.publishAt ? (
                <span style={{ color: "var(--illumination)", fontSize: 13, fontFamily: "var(--font-mono)" }}>
                  ⏰ 預計 {fmtLocal(sel.publishAt)} 發布{Date.parse(sel.publishAt) <= Date.now() ? "（時間已到，前台已可見）" : ""}
                </span>
              ) : null}
              {sel.pubStatus === "published" && sel.publishedAt ? (
                <span style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>發布於 {fmtLocal(sel.publishedAt)}</span>
              ) : null}
            </div>
            <p style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.7, margin: 0 }}>
              {sel.pubStatus === "draft"
                ? "本期為草稿，前台不會顯示。建議先在「檢視成果」分頁確認內容，再於下方發布或排程。"
                : sel.pubStatus === "scheduled"
                ? "本期已排程；前台會在預計時間起自動顯示（讀者載入頁面時依時間判斷，無需伺服器）。"
                : "本期已發布，前台可見。可隨時退回草稿下架。"}
            </p>
          </div>

          {sel.pubStatus !== "published" && (
            <div style={box}>
              <div style={{ fontWeight: 800, color: "var(--text-1)", fontFamily: "var(--font-display)", marginBottom: 10 }}>立即發布</div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <button className="ad-btn primary" onClick={publishNow} disabled={busy}>✓ 確認發布</button>
                <span style={{ color: "var(--text-4)", fontSize: 12.5 }}>發布會連同目前編輯內容一併儲存，前台立即可見。</span>
              </div>
            </div>
          )}

          <div style={box}>
            <div style={{ fontWeight: 800, color: "var(--text-1)", fontFamily: "var(--font-display)", marginBottom: 10 }}>排程發布（訂定預計發布時間）</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
              <div>
                <label className="ad-lbl">預計發布時間（你的當地時區）</label>
                <input className="ad-in" type="datetime-local" value={pubAt} onChange={(e) => { setPubAt(e.target.value); setErr(""); }} style={{ width: "auto" }} />
              </div>
              <button className="ad-btn primary" onClick={() => schedulePublish(pubAt)} disabled={busy}>⏰ 排程發布</button>
              {sel.pubStatus === "scheduled" ? (
                <button className="ad-btn ghost" onClick={revertDraft} disabled={busy}>取消排程（退回草稿）</button>
              ) : null}
            </div>
          </div>

          {sel.pubStatus === "published" && (
            <div style={box}>
              <div style={{ fontWeight: 800, color: "var(--text-1)", fontFamily: "var(--font-display)", marginBottom: 10 }}>下架</div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <button className="ad-btn danger" onClick={revertDraft} disabled={busy}>退回草稿（前台下架）</button>
                <span style={{ color: "var(--text-4)", fontSize: 12.5 }}>內容不會刪除，可再次編修後重新發布。</span>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "preview" && (
        <div>
          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
            <button className="ad-btn primary" onClick={() => nlShare(sel, setToast)}>⤴ 一鍵分享</button>
            <button className="ad-btn ghost" onClick={() => nlCopy(nlIssueUrl(sel), "已複製連結", setToast)}>複製分享連結</button>
            <button className="ad-btn ghost" onClick={() => nlCopy(nlFacebookText(sel), "已複製 FB 貼文", setToast)}>複製 FB 貼文</button>
            <button className="ad-btn ghost" onClick={() => nlCopy(nlInstagramText(sel), "已複製 IG 貼文", setToast)}>複製 IG 貼文</button>
            <a className="ad-btn ghost" href={nlIssueUrl(sel)} target="_blank" rel="noopener">在新視窗開啟前台頁面 ↗</a>
          </div>
          <div style={{ color: "var(--text-4)", fontSize: 11.5, marginBottom: 14, wordBreak: "break-all" }}>
            分享連結：{nlIssueUrl(sel)}（需先「儲存」，前台才會顯示最新內容）
            {sel.pubStatus === "draft" ? <span style={{ color: "var(--illumination)" }}>　⚠ 本期仍是草稿，前台看不到；請到「發布」分頁確認發布或排程。</span>
              : sel.pubStatus === "scheduled" && Date.parse(sel.publishAt || "") > Date.now() ? <span style={{ color: "var(--illumination)" }}>　⏰ 本期已排程，前台將於 {fmtLocal(sel.publishAt)} 起顯示。</span> : null}
          </div>
          <div style={{ background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-xl)", padding: "28px 22px" }}>
            <NLPreview issue={sel} />
          </div>
        </div>
      )}
    </div>
  );
}

/* =====================================================================
   電子報使用者管理 — aurora_subscribers（doc id = 32 字元私密 token，email 為欄位）
   前台 Subscribe 表單建立（pending）→ worker 寄確認信 → 讀者點擊後 confirmed（Double Opt-in）。
   此面板供管理者檢視統計、搜尋篩選、調整節奏、退訂／復訂、重寄確認信、
   複製讀者管理連結、手動新增、刪除與匯出 CSV。寄送邏輯在 scripts/mail/。
   舊格式（doc id = email、status active）由 worker 下一輪自動搬遷，此處標示「待搬遷」。
   ===================================================================== */
const SUB_NAV = "__subscribers";
const SUB_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CADENCE_DEFS = [
  { k: "day", label: "日報" },
  { k: "week", label: "週報" },
  { k: "month", label: "月報" },
];

/* 以台北時間顯示（存的是 ISO UTC；直接切字串會差 8 小時） */
function subFmtTime(iso) {
  const t = Date.parse(iso || "");
  if (!isFinite(t)) return "—";
  const p = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(t));
  const g = (k) => (p.find((x) => x.type === k) || {}).value || "";
  return `${g("year")}.${g("month")}.${g("day")} ${g("hour")}:${g("minute")}`;
}
const SUB_STATUS = {
  confirmed:    { label: "訂閱中",   color: "var(--insight, var(--success))", bg: "var(--insight-soft, rgba(61,220,151,.14))" },
  pending:      { label: "待確認",   color: "var(--illumination)", bg: "var(--illumination-soft, rgba(240,180,41,.14))" },
  unsubscribed: { label: "已退訂",   color: "var(--text-3)", bg: "var(--night-700)" },
  duplicate:    { label: "重複訂閱", color: "var(--text-4)", bg: "var(--night-700)" },
  active:       { label: "待搬遷",   color: "var(--illumination)", bg: "var(--night-700)" }, // 舊格式
};
/* 同 Email 防呆（手動新增用）：訂閱中／待確認 → 擋下；只有已退訂 → 恢復那一筆；其餘（無紀錄、僅重複訂閱殘留）→ 可新增。 */
function subDupCheck(sameEmailRows) {
  const rows = sameEmailRows || [];
  if (rows.some((r) => r.status === "confirmed" || r.status === "active")) return { block: "已在訂閱名單中，不需重複新增。" };
  if (rows.some((r) => r.status === "pending")) return { block: "已送出訂閱、尚待讀者點確認信；可在該列按「重寄確認信」，不需重複新增。" };
  const gone = rows.filter((r) => r.status === "unsubscribed").sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))[0];
  return gone ? { revive: gone } : {};
}
const subIsLegacy = (r) => String(r.id || "").includes("@");
const subManageUrl = (id) => "https://allenchen1113official.github.io/AllenI3Aurora/manage.html?t=" + encodeURIComponent(id);
function subNewToken() {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/* 日報主題（今日關注動態）；key 與 subscriber-data.js／firestore.rules 一致。舊文件沒有 daily 欄位＝全收。 */
const SUB_DAILY_DEFS = [
  { k: "prebrief", label: "盤前速報" }, { k: "heatmap", label: "熱力圖" }, { k: "flow", label: "極光日報・產業資金動能" },
  { k: "breakout", label: "均線多頭突破" }, { k: "radar", label: "選股雷達" }, { k: "aurora", label: "極光日報" }, { k: "noon", label: "極光午報" }, { k: "pick", label: "每日來一股" },
];
/* 週報／月報項目（2026-12-20）；key 與 subscriber-data.js／scripts/mail/template.mjs／firestore.rules 一致。舊文件沒有欄位＝全收。 */
const SUB_WEEKLY_DEFS = [{ k: "aurora", label: "艾倫極光週報" }, { k: "whale", label: "大戶籌碼週報" }];
const SUB_MONTHLY_DEFS = [{ k: "aurora", label: "艾倫極光月報" }, { k: "rev3", label: "營收三升選股" }];
const SUB_TOPIC_GROUPS = [
  { cad: "day", field: "daily", title: "日報主題", defs: SUB_DAILY_DEFS, err: "日報至少需保留一個主題；若不收日報，請取消「日報」節奏。" },
  { cad: "week", field: "weekly", title: "週報項目", defs: SUB_WEEKLY_DEFS, err: "週報至少需保留一項；若不收週報，請取消「週報」節奏。" },
  { cad: "month", field: "monthly", title: "月報項目", defs: SUB_MONTHLY_DEFS, err: "月報至少需保留一項；若不收月報，請取消「月報」節奏。" },
];
const subTopics = (r, g) => {
  const d = r && r[g.field], legacy = !d || typeof d !== "object", o = {};
  g.defs.forEach((t) => { o[t.k] = legacy ? true : !!d[t.k]; });
  return o;
};
const subDaily = (r) => subTopics(r, SUB_TOPIC_GROUPS[0]);

function subToCsv(rows) {
  const head = ["email", "status", "day", ...SUB_DAILY_DEFS.map((t) => "day_" + t.k), "week", ...SUB_WEEKLY_DEFS.map((t) => "week_" + t.k),
    "month", ...SUB_MONTHLY_DEFS.map((t) => "month_" + t.k), "source", "createdAt", "confirmedAt", "unsubscribedAt", "mailState", "note", "token"];
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = rows.map((r) => [
    r.email, r.status, !!(r.cadence && r.cadence.day),
    ...SUB_DAILY_DEFS.map((t) => !!(r.cadence && r.cadence.day) && subDaily(r)[t.k]),
    !!(r.cadence && r.cadence.week),
    ...SUB_WEEKLY_DEFS.map((t) => !!(r.cadence && r.cadence.week) && subTopics(r, SUB_TOPIC_GROUPS[1])[t.k]),
    !!(r.cadence && r.cadence.month),
    ...SUB_MONTHLY_DEFS.map((t) => !!(r.cadence && r.cadence.month) && subTopics(r, SUB_TOPIC_GROUPS[2])[t.k]),
    r.source || "", r.createdAt || "", r.confirmedAt || "", r.unsubscribedAt || "", r.mailState || "", r.note || "", r.id,
  ].map(esc).join(","));
  return head.join(",") + "\n" + lines.join("\n") + "\n";
}

/* ---------- 單一訂閱者列 ---------- */
function SubscriberRow({ row, onChanged, onError, dupLive }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(row.note || "");
  const legacy = subIsLegacy(row);
  const active = row.status === "confirmed";
  const pending = row.status === "pending";
  const meta = SUB_STATUS[row.status] || { label: row.status || "未知", color: "var(--text-3)", bg: "var(--night-700)" };

  const patch = async (p) => {
    setBusy(true);
    try {
      await db.collection("aurora_subscribers").doc(row.id).update({ ...p, updatedAt: new Date().toISOString() });
      setBusy(false); onChanged();
    } catch (ex) { onError("更新失敗：" + errText(ex)); setBusy(false); }
  };
  const toggleCadence = (k) => {
    const c = { day: !!(row.cadence && row.cadence.day), week: !!(row.cadence && row.cadence.week), month: !!(row.cadence && row.cadence.month) };
    c[k] = !c[k];
    if (!c.day && !c.week && !c.month) { onError("至少需保留一種節奏；若要停止寄送，請改用「退訂」。"); return; }
    patch({ cadence: c });
  };
  const toggleTopic = (g, k) => {
    const d = subTopics(row, g);
    d[k] = !d[k];
    if (!g.defs.some((t) => d[t.k])) { onError(g.err); return; }
    patch({ [g.field]: d });
  };
  const del = async () => {
    if (!window.confirm(`確定永久刪除訂閱者「${row.email}」？（退訂建議改用「退訂」保留紀錄）`)) return;
    setBusy(true);
    try { await db.collection("aurora_subscribers").doc(row.id).delete(); onChanged(); }
    catch (ex) { onError("刪除失敗：" + errText(ex)); setBusy(false); }
  };
  const saveNote = () => { if ((row.note || "") !== note.trim()) patch({ note: note.trim() }); };
  const copyLink = async () => {
    const url = subManageUrl(row.id);
    try { await navigator.clipboard.writeText(url); onError(""); } catch { window.prompt("複製這段連結：", url); }
  };

  return (
    <div style={{ background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: "14px 16px", marginBottom: 10, opacity: active ? 1 : 0.72 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 240px", minWidth: 0 }}>
          <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: 14.5, overflow: "hidden", textOverflow: "ellipsis" }}>{row.email}</div>
          <div style={{ color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)", marginTop: 3 }}>
            {row.source === "admin" ? "後台建立" : row.source === "web-legacy" ? "網站訂閱（舊格式搬遷）" : "網站訂閱"} · 訂閱 {subFmtTime(row.createdAt)}
            {row.confirmedAt ? " · 確認 " + subFmtTime(row.confirmedAt) : ""} · 更新 {subFmtTime(row.updatedAt)}
            {row.mailState === "failed" ? <span style={{ color: "var(--danger)" }}> · 寄送失敗 {row.retries || 0} 次{row.lastError ? "：" + String(row.lastError).slice(0, 80) : ""}</span> : null}
            {row.mailState === "need_confirm" ? <span style={{ color: "var(--illumination)" }}> · 確認信排隊中</span> : null}
            {row.mailState === "need_welcome" ? <span style={{ color: "var(--illumination)" }}> · 歡迎信排隊中</span> : null}
            {legacy ? <span style={{ color: "var(--illumination)" }}> · 舊格式，worker 下一輪自動搬遷</span> : null}
            {dupLive && row.status !== "duplicate" ? <span style={{ color: "var(--illumination)" }}> · 同 Email 另有一筆訂閱中</span> : null}
          </div>
        </div>
        <span style={{ padding: "3px 10px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800,
          background: meta.bg, color: meta.color, border: "1px solid var(--border)" }}>
          {meta.label}
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          {CADENCE_DEFS.map((c) => {
            const on = !!(row.cadence && row.cadence[c.k]);
            return (
              <button key={c.k} className="ad-btn ghost" disabled={busy || !active} onClick={() => toggleCadence(c.k)}
                title={(on ? "取消" : "加入") + c.label}
                style={{ padding: "5px 10px", fontSize: 12,
                  borderColor: on ? "var(--border-aurora)" : "var(--border)",
                  background: on ? "var(--brand-soft)" : "transparent",
                  color: on ? "var(--text-1)" : "var(--text-4)" }}>
                {c.label}
              </button>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {pending ? (
            <button className="ad-btn ghost" disabled={busy || legacy} title="重設為排隊中，worker 下一輪（10 分鐘內）重寄"
              onClick={() => patch({ mailState: "need_confirm", confirmSentAt: null, retries: 0, lastError: null })}>重寄確認信</button>
          ) : null}
          {row.status === "unsubscribed" ? (
            <button className="ad-btn ghost" disabled={busy || legacy || dupLive} title={dupLive ? "同一個 Email 已有另一筆訂閱中，不能重複復訂" : ""}
              onClick={() => patch({ status: "confirmed", mailState: "idle" })}>復訂</button>
          ) : row.status !== "duplicate" ? (
            <button className="ad-btn ghost" disabled={busy || legacy} onClick={() => patch({ status: "unsubscribed", mailState: "idle", unsubscribedAt: new Date().toISOString() })}>退訂</button>
          ) : null}
          {!legacy ? <button className="ad-btn ghost" disabled={busy} onClick={copyLink} title="讀者的偏好中心連結（等同其訂閱憑證，勿公開）">複製管理連結</button> : null}
          <button className="ad-btn danger" style={{ padding: "7px 10px" }} disabled={busy} onClick={del}>刪除</button>
        </div>
      </div>
      {SUB_TOPIC_GROUPS.filter((g) => row.cadence && row.cadence[g.cad]).map((g) => (
        <div key={g.cad} style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
          <span style={{ color: "var(--text-4)", fontSize: 11.5 }}>{g.title}</span>
          {g.defs.map((t) => {
            const on = subTopics(row, g)[t.k];
            return (
              <button key={t.k} className="ad-btn ghost" disabled={busy || !active} onClick={() => toggleTopic(g, t.k)}
                title={(on ? "取消" : "加入") + t.label}
                style={{ padding: "3px 9px", fontSize: 11.5,
                  borderColor: on ? "var(--border-aurora)" : "var(--border)",
                  background: on ? "var(--brand-soft)" : "transparent",
                  color: on ? "var(--text-1)" : "var(--text-4)" }}>
                {t.label}
              </button>
            );
          })}
        </div>
      ))}
      <div style={{ marginTop: 10 }}>
        <input className="ad-in" style={{ padding: "7px 10px", fontSize: 12.5 }} placeholder="備註（僅後台可見，離開欄位即儲存）"
          value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote}
          onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }} />
      </div>
    </div>
  );
}

/* ---------- 訂閱用戶主面板 ---------- */
function SubscribersPanel() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");     // all | confirmed | pending | unsubscribed
  const [cadence, setCadence] = useState("all");   // all | day | week | month
  const [adding, setAdding] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newCad, setNewCad] = useState({ day: false, week: true, month: true });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setErr("");
    try {
      const snap = await db.collection("aurora_subscribers").get();
      const arr = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
      arr.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      setRows(arr);
    } catch (ex) { setErr("讀取失敗：" + errText(ex)); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const all = rows || [];
  const live = (r) => r.status === "confirmed";
  const stats = {
    total: all.length,
    active: all.filter(live).length,
    pending: all.filter((r) => r.status === "pending").length,
    unsub: all.filter((r) => r.status === "unsubscribed").length,
    legacy: all.filter(subIsLegacy).length,
    day: all.filter((r) => live(r) && r.cadence && r.cadence.day).length,
    week: all.filter((r) => live(r) && r.cadence && r.cadence.week).length,
    month: all.filter((r) => live(r) && r.cadence && r.cadence.month).length,
  };
  const shown = all.filter((r) => {
    if (status !== "all" && r.status !== status) return false;
    if (cadence !== "all" && !(r.cadence && r.cadence[cadence])) return false;
    if (q.trim() && !String(r.email || "").includes(q.trim().toLowerCase())) return false;
    return true;
  });

  const add = async () => {
    const key = newEmail.trim().toLowerCase();
    if (!SUB_EMAIL_RE.test(key)) { setErr("請輸入有效的 Email。"); return; }
    if (!newCad.day && !newCad.week && !newCad.month) { setErr("請至少選擇一種節奏。"); return; }
    setBusy(true); setErr("");
    const now = new Date().toISOString();
    try {
      // 同 Email 防呆：以資料庫當下的名單為準（畫面上的清單可能是幾分鐘前載入的）
      const hit = (await db.collection("aurora_subscribers").where("email", "==", key).get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));
      const dup = subDupCheck(hit);
      if (dup.block) { setErr(`「${key}」${dup.block}`); setQ(key); setStatus("all"); setBusy(false); await load(); return; }
      if (dup.revive) {
        // 曾退訂 → 恢復原本那一筆（保留同意／撤回軌跡與讀者手上的管理連結），不另建新紀錄
        await db.collection("aurora_subscribers").doc(dup.revive.id).update({
          cadence: { day: !!newCad.day, week: !!newCad.week, month: !!newCad.month },
          status: "confirmed", mailState: "idle", confirmedAt: dup.revive.confirmedAt || now, updatedAt: now,
        });
        setAdding(false); setNewEmail(""); setNote(`${key} 曾退訂，已恢復原本那一筆（未重複建立）`); setTimeout(() => setNote(""), 4000);
        await load(); setBusy(false); return;
      }
      // 後台手動新增視為已確認（例如讀者來信要求加入），不走確認信；仍記 consent 與來源以留軌跡。
      await db.collection("aurora_subscribers").doc(subNewToken()).set({
        email: key, cadence: { day: !!newCad.day, week: !!newCad.week, month: !!newCad.month },
        daily: subDaily(null),
        status: "confirmed", mailState: "idle", consent: true, source: "admin", locale: "zh-Hant",
        createdAt: now, updatedAt: now, confirmedAt: now,
      });
      setAdding(false); setNewEmail(""); setNote(`已新增 ${key}`); setTimeout(() => setNote(""), 2500);
      await load();
    } catch (ex) { setErr("新增失敗：" + errText(ex)); }
    setBusy(false);
  };

  const exportCsv = () => {
    const blob = new Blob(["﻿" + subToCsv(shown)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "aurora-subscribers-" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };

  const statCard = (label, val, tone) => (
    <div style={{ background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: "12px 16px", minWidth: 96 }}>
      <div style={{ color: "var(--text-3)", fontSize: 11.5, marginBottom: 4 }}>{label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 24, lineHeight: 1, color: tone || "var(--text-1)" }}>{val}</div>
    </div>
  );
  const selStyle = { width: "auto", flex: "0 0 auto", padding: "8px 10px" };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>訂閱用戶</h2>
          <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>aurora_subscribers · {rows ? rows.length : "…"} 位 · 電子報使用者管理</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="ad-btn ghost" onClick={exportCsv} disabled={!shown.length} title="匯出目前篩選結果">⬇ 匯出 CSV（{shown.length}）</button>
          <button className="ad-btn primary" onClick={() => { setAdding((v) => !v); setErr(""); }}>{adding ? "收合" : "＋ 手動新增"}</button>
        </div>
      </div>

      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {note && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{note}</div>}

      {adding && (
        <div style={{ background: "var(--night-800)", border: "1px solid var(--border-aurora)", borderRadius: "var(--radius-lg)", padding: 16, marginBottom: 14 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 240px" }}>
              <label className="ad-lbl">Email</label>
              <input className="ad-in" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="reader@example.com"
                onKeyDown={(e) => { if (e.key === "Enter" && !busy) add(); }} />
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              {CADENCE_DEFS.map((c) => (
                <button key={c.k} className="ad-btn ghost" onClick={() => setNewCad((s) => ({ ...s, [c.k]: !s[c.k] }))}
                  style={{ borderColor: newCad[c.k] ? "var(--border-aurora)" : "var(--border)", background: newCad[c.k] ? "var(--brand-soft)" : "transparent", color: newCad[c.k] ? "var(--text-1)" : "var(--text-4)" }}>
                  {c.label}
                </button>
              ))}
            </div>
            <button className="ad-btn primary" onClick={add} disabled={busy}>{busy ? "新增中…" : "加入名單"}</button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
        {statCard("總名單", stats.total)}
        {statCard("訂閱中", stats.active, "var(--success)")}
        {statCard("待確認", stats.pending, "var(--illumination)")}
        {statCard("已退訂", stats.unsub, "var(--text-3)")}
        {stats.legacy ? statCard("待搬遷", stats.legacy, "var(--illumination)") : null}
        {statCard("日報", stats.day, "var(--illumination)")}
        {statCard("週報", stats.week, "var(--insight)")}
        {statCard("月報", stats.month, "var(--intelligence)")}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        <input className="ad-in" style={{ flex: "1 1 200px", padding: "8px 12px" }} placeholder="搜尋 Email…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="ad-in" style={selStyle} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">全部狀態</option><option value="confirmed">訂閱中</option><option value="pending">待確認</option><option value="unsubscribed">已退訂</option><option value="duplicate">重複訂閱</option>
        </select>
        <select className="ad-in" style={selStyle} value={cadence} onChange={(e) => setCadence(e.target.value)}>
          <option value="all">全部節奏</option>
          {CADENCE_DEFS.map((c) => <option key={c.k} value={c.k}>{c.label}</option>)}
        </select>
        <button className="ad-btn ghost" onClick={load}>↻ 重新整理</button>
      </div>

      {rows == null ? (
        <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
      ) : shown.length === 0 ? (
        <div style={{ color: "var(--text-3)", padding: 20 }}>
          {all.length === 0 ? "尚無訂閱者。讀者從前台「訂閱管理」頁送出 Email 後會出現在這裡，也可點「＋ 手動新增」。" : "沒有符合篩選條件的訂閱者。"}
        </div>
      ) : (
        shown.map((r) => <SubscriberRow key={r.id} row={r} onChanged={load} onError={setErr}
          dupLive={all.some((o) => o.id !== r.id && o.email === r.email && o.status === "confirmed")} />)
      )}
      <div style={{ color: "var(--text-4)", fontSize: 11.5, lineHeight: 1.7, marginTop: 18 }}>
        確認信／歡迎信由 GitHub Actions「subscriber-mail」每 10 分鐘掃描佇列寄出；未設定寄信 Secrets 時狀態會停在「待確認」。
        寄送本期電子報見「寄送紀錄」分頁。退訂建議用「退訂」而非刪除，以保留同意與撤回軌跡。
        同一個 Email 只會有一筆生效：重複送出的訂閱由 worker 併入原本那一筆並標為「重複訂閱」（可刪除），不會寄兩份。
      </div>
    </div>
  );
}

/* =====================================================================
   寄送紀錄 — aurora_campaigns（由 scripts/mail/send-issue.mjs 寫入）
   每期一份，記錄已寄出 Email 清單；重跑同一期不重複寄送。只讀不寫：
   寄送動作在 GitHub Actions「寄送本期電子報」，刻意不放後台以免誤按。
   ===================================================================== */
const CAMP_NAV = "__campaigns";

function CampaignsPanel() {
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState("");
  const load = useCallback(async () => {
    setErr(""); setRows(null);
    try {
      const snap = await db.collection("aurora_campaigns").orderBy("updatedAt", "desc").limit(100).get();
      setRows(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())));
      const m = await db.doc("aurora_subscribers_meta/runner").get();
      setMeta(m.exists ? m.data() : {});
    } catch (ex) { setErr("讀取失敗：" + errText(ex)); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const list = rows || [];
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>寄送紀錄</h2>
          <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>
            aurora_campaigns · 確認信 worker 最後執行 {meta && meta.lastRunAt ? subFmtTime(meta.lastRunAt) : "尚未執行"}
            {meta && meta.lastRun ? `（寄 ${meta.lastRun.sent}／略 ${meta.lastRun.skipped}／敗 ${meta.lastRun.failed}）` : ""}
            {meta && meta.legacyMigratedAt ? ` · 舊格式搬遷完成 ${subFmtTime(meta.legacyMigratedAt)}` : ""}
          </div>
        </div>
        <button className="ad-btn ghost" onClick={load}>↻ 重新整理</button>
      </div>
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {rows == null ? <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
      : !list.length ? (
        <div style={{ color: "var(--text-3)", padding: "16px 18px", border: "1px dashed var(--border)", borderRadius: "var(--radius-md)" }}>
          還沒有寄送過任何一期。到 GitHub → Actions →「寄送本期電子報」執行後，這裡會出現紀錄。
        </div>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {list.map((c) => {
            const sent = Number(c.sentCount || 0), target = Number(c.targetCount || 0);
            const pct = target ? Math.round((sent / target) * 100) : 0;
            const done = !!c.finishedAt;
            const fails = Array.isArray(c.failures) ? c.failures : [];
            return (
              <div key={c.id} style={{ background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: "13px 16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 14.5, color: "var(--text-1)" }}>{c.kind} 第 {c.no} 期</span>
                  <span style={{ color: "var(--text-3)", fontSize: 13 }}>{c.title || "(無標題)"}</span>
                  <span style={{ padding: "3px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 700,
                    background: done ? "var(--insight-soft)" : "var(--illumination-soft, var(--night-700))", color: done ? "var(--insight)" : "var(--illumination)" }}>{done ? "完成" : "寄送中"}</span>
                  <div style={{ flex: 1 }} />
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--text-2)" }}>{sent} / {target}</span>
                </div>
                <div style={{ height: 5, borderRadius: 99, background: "var(--night-600)", marginTop: 10, overflow: "hidden" }}>
                  <div style={{ width: pct + "%", height: "100%", background: done ? "var(--insight)" : "var(--aurora-gradient)" }} />
                </div>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 9, color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>
                  <span>節奏 {c.cadenceKey || "—"}</span><span>起 {subFmtTime(c.startedAt)}</span><span>更新 {subFmtTime(c.updatedAt)}</span>
                  {!done && target > sent ? <span style={{ color: "var(--illumination)" }}>尚餘 {target - sent} 人，重跑 workflow 即可續寄</span> : null}
                  {fails.length ? <span style={{ color: "var(--danger)" }}>失敗 {fails.length}</span> : null}
                </div>
                {fails.length ? (
                  <div style={{ marginTop: 8 }}>
                    <button className="ad-btn ghost" style={{ padding: "5px 9px", fontSize: 12 }} onClick={() => setOpen(open === c.id ? "" : c.id)}>{open === c.id ? "收合" : "查看失敗明細"}</button>
                    {open === c.id ? (
                      <div style={{ marginTop: 8, padding: "10px 12px", background: "var(--night-900)", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)" }}>
                        {fails.map((f, i) => <div key={i} style={{ fontSize: 12, fontFamily: "var(--font-mono)", color: "var(--text-3)", marginBottom: 4 }}><span style={{ color: "var(--text-2)" }}>{f.email}</span> — {f.error}</div>)}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ color: "var(--text-4)", fontSize: 11.5, lineHeight: 1.7, marginTop: 18 }}>
        寄送動作在 GitHub → Actions →「寄送本期電子報」（dry_run → test_to 試寄 → 正式），刻意不放在後台：寄信不可逆。每期已寄名單記在這裡，重跑同一期不會有人收到第二份。
      </div>
    </div>
  );
}

/* =====================================================================
   Podcast 節目管理 — aurora_podcast_episodes（各集：逐字稿／摘要／康乃爾筆記）
   工作流程：本機以 OpenAI Whisper 轉錄音檔為繁中逐字稿
   （scripts/podcast/transcribe.py，見 docs/PODCAST_WHISPER_SOP.md）→
   將逐字稿貼入本面板 → 編修繁中摘要與一頁康乃爾重點筆記 → 發布。
   前台儀表板顯示「最新一集」的繁中摘要與康乃爾筆記圖卡。
   ===================================================================== */
const PC_NAV = "__podcast";
const PC_COLL = "aurora_podcast_episodes";

const PC_STATUS_META = {
  draft:     { label: "草稿",   color: "var(--text-3)",  bg: "var(--night-700)" },
  published: { label: "已發布", color: "var(--success)", bg: "var(--insight-soft)" },
};
const pcStatusOf = (r) => ((r && r.status) === "draft" ? "draft" : "published");
function PcBadge({ status }) {
  const m = PC_STATUS_META[status] || PC_STATUS_META.published;
  return (
    <span style={{ padding: "2px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800,
      background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{m.label}</span>
  );
}

function pcBlank(maxSort) {
  return { __new: true, sort: (maxSort || 0) + 1, show: "", title: "", date: "", duration: "",
    url: "", tone: "insight", status: "draft", transcript: "", summary: "",
    cornell: { rows: [], summary: "" } };
}

/* 康乃爾筆記圖卡預覽（與前台 Dashboard.jsx 的 CornellCard 同版型） */
function PcCornellPreview({ ep }) {
  const c = ep.cornell || {};
  const rows = (Array.isArray(c.rows) ? c.rows : []).filter((r) => r && (r.cue || r.note));
  const summary = c.summary || ep.summary || "";
  const tone = ep.tone || "insight";
  return (
    <div style={{ maxWidth: 640, margin: "0 auto", border: "1px solid var(--border)", borderRadius: "var(--radius-xl)", overflow: "hidden", background: "var(--night-800)" }}>
      <div style={{ padding: "14px 18px", background: "linear-gradient(135deg, var(--intelligence-soft), transparent)", borderBottom: "1px solid var(--border)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 12, color: "var(--intelligence)", letterSpacing: ".1em" }}>CORNELL NOTES · 康乃爾筆記</span>
          <span style={{ flex: 1 }} />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-3)" }}>艾倫報報 · Allen I³ Aurora</span>
        </div>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 14.5, marginTop: 6 }}>{ep.show}{ep.show && ep.title ? " — " : ""}{ep.title || "（未命名集數）"}</div>
        <div style={{ color: "var(--text-3)", fontSize: 11.5, marginTop: 2, fontFamily: "var(--font-mono)" }}>{[ep.date, ep.duration].filter(Boolean).join(" · ")}</div>
      </div>
      {rows.length ? (
        <div>
          <div style={{ display: "grid", gridTemplateColumns: "0.9fr 1.8fr", padding: "8px 18px", borderBottom: "1px solid var(--border)", fontSize: 11, letterSpacing: ".08em", fontWeight: 700, color: "var(--text-3)" }}>
            <span>線索 CUES</span><span>筆記 NOTES</span>
          </div>
          {rows.map((r, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "0.9fr 1.8fr", gap: 10, padding: "10px 18px", borderBottom: i < rows.length - 1 ? "1px solid var(--border)" : "none", alignItems: "start" }}>
              <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 13, color: `var(--${tone})`, lineHeight: 1.45 }}>{r.cue}</span>
              <span style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{r.note}</span>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ padding: "18px", color: "var(--text-4)", fontSize: 12.5 }}>尚無筆記列。到「摘要與康乃爾筆記」分頁加入線索與筆記。</div>
      )}
      {summary ? (
        <div style={{ padding: "12px 18px", borderTop: "1px solid var(--border)", background: "var(--night-850)" }}>
          <div style={{ fontSize: 11, letterSpacing: ".08em", fontWeight: 700, color: "var(--text-3)", marginBottom: 6 }}>總結 SUMMARY</div>
          <div style={{ color: "var(--text-1)", fontSize: 13, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{summary}</div>
        </div>
      ) : null}
    </div>
  );
}

function PodcastPanel() {
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(null);      // 目前編輯的 draft
  const [tab, setTab] = useState("info");    // info | notes | preview
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [showFilter, setShowFilter] = useState("全部");

  const load = useCallback(async () => {
    setErr("");
    try {
      const snap = await db.collection(PC_COLL).orderBy("sort").get();
      setList(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())));
    } catch (ex) { setErr("讀取失敗：" + errText(ex)); setList([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const maxSort = (list || []).reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0);
  const shows = ["全部", ...Array.from(new Set((list || []).map((r) => r.show).filter(Boolean)))];

  const openEp = (r) => {
    setSel({
      id: r.id, sort: r.sort ?? 0, show: r.show || "", title: r.title || "", date: r.date || "",
      duration: r.duration || "", url: r.url || "", tone: r.tone || "insight", status: pcStatusOf(r),
      transcript: r.transcript || "", summary: r.summary || "",
      cornell: {
        rows: Array.isArray(r.cornell && r.cornell.rows) ? JSON.parse(JSON.stringify(r.cornell.rows)) : [],
        summary: (r.cornell && r.cornell.summary) || "",
      },
    });
    setTab("info");
  };
  const setF = (k, v) => setSel((s) => ({ ...s, [k]: v }));
  const setCornell = (k, v) => setSel((s) => ({ ...s, cornell: { ...s.cornell, [k]: v } }));
  const setRow = (i, k, v) => setSel((s) => { const rows = [...s.cornell.rows]; rows[i] = { ...rows[i], [k]: v }; return { ...s, cornell: { ...s.cornell, rows } }; });
  const addRow = () => setCornell("rows", [...(sel.cornell.rows || []), { cue: "", note: "" }]);
  const moveRow = (i, d) => setSel((s) => { const rows = [...s.cornell.rows]; const j = i + d; if (j < 0 || j >= rows.length) return s; const t = rows[i]; rows[i] = rows[j]; rows[j] = t; return { ...s, cornell: { ...s.cornell, rows } }; });
  const delRow = (i) => setCornell("rows", sel.cornell.rows.filter((_, x) => x !== i));

  /* 儲存；extra 供發布動作覆寫狀態欄位 */
  const save = async (extra, doneMsg) => {
    if (!sel) return false;
    setBusy(true); setErr("");
    const st = { status: sel.status || "draft", ...(extra || {}) };
    const payload = {
      sort: Number(sel.sort) || 0, show: sel.show, title: sel.title, date: sel.date,
      duration: sel.duration, url: sel.url, tone: sel.tone,
      transcript: sel.transcript, summary: sel.summary,
      cornell: {
        rows: (sel.cornell.rows || []).map((r) => ({ cue: r.cue || "", note: r.note || "" })),
        summary: sel.cornell.summary || "",
      },
      ...st,
      updatedAt: new Date().toISOString(),
    };
    try {
      if (sel.__new) { const ref = await db.collection(PC_COLL).add(payload); setSel((s) => ({ ...s, __new: false, id: ref.id, ...st })); }
      else { await db.collection(PC_COLL).doc(sel.id).update(payload); setSel((s) => ({ ...s, ...st })); }
      await load();
      setToast(doneMsg || "已儲存 ✓"); setTimeout(() => setToast(""), 3200);
      setBusy(false); return true;
    } catch (ex) { setErr("儲存失敗：" + errText(ex)); setBusy(false); return false; }
  };

  const publishNow = async () => {
    if (!window.confirm("確認發布「" + (sel.title || sel.show || "本集") + "」？發布後若為最新一集，前台首頁將顯示其摘要與筆記圖卡。")) return;
    await save({ status: "published", publishedAt: new Date().toISOString() }, "已發布 ✓ 前台重新整理即可看到最新一集");
  };
  const revertDraft = async () => {
    if (!window.confirm("將本集退回草稿？前台將不再顯示本集。")) return;
    await save({ status: "draft" }, "已退回草稿");
  };
  const removeEp = async () => {
    if (!sel || sel.__new) { setSel(null); return; }
    if (!window.confirm("確定刪除「" + (sel.title || sel.show) + "」整集（含逐字稿與筆記）？")) return;
    setBusy(true);
    try { await db.collection(PC_COLL).doc(sel.id).delete(); setSel(null); await load(); }
    catch (ex) { setErr("刪除失敗：" + errText(ex)); }
    setBusy(false);
  };

  const box = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16, marginBottom: 14 };
  const tabBtn = (id, label) => (
    <button className={"ad-btn" + (tab === id ? " primary" : " ghost")} onClick={() => setTab(id)} style={{ padding: "8px 14px" }}>{label}</button>
  );

  /* --- 列表視圖 --- */
  if (!sel) {
    return (
      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>Podcast 節目</h2>
            <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>{PC_COLL} · {list ? list.length : "…"} 集 · 逐字稿／摘要／康乃爾筆記</div>
          </div>
          <button className="ad-btn primary" onClick={() => { setSel(pcBlank(maxSort)); setTab("info"); }}>＋ 新增一集</button>
        </div>
        {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
        <div style={{ color: "var(--text-4)", fontSize: 12, lineHeight: 1.7, marginBottom: 12 }}>
          流程：本機執行 <code>python scripts/podcast/transcribe.py 音檔.mp3</code>（OpenAI Whisper 本機轉錄，見 <code>docs/PODCAST_WHISPER_SOP.md</code>）
          → 貼上逐字稿 → 編修繁中摘要與康乃爾筆記 → 發布。前台首頁顯示最新一集的摘要與一頁筆記圖卡。
        </div>
        {shows.length > 1 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
            {shows.map((s) => (
              <button key={s} className="ad-btn ghost" onClick={() => setShowFilter(s)}
                style={{ padding: "6px 12px", fontSize: 12.5,
                  borderColor: showFilter === s ? "var(--border-aurora)" : "var(--border)",
                  background: showFilter === s ? "var(--brand-soft)" : "transparent",
                  color: showFilter === s ? "var(--text-1)" : "var(--text-4)" }}>
                {s}{s !== "全部" ? `（${(list || []).filter((r) => r.show === s).length}）` : ""}
              </button>
            ))}
          </div>
        )}
        {list == null ? <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
          : list.length === 0 ? <div style={{ color: "var(--text-3)", padding: 20 }}>尚無節目，點右上角「新增一集」開始。</div>
          : (
            <div style={{ display: "grid", gap: 10 }}>
              {list.filter((r) => showFilter === "全部" || r.show === showFilter).map((r) => {
                const nRows = Array.isArray(r.cornell && r.cornell.rows) ? r.cornell.rows.length : 0;
                return (
                  <button key={r.id} onClick={() => openEp(r)} style={{ textAlign: "left", cursor: "pointer", background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
                      <span style={{ padding: "2px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800, background: "var(--night-700)", color: "var(--text-2)" }}>{r.show || "—"}</span>
                      <PcBadge status={pcStatusOf(r)} />
                      <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{[r.date, r.duration].filter(Boolean).join(" · ") || "—"}</span>
                      {r.transcript ? <span style={{ color: "var(--success)", fontSize: 11.5 }}>● 逐字稿（{String(r.transcript).length} 字）</span> : <span style={{ color: "var(--text-4)", fontSize: 11.5 }}>○ 無逐字稿</span>}
                      {r.summary ? <span style={{ color: "var(--intelligence)", fontSize: 11.5 }}>◆ 已備摘要</span> : null}
                      {nRows ? <span style={{ color: "var(--illumination)", fontSize: 11.5 }}>▣ 康乃爾筆記（{nRows} 列）</span> : null}
                    </div>
                    <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 16 }}>{r.title || "（未命名集數）"}</div>
                  </button>
                );
              })}
            </div>
          )}
      </div>
    );
  }

  /* --- 編輯視圖 --- */
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button className="ad-btn ghost" onClick={() => setSel(null)}>← 返回列表</button>
          <div>
            <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 20, margin: 0 }}>{sel.__new ? "新增一集" : "編輯本集"}</h2>
            <div style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{sel.show || "—"} · {sel.title || "未命名"}</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <PcBadge status={sel.status || "draft"} />
          <button className="ad-btn primary" onClick={() => save()} disabled={busy}>{busy ? "儲存中…" : "儲存"}</button>
          {sel.status !== "published"
            ? <button className="ad-btn primary" onClick={publishNow} disabled={busy}>✓ 發布</button>
            : <button className="ad-btn ghost" onClick={revertDraft} disabled={busy}>退回草稿</button>}
          <button className="ad-btn danger" onClick={removeEp} disabled={busy}>{sel.__new ? "取消" : "刪除整集"}</button>
        </div>
      </div>
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {toast && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{toast}</div>}

      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        {tabBtn("info", "基本資料與逐字稿")}
        {tabBtn("notes", "摘要與康乃爾筆記")}
        {tabBtn("preview", "預覽筆記圖卡")}
      </div>

      {tab === "info" && (
        <div>
          <div style={box}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
              <div><label className="ad-lbl">節目 show</label>
                <input className="ad-in" list="pc-shows" value={sel.show} onChange={(e) => setF("show", e.target.value)} placeholder="例：股癌 Gooaye" />
                <datalist id="pc-shows">{shows.filter((s) => s !== "全部").map((s) => <option key={s} value={s} />)}</datalist></div>
              <div><label className="ad-lbl">日期 date</label><input className="ad-in" value={sel.date} onChange={(e) => setF("date", e.target.value)} placeholder="2026.08.22" /></div>
              <div><label className="ad-lbl">長度 duration</label><input className="ad-in" value={sel.duration} onChange={(e) => setF("duration", e.target.value)} placeholder="58m / 1h 12m" /></div>
              <div><label className="ad-lbl">色調 tone</label>
                <select className="ad-in" value={sel.tone} onChange={(e) => setF("tone", e.target.value)}>{TONE_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}</select></div>
              <div><label className="ad-lbl">排序 sort</label><input className="ad-in" type="number" value={sel.sort} onChange={(e) => setF("sort", e.target.value)} /></div>
            </div>
            <div style={{ marginTop: 12 }}><label className="ad-lbl">集數標題 title</label><input className="ad-in" value={sel.title} onChange={(e) => setF("title", e.target.value)} placeholder="EP.本集主題" /></div>
            <div style={{ marginTop: 12 }}><label className="ad-lbl">收聽連結 url</label><input className="ad-in" value={sel.url} onChange={(e) => setF("url", e.target.value)} placeholder="https://…" /></div>
          </div>
          <div style={box}>
            <label className="ad-lbl">逐字稿 transcript（{String(sel.transcript || "").length} 字）</label>
            <textarea className="ad-in" style={{ minHeight: 260 }} value={sel.transcript} onChange={(e) => setF("transcript", e.target.value)}
              placeholder={"貼上本機 Whisper 轉錄的繁中逐字稿。\n\n本機轉錄指令：\n  python scripts/podcast/transcribe.py 音檔.mp3\n（詳見 docs/PODCAST_WHISPER_SOP.md；轉錄後會輸出 .txt 逐字稿與 .notes.md 筆記草稿範本）"} />
          </div>
        </div>
      )}

      {tab === "notes" && (
        <div>
          <div style={box}>
            <label className="ad-lbl">繁體中文摘要 summary（前台「最新一集」顯示）</label>
            <textarea className="ad-in" style={{ minHeight: 130, fontFamily: "var(--font-body)" }} value={sel.summary} onChange={(e) => setF("summary", e.target.value)}
              placeholder="以 150–250 字概括本集重點：主題、論點、結論與可行動的啟發…" />
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "0 0 10px" }}>
            <div style={{ color: "var(--text-2)", fontSize: 14, fontWeight: 700, fontFamily: "var(--font-display)" }}>康乃爾筆記列（{(sel.cornell.rows || []).length}）— 左欄線索、右欄筆記</div>
            <button className="ad-btn primary" onClick={addRow} style={{ padding: "7px 12px" }}>＋ 新增一列</button>
          </div>
          {(sel.cornell.rows || []).length === 0 ? (
            <div style={{ color: "var(--text-3)", fontSize: 13, padding: "14px 16px", border: "1px dashed var(--border)", borderRadius: "var(--radius-md)", marginBottom: 14 }}>
              還沒有筆記列。每列＝一個「線索／關鍵字」＋對應「筆記內容」，即康乃爾筆記法的左右兩欄。
            </div>
          ) : (sel.cornell.rows.map((r, i) => (
            <div key={i} style={{ background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", padding: 12, marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>#{i + 1}</span>
                <div style={{ flex: 1 }} />
                <button className="ad-btn ghost" style={{ padding: "5px 9px" }} disabled={i === 0} onClick={() => moveRow(i, -1)} title="上移">↑</button>
                <button className="ad-btn ghost" style={{ padding: "5px 9px" }} disabled={i === sel.cornell.rows.length - 1} onClick={() => moveRow(i, 1)} title="下移">↓</button>
                <button className="ad-btn danger" style={{ padding: "5px 9px" }} onClick={() => delRow(i)} title="刪除">✕</button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(140px, 0.9fr) 1.8fr", gap: 10 }}>
                <div><label className="ad-lbl">線索 cue</label>
                  <input className="ad-in" value={r.cue || ""} onChange={(e) => setRow(i, "cue", e.target.value)} placeholder="關鍵字／問題" /></div>
                <div><label className="ad-lbl">筆記 note</label>
                  <textarea className="ad-in" style={{ minHeight: 56, fontFamily: "var(--font-body)" }} value={r.note || ""} onChange={(e) => setRow(i, "note", e.target.value)} placeholder="對應的重點內容…" /></div>
              </div>
            </div>
          )))}
          <div style={box}>
            <label className="ad-lbl">底部總結 cornell.summary（圖卡最下方；留空則沿用上方摘要）</label>
            <textarea className="ad-in" style={{ minHeight: 90, fontFamily: "var(--font-body)" }} value={sel.cornell.summary} onChange={(e) => setCornell("summary", e.target.value)}
              placeholder="用 2–3 句話收斂整集：核心結論與下一步行動…" />
          </div>
        </div>
      )}

      {tab === "preview" && (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
            <button className="ad-btn ghost" onClick={() => {
              const data = { show: sel.show, title: sel.title, date: sel.date, duration: sel.duration, tone: sel.tone, summary: sel.summary,
                cornell: { rows: (sel.cornell.rows || []).map((r) => ({ cue: r.cue || "", note: r.note || "" })), summary: sel.cornell.summary || "" } };
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = (sel.title || "episode").replace(/[\\/:*?"<>|]/g, "-") + ".json";
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 3000);
            }}>⬇ 匯出本集 JSON（社群圖卡用）</button>
            <span style={{ color: "var(--text-4)", fontSize: 11.5 }}>
              本機執行 <code>python scripts/podcast/render_social_card.py --episode 本集.json</code> 產出 FB（1200×630）／IG（1080×1080）圖卡。
            </span>
          </div>
          <div style={{ color: "var(--text-4)", fontSize: 12, marginBottom: 14 }}>
            一頁康乃爾重點筆記圖卡（與前台顯示版型一致）。發布後若為最新一集，前台首頁「本集重點摘要」即顯示摘要與此圖卡。
          </div>
          <div style={{ background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-xl)", padding: "26px 20px" }}>
            <PcCornellPreview ep={sel} />
          </div>
        </div>
      )}
    </div>
  );
}

/* =====================================================================
   社群發文 — aurora_social_posts 審核與排程（第一階段：Facebook 粉專）
   後台只負責「內容與決策」：編修、核准、排程、取消；實際呼叫 Graph API
   由 GitHub Actions（social-publish.yml，常駐輪詢每 2 分鐘）以伺服器端 Token 執行，
   Token 不會出現在前端。狀態機見 scripts/social/core.mjs。
   ===================================================================== */
const SOC_NAV = "__social";
const SOC_COLL = "aurora_social_posts";
const SOC_META_DOC = "aurora_social_meta/runner";
const SOC_SETTINGS_DOC = "aurora_social_meta/publish_settings"; // 各平台自動發布開關（排程器每輪讀取）
const SOC_LIST_PAGE = 30;
const SOC_NATIVE_MIN_MIN = 20; // 與 core.mjs FB_NATIVE_MIN_LEAD_MS 一致

/* 省 Firestore 讀取（2026-12-17，Spark 免費額度每日 5 萬讀）：aurora_social_posts 每天約多 13 筆，
   審核列表／中控台每次開啟、每次核准後都整包重讀，讀取量隨時間無上限成長。
   預設只讀「最近 days 天有異動」＋所有排程中（queueState＝pending）兩個單欄位查詢（免複合索引）並依 id 合併；
   需要更早的資料時按「載入全部」（all=true）才整包讀。 */
const SOC_REVIEW_DAYS = 14;
const SOC_SYNC_DAYS = 35; // 本機快取涵蓋的天數：中控台需要近 35 天，審核頁共用同一份、只顯示近 14 天

/* 2026-12-25：上述範圍改由 admin/social-store.js 存在瀏覽器，開頁先畫快取、只抓異動；
   畫面資料一律從 socStore 讀，寫入走 socStore.guardedUpdate（或寫完呼叫 socStore.put／patch／remove）。 */
if (db && !window.AuroraSocialStore) { // 瀏覽器還留著改版前的 index.html（最多 10 分鐘）
  document.getElementById("root").textContent = "後台剛更新，請重新整理頁面。";
  throw new Error("social-store.js 未載入：請重新整理");
}
const socStore = db ? window.AuroraSocialStore.createSocialStore({
  getCollection: () => db.collection(SOC_COLL),
  runTransaction: (fn) => db.runTransaction(fn),
  cache: window.indexedDB ? window.AuroraSocialStore.idbCache("aurora-admin-social") : null,
}) : null;

/* 貼文清單：rows（null＝還沒有任何資料）、syncing（背景同步中）、syncErr、reload() */
function useSocPosts({ days, all = false }) {
  const [, bump] = useState(0);
  const [syncing, setSyncing] = useState(true);
  const [syncErr, setSyncErr] = useState("");
  const [tried, setTried] = useState(false); // 首次同步是否已有結果（失敗也算，才不會一直停在「載入中」）
  const alive = useRef(true);
  useEffect(() => { alive.current = true; const off = socStore.subscribe(() => bump((n) => n + 1)); return () => { alive.current = false; off(); }; }, []);
  const reload = useCallback(async () => {
    const user = (auth.currentUser && auth.currentUser.uid) || "";
    setSyncing(true); setSyncErr("");
    try {
      await socStore.hydrate(user);
      if (alive.current) bump((n) => n + 1); // 先畫快取
      await socStore.sync({ user, days: SOC_SYNC_DAYS, all });
    } catch (ex) { if (alive.current) setSyncErr("同步失敗：" + errText(ex)); }
    if (alive.current) { setSyncing(false); setTried(true); }
  }, [all]);
  useEffect(() => { reload(); }, [reload]);
  const rows = socStore.peek({ days, all });
  return { rows: rows || (tried ? [] : null), syncing, syncErr, reload };
}
function SocSyncNote({ syncing, hasRows }) {
  return syncing && hasRows ? <div role="status" style={{ color: "var(--text-3)", fontSize: 12.5, marginBottom: 10 }}>正在同步最新狀態…</div> : null;
}

/* 核准後請排程監控代理立即觸發 social-publish.yml（寫 aurora_ops_requests 佇列，欄位須符合 firestore.rules 的
   opsReqFields／validOpsRequest），常駐輪詢期間 2 分鐘內即會處理。失敗不影響核准，只是等下一輪排程。 */
async function socRequestPublishRun(who) {
  if (!db) return false;
  try {
    await db.collection("aurora_ops_requests").add({
      workflow: "social-publish.yml", action: "dispatch", inputs: {}, note: "PilotOne 核准後立即發布",
      state: "queued", mode: "queue", requestedBy: who || "", requestedAt: new Date().toISOString(),
    });
    return true;
  } catch (e) { console.warn("PilotOne：觸發發文排程請求失敗（等下一輪排程）", e); return false; }
}
window.socRequestPublishRun = socRequestPublishRun;

const SOC_FB_META = {
  draft:            { label: "待審核",     color: "var(--text-2)",       bg: "var(--night-700)" },
  approved:         { label: "已核准・待送出", color: "var(--illumination)", bg: "var(--illumination-soft)" },
  publishing:       { label: "送出中",     color: "var(--illumination)", bg: "var(--illumination-soft)" },
  scheduled:        { label: "Meta 已排程", color: "var(--intelligence)", bg: "var(--brand-soft)" },
  cancel_requested: { label: "取消中",     color: "var(--illumination)", bg: "var(--illumination-soft)" },
  published:        { label: "已發布",     color: "var(--success)",      bg: "var(--insight-soft)" },
  failed:           { label: "失敗",       color: "var(--danger)",       bg: "var(--night-700)" },
  skipped:          { label: "不發 FB",    color: "var(--text-4)",       bg: "var(--night-700)" },
};
const socFbState = (r) => (r && r.fb && r.fb.state) || "draft";
const socIsRejected = (r) => r && r.queueState === "rejected";
/* 設為直接發布、但品質檢查沒過而改送審核的原因（ingest-content.mjs 寫入 autoHold）；核准後不再顯示 */
const socHold = (r) => (r && r.queueState === "draft" && Array.isArray(r.autoHold) ? r.autoHold.join("；") : "");
const SOC_EDITABLE = ["draft", "failed"]; // 只有尚未交給排程器的才可編修
const SOC_FILTERS = [
  { id: "review",  label: "待審核", test: (r) => !socIsRejected(r) && socFbState(r) === "draft" },
  { id: "queue",   label: "排程中", test: (r) => ["approved", "publishing", "scheduled", "cancel_requested"].includes(socFbState(r)) },
  { id: "done",    label: "已發布", test: (r) => socFbState(r) === "published" },
  { id: "failed",  label: "失敗",   test: (r) => socFbState(r) === "failed" },
  { id: "rejected", label: "已退回", test: socIsRejected },
  { id: "all",     label: "全部",   test: () => true },
];

/* 站內圖卡（GitHub Pages 公開網址；IG 第二階段也會沿用） */
const SOC_SITE_BASE = location.origin + "/AllenI3Aurora/";
const SOC_IMAGE_PICKS = [
  { label: "上市熱力圖（FB）", path: "assets/heatmap/twse-heatmap-fb.png" },
  { label: "上櫃熱力圖（FB）", path: "assets/heatmap/tpex-heatmap-fb.png" },
  { label: "選股雷達（FB）",   path: "assets/stockradar/stockradar-fb.png" },
  { label: "盤前速報圖卡",     path: "assets/prebrief/prebrief-card.png" },
  { label: "Podcast 筆記（FB）", path: "assets/podcast/podcast-cornell-fb.png" },
];
/* 電子報封面（../../assets/x 或站內相對路徑）→ 公開絕對網址 */
function socAbsUrl(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  const i = s.indexOf("assets/");
  return i >= 0 ? SOC_SITE_BASE + s.slice(i) : "";
}

function socBlank() {
  return { __new: true, title: "", imageUrl: "", scheduledAt: "", queueState: "draft", note: "",
    source: { type: "manual" },
    fb: { enabled: true, caption: "", link: "", state: "draft", attempts: 0, error: null, postId: null } };
}

/* 由電子報建立 FB 草稿（電子報「Facebook / IG 貼文」分頁呼叫） */
async function socCreateFromIssue(issue) {
  const s = issue.social || {};
  const caption = [s.facebook || issue.title || "", s.hashtags || ""].filter(Boolean).join("\n\n");
  const now = new Date().toISOString();
  const ref = await db.collection(SOC_COLL).add({
    title: `${issue.kind || "電子報"} 第 ${issue.no || "—"} 期 · ${issue.title || ""}`.trim(),
    imageUrl: socAbsUrl(issue.cover), scheduledAt: "", queueState: "draft", note: "",
    source: { type: "issue", issueId: issue.id || null, kind: issue.kind || "", no: issue.no ?? "" },
    fb: { enabled: true, caption, link: nlIssueUrl(issue), state: "draft", attempts: 0, error: null, postId: null },
    ig: { enabled: false, state: "skipped" },
    lock: { by: null, at: null },
    createdAt: now, updatedAt: now,
  });
  return ref.id;
}

function SocBadge({ r }) {
  const st = socIsRejected(r) ? null : socFbState(r);
  const m = st ? SOC_FB_META[st] : { label: "已退回", color: "var(--text-4)", bg: "var(--night-700)" };
  return <span style={{ padding: "2px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800, background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{m.label}{st === "published" && r.fb && r.fb.manual ? "・手動" : ""}</span>;
}

/* Facebook 貼文樣式預覽（照片貼文：連結併入內文，與排程器送出內容一致）
   白底（同 Facebook 淺色模式），文字加深：主文 #1C1E21 墨黑（對比約 16:1，比純黑柔和）、次要 #4B4F56；
   中文字體 Noto Sans TC 優先、內文字重 500，白底不開灰階抗鋸齒以免筆畫變細。 */
/* Facebook 預覽是白底卡片，全站 ::selection（半透明青＋近白字）在白底上幾乎看不見。
   改用 Facebook 淺色介面同款的藍色選取：淺藍底＋深色字，反白後仍清楚可讀。 */
(function injectFbpSelectionCss() {
  if (typeof document === "undefined" || document.getElementById("soc-fbp-css")) return;
  const st = document.createElement("style");
  st.id = "soc-fbp-css";
  st.textContent = ".soc-fbp ::selection, .soc-fbp::selection { background: #B4D5FE; color: #050505; }";
  document.head.appendChild(st);
})();
const FBP = { bg: "#FFFFFF", line: "#CED0D4", text: "#1C1E21", sub: "#4B4F56", faint: "#606770", card: "#F0F2F5" };
/* 預覽用圖：與排程器 scripts/social/core.mjs imagesFor() 相同——頻道自己的 imageUrls 優先，
   其次貼文層 imageUrls，最後退回單張 imageUrl。Claude 排程素材的 imageUrl 只是縮圖（第一張），
   實際發布的是各頻道 imageUrls，預覽必須照這個順序取圖才會和發布結果一致。 */
const SOC_MAX_IMAGES = { fb: 10, ig: 10, th: 20 };
/* 預覽圖載入失敗時依序改走鏡像 CDN（raw.githubusercontent.com 在部分網路／DNS 打不開；
   同一 commit SHA 的檔案內容相同）。全部失敗才淡化顯示。實際發布仍用原網址（Meta 由伺服器端下載）。 */
function socImgMirrors(u) {
  const m = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(String(u || ""));
  return m ? [`https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${m[4]}`, `https://cdn.statically.io/gh/${m[1]}/${m[2]}/${m[3]}/${m[4]}`] : [];
}
function socImgErr(e) {
  const el = e.currentTarget;
  if (!el.dataset.orig) el.dataset.orig = el.getAttribute("src") || "";
  const alts = socImgMirrors(el.dataset.orig);
  const i = Number(el.dataset.alt || 0);
  if (i < alts.length) { el.dataset.alt = String(i + 1); el.src = alts[i]; return; }
  el.style.opacity = 0.25;
}
function socImagesFor(post, ch) {
  const c = (post && post[ch]) || {};
  const pick = Array.isArray(c.imageUrls) && c.imageUrls.length ? c.imageUrls
    : Array.isArray(post && post.imageUrls) && post.imageUrls.length ? post.imageUrls
    : post && post.imageUrl ? [post.imageUrl] : [];
  return pick.map((u) => String(u || "").trim()).filter(Boolean).slice(0, SOC_MAX_IMAGES[ch] || 10);
}
/* FB 多圖版型：1 張滿版；2 張左右；3 張上 1 下 2；4 張以上 2×2，第 4 格疊「+N」 */
function SocFbPhotoGrid({ urls, bg, line }) {
  const n = urls.length;
  const cell = (u, i, extra) => (
    <a key={u + i} href={u} target="_blank" rel="noopener" style={{ position: "relative", display: "block", overflow: "hidden", background: bg }}>
      <img src={u} alt={`圖 ${i + 1}`} style={{ display: "block", width: "100%", height: n === 1 ? "auto" : "100%", objectFit: n === 1 ? "contain" : "cover", objectPosition: "top center" }} onError={socImgErr} />
      {extra ? <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(0,0,0,.45)", color: "#fff", fontSize: 28, fontWeight: 700 }}>+{extra}</span> : null}
    </a>
  );
  if (n === 1) return <div style={{ borderTop: "1px solid " + line }}>{cell(urls[0], 0)}</div>;
  if (n === 2) return <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2, height: 250, borderTop: "1px solid " + line }}>{urls.map((u, i) => cell(u, i))}</div>;
  if (n === 3) return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gridTemplateRows: "260px 170px", gap: 2, borderTop: "1px solid " + line }}>
      <div style={{ gridColumn: "1 / span 2", display: "grid" }}>{cell(urls[0], 0)}</div>
      {cell(urls[1], 1)}{cell(urls[2], 2)}
    </div>
  );
  return <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gridAutoRows: 200, gap: 2, borderTop: "1px solid " + line }}>{urls.slice(0, 4).map((u, i) => cell(u, i, i === 3 && n > 4 ? n - 4 : 0))}</div>;
}
/* IG／Threads 輪播預覽：第一張大圖＋張數標記，下方依序列出全部圖卡 */
function SocCarouselPreview({ urls }) {
  if (!urls.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ position: "relative" }}>
        <img key={urls[0]} src={urls[0]} alt="圖 1" style={{ display: "block", width: "100%", borderRadius: "var(--radius-md)", background: "var(--night-700)" }} onError={socImgErr} />
        {urls.length > 1 ? <span style={{ position: "absolute", top: 8, right: 8, padding: "2px 8px", borderRadius: 999, background: "rgba(0,0,0,.6)", color: "#fff", fontSize: 12 }}>1/{urls.length}</span> : null}
      </div>
      {urls.length > 1 ? <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {urls.map((u, i) => <a key={u + i} href={u} target="_blank" rel="noopener"><img src={u} onError={socImgErr} alt={`圖 ${i + 1}`} style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 6, background: "var(--night-700)", outline: i === 0 ? "2px solid var(--brand)" : "none" }} /></a>)}
      </div> : null}
    </div>
  );
}
/* 審核用：IG／Threads 圖卡＋文案預覽（Claude 排程素材每個平台各有圖卡與文案，審核時一併檢視） */
const SOC_CH_LIMIT = { ig: 2200, th: 500 };
function SocChannelReview({ p }) {
  const chans = [["ig", "Instagram"], ["th", "Threads"]].filter(([c]) => p && p[c] && p[c].enabled);
  if (!chans.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {chans.map(([c, label]) => {
        const urls = socImagesFor(p, c);
        const cap = String(p[c].caption || "");
        const over = cap.length > SOC_CH_LIMIT[c];
        return (
          <div key={c}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
              <span className="ad-lbl" style={{ margin: 0 }}>{label} 圖卡與文案</span>
              <span style={{ fontSize: 11.5, color: over ? "var(--danger, #e66)" : "var(--text-4)" }}>{cap.length} / {SOC_CH_LIMIT[c]} 字{p[c].state ? `・${p[c].state}` : ""}</span>
            </div>
            {urls.length ? <SocCarouselPreview urls={urls} /> : <div style={{ fontSize: 12, color: c === "ig" ? "var(--warning)" : "var(--text-4)" }}>{c === "ig" ? "IG 貼文必須有圖卡，目前沒有圖。" : "無圖卡（純文字貼文）"}</div>}
            <div style={{ marginTop: 8, whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.7, color: "var(--text-2)", background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", padding: "10px 12px", maxHeight: 320, overflow: "auto" }}>{cap || "（無文案）"}</div>
          </div>
        );
      })}
    </div>
  );
}
/* 審核用：Podcast 單集（音檔試聽＋show notes；核准後上傳 GitHub Releases 並寫入 podcast.xml） */
function SocPodcastReview({ p }) {
  const pc = p && p.pc;
  if (!pc || !pc.enabled) return null;
  const drive = pc.audioDriveId ? `https://drive.google.com/file/d/${pc.audioDriveId}/view` : "";
  const src = pc.enclosureUrl || pc.audioUrl || "";
  const mmss = (x) => (x ? `${Math.floor(x / 60)} 分 ${Math.round(x % 60)} 秒` : "自動偵測");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontWeight: 800, color: "var(--text-1)", fontSize: 14 }}>{pc.title || p.title || "（未命名集數）"}</div>
      <div style={{ fontSize: 12, color: "var(--text-3)" }}>長度：{mmss(pc.duration)}{pc.episode ? `・第 ${pc.episode} 集` : ""}・狀態：{pc.state || "draft"}{pc.error ? <span style={{ color: "var(--danger, #e66)" }}>・{String(pc.error.message || pc.error)}</span> : null}</div>
      {src && /^https:/.test(src) && !/drive\.google|usercontent\.google/.test(src) ? <audio controls preload="none" src={src} style={{ width: "100%" }} /> : null}
      {drive ? <a href={drive} target="_blank" rel="noopener" style={{ fontSize: 12.5, color: "var(--info)" }}>在 Google Drive 試聽音檔（{pc.audioName || "音檔"}）↗</a> : null}
      {!src && !drive ? <div style={{ fontSize: 12, color: "var(--warning)" }}>尚未指定音檔。</div> : null}
      <div style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.7, color: "var(--text-2)", background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-md)", padding: "10px 12px", maxHeight: 260, overflow: "auto" }}>{pc.caption || "（無 show notes）"}</div>
      <div style={{ fontSize: 11.5, color: "var(--text-4)", lineHeight: 1.6 }}>核准後於預定時間前 5 分鐘內上架：音檔存 GitHub Releases、集數寫入 podcast.xml（Apple／Spotify 數小時內抓到）。RSS 上架後各平台會留存，請確認內容再核准。</div>
    </div>
  );
}
function SocFbPreview({ p }) {
  const imgs = socImagesFor(p, "fb");
  const isPhoto = imgs.length > 0;
  const text = isPhoto ? [p.fb.caption, p.fb.link].filter(Boolean).join("\n\n") : p.fb.caption;
  return (
    <div className="soc-fbp" style={{ background: FBP.bg, color: FBP.text, borderRadius: 12, width: "100%", maxWidth: 500, overflow: "hidden", border: "1px solid " + FBP.line, fontFamily: "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', system-ui, -apple-system, sans-serif", WebkitFontSmoothing: "auto", textRendering: "optimizeLegibility", boxShadow: "0 4px 18px rgba(0,0,0,.35)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px 10px" }}>
        <img src={SOC_SITE_BASE + "assets/avatar.jpg"} alt="" style={{ width: 40, height: 40, borderRadius: "50%", objectFit: "cover", background: FBP.card }} />
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, color: FBP.text }}>艾倫報報</div>
          <div style={{ color: FBP.sub, fontSize: 12.5, fontWeight: 500 }}>{p.scheduledAt ? fmtLocal(p.scheduledAt) : "立即"} · 🌐</div>
        </div>
      </div>
      <div style={{ padding: "0 16px 14px", fontSize: 15.5, fontWeight: 500, lineHeight: 1.65, letterSpacing: ".01em", whiteSpace: "pre-wrap", wordBreak: "break-word", color: FBP.text }}>{text || <span style={{ color: FBP.faint }}>（尚無內文）</span>}</div>
      {isPhoto ? (
        <SocFbPhotoGrid urls={imgs} bg={FBP.card} line={FBP.line} />
      ) : p.fb.link ? (
        <div style={{ background: FBP.card, borderTop: "1px solid " + FBP.line, padding: "10px 16px" }}>
          <div style={{ color: FBP.sub, fontSize: 12, textTransform: "uppercase" }}>{(() => { try { return new URL(p.fb.link).hostname; } catch (e) { return ""; } })()}</div>
          <div style={{ fontWeight: 700, fontSize: 15, color: FBP.text }}>{p.title || "連結預覽由 Facebook 抓取頁面 OG 標籤產生"}</div>
        </div>
      ) : null}
    </div>
  );
}

/* soc-manual:start */
/* 手動發布模式（2026-12-05）：官方 API 無法使用時（Token 失效、App 受限），在審核頁複製各平台文案、
   下載圖卡，自行貼到平台後按「標記已手動發布」。標記＝把該平台寫成 published（manual: true），
   排程器不再處理它（plan 為 noop），整筆的 queueState 依各平台狀態重算——不必改排程器。
   純函式，測試 scripts/social/manual.test.mjs（queueState 規則須與 scripts/social/core.mjs 的 nextQueueState 一致）。 */
const SOC_MANUAL_CH = ["fb", "ig", "th"];
const SOC_MANUAL_LABEL = { fb: "Facebook", ig: "Instagram", th: "Threads" };
const SOC_MANUAL_FROM = ["draft", "approved", "failed"]; // 這些狀態才可標記；送出中／已交 Meta 排程／取消中不可（避免重複貼文）
const SOC_MANUAL_LOCK_MS = 15 * 60 * 1000;
const SOC_Q_CHANNELS = ["fb", "ig", "th", "yt", "pc"];
const SOC_Q_ACTIVE = {
  fb: ["approved", "publishing", "scheduled", "cancel_requested"],
  ig: ["approved", "processing", "publishing", "cancel_requested"],
  th: ["approved", "processing", "publishing", "cancel_requested"],
  yt: ["approved", "publishing", "scheduled", "cancel_requested"],
  pc: ["approved", "publishing", "cancel_requested"],
};
function socQueueState(post) {
  const c = (ch) => (post && post[ch]) || {};
  const en = SOC_Q_CHANNELS.filter((ch) => c(ch).enabled);
  if (en.some((ch) => SOC_Q_ACTIVE[ch].includes(c(ch).state))) return "pending";
  if (en.length && en.every((ch) => !c(ch).state || c(ch).state === "draft")) return "draft";
  return "done";
}
/* 要貼到平台的文字：FB 與排程器的照片貼文一致（連結接在內文最後）；IG／Threads 用各自文案 */
function socManualText(post, ch) {
  const c = (post && post[ch]) || {};
  return ch === "fb" ? [c.caption, c.link].map((x) => String(x || "").trim()).filter(Boolean).join("\n\n") : String(c.caption || "");
}
/* 可否標記；回傳空字串＝可以，否則為原因 */
function socManualBlock(post, ch, now) {
  const c = post && post[ch];
  if (!c || !c.enabled) return "這個平台沒有啟用。";
  if (post.queueState === "rejected") return "貼文已退回，請先重新送審。";
  const st = c.state || "draft";
  if (st === "published") return "這個平台已經發布。";
  if (!SOC_MANUAL_FROM.includes(st)) return st === "scheduled" ? "已交給 Meta 排程，請先取消排程再標記，以免重複貼文。" : "排程器正在處理這個平台，請稍後再試。";
  const at = Date.parse((post.lock && post.lock.at) || "");
  if (post.lock && post.lock.by && isFinite(at) && now - at < SOC_MANUAL_LOCK_MS) return "排程器正在處理這則貼文，請 15 分鐘後再試。";
  return "";
}
/* 貼文連結（選填）：只收 https，其餘視為沒填 */
function socManualUrl(u) {
  const s = String(u || "").trim();
  return /^https:\/\/[^\s]+$/i.test(s) ? s : "";
}
/* 標記已手動發布的寫入內容（'fb.state' 這類欄位路徑） */
function socManualPatch(post, ch, opt) {
  const o = opt || {}, t = new Date(o.now || Date.now()).toISOString();
  const after = Object.assign({}, post, { [ch]: Object.assign({}, post[ch], { state: "published" }) });
  return {
    [ch + ".state"]: "published", [ch + ".manual"]: true, [ch + ".publishedAt"]: t,
    [ch + ".permalink"]: socManualUrl(o.url) || null, [ch + ".error"]: null,
    "review.manualBy": o.by || "", "review.manualAt": t,
    queueState: socQueueState(after), lock: { by: null, at: null }, updatedAt: t,
  };
}
/* 取消手動標記：只對手動標記的平台有效，退回草稿 */
function socManualUndoPatch(post, ch, now) {
  const c = post && post[ch];
  if (!c || !c.manual || c.state !== "published") return null;
  const t = new Date(now || Date.now()).toISOString();
  const after = Object.assign({}, post, { [ch]: Object.assign({}, c, { state: "draft" }) });
  return { [ch + ".state"]: "draft", [ch + ".manual"]: false, [ch + ".publishedAt"]: null, [ch + ".permalink"]: null, queueState: socQueueState(after), updatedAt: t };
}
/* 下載檔名：<貼文代號>_<平台>_<序號>.<副檔名> */
function socManualFileName(post, ch, i, url) {
  const base = String((post && (post.id || post.title)) || "post").replace(/[^\w一-鿿-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "post";
  const m = /\.(png|jpe?g|webp|gif)(?:[?#]|$)/i.exec(String(url || ""));
  return base + "_" + ch.toUpperCase() + "_" + String(i + 1).padStart(2, "0") + "." + (m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg");
}
/* 各平台自動發布開關（aurora_social_meta/publish_settings 的 auto.{fb,ig,th}）：與 core.mjs 的 autoOffChannels 一致——
   只有明確設為 false 才算關閉；寫入時三個欄位都寫成布林值（符合 firestore.rules 的 validPublishSettings） */
const SOC_AUTO_CH = ["fb", "ig", "th"];
function socAutoOff(settings) {
  const a = settings && typeof settings === "object" && settings.auto && typeof settings.auto === "object" ? settings.auto : {};
  return SOC_AUTO_CH.filter((ch) => a[ch] === false);
}
function socAutoPayload(settings, ch, on, who, nowIso) {
  const off = socAutoOff(settings);
  const auto = {};
  for (const c of SOC_AUTO_CH) auto[c] = c === ch ? !!on : !off.includes(c);
  return { auto, updatedAt: nowIso, updatedBy: String(who || "") };
}
/* soc-manual:end */

/* 下載圖卡：先抓成 blob 再存檔（跨網域的 <a download> 會被瀏覽器忽略）；抓不到就開新分頁讓使用者另存 */
async function socDownloadImages(post, ch, urls) {
  let saved = 0, opened = 0;
  for (let i = 0; i < urls.length; i++) {
    const tries = [urls[i]].concat(socImgMirrors(urls[i]));
    let blob = null;
    for (const u of tries) {
      try { const r = await fetch(u, { mode: "cors" }); if (r.ok) { blob = await r.blob(); break; } } catch (e) { /* 換下一個來源 */ }
    }
    if (!blob) { window.open(urls[i], "_blank", "noopener"); opened++; continue; }
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href; a.download = socManualFileName(post, ch, i, urls[i]);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
    saved++;
    await new Promise((ok) => setTimeout(ok, 350)); // 連續下載間隔，避免瀏覽器擋下
  }
  return { saved, opened };
}
const SOC_MANUAL_OPEN = {
  fb: { label: "開啟 Meta Business Suite ↗", url: "https://business.facebook.com/latest/home" },
  ig: { label: "開啟 Instagram ↗", url: "https://www.instagram.com/" },
  th: { label: "開啟 Threads ↗", url: "https://www.threads.com/" },
};
/* 自動發布開關（審核列表與審核頁共用）：關閉的平台排程器不發，改用下方「手動發布模式」 */
const SOC_AUTO_LABEL = { fb: "Facebook 粉專", ig: "Instagram", th: "Threads" };
function SocAutoSwitches({ settings, busy, canEdit, onToggle, compact }) {
  const off = socAutoOff(settings);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontWeight: 800, color: "var(--text-1)", fontFamily: "var(--font-display)" }}>自動發布設定</div>
        {settings && settings.updatedAt ? <span style={{ color: "var(--text-4)", fontSize: 11, fontFamily: "var(--font-mono)" }}>更新 {fmtLocal(settings.updatedAt)}</span> : null}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        {SOC_AUTO_CH.map((ch) => {
          const on = !off.includes(ch);
          return (
            <button key={ch} className="ad-btn ghost" disabled={busy || !canEdit || settings == null} onClick={() => onToggle(ch, !on)}
              title={on ? "目前由排程器自動發布，按一下改為手動發布" : "目前只能手動發布，按一下恢復自動發布"}
              style={{ padding: "6px 12px", fontSize: 12.5, display: "inline-flex", gap: 8, alignItems: "center",
                borderColor: on ? "var(--border-aurora)" : "var(--border)", background: on ? "var(--brand-soft)" : "transparent",
                color: on ? "var(--text-1)" : "var(--text-4)" }}>
              <span aria-hidden="true" style={{ width: 26, height: 14, borderRadius: 7, position: "relative", flex: "none",
                background: on ? "var(--success)" : "var(--night-700)", border: "1px solid var(--border-strong)" }}>
                <span style={{ position: "absolute", top: 1, left: on ? 13 : 1, width: 10, height: 10, borderRadius: 5, background: "var(--text-1)" }} />
              </span>
              {SOC_AUTO_LABEL[ch]}・{on ? "自動" : "手動"}
            </button>
          );
        })}
      </div>
      {compact ? null : (
        <div style={{ color: "var(--text-4)", fontSize: 11.5, lineHeight: 1.7, marginTop: 8 }}>
          關閉的平台，核准後排程器不會送出（貼文停在「已核准」等你），請用審核頁的「手動發布模式」複製文案、下載圖卡，發完按「標記已手動發布」。Token 有問題的平台關閉後，排程器也不再為它亮紅燈。已交給 Meta 原生排程的 FB 貼文仍會照時間發出。
        </div>
      )}
    </div>
  );
}
/* 手動發布區塊（審核頁右欄）：每個啟用的平台一列——複製文案、下載圖卡、開平台、貼文連結（選填）、標記已手動發布 */
function SocManualPublish({ p, busy, onCopy, onDownload, onMark, onUndo, autoOff = [] }) {
  const [urls, setUrls] = useState({});
  const chans = SOC_MANUAL_CH.filter((ch) => p && p[ch] && p[ch].enabled);
  if (!chans.length || p.queueState === "rejected") return null;
  const row = { borderTop: "1px solid var(--border)", paddingTop: 12, marginTop: 12 };
  return (
    <div>
      <div style={{ fontWeight: 800, color: "var(--text-1)", fontFamily: "var(--font-display)", marginBottom: 6 }}>手動發布模式</div>
      <div style={{ color: "var(--text-4)", fontSize: 11.5, lineHeight: 1.7 }}>
        官方 API 無法使用時（Token 異常、App 受限）改用這裡：複製文案、下載圖卡，自行貼到平台後按「標記已手動發布」。標記後排程器不再處理該平台，貼文不會停在排程中或失敗。
      </div>
      {chans.map((ch) => {
        const c = p[ch], st = c.state || "draft";
        const imgs = socImagesFor(p, ch);
        const text = socManualText(p, ch);
        const block = socManualBlock(p, ch, Date.now());
        const done = st === "published";
        return (
          <div key={ch} style={row}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              <span style={{ fontWeight: 800, color: "var(--text-2)", fontSize: 13.5 }}>{SOC_MANUAL_LABEL[ch]}{autoOff.includes(ch) && !done ? <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 700, color: "var(--illumination)" }}>自動發布已關閉・請手動發布</span> : null}</span>
              <span style={{ fontSize: 11.5, color: done ? "var(--success)" : st === "failed" ? "var(--danger)" : "var(--text-4)" }}>
                {done ? (c.manual ? "已發布（手動標記）" : "已發布") : (st === "processing" ? "處理中" : SOC_FB_META[st] ? SOC_FB_META[st].label : st)}・{text.length} 字・{imgs.length} 張圖
              </span>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="ad-btn" disabled={busy || !text} onClick={() => onCopy(ch, text)}>複製文案</button>
              <button className="ad-btn" disabled={busy || !imgs.length} onClick={() => onDownload(ch, imgs)}>下載圖卡{imgs.length > 1 ? `（${imgs.length} 張）` : ""}</button>
              <a className="ad-btn ghost" href={SOC_MANUAL_OPEN[ch].url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>{SOC_MANUAL_OPEN[ch].label}</a>
            </div>
            {done ? (
              <div style={{ marginTop: 8, fontSize: 12.5, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                {socManualUrl(c.permalink) ? <a href={socManualUrl(c.permalink)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--brand)" }}>查看貼文 ↗</a> : null}
                {c.manual ? <button className="ad-btn ghost" style={{ padding: "4px 10px", fontSize: 12 }} disabled={busy} onClick={() => onUndo(ch)}>取消手動標記</button> : null}
              </div>
            ) : (
              <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input className="ad-in" style={{ flex: "1 1 200px", minWidth: 0 }} value={urls[ch] || ""} onChange={(e) => setUrls((u) => ({ ...u, [ch]: e.target.value }))} placeholder="貼文連結（選填，https://…）" />
                <button className="ad-btn primary" disabled={busy || !!block} onClick={() => onMark(ch, urls[ch] || "")}>✓ 標記已手動發布</button>
              </div>
            )}
            {!done && block ? <div style={{ marginTop: 6, fontSize: 11.5, color: "var(--illumination)" }}>{block}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

function SocialPanel() {
  const [meta, setMeta] = useState(null);
  const [pubSet, setPubSet] = useState(null); // 各平台自動發布開關
  const [directSet, setDirectSet] = useState(null); // 免審直發設定（admin/direct-publish.jsx）
  const [sel, setSel] = useState(null);
  const [filter, setFilter] = useState("review");
  const [when, setWhen] = useState(""); // datetime-local
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");

  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const isOwnerUser = who === OWNER_EMAIL;

  const [loadAll, setLoadAll] = useState(false); // false：只讀近 SOC_REVIEW_DAYS 天有異動＋排程中（省 Firestore 讀取）
  const posts = useSocPosts({ days: SOC_REVIEW_DAYS, all: loadAll });
  const list = posts.rows && posts.rows.sort((a, b) => String(b.scheduledAt || b.createdAt || "").localeCompare(String(a.scheduledAt || a.createdAt || "")));
  const loadMeta = useCallback(async () => {
    await Promise.all([[SOC_META_DOC, setMeta], [SOC_SETTINGS_DOC, setPubSet], ["aurora_social_meta/direct_publish", setDirectSet]].map(async ([path, put]) => {
      try { const d = await db.doc(path).get(); put(d.exists ? d.data() : {}); } catch (ex) { put({}); }
    }));
  }, []);
  useEffect(() => { loadMeta(); }, [loadMeta]);
  const syncPosts = posts.reload;
  const load = () => { setErr(""); syncPosts(); loadMeta(); };
  const [shown, setShown] = useState(SOC_LIST_PAGE); // 列表一次只畫一頁，避免同時下載上百張原尺寸圖卡
  useEffect(() => { setShown(SOC_LIST_PAGE); }, [filter, loadAll]);

  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 3600); };
  const selRef = useRef(null); selRef.current = sel;
  const selOf = (r) => ({
    id: r.id, updatedAt: r.updatedAt || "", // 寫入前比對版本用（socStore.guardedUpdate）
    title: r.title || "", imageUrl: r.imageUrl || "", scheduledAt: r.scheduledAt || "",
    autoHold: r.autoHold || null,
    queueState: r.queueState || "draft", note: r.note || "", source: r.source || { type: "manual" },
    fb: Object.assign({ enabled: true, caption: "", link: "", state: "draft", attempts: 0 }, r.fb || {}),
    ig: r.ig || null, th: r.th || null, // 內容中控台建立的 IG／Threads 頻道，核准與撤回時一併處理
    pc: r.pc || null, // Podcast 單集（Drive 送審包或中控台建立），核准與撤回時一併處理
    imageUrls: Array.isArray(r.imageUrls) ? r.imageUrls : null, // 手動發布下載圖卡時與排程器取圖順序一致
    music: r.music || null, // PilotOne Reels 配樂與授權（reels-build.mjs 寫入）
  });
  const open = (r) => {
    setSel(selOf(r));
    setWhen(isoToLocalInput(r.scheduledAt));
    setErr(""); setToast("");
    // 畫面先用快取，背景向伺服器確認這一筆是否為最新
    socStore.refreshOne(r.id).then((n) => {
      const cur = selRef.current;
      if ((n && n.updatedAt === r.updatedAt) || !cur || cur.id !== r.id || cur.updatedAt !== (r.updatedAt || "")) return;
      if (!n) { setSel(null); setErr("這則貼文已在別處刪除。"); }
      else if (cur.__edited) setErr("這則貼文剛剛在別處更新過；你正在編輯的是舊版，請返回列表重新開啟後再修改。");
      else { setSel(selOf(n)); setWhen(isoToLocalInput(n.scheduledAt)); }
    }).catch(() => {});
  };
  const setF = (k, v) => setSel((s) => ({ ...s, __edited: true, [k]: v }));
  const setFb = (k, v) => setSel((s) => ({ ...s, __edited: true, fb: { ...s.fb, [k]: v } }));
  /* 「返回審核列表」：回到列表並切到「待審核」，方便接著審下一則；核准／退回成功後也自動呼叫 */
  const backToReview = () => { setSel(null); setFilter("review"); load(); };

  const st = sel ? socFbState(sel) : "draft";
  const editable = sel && isOwnerUser && (sel.__new || SOC_EDITABLE.includes(st) || sel.queueState === "rejected");

  const contentPayload = (s) => ({
    title: s.title || "", imageUrl: (s.imageUrl || "").trim(), note: s.note || "",
    "fb.enabled": !!s.fb.enabled, "fb.caption": s.fb.caption || "", "fb.link": (s.fb.link || "").trim(),
    updatedAt: new Date().toISOString(),
  });

  /* 儲存；成功回傳 { id, updatedAt }（新貼文為剛建立的 id），失敗回傳 false */
  const saveDraft = async (silent) => {
    setBusy(true); setErr("");
    let id = sel.id, updatedAt = sel.updatedAt;
    try {
      if (sel.__new) {
        const now = new Date().toISOString();
        const doc = {
          title: sel.title || "", imageUrl: (sel.imageUrl || "").trim(), note: sel.note || "",
          scheduledAt: "", queueState: "draft", source: sel.source || { type: "manual" },
          fb: { enabled: !!sel.fb.enabled, caption: sel.fb.caption || "", link: (sel.fb.link || "").trim(), state: "draft", attempts: 0, error: null, postId: null },
          ig: { enabled: false, state: "skipped" }, lock: { by: null, at: null }, createdAt: now, updatedAt: now,
        };
        id = (await db.collection(SOC_COLL).add(doc)).id;
        socStore.put(id, doc); updatedAt = now;
      } else {
        const upd = contentPayload(sel);
        await socStore.guardedUpdate(id, sel.updatedAt, upd); updatedAt = upd.updatedAt;
      }
      setSel((s) => ({ ...s, __new: false, __edited: false, id, updatedAt }));
      if (!silent) flash("已儲存草稿 ✓");
      setBusy(false); return { id, updatedAt };
    } catch (ex) { setErr("儲存失敗：" + errText(ex)); setBusy(false); return false; }
  };

  const validate = () => {
    const pcOn = !!(sel.pc && sel.pc.enabled && sel.pc.state !== "published");
    if (pcOn && !/^https:\/\//i.test(String(sel.pc.audioUrl || "").trim()) && !sel.pc.audioDriveId) return "Podcast 缺少音檔（https 網址或 Drive 檔案），請到 PilotOne 中控台的 Podcast 分頁補上。";
    if (!sel.fb.enabled) return pcOn ? "" : "請勾選「發布到 Facebook 粉專」（Podcast 單集請到 PilotOne 中控台編修）。";
    if (!(sel.fb.caption || "").trim() && !(sel.imageUrl || "").trim()) return "請至少填寫貼文內文或圖片。";
    if (sel.imageUrl && !/^https:\/\//i.test(sel.imageUrl.trim())) return "圖片需為 https:// 開頭的公開網址（Meta 會直接下載）。";
    if (sel.fb.link && !/^https?:\/\//i.test(sel.fb.link.trim())) return "連結需為完整網址（https://…）。";
    return "";
  };

  /* 核准：寫入時間、狀態，queueState=pending 交給排程器 */
  const approve = async (iso, msg) => {
    const v = validate(); if (v) { setErr(v); return; }
    // 既有貼文：內容與核准合併成一次寫入；新貼文先建立再核准
    const saved = sel.__new ? await saveDraft(true) : { id: sel.id, updatedAt: sel.updatedAt };
    if (!saved) return;
    setBusy(true); setErr("");
    try {
      const upd = {
        ...contentPayload(sel),
        scheduledAt: iso, queueState: "pending", "fb.state": "approved", "fb.attempts": 0, "fb.error": null,
        "review.approvedAt": new Date().toISOString(), "review.by": who, lock: { by: null, at: null },
        updatedAt: new Date().toISOString(),
      };
      for (const ch of ["ig", "th", "pc"]) if (sel[ch] && sel[ch].enabled && sel[ch].state !== "published") {
        Object.assign(upd, { [ch + ".state"]: "approved", [ch + ".attempts"]: 0, [ch + ".error"]: null }, ch === "pc" ? {} : { [ch + ".containerId"]: null });
      }
      await socStore.guardedUpdate(saved.id, saved.updatedAt, upd);
      const kicked = await socRequestPublishRun(who);
      // 審核送出成功：直接導回審核列表（待審核），提示訊息顯示在列表上方
      backToReview(); flash(msg + (kicked ? "（已請排程器約 5 分鐘內執行）" : ""));
    } catch (ex) { setErr("核准失敗：" + errText(ex)); }
    setBusy(false);
  };
  const approveScheduled = () => {
    const iso = localInputToIso(when);
    if (!iso) { setErr("請先選擇發文時間。"); return; }
    if (Date.parse(iso) < Date.now() - 60000) { setErr("發文時間已過；若要馬上發，請按「立即發布」。"); return; }
    const lead = (Date.parse(iso) - Date.now()) / 60000;
    approve(iso, lead >= SOC_NATIVE_MIN_MIN
      ? `已核准 ✓ 下一輪排程器（約 10 分鐘內）會交給 Meta 於 ${fmtLocal(iso)} 準時發出`
      : `已核准 ✓ 不足 ${SOC_NATIVE_MIN_MIN} 分鐘，將由排程器於下一輪直接發出（約 10 分鐘內，尖峰可能延遲）`);
  };
  const approveNow = () => {
    const v = validate(); if (v) { setErr(v); return; } // 先驗證，避免確認後才報錯
    if (!window.confirm("確認立即發布到 Facebook 粉專？排程器下一輪（約 10 分鐘內）送出，送出後即公開。")) return;
    approve(new Date().toISOString(), "已核准立即發布 ✓ 排程器下一輪送出");
  };

  /* 撤回尚未送出的核准：用 transaction 確認排程器沒有正在處理 */
  const withdraw = async () => {
    setBusy(true); setErr("");
    const ref = db.collection(SOC_COLL).doc(sel.id);
    try {
      const done = await db.runTransaction(async (tx) => {
        const d = (await tx.get(ref)).data() || {};
        const lockAt = Date.parse((d.lock && d.lock.at) || "");
        if ((d.fb && d.fb.state) !== "approved" || (d.lock && d.lock.by && isFinite(lockAt) && Date.now() - lockAt < 15 * 60000)) return null;
        const upd = { queueState: "draft", "fb.state": "draft", updatedAt: new Date().toISOString() };
        for (const ch of ["ig", "th", "pc"]) if (d[ch] && d[ch].state === "approved") upd[ch + ".state"] = "draft";
        tx.update(ref, upd);
        return { d, upd };
      });
      if (done) { const n = socStore.applyPatch(Object.assign({ id: sel.id }, done.d), done.upd); socStore.put(sel.id, n); setSel(selOf(n)); flash("已撤回核准，回到待審核"); }
      else { setErr("排程器正在處理或已送出，無法撤回；請重新整理查看最新狀態（若已交給 Meta 排程，可改按「取消 Meta 排程」）。"); socStore.refreshOne(sel.id).catch(() => {}); }
    } catch (ex) { setErr("撤回失敗：" + errText(ex)); }
    setBusy(false);
  };
  /* 已交給 Meta 原生排程：請排程器刪除 Meta 端貼文 */
  const cancelNative = async () => {
    if (!window.confirm("取消 Meta 端排程？排程器下一輪會刪除 Facebook 上的排程貼文，並退回待審核。")) return;
    setBusy(true); setErr("");
    try {
      const upd = { queueState: "pending", "fb.state": "cancel_requested", updatedAt: new Date().toISOString() };
      // 尚未發出的 IG／Threads 一併取消（排程器退回草稿）
      for (const ch of ["ig", "th", "pc"]) if (sel[ch] && ["approved", "processing"].includes(sel[ch].state)) upd[ch + ".state"] = "cancel_requested";
      await socStore.guardedUpdate(sel.id, sel.updatedAt, upd);
      setSel((s) => ({ ...s, updatedAt: upd.updatedAt, queueState: "pending", fb: { ...s.fb, state: "cancel_requested" } }));
      flash("已送出取消請求，約 10 分鐘內完成");
    } catch (ex) { setErr("取消失敗：" + errText(ex)); }
    setBusy(false);
  };
  const reject = async () => {
    const note = window.prompt("退回原因（選填，供日後參考）：", sel.note || "");
    if (note === null) return;
    setBusy(true);
    try {
      await socStore.guardedUpdate(sel.id, sel.updatedAt, { queueState: "rejected", "fb.state": "draft", note, updatedAt: new Date().toISOString() });
      backToReview(); flash("已退回");
    } catch (ex) { setErr("退回失敗：" + errText(ex)); }
    setBusy(false);
  };
  const remove = async () => {
    if (sel.__new) { setSel(null); return; }
    if (!window.confirm("確定刪除這則社群貼文草稿？")) return;
    setBusy(true);
    try { await socStore.guardedUpdate(sel.id, sel.updatedAt, null); setSel(null); }
    catch (ex) { setErr("刪除失敗：" + errText(ex)); }
    setBusy(false);
  };

  /* --- 手動發布模式 --- */
  const manualCopy = async (ch, text) => {
    try { await navigator.clipboard.writeText(text); flash(SOC_MANUAL_LABEL[ch] + " 文案已複製 ✓"); }
    catch (ex) { window.prompt("複製這段文案：", text); }
  };
  const manualDownload = async (ch, urls) => {
    setBusy(true); setErr("");
    try {
      const r = await socDownloadImages(sel, ch, urls);
      flash(`${SOC_MANUAL_LABEL[ch]} 圖卡：已下載 ${r.saved} 張` + (r.opened ? `，${r.opened} 張改開新分頁（請另存圖片）` : " ✓"));
    } catch (ex) { setErr("下載失敗：" + errText(ex)); }
    setBusy(false);
  };
  /* 標記已手動發布：transaction 內重讀最新狀態再檢查，排程器正在處理就不寫 */
  const manualMark = async (ch, url) => {
    if (String(url || "").trim() && !socManualUrl(url)) { setErr("貼文連結需為 https:// 開頭的完整網址，或留空。"); return; }
    if (!window.confirm(`確認已自行把這則貼文發到 ${SOC_MANUAL_LABEL[ch]}？標記後排程器不會再發這個平台。`)) return;
    setBusy(true); setErr("");
    const ref = db.collection(SOC_COLL).doc(sel.id);
    try {
      const res = await db.runTransaction(async (tx) => {
        const d = Object.assign({ id: sel.id }, (await tx.get(ref)).data() || {});
        const why = socManualBlock(d, ch, Date.now());
        if (why) return { why };
        const upd = socManualPatch(d, ch, { url, by: who });
        tx.update(ref, upd);
        return { upd, d };
      });
      if (res.why) setErr("無法標記：" + res.why);
      else {
        socStore.put(sel.id, socStore.applyPatch(res.d, res.upd));
        setSel((s) => ({ ...s, updatedAt: res.upd.updatedAt, queueState: res.upd.queueState, [ch]: { ...s[ch], state: "published", manual: true, permalink: res.upd[ch + ".permalink"], publishedAt: res.upd[ch + ".publishedAt"], error: null } }));
        flash(SOC_MANUAL_LABEL[ch] + " 已標記為手動發布 ✓");
      }
    } catch (ex) { setErr("標記失敗：" + errText(ex)); }
    setBusy(false);
  };
  const manualUndo = async (ch) => {
    if (!window.confirm(`取消 ${SOC_MANUAL_LABEL[ch]} 的手動標記？該平台會回到待審核。`)) return;
    setBusy(true); setErr("");
    const ref = db.collection(SOC_COLL).doc(sel.id);
    let after = null;
    try {
      const upd = await db.runTransaction(async (tx) => {
        const d = Object.assign({ id: sel.id }, (await tx.get(ref)).data() || {});
        const u = socManualUndoPatch(d, ch, Date.now());
        if (u) { tx.update(ref, u); after = socStore.applyPatch(d, u); }
        return u;
      });
      if (upd) socStore.put(sel.id, after);
      if (!upd) setErr("這個平台不是手動標記的發布，無法取消。");
      else { setSel((s) => ({ ...s, updatedAt: upd.updatedAt, queueState: upd.queueState, [ch]: { ...s[ch], state: "draft", manual: false, permalink: null, publishedAt: null } })); flash("已取消手動標記"); }
    } catch (ex) { setErr("取消失敗：" + errText(ex)); }
    setBusy(false);
  };

  /* 切換某平台自動發布：寫 aurora_social_meta/publish_settings（排程器下一輪起生效，約 2 分鐘內） */
  const toggleAuto = async (ch, on) => {
    if (!on && !window.confirm(`關閉 ${SOC_AUTO_LABEL[ch]} 自動發布？\n之後核准的貼文排程器不會送到 ${SOC_AUTO_LABEL[ch]}，需在審核頁用「手動發布模式」發文並標記。`)) return;
    setBusy(true); setErr("");
    try {
      const doc = socAutoPayload(pubSet, ch, on, who, new Date().toISOString());
      await db.doc(SOC_SETTINGS_DOC).set(doc);
      setPubSet(doc);
      flash(`${SOC_AUTO_LABEL[ch]} 已改為${on ? "自動發布" : "手動發布"} ✓（排程器下一輪起生效）`);
    } catch (ex) { setErr("自動發布設定儲存失敗：" + errText(ex)); }
    setBusy(false);
  };
  const autoOff = socAutoOff(pubSet);

  const box = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16, marginBottom: 14 };
  const ownerBanner = !isOwnerUser ? (
    <div style={{ ...box, borderColor: "var(--danger)", color: "var(--danger)", fontSize: 13, lineHeight: 1.7 }}>
      目前登入為「{who || "未登入"}」，不是管理者帳號（{OWNER_EMAIL}）。社群發文佇列僅限管理者讀寫，請登出後改用管理者帳號登入。
    </div>
  ) : null;

  /* 排程器健康狀態 */
  const lastRun = meta && meta.lastRunAt ? Date.parse(meta.lastRunAt) : NaN;
  const stale = isFinite(lastRun) && Date.now() - lastRun > 45 * 60000;
  const health = (
    <div style={{ ...box, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
      <span style={{ color: "var(--text-3)" }}>排程器</span>
      {meta == null ? <span style={{ color: "var(--text-4)" }}>讀取中…</span>
        : !isFinite(lastRun) ? <span style={{ color: "var(--illumination)" }}>尚未執行過（請依 docs/SOCIAL_SOP.md 設定 Secrets）</span>
        : <span style={{ color: stale ? "var(--illumination)" : "var(--success)", fontFamily: "var(--font-mono)" }}>{stale ? "⚠ " : "● "}最後執行 {fmtLocal(meta.lastRunAt)}{stale ? "（超過 45 分鐘未執行）" : ""}</span>}
      {meta && isFinite(lastRun) ? (
        <span style={{ color: meta.tokenOk ? "var(--success)" : "var(--danger)" }}>
          {meta.tokenOk ? "● Meta Token 正常" + (meta.pageName ? "（" + meta.pageName + "）" : "") : "✕ Meta Token 異常：" + (meta.tokenError || "")}
        </span>
      ) : null}
    </div>
  );

  /* --- 列表 --- */
  if (!sel) {
    const f = SOC_FILTERS.find((x) => x.id === filter) || SOC_FILTERS[0];
    const rows = (list || []).filter(f.test);
    return (
      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>{PILOTONE.name} · 發文審核</h2>
            <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>{SOC_COLL} · 審核後自動發到 Facebook 粉專（IG／Threads 由中控台建立）</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="ad-btn ghost" onClick={load}>重新整理</button>
            <button className="ad-btn ghost" onClick={() => setLoadAll((v) => !v)} title="預設只列最近 14 天有異動與排程中的貼文，以節省 Firestore 讀取">{loadAll ? `只看近 ${SOC_REVIEW_DAYS} 天` : "載入全部"}</button>
            <button className="ad-btn primary" disabled={!isOwnerUser} onClick={() => { setSel(socBlank()); setWhen(""); setErr(""); }}>＋ 新增貼文</button>
          </div>
        </div>
        {ownerBanner}
        {health}
        {isOwnerUser ? <div style={box}><SocAutoSwitches settings={pubSet} busy={busy} canEdit={isOwnerUser} onToggle={toggleAuto} />
          <div style={{ borderTop: "1px solid var(--border)", marginTop: 12, paddingTop: 12, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, color: "var(--text-2)" }}>排程貼文直接發布：{directSet == null || !window.dpActive ? "讀取中…" : window.dpActive(directSet).length ? <strong style={{ color: "var(--success)" }}>{window.dpActive(directSet).length} 類免核准</strong> : "未啟用，全部人工核准"}</span>
            <a className="ad-btn ghost" href={PILOTONE.url + "#publish"} onClick={(e) => { if (IS_PILOTONE) { e.preventDefault(); location.hash = "#publish"; location.reload(); } }} style={{ padding: "6px 12px", fontSize: 12.5, textDecoration: "none" }}>選擇免審類別</a>
          </div></div> : null}
        {(err || posts.syncErr) && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err || posts.syncErr}</div>}
        {toast && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{toast}</div>}
        <SocSyncNote syncing={posts.syncing} hasRows={!!list} />
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {SOC_FILTERS.map((x) => (
            <button key={x.id} className="ad-btn ghost" onClick={() => setFilter(x.id)}
              style={{ padding: "6px 12px", fontSize: 12.5,
                borderColor: filter === x.id ? "var(--border-aurora)" : "var(--border)",
                background: filter === x.id ? "var(--brand-soft)" : "transparent",
                color: filter === x.id ? "var(--text-1)" : "var(--text-4)" }}>
              {x.label}（{(list || []).filter(x.test).length}）
            </button>
          ))}
        </div>
        {list == null ? <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>
          : rows.length === 0 ? <div style={{ color: "var(--text-3)", padding: 20, fontSize: 13.5, lineHeight: 1.8 }}>這個分類沒有貼文。可按「新增貼文」，或在「電子報 → Facebook / IG 貼文」分頁把某一期送進審核佇列。</div>
          : (
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
              {rows.slice(0, shown).map((r) => (
                <button key={r.id} onClick={() => open(r)} style={{ textAlign: "left", cursor: "pointer", background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 14, display: "flex", gap: 14, alignItems: "center" }}>
                  {r.imageUrl ? <img src={r.imageUrl} alt="" loading="lazy" decoding="async" style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8, flex: "none", background: "var(--night-700)" }} /> : <div style={{ width: 64, height: 64, borderRadius: 8, flex: "none", background: "var(--night-700)", display: "grid", placeItems: "center", color: "var(--text-4)", fontSize: 11 }}>無圖</div>}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                      <SocBadge r={r} />
                      {r.scheduledAt ? <span style={{ color: "var(--text-3)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>⏰ {fmtLocal(r.scheduledAt)}</span> : null}
                      {r.review && r.review.by === "auto:direct" && !["draft", "rejected"].includes(r.queueState) ? <span style={{ color: "var(--success)", fontSize: 11.5 }}>免審直接發布</span> : null}
                      {socHold(r) ? <span style={{ color: "var(--warning)", fontSize: 11.5 }}>⚠ 檢查未過，改送審核：{socHold(r).slice(0, 60)}</span> : null}
                      {r.source && r.source.type === "issue" ? <span style={{ color: "var(--intelligence)", fontSize: 11.5 }}>◆ 來自電子報</span> : null}
                      {r.fb && r.fb.error ? <span style={{ color: "var(--danger)", fontSize: 11.5 }}>⚠ {String(r.fb.error).slice(0, 40)}</span> : null}
                    </div>
                    <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 15 }}>{r.title || "（未命名）"}</div>
                    <div style={{ color: "var(--text-3)", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(r.fb && r.fb.caption) || ""}</div>
                  </div>
                </button>
              ))}
              {rows.length > shown ? <button className="ad-btn ghost" onClick={() => setShown((n) => n + SOC_LIST_PAGE)}>再顯示 {Math.min(SOC_LIST_PAGE, rows.length - shown)} 則（共 {rows.length} 則）</button> : null}
            </div>
          )}
      </div>
    );
  }

  /* --- 編輯／審核 --- */
  const capLen = (sel.fb.caption || "").length;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button className="ad-btn ghost" onClick={() => { setSel(null); load(); }}>← 返回列表</button>
          <div>
            <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 20, margin: 0 }}>{sel.__new ? "新增社群貼文" : "審核社群貼文"}</h2>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}><SocBadge r={sel} />
              {sel.fb.postId ? <span style={{ color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>post {sel.fb.postId}</span> : null}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {editable ? <button className="ad-btn" onClick={() => saveDraft()} disabled={busy}>{busy ? "處理中…" : "儲存草稿"}</button> : null}
          {editable && !sel.__new ? <button className="ad-btn ghost" onClick={reject} disabled={busy}>退回</button> : null}
          {(editable || sel.__new) && st !== "published" ? <button className="ad-btn danger" onClick={remove} disabled={busy}>{sel.__new ? "取消" : "刪除"}</button> : null}
        </div>
      </div>
      {ownerBanner}
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {toast && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{toast}</div>}
      {socHold(sel) ? <div style={{ ...box, borderColor: "var(--warning)", color: "var(--warning)", fontSize: 13, lineHeight: 1.7 }}>這一類已設為直接發布，但品質檢查沒過，所以改送審核：{socHold(sel)}</div> : null}
      {sel.fb.error ? <div style={{ ...box, borderColor: "var(--danger)", color: "var(--danger)", fontSize: 13 }}>上次錯誤（第 {sel.fb.attempts || 0} 次）：{sel.fb.error}</div> : null}
      {sel.fb.permalink ? <div style={{ ...box, fontSize: 13 }}><a href={sel.fb.permalink} target="_blank" rel="noopener" style={{ color: "var(--brand)" }}>在 Facebook 查看貼文 ↗</a></div> : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, alignItems: "start" }}>
        <div>
          <div style={box}>
            <label className="ad-lbl">內部標題（只在後台顯示）</label>
            <input className="ad-in" value={sel.title} disabled={!editable} onChange={(e) => setF("title", e.target.value)} placeholder="例：週報第 42 期 · AI 代理的記憶" />
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, color: "var(--text-2)", fontSize: 13 }}>
              <input type="checkbox" checked={!!sel.fb.enabled} disabled={!editable} onChange={(e) => setFb("enabled", e.target.checked)} /> 發布到 Facebook 粉專
            </label>
            <div style={{ marginTop: 12 }}>
              <label className="ad-lbl">FB 貼文內文（{capLen} 字）</label>
              <textarea className="ad-in" style={{ minHeight: 170, fontFamily: "var(--font-body)" }} value={sel.fb.caption} disabled={!editable} onChange={(e) => setFb("caption", e.target.value)} placeholder="貼文內文、hashtag…" />
            </div>
            <div style={{ marginTop: 12 }}>
              <label className="ad-lbl">連結（選填；有圖片時會接在內文最後）</label>
              <input className="ad-in" value={sel.fb.link} disabled={!editable} onChange={(e) => setFb("link", e.target.value)} placeholder="https://allenchen1113official.github.io/AllenI3Aurora/?issue=42" />
            </div>
          </div>
          <div style={box}>
            <label className="ad-lbl">圖片網址（https 公開網址；留空則發純文字／連結貼文）</label>
            <input className="ad-in" value={sel.imageUrl} disabled={!editable} onChange={(e) => setF("imageUrl", e.target.value)} placeholder={SOC_SITE_BASE + "assets/…"} />
            {editable ? (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                {SOC_IMAGE_PICKS.map((p) => (
                  <button key={p.path} className="ad-btn ghost" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setF("imageUrl", SOC_SITE_BASE + p.path)}>{p.label}</button>
                ))}
              </div>
            ) : null}
            <div style={{ color: "var(--text-4)", fontSize: 11.5, marginTop: 8, lineHeight: 1.7 }}>
              站內圖卡為固定檔名、每日覆寫。交給 Meta 排程時圖片會在「排程當下」上傳定格；立即發布則抓送出當下的版本。
            </div>
            {sel.fb && sel.fb.kind === "reel" && sel.fb.videoUrl ? (
              <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
                <video src={sel.fb.videoUrl} poster={sel.fb.coverUrl || undefined} controls playsInline preload="metadata"
                  style={{ width: 180, aspectRatio: "9 / 16", borderRadius: 10, background: "#000" }} />
                <div style={{ flex: "1 1 200px", display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, color: "var(--text-2)" }}>
                  <strong style={{ color: "var(--text-1)" }}>FB Reels（直式 24 秒，AI3A Agent 自動產生）</strong>
                  {sel.source && sel.source.srcId ? <span style={{ color: "var(--text-3)" }}>來源貼文：{sel.source.srcId}</span> : null}
                  <span>配樂：{sel.music ? `${sel.music.title || sel.music.id}（${sel.music.credit || sel.music.license}）` : "無（靜音）"}</span>
                  <span style={{ color: "var(--text-3)" }}>核准後於預定時間前 5 分鐘內以 FB Reels API 發布；說明文字即上方 FB 文案。</span>
                  <a className="ad-btn ghost" style={{ alignSelf: "flex-start", padding: "5px 10px", fontSize: 12 }} href={sel.fb.videoUrl} target="_blank" rel="noopener" download>下載 MP4（手動發布用）</a>
                </div>
              </div>
            ) : null}
            {[["fb", "Facebook"], ["ig", "Instagram"], ["th", "Threads"]].some(([c]) => sel[c] && Array.isArray(sel[c].imageUrls) && sel[c].imageUrls.length) ? (
              <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 6 }}>Claude 排程素材：各平台依序發布下列圖卡（多張＝FB 多圖／IG、Threads 輪播；上方圖片網址欄僅作縮圖）</div>
                {[["fb", "Facebook"], ["ig", "Instagram"], ["th", "Threads"]].filter(([c]) => sel[c] && sel[c].enabled && Array.isArray(sel[c].imageUrls) && sel[c].imageUrls.length).map(([c, label]) => (
                  <div key={c} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 11.5, color: "var(--text-3)", width: 72 }}>{label}</span>
                    {sel[c].imageUrls.map((u, i) => <a key={u + i} href={u} target="_blank" rel="noopener"><img src={u} onError={socImgErr} alt={`${label} 圖 ${i + 1}`} style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 6, background: "var(--night-700)" }} /></a>)}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          {(sel.ig && sel.ig.enabled) || (sel.th && sel.th.enabled) ? null : <div style={{ ...box, opacity: 0.55 }}>
            <div style={{ fontWeight: 800, color: "var(--text-2)", fontFamily: "var(--font-display)", fontSize: 14 }}>Instagram（第二階段開放）</div>
            <div style={{ color: "var(--text-4)", fontSize: 12, marginTop: 4 }}>IG 需兩段式容器發布且無原生排程，下一階段加入。</div>
          </div>}
        </div>

        <div>
          <div style={{ ...box, background: "var(--night-850)" }}>
            <div className="ad-lbl" style={{ marginBottom: 10 }}>Facebook 預覽</div>
            <SocFbPreview p={sel} />
          </div>
          {(sel.ig && sel.ig.enabled) || (sel.th && sel.th.enabled) ? (
            <div style={{ ...box, background: "var(--night-850)" }}>
              <div className="ad-lbl" style={{ marginBottom: 10 }}>Instagram／Threads 預覽（圖卡＋文案一併審核）</div>
              <SocChannelReview p={sel} />
            </div>
          ) : null}
          {sel.pc && sel.pc.enabled ? (
            <div style={{ ...box, background: "var(--night-850)" }}>
              <div className="ad-lbl" style={{ marginBottom: 10 }}>Podcast 單集（RSS 託管）</div>
              <SocPodcastReview p={sel} />
            </div>
          ) : null}

          {isOwnerUser && !sel.__new ? <div style={box}><SocAutoSwitches settings={pubSet} busy={busy} canEdit={isOwnerUser} onToggle={toggleAuto} compact /></div> : null}

          {isOwnerUser && (editable || sel.__new) ? (
            <div style={box}>
              <div style={{ fontWeight: 800, color: "var(--text-1)", fontFamily: "var(--font-display)", marginBottom: 10 }}>核准並排程</div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <label className="ad-lbl">發文時間（你的當地時區）</label>
                  <input className="ad-in" type="datetime-local" value={when} onChange={(e) => { setWhen(e.target.value); setErr(""); }} style={{ width: "auto" }} />
                </div>
                <button className="ad-btn primary" onClick={approveScheduled} disabled={busy}>✓ 核准排程</button>
                <button className="ad-btn" onClick={approveNow} disabled={busy}>立即發布</button>
              </div>
              <div style={{ color: "var(--text-4)", fontSize: 11.5, marginTop: 10, lineHeight: 1.7 }}>
                {SOC_NATIVE_MIN_MIN} 分鐘以後、29 天以內的時間會交給 Meta 原生排程，準時到分鐘；更近的時間由排程器下一輪直接發出（每 2 分鐘一輪）。超過 29 天者會先保留，進入範圍後再交給 Meta。
              </div>
            </div>
          ) : null}

          {isOwnerUser && !sel.__new && sel.queueState !== "rejected" && SOC_MANUAL_CH.some((ch) => sel[ch] && sel[ch].enabled) ? (
            <div style={box}>
              <SocManualPublish p={sel} busy={busy} onCopy={manualCopy} onDownload={manualDownload} onMark={manualMark} onUndo={manualUndo} autoOff={autoOff} />
            </div>
          ) : null}

          {isOwnerUser && st === "approved" ? (
            <div style={box}>
              <div style={{ color: "var(--text-2)", fontSize: 13, marginBottom: 10 }}>已核准，等待排程器送出（預定 {fmtLocal(sel.scheduledAt)}）。</div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button className="ad-btn primary" onClick={backToReview} disabled={busy}>← 返回審核列表</button>
                <button className="ad-btn ghost" onClick={withdraw} disabled={busy}>撤回核准（回到待審核）</button>
              </div>
            </div>
          ) : null}
          {isOwnerUser && st === "scheduled" ? (
            <div style={box}>
              <div style={{ color: "var(--text-2)", fontSize: 13, marginBottom: 10 }}>已交給 Meta，將於 {fmtLocal(sel.scheduledAt)} 發出。要修改內容請先取消排程。</div>
              <button className="ad-btn danger" onClick={cancelNative} disabled={busy}>取消 Meta 排程</button>
            </div>
          ) : null}
          {st === "publishing" || st === "cancel_requested" ? (
            <div style={{ ...box, color: "var(--text-3)", fontSize: 13 }}>
              <div style={{ marginBottom: 10 }}>排程器處理中，請稍後回列表查看最新結果。</div>
              <button className="ad-btn primary" onClick={backToReview} disabled={busy}>← 返回審核列表</button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ---------- 主控台 ---------- */
const HUB_NAV = "__hub"; // 內容中控台（admin/content-hub.jsx）
const MON_NAV = "__monitor"; // 排程監控（admin/schedule-monitor.jsx）
const VLOG_NAV = "__vlog"; // Vlog 影片系列（admin/vlog.jsx）
const YT_NAV = "__youtube"; // YouTube 頻道（admin/youtube.jsx）
const PN_NAV = "__podnotes"; // Podcast 重點筆記（admin/podnotes.jsx）
const DP_NAV = "__dailypick"; // 極光日報・每日來一股 分析順序（admin/dailypick.jsx）
const SC_NAV = "__compose"; // 新增社群貼文（admin/social-composer.jsx）：FB／IG／Threads 三平台編輯器
function Console({ user }) {
  const [active, setActive] = useState(() => (location.hash === "#monitor" ? MON_NAV : location.hash === "#vlog" ? VLOG_NAV : location.hash === "#youtube" ? YT_NAV : location.hash === "#podnotes" ? PN_NAV : location.hash === "#dailypick" ? DP_NAV : location.hash === "#compose" ? SC_NAV : location.hash === "#publish" ? HUB_NAV : (SECTIONS.find((x) => "#" + x.id === location.hash) || {}).id || NL_NAV));
  const sec = SECTIONS.find((s) => s.id === active);
  const HubPanel = window.ContentHubPanel; // admin/content-hub.jsx 於本檔之後載入
  const MonPanel = window.ScheduleMonitorPanel; // admin/schedule-monitor.jsx 於本檔之後載入
  const NAV = [{ id: NL_NAV, label: "電子報" }, { id: SC_NAV, label: "新增社群貼文" }, { id: HUB_NAV, label: "PilotOne 中控台" }, { id: SOC_NAV, label: "PilotOne 審核" }, { id: PC_NAV, label: "Podcast 節目" }, { id: PN_NAV, label: "Podcast 重點筆記" }, { id: VLOG_NAV, label: "Vlog 影片系列" }, { id: YT_NAV, label: "YouTube 頻道" }, { id: DP_NAV, label: "每日來一股" }, { id: SUB_NAV, label: "訂閱用戶" }, { id: CAMP_NAV, label: "寄送紀錄" }, { id: MON_NAV, label: "排程監控" }, ...SECTIONS, { id: WEALTH_NAV, label: "財富自由指數" }];
  return (
    <div>
      <header style={{ borderBottom: "1px solid var(--border)", background: "var(--night-850)", position: "sticky", top: 0, zIndex: 20 }}>
        <div className="ad-top" style={{ ...wrap, display: "flex", alignItems: "center", gap: 14, padding: "14px 20px" }}>
          <span style={{ flex: "none", display: "inline-grid", placeItems: "center", width: 34, height: 34, borderRadius: 10, background: "var(--aurora-gradient)", color: "var(--text-on-accent)", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 12 }}>AI³A</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, color: "var(--text-1)", fontSize: 16 }}>後台管理</div>
            <div style={{ color: "var(--text-3)", fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.email}</div>
          </div>
          <a className="ad-btn ghost" href="/AllenI3Aurora/" target="_blank" rel="noopener">前往網站 ↗</a>
          <button className="ad-btn" onClick={() => auth.signOut()}>登出</button>
        </div>
      </header>
      <div className="ad-shell" style={{ ...wrap, display: "flex", gap: 22, padding: "22px 20px", alignItems: "flex-start" }}>
        <nav className="ad-nav" style={{ width: 168, flex: "none", display: "flex", flexDirection: "column", gap: 4, position: "sticky", top: 78 }}>
          {NAV.map((s) => {
            const on = s.id === active;
            return (
              <button key={s.id} onClick={() => { setActive(s.id); try { history.replaceState(null, "", s.id === MON_NAV ? "#monitor" : s.id === VLOG_NAV ? "#vlog" : s.id === YT_NAV ? "#youtube" : s.id === PN_NAV ? "#podnotes" : s.id === DP_NAV ? "#dailypick" : s.id === SC_NAV ? "#compose" : SECTIONS.some((x) => x.id === s.id) ? "#" + s.id : location.pathname); } catch {} }}
                style={{ textAlign: "left", cursor: "pointer", padding: "10px 12px", borderRadius: "var(--radius-md)", fontSize: 14, fontFamily: "var(--font-display)", fontWeight: 700,
                  border: "1px solid " + (on ? "var(--border-aurora)" : "transparent"), background: on ? "var(--brand-soft)" : "transparent", color: on ? "var(--text-1)" : "var(--text-3)" }}>
                {s.label}
              </button>
            );
          })}
          <a href={PILOTONE.url} target="_blank" rel="noopener" title="以 PilotOne 產品介面開啟社群發文中控"
            style={{ marginTop: 10, padding: "8px 10px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", textDecoration: "none", display: "block" }}>
            <PilotOneLogo size={22} dense />
            <div style={{ color: "var(--text-4)", fontSize: 10.5, marginTop: 4 }}>獨立入口 ↗</div>
          </a>
        </nav>
        <main style={{ flex: 1, minWidth: 0 }}>
          {active === NL_NAV ? <NewsletterPanel />
            : active === HUB_NAV ? (HubPanel ? <HubPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : active === SOC_NAV ? <SocialPanel />
            : active === SC_NAV ? (window.SocialComposerPanel ? <window.SocialComposerPanel onReview={() => { setActive(SOC_NAV); try { history.replaceState(null, "", location.pathname); } catch {} }} /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : active === PC_NAV ? <PodcastPanel />
            : active === VLOG_NAV ? (window.VlogPanel ? <window.VlogPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : active === YT_NAV ? (window.YouTubePanel ? <window.YouTubePanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : active === PN_NAV ? (window.PodNotesPanel ? <window.PodNotesPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : active === DP_NAV ? (window.DailyPickPanel ? <window.DailyPickPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : active === SUB_NAV ? <SubscribersPanel />
            : active === CAMP_NAV ? <CampaignsPanel />
            : active === WEALTH_NAV ? <WealthPanel />
            : active === MON_NAV ? (MonPanel ? <MonPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : <SectionEditor key={sec.id} sec={sec} />}
        </main>
      </div>
    </div>
  );
}

/* ---------- PilotOne 產品殼（admin/pilotone/index.html） ----------
   同一份後台元件，只露出與社群發文相關的兩個面板，並以 PilotOne 品牌包裝。 */
const P1_VIEWS = [
  { id: SC_NAV, label: "新增貼文", hint: "FB · IG · Threads 一次發" },
  { id: HUB_NAV, label: "中控台", hint: "儀表板 · 日曆 · 內容庫 · 發布設定" },
  { id: SOC_NAV, label: "發文審核", hint: "核准／排程／撤回" },
];
function PilotOneConsole({ user }) {
  const initial = location.hash === "#review" ? SOC_NAV : location.hash === "#compose" ? SC_NAV : HUB_NAV;
  const [active, setActive] = useState(initial);
  const HubPanel = window.ContentHubPanel;
  const go = (id) => { setActive(id); try { history.replaceState(null, "", id === SOC_NAV ? "#review" : id === SC_NAV ? "#compose" : "#hub"); } catch {} };
  useEffect(() => { document.title = (active === SOC_NAV ? "發文審核" : active === SC_NAV ? "新增貼文" : "中控台") + " · PilotOne — 艾倫報報"; }, [active]);
  return (
    <div>
      <header style={{ borderBottom: "1px solid var(--border)", background: "var(--night-850)", position: "sticky", top: 0, zIndex: 20 }}>
        <div className="p1-top" style={{ ...wrap, display: "flex", alignItems: "center", gap: 14, padding: "12px 20px" }}>
          <PilotOneLogo size={38} />
          <div style={{ flex: 1 }} />
          <div className="p1-email" style={{ color: "var(--text-3)", fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 }}>{user.email}</div>
          <a className="ad-btn ghost p1-hide-sm" href="/AllenI3Aurora/admin/" title="艾倫報報 · 後台管理（電子報、Podcast、訂閱…）">後台管理</a>
          <a className="ad-btn ghost p1-hide-sm" href="/AllenI3Aurora/" target="_blank" rel="noopener">前往網站 ↗</a>
          <button className="ad-btn" onClick={() => auth.signOut()}>登出</button>
        </div>
      </header>
      <div className="p1-shell" style={{ ...wrap, display: "flex", gap: 22, padding: "22px 20px", alignItems: "flex-start" }}>
        <nav className="p1-nav" style={{ width: 176, flex: "none", display: "flex", flexDirection: "column", gap: 4, position: "sticky", top: 82 }}>
          {P1_VIEWS.map((v) => {
            const on = v.id === active;
            return (
              <button key={v.id} data-on={on ? "1" : "0"} onClick={() => go(v.id)}
                style={{ textAlign: "left", cursor: "pointer", padding: "10px 12px 10px 16px", borderRadius: "var(--radius-md)", fontFamily: "var(--font-display)",
                  border: "1px solid " + (on ? "var(--border-aurora)" : "transparent"), background: on ? "var(--brand-soft)" : "transparent" }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: on ? "var(--text-1)" : "var(--text-3)" }}>{v.label}</div>
                <div style={{ fontSize: 10.5, color: "var(--text-4)", marginTop: 2, fontFamily: "var(--font-body)" }}>{v.hint}</div>
              </button>
            );
          })}
          <div className="p1-about" style={{ marginTop: 14, padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--aurora-gradient-soft)", border: "1px solid var(--border-subtle)", color: "var(--text-3)", fontSize: 11, lineHeight: 1.6 }}>
            <div style={{ color: "var(--text-2)", fontWeight: 700, fontFamily: "var(--font-display)" }}>PilotOne 是什麼</div>
            一份主稿 → FB／IG／Threads 各自微調 → 審核排程 → 排程器自動發布並回收成效。
          </div>
          <div className="p1-about" style={{ marginTop: 10, color: "var(--text-4)", fontSize: 10.5, lineHeight: 1.6 }}>{PILOTONE.byline}</div>
        </nav>
        <main style={{ flex: 1, minWidth: 0 }}>
          {active === SOC_NAV ? <SocialPanel />
            : active === SC_NAV ? (window.SocialComposerPanel ? <window.SocialComposerPanel onReview={() => go(SOC_NAV)} /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)
            : (HubPanel ? <HubPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>)}
        </main>
      </div>
    </div>
  );
}

/* ---------- 排程監控獨立入口（admin/monitor/index.html） ----------
   同一份登入與 Firestore，只露出「排程監控」面板，手機上全寬顯示。 */
function MonitorConsole({ user }) {
  const MonPanel = window.ScheduleMonitorPanel;
  useEffect(() => { document.title = "排程監控 · 艾倫報報後台"; }, []);
  return (
    <div>
      <header style={{ borderBottom: "1px solid var(--border)", background: "var(--night-850)", position: "sticky", top: 0, zIndex: 20 }}>
        <div className="ad-top" style={{ maxWidth: 1280, margin: "0 auto", display: "flex", alignItems: "center", gap: 12, padding: "12px 16px" }}>
          <span style={{ flex: "none", display: "inline-grid", placeItems: "center", width: 34, height: 34, borderRadius: 10, background: "var(--aurora-gradient)", color: "var(--text-on-accent)", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 12 }}>AI³A</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, color: "var(--text-1)", fontSize: 16 }}>排程監控</div>
            <div style={{ color: "var(--text-3)", fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.email}</div>
          </div>
          <a className="ad-btn ghost" href="/AllenI3Aurora/admin/">後台管理</a>
          <button className="ad-btn" onClick={() => auth.signOut()}>登出</button>
        </div>
      </header>
      <main style={{ maxWidth: 1280, margin: "0 auto", padding: "18px 16px 40px" }}>
        {MonPanel ? <MonPanel /> : <div style={{ color: "var(--text-3)" }}>載入中…</div>}
      </main>
    </div>
  );
}

/* ---------- 根 ---------- */
function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!configured) { setReady(true); return; }
    const unsub = auth.onAuthStateChanged((u) => { if (!u) socStore.clear(); /* 登出即清掉本機的未發布內容 */ setUser(u); setReady(true); });
    return () => unsub();
  }, []);

  if (!configured) return <Setup />;
  if (!ready) return <Center><div style={{ color: "var(--text-3)" }}>載入中…</div></Center>;
  if (!user) return <Login />;
  return IS_MONITOR ? <MonitorConsole user={user} /> : IS_PILOTONE ? <PilotOneConsole user={user} /> : <Console user={user} />;
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
