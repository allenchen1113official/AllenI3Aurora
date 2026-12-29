/* Dashboard (home) — rich, dense control panel */
(function () {
  const NS = window.AllenAuroraDesignSystem_e6fd5f;
  const { Card, StatCard, Sparkline, SectionHeader, Badge, Tag, Button, IconButton, Avatar } = NS;

  function ToneDot({ tone }) {
    const c = { insight: "var(--insight)", intelligence: "var(--intelligence)", illumination: "var(--illumination)" }[tone] || "var(--brand)";
    return <span style={{ width: 8, height: 8, borderRadius: 99, background: c, flex: "none", boxShadow: `0 0 10px ${c}` }} />;
  }

  /* 以台灣台北時區（Asia/Taipei）即時取得今天日期，格式：2026 年 6 月 30 日 · 星期一 */
  function taipeiDateLabel(date = new Date()) {
    try {
      const parts = new Intl.DateTimeFormat("zh-TW", {
        timeZone: "Asia/Taipei", year: "numeric", month: "numeric", day: "numeric", weekday: "long",
      }).formatToParts(date).reduce((acc, p) => (acc[p.type] = p.value, acc), {});
      return `${parts.year} 年 ${parts.month} 月 ${parts.day} 日 · ${parts.weekday}`;
    } catch {
      return "";
    }
  }

  /* Google 行事曆（帳號 + 台北時區）— 嵌入與跳轉共用。
     直接以官方 embed iframe 呈現，免後端、免 OAuth 設定即可運作；
     只要日曆對外公開分享，訪客即可看到行程。 */
  const CAL_EMAIL = "allenchen1113.official@gmail.com";
  const CAL_EMBED_SRC = `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(CAL_EMAIL)}&ctz=Asia%2FTaipei&mode=AGENDA&bgcolor=%23070B14&showTitle=0&showPrint=0&showCalendars=0&showTz=0`;
  // 以 authuser 參數指定帳號；/calendar/u/ 後面須為帳號索引（0、1…）而非 email，
  // 直接放 email 會產生 Google 無法解析的網址而失效。
  const CAL_URL = `https://calendar.google.com/calendar/u/0/r?authuser=${encodeURIComponent(CAL_EMAIL)}`;
  const openCalendar = () => window.open(CAL_URL, "_blank", "noopener,noreferrer");

  /* ── 加權指數 TAIEX 即時／收盤資料 ────────────────────────────────────
     為確保「儀表板首頁永遠是最新」，主要資料來源改為同源的 data/taiex.json：
     由 GitHub Actions 常駐輪詢（.github/workflows/taiex-update.yml）在伺服器端
     向證交所抓取——交易日交易期間每 2 分鐘抓 MIS 即時、收盤後 13:36／13:45／15:10
     取收盤、其餘每日 01:00 更新——寫入此檔。
     前端同源讀取，無 CORS 問題、必定可用，故不再依賴不穩定的公用代理。

     額外強化：交易時段另在背景嘗試由瀏覽器抓 MIS 即時（經公用 CORS 代理，有逾時與退避），
     成功則覆蓋為更即時的值；失敗則沿用已顯示的 taiex.json 基準值。
     所有來源皆失敗才退回 kit.jsx 內建值，不影響儀表板其他區塊。
     卡片點擊仍前往 Yahoo ^TWII 完整即時報價頁（見 kit.jsx 之 stats.link）。 */
  const TAIEX_JSON_URL = "/AllenI3Aurora/data/taiex.json";
  const TAIEX_REALTIME_API = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0";
  // 公用 CORS 代理（依序嘗試）；僅用於瀏覽器端轉發未開放 CORS 的即時來源。
  // 2026-11-26 實測：allorigins 常逾時、corsproxy.io 改為需 API key（401，已移除）。
  // 公用代理不可靠，所以只當「加分項」：一律先顯示同源基準值，代理在背景嘗試且有逾時。
  const CORS_PROXIES = [
    (u) => "https://api.allorigins.win/raw?url=" + encodeURIComponent(u),
  ];
  const TAIEX_FETCH_TIMEOUT = 5000;          // 每個來源最多等 5 秒
  const TAIEX_RT_BACKOFF_AFTER = 3;          // 即時來源連續失敗 3 次後…
  const TAIEX_RT_BACKOFF_MS = 5 * 60 * 1000; // …改為每 5 分鐘才再試一次
  // 刷新頻率（2026-11-26）：交易期間每 20 秒（即時）；收盤後 13:30–14:00 每分鐘（盡快換成收盤值）；
  // 其餘每 10 分鐘重讀同源基準檔（伺服器端非交易時段每日 01:00 更新，重讀成本極低）。
  const TAIEX_POLL_TRADING = 20 * 1000;
  const TAIEX_POLL_CLOSING = 60 * 1000;
  const TAIEX_POLL_IDLE = 10 * 60 * 1000;

  const taiexNumFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const taiexSigned = (n) => (n >= 0 ? "+" : "-") + taiexNumFmt.format(Math.abs(n));
  // 漲跌顯示：「+7.98% · +3,186.45」。以 + / − 開頭讓 StatCard 判定紅漲綠跌。
  function taiexDeltaLabel(pct, pts) {
    return `${pct >= 0 ? "+" : "-"}${Math.abs(pct).toFixed(2)}% · ${taiexSigned(pts)}`;
  }

  /* 台北時區當下的 週幾 / 分鐘數 / yyyymmdd。 */
  function taipeiNowParts(now = new Date()) {
    const p = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Taipei", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(now).reduce((a, x) => (a[x.type] = x.value, a), {});
    return { weekday: p.weekday, minutes: (+p.hour) * 60 + (+p.minute), ymd: `${p.year}${p.month}${p.day}` };
  }

  /* 台股交易時段（台北時區，週一至週五 09:00–13:30）。 */
  function isTaiexTradingHours(now = new Date()) {
    try {
      const t = taipeiNowParts(now);
      if (t.weekday === "Sat" || t.weekday === "Sun") return false;
      return t.minutes >= 9 * 60 && t.minutes <= 13 * 60 + 30;
    } catch { return false; }
  }

  /* 下一次刷新的間隔：交易期間即時；剛收盤加快；開盤前不睡過 09:00（頁面開著也能準時切到即時）。 */
  function taiexNextPollMs(now = new Date()) {
    try {
      if (isTaiexTradingHours(now)) return TAIEX_POLL_TRADING;
      const t = taipeiNowParts(now);
      if (t.weekday === "Sat" || t.weekday === "Sun") return TAIEX_POLL_IDLE;
      if (t.minutes > 13 * 60 + 30 && t.minutes < 14 * 60) return TAIEX_POLL_CLOSING;
      const toOpen = (9 * 60 - t.minutes) * 60 * 1000;
      if (toOpen > 0 && toOpen < TAIEX_POLL_IDLE) return Math.max(toOpen, 5000);
      return TAIEX_POLL_IDLE;
    } catch { return TAIEX_POLL_IDLE; }
  }

  /* 依序嘗試各 CORS 代理，回傳解析後 JSON；全數失敗回傳 null。每個來源有逾時，不會卡住。
     （證交所 MIS 未開放 CORS，瀏覽器直連必定失敗，故不再嘗試直連。） */
  async function fetchJSONResilient(url) {
    for (const u of CORS_PROXIES.map((f) => f(url))) {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), TAIEX_FETCH_TIMEOUT);
      try {
        const res = await fetch(u, { headers: { Accept: "application/json" }, signal: ctl.signal });
        if (!res.ok) continue;
        return await res.json();
      } catch { /* 換下一個來源 */ }
      finally { clearTimeout(to); }
    }
    return null;
  }

  /* 讀取同源 data/taiex.json（GitHub Actions 定時更新）。此為主要、必定可用的來源。 */
  async function fetchTaiexBaseline() {
    try {
      const res = await fetch(TAIEX_JSON_URL, { cache: "no-store" });
      if (!res.ok) return null;
      const j = await res.json();
      if (!j || j.value == null || j.delta == null) return null;
      const m = String(j.asOf || "").match(/(\d{4}-\d{2}-\d{2})/);
      return {
        value: String(j.value),
        delta: String(j.delta),
        data: Array.isArray(j.data) ? j.data : undefined,
        asOf: j.asOf ? String(j.asOf) : "",
        live: !!j.live,
        date: j.date ? String(j.date) : (m ? m[1] : ""),
      };
    } catch { return null; }
  }

  const taiexYmdToIso = (s) => {
    const v = String(s || "");
    return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v;
  };

  /* 基準值是否過時、需要瀏覽器端補抓：
     - 交易時段：一律嘗試（盤中即時）。
     - 非交易時段：基準仍是「盤中」快照（伺服器沒抓到收盤），或平日 13:30 後資料日仍早於今天。
     2026-11-20：GitHub cron 節流使伺服器端常停在盤中某一刻，舊版收盤後不補抓，首頁就一直卡住。 */
  function taiexNeedsBrowserFetch(base, now = new Date()) {
    if (isTaiexTradingHours(now)) return true;
    if (!base) return true;
    if (base.live) return true;
    try {
      const t = taipeiNowParts(now);
      const weekday = t.weekday !== "Sat" && t.weekday !== "Sun";
      return weekday && t.minutes > 13 * 60 + 30 && base.date && base.date < taiexYmdToIso(t.ymd);
    } catch { return false; }
  }

  /* 解析 MIS 資料（盤中即時，或收盤後保留的當日收盤快照）。
     null＝無有效值，或不比基準新（改用基準）。 */
  function parseTaiexRealtime(json, base, now = new Date()) {
    const a = json && json.msgArray && json.msgArray[0];
    if (!a) return null;
    const cur = parseFloat(String(a.z || "").replace(/,/g, ""));
    const prev = parseFloat(String(a.y || "").replace(/,/g, ""));
    if (!isFinite(cur) || cur <= 0 || !isFinite(prev) || prev <= 0) return null;
    const date = taiexYmdToIso(a.d);
    const today = taiexYmdToIso(taipeiNowParts(now).ymd);
    if (!date || date > today) return null;
    const trading = isTaiexTradingHours(now);
    if (trading && date !== today) return null; // 盤中卻非今日＝尚未開盤／休市
    const baseDate = (base && base.date) || "";
    if (!trading && baseDate) {
      if (date < baseDate) return null;                      // 比基準舊
      if (date === baseDate && base && !base.live) return null; // 基準已是同日收盤
    }
    const pts = cur - prev;
    const pct = prev ? (pts / prev) * 100 : 0;
    // 走勢末點換成當前指數；基準已含同一天的點（盤中快照）則換掉該點，避免重複。
    const sd = base && base.data;
    const spark = sd && sd.length ? (baseDate === date ? [...sd.slice(0, -1).slice(-8), cur] : [...sd.slice(-8), cur]) : undefined;
    return {
      value: taiexNumFmt.format(cur),
      delta: taiexDeltaLabel(pct, pts),
      data: spark,
      asOf: trading ? (a.t ? `${a.t} 盤中` : "盤中") : `${date} 收盤`,
      live: trading,
      date,
    };
  }

  /* 自動更新：以 data/taiex.json 為基準（同源、必定可用）；交易時段或基準過時時
     另嘗試瀏覽器端 MIS，成功則以較新的值覆蓋；依交易／非交易採不同刷新頻率。 */
  function useTaiexLive() {
    const [live, setLive] = React.useState(null);
    React.useEffect(() => {
      let alive = true;
      let timer = null;
      const baseRef = { current: null }; // data/taiex.json 基準值（含走勢）

      const rt = { fails: 0, nextTry: 0, ok: false }; // 瀏覽器端即時來源的失敗退避；ok＝上一輪即時值有效

      const refresh = async () => {
        // 1) 先更新並「立即顯示」同源基準值（伺服器端交易期間每 2 分鐘更新）。
        //    舊版要等瀏覽器端 MIS 回應後才顯示，代理一逾時首頁就停在內建／Firestore 預設值。
        const base = await fetchTaiexBaseline();
        if (base) baseRef.current = base;
        const wantRt = taiexNeedsBrowserFetch(baseRef.current) && Date.now() >= rt.nextTry;
        // 上一輪即時值有效且這輪還會再抓時，先不退回較舊的基準值（避免數字來回跳）。
        if (alive && baseRef.current && !(rt.ok && wantRt)) setLive(baseRef.current);
        // 2) 交易時段或基準過時：背景嘗試瀏覽器端 MIS，成功才以較新的值覆蓋。
        if (!wantRt) { rt.ok = false; return; }
        const got = parseTaiexRealtime(await fetchJSONResilient(TAIEX_REALTIME_API), baseRef.current);
        if (got) { rt.fails = 0; rt.ok = true; if (alive) setLive(got); return; }
        rt.ok = false;
        if (alive && baseRef.current) setLive(baseRef.current);
        if (++rt.fails >= TAIEX_RT_BACKOFF_AFTER) rt.nextTry = Date.now() + TAIEX_RT_BACKOFF_MS;
      };

      const loop = async () => {
        await refresh();
        if (alive) timer = setTimeout(loop, taiexNextPollMs());
      };
      loop();

      return () => { alive = false; if (timer) clearTimeout(timer); };
    }, []);
    return live;
  }

  const isTaiexStat = (s) => /TAIEX/i.test(s.label || "") || /TWII/i.test(s.link || "");

  /* ── 運動 Garmin 資料 ─────────────────────────────────────────────────
     比照 TAIEX：主要資料來源為同源的 data/exercise.json，由 GitHub Actions
     定時任務（.github/workflows/exercise-update.yml）在伺服器端向 Garmin
     Connect 抓取本週運動時數並寫入此檔。前端同源讀取，無 CORS 問題、必定
     可用；讀取成功即覆蓋該統計卡（標籤、數值、走勢、連結），因此首頁不再
     受 Firestore 舊值（如「深度工作」）影響。讀取失敗才退回既有值。
     卡片點擊前往 Garmin Connect 個人檔案。 */
  const EXERCISE_JSON_URL = "/AllenI3Aurora/data/exercise.json";
  const EXERCISE_LABEL = "運動";
  const EXERCISE_LINK = "https://connect.garmin.com/app/profile/50e697d9-3333-4ec3-a1e1-eebf531414c3";
  const EXERCISE_POLL = 30 * 60 * 1000; // 每 30 分鐘刷新一次

  /* 讀取同源 data/exercise.json（GitHub Actions 定時更新）。 */
  async function fetchExercise() {
    try {
      const res = await fetch(EXERCISE_JSON_URL, { cache: "no-store" });
      if (!res.ok) return null;
      const j = await res.json();
      if (!j || j.value == null) return null;
      return {
        value: String(j.value),
        unit: j.unit != null ? String(j.unit) : undefined,
        delta: j.delta != null ? String(j.delta) : undefined,
        data: Array.isArray(j.data) && j.data.length ? j.data : undefined,
        asOf: j.asOf ? String(j.asOf) : "",
      };
    } catch { return null; }
  }

  function useExerciseLive() {
    const [live, setLive] = React.useState(null);
    React.useEffect(() => {
      let alive = true;
      let timer = null;
      const loop = async () => {
        const d = await fetchExercise();
        if (alive && d) setLive(d);
        if (alive) timer = setTimeout(loop, EXERCISE_POLL);
      };
      loop();
      return () => { alive = false; if (timer) clearTimeout(timer); };
    }, []);
    return live;
  }

  /* 待讀清單卡：數值＝「閱讀、啟發、實踐、進擊的艾倫」區塊（K.reading，後台 aurora_reading）的實際篇數，
     點擊捲到該區塊。後台 aurora_stats 該列的 value／delta／link 一律不採用，只沿用標籤、單位、色調。 */
  const isReadingStat = (s) => /待讀|閱讀．啟發/.test(s.label || "");
  const READING_LABEL = "閱讀．啟發．實踐"; // 2026-12-20 Allen：「待讀清單」改名，不論 Firestore 舊標籤一律顯示此名
  const READING_ANCHOR = "reading-section";

  // 以「運動」或 Firestore 舊值「深度工作」或 Garmin 連結辨識該卡。
  const isExerciseStat = (s) => /運動|深度工作/.test(s.label || "") || /garmin/i.test(s.link || "");

  /* ── 財富自由指數 ─────────────────────────────────────────────────────
     比照 TAIEX 的更新處理：以同源的 data/wealth.json 為資料來源，前端讀取後
     覆蓋此卡片（含標題、數值、單位、漲跌、走勢），確保首頁永遠反映最新值，
     不受 Firestore（aurora_stats）既有舊值（如「本月結餘」）影響。
     TAIEX 有證交所公開 API 可由 GitHub Actions 定時抓取；財富自由指數無外部
     來源，故值由 repo 內 data/wealth.json 維護（修改並 commit 即更新首頁）。 */
  const WEALTH_JSON_URL = "/AllenI3Aurora/data/wealth.json";
  // 同時比對新舊標題，即使 Firestore 仍是「本月結餘／每月結餘」也會被正確覆蓋。
  const isWealthStat = (s) => /財富自由|本月結餘|每月結餘/.test(s.label || "");

  /* 讀取同源 data/wealth.json（隨 repo 更新、必定可用）。 */
  async function fetchWealthBaseline() {
    try {
      const res = await fetch(WEALTH_JSON_URL, { cache: "no-store" });
      if (!res.ok) return null;
      const j = await res.json();
      if (!j || j.value == null) return null;
      return {
        label: j.label != null ? String(j.label) : undefined,
        value: String(j.value),
        unit: j.unit != null ? String(j.unit) : undefined,
        delta: j.delta != null ? String(j.delta) : undefined,
        data: Array.isArray(j.data) ? j.data : undefined,
      };
    } catch { return null; }
  }

  /* 掛載時抓一次；如需更新，改 data/wealth.json 並 commit，重新整理首頁即生效。 */
  function useWealthLive() {
    const [wealth, setWealth] = React.useState(null);
    React.useEffect(() => {
      let alive = true;
      fetchWealthBaseline().then((w) => { if (alive && w) setWealth(w); });
      return () => { alive = false; };
    }, []);
    return wealth;
  }

  /* ── 今日關注動態 ─────────────────────────────────────────────────────
     資料來源改為同源的 data/focus.json：由 GitHub Actions 定時任務
     （.github/workflows/focus-update.yml）在伺服器端讀取 Google Drive 今日
     的 TSMPreBrief／heatmap／stockradar／newsletter 資料夾彙整而成。前端同源讀取、無 CORS
     問題；讀到即以其取代「今日關注動態」列表（版型不變，僅換資料來源）。
     讀取失敗或無資料時，退回 kit.jsx／Firestore 既有的 focus 內容。 */
  const FOCUS_JSON_URL = "/AllenI3Aurora/data/focus.json";
  const FOCUS_POLL = 30 * 60 * 1000; // 每 30 分鐘刷新一次
  const FOCUS_TONES = { insight: 1, intelligence: 1, illumination: 1 };

  async function fetchFocus(url = FOCUS_JSON_URL) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return null;
      const j = await res.json();
      const items = Array.isArray(j && j.items) ? j.items : (Array.isArray(j) ? j : null);
      if (!items || !items.length) return null;
      // 僅保留既有版型需要的欄位，並確保 tone／icon／link 合法，避免破版或渲染錯誤。
      return items.map((f) => ({
        tag: String(f.tag || ""),
        tone: FOCUS_TONES[f.tone] ? f.tone : "insight",
        title: String(f.title || ""),
        desc: f.desc != null ? String(f.desc) : "",
        summary: f.summary != null ? String(f.summary) : "",
        meta: String(f.meta || ""),
        icon: (f.icon && window.Icons && window.Icons[f.icon]) ? f.icon : "sparkle",
        link: (typeof f.link === "string" && /^https?:\/\//.test(f.link)) ? f.link : "",
      }));
    } catch { return null; }
  }

  /* 本月關注動態（2026-12-20）：同源 data/monthly-focus.json，欄位同 focus.json 的 items。
     由 focus-update.yml → scripts/revenue3up/update-revenue3up.mjs 產出：極光月報・營收三升選股
     （每月 20 日）＋艾倫極光月報最新一期（每月 1 日），依出刊日新到舊。讀不到就不顯示此區塊。 */
  const MONTHLY_FOCUS_JSON_URL = "/AllenI3Aurora/data/monthly-focus.json";

  /* 本週關注動態（2026-12-20）：同源 data/weekly-focus.json（scripts/weekly/update-weekly-focus.mjs 產出）。
     items＝艾倫極光週報＋台股大戶籌碼週報最新 3 則（欄位同 focus.json）；archive＝第 4 則起，以「歷期彙整」展開。 */
  const WEEKLY_FOCUS_JSON_URL = "/AllenI3Aurora/data/weekly-focus.json";
  function useWeeklyFocusArchive() {
    const [list, setList] = React.useState([]);
    React.useEffect(() => {
      let alive = true;
      fetch(WEEKLY_FOCUS_JSON_URL, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const a = Array.isArray(j && j.archive) ? j.archive : [];
          if (alive) setList(a.map((x) => ({
            date: String(x.date || ""), tag: String(x.tag || ""), title: String(x.title || ""),
            link: (typeof x.link === "string" && /^https?:\/\//.test(x.link)) ? x.link : "",
          })).filter((x) => x.title));
        })
        .catch(() => {});
      return () => { alive = false; };
    }, []);
    return list;
  }

  /* 本週關注動態「歷期彙整」：比照選股雷達歷期彙整的可展開清單。 */
  function WeeklyFocusArchive({ list }) {
    const I = window.Icons;
    const [open, setOpen] = React.useState(false);
    if (!list || !list.length) return null;
    return (
      <div>
        <button type="button" onClick={() => setOpen((v) => !v)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: "1px solid var(--border)", borderRadius: 999, padding: "6px 14px", color: "var(--text-2)", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
          aria-expanded={open} title="展開本週關注動態歷期彙整">
          <I.archive size={14} /> 歷期彙整（{list.length} 則）
        </button>
        {open ? (
          <div style={{ marginTop: 8, border: "1px solid var(--border)", borderRadius: 16, background: "var(--night-800)", padding: "4px 16px" }}>
            {list.map((x, i) => {
              const row = (
                <div style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "10px 0", borderBottom: i < list.length - 1 ? "1px solid var(--border-subtle)" : "none" }}>
                  <span style={{ flex: "none", fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--text-3)" }}>{x.date}</span>
                  <Badge tone={x.tag === "週報" ? "insight" : "intelligence"}>{x.tag}</Badge>
                  <span style={{ color: "var(--text-1)", fontSize: 14, lineHeight: 1.45 }}>{x.title}</span>
                </div>
              );
              return x.link
                ? <a key={i} href={x.link} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit", display: "block" }}>{row}</a>
                : <div key={i}>{row}</div>;
            })}
          </div>
        ) : null}
      </div>
    );
  }

  function useFocusLive(url = FOCUS_JSON_URL) {
    const [focus, setFocus] = React.useState(null);
    React.useEffect(() => {
      let alive = true;
      let timer = null;
      const loop = async () => {
        const d = await fetchFocus(url);
        if (alive && d) setFocus(d);
        if (alive) timer = setTimeout(loop, FOCUS_POLL);
      };
      loop();
      return () => { alive = false; if (timer) clearTimeout(timer); };
    }, [url]);
    return focus;
  }

  /* 選股雷達「歷期彙整」：載入同源 data/stockradar-archive.json，於選股雷達卡
     下方以可展開清單呈現（日期＋重點＋開啟該日雷達圖）。讀取失敗或無資料則不顯示。
     資料由 GitHub Actions（focus-update.yml → update-focus.mjs）在選股雷達每更新
     一日時，把前一日 unshift 進 stockradar-archive.json 累積而成。 */
  const STOCKRADAR_ARCHIVE_URL = "/AllenI3Aurora/data/stockradar-archive.json";
  function StockradarArchive() {
    const I = window.Icons;
    const [rows, setRows] = React.useState(null);
    const [open, setOpen] = React.useState(false);
    React.useEffect(() => {
      let alive = true;
      fetch(STOCKRADAR_ARCHIVE_URL, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : []))
        .then((a) => { if (alive) setRows(Array.isArray(a) ? a : []); })
        .catch(() => { if (alive) setRows([]); });
      return () => { alive = false; };
    }, []);
    if (!rows || !rows.length) return null;
    const num = (s) => Number(String(s == null ? "" : s).replace(/\D/g, "")) || 0;
    const list = rows.slice().sort((a, b) => num(b.date) - num(a.date));
    return (
      <div style={{ marginLeft: 60 }}>
        <button type="button" onClick={() => setOpen((v) => !v)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--intelligence)", fontWeight: 700, fontSize: 12.5, padding: "4px 2px" }}
          title="展開選股雷達歷期彙整">
          <I.archive size={14} /> 歷期彙整（{list.length} 期）
          <span style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .15s", display: "inline-flex" }}><I.arrow size={13} /></span>
        </button>
        {open ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4, paddingLeft: 2 }}>
            {list.map((r, i) => (
              <a key={i} href={r.link || "#"} target="_blank" rel="noopener noreferrer"
                style={{ display: "flex", alignItems: "baseline", gap: 10, textDecoration: "none", color: "inherit", padding: "6px 10px", borderRadius: 8, border: "1px solid var(--night-700)" }}
                title="開啟該日選股雷達圖">
                <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-3)", fontSize: 12.5, flex: "none" }}>{r.date}</span>
                <span style={{ color: "var(--text-2)", fontSize: 13, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.desc || r.title || ""}</span>
                <span style={{ color: "var(--intelligence)", flex: "none", display: "inline-flex" }}><I.ext size={13} /></span>
              </a>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  /* 台股均線多頭突破「歷期彙整」：比照選股雷達，讀 data/mabreakout.json 的 history，每列連該日名單頁。 */
  function MaBreakoutArchive() {
    const I = window.Icons;
    const [rows, setRows] = React.useState([]);
    const [open, setOpen] = React.useState(false);
    React.useEffect(() => {
      let alive = true;
      window.loadMaBreakoutArchive().then((a) => { if (alive) setRows(a || []); });
      return () => { alive = false; };
    }, []);
    if (!rows.length) return null;
    return (
      <div style={{ marginLeft: 60 }}>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--insight)", fontWeight: 700, fontSize: 12.5, padding: "4px 2px" }}
          title="展開台股均線多頭突破歷期彙整">
          <I.archive size={14} /> 歷期彙整（{rows.length} 期）
          <span style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .15s", display: "inline-flex" }}><I.arrow size={13} /></span>
        </button>
        {open ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4, paddingLeft: 2 }}>
            {rows.map((r) => (
              <a key={r.no} href={r.link} target="_blank" rel="noopener noreferrer"
                style={{ display: "flex", alignItems: "baseline", gap: 10, textDecoration: "none", color: "inherit", padding: "6px 10px", borderRadius: 8, border: "1px solid var(--night-700)" }}
                title="開啟該日名單">
                <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-3)", fontSize: 12.5, flex: "none" }}>{r.date}</span>
                <span style={{ color: "var(--text-2)", fontSize: 13, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.items ? r.items + " 檔：" + r.subtitle : r.subtitle}</span>
                <span style={{ color: "var(--insight)", flex: "none", display: "inline-flex" }}><I.ext size={13} /></span>
              </a>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  /* ── 一鍵分享（Facebook / Instagram / Threads）────────────────────────────
     針對每則今日關注動態提供社群分享，皆會帶入「摘要文字＋來源連結」。
     · Threads：官方 intent/post 可預填文案與連結。
     · Facebook：sharer.php 已不支援預填貼文文字（quote 參數失效），故改為
       先把摘要與連結複製到剪貼簿、再開啟分享視窗，於貼文貼上即可。
     · Instagram：無網頁預填介面，同樣複製摘要與連結後開啟 Instagram；行動裝置
       若支援系統原生分享（navigator.share），優先叫出系統分享選單。 */
  const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
  // 基礎品牌標籤，另依動態類別（tag）補充主題標籤。
  const SHARE_HASHTAG = "#艾倫報報 #AllenI3Aurora #洞察世界 #累積智慧 #點亮未來";
  const TAG_HASHTAGS = {
    "日報": "#艾倫極光日報 #每日速報 #科技新知",
    "理財": "#台股 #理財 #市值熱力圖",
    "選股": "#選股 #台股 #訊號雷達",
  };
  // 組出貼文用的完整主題標籤：類別標籤 ＋ 品牌標籤。
  function hashtagsFor(f) {
    return [(f && TAG_HASHTAGS[f.tag]) || "", SHARE_HASHTAG].filter(Boolean).join(" ");
  }

  const shareUrlFor = (f) => (f && f.link) ? f.link : SITE_URL;

  // 組合分享摘要文案：標籤、標題、摘要、來源、連結與品牌標記（Threads 用）。
  function buildShareText(f) {
    const lines = [];
    if (f.tag) lines.push(`【${f.tag}】`);
    if (f.title) lines.push(f.title);
    if (f.desc) lines.push(f.desc);
    if (f.meta) lines.push(f.meta);
    lines.push("");
    lines.push(`🔗 ${shareUrlFor(f)}`);
    lines.push(hashtagsFor(f));
    return lines.join("\n");
  }

  /* Facebook／Instagram 一鍵分享用：約 125 字元的文字摘要。
     優先採用資料提供的 summary；若無，則以標籤／標題／摘要／日期組出通順短文，
     內容偏短時補品牌標語與導讀 CTA（不虛構事實），使長度趨近約 125 字元。 */
  const SUMMARY_TARGET = 125;
  const BRAND_TAGLINE = "洞察世界·累積智慧·點亮未來";
  function clampSummary(s) {
    const t = String(s || "").trim();
    return t.length > SUMMARY_TARGET ? t.slice(0, SUMMARY_TARGET - 1).trim() + "…" : t;
  }
  function buildSocialSummary(f) {
    if (f && typeof f.summary === "string" && f.summary.trim()) return clampSummary(f.summary);
    const head = [f.tag ? `【${f.tag}】` : "", f.title || ""].filter(Boolean).join("");
    const date = f.meta ? String(f.meta).split("·")[0].trim() : "";
    let body = [head, f.desc || "", date].filter(Boolean).join("　");
    if (body.length < SUMMARY_TARGET - 14) body += `。${BRAND_TAGLINE}，完整內容看這裡👇`;
    return clampSummary(body);
  }

  // Facebook／Instagram 貼文文字：約 125 字元摘要 ＋ 來源連結 ＋ 主題標籤。
  function buildSocialPost(f) {
    return [buildSocialSummary(f), `🔗 ${shareUrlFor(f)}`, hashtagsFor(f)].join("\n\n");
  }

  // 置中彈窗開啟分享頁；被瀏覽器阻擋時退回一般新分頁。
  function openShareWindow(url) {
    const win = window.open(url, "_blank", "noopener,noreferrer,width=640,height=720");
    if (!win) window.open(url, "_blank", "noopener,noreferrer");
  }

  // 盡力將文案複製到剪貼簿（優先 Clipboard API，退回 execCommand）。
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* 退回舊式複製 */ }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch { return false; }
  }

  function shareFacebook(f, notify) {
    const text = buildSocialPost(f);
    const u = encodeURIComponent(shareUrlFor(f));
    // 先於使用者手勢中同步開啟分享視窗（避免被彈窗攔截），再複製摘要與連結。
    // sharer.php 只能附上連結、無法預填貼文文字，故由剪貼簿補上摘要文字。
    openShareWindow(`https://www.facebook.com/sharer/sharer.php?u=${u}`);
    copyText(text).then((ok) => {
      if (notify) notify(ok
        ? "已複製摘要與連結，於 Facebook 貼文貼上即可完成分享 📋"
        : "請手動複製摘要與連結，貼到 Facebook 分享 📋");
    });
  }

  function shareThreads(f) {
    const text = encodeURIComponent(buildShareText(f));
    const url = encodeURIComponent(shareUrlFor(f));
    openShareWindow(`https://www.threads.net/intent/post?text=${text}&url=${url}`);
  }

  async function shareInstagram(f, notify) {
    const text = buildSocialPost(f);
    // 行動裝置優先叫出系統原生分享（可直接選 Instagram，帶入摘要與連結）。
    if (navigator.share) {
      try {
        await navigator.share({ title: f.title || "艾倫報報", text, url: shareUrlFor(f) });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return; // 使用者取消
        /* 不支援或失敗 → 退回複製流程 */
      }
    }
    // 同步開啟 Instagram（保留手勢），再複製摘要與連結供貼上。
    openShareWindow("https://www.instagram.com/");
    copyText(text).then((ok) => {
      notify(ok
        ? "已複製摘要與連結，Instagram 貼文貼上即可完成分享 📋"
        : "請手動複製摘要與連結，貼到 Instagram 分享 📋");
    });
  }

  // 底部浮動提示（Instagram 複製流程用）。
  function Toast({ msg }) {
    return (
      <div role="status" aria-live="polite" style={{
        position: "fixed", left: "50%", bottom: 28, transform: "translateX(-50%)",
        zIndex: 500, background: "var(--night-700)", color: "var(--text-1)",
        border: "1px solid var(--border)", borderRadius: "var(--radius-md)",
        padding: "12px 18px", fontSize: 14, lineHeight: 1.4, boxShadow: "var(--shadow-lg)",
        maxWidth: "min(90vw, 440px)", textAlign: "center",
      }}>{msg}</div>
    );
  }

  // 每則動態的分享列：Facebook / Instagram / Threads。
  // 阻止事件冒泡，避免觸發整張卡片外層連結的跳轉。
  function ShareRow({ f, notify }) {
    const I = window.Icons;
    const act = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(); };
    const items = [
      { icon: <I.facebook size={16} />, label: "分享到 Facebook", onClick: () => shareFacebook(f, notify), color: "#1877F2" },
      { icon: <I.instagram size={16} />, label: "分享到 Instagram", onClick: () => shareInstagram(f, notify), color: "#E1306C" },
      { icon: <I.threads size={16} />, label: "分享到 Threads", onClick: () => shareThreads(f), color: "var(--text-1)" },
    ];
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 10 }}
        onClick={(e) => e.stopPropagation()}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--text-3)", fontSize: 12, marginRight: 2 }}>
          <I.share size={13} />一鍵分享
        </span>
        {items.map((it, k) => (
          <IconButton key={k} size="sm" label={it.label} onClick={act(it.onClick)} style={{ color: it.color }}>
            {it.icon}
          </IconButton>
        ))}
      </div>
    );
  }

  /* ── 常聽 Podcast × 最新一集（合併區塊） ──────────────────────────────
     資料來源 window.KIT.podcastEpisodes（Firestore aurora_podcast_episodes 覆蓋
     內建預設；aurora-data.js 已過濾草稿）。逐字稿由本機 Whisper 轉錄
     （scripts/podcast/transcribe.py），摘要與康乃爾筆記於後台編修。
     合併邏輯：每個節目（show）各取最新一集（日期數字化新者優先，同日比 sort），
     依「常聽 Podcast」清單（KIT.podcasts）對應節目；有集數者以摘要卡呈現
     （可展開康乃爾筆記圖卡＋前往收聽），並依日期新→舊排序、最新一集標記於首；
     尚無集數的常聽節目維持原本的精簡連結卡殿後。
     2026-12-03：未轉錄成功的集數不發布——只有官方 RSS 節目說明（source:"rss"）、
     還沒有逐字稿筆記的集數一律不顯示；該節目改顯示上一集已完成的筆記，沒有就退回連結卡。 */
  /* podcast-merge:start */
  const epDateNum = (s) => Number(String(s == null ? "" : s).replace(/\D/g, "")) || 0;
  // 遞減排序比較器：b 較新（日期大、同日 sort 大）時回傳正值。
  const epNewer = (a, b) => (epDateNum(b.date) - epDateNum(a.date)) || ((Number(b.sort) || 0) - (Number(a.sort) || 0));

  // 同日優先序：逐字稿整理的重點筆記（notes）＞ 後台／內建集數
  const epRank = (x) => (x && x.source === "notes" ? 2 : x && x.source === "rss" ? 0 : 1);
  // 可發布的集數：已發布，且不是「只有 RSS 節目說明、尚未轉錄」的集數。
  const epPublishable = (e) => !!e && (!e.status || e.status === "published") && e.source !== "rss";

  /* 各節目（show）→ 該節目最新一集。 */
  function latestEpisodeByShow() {
    const map = new Map();
    // 後台／內建集數＋逐字稿重點筆記（aurora-data.js 的 podNotes）；同節目取日期新者，
    // 同日時逐字稿筆記優先。官方 RSS 最新一集（rssEpisodes）尚未轉錄，不列入（epPublishable）。
    (window.KIT.podcastEpisodes || []).concat((window.AURORA && window.AURORA.podNotes) || [], (window.AURORA && window.AURORA.rssEpisodes) || [])
      .filter(epPublishable)
      .forEach((e) => {
        // 節目名互相包含者視為同一節目（如「Lex Fridman」與 RSS 的「Lex Fridman Podcast」）
        const raw = String(e.show || "").trim().toLowerCase();
        let key = raw;
        map.forEach((_, k) => { if (key === raw && k && raw && (k.includes(raw) || raw.includes(k))) key = k; });
        const cur = map.get(key);
        const d = cur ? epNewer(cur, e) : 1;
        if (!cur || d > 0 || (d === 0 && epRank(e) > epRank(cur))) map.set(key, e);
      });
    return map;
  }

  /* 常聽清單項目 ↔ 各集節目：以節目名（title 破折號前段）與 show 互含比對。 */
  function findEpisodeForShow(p, byShow) {
    const head = String((p && p.title) || "").split(/—|-{2,}/)[0].trim().toLowerCase();
    if (!head) return null;
    let hit = null;
    byShow.forEach((ep, show) => {
      if (hit) return;
      const s = String(show || "").toLowerCase();
      if (s && (s.includes(head) || head.includes(s))) hit = ep;
    });
    return hit;
  }

  /* 合併清單：常聽節目逐一配對最新一集；後台新增、不在常聽清單的節目也顯示。 */
  function mergedPodcastList() {
    const byShow = latestEpisodeByShow();
    const used = new Set();
    const items = (window.KIT.podcasts || []).map((p) => {
      const ep = findEpisodeForShow(p, byShow);
      if (ep) used.add(ep);
      return { p, ep };
    });
    byShow.forEach((ep) => { if (!used.has(ep)) items.push({ p: null, ep }); });
    const withEp = items.filter((x) => x.ep).sort((a, b) => epNewer(a.ep, b.ep) || (epRank(b.ep) - epRank(a.ep)));
    const linkOnly = items.filter((x) => !x.ep);
    return withEp.concat(linkOnly);
  }
  /* podcast-merge:end */

  /* 一頁康乃爾筆記圖卡：左欄線索（Cues）、右欄筆記（Notes）、底部總結（Summary）。 */
  function CornellCard({ ep }) {
    const c = ep.cornell || {};
    const rows = Array.isArray(c.rows) ? c.rows.filter((r) => r && (r.cue || r.note)) : [];
    const summary = c.summary || ep.summary || "";
    if (!rows.length && !summary) return null;
    return (
      <Card padding="0" style={{ overflow: "hidden" }}>
        {/* 圖卡頁首：品牌＋節目資訊 */}
        <div style={{ padding: "14px 18px", background: "linear-gradient(135deg, var(--intelligence-soft), transparent)", borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 12, color: "var(--intelligence)", letterSpacing: ".1em" }}>CORNELL NOTES · 康乃爾筆記</span>
            <span style={{ flex: 1 }} />
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-3)" }}>艾倫報報 · Allen I³ Aurora</span>
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: 14.5, marginTop: 6 }}>{ep.show}{ep.show && ep.title ? " — " : ""}{ep.title}</div>
          <div style={{ color: "var(--text-3)", fontSize: 11.5, marginTop: 2, fontFamily: "var(--font-mono)" }}>{[ep.date, ep.duration].filter(Boolean).join(" · ")}</div>
        </div>
        {/* 主體：線索欄＋筆記欄 */}
        {rows.length ? (
          <div>
            <div style={{ display: "grid", gridTemplateColumns: "0.9fr 1.8fr", padding: "8px 18px", borderBottom: "1px solid var(--border)", fontSize: 11, letterSpacing: ".08em", fontWeight: 700, color: "var(--text-3)" }}>
              <span>線索 CUES</span><span>筆記 NOTES</span>
            </div>
            {rows.map((r, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "0.9fr 1.8fr", gap: 10, padding: "10px 18px", borderBottom: i < rows.length - 1 ? "1px solid var(--border-subtle, var(--border))" : "none", alignItems: "start" }}>
                <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 13, color: `var(--${ep.tone || "insight"})`, lineHeight: 1.45 }}>{r.cue}</span>
                <span style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{r.note}</span>
              </div>
            ))}
          </div>
        ) : null}
        {/* 底部總結 */}
        {summary ? (
          <div style={{ padding: "12px 18px", borderTop: "1px solid var(--border)", background: "var(--night-850)" }}>
            <div style={{ fontSize: 11, letterSpacing: ".08em", fontWeight: 700, color: "var(--text-3)", marginBottom: 6 }}>總結 SUMMARY</div>
            <div style={{ color: "var(--text-1)", fontSize: 13, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{summary}</div>
          </div>
        ) : null}
      </Card>
    );
  }

  /* 單一節目最新一集卡：繁中摘要，可展開康乃爾筆記圖卡；isLatest 標記全站最新一集。 */
  /* 社群連結 …/podcast.html?pn=<集數ID>#pn-<集數ID> → 該集展開圖卡並捲動到位 */
  const pnFocusId = () => { try { return new URLSearchParams(window.location.search).get("pn") || ""; } catch (e) { return ""; } };
  const SITE_ROOT = "/AllenI3Aurora/";

  /* 社群圖卡：FB 橫式（1200×630）與 IG 方形（1080×1080）兩張都附上，各標平台與尺寸；Podcast 與 YouTube 筆記共用 */
  function SocialCardImages({ cards, name }) {
    return (
      <div style={{ marginTop: 10, display: "grid", gap: 14 }}>
        {[
          cards.fb ? { key: "fb", src: cards.fb, label: "Facebook 發布圖卡", size: "1200×630 橫式", maxW: 720 } : null,
          cards.ig ? { key: "ig", src: cards.ig, label: "Instagram／Threads 發布圖卡", size: "1080×1080 方形", maxW: 480 } : null,
        ].filter(Boolean).map((c) => (
          <figure key={c.key} style={{ margin: 0 }}>
            <a href={SITE_ROOT + c.src} target="_blank" rel="noopener noreferrer" style={{ display: "block" }}>
              <img src={SITE_ROOT + c.src} alt={`${name}${c.label}`} loading="lazy"
                style={{ width: "100%", maxWidth: c.maxW, display: "block", margin: "0 auto", borderRadius: 14, border: "1px solid var(--border)" }} />
            </a>
            <figcaption style={{ textAlign: "center", marginTop: 6, color: "var(--text-3)", fontSize: 12.5 }}>
              {c.label} · {c.size} ·{" "}
              <a href={SITE_ROOT + c.src} download style={{ color: "var(--text-3)" }}>下載原圖</a>
            </figcaption>
          </figure>
        ))}
      </div>
    );
  }

  function PodcastEpisodeCard({ ep, isLatest }) {
    const I = window.Icons;
    const focus = !!ep.id && pnFocusId() === ep.id;
    const [openCard, setOpenCard] = React.useState(false);
    const [openSocial, setOpenSocial] = React.useState(focus);
    const ref = React.useRef(null);
    React.useEffect(() => {
      if (!focus || !ref.current) return;
      const t = setTimeout(() => { try { ref.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 400);
      return () => clearTimeout(t);
    }, [focus]);
    const hasCornell = !!(ep.cornell && ((Array.isArray(ep.cornell.rows) && ep.cornell.rows.length) || ep.cornell.summary));
    const cards = ep.cards || {};
    const hasSocial = !!(cards.ig || cards.fb);
    const list = Array.isArray(ep.summaryList) ? ep.summaryList.filter(Boolean) : [];
    return (
      <div id={ep.id ? "pn-" + ep.id : undefined} ref={ref} style={{ scrollMarginTop: 80 }}>
        <Card accent={ep.tone || "insight"} padding="var(--space-5)">
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
            <span style={{ width: 40, height: 40, flex: "none", borderRadius: 12, background: `var(--${ep.tone || "insight"}-soft)`, color: `var(--${ep.tone || "insight"})`, display: "grid", placeItems: "center" }}><I.headphones size={20} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Badge tone={ep.tone || "insight"}>{ep.show || "Podcast"}</Badge>
                {isLatest ? <Badge tone="illumination" dot>最新一集</Badge> : null}
                <span style={{ color: "var(--text-3)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>{[ep.date, ep.duration].filter(Boolean).join(" · ")}</span>
              </div>
              <div style={{ color: "var(--text-1)", fontWeight: 800, fontFamily: "var(--font-display)", fontSize: 15, marginTop: 4, lineHeight: 1.3 }}>{ep.title}</div>
            </div>
          </div>
          {list.length ? (
            <div style={{ margin: "0 0 12px" }}>
              <div style={{ fontSize: 11, letterSpacing: ".08em", fontWeight: 700, color: "var(--text-3)", marginBottom: 4 }}>本集重點 · 收聽整理</div>
              {ep.headline ? <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: 14, lineHeight: 1.5, marginBottom: 6 }}>{ep.headline}</div> : null}
              <ul style={{ color: "var(--text-2)", fontSize: 13.5, lineHeight: 1.7, margin: 0, paddingLeft: 18 }}>
                {list.slice(0, 5).map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            </div>
          ) : ep.summary ? (
            <div style={{ margin: "0 0 12px" }}>
              {ep.source === "rss" ? <div style={{ fontSize: 11, letterSpacing: ".08em", fontWeight: 700, color: "var(--text-3)", marginBottom: 4 }}>本集重點 · 節目說明</div> : null}
              <p style={{ color: "var(--text-2)", fontSize: 13.5, lineHeight: 1.7, margin: 0, whiteSpace: "pre-wrap" }}>{ep.summary}</p>
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {hasCornell ? (
              <Button variant="secondary" size="sm" icon={<I.book size={15} />} onClick={() => setOpenCard((v) => !v)}>
                {openCard ? "收合筆記圖卡" : "康乃爾筆記圖卡"}
              </Button>
            ) : null}
            {hasSocial ? (
              <Button variant="secondary" size="sm" icon={I.image ? <I.image size={15} /> : <I.book size={15} />} onClick={() => setOpenSocial((v) => !v)}>
                {openSocial ? "收合社群圖卡" : "社群圖卡"}
              </Button>
            ) : null}
            {ep.url ? (
              <Button variant="ghost" size="sm" iconRight={<I.ext size={14} />} onClick={() => window.open(ep.url, "_blank", "noopener,noreferrer")}>前往收聽</Button>
            ) : null}
          </div>
        </Card>
        {openCard && hasCornell ? <div style={{ marginTop: 10 }}><CornellCard ep={ep} /></div> : null}
        {openSocial && hasSocial ? <SocialCardImages cards={cards} name={`${ep.show || ""}〈${ep.title || ""}〉`} /> : null}
      </div>
    );
  }

  /* 尚無集數資料的常聽節目：維持原本精簡連結卡。 */
  function PodcastLinkCard({ p }) {
    const I = window.Icons;
    const hasUrl = !!(p.url && String(p.url).trim());
    const inner = (
      <div style={{ display: "flex", alignItems: "center", gap: 13 }}>
        <span style={{ width: 40, height: 40, flex: "none", borderRadius: 12, background: `var(--${p.tone}-soft)`, color: `var(--${p.tone})`, display: "grid", placeItems: "center" }}><I.headphones size={20} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{String(p.title || "").replace(/\s*\|\s*Podcast on Spotify\s*$/i, "").trim()}</div>
          <div style={{ color: "var(--text-3)", fontSize: 12 }}>{p.meta}</div>
        </div>
        <IconButton size="sm" variant="ghost" label={hasUrl ? "前往收聽" : "播放"}>{hasUrl ? <I.ext size={16} /> : <I.play size={16} />}</IconButton>
      </div>
    );
    return (
      <Card interactive padding="14px 16px">
        {hasUrl ? (
          <a href={p.url} target="_blank" rel="noopener noreferrer" style={{ display: "block", color: "inherit", textDecoration: "none" }}>{inner}</a>
        ) : inner}
      </Card>
    );
  }

  /* 合併區塊：常聽 Podcast × 各節目最新一集重點筆記。
     首頁只顯示最新 1 則（合併清單第一筆），其餘以「更多筆記」連到 podcast.html
     （全部節目最新一集＋尚無集數的常聽節目連結卡，沿用同一份合併邏輯與卡片元件）。 */
  const PODCAST_PAGE_URL = "/AllenI3Aurora/podcast.html";
  function PodcastNotes() {
    const I = window.Icons;
    const list = React.useMemo(mergedPodcastList, []);
    if (!list.length) return null;
    const first = list[0];
    const total = list.length;
    const more = total - 1;
    const goMore = () => { window.location.href = PODCAST_PAGE_URL; };
    return (
      <div id="podcast" style={{ scrollMarginTop: 80 }}>
        <SectionHeader kicker="PODCAST · 最新一集" title="常聽 Podcast · 重點筆記" style={{ marginBottom: "var(--space-4)" }}
          action={more > 0 ? <Button variant="ghost" size="sm" iconRight={<I.arrow size={14} />} onClick={goMore}>{`更多筆記（${more}）`}</Button> : null} />
        {first.ep ? <PodcastEpisodeCard ep={first.ep} isLatest /> : <PodcastLinkCard p={first.p} />}
        {more > 0 ? (
          <div style={{ marginTop: 10, textAlign: "right" }}>
            <a href={PODCAST_PAGE_URL} style={{ color: "var(--text-3)", fontSize: 13, textDecoration: "none" }}>查看全部 {total} 則常聽 Podcast 重點筆記 →</a>
          </div>
        ) : null}
      </div>
    );
  }
  /* 供 podcast.html（全部清單頁）重用同一份合併邏輯與卡片。 */
  window.AuroraPodcast = { mergedPodcastList, PodcastEpisodeCard, PodcastLinkCard, pnFocusId };

  /* ── 常看 YouTube · 重點筆記 ──────────────────────────────────────────
     資料來源同源 data/ytnotes.json（focus-update.yml → scripts/ytnotes/update-ytnotes.mjs
     讀 Drive notes/youtube/index.json）。Mac mini 本機下載＋轉錄（FunASR／mlx-whisper），
     Claude 校正後寫成 Obsidian 筆記並送 PilotOne；首頁只顯示最新 1 則（或社群連結指定的那支），
     其餘以「更多筆記」連到 ytnotes.html 全部清單；可展開康乃爾筆記圖卡（沿用 CornellCard）；
     逐字稿只留在 Drive，不上網站。 */
  const YTNOTES_JSON_URL = "/AllenI3Aurora/data/ytnotes.json";
  const YTNOTES_PAGE_URL = "/AllenI3Aurora/ytnotes.html";
  const YT_TONES = ["illumination", "insight", "intelligence"];
  /* 社群貼文連結：…/AllenI3Aurora/?yt=<影片ID>#ytnotes → 該支排第一、展開筆記圖卡並捲動到位 */
  const ytFocusId = () => { try { return new URLSearchParams(window.location.search).get("yt") || ""; } catch (e) { return ""; } };

  function YouTubeNoteCard({ v, isLatest, tone, focus }) {
    const I = window.Icons;
    const cards = v.cards || {};
    const hasSocial = !!(cards.ig || cards.fb);
    /* 社群連結 ?yt=<影片ID>：有社群圖卡就展開社群圖卡（與貼文同一張），否則展開康乃爾筆記圖卡 */
    const [open, setOpen] = React.useState(!!focus && !hasSocial);
    const [openSocial, setOpenSocial] = React.useState(!!focus && hasSocial);
    const ref = React.useRef(null);
    React.useEffect(() => {
      if (!focus || !ref.current) return;
      const t = setTimeout(() => { try { ref.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 400);
      return () => clearTimeout(t);
    }, [focus]);
    const ep = { show: v.author, title: v.title, date: (v.date || "").replace(/-/g, "."), duration: v.duration, summary: "", cornell: v.cornell, tone };
    const hasCornell = !!(v.cornell && ((v.cornell.rows || []).length || v.cornell.summary));
    return (
      <div id={"yt-" + v.id} ref={ref} style={{ scrollMarginTop: 80 }}>
        <Card accent={tone} padding="var(--space-5)">
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
            {v.thumbnail ? (
              <img src={v.thumbnail} alt="" loading="lazy" style={{ width: 72, height: 40, flex: "none", borderRadius: 8, objectFit: "cover", border: "1px solid var(--border)" }} />
            ) : (
              <span style={{ width: 40, height: 40, flex: "none", borderRadius: 12, background: `var(--${tone}-soft)`, color: `var(--${tone})`, display: "grid", placeItems: "center" }}><I.play size={20} /></span>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Badge tone={tone}>{v.author || "YouTube"}</Badge>
                {isLatest ? <Badge tone="illumination" dot>最新筆記</Badge> : null}
                <span style={{ color: "var(--text-3)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>{[ep.date, v.duration].filter(Boolean).join(" · ")}</span>
              </div>
              <div style={{ color: "var(--text-1)", fontWeight: 800, fontFamily: "var(--font-display)", fontSize: 15, marginTop: 4, lineHeight: 1.3 }}>{v.title}</div>
            </div>
          </div>
          {(v.summary || []).length ? (
            <ul style={{ color: "var(--text-2)", fontSize: 13.5, lineHeight: 1.7, margin: "0 0 12px", paddingLeft: 18 }}>
              {v.summary.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}
            </ul>
          ) : null}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {hasCornell ? (
              <Button variant="secondary" size="sm" icon={<I.book size={15} />} onClick={() => setOpen((o) => !o)}>{open ? "收合筆記圖卡" : "康乃爾筆記圖卡"}</Button>
            ) : null}
            {hasSocial ? (
              <Button variant="secondary" size="sm" icon={I.image ? <I.image size={15} /> : <I.book size={15} />} onClick={() => setOpenSocial((o) => !o)}>{openSocial ? "收合社群圖卡" : "社群圖卡"}</Button>
            ) : null}
            {v.url ? (
              <Button variant="ghost" size="sm" iconRight={<I.ext size={14} />} onClick={() => window.open(v.url, "_blank", "noopener,noreferrer")}>前往觀看</Button>
            ) : null}
          </div>
        </Card>
        {open && hasCornell ? <div style={{ marginTop: 10 }}><CornellCard ep={ep} /></div> : null}
        {openSocial && hasSocial ? <SocialCardImages cards={cards} name={`${v.author || ""}〈${v.title || ""}〉`} /> : null}
      </div>
    );
  }

  function YouTubeNotes() {
    const I = window.Icons;
    const [item, setItem] = React.useState(null);
    const [total, setTotal] = React.useState(0);
    const focusId = ytFocusId();
    React.useEffect(() => {
      let alive = true;
      fetch(YTNOTES_JSON_URL, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!alive || !d || !Array.isArray(d.items) || !d.items.length) return;
          // 已依新到舊排序：首頁只放最新 1 則；社群連結 ?yt=<影片ID> 指定的那支優先
          const f = focusId && d.items.find((v) => v.id === focusId);
          setItem(f || d.items[0]);
          setTotal(d.items.length);
        })
        .catch(() => {});
      return () => { alive = false; };
    }, []);
    if (!item) return null;
    const more = total - 1;
    const goMore = () => { window.location.href = YTNOTES_PAGE_URL; };
    return (
      <div id="ytnotes" style={{ scrollMarginTop: 80 }}>
        <SectionHeader kicker="YOUTUBE · 最新筆記" title="常看 YouTube · 重點筆記" style={{ marginBottom: "var(--space-4)" }}
          action={more > 0 ? <Button variant="ghost" size="sm" iconRight={<I.arrow size={14} />} onClick={goMore}>{`更多筆記（${more}）`}</Button> : null} />
        <YouTubeNoteCard key={item.id} v={item} isLatest={item.id !== focusId} focus={!!focusId && item.id === focusId} tone={YT_TONES[0]} />
        {more > 0 ? (
          <div style={{ marginTop: 10, textAlign: "right" }}>
            <a href={YTNOTES_PAGE_URL} style={{ color: "var(--text-3)", fontSize: 13, textDecoration: "none" }}>查看全部 {total} 則 YouTube 重點筆記 →</a>
          </div>
        ) : null}
      </div>
    );
  }

  /* 以官方 iframe 嵌入我的 Google 行事曆（AGENDA 模式、台北時區）。 */
  function CalendarPanel() {
    const I = window.Icons;
    return (
      <div>
        <SectionHeader kicker="行事曆 · CALENDAR" title="我的 Google 行事曆"
          description="即時同步 allenchen1113.official@gmail.com 的行程（台北時區）。"
          action={<Button variant="secondary" size="sm" icon={<I.cal size={15} />} onClick={openCalendar}>開啟完整行事曆</Button>} />
        <Card padding="0" style={{ overflow: "hidden" }}>
          <iframe title="Google 行事曆" src={CAL_EMBED_SRC}
            style={{ width: "100%", height: 520, border: 0, display: "block", colorScheme: "light" }}
            loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
        </Card>
      </div>
    );
  }

  /* ---------- 個人年輪卡（首頁右下角）----------
     年度資料同步 AllenAnnuli（annuli-live.js 覆蓋 KIT.annuli）；
     僅顯示年度晶片，點選年度展開該年度紀事，再點一次收合。 */
  function AnnuliYearsCard() {
    const annuli = (window.KIT && window.KIT.annuli) || [];
    const A = window.ANNULI || {};
    const [year, setYear] = React.useState(null); // 選中的年度；null = 全部收合
    const tones = ["insight", "intelligence", "illumination"];
    const pad2 = (n) => String(n).padStart(2, "0");

    const years = [];
    annuli.forEach((a) => { const y = String(a.year); if (years.indexOf(y) === -1) years.push(y); });
    years.sort((a, b) => Number(b) - Number(a));
    const shown = years.slice(0, 12);

    const rings = (() => {
      if (A.range) return `${A.range.end - A.range.start + 1} 圈`;
      const ys = annuli.map((a) => parseInt(a.year, 10)).filter((y) => isFinite(y));
      return ys.length ? `${Math.max(...ys) - Math.min(...ys) + 1} 圈` : "51 圈";
    })();

    const events = year ? annuli.filter((a) => String(a.year) === year) : [];

    return (
      <Card accent="intelligence" padding="var(--space-5)">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: "var(--text-lg)" }}>個人年輪</div>
          <Badge tone="intelligence">{rings}</Badge>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {shown.map((y, i) => {
            const active = y === year;
            return (
              <button key={y} type="button" aria-pressed={active} title={active ? "收合" : `展開 ${y} 年紀事`}
                onClick={() => setYear(active ? null : y)}
                style={{
                  fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 13, cursor: "pointer",
                  color: `var(--${tones[i % 3]})`, background: active ? "var(--brand-soft)" : "var(--night-700)",
                  border: 0, borderRadius: 8, padding: "4px 10px",
                  boxShadow: active ? `inset 0 0 0 1.5px var(--${tones[i % 3]})` : "none",
                }}>{y}</button>
            );
          })}
          {years.length > shown.length ? (
            <span style={{ color: "var(--text-3)", fontSize: 12.5, alignSelf: "center" }}>…共 {years.length} 個年度</span>
          ) : null}
        </div>
        {year ? (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--night-700)", display: "flex", flexDirection: "column", gap: 10 }}>
            {events.map((a, i) => (
              <div key={i} style={{ display: "flex", gap: 12, alignItems: "baseline" }}>
                <span style={{ fontFamily: "var(--font-mono)", color: `var(--${a.tone || tones[i % 3]})`, fontWeight: 700, fontSize: 12.5, width: 44, flex: "none" }}>
                  {a.month ? pad2(a.month) + (a.day ? "." + pad2(a.day) : "") : "——"}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: 13.5 }}>{a.title}</div>
                  {a.body ? <div style={{ color: "var(--text-3)", fontSize: 12.5, marginTop: 2 }}>{a.body}</div> : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}
        <div style={{ color: "var(--text-3)", fontSize: 12, marginTop: 10 }}>
          同步自 <a href={A.siteUrl || "https://allenchen1113official.github.io/allenannuli/"} target="_blank" rel="noopener noreferrer" style={{ color: "var(--text-3)", textDecoration: "underline", textUnderlineOffset: 3 }}>AllenAnnuli</a>
          {A.live ? " · 即時" : A.snapshot ? " · 每日 01:00 快照" : ""}
        </div>
      </Card>
    );
  }

  /* ILLUMINATION・啟發之光：艾倫著作電子書（書名、副標、免費線上閱讀與友善大字版連結）。 */
  function AuthorBooks() {
    const K = window.KIT, I = window.Icons;
    const books = (K.books || []).filter((b) => b && b.title);
    if (!books.length) return null;
    return (
      <div>
        <SectionHeader kicker="ILLUMINATION・啟發之光" title="艾倫著作 · 智慧閱讀與心靈成長" style={{ marginBottom: "var(--space-4)" }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {books.map((b, i) => (
            <Card key={i} accent="illumination" padding="var(--space-5)">
              <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
                {b.cover
                  ? <a href={((b.links || []).find((l) => l && l.primary) || {}).url || "#"} target="_blank" rel="noopener noreferrer" style={{ flex: "none", display: "block", lineHeight: 0 }}>
                      <img src={b.cover} alt={"《" + b.title + "》電子書封面"} width="120" height="192" loading="lazy"
                        style={{ width: 120, height: 192, objectFit: "cover", borderRadius: 10, boxShadow: "var(--glow-illumination)", display: "block" }} />
                    </a>
                  : <span style={{ width: 56, height: 72, flex: "none", borderRadius: 10, background: "var(--illumination-gradient)", color: "var(--text-on-accent)", display: "grid", placeItems: "center", boxShadow: "var(--glow-illumination)" }}><I.book size={26} /></span>}
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <Badge tone="illumination">電子書</Badge>
                    <ToneDot tone="illumination" />
                  </div>
                  <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, color: "var(--text-1)", fontSize: "var(--text-xl)", lineHeight: 1.25 }}>《{b.title}》</div>
                  {b.subtitle ? <div style={{ color: "var(--text-2)", fontSize: "var(--text-md)", marginTop: 4, lineHeight: 1.45 }}>{b.subtitle}</div> : null}
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
                    {(b.links || []).filter((l) => l && l.url).map((l, j) => (
                      <a key={j} href={l.url} target="_blank" rel="noopener noreferrer" title={l.desc || l.label}
                        style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "9px 16px", borderRadius: 999, textDecoration: "none", fontWeight: 700, fontSize: 14,
                          background: l.primary ? "var(--illumination-gradient)" : "var(--illumination-soft)",
                          color: l.primary ? "var(--text-on-accent)" : "var(--illumination)",
                          border: l.primary ? "none" : "1px solid var(--illumination)" }}>
                        {l.primary ? "📘 " : "🔍 "}{l.label}<I.ext size={14} />
                      </a>
                    ))}
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  /* 關注動態卡片（今日／本月共用版型）：有 link 整張可點、開新分頁；下方一鍵分享。 */
  function FocusItemCard({ f, notify }) {
    const I = window.Icons;
    const I2 = I[f.icon] || I.sparkle;
    const card = (
      <Card interactive padding="var(--space-5)" style={f.link ? { cursor: "pointer" } : undefined}>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
          <span style={{ width: 44, height: 44, flex: "none", borderRadius: 14, background: `var(--${f.tone}-soft)`, color: `var(--${f.tone})`, display: "grid", placeItems: "center" }}><I2 size={22} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5 }}>
              <Badge tone={f.tone}>{f.tag}</Badge>
              <ToneDot tone={f.tone} />
            </div>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, color: "var(--text-1)", fontSize: "var(--text-lg)", lineHeight: 1.3 }}>{f.title}</div>
            {f.desc ? <div style={{ color: "var(--text-2)", fontSize: 13.5, marginTop: 4, lineHeight: 1.4 }}>{f.desc}</div> : null}
            <div style={{ color: "var(--text-3)", fontSize: 13, marginTop: 4 }}>{f.meta}</div>
            <ShareRow f={f} notify={notify} />
          </div>
          {f.link
            ? <IconButton size="sm" label="開啟內容"><I.ext size={16} /></IconButton>
            : <IconButton size="sm" label="收藏"><I.bookmark size={17} /></IconButton>}
        </div>
      </Card>
    );
    const node = f.link
      ? <a href={f.link} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit", display: "block" }} title="開啟內容">{card}</a>
      : <div>{card}</div>;
    return node;
  }

  function Dashboard() {
    const K = window.KIT, I = window.Icons;
    const taiex = useTaiexLive();
    const exercise = useExerciseLive();
    const wealth = useWealthLive();
    const focus = useFocusLive();
    const focusList = focus || K.focus;                 // 實際顯示的今日關注動態
    const monthlyFocus = useFocusLive(MONTHLY_FOCUS_JSON_URL);   // 本月關注動態（讀不到＝null，不顯示）
    const weeklyFocus = useFocusLive(WEEKLY_FOCUS_JSON_URL);     // 本週關注動態（同上）
    const weeklyArchive = useWeeklyFocusArchive();              // 本週關注動態第 4 則起 → 歷期彙整
    const podcastCount = mergedPodcastList().length;    // 常聽 × 最新一集合併後的實際則數
    // 分享提示（Instagram 複製流程）——顯示後 3.2 秒自動消失。
    const [toast, setToast] = React.useState("");
    const toastTimer = React.useRef(null);
    const notify = React.useCallback((msg) => {
      setToast(msg);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(""), 3200);
    }, []);
    React.useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
    return (
      <div className="kit-page" style={{ padding: "var(--space-8)", display: "flex", flexDirection: "column", gap: "var(--space-8)" }}>
        {/* Greeting / hero strip */}
        <Card accent="aurora" glow padding="var(--space-6)" style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Badge tone="illumination" dot>{taipeiDateLabel()}</Badge>
            </div>
            <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: "var(--text-3xl)", color: "var(--text-1)", margin: 0, lineHeight: 1.1 }}>Carpe Diem，{(K.brand && K.brand.owner) || "Allen"} ✨</h2>
            <p style={{ color: "var(--text-2)", margin: "8px 0 0", fontSize: "var(--text-md)" }}>{K.brand.tagline}　今天有 <b style={{ color: "var(--insight)" }}>{focusList.length}</b> 則關注動態、<b style={{ color: "var(--intelligence)" }}>1</b> 場會議與 <b style={{ color: "var(--illumination)" }}>{podcastCount}</b> 集必聽 Podcast。</p>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <Button variant="secondary" icon={<I.cal size={16} />} onClick={openCalendar}>行事曆</Button>
          </div>
        </Card>

        {/* Stat row */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "var(--space-4)" }}>
          {K.stats.map((s, i) => {
            const col = { insight: "var(--insight)", intelligence: "var(--intelligence)", illumination: "var(--illumination)" }[s.tone];
            // 加權指數 TAIEX：若即時資料已載入，覆蓋內建值（收盤指數、漲跌%、走勢）。
            const live = isTaiexStat(s) ? taiex : null;
            // 運動：若 Garmin 資料已載入，覆蓋標籤、數值、走勢與連結（不受 Firestore 舊值影響）。
            const ex = isExerciseStat(s) ? exercise : null;
            // 財富自由指數：Firestore 已由後台計算機更新（label 已是「財富自由指數」）時以其為準；
            // 尚未更新（仍為舊「本月結餘」）時，才以同源 data/wealth.json 覆蓋修正顯示。
            const firestoreFresh = /財富自由/.test(s.label || "");
            const wov = isWealthStat(s) && !firestoreFresh ? wealth : null;
            const label = ex ? EXERCISE_LABEL : (wov && wov.label != null ? wov.label : s.label);
            // 待讀清單：篇數與走勢都由 K.reading 動態算出（走勢＝各篇閱讀進度，不足 2 筆時沿用內建值）。
            const rd = isReadingStat(s) ? (Array.isArray(K.reading) ? K.reading : []) : null;
            const rdPct = rd ? rd.map(r => r && r.pct).filter(v => v !== null && v !== undefined && v !== "" && isFinite(Number(v))).map(Number) : [];
            if (rd) {
              const goReading = () => {
                const el = document.getElementById(READING_ANCHOR);
                if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
              };
              return (
                <StatCard key={i} label={READING_LABEL} value={String(rd.length)} unit={s.unit || "篇"} delta={undefined} deltaMode={s.mode} tone={s.tone}
                  icon={<I.arrow size={16} />}
                  onClick={goReading} role="link" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goReading(); } }}
                  style={{ cursor: "pointer" }}
                  title={`共 ${rd.length} 篇 · 點擊前往「閱讀、啟發、實踐、進擊的艾倫」`}
                  spark={<Sparkline data={rdPct.length >= 2 ? rdPct : s.data} color={col} />} />
              );
            }
            const link = ex ? EXERCISE_LINK : s.link;
            const unit = ex && ex.unit != null ? ex.unit : (wov && wov.unit != null ? wov.unit : s.unit);
            const value = live ? live.value : (ex ? ex.value : (wov ? wov.value : s.value));
            const delta = live ? live.delta : (ex && ex.delta != null ? ex.delta : (wov && wov.delta != null ? wov.delta : s.delta));
            const data = live && live.data && live.data.length ? live.data
              : (ex && ex.data ? ex.data
              : (wov && wov.data && wov.data.length ? wov.data : s.data));
            const title = isTaiexStat(s)
              ? (live
                  ? (live.live && !isTaiexTradingHours()
                      ? `盤中快照 ${live.value}（${live.asOf}，尚未取得收盤）· 點擊看完整報價`
                      : live.live
                      ? `盤中即時指數 ${live.value}（${live.asOf}，來源：證交所 MIS）· 點擊看完整即時報價`
                      : `最新收盤指數 ${live.value}（資料日 ${live.asOf}，來源：證交所 OpenAPI）· 點擊看盤中即時報價`)
                  : "查看線上即時報價（Yahoo 股市）")
              : (ex
                  ? `運動資料來源：Garmin Connect${ex.asOf ? `（${ex.asOf}）` : ""} · 點擊前往個人檔案`
                  : (s.link ? "查看線上即時報價（Yahoo 股市）" : undefined));
            return (
              <StatCard key={i} label={label} value={value} unit={unit} delta={delta} deltaMode={s.mode} tone={s.tone}
                icon={link ? <I.ext size={16} /> : <I.chart size={18} />}
                onClick={link ? () => window.open(link, "_blank", "noopener,noreferrer") : undefined}
                style={link ? { cursor: "pointer" } : undefined}
                title={title}
                spark={<Sparkline data={data} color={s.mode === "finance" ? "var(--finance-up)" : col} />} />
            );
          })}
        </div>

        {/* Two-column body */}
        <div style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: "var(--space-6)", alignItems: "start" }} className="kit-2col">
          {/* Left: focus feed */}
          <div>
            <SectionHeader kicker="INSIGHT · 洞察" title="今日關注動態"
              action={<Button variant="ghost" size="sm" iconRight={<I.arrow size={15} />}>全部</Button>} />
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {focusList.map((f, i) => {
                const node = <FocusItemCard f={f} notify={notify} />;
                // 選股雷達卡下方附「歷期彙整」可展開清單（列出過往日期的雷達圖）。
                return f.tag === "選股"
                  ? <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>{node}<StockradarArchive /></div>
                  : f.tag === "均線"
                  ? <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>{node}<MaBreakoutArchive /></div>
                  : <div key={i}>{node}</div>;
              })}
            </div>

            {weeklyFocus && weeklyFocus.length ? (
              <div style={{ marginTop: "var(--space-6)" }}>
                <SectionHeader kicker="INSIGHT · 洞察" title="本週關注動態" />
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {weeklyFocus.slice(0, 3).map((f, i) => <div key={i}><FocusItemCard f={f} notify={notify} /></div>)}
                  <WeeklyFocusArchive list={weeklyArchive} />
                </div>
              </div>
            ) : null}
            {monthlyFocus && monthlyFocus.length ? (
              <div style={{ marginTop: "var(--space-6)" }}>
                <SectionHeader kicker="INSIGHT · 洞察" title="本月關注動態" />
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {monthlyFocus.map((f, i) => <div key={i}><FocusItemCard f={f} notify={notify} /></div>)}
                </div>
              </div>
            ) : null}

            <div style={{ height: 24 }} />
            <AuthorBooks />

            <div style={{ height: 24 }} />
            <div id={READING_ANCHOR} style={{ scrollMarginTop: 80 }} />
            <SectionHeader kicker="ILLUMINATION · 啟發之踐" title="閱讀、啟發、實踐、進擊的艾倫"
              action={<Button variant="ghost" size="sm" onClick={() => { location.href = "/AllenI3Aurora/admin/#reading"; }}>管理</Button>} />
            <Card padding="var(--space-5)">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {K.reading.map((r, i) => {
                  /* pct 留空（如產品規劃類項目）時不顯示百分比與進度條，避免出現「null%」或滿格長條。 */
                  const hasPct = r.pct !== null && r.pct !== undefined && r.pct !== "" && isFinite(Number(r.pct));
                  const pct = hasPct ? Math.max(0, Math.min(100, Number(r.pct))) : 0;
                  /* 連結：後台該列的 url 優先，沒填就用 kit.jsx readingLinks（標題含任一關鍵字即套用）；
                     只接受 http(s) 或站內 /AllenI3Aurora/ 路徑。本站網址同分頁開啟，站外新分頁。 */
                  const titleL = String(r.title || "").toLowerCase();
                  const fixed = (Array.isArray(K.readingLinks) ? K.readingLinks : []).find(x => (x.keywords || []).some(k => k && titleL.includes(String(k).toLowerCase())));
                  const rawUrl = String((r.url && String(r.url).trim()) || (fixed && fixed.url) || "").trim();
                  const url = /^(https?:\/\/|\/AllenI3Aurora\/)/i.test(rawUrl) ? rawUrl : "";
                  const internal = url.indexOf("/AllenI3Aurora/") === 0 || url.indexOf("https://allenchen1113official.github.io/AllenI3Aurora/") === 0;
                  return (
                  <div key={i}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginBottom: hasPct ? 7 : 0 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: "var(--text-md)" }}>
                          {url ? (
                            <a href={url} {...(internal ? {} : { target: "_blank", rel: "noopener noreferrer" })}
                              style={{ color: "inherit", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }} title={"前往：" + r.title}>
                              <span style={{ borderBottom: "1px dashed color-mix(in srgb, var(--illumination) 55%, transparent)" }}>{r.title}</span>
                              <span style={{ color: "var(--illumination)", display: "inline-grid" }}><I.ext size={14} /></span>
                            </a>
                          ) : r.title}
                        </div>
                        {r.src ? <div style={{ color: "var(--text-3)", fontSize: 12.5 }}>{r.src}</div> : null}
                      </div>
                      {hasPct ? <span style={{ fontFamily: "var(--font-mono)", color: "var(--illumination)", fontWeight: 700, fontSize: 13 }}>{pct}%</span> : null}
                    </div>
                    {hasPct ? (
                      <div style={{ height: 6, borderRadius: 99, background: "var(--night-700)", overflow: "hidden" }}>
                        <div style={{ width: pct + "%", height: "100%", background: "var(--illumination-gradient)" }} />
                      </div>
                    ) : null}
                  </div>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* Right: merged podcast notes (常聽 × 最新一集), links, annuli mini */}
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
            <PodcastNotes />
            <YouTubeNotes />

            <div>
              <SectionHeader kicker="常用網站" title="快速前往" style={{ marginBottom: "var(--space-4)" }} />
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {K.links.map((l, i) => {
                  const I2 = I[l.icon] || I.link;
                  const hasUrl = !!(l.url && String(l.url).trim());
                  const inner = (
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span style={{ width: 40, height: 40, flex: "none", borderRadius: 12, background: "var(--brand-soft)", color: "var(--brand)", display: "grid", placeItems: "center" }}><I2 size={19} /></span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ color: "var(--text-1)", fontWeight: 700, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.label}</div>
                        {l.desc ? <div style={{ color: "var(--text-3)", fontSize: 12.5, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.desc}</div> : null}
                      </div>
                      <IconButton size="sm" variant="ghost" label={hasUrl ? "前往" : "連結"}>{hasUrl ? <I.ext size={16} /> : <I.link size={16} />}</IconButton>
                    </div>
                  );
                  return (
                    <Card key={i} interactive padding="12px 14px">
                      {hasUrl ? (
                        <a href={l.url} target="_blank" rel="noopener noreferrer" style={{ display: "block", color: "inherit", textDecoration: "none" }} title={l.desc || l.label}>{inner}</a>
                      ) : inner}
                    </Card>
                  );
                })}
              </div>
            </div>

            <AnnuliYearsCard />
          </div>
        </div>

        {/* Google 行事曆（前端登入、私人，事件僅存在瀏覽器） */}
        <CalendarPanel />

        {toast ? <Toast msg={toast} /> : null}
      </div>
    );
  }
  window.Dashboard = Dashboard;
})();
