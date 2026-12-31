/* =====================================================================
   PilotOne · 發布設定（排程貼文免審直接發布，2026-12-31）
   逐類別選「人工核准／直接發布」，寫 Firestore aurora_social_meta/direct_publish；
   素材匯入時由 scripts/social/ingest-content.mjs 讀取，品質檢查（direct-core.mjs）全過才直接發布。
   先改後存：畫面上的變更按「儲存」才生效，避免誤觸就對外發文。
   需於 admin.jsx 之後、content-hub.jsx 之前載入（共用 db、auth、OWNER_EMAIL、errText、fmtLocal、socAutoOff…）。
   ===================================================================== */
(function () {
const { useState, useEffect, useMemo } = React;

/* direct-topics:start（純資料與純函式，scripts/social/direct.test.mjs 直接載入這一段；代碼須與 ingest-core.mjs 的主題一致） */
const DP_DOC = "aurora_social_meta/direct_publish";
const DP_GROUPS = [
  { id: "market", label: "台股每日快訊", topics: [
    { key: "tsm-prebrief", label: "台股盤前速報", when: "交易日 06:30" },
    { key: "ma-breakout", label: "台股均線多頭突破", when: "交易日 16:08" },
    { key: "txf-flash", label: "台股台指期快訊", when: "交易日 16:56" },
    { key: "dailypick", label: "極光日報・每日來一股", when: "交易日 18:49" },
    { key: "heatmap", label: "台股熱力圖．上市／上櫃", when: "交易日 19:56" },
    { key: "industryflow", label: "極光日報・產業資金動能", when: "交易日 20:00" },
    { key: "stockradar", label: "台股選股雷達", when: "交易日 晚間" },
  ] },
  { id: "brief", label: "艾倫極光日報與午報", topics: [
    { key: "daily", label: "艾倫極光日報", when: "每日 08:00" },
    { key: "noon", label: "艾倫極光午報", when: "每日 中午" },
  ] },
  { id: "periodic", label: "週報與月報", topics: [
    { key: "tw-whale-weekly", label: "台股大戶籌碼週報", when: "每週六 09:00", mails: "週報" },
    { key: "weekly", label: "艾倫極光週報", when: "每週日 08:00", mails: "週報" },
    { key: "monthly", label: "艾倫極光月報", when: "每月 1 日 07:00", mails: "月報" },
    { key: "revenue3up", label: "極光月報・營收三升選股", when: "每月 20 日 21:00", mails: "月報" },
  ] },
  { id: "notes", label: "重點筆記與專題", topics: [
    { key: "pn", label: "常聽 Podcast 重點筆記", when: "每日數則", family: true },
    { key: "yt", label: "常看 YouTube 重點筆記", when: "每日數則", family: true },
    { key: "stock", label: "個股交易診斷", when: "不定時", family: true },
    { key: "fin", label: "理財專題", when: "不定時", family: true },
    { key: "book", label: "讀書筆記", when: "不定時", family: true },
    { key: "pc", label: "自有 Podcast 單集", when: "不定時", family: true },
  ] },
];
const DP_TOPICS = DP_GROUPS.flatMap((g) => g.topics);
const DP_GRACE = [0, 10, 30];
/* 貼文 → 類別代碼（主題家族以前綴辨識） */
function dpKeyOf(topic) {
  const t = String(topic || "");
  if (DP_TOPICS.some((x) => !x.family && x.key === t)) return t;
  const f = DP_TOPICS.find((x) => x.family && t.indexOf(x.key + "-") === 0);
  return f ? f.key : null;
}
/* 讀到的設定 → 畫面狀態（沒有設定過＝全部人工核准） */
function dpNormalize(d) {
  const o = d && typeof d === "object" ? d : {};
  return { enabled: o.enabled === true, direct: DP_TOPICS.map((x) => x.key).filter((k) => Array.isArray(o.direct) && o.direct.indexOf(k) >= 0),
    graceMinutes: DP_GRACE.indexOf(o.graceMinutes) >= 0 ? o.graceMinutes : 0, notify: o.notify !== false };
}
function dpPayload(s, who, nowIso) {
  const n = dpNormalize(s);
  return { enabled: n.enabled, direct: n.direct, graceMinutes: n.graceMinutes, notify: n.notify, updatedAt: nowIso, updatedBy: String(who || "") };
}
/* 這份設定實際會直接發布的類別（總開關關閉＝沒有） */
const dpActive = (s) => { const n = dpNormalize(s); return n.enabled ? n.direct : []; };
/* 儲存前的變更說明 */
function dpChanges(from, to) {
  const a = dpActive(from), b = dpActive(to), name = (k) => (DP_TOPICS.find((x) => x.key === k) || {}).label || k;
  const f = dpNormalize(from), t = dpNormalize(to), other = [];
  if (f.enabled !== t.enabled) other.push(t.enabled ? "開啟總開關" : "關閉總開關");
  if (f.graceMinutes !== t.graceMinutes) other.push(t.graceMinutes ? `發布前緩衝 ${t.graceMinutes} 分鐘` : "通過檢查後立即發布");
  if (f.notify !== t.notify) other.push(t.notify ? "開啟發布結果通知" : "關閉發布結果通知");
  if (!t.enabled && f.direct.join() !== t.direct.join()) other.push("類別選擇（總開關開啟後才生效）");
  return { on: b.filter((k) => a.indexOf(k) < 0).map(name), off: a.filter((k) => b.indexOf(k) < 0).map(name), other };
}
/* 各類別近期成績：則數、退回數、檢查未過數、最近一則、目前待審 */
function dpStats(rows) {
  const out = {};
  for (const r of rows || []) {
    const src = r.source || {};
    const k = src.type === "claude-schedule" ? dpKeyOf(src.topic) : null;
    if (!k) continue;
    const o = out[k] || (out[k] = { total: 0, rejected: 0, held: 0, waiting: 0, last: "" });
    o.total++;
    if (r.queueState === "rejected") o.rejected++;
    if (Array.isArray(r.autoHold) && r.autoHold.length) o.held++;
    if (r.queueState === "draft" && !(r.hub && r.hub.archived)) o.waiting++;
    if (String(r.createdAt || "") > o.last) o.last = String(r.createdAt);
  }
  return out;
}
/* direct-topics:end */

const box = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)" };
const title = { fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 16, fontWeight: 800, margin: 0 };
const small = { color: "var(--text-3)", fontSize: 12.5, lineHeight: 1.7 };

/* 分段選擇（鍵盤可操作的單選群組） */
function Segmented({ center, label, value, options, onChange, disabled }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: "inline-flex", alignSelf: center ? "center" : "flex-start", border: "1px solid var(--border-strong)", borderRadius: "var(--radius-md)", overflow: "hidden", flex: "none", opacity: disabled ? 0.55 : 1 }}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.value)}
            style={{ cursor: disabled ? "not-allowed" : "pointer", border: 0, borderLeft: i ? "1px solid var(--border-strong)" : 0, padding: "9px 14px", minHeight: 40, fontSize: 13, fontWeight: 700, fontFamily: "var(--font-display)", whiteSpace: "nowrap",
              background: on ? (o.tone === "go" ? "var(--success)" : "var(--night-600, var(--night-700))") : "transparent",
              color: on ? (o.tone === "go" ? "var(--night-900)" : "var(--text-1)") : "var(--text-3)" }}>{o.label}</button>
        );
      })}
    </div>
  );
}
function Switch({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ cursor: disabled ? "not-allowed" : "pointer", width: 52, height: 30, borderRadius: 15, position: "relative", flex: "none", padding: 0, opacity: disabled ? 0.55 : 1,
        background: on ? "var(--success)" : "var(--night-700)", border: "1px solid var(--border-strong)" }}>
      <span aria-hidden="true" style={{ position: "absolute", top: 3, left: on ? 25 : 3, width: 22, height: 22, borderRadius: 11, background: "var(--text-1)", transition: "left .15s" }} />
    </button>
  );
}

const CHECKS = [
  "產出端已標記驗證通過，且產出不超過 6 小時",
  "文案沒有未完成的字樣或隱形字元；股市類每個平台都有投資免責聲明",
  "圖卡讀得到、尺寸夠大，IG 比例符合規定，且沒有殘留 AI 標記（C2PA）",
  "你退回或封存過的貼文，重產後仍要你看過",
];

function DirectPublishPanel({ list, flash }) {
  const [saved, setSaved] = useState(null);   // Firestore 上的設定；null＝讀取中
  const [s, setS] = useState(null);           // 畫面上的設定
  const [pub, setPub] = useState(null);       // 各平台自動發布開關
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const owner = who === OWNER_EMAIL;

  const load = async () => {
    setErr("");
    try {
      const [d, p] = await Promise.all([db.doc(DP_DOC).get(), db.doc(SOC_SETTINGS_DOC).get()]);
      const v = d.exists ? d.data() : {};
      setSaved(v); setS(dpNormalize(v)); setPub(p.exists ? p.data() : {});
    } catch (ex) { setErr("讀取發布設定失敗：" + errText(ex)); }
  };
  useEffect(() => { load(); }, []);

  const stats = useMemo(() => dpStats(list), [list]);
  const ch = saved && s ? dpChanges(saved, s) : { on: [], off: [], other: [] };
  const count = ch.on.length + ch.off.length + ch.other.length;
  useEffect(() => { // 有未儲存變更時，關頁前提醒
    if (!count) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [count]);

  if (!s) return err ? <div style={{ ...box, padding: 18, color: "var(--danger)", fontSize: 13 }}>{err} <button className="ad-btn ghost" onClick={load}>重試</button></div> : <div style={small}>載入中…</div>;

  const setMany = (keys, on) => setS((x) => ({ ...x, direct: DP_TOPICS.map((t) => t.key).filter((k) => (keys.indexOf(k) >= 0 ? on : x.direct.indexOf(k) >= 0)) }));
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const doc = dpPayload(s, who, new Date().toISOString());
      const ref = db.doc(DP_DOC);
      await db.runTransaction(async (tx) => { // 別台裝置剛改過就不覆蓋
        const cur = await tx.get(ref);
        if (((cur.exists && cur.data().updatedAt) || "") !== (saved.updatedAt || "")) throw new Error("設定剛在別處更新過，請重新整理後再改");
        tx.set(ref, doc);
      });
      setSaved(doc); setS(dpNormalize(doc)); flash("發布設定已儲存 ✓ 之後送進來的素材就照新設定處理");
    } catch (ex) { setErr("儲存失敗：" + errText(ex)); }
    setBusy(false);
  };

  const off = socAutoOff(pub), active = dpActive(s), lock = !owner || busy;
  const mails = ch.on.length ? DP_TOPICS.filter((t) => t.mails && ch.on.indexOf(t.label) >= 0) : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, containerType: "inline-size" }}>
      <style>{`.dp-row{display:flex;align-items:center;gap:14px;padding:12px 18px;border-top:1px solid var(--border)}
        .dp-main{flex:1;min-width:0}.dp-stat{flex:0 0 230px;text-align:right}
        @container (max-width:640px){.dp-row{flex-wrap:wrap;gap:8px 12px;padding:14px}.dp-main{flex:1 1 100%}.dp-stat{flex:1 1 130px;min-width:0;text-align:left}}
        .dp-row button:focus-visible,.dp-focus button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}`}</style>
      {!owner ? <div style={{ ...box, padding: 14, borderColor: "var(--danger)", color: "var(--danger)", fontSize: 13 }}>只有管理者帳號（{OWNER_EMAIL}）可以修改發布設定。</div> : null}

      <section className="dp-focus" style={{ ...box, padding: 18, display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start", justifyContent: "space-between" }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={title}>排程貼文直接發布</h3>
            <div style={{ ...small, marginTop: 4, maxWidth: 640 }}>設為「直接發布」的類別，新素材通過品質檢查後就直接發到各平台，不必核准。沒通過的會改送審核並寫明原因。</div>
          </div>
          <Switch on={s.enabled} disabled={lock} label="直接發布總開關" onChange={(v) => setS((x) => ({ ...x, enabled: v }))} />
        </div>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: active.length ? "var(--success)" : "var(--text-2)" }}>
          {!s.enabled ? (s.direct.length ? `總開關關閉中：全部類別都要人工核准（已選好 ${s.direct.length} 類，開啟後生效）` : "總開關關閉中：全部類別都要人工核准") : active.length ? `${active.length} 類直接發布，${DP_TOPICS.length - active.length} 類人工核准` : "總開關已開啟，但還沒有類別設為直接發布"}
        </div>
        <div style={{ display: "flex", gap: "14px 28px", flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 14 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-2)" }}>發布時機</span>
            <Segmented label="發布時機" value={s.graceMinutes} disabled={lock} onChange={(v) => setS((x) => ({ ...x, graceMinutes: v }))}
              options={DP_GRACE.map((m) => ({ value: m, label: m ? `緩衝 ${m} 分鐘` : "立即" }))} />
            <span style={{ ...small, fontSize: 12 }}>{s.graceMinutes ? "緩衝期間可到「發文審核 → 排程中」撤回，時間到才會送出。" : "通過檢查後約 2～3 分鐘內發出。"}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-2)" }}>發布結果通知</span>
            <Segmented label="發布結果通知" value={s.notify} disabled={lock} onChange={(v) => setS((x) => ({ ...x, notify: v }))}
              options={[{ value: true, label: "寄給我" }, { value: false, label: "不通知" }]} />
            <span style={{ ...small, fontSize: 12 }}>發完寄 Email／LINE，附各平台連結與失敗原因。</span>
          </div>
        </div>
        {off.length ? <div style={{ ...small, color: "var(--warning)" }}>{off.map((c) => SOC_AUTO_LABEL[c]).join("、")} 的自動發布目前是關閉的：直接發布不會送到這些平台，要自行手動發文。可到「發文審核 → 自動發布設定」開啟。</div> : null}
      </section>

      {DP_GROUPS.map((g) => {
        const keys = g.topics.map((t) => t.key), n = keys.filter((k) => s.direct.indexOf(k) >= 0).length;
        return (
          <section key={g.id} aria-label={g.label} style={{ ...box, overflow: "hidden" }}>
            <div className="dp-focus" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "14px 18px" }}>
              <h3 style={title}>{g.label}<span style={{ ...small, fontWeight: 400, marginLeft: 10 }}>{n} / {keys.length} 類直接發布</span></h3>
              <button type="button" className="ad-btn ghost" style={{ padding: "7px 12px", fontSize: 12.5 }} disabled={lock} onClick={() => setMany(keys, n < keys.length)}>{n < keys.length ? "整組直接發布" : "整組人工核准"}</button>
            </div>
            {g.topics.map((t) => {
              const on = s.direct.indexOf(t.key) >= 0, x = stats[t.key], dirty = on !== (dpNormalize(saved).direct.indexOf(t.key) >= 0);
              return (
                <div key={t.key} className="dp-row" style={{ alignItems: "center", background: dirty ? "var(--brand-soft)" : "transparent" }}>
                  <div className="dp-main">
                    <div style={{ fontSize: 14.5, fontWeight: 700, color: "var(--text-1)" }}>{t.label}{dirty ? <span style={{ marginLeft: 8, fontSize: 11.5, color: "var(--brand)" }}>未儲存</span> : null}</div>
                    <div style={{ ...small, fontSize: 12 }}>{t.when}{t.mails ? <span style={{ color: "var(--warning)" }}>　發布後會自動寄{t.mails}給訂閱讀者</span> : null}</div>
                  </div>
                  <div className="dp-stat" style={{ ...small, fontSize: 12 }}>
                    {x ? <>近 {SOC_SYNC_DAYS} 天 {x.total} 則{x.rejected ? <span style={{ color: "var(--danger)" }}>・退回 {x.rejected}</span> : "・無退回"}
                      {x.held ? <span style={{ color: "var(--warning)" }}>・檢查未過 {x.held}</span> : null}{x.waiting ? <div style={{ color: "var(--text-2)" }}>目前 {x.waiting} 則待審</div> : null}</> : "近期沒有貼文"}
                  </div>
                  <Segmented center label={t.label + "的發布方式"} value={on} disabled={lock} onChange={(v) => setMany([t.key], v)}
                    options={[{ value: false, label: "人工核准" }, { value: true, label: "直接發布", tone: "go" }]} />
                </div>
              );
            })}
          </section>
        );
      })}

      <section style={{ ...box, padding: 18 }}>
        <h3 style={title}>直接發布前的品質檢查</h3>
        <ul style={{ ...small, margin: "8px 0 0", paddingLeft: 20 }}>{CHECKS.map((c) => <li key={c}>{c}</li>)}</ul>
        <div style={{ ...small, marginTop: 10 }}>檢查看的是格式與完整性，不會查證數字或觀點是否正確。新設定只影響之後送進來的素材，已在待審核的貼文仍要你核准。貼文發布後，自動 Reels 也會照原設定跟著發，可在「Reels」分頁關閉。</div>
      </section>

      {err ? <div role="alert" style={{ ...box, padding: 14, borderColor: "var(--danger)", color: "var(--danger)", fontSize: 13 }}>{err} <button className="ad-btn ghost" style={{ padding: "4px 10px", fontSize: 12 }} onClick={load}>重新讀取</button></div> : null}
      {count ? (
        <div role="region" aria-label="未儲存的變更" style={{ position: "sticky", bottom: 12, zIndex: 10, ...box, borderColor: "var(--border-aurora)", background: "var(--night-850)", boxShadow: "0 8px 28px rgba(0,0,0,.35)", padding: "12px 16px", display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <div style={{ fontSize: 13, lineHeight: 1.7, color: "var(--text-2)", flex: "1 1 260px", minWidth: 0 }}>
            {ch.on.length ? <div><strong style={{ color: "var(--success)" }}>改為直接發布：</strong>{ch.on.length > 4 ? `${ch.on.slice(0, 3).join("、")} 等 ${ch.on.length} 類` : ch.on.join("、")}</div> : null}
            {mails.length ? <div style={{ color: "var(--warning)" }}>其中 {mails.length} 類發布後會寄信給訂閱讀者</div> : null}
            {ch.off.length ? <div><strong style={{ color: "var(--text-1)" }}>改回人工核准：</strong>{ch.off.length > 4 ? `${ch.off.slice(0, 3).join("、")} 等 ${ch.off.length} 類` : ch.off.join("、")}</div> : null}
            {ch.other.length ? <div>{ch.other.join("、")}</div> : null}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="ad-btn ghost" disabled={busy} onClick={() => { setS(dpNormalize(saved)); setErr(""); }}>還原</button>
            <button type="button" className="ad-btn primary" disabled={lock} onClick={save}>{busy ? "儲存中…" : "儲存設定"}</button>
          </div>
        </div>
      ) : saved.updatedAt ? <div style={{ ...small, fontSize: 12 }}>上次儲存 {fmtLocal(saved.updatedAt)}</div> : null}
    </div>
  );
}
window.DirectPublishPanel = DirectPublishPanel;
window.dpActive = dpActive;
})();
