/* =====================================================================
   排程新聞抓取現況 · 後台「排程監控 › 新聞來源」分頁（2026-12-18）
   - 列出各排程的新聞來源、網址、最近抓取時間與成敗，並可新增／修改／刪除來源與排程。
   - 設定：Firestore aurora_news_sources/config（單一文件）。開分頁時 get() 讀 1 次、每次儲存 set() 寫 1 次，
     不即時訂閱（Spark 免費額度）。文件不存在或讀取失敗時，改讀網站上的 data/news-sources.json。
   - 監控代理每輪把文件同步到 data/news-sources.json（排程從網站讀）；同步狀態見快照 newsSync。
   - 最近抓取：快照 newsFetch（各排程寫在 Drive 的逐筆回報）；排程尚未回報時顯示 2026-12-18 盤點結果。
   - 純邏輯在 scripts/monitor/news-sources.mjs（window.AuroraMonitorCore.newsSources）。
   - 需於 admin.jsx 之後、schedule-monitor.jsx 之前或之後載入皆可（共用 db、auth、errText）。
   ===================================================================== */
(function () {
const { useState, useEffect, useMemo } = React;
const SITE = "/AllenI3Aurora/";

const NS_CSS = `
.ns-head { display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; }
.ns-tools { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.ns-tools .ad-in { width:220px; padding:8px 10px; font-size:14px; }
.ns-sched { margin:0 0 18px; }
.ns-sched-top { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:baseline; justify-content:space-between; margin-bottom:8px; }
.ns-sched-top h3 { margin:0; }
.ns-row { display:grid; grid-template-columns: 96px minmax(0,1.5fr) 150px minmax(0,1.6fr) auto; gap:10px; align-items:center; padding:10px 14px; border-top:1px solid var(--border-subtle); font-size:13px; }
.ns-row:first-child { border-top:0; }
.ns-row b { color:var(--text-1); }
.ns-url { font-family:var(--font-mono); font-size:11.5px; color:var(--text-3); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block; }
.ns-url:hover { color:var(--text-1); }
.ns-off { opacity:.55; }
.ns-acts { display:flex; gap:6px; justify-content:flex-end; }
.ns-acts .ad-btn { padding:5px 9px; font-size:12px; }
.ns-tag { font-size:11px; padding:1px 7px; border-radius:999px; background:var(--night-700); color:var(--text-3); margin-left:6px; white-space:nowrap; }
@media (max-width: 860px) {
  .ns-row { grid-template-columns: 86px minmax(0,1fr); }
  .ns-row > :nth-child(n+3) { grid-column: 2; }
  .ns-acts { justify-content:flex-start; }
}
`;
function useNsStyle() {
  useEffect(() => {
    if (document.getElementById("ns-style")) return;
    const el = document.createElement("style"); el.id = "ns-style"; el.textContent = NS_CSS; document.head.appendChild(el);
  }, []);
}
const TONE = {
  success: ["var(--success)", "var(--success-soft)"], info: ["var(--info)", "var(--info-soft)"],
  warning: ["var(--warning)", "var(--warning-soft)"], danger: ["var(--danger)", "var(--danger-soft)"],
  muted: ["var(--text-3)", "var(--night-700)"],
};
function ResultPill({ k, ns }) {
  const [label, tone] = ns.RESULTS[k] || ns.RESULTS.unknown;
  const [fg, bg] = TONE[tone] || TONE.muted;
  return <span className="sm-pill" style={{ color: fg, background: bg }}><span className="sm-dot" style={{ background: fg }} />{label}</span>;
}
const errMsg = (e) => (typeof errText === "function" ? errText(e) : (e && e.message) || String(e));

function NewsSourcesPanel({ snap, core, now }) {
  useNsStyle();
  const ns = core && core.newsSources;
  const [cfg, setCfg] = useState(null);          // 目前設定（normalizeConfig 後）
  const [origin, setOrigin] = useState("");     // firestore｜site
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState("all");      // all｜issue｜fail
  const [dlg, setDlg] = useState(null);         // { type:"source"|"schedule", schedId, item }
  const [toast, setToast] = useState("");
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 5200); };

  const load = async () => {
    if (!ns) return;
    setBusy(true); setLoadErr("");
    let fsErr = "";
    if (typeof db !== "undefined" && db) {
      try {
        const d = await db.doc(ns.CONFIG_DOC).get();
        if (d.exists) { setCfg(ns.normalizeConfig(d.data())); setOrigin("firestore"); setBusy(false); return; }
      } catch (e) { fsErr = errMsg(e); }
    }
    try {
      const res = await fetch(SITE + ns.DATA_FILE + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setCfg(ns.normalizeConfig(await res.json())); setOrigin("site");
      if (fsErr) setLoadErr(`後台設定讀取失敗，暫以網站版本顯示：${fsErr}`);
    } catch (e) { setLoadErr(`讀不到來源清單：${fsErr || e.message}`); }
    setBusy(false);
  };
  useEffect(() => { load(); }, [ns]); // eslint-disable-line react-hooks/exhaustive-deps

  const reports = (snap && snap.newsFetch && snap.newsFetch.reports) || [];
  const merged = useMemo(() => (ns && cfg ? ns.mergeStatus(cfg, reports, now) : []), [ns, cfg, reports, now]);
  const sum = useMemo(() => (ns ? ns.summarize(merged) : null), [ns, merged]);

  const save = async (next, msg) => {
    if (!db || !auth || !auth.currentUser) throw new Error("請先以管理者帳號登入");
    const doc = ns.buildConfigDoc(next, auth.currentUser.email);
    await db.doc(ns.CONFIG_DOC).set(doc);
    setCfg(ns.normalizeConfig(doc)); setOrigin("firestore");
    flash(msg + "。監控代理下一輪（約 15 分鐘）會同步到網站，排程從網站讀取。");
  };
  const run = async (fn, msg) => {
    setBusy(true);
    try { await save(fn(cfg), msg); } catch (e) { flash("儲存失敗：" + errMsg(e)); }
    setBusy(false);
  };
  const delSource = (s, src) => {
    if (!window.confirm(`確定刪除「${s.name}」的來源「${src.name}」？`)) return;
    run((c) => ns.removeSource(c, s.id, src.id), `已刪除「${src.name}」`);
  };
  const delSched = (s) => {
    if (!window.confirm(`確定刪除排程「${s.name}」與其 ${s.rows.length} 筆來源？`)) return;
    run((c) => ns.removeSchedule(c, s.id), `已刪除排程「${s.name}」`);
  };
  const toggle = (s, src) => run((c) => ns.upsertSource(c, s.id, { ...src, enabled: !src.enabled }).cfg, `${src.enabled ? "已停用" : "已啟用"}「${src.name}」`);

  if (!ns) return <div className="sm-list"><div className="sm-empty">載入來源邏輯中…</div></div>;

  const sync = snap && snap.newsSync;
  const syncText = !cfg ? "" : origin === "site"
    ? "目前顯示網站上的 data/news-sources.json；第一次儲存後改由後台管理"
    : !sync ? "等待監控代理同步"
    : !sync.ok ? `同步失敗：${sync.error}`
    : sync.state === "in-sync" && sync.configAt === cfg.updatedAt ? `已同步到網站（${core.ago(Date.parse(sync.at), now)}檢查）`
    : sync.state === "committed" && sync.configAt === cfg.updatedAt ? `已提交到網站（${core.ago(Date.parse(sync.at), now)}）`
    : "已儲存，等待監控代理下一輪同步到網站";
  const ql = q.trim().toLowerCase();
  const hit = (r) => (!ql || `${r.name} ${r.url} ${r.note}`.toLowerCase().includes(ql))
    && (only === "all" || (only === "fail" ? r.latest.result === "fail" : r.enabled && ns.severity(r.latest.result) >= 2));

  return (
    <section className="sm-sec">
      <div className="ns-head">
        <div>
          <h3 style={{ marginBottom: 2 }}>排程新聞抓取現況 <small>{sum ? `${merged.length} 個排程 · ${sum.total} 筆來源` : ""} · 時間皆為台北</small></h3>
          <div className="sm-sub" style={{ marginTop: 0 }}>
            {cfg && cfg.updatedAt ? <>清單最後更新 {core.fmtTpe(Date.parse(cfg.updatedAt))}{cfg.updatedBy ? `（${cfg.updatedBy}）` : ""} · </> : null}
            {syncText}
            {snap && snap.newsFetch ? <> · 排程回報 {reports.length} 份</> : null}
          </div>
        </div>
        <div className="ns-tools">
          <input className="ad-in" placeholder="搜尋名稱或網址" value={q} onChange={(e) => setQ(e.target.value)} />
          {[["all", "全部"], ["issue", "需處理"], ["fail", "失敗"]].map(([k, l]) => (
            <button key={k} className={"ad-btn" + (only === k ? " primary" : " ghost")} style={{ padding: "7px 12px" }} onClick={() => setOnly(k)}>{l}</button>
          ))}
          <button className="ad-btn ghost" onClick={load} disabled={busy}>↻ 重新載入</button>
          <button className="ad-btn" onClick={() => setDlg({ type: "schedule", item: null })} disabled={busy || !cfg}>＋ 新增排程</button>
        </div>
      </div>

      {loadErr && <div className="sm-banner" style={{ color: "var(--warning)", background: "var(--warning-soft)" }}>{loadErr}</div>}
      {sum && <div className="sm-stats" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        {[["成功", sum.ok, "success", "all"], ["需注意", sum.warn, "warning", "issue"], ["失敗", sum.fail, "danger", "fail"], ["尚無紀錄／停用", sum.none + sum.disabled, "muted", "all"]].map(([l, n, tone, f]) => (
          <button key={l} className="sm-stat" data-on={only === f && f !== "all" ? "1" : "0"} onClick={() => setOnly(only === f ? "all" : f)}>
            <b>{n}</b><span><i className="sm-dot" style={{ background: TONE[tone][0] }} />{l}</span>
          </button>
        ))}
      </div>}
      {!snap || !snap.newsFetch || !reports.length
        ? <div className="sm-banner" style={{ color: "var(--text-2)" }}>排程還沒有逐筆回報抓取結果，「最近抓取」先顯示 2026-12-18 來源盤點；排程開始寫 Drive ops/fetch/fetch_report_&lt;排程 id&gt;.json 後會自動改成每輪實際結果。</div>
        : null}

      {!cfg ? <div className="sm-list"><div className="sm-empty">{busy ? "載入中…" : "沒有來源清單"}</div></div> : merged.map((s) => {
        const rows = s.rows.filter(hit);
        if ((ql || only !== "all") && !rows.length) return null;
        return (
          <div key={s.id} className="ns-sched">
            <div className="ns-sched-top">
              <h3>{s.name} <small>{s.when} · {ns.KINDS[s.kind] || s.kind} · id {s.id}{s.report ? ` · 最近回報 ${core.fmtTpe(Date.parse(s.report.runAt))}` : ""}</small></h3>
              <div className="ns-acts">
                <button className="ad-btn" onClick={() => setDlg({ type: "source", schedId: s.id, item: null })} disabled={busy}>＋ 來源</button>
                <button className="ad-btn ghost" onClick={() => setDlg({ type: "schedule", item: s })} disabled={busy}>編輯排程</button>
                <button className="ad-btn danger" onClick={() => delSched(s)} disabled={busy}>刪除</button>
              </div>
            </div>
            {s.note ? <div className="sm-k" style={{ margin: "-4px 0 8px" }}>{s.note}</div> : null}
            <div className="sm-list">
              {rows.length ? rows.map((r) => (
                <div key={r.id} className={"ns-row" + (r.enabled ? "" : " ns-off")}>
                  <div><ResultPill k={r.enabled ? r.latest.result : "none"} ns={ns} /></div>
                  <div style={{ minWidth: 0 }}>
                    <b>{r.name}</b>{!r.enabled && <span className="ns-tag">已停用</span>}
                    {r.url ? <a className="ns-url" href={r.url} target="_blank" rel="noopener noreferrer" title={r.url}>{r.url}</a> : <span className="ns-url">無固定網址</span>}
                  </div>
                  <div className="sm-k">
                    {r.latest.at ? <>{core.fmtTpe(Date.parse(r.latest.at))}<br />{core.ago(Date.parse(r.latest.at), now)}</> : "—"}
                    {r.latest.from === "audit" ? <div>（盤點）</div> : null}
                  </div>
                  <div style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                    {r.latest.note || null}
                    {r.note ? <div className="sm-k">{r.note}</div> : null}
                  </div>
                  <div className="ns-acts">
                    <button className="ad-btn ghost" onClick={() => setDlg({ type: "source", schedId: s.id, item: r })} disabled={busy}>編輯</button>
                    <button className="ad-btn ghost" onClick={() => toggle(s, r)} disabled={busy}>{r.enabled ? "停用" : "啟用"}</button>
                    <button className="ad-btn danger" onClick={() => delSource(s, r)} disabled={busy}>刪除</button>
                  </div>
                </div>
              )) : <div className="sm-empty">這個排程還沒有來源</div>}
              {s.extra && s.extra.length ? <div className="sm-k" style={{ padding: "8px 14px", borderTop: "1px solid var(--border-subtle)" }}>
                本輪回報另有 {s.extra.length} 筆清單外的來源：{s.extra.map((x) => x.name || x.url).join("、")}
              </div> : null}
            </div>
          </div>
        );
      })}

      {dlg && dlg.type === "source" && <SourceDialog ns={ns} item={dlg.item} schedName={(cfg.schedules.find((x) => x.id === dlg.schedId) || {}).name}
        onClose={() => setDlg(null)}
        onSave={async (src) => { await save(ns.upsertSource(cfg, dlg.schedId, src).cfg, dlg.item ? `已更新「${src.name}」` : `已新增「${src.name}」`); setDlg(null); }} />}
      {dlg && dlg.type === "schedule" && <ScheduleDialog ns={ns} item={dlg.item}
        onClose={() => setDlg(null)}
        onSave={async (sc) => { await save(ns.upsertSchedule(cfg, sc).cfg, dlg.item ? `已更新排程「${sc.name}」` : `已新增排程「${sc.name}」`); setDlg(null); }} />}
      {toast && <div className="sm-toast" role="status">{toast}</div>}
    </section>
  );
}

function useEsc(onClose) {
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
}
function Dialog({ title, sub, err, busy, onClose, onOk, okLabel, children }) {
  useEsc(onClose);
  return (
    <div className="sm-modal" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sm-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h4>{title}</h4>
        {sub ? <div className="sm-sub">{sub}</div> : null}
        {children}
        {err && <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 12 }}>{err}</div>}
        <div className="sm-actions" style={{ marginTop: 18, justifyContent: "flex-end" }}>
          <button className="ad-btn ghost" onClick={onClose}>取消</button>
          <button className="ad-btn primary" onClick={onOk} disabled={busy}>{busy ? "儲存中…" : okLabel}</button>
        </div>
      </div>
    </div>
  );
}
function useSubmit(onSave) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const go = async (v, invalid) => {
    if (invalid) { setErr(invalid); return; }
    setBusy(true); setErr("");
    try { await onSave(v); } catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  return { busy, err, go };
}

function SourceDialog({ ns, item, schedName, onClose, onSave }) {
  const [v, setV] = useState(() => ({ id: item ? item.id : "", name: item ? item.name : "", url: item ? item.url : "", note: item ? item.note : "", enabled: item ? item.enabled : true }));
  const { busy, err, go } = useSubmit(onSave);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <Dialog title={item ? "編輯來源" : "新增來源"} sub={schedName} err={err} busy={busy} onClose={onClose} okLabel="儲存"
      onOk={() => go({ ...v, name: v.name.trim(), url: v.url.trim(), note: v.note.trim() }, ns.validateSource(v))}>
      <div className="sm-field"><label className="ad-lbl">名稱</label><input className="ad-in" maxLength={ns.LIMITS.name} value={v.name} onChange={set("name")} placeholder="例：Hacker News 原站" /></div>
      <div className="sm-field"><label className="ad-lbl">網址（沒有固定網址可留空）</label><input className="ad-in" maxLength={ns.LIMITS.url} value={v.url} onChange={set("url")} placeholder="https://…" inputMode="url" /></div>
      <div className="sm-field"><label className="ad-lbl">備註（給排程看的讀取說明，選填）</label><input className="ad-in" maxLength={ns.LIMITS.note} value={v.note} onChange={set("note")} /></div>
      <div className="sm-field"><label className="sm-check"><input type="checkbox" checked={v.enabled} onChange={set("enabled")} />啟用（停用後排程略過這個來源）</label></div>
    </Dialog>
  );
}
function ScheduleDialog({ ns, item, onClose, onSave }) {
  const [v, setV] = useState(() => ({ id: item ? item.id : "", name: item ? item.name : "", when: item ? item.when : "", kind: item ? item.kind : "claude", note: item ? item.note : "" }));
  const { busy, err, go } = useSubmit(onSave);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog title={item ? "編輯排程" : "新增排程"} sub={item ? `id ${item.id}（排程依此讀取來源，建立後不可改）` : "id 由名稱自動產生；排程讀取來源與回報時用這個 id"} err={err} busy={busy} onClose={onClose} okLabel="儲存"
      onOk={() => go({ ...v, name: v.name.trim(), when: v.when.trim(), note: v.note.trim(), ...(item ? {} : { id: v.id.trim() }) }, ns.validateSchedule(v))}>
      <div className="sm-field"><label className="ad-lbl">排程名稱</label><input className="ad-in" maxLength={ns.LIMITS.name} value={v.name} onChange={set("name")} /></div>
      {!item && <div className="sm-field"><label className="ad-lbl">id（英數與 -，選填）</label><input className="ad-in" maxLength={40} value={v.id} onChange={set("id")} placeholder="例：noon" /></div>}
      <div className="sm-field"><label className="ad-lbl">執行時間</label><input className="ad-in" maxLength={ns.LIMITS.when} value={v.when} onChange={set("when")} placeholder="例：每日 11:30" /></div>
      <div className="sm-field"><label className="ad-lbl">類型</label>
        <div className="sm-seg">{Object.entries(ns.KINDS).map(([k, l]) => (
          <button key={k} className={"ad-btn" + (v.kind === k ? " primary" : " ghost")} onClick={() => setV({ ...v, kind: k })}>{l}</button>
        ))}</div>
      </div>
      <div className="sm-field"><label className="ad-lbl">備註（選填）</label><input className="ad-in" maxLength={ns.LIMITS.note} value={v.note} onChange={set("note")} /></div>
    </Dialog>
  );
}

window.NewsSourcesPanel = NewsSourcesPanel;
})();
