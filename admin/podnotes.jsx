/* =====================================================================
   Podcast 重點筆記（後台導覽「Podcast 重點筆記」、admin/#podnotes）
   常聽 Podcast 每集：GitHub Actions 下載音檔 → FunASR 逐字稿 → Claude API 摘要、康乃爾筆記、三平台文案 → 莫蘭迪藍圖卡 → PilotOne 審核。
   四分頁：
     筆記    已完成的集數（同源 data/podnotes.json）：重點、康乃爾筆記、社群圖卡、PilotOne 草稿連結；
             點開可讀逐字稿（Firestore aurora_podcast_transcripts，管理者唯讀；不在前台公開）
     處理進度 雲端管線（.github/workflows/podnotes.yml）每集的階段：已轉錄／筆記完成／失敗（aurora_podcast_transcripts 的 stage）；
             失敗的集數可按「自動分析」（重新轉錄＋寫筆記）或「人工分析」（貼上逐字稿／收聽筆記直接寫筆記），寫 aurora_podnotes/retry
     啟用節目 節目的新增／編輯／刪除，並勾選要做逐字稿＋筆記＋送審的節目（aurora_podnotes/shows；雲端管線每次執行時讀取）；
             內建清單來自網站 scripts/podcast/feeds.json，後台的新增／修改／刪除優先，後台沒設定的節目看 feeds.json 的 notes 欄位
     手動新增 指定「單一集」做筆記（aurora_podnotes/manual，最多 30 筆；雲端管線每輪優先處理、不看 36 小時時間窗、
             不受啟用節目限制）：從常聽節目 RSS 挑一集（或用發布日期／標題關鍵字）、貼 Apple Podcasts 單集連結、或直接給音檔網址；
             管線把解析結果回寫 aurora_podnotes/manual_status；儲存後可寫 aurora_ops_requests 請監控代理立即觸發 podnotes.yml
   需於 admin.jsx 之後載入（共用 db、errText）。掛 window.PodNotesPanel。
   ===================================================================== */
(function () {
const { useState, useEffect, useCallback } = React;
const BASE = "/AllenI3Aurora/";
const SHOWS_DOC = () => db.collection("aurora_podnotes").doc("shows");
const TR_COLL = "aurora_podcast_transcripts";
const POD_ID = /^[a-z0-9][a-z0-9-]{1,30}-\d{8}$/;
const ST = { queued: "排隊中", processing: "轉錄中", drafted: "草稿完成・等 Claude 筆記", failed: "失敗", done: "已送審" };
const ST_COLOR = { processing: "var(--illumination)", drafted: "var(--intelligence)", failed: "var(--danger)", done: "var(--success)" };
const tpeFmt = (iso) => { const t = Date.parse(iso || ""); return isFinite(t) ? new Date(t + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "—"; };
const box = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16, marginBottom: 14 };
const chip = (on) => ({ padding: "2px 9px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800,
  background: on ? "var(--brand-soft)" : "var(--night-700)", color: on ? "var(--text-1)" : "var(--text-3)", border: "1px solid var(--border)" });

/* ---------------- 啟用節目（節目的新增／編輯／刪除＋是否做筆記） ---------------- */
/* 節目來源＝網站 scripts/podcast/feeds.json（內建）＋後台 aurora_podnotes/shows 的覆寫：
   {code, enabled, removed?, show?, lang?, feed?, page?, tone?, asr?, maxLines?, term?}。
   內建節目只存有改動的欄位；後台新增的節目存完整欄位；removed＝刪除內建節目（可還原）。
   合併規則與 scripts/podcast/feeds-core.mjs 的 mergeShows、scripts/podnotes/pipeline.py 的 merge_feeds 一致。 */
const SHOW_FIELDS = ["show", "lang", "feed", "page", "tone", "asr", "maxLines", "term"];
const SHOWS_MAX = 30;
const SHOW_CODE_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const TONES = [["insight", "Insight 洞察（財經）"], ["intelligence", "Intelligence 智慧（產業）"], ["illumination", "Illumination 啟發（科技）"]];
const normShow = (s) => ({
  show: String(s.show || "").trim().slice(0, 300), lang: s.lang === "en" ? "en" : "zh", feed: String(s.feed || "").trim().slice(0, 300),
  page: String(s.page || "").trim().slice(0, 300), tone: TONES.some((t) => t[0] === s.tone) ? s.tone : "insight", asr: s.asr === "whisper" ? "whisper" : "",
  maxLines: Math.max(0, Math.min(20, parseInt(s.maxLines || 0, 10) || 0)), term: String(s.term || "").trim().slice(0, 300),
});
/* feeds.json × 後台設定 → 編輯用清單（含已刪除的內建節目，removed:true） */
function mergeShows(base, remoteItems) {
  const remote = new Map();
  (remoteItems || []).forEach((it) => { const c = it && String(it.code || "").trim(); if (c && SHOW_CODE_RE.test(c) && !remote.has(c)) remote.set(c, it); });
  const pick = (r) => { const o = {}; SHOW_FIELDS.forEach((k) => { if (k in r) o[k] = r[k]; }); return o; };
  const out = [], seen = new Set();
  base.forEach((f) => {
    seen.add(f.code);
    const r = remote.get(f.code);
    out.push({ code: f.code, ...normShow(r ? { ...f, ...pick(r) } : f), notes: r ? r.enabled === true : !!f.notes, removed: !!(r && r.removed === true), custom: false });
  });
  remote.forEach((r, code) => {
    if (seen.has(code) || r.removed === true || !String(r.show || "").trim()) return;
    out.push({ code, ...normShow(pick(r)), notes: r.enabled === true, removed: false, custom: true });
  });
  return out;
}
/* 編輯用清單 → 寫入 Firestore 的 items */
function showItems(list, base) {
  const by = Object.fromEntries(base.map((f) => [f.code, normShow(f)]));
  return list.filter((s) => !(s.custom && s.removed)).map((s) => {
    if (s.removed) return { code: s.code, enabled: false, removed: true };
    const o = { code: s.code, enabled: !!s.notes }, b = by[s.code], n = normShow(s);
    SHOW_FIELDS.forEach((k) => { if (b ? n[k] !== b[k] : n[k] !== "" && n[k] !== 0) o[k] = n[k]; });
    return o;
  });
}
/* 讀 feeds.json＋後台設定：{base, remote（null＝後台尚未存過）, list} */
async function loadShowList() {
  const r = await fetch(BASE + "scripts/podcast/feeds.json", { cache: "no-store" });
  const base = ((await r.json()).shows || []).filter((s) => s.code);
  let remote = null, remoteError = "";
  try { const snap = await SHOWS_DOC().get(); remote = snap.exists ? ((snap.data() || {}).items || []) : null; }
  catch (e) { remoteError = errText(e); }
  return { base, remote, remoteError, list: mergeShows(base, remote) };
}
const EMPTY_SHOW = { code: "", show: "", lang: "zh", feed: "", page: "", tone: "insight", asr: "", maxLines: 0, term: "" };

function ShowEditor({ init, isNew, codes, onApply, onCancel }) {
  const [v, setV] = useState(init);
  const [err, setErr] = useState("");
  const [probe, setProbe] = useState(null);             // "loading"｜{ok, text}
  const set = (p) => { setV((x) => ({ ...x, ...p })); setErr(""); };
  const fld = { display: "grid", gap: 4, flex: "1 1 200px", minWidth: 0 };
  const lbl = { color: "var(--text-3)", fontSize: 12 };
  const row = { display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" };
  const apply = () => {
    const code = v.code.trim().toLowerCase(), n = normShow(v);
    if (!n.show) return setErr("請填節目名稱");
    if (isNew && !SHOW_CODE_RE.test(code)) return setErr("節目代碼需為英數小寫（可含 -），2～31 字，例：myshow");
    if (isNew && codes.includes(code)) return setErr(`節目代碼「${code}」已被使用`);
    for (const k of ["feed", "page"]) if (n[k] && !/^https?:\/\/\S+$/.test(n[k])) return setErr((k === "feed" ? "RSS 網址" : "節目頁網址") + "需以 http(s):// 開頭");
    onApply({ ...n, code });
  };
  const test = async () => {
    const url = v.feed.trim();
    if (!/^https?:\/\/\S+$/.test(url)) return setProbe({ ok: false, text: "請先填 RSS 網址" });
    setProbe("loading");
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const eps = parseFeed(await r.text());
      setProbe(eps.length ? { ok: true, text: `RSS 可讀 ✓ 最新一集：${eps[0].published}｜${eps[0].title}` } : { ok: false, text: "RSS 讀得到，但沒有可下載音檔的集數" });
    } catch (e) { setProbe({ ok: false, text: "瀏覽器讀不到這個 RSS（" + (e.message || "跨網域限制") + "）；不代表雲端管線讀不到，可先儲存再看「處理進度」。" }); }
  };
  return (
    <div data-testid="ps-editor" style={{ ...box, borderColor: "var(--brand)" }}>
      <b style={{ color: "var(--text-1)" }}>{isNew ? "新增節目" : "編輯節目 · " + init.code}</b>
      <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <div style={row}>
          <label style={fld}><span style={lbl}>節目名稱＊</span><input className="ad-in" data-testid="ps-show" value={v.show} onChange={(e) => set({ show: e.target.value })} /></label>
          <label style={{ ...fld, flex: "0 1 170px" }}><span style={lbl}>節目代碼＊（集數ID 前綴{isNew ? "，建立後不可改" : "，不可改"}）</span>
            <input className="ad-in" data-testid="ps-code" placeholder="myshow" autoCapitalize="none" disabled={!isNew} value={v.code} onChange={(e) => set({ code: e.target.value })} /></label>
        </div>
        <div style={row}>
          <label style={{ ...fld, flex: "1 1 320px" }}><span style={lbl}>RSS 網址（留空＝無法自動處理）</span>
            <input className="ad-in" data-testid="ps-feed" inputMode="url" autoCapitalize="none" placeholder="https://feeds.soundon.fm/podcasts/….xml" value={v.feed} onChange={(e) => { set({ feed: e.target.value }); setProbe(null); }} /></label>
          <button className="ad-btn ghost" onClick={test} disabled={probe === "loading"}>{probe === "loading" ? "測試中…" : "測試 RSS"}</button>
        </div>
        {probe && probe !== "loading" ? <div style={{ color: probe.ok ? "var(--success)" : "var(--illumination)", fontSize: 12.5, overflowWrap: "anywhere" }}>{probe.text}</div> : null}
        <label style={fld}><span style={lbl}>節目頁網址（Spotify／Apple／官網；集數沒有連結時使用）</span>
          <input className="ad-in" data-testid="ps-page" inputMode="url" autoCapitalize="none" value={v.page} onChange={(e) => set({ page: e.target.value })} /></label>
        <div style={row}>
          <label style={{ ...fld, flex: "1 1 130px" }}><span style={lbl}>語言</span>
            <select className="ad-in" data-testid="ps-lang" value={v.lang} onChange={(e) => set({ lang: e.target.value })}><option value="zh">中文</option><option value="en">英文</option></select></label>
          <label style={{ ...fld, flex: "1 1 190px" }}><span style={lbl}>轉錄器</span>
            <select className="ad-in" value={v.asr} onChange={(e) => set({ asr: e.target.value })}><option value="">自動（中文 FunASR／英文 Whisper）</option><option value="whisper">Whisper（中英夾雜的節目）</option></select></label>
          <label style={{ ...fld, flex: "1 1 190px" }}><span style={lbl}>首頁卡片色調</span>
            <select className="ad-in" value={v.tone} onChange={(e) => set({ tone: e.target.value })}>{TONES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        </div>
        <div style={row}>
          <label style={{ ...fld, flex: "0 1 190px" }}><span style={lbl}>首頁摘要只取前 N 行（0＝不限）</span>
            <input className="ad-in" type="number" min="0" max="20" value={v.maxLines} onChange={(e) => set({ maxLines: e.target.value })} /></label>
          <label style={fld}><span style={lbl}>iTunes 搜尋詞（沒有 RSS 時首頁用它找節目，選填）</span>
            <input className="ad-in" value={v.term} onChange={(e) => set({ term: e.target.value })} /></label>
        </div>
      </div>
      {err ? <div data-testid="ps-err" style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }}>{err}</div> : null}
      <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
        <button className="ad-btn primary" data-testid="ps-apply" onClick={apply}>{isNew ? "加入清單" : "套用修改"}</button>
        <button className="ad-btn ghost" onClick={onCancel}>取消</button>
      </div>
    </div>
  );
}

function ShowsTab() {
  const [base, setBase] = useState(null);
  const [remote, setRemote] = useState(null);     // 後台 items｜null＝尚未存過
  const [list, setList] = useState([]);
  const [saved, setSaved] = useState("[]");
  const [edit, setEdit] = useState(null);         // null｜"__new"｜節目代碼
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    setMsg(""); setEdit(null);
    try {
      const d = await loadShowList();
      setBase(d.base); setRemote(d.remote); setList(d.list); setSaved(JSON.stringify(showItems(d.list, d.base)));
      if (d.remoteError) setMsg("讀取後台設定失敗：" + d.remoteError);
    } catch (e) { setMsg("讀取節目清單失敗：" + e.message); setBase([]); setList([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!base) return <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>;
  const items = showItems(list, base);
  const dirty = JSON.stringify(items) !== saved;
  const live = list.filter((s) => !s.removed), gone = list.filter((s) => s.removed && !s.custom);
  const patch = (code, p) => setList((l) => l.map((s) => (s.code === code ? { ...s, ...p } : s)));
  const applyEdit = (v) => {
    if (edit === "__new") {
      if (items.length >= SHOWS_MAX) return setMsg(`節目最多 ${SHOWS_MAX} 個，儲存失敗：請先刪除不用的節目`);
      setList((l) => [...l.filter((s) => s.code !== v.code), { ...v, notes: !!v.feed, removed: false, custom: !base.some((f) => f.code === v.code) }]);
    } else patch(edit, v);
    setEdit(null); setMsg("已套用，按「儲存變更」後生效 ✓");
  };
  const remove = (s) => { setEdit(null); if (s.custom) setList((l) => l.filter((x) => x.code !== s.code)); else patch(s.code, { removed: true, notes: false }); setMsg(`已從清單拿掉「${s.show}」，按「儲存變更」後生效 ✓`); };
  const save = async () => {
    if (items.length > SHOWS_MAX) return setMsg(`節目最多 ${SHOWS_MAX} 個，儲存失敗`);
    setBusy(true); setMsg("");
    try {
      await SHOWS_DOC().set({ items, updatedAt: new Date().toISOString() });
      await load();
      setMsg("已儲存 ✓ 下一次雲端管線（台北 10:17／13:47／20:17／22:47）生效；只處理 36 小時內發布的集數，不會補做舊集。");
    } catch (e) { setMsg("儲存失敗：" + errText(e)); }
    setBusy(false);
  };
  const sm = { padding: "5px 12px", fontSize: 12.5, flex: "none" };
  return (
    <div>
      <div style={{ color: "var(--text-4)", fontSize: 12.5, lineHeight: 1.7, marginBottom: 12 }}>
        勾選的節目，每天最新 1 集會由 GitHub Actions 下載音檔轉成逐字稿，再由 Claude 整理康乃爾筆記、三平台文案與圖卡送 PilotOne 審核。
        節目可直接在這裡新增、編輯、刪除（存在後台，優先於 <code>scripts/podcast/feeds.json</code> 的內建清單）；首頁「常聽 Podcast」的最新一集也會跟著更新。
        {remote == null ? "　目前沿用 feeds.json 的預設值（尚未在後台存過）。" : ""}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
        <b style={{ color: "var(--text-1)" }}>節目清單</b>
        <span style={{ color: "var(--text-4)", fontSize: 12 }}>{live.length} 個節目・{live.filter((s) => s.notes).length} 個做筆記</span>
        <div style={{ flex: 1 }} />
        <button className="ad-btn ghost" data-testid="ps-new" style={sm} onClick={() => { setEdit("__new"); setMsg(""); }} disabled={edit === "__new"}>＋ 新增節目</button>
      </div>
      {edit === "__new" ? <ShowEditor init={EMPTY_SHOW} isNew codes={live.map((s) => s.code)} onApply={applyEdit} onCancel={() => setEdit(null)} /> : null}
      <div style={{ display: "grid", gap: 8 }}>
        {live.map((s) => edit === s.code ? <ShowEditor key={s.code} init={s} codes={[]} onApply={applyEdit} onCancel={() => setEdit(null)} /> : (
          <div key={s.code} data-testid="ps-row" style={{ ...box, marginBottom: 0, padding: "12px 16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <input type="checkbox" aria-label={"做筆記：" + s.show} checked={s.notes} onChange={(e) => patch(s.code, { notes: e.target.checked })} style={{ width: 18, height: 18, flex: "none" }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "var(--text-1)", fontWeight: 700, overflowWrap: "anywhere" }}>{s.show}</div>
                <div style={{ color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>{s.code} · {s.lang === "en" ? "英文" : "中文"}{s.asr === "whisper" ? " · Whisper" : ""} · {s.feed ? "RSS ✓" : "尚無 RSS（無法處理）"}{s.custom ? " · 後台新增" : ""}</div>
              </div>
              <span style={{ ...chip(s.notes), flex: "none" }}>{s.notes ? "做筆記" : "不處理"}</span>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
              {s.page ? <a className="ad-btn ghost" style={{ ...sm, textDecoration: "none" }} href={s.page} target="_blank" rel="noopener noreferrer">節目頁 ↗</a> : null}
              <button className="ad-btn ghost" data-testid="ps-edit" style={sm} onClick={() => { setEdit(s.code); setMsg(""); }}>編輯</button>
              <button className="ad-btn danger" data-testid="ps-del" style={sm} onClick={() => remove(s)}>刪除</button>
            </div>
          </div>
        ))}
        {live.length === 0 ? <div style={{ color: "var(--text-3)", padding: 12 }}>清單是空的。按「＋ 新增節目」加入。</div> : null}
      </div>
      {gone.length ? (
        <div style={{ marginTop: 16 }}>
          <div style={{ color: "var(--text-3)", fontSize: 12.5, marginBottom: 8 }}>已刪除的內建節目（feeds.json 仍保留，可還原）</div>
          <div style={{ display: "grid", gap: 6 }}>
            {gone.map((s) => (
              <div key={s.code} style={{ ...box, marginBottom: 0, padding: "8px 16px", display: "flex", alignItems: "center", gap: 10, opacity: .75 }}>
                <div style={{ flex: 1, minWidth: 0, color: "var(--text-3)", overflowWrap: "anywhere" }}>{s.show} <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>· {s.code}</span></div>
                <button className="ad-btn ghost" data-testid="ps-restore" style={sm} onClick={() => patch(s.code, { removed: false })}>還原</button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 14, flexWrap: "wrap" }}>
        <button className="ad-btn primary" data-testid="ps-save" onClick={save} disabled={busy || !dirty}>{busy ? "儲存中…" : "儲存變更"}</button>
        {dirty ? <button className="ad-btn ghost" onClick={load} disabled={busy}>放棄變更</button> : null}
        {dirty && !msg ? <span style={{ color: "var(--illumination)", fontSize: 12.5 }}>有未儲存的變更</span> : null}
        {msg ? <span data-testid="ps-msg" style={{ color: msg.includes("失敗") ? "var(--danger)" : "var(--success)", fontSize: 13 }}>{msg}</span> : null}
      </div>
    </div>
  );
}

/* ---------------- 手動新增一集 ---------------- */
const MANUAL_DOC = () => db.collection("aurora_podnotes").doc("manual");
const MANUAL_STATUS_DOC = () => db.collection("aurora_podnotes").doc("manual_status");
const MANUAL_MAX = 30;
const CODE_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const NO_AUDIO_HOST_RE = /^https:\/\/(?:open\.spotify\.com|(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)\//i;
const APPLE_EP_RE = /^https:\/\/podcasts\.apple\.com\/(?:[a-z]{2}\/)?podcast\/(?:[^/?#]+\/)?id\d+\?(?:[^#]*&)?i=\d+/i;
const REQ_FIELDS = ["rid", "kind", "code", "show", "lang", "date", "keyword", "link", "audioUrl", "title", "published", "addedAt", "retry"];
const tpeToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const tpeDate = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
const newRid = () => { let r = ""; while (r.length < 10) r += Math.random().toString(36).slice(2); return r.slice(0, 10); };
/* 只留有值的欄位（規則與管線都只認這些欄位） */
const cleanReq = (x) => { const o = {}; REQ_FIELDS.forEach((k) => { const v = String(x[k] == null ? "" : x[k]).trim().slice(0, 600); if (v) o[k] = v; }); return o; };
const reqKey = (x) => (x.kind === "apple" ? "L|" + x.link : x.kind === "audio" ? "A|" + x.audioUrl : `R|${x.code}|${x.date || ""}|${(x.keyword || "").toLowerCase()}`);
/* 瀏覽器端解析節目 RSS（供「挑一集」用；讀不到就改用日期／關鍵字，由雲端管線去找） */
function parseFeed(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("RSS 格式無法解析");
  const txt = (it, tag) => { const n = it.getElementsByTagName(tag)[0]; return n ? (n.textContent || "").trim() : ""; };
  const out = [];
  Array.from(doc.getElementsByTagName("item")).forEach((it) => {
    const enc = it.getElementsByTagName("enclosure")[0];
    const audio = enc ? enc.getAttribute("url") || "" : "";
    const ms = Date.parse(txt(it, "pubDate"));
    if (!/^https?:\/\//.test(audio) || !isFinite(ms)) return;
    out.push({ title: txt(it, "title"), link: txt(it, "link"), audioUrl: audio.replace(/^http:\/\//, "https://"), ms, published: tpeDate(ms), duration: txt(it, "itunes:duration") });
  });
  return out.sort((a, b) => b.ms - a.ms);
}
const M_ST = {
  unsaved: ["未儲存", "var(--illumination)"], waiting: ["等待雲端管線處理", "var(--text-2)"], notfound: ["找不到集數", "var(--danger)"],
  queued: ["已找到・待轉錄", "var(--intelligence)"], transcribed: ["已轉錄・待寫筆記", "var(--intelligence)"],
  noted: ["筆記完成・已送審", "var(--success)"], failed: ["失敗", "var(--danger)"],
};

function ManualTab() {
  const [feeds, setFeeds] = useState(null);
  const [items, setItems] = useState(null);
  const [saved, setSaved] = useState("[]");
  const [status, setStatus] = useState({});
  const [stages, setStages] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);                 // {ok, text}
  const [mode, setMode] = useState("rss");
  const [f, setF] = useState({ code: "", date: "", keyword: "", link: "", show: "", newCode: "", title: "", audioUrl: "", published: tpeToday(), lang: "zh" });
  const [eps, setEps] = useState(null);                 // 該節目 RSS 的最近集數｜{error}｜"loading"
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const say = (text, ok) => setMsg(text ? { text, ok: !!ok } : null);

  const loadStatus = useCallback(async () => {
    try {
      const s = await MANUAL_STATUS_DOC().get();
      const st = (s.exists && s.data().items) || {};
      setStatus(st);
      const ids = Array.from(new Set(Object.values(st).map((x) => x && x.episodeId).filter((id) => POD_ID.test(id || ""))));
      const docs = await Promise.all(ids.map((id) => db.collection(TR_COLL).doc(id).get().then((d) => [id, d.exists ? d.data() : null]).catch(() => [id, null])));
      setStages(Object.fromEntries(docs.map(([id, d]) => [id, d ? { stage: d.stage || "", error: d.error || "", attempts: d.attempts || 0, headline: d.headline || "" } : null])));
    } catch (e) { say("讀取處理狀態失敗：" + errText(e)); }
  }, []);
  const load = useCallback(async () => {
    try {
      const l = (await loadShowList()).list.filter((s) => !s.removed);      // feeds.json＋後台新增／修改／刪除的節目
      setFeeds(l);
      setF((x) => (x.code ? x : { ...x, code: (l.find((s) => s.feed) || {}).code || "" }));
    } catch (e) { say("讀取節目清單失敗：" + e.message); setFeeds([]); }
    try {
      const d = await MANUAL_DOC().get();
      const l = (d.exists && Array.isArray(d.data().items) ? d.data().items : []).filter((x) => x && x.rid && x.kind).map(cleanReq);
      setItems(l); setSaved(JSON.stringify(l));
    } catch (e) { say("讀取手動新增清單失敗：" + errText(e)); setItems([]); }
    await loadStatus();
  }, [loadStatus]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setEps(null); }, [f.code, mode]);

  if (!feeds || items == null) return <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>;
  const withFeed = feeds.filter((s) => s.feed);
  const rssShow = withFeed.find((s) => s.code === f.code) || withFeed[0] || null;   // 「常聽節目挑一集」只列有 RSS 的節目
  const showOf = (code) => feeds.find((s) => s.code === code);
  const dirty = JSON.stringify(items) !== saved;
  const savedRids = new Set(JSON.parse(saved).map((x) => x.rid));

  const push = (req) => {
    const r = cleanReq({ ...req, rid: newRid(), addedAt: new Date().toISOString() });
    if (items.some((x) => reqKey(x) === reqKey(r))) { say("這一集已在清單中"); return false; }
    if (items.length >= MANUAL_MAX) { say(`清單最多 ${MANUAL_MAX} 筆，請先「清掉已完成」`); return false; }
    setItems((l) => [...l, r]);
    say("已加入，按「儲存並立即處理」後生效", true);
    return true;
  };
  const loadEps = async () => {
    const s = rssShow;
    if (!s) return;
    setEps("loading");
    try {
      const r = await fetch(s.feed, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const l = parseFeed(await r.text()).slice(0, 40);
      setEps(l.length ? l : { error: "RSS 裡沒有可下載音檔的集數" });
    } catch (e) { setEps({ error: "瀏覽器讀不到這個節目的 RSS（" + (e.message || "跨網域限制") + "）。請改用下方「發布日期／標題關鍵字」，雲端管線會代為尋找。" }); }
  };
  const addEp = (e) => { const s = rssShow; push({ kind: "audio", code: s.code, show: s.show, lang: s.lang || "", title: e.title, audioUrl: e.audioUrl, published: e.published, link: /^https:\/\//.test(e.link) ? e.link : "" }); };
  const addRss = () => {
    const s = rssShow;
    if (!s) return say("請先選節目");
    if (!f.date && !f.keyword.trim()) return say("請填發布日期或標題關鍵字（至少一項）");
    if (push({ kind: "rss", code: s.code, show: s.show, date: f.date, keyword: f.keyword })) set({ keyword: "" });
  };
  const addApple = () => {
    const link = f.link.trim();
    if (!APPLE_EP_RE.test(link)) return say("請貼 Apple Podcasts 的「單集」連結（網址含 ?i=…）：在 Apple Podcasts 對該集按 ⋯ → 分享 → 拷貝連結");
    if (push({ kind: "apple", link, lang: f.lang })) set({ link: "" });
  };
  const addAudio = () => {
    const known = f.code !== "__new" ? showOf(f.code) : null;
    const code = known ? known.code : f.newCode.trim().toLowerCase();
    const show = known ? known.show : f.show.trim();
    if (!show) return say("請填節目名稱");
    if (!CODE_RE.test(code)) return say("節目代碼須為英數小寫 2～31 字（可含 -），例：myshow");
    if (!known && feeds.some((s) => s.code === code)) return say(`代碼「${code}」已是常聽節目，請直接在「節目」選它`);
    if (!f.title.trim()) return say("請填集數標題");
    const url = f.audioUrl.trim();
    if (APPLE_EP_RE.test(url)) { if (push({ kind: "apple", link: url, lang: f.lang })) set({ title: "", audioUrl: "" }); return; }   // 貼的是 Apple 單集連結
    if (!/^https:\/\/\S+$/.test(url)) return say("網址須為 https:// 開頭：音檔直連（mp3／m4a）或該集的單集網頁");
    if (NO_AUDIO_HOST_RE.test(url) && !(known && known.feed)) return say("Spotify／YouTube 的網址抓不到音檔：請改貼 Apple Podcasts 單集連結或音檔直連");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.published)) return say("請選發布日期");
    if (push({ kind: "audio", code, show, lang: known ? known.lang || "" : f.lang, title: f.title, audioUrl: f.audioUrl, published: f.published })) set({ title: "", audioUrl: "" });
  };

  const stateOf = (x) => {
    if (!savedRids.has(x.rid)) return { k: "unsaved" };
    const s = status[x.rid];
    if (!s || (x.retry || "") !== (s.retry || "")) return { k: "waiting", s };
    if (s.state === "failed") return { k: "notfound", s, error: `（第 ${s.attempts || 1} 次）${s.error || ""}${(s.attempts || 1) >= 3 ? "；已停止自動重試" : "；下一輪自動再找"}` };
    const d = stages[s.episodeId];
    if (!d) return { k: "queued", s };
    if (d.stage === "failed") return { k: "failed", s, error: `（第 ${d.attempts || 1} 次）${d.error || ""}` };
    return { k: d.stage === "noted" ? "noted" : d.stage === "transcribed" ? "transcribed" : "queued", s, d, error: d.stage === "transcribed" && d.error ? "寫筆記失敗，下一輪再試：" + d.error : "" };
  };
  const doneCount = items.filter((x) => stateOf(x).k === "noted").length;
  const save = async (runNow) => {
    setBusy(true); say("");
    try {
      const at = new Date().toISOString();
      await MANUAL_DOC().set({ items: items.map(cleanReq), updatedAt: at });
      setSaved(JSON.stringify(items));
      let text = "已儲存 ✓ 雲端管線下一輪（台北 10:17／13:47／20:17／22:47）會優先處理。";
      if (runNow) {
        try {
          await db.collection("aurora_ops_requests").add({
            workflow: "podnotes.yml", action: "dispatch", inputs: {}, note: "後台手動新增 Podcast 集數", state: "queued", mode: "queue",
            requestedBy: (typeof auth !== "undefined" && auth && auth.currentUser && auth.currentUser.email) || "", requestedAt: at,
          });
          text = "已儲存並送出處理請求 ✓ 排程監控代理幾分鐘內會啟動雲端管線；一集約需 10～20 分鐘，完成後進 PilotOne 審核。可按「重新整理狀態」查看。";
        } catch (e) { text = "已儲存 ✓ 但送出立即處理請求失敗（" + errText(e) + "），會等下一輪排程處理。"; }
      }
      say(text, true);
    } catch (e) { say("儲存失敗：" + errText(e)); }
    setBusy(false);
  };

  const seg = (id, label) => <button key={id} className={"ad-btn" + (mode === id ? " primary" : " ghost")} style={{ padding: "7px 12px", fontSize: 13 }} onClick={() => { setMode(id); say(""); }}>{label}</button>;
  const fld = { display: "flex", flexDirection: "column", gap: 4, flex: "1 1 180px", minWidth: 0 };
  const lbl = { color: "var(--text-3)", fontSize: 12 };
  const row = { display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" };
  const langSel = <label style={{ ...fld, flex: "0 1 120px" }}><span style={lbl}>語言</span>
    <select className="ad-in" value={f.lang} onChange={(e) => set({ lang: e.target.value })}><option value="zh">中文</option><option value="en">英文</option></select></label>;

  return (
    <div>
      <div style={{ color: "var(--text-4)", fontSize: 12.5, lineHeight: 1.7, marginBottom: 12 }}>
        指定<b style={{ color: "var(--text-1)" }}>單一集</b>做逐字稿＋康乃爾筆記＋三平台文案與圖卡，送 PilotOne 審核。不受「啟用節目」與 36 小時時間窗限制，可補做舊集或沒在常聽清單的節目；
        同一集做過不會重複處理。
      </div>

      <div style={box}>
        <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>{seg("rss", "常聽節目挑一集")}{seg("apple", "Apple Podcasts 連結")}{seg("audio", "音檔網址")}</div>

        {mode === "rss" ? (
          <div>
            <div style={row}>
              <label style={fld}><span style={lbl}>節目</span>
                <select className="ad-in" data-testid="pn-show" value={rssShow ? rssShow.code : ""} onChange={(e) => set({ code: e.target.value })}>
                  {withFeed.map((s) => <option key={s.code} value={s.code}>{s.show}</option>)}
                </select></label>
              <button className="ad-btn ghost" onClick={loadEps} disabled={eps === "loading" || !rssShow}>{eps === "loading" ? "讀取中…" : "載入最近集數"}</button>
            </div>
            {eps && eps.error ? <div style={{ color: "var(--illumination)", fontSize: 12.5, marginTop: 8 }}>{eps.error}</div> : null}
            {Array.isArray(eps) ? (
              <div style={{ marginTop: 10, maxHeight: 320, overflow: "auto", border: "1px solid var(--border)", borderRadius: "var(--radius-md)" }}>
                {eps.map((e, i) => {
                  const has = items.some((x) => x.audioUrl === e.audioUrl);
                  return (
                    <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 12px", borderTop: i ? "1px solid var(--border)" : "none" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ color: "var(--text-1)", fontSize: 13.5, fontWeight: 700 }}>{e.title}</div>
                        <div style={{ color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)" }}>{e.published}{e.duration ? " · " + e.duration : ""}</div>
                      </div>
                      <button className="ad-btn ghost" style={{ padding: "5px 12px", fontSize: 12.5, flex: "none" }} disabled={has} onClick={() => addEp(e)}>{has ? "已加入" : "加入"}</button>
                    </div>
                  );
                })}
              </div>
            ) : null}
            <div style={{ ...lbl, margin: "14px 0 6px" }}>或用發布日期／標題關鍵字指定（至少填一項；同日多集取最新、可再加關鍵字區分）</div>
            <div style={row}>
              <label style={{ ...fld, flex: "0 1 170px" }}><span style={lbl}>發布日期（台北）</span>
                <input className="ad-in" type="date" data-testid="pn-date" max={tpeToday()} value={f.date} onChange={(e) => set({ date: e.target.value })} /></label>
              <label style={fld}><span style={lbl}>標題關鍵字（選填）</span>
                <input className="ad-in" data-testid="pn-keyword" placeholder="例：EP612、輝達" value={f.keyword} onChange={(e) => set({ keyword: e.target.value })} /></label>
              <button className="ad-btn primary" data-testid="pn-add-rss" onClick={addRss}>加入清單</button>
            </div>
          </div>
        ) : mode === "apple" ? (
          <div>
            <div style={row}>
              <label style={{ ...fld, flex: "1 1 320px" }}><span style={lbl}>Apple Podcasts 單集連結（任何節目皆可）</span>
                <input className="ad-in" data-testid="pn-link" inputMode="url" placeholder="https://podcasts.apple.com/tw/podcast/…/id123456789?i=1000…" value={f.link} onChange={(e) => set({ link: e.target.value })} /></label>
              {langSel}
              <button className="ad-btn primary" data-testid="pn-add-apple" onClick={addApple}>加入清單</button>
            </div>
            <div style={{ ...lbl, marginTop: 8 }}>在 Apple Podcasts 對該集按「⋯ → 分享 → 拷貝連結」。節目名稱、標題、音檔由雲端管線自動查出；常聽清單裡的節目會沿用它的語言設定。</div>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={row}>
              <label style={fld}><span style={lbl}>節目</span>
                <select className="ad-in" value={f.code} onChange={(e) => set({ code: e.target.value })}>
                  {feeds.map((s) => <option key={s.code} value={s.code}>{s.show}</option>)}
                  <option value="__new">其他節目（自行輸入）</option>
                </select></label>
              {f.code === "__new" ? <label style={fld}><span style={lbl}>節目名稱</span><input className="ad-in" value={f.show} onChange={(e) => set({ show: e.target.value })} /></label> : null}
              {f.code === "__new" ? <label style={{ ...fld, flex: "0 1 150px" }}><span style={lbl}>節目代碼（英數小寫）</span><input className="ad-in" placeholder="myshow" value={f.newCode} onChange={(e) => set({ newCode: e.target.value })} /></label> : null}
              {f.code === "__new" ? langSel : null}
            </div>
            <div style={row}>
              <label style={{ ...fld, flex: "2 1 240px" }}><span style={lbl}>集數標題</span><input className="ad-in" data-testid="pn-title" value={f.title} onChange={(e) => set({ title: e.target.value })} /></label>
              <label style={{ ...fld, flex: "0 1 170px" }}><span style={lbl}>發布日期（台北）</span><input className="ad-in" type="date" max={tpeToday()} value={f.published} onChange={(e) => set({ published: e.target.value })} /></label>
            </div>
            <div style={row}>
              <label style={{ ...fld, flex: "1 1 320px" }}><span style={lbl}>音檔網址（mp3／m4a 直連，上限 600 MB）或單集網頁網址（常聽節目會自動到 RSS 對出該集與實際發布日期）</span>
                <input className="ad-in" data-testid="pn-audio" inputMode="url" placeholder="https://…/episode.mp3 或 https://open.firstory.fm/story/…" value={f.audioUrl} onChange={(e) => set({ audioUrl: e.target.value })} /></label>
              <button className="ad-btn primary" data-testid="pn-add-audio" onClick={addAudio}>加入清單</button>
            </div>
          </div>
        )}
      </div>

      {msg ? <div data-testid="pn-msg" style={{ color: msg.ok ? "var(--success)" : "var(--danger)", fontSize: 13, margin: "0 0 12px", lineHeight: 1.6 }}>{msg.text}</div> : null}

      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
        <b style={{ color: "var(--text-1)" }}>手動新增清單</b>
        <span style={{ color: "var(--text-4)", fontSize: 12 }}>{items.length}／{MANUAL_MAX}</span>
        <div style={{ flex: 1 }} />
        <button className="ad-btn ghost" style={{ padding: "6px 12px", fontSize: 12.5 }} onClick={loadStatus}>重新整理狀態</button>
        {doneCount ? <button className="ad-btn ghost" style={{ padding: "6px 12px", fontSize: 12.5 }} onClick={() => setItems((l) => l.filter((x) => stateOf(x).k !== "noted"))}>清掉已完成（{doneCount}）</button> : null}
      </div>
      {items.length === 0 ? <div style={{ color: "var(--text-3)", padding: 12 }}>清單是空的。用上面的表單加入要做筆記的集數。</div> : (
        <div style={{ display: "grid", gap: 8 }}>
          {items.map((x) => {
            const st = stateOf(x), s = st.s || {}, [label, color] = M_ST[st.k];
            const title = s.title || x.title || (x.kind === "apple" ? "Apple Podcasts 單集（待查詢）" : [x.date, x.keyword ? `標題含「${x.keyword}」` : ""].filter(Boolean).join("・") + " 的集數");
            const sub = [s.episodeId || "", s.published || x.published || "", x.kind === "rss" ? "RSS 搜尋" : x.kind === "apple" ? "Apple 連結" : "音檔網址"].filter(Boolean).join(" · ");
            return (
              <div key={x.rid} data-testid="pn-item" style={{ ...box, marginBottom: 0, padding: "12px 16px" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ ...chip(false), color }}>{label}</span>
                  <span style={chip(true)}>{s.show || x.show || "節目待查詢"}</span>
                  <div style={{ flex: 1 }} />
                  {["notfound", "failed", "noted"].includes(st.k) ? <button className="ad-btn ghost" style={{ padding: "4px 10px", fontSize: 12 }} title={st.k === "noted" ? "重新轉錄並重寫筆記" : "再試一次"}
                    onClick={() => setItems((l) => l.map((y) => (y.rid === x.rid ? { ...y, retry: new Date().toISOString() } : y)))}>{st.k === "noted" ? "重做" : "重試"}</button> : null}
                  <button className="ad-btn ghost" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => setItems((l) => l.filter((y) => y.rid !== x.rid))}>移除</button>
                </div>
                <div style={{ color: "var(--text-1)", fontWeight: 700, marginTop: 6, overflowWrap: "anywhere" }}>{title}</div>
                <div style={{ color: "var(--text-4)", fontSize: 11.5, fontFamily: "var(--font-mono)", marginTop: 2, overflowWrap: "anywhere" }}>{sub}</div>
                {st.d && st.d.headline ? <div style={{ color: "var(--text-2)", fontSize: 13, marginTop: 4 }}>{st.d.headline}</div> : null}
                {st.error ? <div style={{ color: "var(--danger)", fontSize: 12, marginTop: 4, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{st.error}</div> : null}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 14, flexWrap: "wrap" }}>
        <button className="ad-btn primary" data-testid="pn-save-run" onClick={() => save(true)} disabled={busy || !dirty}>{busy ? "儲存中…" : "儲存並立即處理"}</button>
        <button className="ad-btn ghost" data-testid="pn-save" onClick={() => save(false)} disabled={busy || !dirty}>只儲存（等下一輪排程）</button>
        {dirty ? <span style={{ color: "var(--illumination)", fontSize: 12.5 }}>有未儲存的變更</span> : null}
      </div>
    </div>
  );
}

/* ---------------- 處理進度（雲端管線 podnotes.yml 寫在 aurora_podcast_transcripts 的 stage） ---------------- */
/* 失敗（或寫筆記失敗）的集數可按：
   自動分析＝失敗次數歸零、重新下載音檔轉錄＋Claude 寫筆記（已有逐字稿只重寫筆記）；
   人工分析＝貼上自己的逐字稿／收聽筆記（aurora_podnotes_input/<集數ID>，僅管理者讀寫、不公開），管線跳過轉錄直接寫筆記送審。
   請求寫 aurora_podnotes/retry {items:[{id, mode, at}]}（管線處理後在集數文件記 retryAt＝at），並寫 aurora_ops_requests 立即觸發 podnotes.yml。 */
const STAGE = { transcribed: "已轉錄・待寫筆記", noted: "筆記完成・已送審", failed: "失敗" };
const STAGE_COLOR = { transcribed: "var(--intelligence)", noted: "var(--success)", failed: "var(--danger)" };
const RETRY_DOC = () => db.collection("aurora_podnotes").doc("retry");
const INPUT_COLL = "aurora_podnotes_input";
const RETRY_MAX = 30, INPUT_MIN = 200, INPUT_MAX = 250000;
const MODE_LABEL = { auto: "自動分析", manual: "人工分析" };
function ProgressTab() {
  const [rows, setRows] = useState(undefined);
  const [retry, setRetry] = useState([]);
  const [open, setOpen] = useState("");          // 正在編輯人工分析的集數ID
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({});           // {集數ID: [文字, 是否成功]}
  const load = useCallback(() => {
    db.collection(TR_COLL).orderBy("syncedAt", "desc").limit(30).get()
      .then((q) => setRows(q.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch((e) => setRows({ error: errText(e) }));
    RETRY_DOC().get().then((d) => setRetry((d.exists && Array.isArray(d.data().items)) ? d.data().items : [])).catch(() => setRetry([]));
  }, []);
  useEffect(load, [load]);
  if (rows === undefined) return <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>;
  if (rows.error) return <div style={{ color: "var(--danger)", padding: 12 }}>讀取失敗：{rows.error}</div>;
  const byId = Object.fromEntries(rows.map((x) => [x.id, x]));
  const pendingOf = (x) => retry.find((r) => r.id === x.id && r.at !== (x.retryAt || ""));
  const canRetry = (x) => x.stage === "failed" || (x.stage === "transcribed" && x.error);
  const say = (id, t, ok) => setMsg((m) => ({ ...m, [id]: [t, ok] }));

  const submit = async (x, mode) => {
    setBusy(x.id); say(x.id, "");
    try {
      const at = new Date().toISOString();
      if (mode === "manual") {
        const t = text.trim();
        if (t.length < INPUT_MIN) { setBusy(""); return say(x.id, `內容至少 ${INPUT_MIN} 字（目前 ${t.length} 字）`); }
        if (t.length > INPUT_MAX) { setBusy(""); return say(x.id, `內容最多 ${INPUT_MAX.toLocaleString()} 字（目前 ${t.length.toLocaleString()} 字）`); }
        await db.collection(INPUT_COLL).doc(x.id).set({ transcript: t, updatedAt: at });
      }
      // 已處理過的請求（retryAt 已等於 at）與重複的集數先清掉，最多保留 30 筆
      const keep = retry.filter((r) => r.id !== x.id && !(byId[r.id] && byId[r.id].retryAt === r.at));
      const items = [...keep, { id: x.id, mode, at }].slice(-RETRY_MAX);
      await RETRY_DOC().set({ items, updatedAt: at });
      setRetry(items);
      let t = `已排入${MODE_LABEL[mode]} ✓ 雲端管線下一輪（台北 10:17／13:47／20:17／22:47）會最優先處理。`;
      try {
        await db.collection("aurora_ops_requests").add({
          workflow: "podnotes.yml", action: "dispatch", inputs: {}, note: `後台${MODE_LABEL[mode]} Podcast 集數 ${x.id}`.slice(0, 200), state: "queued", mode: "queue",
          requestedBy: (typeof auth !== "undefined" && auth && auth.currentUser && auth.currentUser.email) || "", requestedAt: at,
        });
        t = `已排入${MODE_LABEL[mode]}並送出處理請求 ✓ 排程監控代理幾分鐘內會啟動雲端管線，` + (mode === "manual" ? "約 3～5 分鐘完成筆記並送 PilotOne 審核。" : "一集約需 10～20 分鐘。") + "可按「重新整理」查看。";
      } catch (e) { t += `（送出立即處理請求失敗：${errText(e)}）`; }
      say(x.id, t, true);
      if (mode === "manual") { setOpen(""); setText(""); }
    } catch (e) { say(x.id, "送出失敗：" + errText(e)); }
    setBusy("");
  };
  const openManual = async (x) => {
    if (open === x.id) { setOpen(""); return; }
    setOpen(x.id); setText("");
    try { const d = await db.collection(INPUT_COLL).doc(x.id).get(); if (d.exists) setText(d.data().transcript || ""); } catch (e) {}
  };
  const sbtn = { padding: "4px 10px", fontSize: 12 };

  return (
    <div>
      <div style={{ color: "var(--text-4)", fontSize: 12.5, marginBottom: 12, lineHeight: 1.7 }}>
        GitHub Actions「常聽 Podcast 重點筆記」每天台北 10:17／13:47／20:17／22:47 執行：下載音檔 → FunASR 逐字稿 → Claude 摘要與康乃爾筆記 → 圖卡與三平台文案 → PilotOne 送審。
        「已轉錄・待寫筆記」表示還沒設定 ANTHROPIC_API_KEY 或上一輪寫筆記失敗，下一輪會自動補做。
        失敗的集數可按「自動分析」（失敗次數歸零、重新下載音檔轉錄並寫筆記）或「人工分析」（貼上自己的逐字稿／收聽筆記，跳過轉錄直接寫筆記送審）。
      </div>
      <div style={{ marginBottom: 10 }}><button className="ad-btn ghost" style={sbtn} data-testid="pg-reload" onClick={() => { setRows(undefined); load(); }}>重新整理</button></div>
      {rows.length === 0 ? <div style={{ color: "var(--text-3)", padding: 12 }}>還沒有處理過任何一集。</div> : (
        <div style={{ display: "grid", gap: 8 }}>
          {rows.map((x) => {
            const pend = pendingOf(x), m = msg[x.id];
            return (
              <div key={x.id} data-testid="pg-row" style={{ ...box, marginBottom: 0, padding: "12px 16px" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ ...chip(false), color: STAGE_COLOR[x.stage] || "var(--text-2)" }}>{STAGE[x.stage] || x.stage || "—"}</span>
                  {pend ? <span style={{ ...chip(false), color: "var(--illumination)" }}>已排入{MODE_LABEL[pend.mode]}・等待管線</span> : null}
                  {x.manual ? <span style={chip(false)}>人工分析</span> : null}
                  <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{x.id} · {tpeFmt(x.notedAt || x.syncedAt)}{x.chars ? ` · 逐字稿 ${x.chars.toLocaleString()} 字` : ""}{x.corrections ? ` · 校正 ${x.corrections} 處` : ""}</span>
                  <div style={{ flex: 1 }} />
                  {canRetry(x) ? <>
                    <button className="ad-btn primary" style={sbtn} data-testid="pg-auto" disabled={!!busy} title="失敗次數歸零，重新下載音檔轉錄並寫筆記（已有逐字稿只重寫筆記）" onClick={() => submit(x, "auto")}>{busy === x.id ? "送出中…" : "自動分析"}</button>
                    <button className="ad-btn ghost" style={sbtn} data-testid="pg-manual" disabled={!!busy} title="貼上逐字稿或收聽筆記，跳過轉錄直接寫筆記送審" onClick={() => openManual(x)}>{open === x.id ? "收合" : "人工分析"}</button>
                  </> : null}
                </div>
                <div style={{ color: "var(--text-1)", fontWeight: 700, marginTop: 6 }}>{x.show}〈{x.title}〉</div>
                {x.headline ? <div style={{ color: "var(--text-2)", fontSize: 13, marginTop: 2 }}>{x.headline}</div> : null}
                {x.error ? <div style={{ color: "var(--danger)", fontSize: 12, marginTop: 4, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>（第 {x.attempts || 1} 次）{x.error}</div> : null}
                {Array.isArray(x.check) && x.check.length ? <div style={{ color: "var(--illumination)", fontSize: 12, marginTop: 4 }}>待核對：{x.check.join("；")}</div> : null}
                {open === x.id ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ color: "var(--text-3)", fontSize: 12, marginBottom: 6 }}>貼上這集的逐字稿或你的收聽筆記（至少 {INPUT_MIN} 字；僅管理者可見、不在前台公開）。管線會跳過轉錄，直接用這份內容產生摘要、康乃爾筆記、圖卡與三平台文案送 PilotOne 審核。</div>
                    <textarea className="ad-in" data-testid="pg-text" rows={10} style={{ width: "100%", fontSize: 13, lineHeight: 1.7 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="逐字稿／收聽筆記…" />
                    <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                      <button className="ad-btn primary" style={sbtn} data-testid="pg-manual-submit" disabled={!!busy || text.trim().length < INPUT_MIN} onClick={() => submit(x, "manual")}>{busy === x.id ? "送出中…" : "送出人工分析"}</button>
                      <span style={{ color: text.trim().length < INPUT_MIN ? "var(--text-4)" : "var(--success)", fontSize: 12 }}>{text.trim().length.toLocaleString()} 字</span>
                    </div>
                  </div>
                ) : null}
                {m && m[0] ? <div style={{ color: m[1] ? "var(--success)" : "var(--danger)", fontSize: 12.5, marginTop: 6 }}>{m[0]}</div> : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------- 單集：筆記＋圖卡＋逐字稿 ---------------- */
function EpisodeDetail({ ep, onBack }) {
  const [tr, setTr] = useState(undefined);
  const [q, setQ] = useState("");
  useEffect(() => {
    db.collection(TR_COLL).doc(ep.id).get().then((s) => setTr(s.exists ? s.data() : null)).catch((e) => setTr({ error: errText(e) }));
  }, [ep.id]);
  const rows = (ep.cornell && ep.cornell.rows) || [];
  const lines = tr && tr.transcript ? tr.transcript.split(/\n+/) : [];
  const shown = q ? lines.filter((l) => l.toLowerCase().includes(q.toLowerCase())) : lines;
  const copy = () => { try { navigator.clipboard.writeText(tr.transcript); } catch (e) {} };
  const draftId = `cs_pn-${ep.id}_${ep.added}`;
  return (
    <div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
        <button className="ad-btn ghost" onClick={onBack}>← 返回</button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: "var(--text-1)", fontWeight: 800, fontSize: 18 }}>{ep.show}〈{ep.title}〉</div>
          <div style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{ep.id} · {ep.date} · {ep.duration}</div>
        </div>
        <a className="ad-btn ghost" href={`${BASE}podcast.html?pn=${ep.id}#pn-${ep.id}`} target="_blank" rel="noopener noreferrer">前台筆記 ↗</a>
        <a className="ad-btn ghost" href={`${BASE}admin/pilotone/#review`} target="_blank" rel="noopener noreferrer" title={draftId}>PilotOne 審核 ↗</a>
        {ep.url ? <a className="ad-btn ghost" href={ep.url} target="_blank" rel="noopener noreferrer">原節目 ↗</a> : null}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>
        <div style={box}>
          <div className="ad-lbl">社群標題</div>
          <div style={{ color: "var(--text-1)", fontWeight: 700, marginBottom: 10 }}>{ep.headline || "—"}</div>
          <div className="ad-lbl">重點摘要</div>
          <ul style={{ color: "var(--text-2)", fontSize: 13.5, lineHeight: 1.7, margin: "0 0 10px", paddingLeft: 18 }}>{(ep.summary || []).map((x, i) => <li key={i}>{x}</li>)}</ul>
          <div className="ad-lbl">康乃爾筆記</div>
          {rows.map((r, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "0.9fr 1.8fr", gap: 10, padding: "6px 0", borderTop: i ? "1px solid var(--border)" : "none" }}>
              <b style={{ color: "var(--intelligence)", fontSize: 13 }}>{r.cue}</b><span style={{ color: "var(--text-2)", fontSize: 13 }}>{r.note}</span>
            </div>
          ))}
          {ep.cornell && ep.cornell.summary ? <div style={{ marginTop: 8, color: "var(--text-1)", fontSize: 13 }}>總結：{ep.cornell.summary}</div> : null}
        </div>
        <div style={box}>
          <div className="ad-lbl">社群圖卡（莫蘭迪藍）</div>
          {ep.cards && ep.cards.ig ? <img src={BASE + ep.cards.ig} alt="IG 圖卡" style={{ width: "100%", borderRadius: 10, border: "1px solid var(--border)" }} /> : <div style={{ color: "var(--text-4)" }}>尚未同步圖卡</div>}
          {ep.cards && ep.cards.fb ? <img src={BASE + ep.cards.fb} alt="FB 圖卡" style={{ width: "100%", borderRadius: 10, border: "1px solid var(--border)", marginTop: 10 }} /> : null}
        </div>
      </div>
      <div style={box}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
          <div className="ad-lbl" style={{ margin: 0 }}>逐字稿（僅管理者可見，不在前台公開）{tr && tr.chars ? `· ${tr.chars.toLocaleString()} 字` : ""}</div>
          <div style={{ flex: 1 }} />
          {tr && tr.transcript ? <input className="ad-in" style={{ maxWidth: 220 }} placeholder="搜尋逐字稿…" value={q} onChange={(e) => setQ(e.target.value)} /> : null}
          {tr && tr.transcript ? <button className="ad-btn ghost" onClick={copy}>複製全文</button> : null}
        </div>
        {tr === undefined ? <div style={{ color: "var(--text-3)" }}>載入中…</div>
          : tr === null ? <div style={{ color: "var(--text-4)" }}>找不到這集的逐字稿。</div>
          : tr.error ? <div style={{ color: "var(--danger)" }}>讀取失敗：{tr.error}</div>
          : (
            <div style={{ maxHeight: 520, overflow: "auto", background: "var(--night-850)", borderRadius: "var(--radius-md)", padding: "12px 14px",
              color: "var(--text-2)", fontSize: 13.5, lineHeight: 1.8, whiteSpace: "pre-wrap" }}>
              {shown.length ? shown.join("\n\n") : "（沒有符合的段落）"}
              {tr.truncated ? "\n\n…（逐字稿過長，後台僅存前 25 萬字）" : ""}
            </div>
          )}
        {tr && tr.transcriber ? <div style={{ color: "var(--text-4)", fontSize: 11.5, marginTop: 6 }}>轉錄：{tr.transcriber}</div> : null}
      </div>
    </div>
  );
}

function NotesTab() {
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(null);
  const [show, setShow] = useState("全部");
  useEffect(() => {
    fetch(BASE + "data/podnotes.json", { cache: "no-store" }).then((r) => r.json()).then((d) => setData(d.items || [])).catch(() => setData([]));
  }, []);
  if (sel) return <EpisodeDetail ep={sel} onBack={() => setSel(null)} />;
  if (!data) return <div style={{ color: "var(--text-3)", padding: 20 }}>載入中…</div>;
  const shows = ["全部", ...Array.from(new Set(data.map((x) => x.show)))];
  const list = data.filter((x) => show === "全部" || x.show === show);
  return (
    <div>
      {shows.length > 2 ? (
        <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
          {shows.map((s) => <button key={s} className="ad-btn ghost" style={{ padding: "6px 12px", fontSize: 12.5, ...(show === s ? { background: "var(--brand-soft)", color: "var(--text-1)" } : {}) }} onClick={() => setShow(s)}>{s}</button>)}
        </div>
      ) : null}
      {list.length === 0 ? <div style={{ color: "var(--text-3)", padding: 12 }}>還沒有完成的筆記。要指定某一集請到「手動新增」。雲端管線每天台北 10:17／13:47／20:17／22:47 處理啟用節目的最新一集，完成後會出現在這裡。</div> : (
        <div style={{ display: "grid", gap: 10 }}>
          {list.map((x) => (
            <button key={x.id} onClick={() => setSel(x)} style={{ ...box, marginBottom: 0, textAlign: "left", cursor: "pointer", display: "flex", gap: 14, alignItems: "center" }}>
              {x.cards && x.cards.ig ? <img src={BASE + x.cards.ig} alt="" loading="lazy" style={{ width: 72, height: 72, borderRadius: 8, objectFit: "cover", flex: "none" }} /> : null}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={chip(true)}>{x.show}</span>
                  <span style={{ color: "var(--text-3)", fontSize: 12, fontFamily: "var(--font-mono)" }}>{x.date} · {x.duration}</span>
                </div>
                <div style={{ color: "var(--text-1)", fontWeight: 800, marginTop: 4 }}>{x.headline || x.title}</div>
                <div style={{ color: "var(--text-4)", fontSize: 12, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.title}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PodNotesPanel() {
  const [tab, setTab] = useState("notes");
  const t = (id, label) => <button className={"ad-btn" + (tab === id ? " primary" : " ghost")} style={{ padding: "8px 14px" }} onClick={() => setTab(id)}>{label}</button>;
  return (
    <div>
      <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: "0 0 4px" }}>Podcast 重點筆記</h2>
      <div style={{ color: "var(--text-3)", fontSize: 12.5, marginBottom: 14 }}>常聽節目逐字稿 → 康乃爾筆記 → FB／IG／Threads 文案與莫蘭迪藍圖卡 → PilotOne 審核發布。SOP：docs/PODNOTES_SOP.md</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>{t("notes", "筆記與逐字稿")}{t("manual", "手動新增")}{t("progress", "處理進度")}{t("shows", "啟用節目")}</div>
      {tab === "notes" ? <NotesTab /> : tab === "manual" ? <ManualTab /> : tab === "progress" ? <ProgressTab /> : <ShowsTab />}
    </div>
  );
}
window.PodNotesPanel = PodNotesPanel;
})();
