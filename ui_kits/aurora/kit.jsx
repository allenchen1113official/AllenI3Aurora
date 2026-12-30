/* ============================================================
   艾倫報報 · Aurora UI kit — shared shell, icons & mock data
   Loaded before the screen files. Exposes globals on window.
   ============================================================ */
const NS = window.AllenAuroraDesignSystem_e6fd5f;
const { Avatar, Badge, IconButton, Tag, Button } = NS;

/* ---------- Icons (stroke, 1.9, rounded — the brand icon language) ---------- */
const mkIcon = (paths, opts = {}) => (props) => (
  <svg width={props.size || 20} height={props.size || 20} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={opts.w || 1.9} strokeLinecap="round" strokeLinejoin="round"
    style={{ display: "block", ...props.style }}>{paths}</svg>
);
const Icons = {
  home: mkIcon(<><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></>),
  paper: mkIcon(<><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></>),
  rings: mkIcon(<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="2"/></>),
  mail: mkIcon(<><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></>),
  archive: mkIcon(<><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11h14V8"/><path d="M10 12h4"/></>),
  search: mkIcon(<><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></>),
  bell: mkIcon(<><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></>),
  settings: mkIcon(<><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 0 1-4 0v-.2A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 0 1 0-4h.2A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 0 1 4 0v.2A1.6 1.6 0 0 0 15 4.6a1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-1.1 2.7V9a1.6 1.6 0 0 0 1.1 2.7z"/></>),
  chart: mkIcon(<><path d="M3 3v18h18"/><path d="m7 14 3.5-4 3 3L21 6"/></>),
  wallet: mkIcon(<><path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2"/><path d="M3 7v10a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-3"/><path d="M21 11h-4a2 2 0 0 0 0 4h4z"/></>),
  book: mkIcon(<><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19a2 2 0 0 1 2-2h13"/></>),
  headphones: mkIcon(<><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="2.5" y="14" width="4.5" height="7" rx="1.6"/><rect x="17" y="14" width="4.5" height="7" rx="1.6"/></>),
  link: mkIcon(<><path d="M9 15 15 9"/><path d="M11 6.5 13 4.5a4 4 0 0 1 6 6l-2 2"/><path d="M13 17.5 11 19.5a4 4 0 0 1-6-6l2-2"/></>),
  bulb: mkIcon(<><path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1h6c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/></>),
  bookmark: mkIcon(<><path d="M6 3h12v18l-6-4-6 4z"/></>),
  image: mkIcon(<><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-5-5-8 8"/></>),
  arrow: mkIcon(<path d="M5 12h14M13 6l6 6-6 6"/>, { w: 2.2 }),
  play: mkIcon(<><path d="M7 4v16l13-8z" fill="currentColor" stroke="none"/></>),
  ext: mkIcon(<><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M20 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4"/></>),
  cal: mkIcon(<><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/></>),
  check: mkIcon(<path d="M20 6 9 17l-5-5"/>, { w: 2.4 }),
  briefcase: mkIcon(<><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></>),
  compass: mkIcon(<><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z" fill="currentColor" stroke="none"/></>),
  sparkle: mkIcon(<><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></>),
  menu: mkIcon(<path d="M4 6h16M4 12h16M4 18h16"/>, { w: 2.2 }),
  share: mkIcon(<><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></>),
  // 社群品牌圖示（維持描邊語言）：Facebook 圓角徽章內含「f」、Instagram 相機、Threads 勾形
  facebook: mkIcon(<><rect x="3" y="3" width="18" height="18" rx="4.5"/><path d="M14.5 8H13a1.5 1.5 0 0 0-1.5 1.5V21"/><path d="M9.5 13h5"/></>),
  instagram: mkIcon(<><rect x="2.5" y="2.5" width="19" height="19" rx="5.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1.15" fill="currentColor" stroke="none"/></>),
  threads: mkIcon(<><path d="M12 21c-5 0-8-3.2-8-9s3-9 8-9c4 0 6.6 2 7.5 5"/><path d="M10 13.2c.1-1.6 1.4-2.7 3.3-2.7 2.1 0 3.4 1.3 3.4 3.1 0 2-1.5 3.2-3.7 3.2-2.6 0-4-1.8-4-4.6"/></>),
};
window.Icons = Icons;

/* ---------- 2026 年前的部落格日報（歷期彙整用） ----------
   同源 data/day-archive.json（伺服器端由部落格 content/posts 彙整）。
   於「歷期彙整」／深連結閱讀時按需載入，併入 window.KIT.issues（依 no 去重），
   以現有版面呈現；未進入相關畫面則不載入，避免拖慢儀表板。 */
window.__dayArchive = null;
window.__dayArchivePromise = null;
window.loadDayArchive = function () {
  if (window.__dayArchive) return Promise.resolve(window.__dayArchive);
  if (window.__dayArchivePromise) return window.__dayArchivePromise;
  window.__dayArchivePromise = fetch("/AllenI3Aurora/data/day-archive.json")
    .then((r) => (r.ok ? r.json() : []))
    .then((arr) => {
      const posts = Array.isArray(arr) ? arr : [];
      const list = (window.KIT.issues = window.KIT.issues || []);
      const seen = new Set(list.map((i) => String(i.no)));
      for (const p of posts) { if (!seen.has(String(p.no))) { list.push(p); seen.add(String(p.no)); } }
      window.__dayArchive = posts;
      return posts;
    })
    .catch(() => (window.__dayArchive = []));
  return window.__dayArchivePromise;
};
window.useDayArchive = function (enabled) {
  const on = enabled !== false;
  const [ready, setReady] = React.useState(!!window.__dayArchive);
  React.useEffect(() => {
    if (!on) return;
    let alive = true;
    window.loadDayArchive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [on]);
  return ready;
};

/* ---------- 歷期熱力圖（歷期彙整用） ----------
   同源 data/heatmap-archive.json（今日關注動態的熱力圖每更新一日，前一日即
   移入此彙整）。於「歷期彙整」按需載入，併入 window.KIT.issues（依 no 去重），
   以 kind「熱力圖」呈現；卡片點擊開啟該日熱力圖圖片（it.link），不走 ?issue=。 */
window.__heatmapArchive = null;
window.__heatmapArchivePromise = null;
window.loadHeatmapArchive = function () {
  if (window.__heatmapArchive) return Promise.resolve(window.__heatmapArchive);
  if (window.__heatmapArchivePromise) return window.__heatmapArchivePromise;
  window.__heatmapArchivePromise = fetch("/AllenI3Aurora/data/heatmap-archive.json")
    .then((r) => (r.ok ? r.json() : []))
    .then((arr) => {
      const maps = Array.isArray(arr) ? arr : [];
      const list = (window.KIT.issues = window.KIT.issues || []);
      const seen = new Set(list.map((i) => String(i.no)));
      for (const m of maps) { if (!seen.has(String(m.no))) { list.push(m); seen.add(String(m.no)); } }
      window.__heatmapArchive = maps;
      return maps;
    })
    .catch(() => (window.__heatmapArchive = []));
  return window.__heatmapArchivePromise;
};
window.useHeatmapArchive = function (enabled) {
  const on = enabled !== false;
  const [ready, setReady] = React.useState(!!window.__heatmapArchive);
  React.useEffect(() => {
    if (!on) return;
    let alive = true;
    window.loadHeatmapArchive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [on]);
  return ready;
};

/* ---------- 歷期台股盤前速報（歷期彙整用） ----------
   同源 data/prebrief-archive.json（今日關注動態的盤前速報每更新一日，前一日即
   移入此彙整）。於「歷期彙整」按需載入，併入 window.KIT.issues（依 no 去重），
   以 kind「盤前速報」呈現；卡片點擊開啟站內 prebrief.html?d=<YYYYMMDD>（it.link，與週報／月報同版面），不走 ?issue=。 */
window.__prebriefArchive = null;
window.__prebriefArchivePromise = null;
window.loadPrebriefArchive = function () {
  if (window.__prebriefArchive) return Promise.resolve(window.__prebriefArchive);
  if (window.__prebriefArchivePromise) return window.__prebriefArchivePromise;
  window.__prebriefArchivePromise = fetch("/AllenI3Aurora/data/prebrief-archive.json")
    .then((r) => (r.ok ? r.json() : []))
    .then((arr) => {
      const briefs = Array.isArray(arr) ? arr : [];
      const list = (window.KIT.issues = window.KIT.issues || []);
      const seen = new Set(list.map((i) => String(i.no)));
      for (const b of briefs) { if (!seen.has(String(b.no))) { list.push(b); seen.add(String(b.no)); } }
      window.__prebriefArchive = briefs;
      return briefs;
    })
    .catch(() => (window.__prebriefArchive = []));
  return window.__prebriefArchivePromise;
};
window.usePrebriefArchive = function (enabled) {
  const on = enabled !== false;
  const [ready, setReady] = React.useState(!!window.__prebriefArchive);
  React.useEffect(() => {
    if (!on) return;
    let alive = true;
    window.loadPrebriefArchive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [on]);
  return ready;
};

/* ---------- 歷期極光日報・每日來一股（歷期彙整用，2026-12-10） ----------
   同源 data/dailypick/latest.json 的 history（focus-update.yml 依分析紀錄 history.json
   自動更新）。於「歷期彙整」按需載入，併入 window.KIT.issues（依 no 去重），以 kind
   「每日來一股」呈現；卡片點擊開啟站內 dailypick.html?id=<送審包 YYYYMMDD>-<代號>（it.link）。 */
function dailyPickIssue(h) {
  if (!h || !h.id || !h.code) return null;
  const f1 = (n) => (typeof n === "number" && isFinite(n) ? n.toFixed(1) : "—");
  return {
    no: "dailypick-" + h.id, kind: "每日來一股", date: h.dateLabel || "", tone: "intelligence",
    title: "每日來一股｜" + (h.name || "") + " " + h.code + "　綜合 " + f1(h.score) + " 分",
    subtitle: [h.industry, (h.light || "") + (h.rating ? "・" + h.rating : ""), h.action ? "模型判讀：" + h.action : ""].filter(Boolean).join(" · "),
    cover: h.cover || "https://allenchen1113official.github.io/AllenI3Aurora/assets/rabbit-reading.jpeg",
    light: h.light || "", rating: h.rating || "", score: h.score,
    link: h.link || ("https://allenchen1113official.github.io/AllenI3Aurora/dailypick.html?id=" + encodeURIComponent(h.id)),
  };
}
window.dailyPickIssue = dailyPickIssue;
window.__dailyPickArchive = null;
window.__dailyPickArchivePromise = null;
window.loadDailyPickArchive = function () {
  if (window.__dailyPickArchive) return Promise.resolve(window.__dailyPickArchive);
  if (window.__dailyPickArchivePromise) return window.__dailyPickArchivePromise;
  window.__dailyPickArchivePromise = fetch("/AllenI3Aurora/data/dailypick/latest.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const picks = (d && Array.isArray(d.history) ? d.history : []).map(dailyPickIssue).filter(Boolean);
      const list = (window.KIT.issues = window.KIT.issues || []);
      const seen = new Set(list.map((i) => String(i.no)));
      for (const p of picks) { if (!seen.has(String(p.no))) { list.push(p); seen.add(String(p.no)); } }
      window.__dailyPickArchive = picks;
      return picks;
    })
    .catch(() => (window.__dailyPickArchive = []));
  return window.__dailyPickArchivePromise;
};
window.useDailyPickArchive = function (enabled) {
  const on = enabled !== false;
  const [ready, setReady] = React.useState(!!window.__dailyPickArchive);
  React.useEffect(() => {
    if (!on) return;
    let alive = true;
    window.loadDailyPickArchive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [on]);
  return ready;
};

/* ---------- 歷期台股均線多頭突破（歷期彙整用，2026-12-29） ----------
   同源 data/mabreakout.json 的 history（focus-update.yml 由送審包重建）。於「歷期彙整」按需載入，
   併入 window.KIT.issues（依 no 去重），kind「均線突破」；卡片點擊開啟 mabreakout.html?d=<YYYYMMDD>。 */
/* mabreakout-issue:start */
function maBreakoutIssue(h) {
  if (!h || !/^\d{8}$/.test(String(h.ymd || "")) || !Array.isArray(h.hits)) return null;
  return {
    no: "mabreakout-" + h.ymd, kind: "均線突破", date: h.date || "", tone: "insight",
    title: "台股均線多頭突破｜" + (h.title || ""),
    subtitle: h.hits.map((x) => x.name + " " + x.code).join("、") || "當日無符合",
    cover: (Array.isArray(h.cards) && h.cards[0]) || "https://allenchen1113official.github.io/AllenI3Aurora/assets/rabbit-reading.jpeg",
    items: h.hits.length,
    link: "https://allenchen1113official.github.io/AllenI3Aurora/mabreakout.html?d=" + h.ymd,
  };
}
/* mabreakout-issue:end */
window.__maBreakoutArchive = null;
window.__maBreakoutArchivePromise = null;
window.loadMaBreakoutArchive = function () {
  if (window.__maBreakoutArchivePromise) return window.__maBreakoutArchivePromise;
  window.__maBreakoutArchivePromise = fetch("/AllenI3Aurora/data/mabreakout.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const rows = (d && Array.isArray(d.history) ? d.history : []).map(maBreakoutIssue).filter(Boolean);
      const list = (window.KIT.issues = window.KIT.issues || []);
      const seen = new Set(list.map((i) => String(i.no)));
      for (const p of rows) { if (!seen.has(String(p.no))) { list.push(p); seen.add(String(p.no)); } }
      window.__maBreakoutArchive = rows;
      return rows;
    })
    .catch(() => (window.__maBreakoutArchive = []));
  return window.__maBreakoutArchivePromise;
};
window.useMaBreakoutArchive = function (enabled) {
  const on = enabled !== false;
  const [ready, setReady] = React.useState(!!window.__maBreakoutArchive);
  React.useEffect(() => {
    if (!on) return;
    let alive = true;
    window.loadMaBreakoutArchive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [on]);
  return ready;
};

/* ---------- 歷期艾倫極光日報（歷期彙整用） ----------
   同源 data/daily-archive.json（今日關注動態的艾倫極光日報每更新一日，前一日即
   移入此彙整）。於「歷期彙整」按需載入，併入 window.KIT.issues（依 no 去重），
   以 kind「日報」呈現；卡片點擊開啟站內 daily.html?d=<YYYYMMDD>（it.link，與週報／月報同版面），不走 ?issue=。 */
window.__dailyArchive = null;
window.__dailyArchivePromise = null;
window.loadDailyArchive = function () {
  if (window.__dailyArchive) return Promise.resolve(window.__dailyArchive);
  if (window.__dailyArchivePromise) return window.__dailyArchivePromise;
  // 艾倫極光週報（data/weekly.json 的 archive，kind「週報」，卡片點擊開 weekly.html?wk=）一併載入；讀不到就略過。
  // 艾倫極光月報（data/monthly.json 的 archive，kind「月報」，卡片點擊開 monthly.html?m=）比照辦理。
  const extra = (url) => fetch(url).then((r) => (r.ok ? r.json() : null))
    .then((d) => (d && Array.isArray(d.archive) ? d.archive : [])).catch(() => []);
  const weekly = extra("/AllenI3Aurora/data/weekly.json"), monthly = extra("/AllenI3Aurora/data/monthly.json");
  window.__dailyArchivePromise = Promise.all([fetch("/AllenI3Aurora/data/daily-archive.json").then((r) => (r.ok ? r.json() : [])), weekly, monthly])
    .then(([arr, wk, mo]) => {
      const days = (Array.isArray(arr) ? arr : []).concat(wk, mo);
      const list = (window.KIT.issues = window.KIT.issues || []);
      const seen = new Set(list.map((i) => String(i.no)));
      for (const d of days) { if (!seen.has(String(d.no))) { list.push(d); seen.add(String(d.no)); } }
      window.__dailyArchive = days;
      return days;
    })
    .catch(() => (window.__dailyArchive = []));
  return window.__dailyArchivePromise;
};
window.useDailyArchive = function (enabled) {
  const on = enabled !== false;
  const [ready, setReady] = React.useState(!!window.__dailyArchive);
  React.useEffect(() => {
    if (!on) return;
    let alive = true;
    window.loadDailyArchive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [on]);
  return ready;
};

/* ---------- Mock data ---------- */
window.KIT = {
  brand: { zh: "艾倫報報", en: "Allen I³ Aurora", tagline: "洞察世界．累積智慧．點亮未來。", owner: "Allen" },
  nav: [
    { id: "dashboard", label: "儀表板", en: "Dashboard", icon: "home" },
    { id: "issue", label: "本期報報", en: "This Issue", icon: "paper" },
    { id: "archive", label: "歷期彙整", en: "Archive", icon: "archive" },
    { id: "timeline", label: "個人年輪", en: "Annuli", icon: "rings" },
    { id: "subscribe", label: "訂閱管理", en: "Subscribe", icon: "mail" },
  ],
  stats: [
    { label: "加權指數 TAIEX", value: "43,119.75", unit: "pt", delta: "+7.98% · +3,186.45", tone: "insight", mode: "finance", data: [39.9,40.4,40.1,41.0,41.6,42.2,42.5,42.8,43.1], link: "https://tw.stock.yahoo.com/quote/%5ETWII" },
    { label: "財富自由指數", value: "68", unit: "%", delta: "+8.0%", tone: "intelligence", mode: "semantic", data: [4,4.2,4.1,4.5,4.4,4.8,5,5.2] },
    { label: "運動", value: "26.5", unit: "hr", delta: "+12%", tone: "illumination", mode: "semantic", data: [3,3.5,3.2,4,3.8,4.4,4.6,5], link: "https://connect.garmin.com/app/profile/50e697d9-3333-4ec3-a1e1-eebf531414c3" },
    { label: "閱讀．啟發．實踐", value: "12", unit: "篇", delta: "-3", tone: "insight", mode: "semantic", data: [8,7,9,6,5,6,5,4] },
  ],
  focus: [
    { tag: "理財", tone: "insight", title: "外資投信「雙連買」新增 3 檔", meta: "半導體 · 航運 · 今日 09:41", icon: "chart" },
    { tag: "工作", tone: "intelligence", title: "Q3 產品藍圖評審會議前置準備", meta: "明日 14:00 · 附 3 份文件", icon: "briefcase" },
    { tag: "研究", tone: "illumination", title: "LLM Agent 記憶架構 — 讀書筆記整理", meta: "進度 60% · 待續 2 節", icon: "compass" },
    { tag: "興趣", tone: "insight", title: "薩克斯風 · 週末錄音清單", meta: "3 首待練 · 上次 06/28", icon: "sparkle" },
  ],
  reading: [
    { title: "原子習慣：微小改變的複利效應", src: "Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones", pct: 82, url: "https://allenchen1113official.github.io/AllenI3Aurora/atomic-habits.html" },
    { title: "The Almanack of Naval Ravikant：快樂實現自主富有", src: "納瓦爾寶典", pct: 45, url: "https://allenchen1113official.github.io/AllenI3Aurora/naval-almanack.html" },
    /* 產品規劃類項目不填 pct：前台只列標題與來源，不畫進度條。 */
    { title: "TENNOVAQ-智慧網球助理產品規劃", src: "產品規劃", url: "https://allenchen1113official.github.io/AllenI3Aurora/tennovaq.html" },
  ],
  /* 待讀清單的固定連結：後台 aurora_reading 覆蓋 reading 後，該列若沒填 url，標題只要含任一關鍵字
     （不分大小寫）就直接連到這裡的網址，不必與後台標題逐字相同。
     此鍵不在 aurora-data.js 的 COLLECTIONS，不會被 Firestore 覆蓋。 */
  readingLinks: [
    { keywords: ["TENNOVAQ", "智慧網球助理"], url: "https://allenchen1113official.github.io/AllenI3Aurora/tennovaq.html" },
    /* 原子習慣艾倫實踐筆記成品頁（3 重點 × 實踐 × 日／週／月檢核、圖卡與 Reels） */
    { keywords: ["原子習慣", "Atomic Habits"], url: "https://allenchen1113official.github.io/AllenI3Aurora/atomic-habits.html" },
    /* 納瓦爾寶典艾倫實踐筆記成品頁（財富 × 長期賽局 × 快樂、日／週／月檢核、圖卡與 Reels） */
    { keywords: ["納瓦爾", "Naval"], url: "https://allenchen1113official.github.io/AllenI3Aurora/naval-almanack.html" },
  ],
  /* 艾倫著作（首頁「ILLUMINATION・啟發之光」區塊）：電子書書名、副標與閱讀連結。 */
  books: [
    {
      title: "先勝而後持盈保泰",
      subtitle: "中年大叔用孫子兵法打贏台股、邁向財富自由",
      cover: "/AllenI3Aurora/assets/ebook-cards9/book-cover.jpg",
      links: [
        { label: "免費線上閱讀", desc: "GitBook 線上版", url: "https://allenchen1113-officials-organiza.gitbook.io/xian-sheng-er-hou-chi-ying-bao-tai/", primary: true },
        { label: "友善大字版", desc: "大字體、易讀版網站", url: "https://claude.ai/artifact/4JLWMNGfNhoPSyYvu1gvjS" },
        { label: "9 張超級重點圖卡", desc: "先勝三策、持盈保泰三略、投資三雷", url: "https://allenchen1113official.github.io/AllenI3Aurora/sunzi-cards.html" },
        { label: "實戰版試算表", desc: "籌備中，可加入候補名單", url: "https://allenchen1113official.github.io/AllenI3Aurora/products.html" },
      ],
    },
  ],
  /* 常聽 Podcast 清單（後台 aurora_podcasts 覆蓋內建預設）。
     首頁「常聽 Podcast · 重點筆記」合併區塊逐一與 podcastEpisodes 依 show 配對：
     有最新一集者顯示摘要卡＋康乃爾筆記圖卡，尚無集數者以此清單的精簡連結卡呈現。
     url 皆為查證過的官方節目頁（Spotify show 頁／官網）。 */
  podcasts: [
    { title: "股癌 Gooaye — EP.整理盤心法", meta: "1h 12m · 昨天", tone: "insight", url: "https://player.soundon.fm/p/954689a5-3096-43a4-a80b-7810b219cef3" },
    { title: "曼報 Manny's Newsletter Radio", meta: "38m · 2 天前", tone: "intelligence", url: "https://open.spotify.com/show/0jMy3OygUQts67tHIYcufS" },
    { title: "Lex Fridman — Memory & Agents", meta: "2h 04m · 本週", tone: "illumination", url: "https://lexfridman.com/podcast/" },
    { title: "財經一路發", meta: "News98 · 週一至週五", tone: "insight", url: "https://open.spotify.com/show/16vk9uoUXgbtWqIMbwyHsa" },
    { title: "兆華與股惑仔", meta: "台股訪談 · 每日更新", tone: "intelligence", url: "https://open.spotify.com/show/6cMUsVRnTCrCqo4rs8LBjQ" },
    { title: "AI懶人報", meta: "AI 工具速報 · 每日更新", tone: "illumination", url: "https://open.spotify.com/show/4tW0IXnjRP0i3Qz8Ui6EcD" },
    { title: "游庭皓的財經皓角", meta: "早晨財經速解讀 · 每日", tone: "insight", url: "https://open.spotify.com/show/1HOGxT9M7a6kpcDi4q27Q7" },
    { title: "Acquired", meta: "Business history · 月更長篇", tone: "intelligence", url: "https://open.spotify.com/show/7Fj0XEuUQLUqoMZQdsLXqp" },
  ],
  /* Podcast 各集節目（後台 aurora_podcast_episodes 覆蓋；status: draft|published，
     前台只顯示已發布。逐字稿由本機 Whisper 產出（scripts/podcast/transcribe.py），
     摘要與康乃爾筆記於後台編修。前台儀表板將「常聽 Podcast」與「最新一集」合併：
     每個常聽節目各取其最新一集，顯示摘要與一頁康乃爾筆記圖卡（依 show 對應）。 */
  podcastEpisodes: [
    { sort: 1, show: "股癌 Gooaye", title: "EP.整理盤心法", date: "2026.08.21", duration: "58m",
      tone: "insight", url: "https://player.soundon.fm/p/954689a5-3096-43a4-a80b-7810b219cef3", status: "published",
      summary: "本集聚焦整理盤的操作心法：指數區間震盪時，重點不是預測方向，而是控制部位與等待訊號。主持人以近期台股量縮盤整為例，提醒投資人此階段最忌重倉猜底摸頭；應把資金分批、留足現金，等趨勢表態再加碼。後段談到 AI 供應鏈的籌碼輪動，認為修正是健康換手而非趨勢反轉。",
      cornell: {
        rows: [
          { cue: "整理盤定義", note: "指數量縮、區間震盪，多空皆難有趨勢行情；勝率低、盈虧比差，操作應降頻。" },
          { cue: "部位控制", note: "資金分批進出、保留現金水位；不重倉猜底摸頭，等突破或帶量表態再加碼。" },
          { cue: "AI 供應鏈", note: "近期修正屬籌碼換手、非基本面轉壞；留意法人回補與月營收確認趨勢。" },
          { cue: "心態提醒", note: "無聊的盤做無聊的事：檢視持股邏輯、更新觀察清單，勝過頻繁交易。" },
        ],
        summary: "整理盤的核心是「等」：控制部位、留住現金、降低交易頻率，把力氣花在檢視邏輯與觀察清單上，待趨勢表態再出手。",
      } },
    { sort: 2, show: "曼報 Manny's Newsletter Radio", title: "EP.科技巨頭的資本開支競賽", date: "2026.08.20", duration: "38m",
      tone: "intelligence", url: "https://open.spotify.com/show/0jMy3OygUQts67tHIYcufS", status: "published",
      summary: "本集拆解科技巨頭最新一輪財報中的資本開支訊號：AI 基礎建設的軍備競賽仍在加速，但市場開始追問投資回收的時間表。主持人比較各家雲端業務的成長與資本開支比值，指出「花得多」不再自動等於「故事好」，自由現金流與訂閱端的變現能力成為下一階段的關鍵分水嶺。",
      cornell: {
        rows: [
          { cue: "資本開支競賽", note: "巨頭資本開支續創新高、集中於 AI 資料中心；供給端受電力與土地限制，交期仍長。" },
          { cue: "回收時間表", note: "市場焦點從「投入規模」轉向「變現節奏」；資本開支對營收的轉換率成為估值核心。" },
          { cue: "雲端業務對比", note: "成長率相近時，看資本開支比值與自由現金流：紀律者享有估值溢價。" },
          { cue: "台鏈啟示", note: "上游供應鏈能見度仍佳，但須留意單一客戶集中度與下修風險。" },
        ],
        summary: "AI 軍備競賽進入下半場：比的不是誰花得多，而是誰能把資本開支轉成現金流。追蹤轉換率與變現節奏，勝過追逐開支頭條。",
      } },
    { sort: 3, show: "Lex Fridman", title: "Memory & Agents", date: "2026.08.18", duration: "2h 04m",
      tone: "illumination", url: "https://lexfridman.com/podcast/", status: "published",
      summary: "本集長談 AI 代理的記憶架構：當上下文視窗不再是瓶頸，真正的差異在於檢索與遺忘的策略——什麼該留下、什麼該主動忘掉。來賓從認知科學談到工程實作，主張好的代理記憶不是無限儲存，而是像人類一樣「有損但有結構」的壓縮；並討論長期記憶如何改變人機協作的信任邊界。",
      cornell: {
        rows: [
          { cue: "記憶 ≠ 儲存", note: "無限儲存反而拖慢檢索；有損壓縮＋結構化索引，才是可用的長期記憶。" },
          { cue: "遺忘策略", note: "主動遺忘是特性不是缺陷：淘汰過時脈絡，讓高價值記憶維持高訊噪比。" },
          { cue: "檢索設計", note: "情境觸發（何時想起）比儲存格式更難；以任務脈絡驅動檢索優於關鍵字比對。" },
          { cue: "信任邊界", note: "代理記得越多、越需要可審視與可刪除；記憶透明度決定人機協作的信任。" },
        ],
        summary: "代理的護城河在記憶：有結構的壓縮、有策略的遺忘、由脈絡驅動的檢索——三者兼備，長期記憶才會變成複利。",
      } },
  ],
  links: [
    { label: "Showmethemoney 看盤", url: "https://allenchen1113official.github.io/Showmethemoney/", desc: "台股即時看盤儀表板", icon: "chart" },
    { label: "TradingView", url: "https://www.tradingview.com/", desc: "全球市場圖表與技術分析", icon: "chart" },
    { label: "Notion 研究庫", url: "https://www.notion.so/", desc: "筆記與研究資料整理", icon: "book" },
    { label: "GitHub", url: "https://github.com/", desc: "程式碼與專案管理", icon: "link" },
    { label: "Medium 草稿", url: "https://medium.com/", desc: "文章寫作與發布平台", icon: "paper" },
    { label: "Google Scholar", url: "https://scholar.google.com/", desc: "學術論文檢索", icon: "compass" },
  ],
  issues: [
    { no: 26, kind: "週報", date: "2026.06.29", tone: "insight", title: "AI 代理的記憶戰爭，與台股的靜默輪動", items: 8, cover: "../../assets/rabbit-reading.jpeg",
      readMinutes: 6, author: "Allen Chen 主編", coverCaption: "本期封面 · 「在書海裡的專注」",
      subtitle: "洞察世界．累積智慧．點亮未來。本週我們把目光放在兩件看似無關、實則同源的事：大型語言模型如何「記住」，以及資金如何在噪音中悄悄換手。",
      blocks: [
        { t: "rule", label: "INSIGHT · 洞察" },
        { t: "h2", text: "一、記憶，是代理的護城河" },
        { t: "lead", text: "過去一年，Agent 的競爭焦點從「會不會用工具」轉向「記得多少、記得多準」。當上下文視窗不再是瓶頸，真正的差異出現在檢索與遺忘的策略上——什麼該留下，什麼該主動忘掉。" },
        { t: "lead", text: "這與投資極為相似：資訊不是越多越好，能被結構化、被回顧、被行動的資訊，才是複利的來源。" },
        { t: "callout", tone: "intelligence", title: "本週智慧 Intelligence", text: "工具會被複製，記憶不會。無論是產品還是個人，能持續累積並善用脈絡的人，終將勝出。" },
        { t: "rule", label: "理財 · FINANCE" },
        { t: "h2", text: "二、靜默輪動下的籌碼線索" },
        { t: "lead", text: "大盤指數波瀾不驚，底下的資金卻在換手。本週外資與投信的「雙連買」名單新增 3 檔，集中在半導體與航運——這通常是輪動的前奏，而非結論。" },
        { t: "table", head: ["標的", "收盤", "漲跌"], rows: [["台積電 2330", "1,085", "+2.4%", true], ["長榮 2603", "218.5", "+3.1%", true], ["聯發科 2454", "1,420", "-0.7%", false]], note: "※ 台股慣例 紅漲綠跌。資料僅供參考，非投資建議。" },
        { t: "rule", label: "ILLUMINATION · 啟發" },
        { t: "h2", text: "三、這週我學到的一件事" },
        { t: "lead", text: "把研究做成產品，最難的不是研究，而是「持續發表」。艾倫報報本身就是這個信念的實踐——每週逼自己把散落的觀察，收斂成一份可以寄出去的東西。" },
        { t: "quote", text: "「少即是多。每天主動砍掉一件不重要的事，替真正的重點騰出空間。」" },
      ],
      social: {
        facebook: "【艾倫報報 · 第26期】AI 代理的記憶戰爭，與台股的靜默輪動\n\n這週聊兩件看似無關、實則同源的事：LLM 如何「記住」，以及資金如何在噪音中悄悄換手。工具會被複製，記憶不會——能持續累積脈絡的人，終將勝出。\n\n👉 全文這裡讀：",
        instagram: "AI 代理的記憶戰爭，與台股的靜默輪動 🧠📈\n\n工具會被複製，記憶不會。\n能被結構化、被回顧、被行動的資訊，才是複利的來源。\n\n完整內容見個人檔案連結 🔗",
        hashtags: "#艾倫報報 #AI #台股 #投資筆記 #洞察世界 #累積智慧 #點亮未來",
      } },
    { no: 25, kind: "週報", date: "2026.06.22", tone: "insight", title: "當利率轉彎，現金流的重新定價", items: 7, cover: "../../assets/rabbit-proposal.jpeg" },
    { no: "06", kind: "月報", date: "2026.06.01", tone: "intelligence", title: "六月總結：三個決定，一次轉身", items: 14, cover: "../../assets/rabbit-mountain.jpeg" },
    { no: 24, kind: "週報", date: "2026.06.15", tone: "insight", title: "被高估的專注，與被低估的休息", items: 6, cover: "../../assets/rabbit-bike.jpeg" },
    { no: 23, kind: "週報", date: "2026.06.08", tone: "insight", title: "把研究做成產品：從筆記到電子報", items: 9, cover: "../../assets/rabbit-forest.jpeg" },
    { no: "183", kind: "日報", date: "2026.06.30", tone: "illumination", title: "週一速報：新的一週，三個先看的訊號", items: 3, cover: "../../assets/rabbit-golden.jpeg" },
  ],
  annuli: [
    { year: "1975", tone: "insight", title: "序章 · 出生", body: "一切的起點。" },
    { year: "1998", tone: "intelligence", title: "投入資訊科技", body: "以 ITS 專業踏入職場，開始累積系統思維。" },
    { year: "2011", tone: "illumination", title: "拿起薩克斯風", body: "音樂成為生活的另一種語言與節奏。" },
    { year: "2020", tone: "insight", title: "開始寫作與研究", body: "把每天的觀察，變成可累積的筆記與洞察。" },
    { year: "2024", tone: "intelligence", title: "Showmethemoney 上線", body: "開源台股看盤儀表板，工具服務更多人。" },
    { year: "2026", tone: "illumination", title: "艾倫報報 創刊", body: "洞察世界．累積智慧．點亮未來 — 個人品牌成形。" },
  ],
};

/* ---------- 側欄「本週報報」卡（艾倫極光週報） ----------
   讀同源 data/weekly.json（focus-update.yml → update-weekly.mjs 每期自動更新），不寫死期別：
   · 最新一期出刊當天起 3 天（週日～週二，涵蓋行動方案期限週一）→「本週報報已出刊」＋該期連結
   · 其餘時間 →「本週報報即將發送」＋下一期期別與發送日（每週日 08:00；2026-12-05 起由週六改週日），按鈕連到最新一期
   期別依日曆週遞增（與 make_weekly.py 的 week_no 相同：每 7 天 +1）。日期一律台北時間。
   weeklyTeaser 為純函式，測試 scripts/weekly/site.test.mjs 直接取這一段執行（勿在標記內寫 JSX）。 */
/* weekly-teaser:start */
function weeklyTeaser(latest, nowMs) {
  const DAY = 86400000, WD = "日一二三四五六";
  const tp = new Date((nowMs == null ? Date.now() : nowMs) + 8 * 3600 * 1000);            // 台北時間（取 UTC 欄位）
  const today = Date.UTC(tp.getUTCFullYear(), tp.getUTCMonth(), tp.getUTCDate());
  const md = (ms) => { const d = new Date(ms); return String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + String(d.getUTCDate()).padStart(2, "0") + "（" + WD[d.getUTCDay()] + "）"; };
  const sun = today + ((7 - new Date(today).getUTCDay()) % 7) * DAY;                     // 今天起（含）最近的週日
  const y = latest && /^\d{8}$/.test(String(latest.runDate || "")) && Number.isInteger(latest.no) ? String(latest.runDate) : "";
  const BASE = "/AllenI3Aurora/weekly.html";
  if (!y) return { state: "upcoming", label: "本週報報即將發送", title: "艾倫極光週報", sub: md(sun) + " 08:00 發送", cta: "看週報", href: BASE };
  const run = Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8));
  const href = BASE + "?wk=" + y;
  if (today >= run && today - run <= 2 * DAY)
    return { state: "published", no: latest.no, label: "本週報報已出刊", title: "週報 · 第 " + latest.no + " 期", sub: String(latest.headline || ""), cta: "立即閱讀", href };
  const next = sun > run ? sun : run + 7 * DAY;
  const no = latest.no + Math.max(1, Math.round((next - run) / (7 * DAY)));
  return { state: "upcoming", no, label: "本週報報即將發送", title: "週報 · 第 " + no + " 期", sub: md(next) + " 08:00 發送", cta: "預覽上一期（第 " + latest.no + " 期）", href };
}
/* weekly-teaser:end */
window.weeklyTeaser = weeklyTeaser;

/* ---------- 週報來源：一律為透過 PilotOne 發布的艾倫極光週報（2026-12-02） ----------
   週報各期＝data/weekly.json（PilotOne 主題 weekly 的送審包）；archive 卡片的 no 為 `weekly-<YYYYMMDD>`。
   aurora_issues／內建預設裡手動建立的舊「週報」不再列入前台清單（歷期彙整、搜尋、本期報報退回值）；
   `?issue=<期號>` 深連結仍可開啟舊文。純函式，測試 scripts/weekly/site.test.mjs 直接取這一段執行。 */
/* weekly-source:start */
function isLegacyWeekly(it) {
  return !!it && it.kind === "週報" && !/^weekly-\d{8}$/.test(String(it.no));
}
// 月報比照辦理（2026-12-04）：各期＝data/monthly.json（PilotOne 主題 monthly），archive 卡片的 no 為 `monthly-<YYYYMM>`。
function isLegacyMonthly(it) {
  return !!it && it.kind === "月報" && !/^monthly-\d{6}$/.test(String(it.no));
}
function listedIssues(list) {
  return (Array.isArray(list) ? list : []).filter((it) => it && !isLegacyWeekly(it) && !isLegacyMonthly(it));
}
/* weekly-source:end */
window.isLegacyWeekly = isLegacyWeekly;
window.isLegacyMonthly = isLegacyMonthly;
window.listedIssues = listedIssues;
window.__weeklyLatestPromise = null;
window.loadWeeklyLatest = function () {
  if (!window.__weeklyLatestPromise)
    window.__weeklyLatestPromise = fetch("/AllenI3Aurora/data/weekly.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && d.latest) || null).catch(() => null);
  return window.__weeklyLatestPromise;
};
function WeeklyTeaser() {
  const [latest, setLatest] = React.useState(null);
  const [loaded, setLoaded] = React.useState(false);
  React.useEffect(() => { let on = true; window.loadWeeklyLatest().then((l) => { if (on) { setLatest(l); setLoaded(true); } }); return () => { on = false; }; }, []);
  const t = weeklyTeaser(latest);
  return (
    <div style={{ padding: 14, borderRadius: "var(--radius-lg)", background: "linear-gradient(160deg, var(--intelligence-soft), transparent)", border: "1px solid var(--border)" }}>
      <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 8 }}>{t.label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 14, marginBottom: 4 }}>{loaded ? t.title : "艾倫極光週報"}</div>
      <div style={{ fontSize: 11.5, color: "var(--text-3)", lineHeight: 1.45, marginBottom: 10, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{t.sub}</div>
      <Button size="sm" block iconRight={<Icons.arrow size={15} />} onClick={() => { window.location.href = t.href; }}>{t.cta}</Button>
    </div>
  );
}

/* ---------- 側欄「本月報報」卡（艾倫極光月報，2026-12-09） ----------
   比照週報卡：讀同源 data/monthly.json（focus-update.yml → update-monthly.mjs 每期自動更新），不寫死期別：
   · 最新一期出刊當天起 3 天 →「本月報報已出刊」＋該期連結（monthly.html?m=<YYYYMM>）
   · 其餘時間 →「本月報報即將發送」＋下一期期別與發送日（每月 1 日 07:00），按鈕連到最新一期
   期別依月份遞增（下一期涵蓋發送日的前一個月）。日期一律台北時間。
   monthlyTeaser 為純函式，測試 scripts/monthly/teaser.test.mjs 直接取這一段執行（勿在標記內寫 JSX）。 */
/* monthly-teaser:start */
function monthlyTeaser(latest, nowMs) {
  const DAY = 86400000, WD = "日一二三四五六";
  const tp = new Date((nowMs == null ? Date.now() : nowMs) + 8 * 3600 * 1000);            // 台北時間（取 UTC 欄位）
  const today = Date.UTC(tp.getUTCFullYear(), tp.getUTCMonth(), tp.getUTCDate());
  const md = (ms) => { const d = new Date(ms); return String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + String(d.getUTCDate()).padStart(2, "0") + "（" + WD[d.getUTCDay()] + "）"; };
  const first = (ms, add) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1); };
  let next = tp.getUTCDate() === 1 ? today : first(today, 1);                              // 今天起（含）最近的每月 1 日
  const m = latest && /^\d{6}$/.test(String(latest.month || "")) ? String(latest.month) : "";
  const y = m && /^\d{8}$/.test(String(latest.runDate || "")) && Number.isInteger(latest.no) ? String(latest.runDate) : "";
  const BASE = "/AllenI3Aurora/monthly.html";
  if (!y) return { state: "upcoming", label: "本月報報即將發送", title: "艾倫極光月報", sub: md(next) + " 07:00 發送", cta: "看月報", href: BASE };
  const run = Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8));
  const href = BASE + "?m=" + m;
  if (today >= run && today - run <= 2 * DAY)
    return { state: "published", no: latest.no, label: "本月報報已出刊", title: "月報 · 第 " + latest.no + " 期", sub: String(latest.headline || latest.label || ""), cta: "立即閱讀", href };
  const covered = Date.UTC(+m.slice(0, 4), +m.slice(4, 6) - 1, 1);                       // 最新一期涵蓋的月份
  if (next <= run || next <= first(covered, 1)) next = Math.max(first(run, 1), first(covered, 2));
  const c = new Date(first(next, -1));                                                     // 下一期涵蓋的月份
  const months = (c.getUTCFullYear() - +m.slice(0, 4)) * 12 + (c.getUTCMonth() + 1 - +m.slice(4, 6));
  const no = latest.no + Math.max(1, months);
  return { state: "upcoming", no, label: "本月報報即將發送", title: "月報 · 第 " + no + " 期", sub: md(next) + " 07:00 發送（" + (c.getUTCMonth() + 1) + " 月號）", cta: "預覽上一期（第 " + latest.no + " 期）", href };
}
/* monthly-teaser:end */
window.monthlyTeaser = monthlyTeaser;
window.__monthlyLatestPromise = null;
window.loadMonthlyLatest = function () {
  if (!window.__monthlyLatestPromise)
    window.__monthlyLatestPromise = fetch("/AllenI3Aurora/data/monthly.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && d.latest) || null).catch(() => null);
  return window.__monthlyLatestPromise;
};
function MonthlyTeaser() {
  const [latest, setLatest] = React.useState(null);
  const [loaded, setLoaded] = React.useState(false);
  React.useEffect(() => { let on = true; window.loadMonthlyLatest().then((l) => { if (on) { setLatest(l); setLoaded(true); } }); return () => { on = false; }; }, []);
  const t = monthlyTeaser(latest);
  return (
    <div style={{ padding: 14, borderRadius: "var(--radius-lg)", background: "linear-gradient(160deg, var(--insight-soft), transparent)", border: "1px solid var(--border)" }}>
      <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 8 }}>{t.label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 14, marginBottom: 4 }}>{loaded ? t.title : "艾倫極光月報"}</div>
      <div style={{ fontSize: 11.5, color: "var(--text-3)", lineHeight: 1.45, marginBottom: 10, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{t.sub}</div>
      <Button size="sm" block iconRight={<Icons.arrow size={15} />} onClick={() => { window.location.href = t.href; }}>{t.cta}</Button>
    </div>
  );
}

/* ---------- 贊助：Buy Me a Coffee（側欄，2026-12-02） ----------
   網址集中在 SUPPORT_URL，換帳號只改這一行。外部連結一律新分頁＋noopener。 */
const SUPPORT_URL = "https://buymeacoffee.com/allenchen1n";
window.SUPPORT_URL = SUPPORT_URL;
/* 品牌咖啡杯 icon（2026-12-09）：極光漸層（青綠→藍→紫）杯身、笑臉與腮紅、金色愛心蒸氣，hover 時蒸氣飄動。
   gradient id 用 useId 避免側欄與手機抽屜同時渲染時撞號。 */
function AuroraCoffeeIcon({ size = 30, hover = false }) {
  const uid = "acup" + String(React.useId ? React.useId() : Math.random()).replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false" style={{ flex: "none", overflow: "visible", transition: "transform var(--dur)", transform: hover ? "translateY(-1px) rotate(-6deg)" : "none" }}>
      <defs>
        <linearGradient id={uid + "c"} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3DDC97" /><stop offset=".4" stopColor="#2DD4BF" /><stop offset=".72" stopColor="#4F7BF0" /><stop offset="1" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id={uid + "s"} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#FFC24B" /><stop offset="1" stopColor="#F06C9B" />
        </linearGradient>
      </defs>
      <g style={{ transition: "transform .6s var(--ease-soft, ease)", transform: hover ? "translateY(-3px)" : "none" }}>
        <path d="M20 13c-2.2-2.4 2.2-4.2 0-7" fill="none" stroke={"url(#" + uid + "s)"} strokeWidth="2.2" strokeLinecap="round" opacity=".9" />
        <path d="M28.5 11.6c-1.3-1.4-3.3-.2-2.6 1.5.4 1 2.6 2.6 2.6 2.6s2.2-1.6 2.6-2.6c.7-1.7-1.3-2.9-2.6-1.5z" fill="#F06C9B" />
      </g>
      <path d="M36 23.5h2.2a5 5 0 0 1 0 10H35" fill="none" stroke={"url(#" + uid + "c)"} strokeWidth="3.2" strokeLinecap="round" />
      <path d="M9 20h28v11a12 12 0 0 1-12 12h-4A12 12 0 0 1 9 31z" fill={"url(#" + uid + "c)"} />
      <path d="M9 20h28" stroke="#F4F6FB" strokeOpacity=".55" strokeWidth="2" strokeLinecap="round" />
      <circle cx="17.5" cy="29" r="1.9" fill="#0B1020" />
      <circle cx="28.5" cy="29" r="1.9" fill="#0B1020" />
      <circle cx="18.1" cy="28.4" r=".6" fill="#fff" />
      <circle cx="29.1" cy="28.4" r=".6" fill="#fff" />
      <path d="M20.6 32.2q2.4 2.4 4.8 0" fill="none" stroke="#0B1020" strokeWidth="1.7" strokeLinecap="round" />
      <ellipse cx="14.2" cy="32.6" rx="2.2" ry="1.3" fill="#F06C9B" opacity=".55" />
      <ellipse cx="31.8" cy="32.6" rx="2.2" ry="1.3" fill="#F06C9B" opacity=".55" />
      <path d="M12 46h22" stroke="#8B7CF6" strokeOpacity=".45" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function SupportLink() {
  const [hover, setHover] = React.useState(false);
  return (
    <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" aria-label="Buy Me a Coffee：請艾倫喝杯咖啡（另開新分頁）"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, padding: "7px 12px", borderRadius: "var(--radius-md)", border: "1px solid " + (hover ? "var(--border-aurora)" : "var(--border)"), background: hover ? "var(--aurora-gradient-soft)" : "transparent", color: hover ? "var(--text-1)" : "var(--text-2)", textDecoration: "none", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 13, transition: "all var(--dur)" }}>
      <AuroraCoffeeIcon size={30} hover={hover} />
      <span>Buy Me a Coffee</span>
    </a>
  );
}

/* ---------- Sidebar ---------- */
function Sidebar({ active, onNav }) {
  const { nav, brand } = window.KIT;
  return (
    <aside style={{ width: "var(--sidebar-w)", flex: "none", background: "var(--night-850)", borderRight: "1px solid var(--border)", padding: "20px 16px", display: "flex", flexDirection: "column", gap: 22, minHeight: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "4px 6px" }}>
        <span style={{ width: 38, height: 38, borderRadius: 12, background: "var(--aurora-gradient)", display: "grid", placeItems: "center", fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 13, color: "var(--text-on-accent)", boxShadow: "var(--glow-brand)", letterSpacing: "-.5px" }}>AI³A</span>
        <div style={{ lineHeight: 1.15 }}>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, color: "var(--text-1)", fontSize: 16 }}>{brand.zh}</div>
          <div style={{ fontSize: 11, color: "var(--text-3)", letterSpacing: ".08em" }}>{brand.en}</div>
        </div>
      </div>
      <nav style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {nav.map((n) => {
          const on = active === n.id; const I = Icons[n.icon];
          return (
            <button key={n.id} onClick={() => onNav(n.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 13px", borderRadius: "var(--radius-md)", border: "1px solid " + (on ? "var(--border-aurora)" : "transparent"), background: on ? "var(--brand-soft)" : "transparent", color: on ? "var(--text-1)" : "var(--text-3)", cursor: "pointer", textAlign: "left", transition: "all var(--dur)", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14.5 }}>
              <span style={{ color: on ? "var(--brand)" : "var(--text-3)", display: "flex" }}><I size={19} /></span>
              <span style={{ flex: 1 }}>{n.label}</span>
              {on && <span style={{ width: 6, height: 6, borderRadius: 99, background: "var(--brand)" }} />}
            </button>
          );
        })}
      </nav>
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
        <WeeklyTeaser />
        <MonthlyTeaser />
      </div>
      <SupportLink />
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px" }}>
        <Avatar src="../../assets/avatar.jpg" name="Allen Chen" size="sm" ring />
        <div style={{ lineHeight: 1.2, flex: 1, minWidth: 0 }}>
          <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: 13 }}>Allen Chen</div>
          <div style={{ color: "var(--text-3)", fontSize: 11 }}>主編 · Editor</div>
        </div>
        <IconButton size="sm" label="設定"><Icons.settings size={17} /></IconButton>
      </div>
      <div style={{ padding: "0 6px", fontSize: 11.5, color: "var(--text-4)" }}>
        <a href="/AllenI3Aurora/privacy.html" style={{ color: "var(--text-3)", textDecoration: "none" }}>隱私權政策</a>
        <span style={{ margin: "0 6px" }}>·</span>
        <a href="/AllenI3Aurora/privacy.html?lang=en" style={{ color: "var(--text-3)", textDecoration: "none" }}>Privacy</a>
        <br />
        <a href="/AllenI3Aurora/terms.html" style={{ color: "var(--text-3)", textDecoration: "none" }}>服務條款</a>
        <span style={{ margin: "0 6px" }}>·</span>
        <a href="/AllenI3Aurora/terms.html?lang=en" style={{ color: "var(--text-3)", textDecoration: "none" }}>Terms</a>
      </div>
    </aside>
  );
}

/* ---------- Topbar ---------- */
function Topbar({ title, sub, onMenu, onNav }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const inputRef = React.useRef(null);

  const results = React.useMemo(() => {
    const ql = q.trim().toLowerCase();
    if (!ql) return [];
    const hits = [];
    const { nav, issues, focus, reading, podcasts, annuli, links } = window.KIT;

    nav.forEach(n => {
      if (n.label.includes(q) || n.en.toLowerCase().includes(ql))
        hits.push({ kind: "頁面", label: n.label, sub: n.en, navId: n.id });
    });
    window.listedIssues(issues).forEach(iss => {
      if (iss.title.includes(q) || iss.kind.includes(q) || iss.date.includes(q))
        hits.push({ kind: "報報", label: iss.title, sub: `${iss.kind} · ${iss.date}`, navId: "archive" });
    });
    focus.forEach(f => {
      if (f.title.includes(q) || f.tag.includes(q) || f.meta.toLowerCase().includes(ql))
        hits.push({ kind: "焦點", label: f.title, sub: f.meta, navId: "dashboard" });
    });
    reading.forEach(r => {
      if (String(r.title || "").toLowerCase().includes(ql) || String(r.src || "").includes(q))
        hits.push({ kind: "閱讀", label: r.title, sub: r.src, navId: "dashboard" });
    });
    podcasts.forEach(p => {
      if (p.title.toLowerCase().includes(ql) || p.meta.toLowerCase().includes(ql))
        hits.push({ kind: "Podcast", label: p.title, sub: p.meta, navId: "dashboard" });
    });
    annuli.forEach(a => {
      if (a.title.includes(q) || a.body.includes(q) || a.year.includes(q))
        hits.push({ kind: "年輪", label: a.title, sub: `${a.year} · ${a.body.slice(0, 28)}…`, navId: "timeline" });
    });
    links.forEach(lk => {
      if (lk.label.toLowerCase().includes(ql) || (lk.desc && lk.desc.toLowerCase().includes(ql)))
        hits.push({ kind: "連結", label: lk.label, sub: lk.desc || "常用網站", navId: "dashboard" });
    });

    return hits.slice(0, 8);
  }, [q]);

  const commit = (navId) => {
    if (onNav) onNav(navId);
    setQ(""); setOpen(false);
  };

  const handleKey = (e) => {
    if (e.key === "Escape") { setQ(""); setOpen(false); inputRef.current?.blur(); }
  };

  return (
    <header className="kit-topbar" style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px var(--space-8)", borderBottom: "1px solid var(--border)", background: "var(--glass-fill)", backdropFilter: "var(--blur)", WebkitBackdropFilter: "var(--blur)", position: "sticky", top: 0, zIndex: 50 }}>
      <button className="kit-menu" onClick={onMenu} style={{ display: "none", border: "1px solid var(--border)", background: "var(--night-800)", color: "var(--text-2)", borderRadius: 10, padding: 8, cursor: "pointer" }}><Icons.menu size={20} /></button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: "var(--text-2xl)", color: "var(--text-1)", margin: 0, lineHeight: 1.1 }}>{title}</h1>
        {sub && <div style={{ color: "var(--text-3)", fontSize: 13.5, marginTop: 3 }}>{sub}</div>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div className="kit-search" style={{ position: "relative" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", background: "var(--night-800)", border: "1px solid " + (open ? "var(--brand)" : "var(--border)"), borderRadius: "var(--radius-pill)", fontSize: 13.5, width: 220, transition: "border-color var(--dur)", boxSizing: "border-box" }}>
            <Icons.search size={16} style={{ color: "var(--text-3)", flexShrink: 0 }} />
            <input
              ref={inputRef}
              value={q}
              onChange={e => { setQ(e.target.value); setOpen(true); }}
              onFocus={() => setOpen(true)}
              onBlur={() => setTimeout(() => setOpen(false), 160)}
              onKeyDown={handleKey}
              placeholder="搜尋動態、個股、筆記…"
              style={{ border: "none", background: "transparent", outline: "none", color: "var(--text-1)", fontSize: 13.5, flex: 1, minWidth: 0, fontFamily: "var(--font-body)" }}
            />
            {q && (
              <button onClick={() => { setQ(""); inputRef.current?.focus(); }} style={{ border: "none", background: "none", color: "var(--text-3)", cursor: "pointer", padding: 0, lineHeight: 1, fontSize: 14 }}>✕</button>
            )}
          </div>
          {open && q.trim() && results.length > 0 && (
            <div style={{ position: "absolute", top: "calc(100% + 8px)", right: 0, width: 320, background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-lg)", zIndex: 200, overflow: "hidden" }}>
              {results.map((r, i) => (
                <button key={i} onMouseDown={() => commit(r.navId)} style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "10px 14px", border: "none", borderBottom: i < results.length - 1 ? "1px solid var(--border)" : "none", background: "transparent", cursor: "pointer", textAlign: "left" }}>
                  <span style={{ fontSize: 10.5, color: "var(--brand)", background: "var(--brand-soft)", borderRadius: 6, padding: "2px 6px", flexShrink: 0, fontWeight: 700, letterSpacing: ".03em" }}>{r.kind}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</div>
                    {r.sub && <div style={{ fontSize: 11.5, color: "var(--text-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 1 }}>{r.sub}</div>}
                  </div>
                  <Icons.arrow size={13} style={{ color: "var(--text-3)", flexShrink: 0 }} />
                </button>
              ))}
            </div>
          )}
          {open && q.trim() && results.length === 0 && (
            <div style={{ position: "absolute", top: "calc(100% + 8px)", right: 0, width: 260, background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-lg)", zIndex: 200, padding: "20px 16px", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
              找不到「{q}」的相關結果
            </div>
          )}
        </div>
        <IconButton variant="surface" label="通知"><Icons.bell size={19} /></IconButton>
      </div>
    </header>
  );
}

window.Sidebar = Sidebar;
window.Topbar = Topbar;
