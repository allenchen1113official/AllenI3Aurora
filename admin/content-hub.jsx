/* =====================================================================
   PilotOne · 內容中控台（Content Hub）— 一次製作、逐平台微調、排程與追蹤
   資料沿用 aurora_social_posts（與「社群發文」同一佇列），多平台欄位放在
   hub：{ stage, body, hashtags, category, categories, platforms, variants }，排程器忽略此欄。
   實際送出由 social-publish.yml 處理：Facebook、Instagram、Threads、YouTube 由排程器自動發布
   （各頻道狀態存在 fb／ig／th／yt 欄位，狀態機見 scripts/social/core.mjs；
   yt 另有 title／videoUrl／privacy／tags，影片以可直接下載的 https 網址提供）；
   Podcast（pc，2026-11-24 串接）：pc 欄位含 title／audioUrl（https 或 Google Drive 連結）／audioDriveId，
   排程器把音檔上傳 GitHub Releases、集數寫入 aurora_podcast_feed，build-show-feed.mjs 產生 podcast.xml。
   需於 admin.jsx 之後載入（共用 db、auth、errText、socFbState、SocFbPreview…）。
   ===================================================================== */
(function () {
const { useState, useEffect, useCallback } = React;
const FbPreview = SocFbPreview; // admin.jsx 的 FB 貼文預覽

const HUB_PF = [
  { id: "fb", short: "FB", name: "Facebook 粉絲專頁", color: "#1877F2", live: true, api: "Meta Graph API（Token 存於 Secrets）", formats: "圖文 · 多圖（最多 10 張）· 連結貼文" },
  { id: "ig", short: "IG", name: "Instagram 商業帳號", color: "#C13584", live: true, api: "Instagram Graph API（沿用 Meta Token，或 IG_TOKEN 每日自動續期）", formats: "單張圖片 · 輪播（最多 10 張，必須有圖）", limit: 2200 },
  { id: "th", short: "TH", name: "Threads", color: "#101010", live: true, api: "Threads API（長效 Token 每日自動續期）", formats: "文字 · 單張圖片 · 輪播（最多 20 張）", limit: 500 },
  { id: "yt", short: "YT", name: "YouTube 頻道", color: "#FF0000", live: true, api: "YouTube Data API（OAuth refresh token 存於 Secrets）", formats: "影片 · Shorts（公開可下載的影片網址）", limit: 5000 },
  { id: "pc", short: "PC", name: "Podcast（RSS 託管）", color: "#7C3AED", live: true, api: "GitHub Releases 託管音檔＋podcast.xml（GitHub Pages）", formats: "MP3／M4A 音檔 · Show notes · 集數自動編號", limit: 4000 },
];
const HUB_RESERVED = [
  ["TT", "TikTok", "第二階段"], ["LN", "LINE 官方帳號", "第二階段"], ["X", "X", "第二階段"], ["RED", "小紅書", "第二階段"],
  ["IN", "LinkedIn", "第二階段"], ["PT", "Pinterest", "第二階段"], ["MD", "Medium", "第三階段"], ["GH", "GitHub Pages + Jekyll", "第三階段"],
];
/* hub-cats:start（純函式，scripts/social/hub-cats.test.mjs 直接載入這一段） */
const HUB_CATS = ["智慧家庭", "無人機", "智慧農業", "ITS", "智慧水資源", "AI 應用", "理財", "生活"];
/* 內容分類可複選（2026-12-04）：hub.categories 為陣列；hub.category 保留第一個分類，供舊資料與排程素材（ingest-core 只寫 category）相容 */
function hubCatsOf(h) {
  const a = h && Array.isArray(h.categories) ? h.categories : h && h.category ? [h.category] : [];
  return HUB_CATS.filter((c) => a.indexOf(c) >= 0);
}
const hubCatLabel = (h, sep) => hubCatsOf(h).join(sep || "、");
/* 分類關鍵字：英數關鍵字比對完整單字（前後不接英數）；"=" 開頭者區分大小寫（如 ITS、ETC） */
const HUB_CAT_KW = {
  "智慧家庭": ["智慧家庭", "智慧家居", "智能家居", "智慧家電", "Home Assistant", "HomeKit", "ESPHome", "Zigbee", "Z-Wave", "=Matter", "智慧音箱", "智慧門鎖", "智慧插座", "智慧照明", "掃地機器人", "居家自動化"],
  "無人機": ["無人機", "UAV", "=UAS", "drone", "drones", "PX4", "ArduPilot", "MAVLink", "飛控", "空拍", "低空經濟", "eVTOL", "無人載具", "BVLOS", "無人飛行"],
  "智慧農業": ["智慧農業", "精準農業", "農業", "農田", "農民", "農作", "作物", "溫室", "植物工廠", "灌溉", "農藥", "畜牧", "養殖", "農機"],
  "ITS": ["=ITS", "智慧交通", "智慧運輸", "智慧型運輸", "車聯網", "V2X", "自駕", "自動駕駛", "Robotaxi", "Waymo", "號誌", "=ETC", "電子收費", "交通", "運輸", "高速公路", "國道", "路口", "車流", "捷運", "公車", "MaaS"],
  "智慧水資源": ["智慧水務", "智慧水資源", "水資源", "水務", "漏水", "自來水", "水庫", "防洪", "淹水", "水利", "水情", "污水", "再生水", "海水淡化", "水表", "管網", "供水", "抗旱", "缺水"],
  "AI 應用": ["AI", "人工智慧", "生成式", "LLM", "大模型", "語言模型", "ChatGPT", "Claude", "Gemini", "OpenAI", "Anthropic", "Copilot", "NotebookLM", "機器學習", "深度學習", "AI Agent", "智慧代理", "算力", "GPU", "輝達", "NVIDIA", "提示詞"],
  "理財": ["理財", "投資", "台股", "股市", "加權指數", "台指期", "盤前", "盤後", "收盤", "選股", "個股", "籌碼", "大戶", "外資", "投信", "法人", "殖利率", "ETF", "美股", "那斯達克", "道瓊", "費半", "財報", "營收", "EPS", "本益比", "降息", "升息", "聯準會", "=Fed", "匯率", "基金", "債券", "熱力圖", "台積電"],
  "生活": ["生活", "旅行", "旅遊", "Vlog", "攝影", "網球", "薩克斯風", "美食", "咖啡", "閱讀", "健康", "運動", "親子", "冰島", "中年大叔"],
};
function hubKwCount(text, kw) {
  const cs = kw[0] === "=", k = cs ? kw.slice(1) : kw;
  const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pat = /^[\x00-\x7F]+$/.test(k) ? "(?:^|[^A-Za-z0-9])" + esc + "(?![A-Za-z0-9])" : esc; // 不用 lookbehind（舊版 Safari 不支援）
  const m = String(text || "").match(new RegExp(pat, cs ? "g" : "gi"));
  return m ? m.length : 0;
}
/* 依內容建議分類：標題／Hashtag 命中每個關鍵字 3 分，內文命中 1 分（同一關鍵字出現 3 次以上 2 分）；
   至少 2 分且不低於最高分的四分之一才列入，依分數高到低、最多 5 個。沒有把握時回傳空陣列。 */
function hubSuggestCats(c) {
  const head = [c && c.title, c && c.hashtags].filter(Boolean).join("\n"), body = String((c && c.body) || "");
  const sc = HUB_CATS.map((cat, i) => {
    let n = 0;
    for (const kw of HUB_CAT_KW[cat]) { if (hubKwCount(head, kw)) n += 3; const b = hubKwCount(body, kw); if (b) n += b >= 3 ? 2 : 1; }
    return { cat, n, i };
  }).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n || a.i - b.i);
  const top = sc.length ? sc[0].n : 0;
  return sc.filter((x) => x.n * 4 >= top).slice(0, 5).map((x) => x.cat);
}
/* 存檔欄位：categories 依 HUB_CATS 順序去重，category 取第一個（沒有勾選時為空字串） */
function hubCatFields(list) {
  const categories = HUB_CATS.filter((c) => (list || []).indexOf(c) >= 0);
  return { category: categories[0] || "", categories };
}
/* hub-cats:end */

/* 內容狀態（彙整 FB／IG／Threads 各頻道狀態，草稿再細分「草稿／待審核」） */
const HUB_ST = {
  draft:     { label: "草稿",   color: "var(--illumination)", bg: "var(--illumination-soft)" },
  review:    { label: "待審核", color: "var(--intelligence)", bg: "var(--intelligence-soft)" },
  scheduled: { label: "排程中", color: "var(--info)",         bg: "var(--info-soft)" },
  published: { label: "已發布", color: "var(--success)",      bg: "var(--success-soft)" },
  failed:    { label: "失敗",   color: "var(--danger)",       bg: "var(--danger-soft)" },
  rejected:  { label: "已退回", color: "var(--text-4)",       bg: "var(--night-700)" },
};
const HUB_ORDER = ["draft", "review", "scheduled", "published", "failed"];
const HUB_LIVE = ["fb", "ig", "th", "yt", "pc"]; // 排程器會發布的頻道
const PC_FEED_URL = "https://allenchen1113official.github.io/AllenI3Aurora/podcast.xml";
/* Google Drive 分享連結 → 檔案 id（與 scripts/social/podcast.mjs driveIdOf 相同規則） */
const hubDriveId = (url) => { const u = String(url || ""); if (!/^https:\/\/(drive|docs)\.google\.com\/|^https:\/\/drive\.usercontent\.google\.com\//i.test(u)) return ""; const m = u.match(/\/d\/([A-Za-z0-9_-]{20,})/) || u.match(/[?&]id=([A-Za-z0-9_-]{20,})/); return m ? m[1] : ""; };
const YT_PRIVACY = [["public", "公開（可定時公開）"], ["unlisted", "不公開（有連結者可看）"], ["private", "私人"]];
const YT_TITLE_MAX = 100;
/* hashtag 字串 → YouTube 標籤陣列（去掉 #，最多 50 個） */
const hubTags = (hashtags) => String(hashtags || "").split(/[\s,，]+/).map((x) => x.replace(/^#/, "").trim()).filter(Boolean).slice(0, 50);
const HUB_ACTIVE = ["approved", "publishing", "processing", "scheduled", "cancel_requested"];
const HUB_CH_LABEL = { draft: "草稿", approved: "已核准・待送出", processing: "媒體處理中", publishing: "送出中", scheduled: "平台端已排程",
  cancel_requested: "取消中", published: "已發布", failed: "失敗", skipped: "未啟用" };
const chOn = (r, ch) => !!(r[ch] && r[ch].enabled);
const chState = (r, ch) => (r[ch] && r[ch].state) || "draft";
const hubLiveOn = (r) => HUB_LIVE.filter((ch) => chOn(r, ch));
/* IG／Threads 串接前存的草稿只在 hub.platforms 記錄（ig 為 skipped 佔位）→ 沿用當時的勾選 */
const chWanted = (r, ch) => (!r[ch] || r[ch].state === "skipped") && !chOn(r, ch) ? !!(r.hub && r.hub.platforms && r.hub.platforms[ch]) : chOn(r, ch);
function hubStatus(r) {
  if (socIsRejected(r)) return "rejected";
  const sts = hubLiveOn(r).map((ch) => chState(r, ch));
  if (sts.some((x) => HUB_ACTIVE.includes(x))) return "scheduled";
  if (sts.includes("failed")) return "failed";
  if (sts.length && sts.every((x) => x === "published" || x === "skipped") && sts.includes("published")) return "published";
  return r.hub && r.hub.stage === "draft" ? "draft" : "review"; // 舊資料（無 hub）沿用「社群發文」的待審核
}
/* 成效（social-insights.yml 每日寫入 stats）：數字格式與各平台明細 */
const fmtN = (v) => (v == null ? "—" : Number(v).toLocaleString());
function statsTip(r) {
  const c = (r.stats && r.stats.channels) || {};
  return Object.keys(c).map((ch) => `${ch.toUpperCase()} 觸及 ${fmtN(c[ch].reach)}・互動 ${fmtN(c[ch].engagement)}`).join("\n")
    + (r.stats && r.stats.updatedAt ? `\n更新於 ${tpMdHm(r.stats.updatedAt)}` : "");
}
/* 第一個失敗頻道的錯誤訊息（附平台簡稱） */
function hubError(r) {
  const ch = HUB_LIVE.find((c) => chOn(r, c) && chState(r, c) === "failed" && r[c].error);
  if (!ch) return "";
  const e = r[ch].error;
  return ch.toUpperCase() + "：" + String(e.message || e);
}
/* 多頻道進度，例：已發布 2/3 */
function hubProgress(r) {
  const on = hubLiveOn(r);
  return { done: on.filter((ch) => chState(r, ch) === "published").length, total: on.length };
}
const hubPlatforms = (r) => HUB_PF.filter((p) => HUB_LIVE.includes(p.id)
  ? (p.id === "fb" ? !!(r.fb && r.fb.enabled !== false) : chWanted(r, p.id))
  : !!(r.hub && r.hub.platforms && r.hub.platforms[p.id]));
const hubWhen = (r) => HUB_LIVE.map((ch) => r[ch] && r[ch].enabled && r[ch].publishedAt).filter(Boolean).sort()[0] || r.scheduledAt || "";
/* 排程器回報的平台連線狀態（舊版只有 FB 欄位） */
function hubChannelHealth(meta, ch) {
  if (!meta || !meta.lastRunAt) return { ran: false };
  const c = meta.channels && meta.channels[ch];
  if (c) return { ran: true, configured: !!c.configured, ok: !!c.ok, name: c.name, error: c.error, expiresAt: c.expiresAt || null, neverExpires: !!c.neverExpires,
    dataAccessExpiresAt: c.dataAccessExpiresAt || null, expiryError: c.expiryError || null, refreshError: c.refreshError || null, warning: c.warning || null, auto: c.auto !== false };
  return ch === "fb" ? { ran: true, configured: true, ok: !!meta.tokenOk, name: meta.pageName, error: meta.tokenError } : { ran: true, configured: false };
}
const healthTag = (h) => !h.ran ? ["draft", "尚未執行"] : h.auto === false && !h.ok ? ["draft", "手動發布中"] : !h.configured ? ["rejected", "尚未設定"] : h.ok ? ["published", h.auto === false ? "已連線・手動發布" : "已連線"] : ["failed", "需重新授權"];

/* 台北時間（UTC+8）日期工具 */
const DAY = 86400000, TP = 8 * 3600000;
const tpMidnight = (t) => Math.floor((t + TP) / DAY) * DAY - TP;
const tpWeekStart = (t) => { const m = tpMidnight(t); return m - ((new Date(m + TP).getUTCDay() + 6) % 7) * DAY; };
const tpParts = (t) => { const d = new Date(t + TP); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay(), hh: d.getUTCHours(), mm: d.getUTCMinutes() }; };
const p2 = (n) => String(n).padStart(2, "0");
const tpHm = (iso) => { const t = Date.parse(iso || ""); if (!isFinite(t)) return "未定"; const p = tpParts(t); return p2(p.hh) + ":" + p2(p.mm); };
const tpMdHm = (iso) => { const t = Date.parse(iso || ""); if (!isFinite(t)) return "未排程"; const p = tpParts(t); return p2(p.m) + "/" + p2(p.d) + " " + p2(p.hh) + ":" + p2(p.mm); };
/* datetime-local ⇄ ISO：輸入框固定解讀為台北時間，不受瀏覽器時區影響 */
const tpInputToIso = (v) => { const t = Date.parse((v || "") + ":00Z"); return v && isFinite(t) ? new Date(t - TP).toISOString() : ""; };
const isoToTpInput = (iso) => { const t = Date.parse(iso || ""); if (!isFinite(t)) return ""; const p = tpParts(t); return p.y + "-" + p2(p.m) + "-" + p2(p.d) + "T" + p2(p.hh) + ":" + p2(p.mm); };
const WEEKDAY = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

/* ---------- 共用小元件 ---------- */
const card = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)" };
const h2s = { fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 16, fontWeight: 800, margin: 0 };
const muted = { color: "var(--text-3)", fontSize: 12.5 };
const linkBtn = { background: "none", border: 0, padding: 0, cursor: "pointer", color: "var(--brand)", fontSize: 13, fontFamily: "var(--font-body)" };

const RING = { published: "var(--success)", failed: "var(--danger)" };
function PfChip({ pf, off, size = 22, title, ring }) {
  return (
    <span title={title || pf.name} style={{ display: "inline-grid", placeItems: "center", width: size, height: size, flex: "none", borderRadius: size > 30 ? 10 : 6,
      background: pf.color, color: "var(--on-solid)", fontSize: size > 30 ? 12 : 10, fontWeight: 800, letterSpacing: ".02em",
      border: "1px solid var(--border-strong)", boxShadow: ring ? "0 0 0 2px " + ring : "none", opacity: off ? 0.3 : 1 }}>{pf.short}</span>
  );
}
/* 平台晶片列：外框標示各頻道結果（綠＝已發布、紅＝失敗、藍＝排程中），滑鼠移上看狀態 */
function PfRow({ r, all }) {
  const on = hubPlatforms(r).map((p) => p.id);
  const list = all ? HUB_PF : HUB_PF.filter((p) => on.includes(p.id));
  const tip = (p) => p.name + (!on.includes(p.id) ? "（未啟用）" : !HUB_LIVE.includes(p.id) ? "（尚未串接）" : " · " + (HUB_CH_LABEL[chState(r, p.id)] || chState(r, p.id)));
  const ring = (p) => on.includes(p.id) && HUB_LIVE.includes(p.id) ? (RING[chState(r, p.id)] || (HUB_ACTIVE.includes(chState(r, p.id)) ? "var(--info)" : null)) : null;
  return <div style={{ display: "flex", gap: 6 }}>{list.map((p) => <PfChip key={p.id} pf={p} off={!on.includes(p.id)} title={tip(p)} ring={ring(p)} />)}</div>;
}
/* 狀態標籤；多頻道時附進度（已發布 2/3） */
function HubTag({ r }) {
  const st = hubStatus(r), pg = hubProgress(r);
  const text = pg.total > 1 && ["scheduled", "published", "failed"].includes(st) && pg.done < pg.total ? `${HUB_ST[st].label} · ${pg.done}/${pg.total}` : null;
  return <StTag st={st} text={text} />;
}
function StTag({ st, text }) {
  const m = HUB_ST[st] || HUB_ST.draft;
  return <span style={{ padding: "2px 10px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800, whiteSpace: "nowrap", background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{text || m.label}</span>;
}
function Pill({ on, onClick, children }) {
  return (
    <button type="button" onClick={onClick} style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 36, padding: "0 13px", borderRadius: "var(--radius-pill)", cursor: "pointer",
      fontSize: 13, fontFamily: "var(--font-body)", fontWeight: on ? 700 : 500, border: "1px solid " + (on ? "var(--border-aurora)" : "var(--border)"),
      background: on ? "var(--brand-soft)" : "transparent", color: on ? "var(--text-1)" : "var(--text-3)" }}>{children}</button>
  );
}
function Toggle({ on, onChange, disabled, children }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 13.5, color: "var(--text-2)", cursor: disabled ? "default" : "pointer", minHeight: 36, opacity: disabled ? 0.55 : 1 }}>
      <input type="checkbox" checked={!!on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ position: "absolute", opacity: 0, width: 1, height: 1 }} />
      <span aria-hidden="true" style={{ width: 38, height: 22, borderRadius: 999, flex: "none", position: "relative", background: on ? "var(--brand)" : "var(--night-500)", transition: "background .15s" }}>
        <span style={{ position: "absolute", top: 3, left: on ? 19 : 3, width: 16, height: 16, borderRadius: 999, background: "var(--on-solid)", transition: "left .15s" }} />
      </span>
      {children}
    </label>
  );
}
function Kpi({ label, value, sub, tone }) {
  return (
    <div style={{ ...card, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 8 }}>
      <span style={muted}>{label}</span>
      <strong style={{ fontFamily: "var(--font-display)", fontSize: 30, lineHeight: 1, color: tone || "var(--text-1)" }}>{value}</strong>
      <span style={{ fontSize: 12, color: "var(--text-3)" }}>{sub}</span>
    </div>
  );
}
function SecHead({ title, action, onAction }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
      <h3 style={h2s}>{title}</h3>
      {action ? <button type="button" style={linkBtn} onClick={onAction}>{action}</button> : null}
    </div>
  );
}

/* =====================================================================
   01 儀表板
   ===================================================================== */
function HubDashboard({ list, meta, ins, growth, go, openPost }) {
  const now = Date.now(), today = tpMidnight(now), wk = tpWeekStart(now);
  const inRange = (r, a, b) => { const t = Date.parse(hubWhen(r)); return isFinite(t) && t >= a && t < b; };
  const live = list.filter((r) => ["scheduled", "published"].includes(hubStatus(r)));
  const week = live.filter((r) => inRange(r, wk, wk + 7 * DAY));
  const weekPf = new Set(week.flatMap((r) => hubPlatforms(r).map((p) => p.id)));
  const todayAll = list.filter((r) => hubStatus(r) !== "rejected" && inRange(r, today, today + DAY)).sort((a, b) => hubWhen(a).localeCompare(hubWhen(b)));
  const todayPending = todayAll.filter((r) => hubStatus(r) === "scheduled");
  const next = todayPending.find((r) => Date.parse(hubWhen(r)) >= now);
  const drafts = list.filter((r) => ["draft", "review"].includes(hubStatus(r)));
  const stale = drafts.filter((r) => now - Date.parse(r.updatedAt || r.createdAt || "") > 3 * DAY).length;
  const failed = list.filter((r) => hubStatus(r) === "failed" && now - Date.parse(r.updatedAt || "") < 7 * DAY);
  const recent = list.filter((r) => hubStatus(r) === "published").sort((a, b) => hubWhen(b).localeCompare(hubWhen(a))).slice(0, 6);
  const tp = tpParts(now);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={muted}>{tp.y} 年 {tp.m} 月 {tp.d} 日（{WEEKDAY[tp.w].slice(1)}）· 台北時間</div>
      <section aria-label="關鍵指標" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14 }}>
        <Kpi label="本週排定發布" value={week.length} sub={`${weekPf.size} 個平台 · ${week.length} 篇內容`} />
        <Kpi label="今日待發布" value={todayPending.length} sub={next ? `下一筆 ${tpHm(hubWhen(next))} · ${hubPlatforms(next).map((p) => p.short).join("/") || "—"}` : "今日已無待發布"} />
        <Kpi label="待審核草稿" value={drafts.length} sub={stale ? <span style={{ color: "var(--warning)" }}>{stale} 篇超過 3 天未處理</span> : "皆在 3 天內"} />
        <Kpi label="發布失敗（7 日）" value={failed.length} tone={failed.length ? "var(--danger)" : undefined}
          sub={failed.length ? String(hubError(failed[0]) || "請至內容庫查看").slice(0, 40) : "無失敗紀錄"} />
      </section>

      <section style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-start" }}>
        <div style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12, flex: "2 1 420px", minWidth: 0 }}>
          <SecHead title="今日發布排程" action="查看完整日曆" onAction={() => go("calendar")} />
          {todayAll.length === 0 ? <div style={{ ...muted, padding: "18px 0" }}>今天沒有排定的內容。</div> : todayAll.map((r) => {
            const st = hubStatus(r), fail = st === "failed";
            return (
              <button key={r.id} type="button" onClick={() => openPost(r)} style={{ display: "flex", alignItems: "center", gap: 14, padding: "11px 13px", textAlign: "left", cursor: "pointer", borderRadius: "var(--radius-md)",
                border: "1px solid " + (fail ? "var(--danger)" : "var(--border)"), background: fail ? "var(--danger-soft)" : "var(--night-850)", color: "inherit", font: "inherit" }}>
                <strong style={{ fontFamily: "var(--font-mono)", fontSize: 14, color: "var(--text-1)", width: 48, flex: "none" }}>{tpHm(hubWhen(r))}</strong>
                <span style={{ display: "flex", flexDirection: "column", gap: 3, flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.title || "（未命名）"}</span>
                  <span style={{ fontSize: 12, color: fail ? "var(--danger)" : "var(--text-3)" }}>{fail ? "發布失敗，點開查看原因後重試" : hubCatLabel(r.hub) || "社群貼文"}</span>
                </span>
                <PfRow r={r} />
                <HubTag r={r} />
              </button>
            );
          })}
        </div>

        <div style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12, flex: "1 1 240px" }}>
          <SecHead title="平台連線狀態" action="管理" onAction={() => go("platforms")} />
          {HUB_PF.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <PfChip pf={p} size={24} />
              <span style={{ flex: 1, fontSize: 13.5, color: "var(--text-2)" }}>{p.name}</span>
              {p.live
                ? (() => { const [t, l] = healthTag(hubChannelHealth(meta, p.id)); return <StTag st={t} text={l} />; })()
                : <StTag st="rejected" text={p.phase} />}
            </div>
          ))}
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: "var(--text-3)" }}>後續階段預留</span>
            <span style={{ fontSize: 12.5, color: "var(--text-3)" }}>{HUB_RESERVED.slice(0, 5).map((x) => x[1]).join(" · ")}</span>
          </div>
        </div>
      </section>

      <HubGrowth g={growth} />

      <HubPerformance list={list} ins={ins} />

      <HubYtProgressCard go={go} />

      <section style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
        <SecHead title="最近發布" action="前往內容庫" onAction={() => go("library")} />
        <HubTable rows={recent} openPost={openPost} empty="尚無已發布內容。" compact />
      </section>
    </div>
  );
}

/* AI3A Agent 成長看板：FB 內容營利門檻（追蹤者／28 天不重複瀏覽／90 天 Reels），資料由 social-insights.yml 每日寫入 aurora_social_meta/growth */
function HubGrowth({ g }) {
  if (!g) return null;
  const goal = g.goal || { followers: 10000, views28: 150000, reels90: 3 };
  const s = g.latest || {}, p = g.progress || {};
  const bar = (pct) => (
    <div style={{ height: 8, borderRadius: 4, background: "var(--night-600, rgba(255,255,255,.08))", overflow: "hidden" }}>
      <div style={{ width: `${Math.max(1, Math.min(100, Number(pct) || 0))}%`, height: "100%", background: "var(--gold-400, #d4b26a)" }} />
    </div>
  );
  const item = (label, v, target, pct, sub) => (
    <div style={{ flex: "1 1 200px", display: "flex", flexDirection: "column", gap: 6, minWidth: 180 }}>
      <span style={{ fontSize: 12, color: "var(--text-3)" }}>{label}</span>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
        <strong style={{ fontFamily: "var(--font-display)", fontSize: 24, color: "var(--text-1)" }}>{fmtN(v)}</strong>
        <span style={{ ...muted, fontFamily: "var(--font-mono)" }}>/ {fmtN(target)}</span>
      </div>
      {bar(pct)}
      {sub ? <span style={{ ...muted, fontSize: 12 }}>{sub}</span> : null}
    </div>
  );
  const synced = g.updatedAt;
  return (
    <section aria-label="AI3A Agent 成長看板" style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h3 style={h2s}>AI3A Agent 成長看板 · FB 內容營利門檻</h3>
        <span style={muted}>{synced ? `每日同步 · 最後更新 ${tpMdHm(synced)}` : "尚未同步"}{g.deadline ? ` · 目標期限 ${g.deadline}` : ""}</span>
      </div>
      {p.eligible ? <div style={{ color: "var(--success, #6fcf97)", fontSize: 13.5, fontWeight: 700 }}>三項門檻皆已達成：到專業儀表板「營利」確認是否已進入內容營利候補名單。</div> : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 22 }}>
        {item("追蹤者", s.followers, goal.followers, p.followersPct,
          [p.gain7 != null ? `近 7 天 ${p.gain7 >= 0 ? "+" : ""}${fmtN(p.gain7)}` : "累積 2 天以上才有趨勢",
           p.needPerDay != null ? `期限內每日需 +${fmtN(p.needPerDay)}` : null,
           p.etaDate ? `照目前速度 ${p.etaDate} 達標` : null].filter(Boolean).join(" · "))}
        {item("過去 28 天不重複瀏覽", s.views28, goal.views28, p.views28Pct, s.viewsMetric ? `指標 ${s.viewsMetric}` : "權杖缺 read_insights 時取不到")}
        {item("過去 90 天 Reels", s.reels90, goal.reels90, s.reels90 == null ? 0 : (s.reels90 / goal.reels90) * 100, p.reelsOk ? "已達標" : "至少 3 支 Reels")}
      </div>
    </section>
  );
}

/* hub-perf:start 純函式，測試 scripts/social/insights.test.mjs */
/* 只加總讀得到的值；全部讀不到時為 null（顯示「—」，不當成 0） */
function hubSumKnown(vals) {
  const xs = vals.filter((v) => v != null);
  return xs.length ? xs.reduce((a, v) => a + (Number(v) || 0), 0) : null;
}
function hubPerf(rows, channels) {
  const per = channels.map((ch) => {
    const xs = rows.map((r) => r.stats.channels && r.stats.channels[ch]).filter(Boolean);
    return { ch, posts: xs.length, reachPosts: xs.filter((x) => x.reach != null).length, reach: hubSumKnown(xs.map((x) => x.reach)), eng: hubSumKnown(xs.map((x) => x.engagement)) };
  }).filter((x) => x.posts);
  return { per, reach: hubSumKnown(per.map((x) => x.reach)), eng: hubSumKnown(per.map((x) => x.eng)) };
}
/* 數字不完整時的說明；missing 由 sync-insights.mjs 寫入 aurora_social_meta/insights */
function hubPerfNotes(missing) {
  const m = missing || {}, out = [];
  if (m.fb && m.fb.length) out.push(`FB 目前只計入 Reels 觀看、按讚、留言與貼文分享；一般貼文的${[m.fb.includes("read_insights") && "觸及", m.fb.includes("pages_read_user_content") && "心情與留言"].filter(Boolean).join("、")}讀不到，粉專 Token 缺 ${m.fb.join("、")}`);
  if (m.ig && m.ig.length) out.push(`IG 觸及讀不到，${m.ig.includes("instagram_manage_insights") ? "粉專 Token 缺" : "IG_TOKEN 可能缺"} ${m.ig.join("、")}`);
  return out;
}
/* hub-perf:end */

/* 近 30 天成效：總觸及／總互動與各平台明細（資料由每日同步寫入） */
function HubPerformance({ list, ins }) {
  const since = Date.now() - 30 * DAY;
  const rows = list.filter((r) => r.stats && Date.parse(hubWhen(r)) >= since);
  const { per, reach, eng } = hubPerf(rows, HUB_LIVE);
  const notes = hubPerfNotes(ins && ins.missing);
  const synced = ins && ins.lastRunAt;
  return (
    <section aria-label="近 30 天成效" style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h3 style={h2s}>近 30 天成效</h3>
        <span style={muted}>{synced ? `每日同步 · 最後更新 ${tpMdHm(ins.lastRunAt)}` : "尚未同步（social-insights.yml 每日台北 08:47 執行）"}</span>
      </div>
      {!rows.length ? <div style={{ ...muted, padding: "6px 0" }}>還沒有成效資料。貼文發布後，下一次每日同步就會出現觸及與互動數字。</div> : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 22, alignItems: "flex-end" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 12, color: "var(--text-3)" }}>總觸及</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: 26, color: "var(--text-1)" }}>{fmtN(reach)}</strong></div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 12, color: "var(--text-3)" }}>總互動</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: 26, color: "var(--text-1)" }}>{fmtN(eng)}</strong></div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 12, color: "var(--text-3)" }}>篇數</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: 26, color: "var(--text-1)" }}>{rows.length}</strong></div>
          <span style={{ flex: 1 }} />
          {per.map((x) => (
            <div key={x.ch} style={{ display: "flex", alignItems: "center", gap: 8 }} title={`${x.posts} 篇，其中 ${x.reachPosts} 篇有觸及數字`}>
              <PfChip pf={HUB_PF.find((p) => p.id === x.ch)} size={24} />
              <span style={{ fontSize: 12.5, color: "var(--text-2)", fontFamily: "var(--font-mono)" }}>觸及 {fmtN(x.reach)} · 互動 {fmtN(x.eng)}</span>
            </div>
          ))}
        </div>
      )}
      {notes.map((t) => <div key={t} style={{ ...muted, fontSize: 12, lineHeight: 1.6 }}>{t}</div>)}
    </section>
  );
}

/* 依容器實際寬度切換版型（後台側欄展開／收合、手機皆適用，不依賴視窗寬） */
function useBoxWidth() {
  const [w, setW] = useState(0);
  const [el, setEl] = useState(null);
  useEffect(() => {
    if (!el) return undefined;
    const upd = () => setW(el.clientWidth || 0);
    upd();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", upd); return () => window.removeEventListener("resize", upd); }
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

/* 內容表格（儀表板「最近發布」與內容庫共用）
   RWD：寬 ≥ 1040 完整表格；760–1039 精簡表格（分類併入標題下方、觸及／互動合併為「成效」）；
   < 760 改為卡片清單。表格模式的操作欄固定於右側，橫向捲動時不會被截斷。 */
function HubTable({ rows, openPost, empty, compact, selected, onToggle, onToggleAll }) {
  const [boxRef, bw] = useBoxWidth();
  const mode = !bw ? "full" : bw < (compact ? 600 : 760) ? "card" : bw < (compact ? 820 : 1040) ? "slim" : "full";
  const slim = mode === "slim";
  const th = { textAlign: "left", fontWeight: 600, color: "var(--text-3)", fontSize: 12, padding: "9px 10px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" };
  const td = { padding: "11px 10px", borderBottom: "1px solid var(--border-subtle)", verticalAlign: "middle", fontSize: 13.5, color: "var(--text-2)" };
  const stick = { position: "sticky", right: 0, background: "var(--night-800)", boxShadow: "-8px 0 10px -8px rgba(0,0,0,.6)" };
  const actLabel = (st) => st === "review" ? "審核" : st === "draft" || st === "rejected" ? "繼續編輯" : st === "failed" ? "查看重試" : "檢視";
  const thumb = (r, size) => r.imageUrl
    ? <img src={r.imageUrl} alt="" loading="lazy" decoding="async" style={{ width: size, height: size, borderRadius: "var(--radius-md)", objectFit: "cover", flex: "none", background: "var(--night-700)" }} />
    : <span aria-hidden="true" style={{ width: size, height: size, borderRadius: "var(--radius-md)", flex: "none", background: "var(--aurora-gradient-soft)" }} />;
  const sub = (r, err, withCat) => err || [(withCat && hubCatLabel(r.hub)) || "", hubArchived(r) ? "已封存" : "", "更新於 " + tpMdHm(r.updatedAt || r.createdAt)].filter(Boolean).join(" · ");
  const ellip = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  if (!rows.length) return <div ref={boxRef} style={{ ...muted, padding: "18px 0" }}>{empty}</div>;

  if (mode === "card") {
    const allOn = rows.length > 0 && rows.every((r) => selected && selected.has(r.id));
    return (
      <div ref={boxRef} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {selected ? <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-3)", padding: "2px 4px" }}>
          <input type="checkbox" checked={allOn} onChange={(e) => onToggleAll(rows.map((r) => r.id), e.target.checked)} />全選本頁（{rows.length} 筆）</label> : null}
        {rows.map((r) => {
          const st = hubStatus(r);
          const err = st === "failed" ? hubError(r) : "";
          const on = selected && selected.has(r.id);
          return (
            <article key={r.id} style={{ border: "1px solid var(--border)", borderRadius: "var(--radius-lg, 14px)", padding: 12, display: "flex", flexDirection: "column", gap: 10,
              background: on ? "var(--brand-soft)" : "var(--night-800)" }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                {selected ? <input type="checkbox" style={{ marginTop: 4 }} aria-label={"選取「" + (r.title || "未命名") + "」"} checked={on} onChange={() => onToggle(r.id)} /> : null}
                {!compact ? thumb(r, 44) : null}
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, flex: 1 }}>
                  <strong style={{ color: "var(--text-1)", fontWeight: 600, fontSize: 14, lineHeight: 1.45, overflowWrap: "anywhere",
                    display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{r.title || "（未命名）"}</strong>
                  <span style={{ fontSize: 12, color: err ? "var(--danger)" : "var(--text-3)", overflowWrap: "anywhere" }}>{sub(r, err, !compact)}</span>
                </div>
                <span style={{ flex: "none" }}><HubTag r={r} /></span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 14px" }}>
                <PfRow r={r} all={!compact} />
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--text-2)" }}>🕒 {tpMdHm(hubWhen(r))}</span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--text-3)" }} title={r.stats ? statsTip(r) : "成效每日同步（發布後 30 天內）"}>
                  觸及 {fmtN(r.stats && r.stats.reach)} · 互動 {fmtN(r.stats && r.stats.engagement)}</span>
                <button className={"ad-btn" + (st === "review" ? " primary" : " ghost")} style={{ padding: "7px 14px", fontSize: 13, whiteSpace: "nowrap", marginLeft: "auto" }} onClick={() => openPost(r)}>
                  {actLabel(st)}</button>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={boxRef} style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", minWidth: slim ? 0 : (compact ? 680 : 900) }}>
        <thead><tr>
          {selected ? <th style={{ ...th, width: 34 }}><input type="checkbox" aria-label="全選本頁" checked={rows.length > 0 && rows.every((r) => selected.has(r.id))}
            onChange={(e) => onToggleAll(rows.map((r) => r.id), e.target.checked)} /></th> : null}
          <th style={th}>內容</th>{compact || slim ? null : <th style={th}>分類</th>}<th style={th}>{compact || slim ? "平台" : "平台發布狀態"}</th>
          <th style={th}>{compact || slim ? "發布時間" : "排程 / 發布時間"}</th>
          {slim ? <th style={{ ...th, textAlign: "right" }}>成效</th>
            : <><th style={{ ...th, textAlign: "right" }}>觸及</th><th style={{ ...th, textAlign: "right" }}>互動</th></>}
          <th style={th}>狀態</th><th style={{ ...th, ...stick }}></th>
        </tr></thead>
        <tbody>{rows.map((r) => {
          const st = hubStatus(r);
          const err = st === "failed" ? hubError(r) : "";
          const on = selected && selected.has(r.id);
          const tip = r.stats ? statsTip(r) : "成效每日同步（發布後 30 天內）";
          return (
            <tr key={r.id} style={on ? { background: "var(--brand-soft)" } : undefined}>
              {selected ? <td style={td}><input type="checkbox" aria-label={"選取「" + (r.title || "未命名") + "」"} checked={on} onChange={() => onToggle(r.id)} /></td> : null}
              <td style={{ ...td, maxWidth: slim ? 280 : 340 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {!compact ? thumb(r, slim ? 36 : 42) : null}
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
                    <strong style={{ color: "var(--text-1)", fontWeight: 600, ...ellip }} title={r.title || ""}>{r.title || "（未命名）"}</strong>
                    {!compact ? <span style={{ fontSize: 12, color: err ? "var(--danger)" : "var(--text-3)", ...ellip }}>{sub(r, err, slim)}</span> : null}
                  </div>
                </div>
              </td>
              {compact || slim ? null : <td style={td}>{hubCatLabel(r.hub) || "—"}</td>}
              <td style={td}><PfRow r={r} all={!compact && !slim} /></td>
              <td style={{ ...td, fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>{tpMdHm(hubWhen(r))}</td>
              {slim
                ? <td style={{ ...td, fontFamily: "var(--font-mono)", textAlign: "right", whiteSpace: "nowrap", fontSize: 12.5 }} title={tip}>
                    {fmtN(r.stats && r.stats.reach)} / {fmtN(r.stats && r.stats.engagement)}</td>
                : <>
                    <td style={{ ...td, fontFamily: "var(--font-mono)", textAlign: "right" }} title={tip}>{fmtN(r.stats && r.stats.reach)}</td>
                    <td style={{ ...td, fontFamily: "var(--font-mono)", textAlign: "right" }} title={r.stats ? statsTip(r) : undefined}>{fmtN(r.stats && r.stats.engagement)}</td>
                  </>}
              <td style={{ ...td, whiteSpace: "nowrap" }}><HubTag r={r} /></td>
              <td style={{ ...td, ...stick, textAlign: "right", background: on ? "linear-gradient(var(--brand-soft), var(--brand-soft)), var(--night-800)" : stick.background }}>
                <button className={"ad-btn" + (st === "review" ? " primary" : " ghost")} style={{ padding: "6px 11px", fontSize: 12.5, whiteSpace: "nowrap" }} onClick={() => openPost(r)}>
                  {actLabel(st)}
                </button>
              </td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

/* =====================================================================
   02 排程日曆（週檢視，台北時間）
   ===================================================================== */
function HubCalendar({ list, openPost, newPost }) {
  const [wk, setWk] = useState(() => tpWeekStart(Date.now()));
  const [pf, setPf] = useState("all");
  const today = tpMidnight(Date.now());
  const rows = list.filter((r) => hubStatus(r) !== "rejected" && (pf === "all" || hubPlatforms(r).some((p) => p.id === pf)));
  const days = Array.from({ length: 7 }, (_, i) => wk + i * DAY);
  const inWeek = rows.filter((r) => { const t = Date.parse(hubWhen(r)); return isFinite(t) && t >= wk && t < wk + 7 * DAY; });
  const undated = rows.filter((r) => !isFinite(Date.parse(hubWhen(r))));
  const a = tpParts(wk), b = tpParts(wk + 6 * DAY);
  const count = (st) => inWeek.filter((r) => hubStatus(r) === st).length;
  const edge = { draft: "var(--illumination)", review: "var(--intelligence)", scheduled: "var(--info)", published: "var(--success)", failed: "var(--danger)" };

  const Ev = ({ r }) => {
    const st = hubStatus(r);
    return (
      <button type="button" onClick={() => openPost(r)} style={{ display: "flex", flexDirection: "column", gap: 6, padding: 9, textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit",
        borderRadius: "var(--radius-md)", border: "1px solid var(--border)", borderLeft: "4px solid " + edge[st], background: st === "failed" ? "var(--danger-soft)" : "var(--night-850)" }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--text-3)" }}>{tpHm(hubWhen(r))}</span>
        <strong style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.35, color: "var(--text-1)" }}>{r.title || "（未命名）"}</strong>
        <PfRow r={r} />
      </button>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <button className="ad-btn ghost" aria-label="上一週" onClick={() => setWk(wk - 7 * DAY)}>‹</button>
        <strong style={{ fontFamily: "var(--font-mono)", color: "var(--text-1)", fontSize: 14.5, minWidth: 190, textAlign: "center" }}>{a.y}/{p2(a.m)}/{p2(a.d)} – {p2(b.m)}/{p2(b.d)}</strong>
        <button className="ad-btn ghost" aria-label="下一週" onClick={() => setWk(wk + 7 * DAY)}>›</button>
        <button className="ad-btn" onClick={() => setWk(tpWeekStart(Date.now()))}>今天</button>
        <span style={{ flex: 1 }} />
        <span style={muted}>所有時間以台北時間（UTC+8）顯示</span>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <span style={{ ...muted, marginRight: 4 }}>平台篩選</span>
        <Pill on={pf === "all"} onClick={() => setPf("all")}>全部</Pill>
        {HUB_PF.map((p) => <Pill key={p.id} on={pf === p.id} onClick={() => setPf(p.id)}><PfChip pf={p} size={20} />{p.name.split(/[ （]/)[0]}</Pill>)}
        <span style={{ flex: 1 }} />
        <div style={{ display: "flex", gap: 12, fontSize: 12, color: "var(--text-3)", flexWrap: "wrap" }}>
          {["published", "scheduled", "review", "draft", "failed"].map((k) => (
            <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: edge[k] }} />{HUB_ST[k].label}</span>
          ))}
        </div>
      </div>

      <section aria-label="本週排程" style={{ ...card, overflowX: "auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", minWidth: 840 }}>
          {days.map((d, i) => {
            const p = tpParts(d), on = d === today;
            return (
              <div key={"h" + d} style={{ padding: 11, borderBottom: "1px solid var(--border)", borderRight: i < 6 ? "1px solid var(--border-subtle)" : 0, background: on ? "var(--brand-soft)" : "transparent", display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 12, color: on ? "var(--brand)" : "var(--text-3)", fontWeight: on ? 700 : 500 }}>{WEEKDAY[p.w]}{on ? " · 今天" : ""}</span>
                <strong style={{ fontFamily: "var(--font-display)", fontSize: 16, color: on ? "var(--brand)" : "var(--text-1)" }}>{p.d === 1 ? p2(p.m) + "/01" : p.d}</strong>
              </div>
            );
          })}
          {days.map((d, i) => {
            const evs = inWeek.filter((r) => { const t = Date.parse(hubWhen(r)); return t >= d && t < d + DAY; }).sort((x, y) => hubWhen(x).localeCompare(hubWhen(y)));
            return (
              <div key={"c" + d} style={{ padding: 9, minHeight: 420, borderRight: i < 6 ? "1px solid var(--border-subtle)" : 0, background: d === today ? "rgba(45,212,191,0.04)" : "transparent", display: "flex", flexDirection: "column", gap: 8 }}>
                {evs.map((r) => <Ev key={r.id} r={r} />)}
                {i === 6 ? (
                  <button type="button" onClick={newPost} style={{ minHeight: 40, border: "1px dashed var(--border-strong)", borderRadius: "var(--radius-md)", background: "transparent", color: "var(--text-3)", fontSize: 12, cursor: "pointer" }}>＋ 新增排程</button>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {undated.length ? (
        <section style={{ ...card, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={muted}>未排定時間（{undated.length}）</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 8 }}>{undated.map((r) => <Ev key={r.id} r={r} />)}</div>
        </section>
      ) : null}

      <section style={{ ...card, padding: "14px 18px", display: "flex", flexWrap: "wrap", gap: 22, alignItems: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 12, color: "var(--text-3)" }}>本週合計</span><strong style={{ fontSize: 18, color: "var(--text-1)" }}>{inWeek.length} 筆排程</strong></div>
        {HUB_ORDER.map((k) => (
          <div key={k} style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 12, color: "var(--text-3)" }}>{HUB_ST[k].label}</span><strong style={{ fontSize: 18, color: HUB_ST[k].color }}>{count(k)}</strong></div>
        ))}
      </section>
    </div>
  );
}

/* =====================================================================
   03 建立內容 — 主稿 → 逐平台微調 → 排程與審核
   ===================================================================== */
/* Claude 排程素材的預設連結：網站上該則重點筆記（常看 YouTube yt-<影片ID>、常聽 Podcast pn-<集數ID>） */
const HUB_SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
function hubDefaultLink(r) {
  const topic = String((r && r.source && r.source.topic) || "");
  const m = /^yt-(.+)$/.exec(topic);
  if (m) return `${HUB_SITE}?yt=${encodeURIComponent(m[1])}#ytnotes`;
  const p = /^pn-(.+)$/.exec(topic);
  return p ? `${HUB_SITE}podcast.html?pn=${encodeURIComponent(p[1])}#pn-${p[1]}` : "";
}
/* 把貼文文案結尾的 hashtag 段拆出來：{ body, tags }；結尾不是純 hashtag 段時 tags 為空（避免重複） */
function hubSplitTags(text) {
  const t = String(text || "").replace(/\r\n/g, "\n").trimEnd();
  const parts = t.split(/\n[ \t]*\n/);
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  if (last && /^\s*(#[^\s#]+\s*)+$/.test(last)) return { body: parts.slice(0, -1).join("\n\n").trimEnd(), tags: last.trim().split(/\s+/).join(" ") };
  return { body: t, tags: "" };
}
const HUB_IMG_CH = [["fb", "Facebook"], ["ig", "Instagram"], ["th", "Threads"]];
const hubUniq = (a) => a.map((u) => String(u || "").trim()).filter((u, i, x) => u && x.indexOf(u) === i);
function hubImgsOf(r) {
  const o = {};
  for (const [c] of HUB_IMG_CH) o[c] = hubUniq((r && r[c] && Array.isArray(r[c].imageUrls)) ? r[c].imageUrls : []);
  return o;
}
function hubBlank() {
  return { __new: true, id: null, title: "", body: "", hashtags: "", categories: [], catAuto: true, imageUrl: "", link: "", note: "", imgs: { fb: [], ig: [], th: [] }, imgPool: [],
    platforms: { fb: true, ig: false, th: false, yt: false, pc: false }, variants: { fb: "", ig: "", th: "", yt: "", pc: "" },
    ytTitle: "", videoUrl: "", ytPrivacy: "public", pcTitle: "", audioUrl: "",
    fb: { state: "draft" }, queueState: "draft", scheduledAt: "", mode: "time", when: "", needReview: true };
}
function hubFromPost(r) {
  const h = r.hub || {};
  // 尚未在中控台編修過（如 Claude 排程素材）：FB 文案拆成主稿＋Hashtag，IG／Threads 保留各自文案為微調
  // 已存過 hub 但 Hashtag 空白（舊版存檔把標籤留在內文）：同樣從內文結尾拆出標籤
  const sp = !r.hub ? hubSplitTags((r.fb && r.fb.caption) || "") : !String(h.hashtags || "").trim() ? hubSplitTags(h.body != null ? h.body : (r.fb && r.fb.caption) || "") : null;
  const fbCap = String((r.fb && r.fb.caption) || "").trim();
  const own = (c) => { const x = r[c] && r[c].enabled !== false ? String(r[c].caption || "").trim() : ""; return x && x !== fbCap ? x : ""; };
  const imgs = hubImgsOf(r);
  return { __new: false, id: r.id, updatedAt: r.updatedAt || "", title: r.title || "", body: sp ? sp.body : h.body != null ? h.body : "", hashtags: (sp && sp.tags) || h.hashtags || "",
    categories: hubCatsOf(h), catAuto: false, imageUrl: r.imageUrl || "", link: (r.fb && r.fb.link) || hubDefaultLink(r), note: r.note || "",
    imgs, imgPool: hubUniq([...imgs.fb, ...imgs.ig, ...imgs.th, r.imageUrl || ""]), source: r.source || null,
    platforms: Object.assign({ ig: false, th: false, yt: false, pc: false }, h.platforms || {},
      { fb: !!(r.fb && r.fb.enabled !== false), ig: chWanted(r, "ig"), th: chWanted(r, "th"), yt: chWanted(r, "yt"), pc: chWanted(r, "pc") }),
    variants: Object.assign({ fb: "", ig: "", th: "", yt: "", pc: "" }, r.hub ? {} : { ig: own("ig"), th: own("th"), pc: own("pc") }, h.variants || {}),
    ytTitle: (r.yt && r.yt.title) || "", videoUrl: (r.yt && r.yt.videoUrl) || "", ytPrivacy: (r.yt && r.yt.privacy) || "public",
    pcTitle: (r.pc && r.pc.title) || "", audioUrl: (r.pc && (r.pc.audioUrl || (r.pc.audioDriveId ? `https://drive.google.com/file/d/${r.pc.audioDriveId}/view` : ""))) || "",
    hub: r.hub || null, fb: Object.assign({ state: "draft" }, r.fb || {}), ig: r.ig || null, th: r.th || null, yt: r.yt || null, pc: r.pc || null, queueState: r.queueState || "draft", scheduledAt: r.scheduledAt || "",
    mode: "time", when: isoToTpInput(r.scheduledAt), needReview: false };
}
/* 縮圖：有圖卡時取第一張圖卡，否則用主稿圖片網址 */
const hubThumb = (s) => (s.imgs.fb[0] || s.imgs.ig[0] || s.imgs.th[0] || s.imageUrl || "").trim();
/* 預覽／驗證用：把圖卡欄位套回貼文結構（與排程器 imagesFor 同順序） */
const hubWithImgs = (s) => ({ ...s, imageUrl: s.imageUrl.trim(), fb: { ...(s.fb || {}), imageUrls: s.imgs.fb }, ig: { ...(s.ig || {}), imageUrls: s.imgs.ig }, th: { ...(s.th || {}), imageUrls: s.imgs.th } });
const hubMaster = (s) => [s.body.trim(), s.hashtags.trim()].filter(Boolean).join("\n\n");
const hubText = (s, id) => (s.variants[id] || "").trim() || hubMaster(s);

/* 圖卡欄位：逐平台列出要發布的圖卡，可人工換圖（從本篇圖卡、站內圖卡或自訂網址選）、移除、加圖 */
const hubImgName = (u) => { try { return decodeURIComponent(String(u).split("?")[0].split("/").pop()) || u; } catch (e) { return u; } };
function HubCardPicker({ s, setS }) {
  const [custom, setCustom] = useState({}); // "ch:i" → 自訂網址輸入中
  const chans = HUB_IMG_CH.filter(([c]) => s.platforms[c]);
  const picks = SOC_IMAGE_PICKS.map((x) => ({ url: SOC_SITE_BASE + x.path, label: "站內 · " + x.label }));
  const nice = (u) => { const n = hubImgName(u); return /_FB\.(jpe?g|png)$/i.test(n) ? "本篇 FB 圖卡（1200×630）" : /_IG\.(jpe?g|png)$/i.test(n) ? "本篇 IG 圖卡（1080×1080）" : "本篇 · " + n; };
  const pool = hubUniq([...s.imgPool, ...s.imgs.fb, ...s.imgs.ig, ...s.imgs.th]).map((u) => ({ url: u, label: nice(u) }));
  const options = [...pool, ...picks.filter((x) => !pool.some((y) => y.url === x.url))];
  const setCh = (c, arr) => setS((x) => ({ ...x, imgs: { ...x.imgs, [c]: arr } }));
  const put = (c, i, url) => { const a = [...s.imgs[c]]; a[i] = url; setCh(c, a); };
  const thumb = { width: "100%", height: "auto", maxHeight: 200, objectFit: "contain", borderRadius: 8, background: "var(--night-700)", border: "1px solid var(--border)", display: "block" };
  return (
    <div>
      <label className="ad-lbl">圖卡（各平台實際發布的圖；可人工換圖）</label>
      {!chans.length ? <div style={{ ...muted, fontSize: 12 }}>請先在右側啟用 Facebook／Instagram／Threads。</div> : null}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {chans.map(([c, label]) => (
          <div key={c} style={{ padding: 10, borderRadius: "var(--radius-md)", background: "var(--night-850)", border: "1px solid var(--border)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <strong style={{ fontSize: 12.5, color: "var(--text-2)" }}>{label}（{s.imgs[c].length} 張）</strong>
              <button type="button" className="ad-btn ghost" style={{ padding: "3px 9px", fontSize: 11.5 }} onClick={() => setCh(c, [...s.imgs[c], (options[0] && options[0].url) || ""])}>＋ 加圖卡</button>
            </div>
            {!s.imgs[c].length ? <div style={{ ...muted, fontSize: 12 }}>{s.imageUrl.trim() ? "未指定圖卡，沿用上方「圖片網址」。" : c === "ig" ? "IG 必須有圖：請按「＋ 加圖卡」。" : "未附圖（純文字貼文）。"}</div> : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              {s.imgs[c].map((u, i) => {
                const k = c + ":" + i;
                const inList = options.some((o) => o.url === u);
                return (
                  <div key={k} style={{ display: "flex", flexDirection: "column", gap: 6, width: 220 }}>
                    <a href={u} target="_blank" rel="noopener"><img key={u} src={u} alt={`${label} 圖卡 ${i + 1}`} style={thumb} onError={socImgErr} /></a>
                    <select className="ad-in" style={{ fontSize: 12, padding: "5px 8px" }} value={custom[k] != null ? "__custom" : inList ? u : "__current"}
                      onChange={(e) => { const v = e.target.value; if (v === "__custom") setCustom((m) => ({ ...m, [k]: u })); else { setCustom((m) => { const n = { ...m }; delete n[k]; return n; }); if (v !== "__current") put(c, i, v); } }}>
                      {!inList ? <option value="__current">{hubImgName(u) || "（空白）"}</option> : null}
                      {options.map((o) => <option key={o.url} value={o.url}>{o.label}</option>)}
                      <option value="__custom">自訂網址…</option>
                    </select>
                    {custom[k] != null ? (
                      <div style={{ display: "flex", gap: 6 }}>
                        <input className="ad-in" style={{ fontSize: 12, padding: "5px 8px" }} value={custom[k]} onChange={(e) => setCustom((m) => ({ ...m, [k]: e.target.value }))} placeholder="https://…" />
                        <button type="button" className="ad-btn" style={{ padding: "4px 9px", fontSize: 11.5, whiteSpace: "nowrap" }} onClick={() => { put(c, i, custom[k].trim()); setCustom((m) => { const n = { ...m }; delete n[k]; return n; }); }}>套用</button>
                      </div>
                    ) : null}
                    <div style={{ display: "flex", gap: 6 }}>
                      <span style={{ ...muted, fontSize: 11, flex: 1 }}>第 {i + 1} 張</span>
                      {i > 0 ? <button type="button" style={{ ...linkBtn, fontSize: 11.5 }} onClick={() => { const a = [...s.imgs[c]]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; setCh(c, a); }}>← 前移</button> : null}
                      <button type="button" style={{ ...linkBtn, fontSize: 11.5, color: "var(--danger)" }} onClick={() => setCh(c, s.imgs[c].filter((_, j) => j !== i))}>移除</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function HubComposer({ init, reload, flash, go }) {
  const [s, setS] = useState(init);
  const [tab, setTab] = useState("fb");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { setS(init); setErr(""); }, [init]);

  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const st = s.__new ? "draft" : hubStatus(s);
  // 任一頻道仍在排程器手上（已核准／處理中／Meta 已排程…）或全部已發布 → 只能檢視
  const editable = who === OWNER_EMAIL && (s.__new || s.queueState === "rejected" || (st !== "scheduled" && st !== "published"));
  const set = (k, v) => setS((x) => ({ ...x, [k]: v }));
  const setPf = (id, v) => setS((x) => ({ ...x, platforms: { ...x.platforms, [id]: v } }));
  const setVar = (id, v) => setS((x) => ({ ...x, variants: { ...x.variants, [id]: v } }));
  const chosen = HUB_PF.filter((p) => s.platforms[p.id]);
  const pf = HUB_PF.find((p) => p.id === tab);

  /* 內容分類：依標題／內文／Hashtag 建議；新內容在手動勾選前自動跟著建議走，已存檔的內容只提示、不自動改 */
  const catSug = hubSuggestCats({ title: s.title, body: s.body, hashtags: s.hashtags });
  const catSugKey = catSug.join("|");
  useEffect(() => {
    if (!s.catAuto) return;
    setS((x) => (x.catAuto && x.categories.join("|") !== catSugKey ? { ...x, categories: catSugKey ? catSugKey.split("|") : [] } : x));
  }, [catSugKey, s.catAuto]);
  const toggleCat = (c) => setS((x) => ({ ...x, catAuto: false, categories: HUB_CATS.filter((k) => (k === c) !== (x.categories.indexOf(k) >= 0)) }));
  const catMissing = catSug.filter((c) => s.categories.indexOf(c) < 0);
  const applyCatSug = () => setS((x) => ({ ...x, catAuto: false, categories: HUB_CATS.filter((k) => x.categories.indexOf(k) >= 0 || catSug.indexOf(k) >= 0) }));

  const hubField = (stage) => ({ stage, body: s.body, hashtags: s.hashtags, ...hubCatFields(s.categories), platforms: s.platforms, variants: s.variants });
  /* YouTube 專屬欄位：標題（預設主稿標題）、影片網址、可見度、標籤（由 hashtag 轉換） */
  const ytFields = () => ({ title: (s.ytTitle || s.title).trim().slice(0, YT_TITLE_MAX), videoUrl: s.videoUrl.trim(), privacy: s.ytPrivacy || "public", tags: hubTags(s.hashtags) });
  /* 已發布的頻道維持原狀；失敗的保留錯誤供參考，重新核准時才清除 */
  /* Podcast 專屬欄位：集數標題（預設主稿標題）、音檔（https 或 Drive 連結；Drive 走服務帳戶下載） */
  const pcFields = () => ({ title: (s.pcTitle || s.title).trim().slice(0, 255), audioUrl: s.audioUrl.trim(), audioDriveId: hubDriveId(s.audioUrl), link: s.link.trim() });
  const keepState = (ch) => { const x = chState(s, ch); return x === "published" || x === "failed" ? x : "draft"; };
  const save = async (stage) => {
    setBusy(true); setErr("");
    const now = new Date().toISOString();
    try {
      let id = s.id;
      if (s.__new) {
        const doc = {
          title: s.title, imageUrl: hubThumb(s), note: s.note, scheduledAt: "", queueState: "draft", source: { type: "hub" },
          fb: { enabled: !!s.platforms.fb, caption: hubText(s, "fb"), link: s.link.trim(), imageUrls: s.imgs.fb, state: "draft", attempts: 0, error: null, postId: null },
          ig: { enabled: !!s.platforms.ig, caption: hubText(s, "ig"), imageUrls: s.imgs.ig, state: "draft", attempts: 0, error: null },
          th: { enabled: !!s.platforms.th, caption: hubText(s, "th"), imageUrls: s.imgs.th, state: "draft", attempts: 0, error: null },
          yt: { enabled: !!s.platforms.yt, caption: hubText(s, "yt"), ...ytFields(), state: "draft", attempts: 0, error: null, videoId: null },
          pc: { enabled: !!s.platforms.pc, caption: hubText(s, "pc"), ...pcFields(), state: "draft", attempts: 0, error: null },
          lock: { by: null, at: null }, hub: hubField(stage), createdAt: now, updatedAt: now,
        };
        id = (await db.collection(SOC_COLL).add(doc)).id;
        socStore.put(id, doc);
      } else {
        const upd = { title: s.title, imageUrl: hubThumb(s), "fb.enabled": !!s.platforms.fb, "fb.caption": hubText(s, "fb"), "fb.link": s.link.trim(), hub: hubField(stage), updatedAt: now };
        for (const [ch] of HUB_IMG_CH) upd[ch + ".imageUrls"] = s.imgs[ch]; // 圖卡欄位（人工換圖）
        for (const ch of ["ig", "th", "yt", "pc"]) Object.assign(upd, { [ch + ".enabled"]: !!s.platforms[ch], [ch + ".caption"]: hubText(s, ch), [ch + ".state"]: keepState(ch) });
        for (const [k, v] of Object.entries(ytFields())) upd["yt." + k] = v;
        for (const [k, v] of Object.entries(pcFields())) upd["pc." + k] = v;
        if (s.queueState === "rejected") upd.queueState = "draft"; // 退回後重新編修，回到佇列
        await socStore.guardedUpdate(id, s.updatedAt, upd); // 版本不符（別處更新過）會丟錯，不覆蓋
      }
      setS((x) => ({ ...x, __new: false, id, updatedAt: now, queueState: x.queueState === "rejected" ? "draft" : x.queueState }));
      setBusy(false); return { id, updatedAt: now };
    } catch (ex) { setErr("儲存失敗：" + errText(ex)); setBusy(false); return false; }
  };

  /* 這次要交給排程器的頻道：已啟用、且尚未發布 */
  const toSend = HUB_LIVE.filter((ch) => s.platforms[ch] && chState(s, ch) !== "published");
  const sendNames = toSend.map((ch) => HUB_PF.find((p) => p.id === ch).name.split(/[ （]/)[0]).join("、");
  const validate = () => {
    if (!s.title.trim()) return "請填寫標題。";
    if (!chosen.length) return "請至少選擇一個發布平台。";
    if (!toSend.length) return "請至少啟用 Facebook、Instagram、Threads、YouTube 或 Podcast 其中之一。";
    const img = s.imageUrl.trim();
    if (img && !/^https:\/\//i.test(img)) return "圖片需為 https:// 開頭的公開網址（平台會直接下載）。";
    if (s.link && !/^https?:\/\//i.test(s.link.trim())) return "連結需為完整網址（https://…）。";
    if (toSend.includes("fb") && !hubText(s, "fb") && !socImagesFor(hubWithImgs(s), "fb").length) return "Facebook 貼文至少需要內文或圖片。";
    if (toSend.includes("ig") && !socImagesFor(hubWithImgs(s), "ig").length) return "Instagram 貼文必須有圖片，請在「圖卡」加入圖卡或填寫圖片網址，或取消 IG。";
    for (const [ch, label] of HUB_IMG_CH) if (s.imgs[ch].some((u) => !/^https:\/\//i.test(u))) return `${label} 圖卡網址需為 https:// 開頭的公開網址。`;
    if (toSend.includes("th") && !hubText(s, "th") && !socImagesFor(hubWithImgs(s), "th").length) return "Threads 貼文至少需要文字或圖片。";
    if (toSend.includes("yt")) {
      const v = s.videoUrl.trim();
      if (!/^https:\/\//i.test(v)) return "YouTube 需要影片網址（https://，可直接下載的影片檔），請在 YouTube 分頁填寫或取消 YT。";
      if (!(s.ytTitle || s.title).trim()) return "YouTube 影片標題不可空白。";
      if ([...(s.ytTitle || s.title).trim()].length > YT_TITLE_MAX) return `YouTube 標題超過 ${YT_TITLE_MAX} 字上限。`;
      if (/[<>]/.test(s.ytTitle || s.title)) return "YouTube 標題不可包含 < 或 > 符號。";
    }
    if (toSend.includes("pc")) {
      if (!/^https:\/\//i.test(s.audioUrl.trim())) return "Podcast 需要音檔網址（https 的 MP3／M4A，或 Google Drive 分享連結），請在 Podcast 分頁填寫或取消 PC。";
      if (!(s.pcTitle || s.title).trim()) return "Podcast 集數標題不可空白。";
      if (!hubText(s, "pc")) return "Podcast 需要 show notes（主稿或 Podcast 分頁的說明）。";
    }
    for (const ch of toSend) {
      const pf = HUB_PF.find((p) => p.id === ch);
      if (pf.limit && [...hubText(s, ch)].length > pf.limit) return `${pf.name} 文字超過 ${pf.limit.toLocaleString()} 字上限，請在「逐平台微調」縮短。`;
    }
    return "";
  };

  const saveDraft = async () => { if (await save("draft")) flash("已儲存草稿 ✓"); };
  const submit = async () => {
    const v = validate(); if (v) { setErr(v); return; }
    if (await save("review")) { flash("已送交審核 ✓ 可在內容庫或「社群發文」核准"); go("library"); }
  };
  /* 核准：要發的頻道設為 approved、queueState=pending，交給排程器（FB 寫入與「社群發文」相同） */
  const approve = async () => {
    const v = validate(); if (v) { setErr(v); return; }
    let iso;
    if (s.mode === "now") {
      if (!window.confirm(`確認立即發布到 ${sendNames}？排程器下一輪（約 10 分鐘內）送出，送出後即公開。`)) return;
      iso = new Date().toISOString();
    } else {
      iso = tpInputToIso(s.when);
      if (!iso) { setErr("請先選擇發布時間。"); return; }
      if (Date.parse(iso) < Date.now() - 60000) { setErr("發布時間已過；若要馬上發，請改選「立即發布」。"); return; }
    }
    const saved = await save("review");
    if (!saved) return;
    setBusy(true);
    try {
      const upd = { scheduledAt: iso, queueState: "pending", "review.approvedAt": new Date().toISOString(), "review.by": who, lock: { by: null, at: null }, updatedAt: new Date().toISOString() };
      for (const ch of toSend) Object.assign(upd, { [ch + ".state"]: "approved", [ch + ".attempts"]: 0, [ch + ".error"]: null }, ch === "fb" || ch === "pc" ? {} : ch === "yt" ? { "yt.uploadUri": null } : { [ch + ".containerId"]: null });
      await socStore.guardedUpdate(saved.id, saved.updatedAt, upd);
      if (window.socRequestPublishRun) await window.socRequestPublishRun(who); // 請監控代理立即觸發 social-publish.yml
      reload(); // 背景同步，不擋畫面
      flash(s.mode === "now" ? "已核准立即發布 ✓ 排程器約 5 分鐘內送出" : `已核准 ✓ 將於 ${isoToTpInput(iso).replace("T", " ")}（台北）發布到 ${sendNames}`);
      go("calendar");
    } catch (ex) { setErr("核准失敗：" + errText(ex)); }
    setBusy(false);
  };

  const step = (n, label, on) => (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ display: "inline-grid", placeItems: "center", width: 26, height: 26, borderRadius: 999, fontSize: 12.5, fontWeight: 800,
        background: on ? "var(--aurora-gradient)" : "var(--night-700)", color: on ? "var(--text-on-accent)" : "var(--text-3)", border: "1px solid var(--border)" }}>{n}</span>
      <span style={{ fontSize: 13.5, fontWeight: 700, color: on ? "var(--text-1)" : "var(--text-3)" }}>{label}</span>
    </div>
  );
  const sec = { ...card, padding: 18, display: "flex", flexDirection: "column", gap: 14, minWidth: 0 };
  const len = (t) => [...(t || "")].length;
  const preview = { title: s.title, imageUrl: s.imageUrl.trim(), scheduledAt: s.mode === "now" ? "" : tpInputToIso(s.when), fb: { caption: hubText(s, "fb"), link: s.link.trim(), imageUrls: s.imgs.fb } };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ fontSize: 12.5, color: "var(--text-3)" }}><button type="button" style={linkBtn} onClick={() => go("library")}>內容庫</button> / {s.__new ? "建立內容" : "編輯內容"}</div>
          <h3 style={{ ...h2s, fontSize: 20 }}>一次製作，多平台發布</h3>
        </div>
        {!s.__new ? <HubTag r={s} /> : null}
        {editable ? <button className="ad-btn" disabled={busy} onClick={saveDraft}>儲存草稿</button> : null}
      </div>
      {!editable ? (
        <div style={{ ...card, padding: 14, fontSize: 13, color: "var(--illumination)", borderColor: "var(--illumination)" }}>
          {who !== OWNER_EMAIL ? `目前登入非管理者帳號（${OWNER_EMAIL}），僅能檢視。` : "此內容已交給排程器（或已發布），僅能檢視；如需撤回或取消 Meta 排程，請至左側「社群發文」。"}
        </div>
      ) : null}
      {err ? <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div> : null}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        {step(1, "主稿內容", true)}<span style={{ flex: "0 0 28px", height: 1, background: "var(--border-strong)" }} />
        {step(2, "逐平台微調", chosen.length > 0)}<span style={{ flex: "0 0 28px", height: 1, background: "var(--border-strong)" }} />
        {step(3, "排程與審核", !!(s.when || s.mode === "now"))}
      </div>

      <fieldset disabled={!editable || busy} style={{ border: 0, padding: 0, margin: 0, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-start", minWidth: 0 }}>
        <section aria-label="主稿內容" style={{ ...sec, flex: "1 1 340px" }}>
          <h3 style={h2s}>主稿（所有平台共用）</h3>
          <div><label className="ad-lbl" htmlFor="hub-title">標題</label><input id="hub-title" className="ad-in" value={s.title} onChange={(e) => set("title", e.target.value)} placeholder="例：Home Assistant 自動化 3 個新手最常踩的坑" />
            <div style={{ ...muted, fontSize: 11.5, marginTop: 5 }}>下標原則：數字＋目標族群＋承諾</div></div>
          <div><label className="ad-lbl" htmlFor="hub-body">內文</label><textarea id="hub-body" className="ad-in" style={{ minHeight: 150, fontFamily: "var(--font-body)", lineHeight: 1.6 }} value={s.body} onChange={(e) => set("body", e.target.value)} /></div>
          <div><label className="ad-lbl" htmlFor="hub-image">圖片網址（https，公開可下載）</label><input id="hub-image" className="ad-in" value={s.imageUrl} onChange={(e) => set("imageUrl", e.target.value)} placeholder="https://…" />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
              {SOC_IMAGE_PICKS.map((x) => <button key={x.path} type="button" className="ad-btn ghost" style={{ padding: "4px 9px", fontSize: 11.5 }} onClick={() => set("imageUrl", SOC_SITE_BASE + x.path)}>{x.label}</button>)}
            </div></div>
          <HubCardPicker s={s} setS={setS} />
          <div><label className="ad-lbl" htmlFor="hub-link">連結（選填）</label><input id="hub-link" className="ad-in" value={s.link} onChange={(e) => set("link", e.target.value)} placeholder="https://…" />
            <div style={{ ...muted, fontSize: 11.5, marginTop: 5, lineHeight: 1.6 }}>Facebook 會把連結接在內文最後。{hubDefaultLink(s) ? <>常看 YouTube 筆記預設連到網站該支重點筆記：<button type="button" style={linkBtn} onClick={() => set("link", hubDefaultLink(s))}>套用預設</button></> : null}</div></div>
          <div><label className="ad-lbl" htmlFor="hub-tags">標籤 / Hashtag</label><input id="hub-tags" className="ad-in" value={s.hashtags} onChange={(e) => set("hashtags", e.target.value)} placeholder="例：#AI #ClaudeCode（開啟時自動取自文案結尾）" />
            <div style={{ ...muted, fontSize: 11.5, marginTop: 5 }}>{s.hashtags.trim() ? `${s.hashtags.trim().split(/\s+/).length} 個（自動取自文案結尾，會接在主稿後面）` : "多個標籤以空白分隔，會接在主稿後面"}</div></div>
          <div role="group" aria-labelledby="hub-cat-lbl"><span id="hub-cat-lbl" className="ad-lbl" style={{ display: "block" }}>內容分類（可複選）</span>
            <div id="hub-cat" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {HUB_CATS.map((c) => {
                const on = s.categories.indexOf(c) >= 0, sug = catSug.indexOf(c) >= 0;
                return (
                  <button key={c} type="button" aria-pressed={on} data-cat={c} onClick={() => toggleCat(c)} title={sug ? "依內容建議的分類" : undefined}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 13px", borderRadius: 999, cursor: "pointer", font: "inherit", fontSize: 13, fontWeight: on ? 700 : 500,
                      color: on ? "var(--text-1)" : "var(--text-2)", background: on ? "var(--intelligence-soft)" : "var(--night-850)",
                      border: "1px " + (sug && !on ? "dashed" : "solid") + " " + (on || sug ? "var(--intelligence)" : "var(--border)") }}>
                    <span aria-hidden="true">{on ? "✓" : "＋"}</span>{c}
                    {sug ? <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--intelligence)" }}>建議</span> : null}
                  </button>
                );
              })}
            </div>
            <div id="hub-cat-hint" style={{ ...muted, fontSize: 11.5, marginTop: 6, lineHeight: 1.6 }}>
              {!catSug.length ? (s.title.trim() || s.body.trim() ? "內容裡沒有找到明確的分類關鍵字，請自行勾選。" : "輸入標題與內文後，會依內容建議分類。")
                : !catMissing.length ? "已勾選依內容建議的分類：" + catSug.join("、") + "。"
                : <>依內容建議：{catSug.join("、")}。<button type="button" style={{ ...linkBtn, fontSize: 11.5 }} onClick={applyCatSug}>加入建議分類</button></>}
              {s.catAuto && catSug.length ? "（尚未手動調整，會隨內容自動更新）" : ""}
            </div></div>
        </section>

        <div style={{ flex: "1 1 340px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
        <section aria-label="逐平台微調" style={sec}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <h3 style={h2s}>發布平台與微調</h3><span style={muted}>已選 {chosen.length} 個平台</span>
          </div>
          <div role="tablist" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {HUB_PF.map((p) => (
              <button key={p.id} type="button" role="tab" aria-selected={tab === p.id} onClick={() => setTab(p.id)}
                className={"ad-btn" + (tab === p.id ? " primary" : " ghost")} style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "6px 10px", opacity: s.platforms[p.id] || tab === p.id ? 1 : 0.6 }}>
                <PfChip pf={p} size={20} />{p.short}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 14, borderRadius: "var(--radius-md)", background: "var(--night-850)", border: "1px solid var(--border)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <strong style={{ color: "var(--text-1)", fontSize: 14 }}>{pf.name}</strong>
                <span style={{ fontSize: 12, color: pf.live ? "var(--text-3)" : "var(--warning)" }}>
                  {!pf.live ? `${pf.phase}串接 · 目前僅保存內容` : s[pf.id] && s[pf.id].state && s[pf.id].state !== "draft" ? "排程器自動發布 · " + (HUB_CH_LABEL[s[pf.id].state] || s[pf.id].state) : "排程器自動發布"}</span>
              </div>
              <Toggle on={s.platforms[pf.id]} onChange={(v) => setPf(pf.id, v)}>啟用</Toggle>
            </div>
            {pf.live && s[pf.id] && s[pf.id].error ? <div style={{ fontSize: 12.5, color: "var(--danger)", lineHeight: 1.6 }}>上次錯誤：{String(s[pf.id].error.message || s[pf.id].error)}</div> : null}
            {pf.id === "ig" && s.platforms.ig ? <div style={{ fontSize: 12, color: socImagesFor(hubWithImgs(s), "ig").length ? "var(--text-3)" : "var(--warning)", lineHeight: 1.6 }}>
              {s.imgs.ig.length ? `IG 會發布「圖卡」欄位的 ${s.imgs.ig.length} 張圖卡（多張為輪播）。` : s.imageUrl.trim() ? "IG 會使用主稿圖片；Meta 官方保證支援 JPEG，PNG 若被拒會顯示在錯誤訊息。" : "IG 貼文必須有圖片，請在「圖卡」加入圖卡或填寫主稿圖片網址。"}</div> : null}
            {pf.id === "pc" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div><label className="ad-lbl" htmlFor="hub-pc-audio">音檔（https 的 MP3／M4A，或 Google Drive 分享連結）</label>
                  <input id="hub-pc-audio" className="ad-in" value={s.audioUrl} onChange={(e) => set("audioUrl", e.target.value)} placeholder="https://drive.google.com/file/d/…/view 或 https://…/episode.mp3" />
                  <div style={{ ...muted, fontSize: 11.5, marginTop: 5, lineHeight: 1.6 }}>{hubDriveId(s.audioUrl) ? "Drive 檔案：排程器以服務帳戶下載，檔案需在 AllenI3Aurora 資料夾內（或分享給服務帳戶）。" : "排程器下載後上傳到 GitHub Releases（單檔 ≤ 500 MB），長度自動偵測，集數自動編號。"}</div></div>
                <div><label className="ad-lbl" htmlFor="hub-pc-title">集數標題（留空沿用主稿標題）</label>
                  <input id="hub-pc-title" className="ad-in" value={s.pcTitle} onChange={(e) => set("pcTitle", e.target.value)} placeholder={s.title || "集數標題"} /></div>
                <div style={{ ...muted, fontSize: 11.5, lineHeight: 1.6 }}>主稿上方的「連結」會成為本集網頁連結。訂閱網址（送 Apple／Spotify 一次即可）：<a href={PC_FEED_URL} target="_blank" rel="noreferrer" style={{ color: "var(--info)" }}>{PC_FEED_URL}</a></div>
                {s.pc && s.pc.enclosureUrl ? <div style={{ fontSize: 12.5 }}>已上架{s.pc.episode ? `第 ${s.pc.episode} 集` : ""}：<a href={s.pc.enclosureUrl} target="_blank" rel="noreferrer" style={{ color: "var(--info)" }}>音檔</a></div> : null}
              </div>
            ) : null}
            {pf.id === "yt" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div><label className="ad-lbl" htmlFor="hub-yt-video">影片網址（https，可直接下載的影片檔）</label>
                  <input id="hub-yt-video" className="ad-in" value={s.videoUrl} onChange={(e) => set("videoUrl", e.target.value)} placeholder="https://…/video.mp4" />
                  <div style={{ ...muted, fontSize: 11.5, marginTop: 5, lineHeight: 1.6 }}>排程器會先下載整支影片再上傳 YouTube（可續傳）。Google Drive 請用「知道連結的使用者可檢視」並以 https://drive.usercontent.google.com/download?id=檔案ID&amp;export=download&amp;confirm=t 形式提供；Firebase Storage 下載連結亦可。</div></div>
                <div><label className="ad-lbl" htmlFor="hub-yt-title">影片標題（留空沿用主稿標題，上限 {YT_TITLE_MAX} 字）</label>
                  <input id="hub-yt-title" className="ad-in" value={s.ytTitle} onChange={(e) => set("ytTitle", e.target.value)} placeholder={s.title || "影片標題"} />
                  <div style={{ fontSize: 11.5, marginTop: 5, color: len((s.ytTitle || s.title).trim()) > YT_TITLE_MAX ? "var(--danger)" : "var(--text-3)" }}>{len((s.ytTitle || s.title).trim())} / {YT_TITLE_MAX} 字 · 標籤取自主稿 Hashtag（{hubTags(s.hashtags).length} 個）</div></div>
                <div><label className="ad-lbl" htmlFor="hub-yt-privacy">可見度</label>
                  <select id="hub-yt-privacy" className="ad-in" value={s.ytPrivacy} onChange={(e) => set("ytPrivacy", e.target.value)}>{YT_PRIVACY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <div style={{ ...muted, fontSize: 11.5, marginTop: 5, lineHeight: 1.6 }}>{s.ytPrivacy === "public" ? "公開影片：核准後即上傳（先為私人），到預定時間由 YouTube 自動公開，分鐘級準時。" : "非公開影片無法定時公開：到預定時間才由排程器上傳（每 2 分鐘一輪）。"}</div></div>
                {s.yt && s.yt.url ? <div style={{ fontSize: 12.5 }}>影片：<a href={s.yt.url} target="_blank" rel="noreferrer" style={{ color: "var(--info)" }}>{s.yt.url}</a></div> : null}
              </div>
            ) : null}
            <div>
              <label className="ad-lbl" htmlFor="hub-variant">{pf.id === "pc" ? "Show notes（留空沿用主稿）" : pf.id === "yt" ? "影片說明（留空沿用主稿）" : "說明文字（留空沿用主稿）"}</label>
              <textarea id="hub-variant" className="ad-in" style={{ minHeight: 130, fontFamily: "var(--font-body)", lineHeight: 1.6 }} value={s.variants[pf.id]} placeholder={hubMaster(s) || "沿用主稿"} onChange={(e) => setVar(pf.id, e.target.value)} />
              <div style={{ fontSize: 11.5, marginTop: 5, color: pf.limit && len(hubText(s, pf.id)) > pf.limit ? "var(--danger)" : "var(--text-3)" }}>
                {s.variants[pf.id].trim() ? "已覆寫主稿" : "沿用主稿"} · {len(hubText(s, pf.id)).toLocaleString()}{pf.limit ? " / " + pf.limit.toLocaleString() + " 字" : " 字"}
              </div>
            </div>
          </div>
        </section>

        <section aria-label="預覽與排程" style={sec}>
          <h3 style={h2s}>預覽</h3>
          <div style={{ display: "flex", justifyContent: "center" }}>
            {tab === "fb" ? <FbPreview p={preview} /> : (
              <div style={{ width: "100%", padding: 14, borderRadius: "var(--radius-md)", background: "var(--night-700)", border: "1px solid var(--night-600)", display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}><PfChip pf={pf} size={24} /><strong style={{ color: "var(--text-1)", fontSize: 13 }}>{pf.name}</strong></div>
                {socImagesFor(hubWithImgs(s), pf.id).length ? <SocCarouselPreview urls={socImagesFor(hubWithImgs(s), pf.id)} /> : <div style={{ fontSize: 12, color: "var(--text-3)" }}>（此平台沒有附圖）</div>}
                <div style={{ fontSize: 14.5, color: "var(--text-1)", whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.65, WebkitFontSmoothing: "antialiased" }}>{hubText(s, pf.id) || <span style={{ color: "var(--text-3)" }}>（尚無內文）</span>}</div>
              </div>
            )}
          </div>
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <h3 style={h2s}>排程</h3>
            {[["now", "立即發布"], ["time", "指定時間（全平台相同）"]].map(([k, l]) => (
              <label key={k} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, color: "var(--text-2)", minHeight: 32, cursor: "pointer" }}>
                <input type="radio" name="hub-when" checked={s.mode === k} onChange={() => set("mode", k)} />{l}
              </label>
            ))}
            {s.mode === "time" ? (
              <div><label className="ad-lbl" htmlFor="hub-when">發布時間（台北 UTC+8）</label><input id="hub-when" className="ad-in" type="datetime-local" value={s.when} onChange={(e) => set("when", e.target.value)} /></div>
            ) : null}
            <div style={{ fontSize: 12, color: "var(--text-3)", lineHeight: 1.6 }}>FB：{SOC_NATIVE_MIN_MIN} 分鐘～29 天內交給 Meta 原生排程（分鐘級準時）。IG／Threads 沒有原生排程，於預定時間前 5 分鐘內由排程器送出（每 2 分鐘一輪）。YouTube 公開影片核准後即上傳並由 YouTube 定時公開。Podcast 於預定時間前 5 分鐘內上架並更新 podcast.xml。</div>
            <Toggle on={s.needReview} onChange={(v) => set("needReview", v)}>發布前需審核（先送交待審核）</Toggle>
            {editable ? (
              <button className="ad-btn primary" disabled={busy} onClick={s.needReview ? submit : approve}>
                {s.needReview ? "送交審核" : s.mode === "now" ? "核准並立即發布" : `確認排程 · ${toSend.length} 個平台`}
              </button>
            ) : null}
            {chosen.some((p) => !p.live) ? <div style={{ fontSize: 12, color: "var(--warning)" }}>
              {chosen.filter((p) => !p.live).map((p) => p.short).join("、")} 尚未串接，內容會保存，暫不發布。</div> : null}
          </div>
        </section>
        </div>
      </fieldset>
    </div>
  );
}

/* =====================================================================
   04 內容庫與發布管理
   ===================================================================== */
/* ---------- 批次操作：核准、取消排程、複製、封存、刪除 ----------
   每筆各自檢查、各自寫入；不符合條件的略過並列出原因，不會整批失敗。 */
const hubArchived = (r) => !!(r.hub && r.hub.archived);
const hubSendable = (r) => HUB_LIVE.filter((ch) => (ch === "fb" ? !!(r.fb && r.fb.enabled !== false) : chOn(r, ch)) && chState(r, ch) !== "published");
const hubBusy = (r) => HUB_LIVE.some((ch) => chOn(r, ch) && HUB_ACTIVE.includes(chState(r, ch)));
const hubAnyPublished = (r) => HUB_LIVE.some((ch) => chOn(r, ch) && chState(r, ch) === "published");
const HUB_LIMITS = { ig: 2200, th: 500, yt: 5000, pc: 4000 };

/* 核准前檢查（與建立內容頁相同規則），回傳錯誤訊息或空字串 */
function hubApproveCheck(r, iso) {
  if (hubArchived(r)) return "已封存";
  if (hubBusy(r)) return "已在排程中";
  const send = hubSendable(r);
  if (!send.length) return hubAnyPublished(r) ? "已全部發布" : "沒有啟用可發布的平台（FB／IG／Threads／YouTube／Podcast）";
  const t = Date.parse(iso || "");
  if (!isFinite(t)) return "沒有排程時間（請在批次列選擇時間）";
  if (t < Date.now() - 60000) return "排程時間已過（請在批次列選擇新時間）";
  const img = String(r.imageUrl || "").trim();
  const cap = (ch) => String((r[ch] && r[ch].caption) || "").trim();
  if (img && !/^https:\/\//i.test(img)) return "圖片不是 https 公開網址";
  if (send.includes("fb") && !cap("fb") && !img) return "FB 缺少內文或圖片";
  if (send.includes("ig") && !img) return "IG 必須有圖片";
  if (send.includes("th") && !cap("th") && !img) return "Threads 缺少文字或圖片";
  if (send.includes("yt") && !/^https:\/\//i.test(String((r.yt && r.yt.videoUrl) || "").trim())) return "YouTube 缺少影片網址";
  if (send.includes("yt") && !String((r.yt && r.yt.title) || r.title || "").trim()) return "YouTube 缺少標題";
  if (send.includes("pc") && !/^https:\/\//i.test(String((r.pc && r.pc.audioUrl) || "").trim()) && !(r.pc && r.pc.audioDriveId)) return "Podcast 缺少音檔";
  for (const ch of send) if (HUB_LIMITS[ch] && [...cap(ch)].length > HUB_LIMITS[ch]) return `${ch.toUpperCase()} 超過 ${HUB_LIMITS[ch]} 字`;
  return "";
}

const HUB_OPS = {
  approve: {
    label: "核准排程",
    async run(r, { iso, who }) {
      const when = iso || r.scheduledAt;
      const why = hubApproveCheck(r, when); if (why) return why;
      const now = new Date().toISOString();
      const upd = { scheduledAt: new Date(Date.parse(when)).toISOString(), queueState: "pending", "review.approvedAt": now, "review.by": who, lock: { by: null, at: null }, updatedAt: now };
      for (const ch of hubSendable(r)) Object.assign(upd, { [ch + ".state"]: "approved", [ch + ".attempts"]: 0, [ch + ".error"]: null }, ch === "fb" || ch === "pc" ? {} : ch === "yt" ? { "yt.uploadUri": null } : { [ch + ".containerId"]: null });
      return socStore.guardedUpdate(r.id, r.updatedAt, upd);
    },
  },
  /* 取消排程：尚未送出的退回草稿；已交給 Meta／平台處理中的改為取消請求，由排程器收尾 */
  cancel: {
    label: "取消排程",
    async run(r) {
      const ref = db.collection(SOC_COLL).doc(r.id);
      let after = null;
      const why = await db.runTransaction(async (tx) => {
        const d = (await tx.get(ref)).data() || {};
        const lockAt = Date.parse((d.lock && d.lock.at) || "");
        if (d.lock && d.lock.by && isFinite(lockAt) && Date.now() - lockAt < 15 * 60000) return "排程器正在處理，稍後再試";
        if (HUB_LIVE.some((ch) => d[ch] && d[ch].enabled && d[ch].state === "publishing")) return "正在送出中，無法取消";
        const upd = {}; const next = {};
        for (const ch of HUB_LIVE) {
          const st = d[ch] && d[ch].enabled ? d[ch].state : null;
          if (st === "approved") next[ch] = "draft";
          else if (((ch === "fb" || ch === "yt") && st === "scheduled") || ((ch === "ig" || ch === "th") && st === "processing")) next[ch] = "cancel_requested";
          else if (st) next[ch] = st;
          if (next[ch] && next[ch] !== st) upd[ch + ".state"] = next[ch];
        }
        if (!Object.keys(upd).length) return "沒有可取消的排程";
        const states = Object.values(next);
        upd.queueState = states.includes("cancel_requested") ? "pending" : states.every((x) => x === "draft") ? "draft" : "done";
        upd.updatedAt = new Date().toISOString();
        tx.update(ref, upd);
        after = socStore.applyPatch(d, upd);
        return "";
      });
      if (!why && after) socStore.put(r.id, after);
      return why;
    },
  },
  copy: {
    label: "複製為新草稿",
    async run(r) {
      const now = new Date().toISOString();
      const ch = (c, extra = {}) => ({ enabled: !!(r[c] && r[c].enabled !== false && (c === "fb" || r[c].enabled)), caption: (r[c] && r[c].caption) || "", state: "draft", attempts: 0, error: null, ...extra });
      const doc = {
        title: (r.title || "未命名") + "（複本）", imageUrl: r.imageUrl || "", note: "", scheduledAt: "", queueState: "draft",
        source: { type: "copy", from: r.id },
        fb: ch("fb", { link: (r.fb && r.fb.link) || "", postId: null }), ig: ch("ig"), th: ch("th"),
        yt: ch("yt", { title: (r.yt && r.yt.title) || "", videoUrl: (r.yt && r.yt.videoUrl) || "", privacy: (r.yt && r.yt.privacy) || "public", tags: (r.yt && r.yt.tags) || [], videoId: null }),
        pc: ch("pc", { title: (r.pc && r.pc.title) || "", audioUrl: (r.pc && r.pc.audioUrl) || "", audioDriveId: (r.pc && r.pc.audioDriveId) || "", link: (r.pc && r.pc.link) || "" }),
        lock: { by: null, at: null }, hub: { ...(r.hub || {}), stage: "draft", archived: false }, createdAt: now, updatedAt: now,
      };
      socStore.put((await db.collection(SOC_COLL).add(doc)).id, doc);
      return "";
    },
  },
  archive: {
    label: "封存",
    async run(r) {
      if (hubBusy(r)) return "排程中的內容請先取消排程";
      return socStore.guardedUpdate(r.id, r.updatedAt, { "hub.archived": true, updatedAt: new Date().toISOString() });
    },
  },
  unarchive: {
    label: "取消封存",
    async run(r) {
      return socStore.guardedUpdate(r.id, r.updatedAt, { "hub.archived": false, updatedAt: new Date().toISOString() });
    },
  },
  remove: {
    label: "刪除",
    async run(r) {
      if (hubBusy(r)) return "排程中的內容請先取消排程";
      if (hubAnyPublished(r)) return "已發布的內容保留紀錄與成效，請改用封存";
      const ref = db.collection(SOC_COLL).doc(r.id);
      await socStore.guardedUpdate(r.id, r.updatedAt, null);
      // 向伺服器確認真的刪掉了（離線或寫入被擋時不要回報成功）
      const after = await ref.get({ source: "server" });
      return after.exists ? "刪除未生效（伺服器上仍在），請重新整理後再試" : "";
    },
  },
};

const HUB_PAGE = 20;
function hubCsv(rows) {
  const esc = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
  const head = ["標題", "分類", "平台", "排程/發布時間（台北）", "狀態", "觸及", "互動", "更新時間（台北）"];
  return "﻿" + [head, ...rows.map((r) => [r.title, hubCatLabel(r.hub, "/"), hubPlatforms(r).map((p) => p.short).join("/"), tpMdHm(hubWhen(r)), HUB_ST[hubStatus(r)].label,
    r.stats && r.stats.reach != null ? r.stats.reach : "", r.stats && r.stats.engagement != null ? r.stats.engagement : "", tpMdHm(r.updatedAt)])]
    .map((l) => l.map(esc).join(",")).join("\r\n");
}
function HubLibrary({ list, openPost, query, setQuery, reload }) {
  const [f, setF] = useState("all");
  const [pf, setPf] = useState("all");
  const [cat, setCat] = useState("all");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(() => new Set());
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null); // { ok, lines }
  const [askDel, setAskDel] = useState(false); // 刪除的頁內二次確認
  useEffect(() => { setPage(0); setSelected(new Set()); }, [f, pf, cat, query]);
  useEffect(() => { setAskDel(false); }, [selected]);
  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const q = query.trim().toLowerCase();
  const matched = list.filter((r) => (pf === "all" || hubPlatforms(r).some((p) => p.id === pf)) && (cat === "all" || hubCatsOf(r.hub).indexOf(cat) >= 0)
    && (!q || [r.title, r.hub && r.hub.hashtags, r.fb && r.fb.caption].some((x) => String(x || "").toLowerCase().includes(q))));
  const base = matched.filter((r) => !hubArchived(r)); // 封存的只在「已封存」篩選出現
  const archived = matched.filter(hubArchived);
  const rows = (f === "archived" ? archived : base.filter((r) => f === "all" || hubStatus(r) === f))
    .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  const picked = rows.filter((r) => selected.has(r.id));
  const toggle = (id) => setSelected((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = (ids, on) => setSelected((x) => { const n = new Set(x); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });

  const runBatch = async (op) => {
    const def = HUB_OPS[op];
    // 刪除改用頁內二次確認：手機 App 內建瀏覽器／主畫面捷徑常不顯示 window.confirm（直接回傳 false），按了會沒反應
    if (op === "remove" && !askDel) { setAskDel(true); setNote(null); return; }
    setAskDel(false);
    if (op === "approve" && !window.confirm(`核准選取的 ${picked.length} 筆並交給排程器？${when ? "全部排在 " + when.replace("T", " ") + "（台北）" : "沿用各篇原本的排程時間"}。`)) return;
    setBusy(true); setNote(null);
    const iso = tpInputToIso(when);
    let done = 0; const skipped = [];
    // 每筆互不相干：一次送 5 筆，不必一筆等一筆
    for (let i = 0; i < picked.length; i += 5) await Promise.all(picked.slice(i, i + 5).map(async (r) => {
      try {
        const why = await def.run(r, { iso, who });
        if (why) skipped.push(`「${r.title || "未命名"}」${why}`); else done++;
      } catch (ex) { skipped.push(`「${r.title || "未命名"}」失敗：${errText(ex)}`); }
    }));
    if (op === "approve" && done && window.socRequestPublishRun) await window.socRequestPublishRun(who); // 立即觸發排程器
    reload(); // 背景同步；結果已套用在快取
    setSelected(new Set());
    setNote({ ok: done > 0, lines: [`${def.label}：完成 ${done} 筆` + (skipped.length ? `，略過 ${skipped.length} 筆` : "")].concat(skipped) });
    setBusy(false);
  };
  const pages = Math.max(1, Math.ceil(rows.length / HUB_PAGE));
  const shown = rows.slice(page * HUB_PAGE, page * HUB_PAGE + HUB_PAGE);
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([hubCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "content-hub-" + TZDate() + ".csv"; a.click(); URL.revokeObjectURL(url);
  };
  const sel = { width: "auto", minHeight: 36, padding: "6px 10px" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <span style={{ ...muted, flex: "1 1 260px" }}>一篇主稿對應多個平台的發布紀錄，可追蹤每個平台的狀態</span>
        <button className="ad-btn ghost" onClick={exportCsv} disabled={!rows.length}>匯出 CSV</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Pill on={f === "all"} onClick={() => setF("all")}>全部 <b>{base.length}</b></Pill>
        {[...HUB_ORDER, "rejected"].map((k) => <Pill key={k} on={f === k} onClick={() => setF(k)}>{HUB_ST[k].label} <b>{base.filter((r) => hubStatus(r) === k).length}</b></Pill>)}
        <Pill on={f === "archived"} onClick={() => setF("archived")}>已封存 <b>{archived.length}</b></Pill>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <select className="ad-in" aria-label="平台" style={sel} value={pf} onChange={(e) => setPf(e.target.value)}>
          <option value="all">全部平台</option>{HUB_PF.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="ad-in" aria-label="分類" style={sel} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">全部分類</option>{HUB_CATS.map((c) => <option key={c}>{c}</option>)}
        </select>
        <input className="ad-in" type="search" aria-label="搜尋內容" placeholder="搜尋標題、內文或標籤" style={{ ...sel, flex: "1 1 200px" }} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {picked.length ? (
        <div role="toolbar" aria-label="批次操作" style={{ ...card, padding: "10px 14px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, borderColor: "var(--border-aurora)" }}>
          <strong style={{ fontSize: 13.5, color: "var(--text-1)", marginRight: 4 }}>已選 {picked.length} 筆</strong>
          <label className="ad-lbl" htmlFor="hub-batch-when" style={{ margin: 0 }}>排程時間（台北）</label>
          <input id="hub-batch-when" className="ad-in" type="datetime-local" style={{ width: "auto", padding: "6px 10px" }} value={when} onChange={(e) => setWhen(e.target.value)} title="留空則沿用各篇原本的排程時間" />
          <button className="ad-btn primary" disabled={busy || who !== OWNER_EMAIL} onClick={() => runBatch("approve")}>核准排程</button>
          <button className="ad-btn" disabled={busy || who !== OWNER_EMAIL} onClick={() => runBatch("cancel")}>取消排程</button>
          <button className="ad-btn ghost" disabled={busy || who !== OWNER_EMAIL} onClick={() => runBatch("copy")}>複製為新草稿</button>
          {f === "archived"
            ? <button className="ad-btn ghost" disabled={busy || who !== OWNER_EMAIL} onClick={() => runBatch("unarchive")}>取消封存</button>
            : <button className="ad-btn ghost" disabled={busy || who !== OWNER_EMAIL} onClick={() => runBatch("archive")}>封存</button>}
          {askDel ? (
            <span role="alertdialog" aria-label="確認刪除" style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 13, color: "var(--danger, #E5484D)", fontWeight: 700 }}>刪除 {picked.length} 筆後無法復原（已發布的會略過）</span>
              <button className="ad-btn danger" disabled={busy} onClick={() => runBatch("remove")}>確認刪除</button>
              <button className="ad-btn ghost" disabled={busy} onClick={() => setAskDel(false)}>取消</button>
            </span>
          ) : <button className="ad-btn danger" disabled={busy || who !== OWNER_EMAIL} onClick={() => runBatch("remove")}>{busy ? "處理中…" : "刪除"}</button>}
          <span style={{ flex: 1 }} />
          <button className="ad-btn ghost" onClick={() => setSelected(new Set())}>清除選取</button>
        </div>
      ) : null}
      {note ? (
        <div role="status" style={{ fontSize: 13, lineHeight: 1.7, color: note.ok ? "var(--success)" : "var(--warning)" }}>
          {note.lines.map((l, i) => <div key={i} style={i ? { color: "var(--text-3)", fontSize: 12.5 } : undefined}>{l}</div>)}
        </div>
      ) : null}
      <section aria-label="內容清單" style={{ ...card, padding: "6px 14px 12px" }}>
        <HubTable rows={shown} openPost={openPost} empty="沒有符合條件的內容。" selected={selected} onToggle={toggle} onToggleAll={toggleAll} />
        <div style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 12, flexWrap: "wrap" }}>
          <span style={muted}>顯示 {rows.length ? page * HUB_PAGE + 1 : 0}–{page * HUB_PAGE + shown.length}，共 {rows.length} 筆</span>
          <span style={{ flex: 1 }} />
          <button className="ad-btn ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>上一頁</button>
          <span style={{ ...muted, fontFamily: "var(--font-mono)" }}>{page + 1} / {pages}</span>
          <button className="ad-btn ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>下一頁</button>
        </div>
      </section>
    </div>
  );
}
const TZDate = () => { const p = tpParts(Date.now()); return p.y + "-" + p2(p.m) + "-" + p2(p.d); };

/* =====================================================================
   05 平台連線管理（Token 只存在 GitHub Secrets，此頁唯讀顯示排程器回報）
   ===================================================================== */
function HubPlatforms({ list, meta, reload }) {
  const lastRun = meta && meta.lastRunAt ? Date.parse(meta.lastRunAt) : NaN;
  const ran = isFinite(lastRun);
  const stale = ran && Date.now() - lastRun > 45 * 60000;
  const health = Object.fromEntries(HUB_LIVE.map((ch) => [ch, hubChannelHealth(meta, ch)]));
  const pending = (ch) => list.filter((r) => chOn(r, ch) && HUB_ACTIVE.includes(chState(r, ch))).length;
  const lastPub = (ch) => list.map((r) => chOn(r, ch) && chState(r, ch) === "published" && r[ch].publishedAt).filter(Boolean).sort().pop();
  const ENV = { fb: "META_PAGE_TOKEN／META_PAGE_ID", ig: "META_IG_USER_ID（沿用 META_PAGE_TOKEN）", th: "THREADS_USER_ID／THREADS_TOKEN", yt: "YT_CLIENT_ID／YT_CLIENT_SECRET／YT_REFRESH_TOKEN", pc: "GH_TOKEN（workflow 內建 GITHUB_TOKEN）／GDRIVE_SERVICE_ACCOUNT" };
  /* Token 有效期限（FB／IG／Threads）：排程器每輪回報；剩餘天數取 Token 到期與資料存取到期中較早者 */
  const EXP_CH = ["fb", "ig", "th"];
  const EXP_FIX = { fb: "重新產生粉專 Token 並更新 META_PAGE_TOKEN", ig: "IG 沿用 META_PAGE_TOKEN 時一併更新；使用 IG_TOKEN 時請重新產生並更新 IG_TOKEN", th: "重新產生長效 Token 並更新 THREADS_TOKEN" };
  const daysLeft = (s) => { const t = s ? Date.parse(s) : NaN; return isFinite(t) ? Math.floor((t - Date.now()) / DAY) : null; };
  const expInfo = Object.fromEntries(EXP_CH.map((ch) => {
    const h = health[ch];
    const tok = daysLeft(h.expiresAt), data = daysLeft(h.dataAccessExpiresAt);
    const soon = [tok, data].filter((d) => d != null);
    return [ch, { tok, data, min: soon.length ? Math.min(...soon) : null }];
  }));
  const expTone = (d) => d == null ? undefined : d < 7 ? "var(--warning)" : undefined;
  const expText = (s, d) => `${tpMdHm(s)}（剩 ${Math.max(d, 0)} 天）`;
  const expiring = EXP_CH.filter((ch) => health[ch].ok && expInfo[ch].min != null && expInfo[ch].min < 7);
  const broken = HUB_LIVE.filter((ch) => health[ch].ran && health[ch].configured && !health[ch].ok);
  const connected = HUB_LIVE.filter((ch) => health[ch].ok).length;
  const kv = (k, v, tone) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, fontSize: 13, lineHeight: 1.5 }}>
      <span style={{ color: "var(--text-3)", whiteSpace: "nowrap", flexShrink: 0 }}>{k}</span>
      <span style={{ fontWeight: 600, textAlign: "right", color: tone || "var(--text-2)", minWidth: 0, overflowWrap: "anywhere", display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
        {Array.isArray(v) ? v.map((x) => <span key={x} style={{ whiteSpace: "nowrap" }}>{x}</span>) : v}
      </span>
    </div>
  );
  const pcard = { ...card, padding: 16, display: "flex", flexDirection: "column", gap: 12 };
  const rules = [
    "時區固定為台北（UTC+8）",
    "排程器常駐輪詢、每 2 分鐘執行一次（GitHub Actions · social-publish.yml）",
    `FB 發布時間在 ${SOC_NATIVE_MIN_MIN} 分鐘～29 天內交給 Meta 原生排程`,
    "IG／Threads 以容器兩段式發布，到期前 5 分鐘內送出",
    "YouTube 公開影片核准後即上傳（可續傳）並帶 publishAt 定時公開；非公開影片到期才上傳",
    "Podcast 到期前 5 分鐘內上架：音檔存 GitHub Releases、集數寫入 podcast.xml（重送不會重複集數）",
    "結果不明不重送，避免重複發文；失敗可在內容庫重新核准",
    "某平台 Token 失效時只暫停該平台，其他平台照常發布",
    "Threads Token 每日自動續期，60 天到期日隨之順延",
    "各平台 Token 有效期限由排程器每輪查詢（Meta Token 以 debug_token），剩不到 7 天會在本頁提醒",
    "每日台北 08:47 同步近 30 天貼文的觸及與互動（social-insights.yml）",
    "平台 Token 只存在 Repo Secrets 與排程器專用資料，不出現在前端",
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span style={{ ...muted, flex: "1 1 260px" }}>以伺服器端 Token 連線；狀態由排程器每輪回報（最後執行 {ran ? tpMdHm(meta.lastRunAt) : "—"}）</span>
        <button className="ad-btn ghost" onClick={reload}>檢查所有連線</button>
      </div>
      {broken.length || stale || HUB_LIVE.some((ch) => health[ch].warning) ? (
        <div role="alert" style={{ ...card, padding: "12px 16px", borderColor: "var(--danger)", background: "var(--danger-soft)", fontSize: 13, color: "var(--text-1)", lineHeight: 1.7 }}>
          {broken.map((ch) => <div key={ch}>{HUB_PF.find((p) => p.id === ch).name} Token 異常：{health[ch].error || "請更新 " + ENV[ch]}。{pending(ch)} 筆排程暫停，更新 Secrets 後排程器會自動接續。</div>)}
          {HUB_LIVE.filter((ch) => health[ch].warning).map((ch) => <div key={"w" + ch}>{HUB_PF.find((p) => p.id === ch).name}：{health[ch].warning}</div>)}
          {stale ? <div>排程器超過 45 分鐘未執行，請檢查 GitHub Actions 是否被停用。</div> : null}
        </div>
      ) : null}
      {expiring.length ? (
        <div role="alert" style={{ ...card, padding: "12px 16px", borderColor: "var(--warning)", background: "var(--warning-soft)", fontSize: 13, color: "var(--text-1)", lineHeight: 1.7 }}>
          {expiring.map((ch) => {
            const h = health[ch], e = expInfo[ch];
            const which = e.tok != null && e.tok === e.min ? ["Token", h.expiresAt] : ["資料存取權", h.dataAccessExpiresAt];
            return <div key={ch}>{HUB_PF.find((p) => p.id === ch).name} {which[0]}將於 {tpMdHm(which[1])} 到期（剩 {Math.max(e.min, 0)} 天）。{h.refreshError ? "自動續期失敗：" + h.refreshError + "。" : ""}請{EXP_FIX[ch]}。</div>;
          })}
        </div>
      ) : null}

      <section aria-label="第一階段核心平台" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}><h3 style={h2s}>第一階段 · 核心平台</h3><span style={muted}>{connected} / {HUB_PF.length} 已連線</span></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 14 }}>
          {HUB_PF.map((p) => {
            const h = health[p.id];
            const [tag, tagText] = p.live ? healthTag(h) : ["rejected", "尚未串接"];
            return (
              <article key={p.id} style={pcard}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <PfChip pf={p} size={40} />
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <strong style={{ color: "var(--text-1)", fontSize: 14 }}>{p.name}</strong>
                    <span style={{ fontSize: 12, color: "var(--text-3)" }}>{p.live ? (h.name || (h.configured === false ? "Secrets 未設定" : "—")) : p.phase}</span>
                  </div>
                  <StTag st={tag} text={tagText} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  {kv("授權方式", p.api)}
                  {kv("支援格式", p.formats)}
                  {p.live ? kv("最近發布", lastPub(p.id) ? tpMdHm(lastPub(p.id)) : "—") : kv("內容保存", list.filter((r) => r.hub && r.hub.platforms && r.hub.platforms[p.id]).length + " 篇")}
                  {p.live ? kv("排程中", pending(p.id) + " 筆") : null}
                  {p.id === "pc" ? kv("訂閱網址", <a href={PC_FEED_URL} target="_blank" rel="noreferrer" style={{ color: "var(--info)" }}>podcast.xml ↗</a>) : null}
                  {p.id === "pc" ? kv("已上架", list.filter((r) => chOn(r, "pc") && chState(r, "pc") === "published").length + " 集") : null}
                  {EXP_CH.includes(p.id) && h.ran && h.configured ? kv("Token 有效期限",
                    h.expiresAt ? expText(h.expiresAt, expInfo[p.id].tok) : h.neverExpires ? "永不過期" : h.expiryError ? "查詢失敗" : "—",
                    expTone(expInfo[p.id].tok)) : null}
                  {EXP_CH.includes(p.id) && h.dataAccessExpiresAt ? kv("資料存取到期", expText(h.dataAccessExpiresAt, expInfo[p.id].data), expTone(expInfo[p.id].data)) : null}
                  {p.live && h.ran && h.configured === false ? kv("需要的 Secrets", ENV[p.id].split("／"), "var(--warning)") : null}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-label="後續階段平台" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}><h3 style={h2s}>第二、三階段 · 預留</h3><span style={muted}>依內容類型擴充，尚未啟用</span></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10 }}>
          {HUB_RESERVED.map(([s, n, ph]) => (
            <div key={s} style={{ ...card, padding: 12, display: "flex", alignItems: "center", gap: 10, opacity: 0.75 }}>
              <span style={{ display: "inline-grid", placeItems: "center", width: 34, height: 34, borderRadius: 8, background: "var(--night-700)", color: "var(--text-3)", fontSize: 11, fontWeight: 800, border: "1px dashed var(--border-strong)" }}>{s}</span>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><strong style={{ fontSize: 13, color: "var(--text-2)" }}>{n}</strong><span style={{ fontSize: 11.5, color: "var(--text-4)" }}>{ph}</span></div>
            </div>
          ))}
        </div>
      </section>

      <section aria-label="全域發布規則" style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
        <h3 style={h2s}>全域發布規則</h3>
        <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "6px 22px", color: "var(--text-2)", fontSize: 13.5, lineHeight: 1.6 }}>
          {rules.map((t) => <li key={t}>{t}</li>)}
        </ul>
        <span style={{ fontSize: 12, color: "var(--text-3)" }}>規則由 scripts/social/core.mjs 實作，設定步驟見 docs/SOCIAL_SOP.md。</span>
      </section>
    </div>
  );
}

/* =====================================================================
   06 YouTube 轉錄進度（常看 YouTube 重點筆記）
   資料：Firestore aurora_ops/ytnotes_progress（管理者唯讀）← social-publish.yml 每 2 分鐘
   以 scripts/ytnotes/sync-progress.mjs 讀 Drive notes/youtube/_engine/progress.json（Mac mini ytnotes.py 寫）。
   流程：排隊中 → 轉錄中（各階段）→ 草稿完成（等雲端筆記排程 ytnotes.yml 07:37／12:37／18:37／22:37）→ 已送審 → PilotOne 審核／發布。
   ===================================================================== */
const YTP_DOC = "aurora_ops/ytnotes_progress";
const YTP_NOTE_TIMES = [[7, 37], [12, 37], [18, 37], [22, 37]]; // 台北時間，須與 scripts/ytnotes/slot.mjs 的 SLOTS（ytnotes.yml cron）一致
const YTP_STEPS = [["meta", "讀取資訊"], ["download", "下載音訊"], ["lang", "判斷語言"], ["transcribe", "轉錄"], ["second", "第二意見"], ["write", "寫入草稿"]];
const YTP_ST = {
  processing: { label: "轉錄中", color: "var(--info)", bg: "var(--info-soft)" },
  queued:     { label: "排隊中", color: "var(--text-3)", bg: "var(--night-700)" },
  drafted:    { label: "草稿完成", color: "var(--illumination)", bg: "var(--illumination-soft)" },
  done:       { label: "已送審", color: "var(--intelligence)", bg: "var(--intelligence-soft)" },
  failed:     { label: "失敗", color: "var(--danger)", bg: "var(--danger-soft)" },
};
const ytpAgo = (iso, now) => {
  const t = Date.parse(iso || ""); if (!isFinite(t)) return "—";
  const m = Math.max(0, Math.round((now - t) / 60000));
  return m < 1 ? "剛剛" : m < 60 ? m + " 分鐘前" : m < 1440 ? Math.floor(m / 60) + " 小時 " + (m % 60) + " 分前" : Math.floor(m / 1440) + " 天前";
};
/* 經過多久（不帶「前」）：已處理 N 分鐘 */
const ytpFor = (iso, now) => { const t = Date.parse(iso || ""); if (!isFinite(t)) return "—"; const m = Math.max(0, Math.round((now - t) / 60000));
  return m < 1 ? "不到 1 分鐘" : m < 60 ? m + " 分鐘" : Math.floor(m / 60) + " 小時 " + (m % 60) + " 分"; };
const ytpDur = (sec) => { sec = Number(sec) || 0; if (!sec) return "—"; const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? h + ":" + p2(m) + ":" + p2(s) : m + ":" + p2(s); };
/* 下一次雲端筆記排程（台北時間） */
function ytpNextNote(now) {
  const base = tpMidnight(now);
  for (let d = 0; d < 2; d++) for (const [h, m] of YTP_NOTE_TIMES) { const t = base + d * DAY + (h * 60 + m) * 60000; if (t > now) return t; }
  return base + DAY + (YTP_NOTE_TIMES[0][0] * 60 + YTP_NOTE_TIMES[0][1]) * 60000;
}
/* 健康判斷：先看同步心跳 checkedAt（輪詢每 8～10 分鐘更新一次，與內容有沒有變無關），再看引擎回報 updatedAt
   （running 每 60 秒、idle 每 15 分鐘）。syncedAt 只在內容變動時更新，不能拿來判斷輪詢是否停了；
   還沒有 checkedAt 的舊文件略過同步判斷。 */
function ytpHealth(p, now) {
  if (!p) return { tone: "rejected", label: "尚無資料", tip: "Mac mini 引擎更新後，第一次執行就會出現進度。" };
  const beat = now - Date.parse(p.updatedAt || "");
  if (p.checkedAt && !(now - Date.parse(p.checkedAt) < 30 * 60000)) return { tone: "failed", label: "同步中斷",
    tip: "雲端超過 30 分鐘沒有讀到進度檔：social-publish 常駐輪詢可能停了，或讀取 Google Drive 失敗（看「排程監控」）。" };
  const running = p.engine && p.engine.state === "running";
  if (running && !(beat < 10 * 60000)) return { tone: "failed", label: "可能卡住", tip: "轉錄中但超過 10 分鐘沒有心跳：Mac mini 可能睡眠、離線，或 Google Drive 暫停同步。" };
  if (!running && !(beat < 35 * 60000)) return { tone: "failed", label: "Mac mini 沒回報",
    tip: `最後回報 ${ytpAgo(p.updatedAt, now)}，雲端讀到的進度檔一直沒有更新。請在 Mac mini 依序檢查：`,
    steps: ["Google Drive 電腦版：是否開啟、已登入，且同步沒有暫停或錯誤", "Mac mini：是否已登入使用者帳號、沒有進入睡眠",
      "轉錄引擎：Drive 正常後仍沒回報，在終端機執行 launchctl kickstart -k gui/$(id -u)/official.allen.ytnotes；找不到服務就重跑 _engine/install.sh"] };
  return running ? { tone: "scheduled", label: "執行中", tip: "Mac mini 正在處理佇列。" } : { tone: "published", label: "閒置・待命", tip: "每 15 分鐘檢查一次佇列。" };
}
/* 對照 PilotOne 草稿：ingest 建立的 id 為 cs_yt-<影片ID>_<YYYYMMDD> */
function ytpPost(list, id) {
  const pre = "cs_yt-" + id + "_";
  return (list || []).filter((r) => String(r.id).startsWith(pre)).sort((a, b) => String(b.id).localeCompare(String(a.id)))[0] || null;
}

/* 影片清單刪除：寫 aurora_ytnotes/removals（{items:[{id,at}], updatedAt}，管理者寫、公開讀、最多 200 筆）。
   Mac mini 的 ytnotes.py 每次 run 開頭讀取：從佇列拿掉、收件匣資料夾搬到 _inbox/_removed/，並在進度檔回報 removalsAt。
   還沒被引擎套用的（at 晚於 removalsAt）畫面先隱藏並標「等待清除」，可復原。 */
const YTP_RM_DOC = "aurora_ytnotes/removals", YTP_VIDEOS_DOC = "aurora_ytnotes/videos";
const YTP_RM_MAX = 200, YTP_RM_KEEP_DAYS = 30;
const ytpRmOk = (id) => /^[A-Za-z0-9_-]{5,40}$/.test(String(id || ""));
const ytpIsYt = (id) => /^[A-Za-z0-9_-]{11}$/.test(String(id || "")) && !String(id).startsWith("_");
/* 還在等引擎套用的刪除：{id: at} */
function ytpPendingRm(rm, p) {
  const applied = Date.parse((p && p.removalsAt) || "") || 0, out = {};
  ((rm && rm.items) || []).forEach((r) => { if (r && ytpRmOk(r.id) && Date.parse(r.at || "") > applied) out[r.id] = r.at; });
  return out;
}
/* 新的刪除清單：同一支只留最新一筆、超過 30 天的舊紀錄清掉、最多 200 筆（留最新） */
function ytpMergeRm(prev, ids, atIso) {
  const cut = Date.parse(atIso) - YTP_RM_KEEP_DAYS * DAY, drop = new Set(ids);
  const keep = (prev || []).filter((r) => r && ytpRmOk(r.id) && !drop.has(r.id) && Date.parse(r.at || "") >= cut).map((r) => ({ id: r.id, at: r.at }));
  return keep.concat(ids.filter(ytpRmOk).map((id) => ({ id, at: atIso }))).slice(-YTP_RM_MAX);
}
const ytpVideoKey = (url) => { const m = String(url || "").match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/); return m ? m[1] : ""; };

const ytpVideoUrl = (url) => { const k = ytpVideoKey(url); return k ? "https://www.youtube.com/watch?v=" + k : ""; };
const YTP_V_MAX = 100;   // 「筆記影片」清單上限（firestore.rules 的 aurora_ytnotes/videos）
/* 失敗原因分類（與 scripts/ytnotes/ytnotes.py 的 FAIL_RULES 同一組規則，改這裡要同步）：[代碼, 判斷式, 說明, 重試是否無效] */
const YTP_FAIL_RULES = [
  ["members", /members-only|channel's members|Join this channel to get access/i, "會員限定影片，無法下載", true],
  ["private", /Private video|video is private/i, "私人影片，無法下載", true],
  ["upcoming", /Premieres in|live event will begin|This live event|is not yet available|Premiere will begin/i, "首播／直播尚未開始，結束後再重試", false],
  ["bot", /confirm you.re not a bot/i, "YouTube 要求登入驗證，稍後重試", false],
  ["age", /confirm your age|age-restricted|inappropriate for some users/i, "年齡限制影片，需登入才能下載", false],
  ["geo", /not available in your country|not made this video available in your country|geo.?restrict/i, "地區限制，台灣無法觀看", true],
  ["removed", /Video unavailable|has been removed|been terminated|no longer available/i, "影片已下架或無法觀看", true],
  ["outdated", /HTTP Error 403|Requested format is not available|nsig|Signature extraction|Unable to extract|Failed to extract/i, "可能是 yt-dlp 過舊", false],
];
function ytpFail(error) {
  const e = String(error || "");
  for (const [kind, re, label, permanent] of YTP_FAIL_RULES) if (re.test(e)) return { kind, label, permanent };
  return { kind: "", label: "", permanent: false };
}
/* 會員限定影片不列入轉錄清單（引擎與進度同步更新前的舊紀錄，由面板自己濾掉） */
const ytpIsExcluded = (x) => !!x && x.state === "failed" && ytpFail(x.error).kind === "members";
/* 貼上的文字 → {add:[網址], bad:[認不出的行], dup:已在清單的數量}；have＝已存在的影片 ID */
function ytpParseUrls(text, have) {
  const seen = new Set(have || []), add = [], bad = []; let dup = 0;
  String(text || "").split(/[\s,，]+/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
    const k = ytpVideoKey(l);
    if (!k) bad.push(l); else if (seen.has(k)) dup++; else { seen.add(k); add.push(ytpVideoUrl(l)); }
  });
  return { add, bad, dup };
}

function YtpTag({ st, text }) {
  const m = YTP_ST[st] || YTP_ST.queued;
  return <span style={{ padding: "2px 10px", borderRadius: "var(--radius-pill)", fontSize: 11.5, fontWeight: 800, whiteSpace: "nowrap", background: m.bg, color: m.color, border: "1px solid var(--border)" }}>{text || m.label}</span>;
}
function YtpSteps({ cur }) {
  const steps = YTP_STEPS.filter(([k]) => k !== "second" || cur.stage === "second" || cur.lang === "zh");
  const at = steps.findIndex(([k]) => k === cur.stage);
  return (
    <ol aria-label="轉錄階段" style={{ display: "flex", flexWrap: "wrap", gap: 6, listStyle: "none", margin: 0, padding: 0 }}>
      {steps.map(([k, l], i) => {
        const done = at > i, on = at === i;
        return <li key={k} aria-current={on ? "step" : undefined} style={{ padding: "3px 10px", borderRadius: "var(--radius-pill)", fontSize: 12, fontWeight: on ? 800 : 500,
          border: "1px solid " + (on ? "var(--info)" : "var(--border)"), background: on ? "var(--info-soft)" : done ? "var(--night-700)" : "transparent",
          color: on ? "var(--info)" : done ? "var(--text-2)" : "var(--text-4)" }}>{done ? "✓ " : ""}{l}</li>;
      })}
    </ol>
  );
}

function useYtProgress() {
  const [p, setP] = useState(undefined);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const off = db.doc(YTP_DOC).onSnapshot((d) => { setP(d.exists ? d.data() : null); setErr(""); }, (ex) => { setErr("讀取轉錄進度失敗：" + errText(ex)); setP(null); });
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => { off(); clearInterval(t); };
  }, []);
  return { p, err, now };
}

/* 儀表板小卡：狀態＋計數＋目前處理中 */
function HubYtProgressCard({ go }) {
  const { p, err, now } = useYtProgress();
  const h = ytpHealth(p, now), cur = p && p.current && p.current.id ? p.current : null;
  const c = Object.assign({}, (p && p.counts) || {});
  if (p && Array.isArray(p.items)) c.failed = p.items.filter((x) => x.state === "failed" && !ytpIsExcluded(x)).length;   // 會員限定不算失敗
  return (
    <section style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
      <SecHead title="YouTube 轉錄進度" action="查看全部" onAction={() => go("ytp")} />
      {err ? <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div> : p === undefined ? <div style={muted}>載入中…</div> : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <StTag st={h.tone} text={h.label} />
            <span style={muted} title={h.tip}>{p ? "Mac mini 最後回報 " + ytpAgo(p.updatedAt, now) : h.tip}</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {["processing", "queued", "drafted", "done", "failed"].map((k) => <YtpTag key={k} st={k} text={YTP_ST[k].label + " " + (c[k] || 0)} />)}
          </div>
          {cur ? <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cur.title || cur.id}</span>
            <span style={muted}>{cur.stageLabel || cur.stage} · 已 {ytpFor(cur.startedAt, now)}{cur.durationSec ? " · 片長 " + ytpDur(cur.durationSec) : ""}</span>
          </div> : c.drafted ? <div style={muted}>{c.drafted} 支草稿等下一次筆記排程（{tpHm(new Date(ytpNextNote(now)).toISOString())}）</div> : null}
        </>
      )}
    </section>
  );
}

/* 完整面板 */
function HubYtProgress({ list }) {
  const { p, err, now } = useYtProgress();
  const [filter, setFilter] = useState("all");
  const [rm, setRm] = useState(null);            // aurora_ytnotes/removals
  const [sel, setSel] = useState(() => new Set());
  const [ask, setAsk] = useState(null);          // 等待二次確認的 ID 陣列
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);          // {ok, text}
  const [vids, setVids] = useState(null);        // aurora_ytnotes/videos 的 items（後台「筆記影片」同一份）
  const [addOpen, setAddOpen] = useState(false);
  const [addText, setAddText] = useState("");
  const [addNote, setAddNote] = useState("");
  const [edit, setEdit] = useState(null);        // {id, url, note}：正在編輯的那一列
  useEffect(() => db.doc(YTP_RM_DOC).onSnapshot((d) => setRm(d.exists ? d.data() : {}), () => setRm({})), []);
  useEffect(() => db.doc(YTP_VIDEOS_DOC).onSnapshot((d) => setVids(d.exists && Array.isArray(d.data().items) ? d.data().items : []), () => setVids([])), []);
  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const canEdit = who === OWNER_EMAIL;
  if (err) return <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div>;
  if (p === undefined) return <div style={{ color: "var(--text-3)" }}>載入中…</div>;
  const h = ytpHealth(p, now);
  if (!p) return (
    <section style={{ ...card, padding: 20, display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={h2s}>YouTube 轉錄進度</h3>
      <div style={muted}>{h.tip}資料來源：Drive notes/youtube/_engine/progress.json → {YTP_DOC}（每 2 分鐘同步）。</div>
    </section>
  );
  const all = p.items || [], cur = p.current && p.current.id ? p.current : null;
  const pend = ytpPendingRm(rm, p), pendIds = Object.keys(pend);
  const vmap = {}; (vids || []).forEach((v) => { const k = ytpVideoKey(v && v.url); if (k) vmap[k] = v; });
  /* 會員限定：排除在清單之外，只在下方提一行 */
  const exMap = {};
  (p.excluded || []).forEach((x) => { if (x && x.id) exMap[x.id] = x; });
  all.filter(ytpIsExcluded).forEach((x) => { exMap[x.id] = x; });
  (p.failures || []).forEach((f) => { if (f && f.id && ytpFail(f.error).kind === "members") exMap[f.id] = exMap[f.id] || f; });
  const excluded = Object.keys(exMap).filter((id) => !pend[id]).map((id) => exMap[id]);
  /* 剛在後台加入、Mac mini 還沒讀到的影片：先列成「等待讀取」 */
  const known = new Set(all.map((x) => x.id)), engineAt = Date.parse(p.updatedAt || "") || 0;
  const waiting = (vids || []).map((v) => ({ v, id: ytpVideoKey(v && v.url) }))
    .filter(({ v, id }) => id && !known.has(id) && !exMap[id] && Math.max(Date.parse(v.addedAt || "") || 0, Date.parse(v.retry || "") || 0) > engineAt)
    .map(({ v, id }) => ({ id, url: ytpVideoUrl(v.url), title: "", author: "", state: "queued", waiting: true, at: v.retry || v.addedAt || "" }));
  const items = waiting.concat(all.filter((x) => !pend[x.id] && !exMap[x.id]));   // 已按刪除、等 Mac mini 清除的先不列
  const fails = (p.failures || []).filter((f) => ytpFail(f && f.error).kind !== "members");
  const c = {}; items.forEach((x) => { c[x.state] = (c[x.state] || 0) + 1; });
  const rows = filter === "all" ? items : items.filter((x) => x.state === filter);
  const next = ytpNextNote(now), e = p.engine || {};
  const titleOf = (id) => { const x = all.find((y) => y.id === id); return (x && x.title) || id; };
  const canEditRow = (x) => x.state !== "processing" && ytpIsYt(x.id) && (!!vmap[x.id] || x.state !== "failed");
  const canEditUrl = (x) => !!vmap[x.id] && (x.state === "queued" || x.state === "failed");   // 還沒開始轉錄、且是後台指定的影片才能換網址
  const canDel = (x) => x.state !== "processing" && ytpRmOk(x.id);
  const picked = rows.filter((x) => sel.has(x.id) && canDel(x)).map((x) => x.id);
  const pickable = rows.filter(canDel);
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSel(picked.length === pickable.length ? new Set() : new Set(pickable.map((x) => x.id)));

  /* 刪除：寫入刪除清單，並從後台「筆記影片」清單一併拿掉（避免之後按重試又排回來） */
  const remove = async (ids) => {
    setBusy(true); setMsg(null);
    try {
      const at = new Date().toISOString();
      const cur0 = await db.doc(YTP_RM_DOC).get();
      const prev = cur0.exists && Array.isArray(cur0.data().items) ? cur0.data().items : [];
      await db.doc(YTP_RM_DOC).set({ items: ytpMergeRm(prev, ids, at), updatedAt: at });
      let warn = "";
      try {
        const v = await db.doc(YTP_VIDEOS_DOC).get();
        const vl = v.exists && Array.isArray(v.data().items) ? v.data().items : [], drop = new Set(ids);
        const left = vl.filter((x) => !drop.has(ytpVideoKey(x && x.url)));
        if (left.length !== vl.length) await db.doc(YTP_VIDEOS_DOC).set({ items: left, updatedAt: at });
      } catch (ex) { warn = "（後台「筆記影片」清單未能同步移除：" + errText(ex) + "）"; }
      setSel(new Set()); setAsk(null);
      setMsg({ ok: true, text: `已刪除 ${ids.length} 支，Mac mini 下次執行（最慢約 15 分鐘）會從佇列與收件匣清除。${warn}` });
    } catch (ex) { setMsg({ ok: false, text: "刪除失敗：" + errText(ex) }); }
    setBusy(false);
  };
  /* 復原：引擎還沒套用前，把該筆從刪除清單拿掉即可 */
  const undo = async (ids) => {
    setBusy(true); setMsg(null);
    try {
      const at = new Date().toISOString(), drop = new Set(ids);
      const cur0 = await db.doc(YTP_RM_DOC).get();
      const prev = cur0.exists && Array.isArray(cur0.data().items) ? cur0.data().items : [];
      await db.doc(YTP_RM_DOC).set({ items: prev.filter((r) => r && !drop.has(r.id)), updatedAt: at });
      setMsg({ ok: true, text: `已復原 ${ids.length} 支（若先前在「筆記影片」清單，需到該分頁重新加入）。` });
    } catch (ex) { setMsg({ ok: false, text: "復原失敗：" + errText(ex) }); }
    setBusy(false);
  };
  const readVids = async () => { const v = await db.doc(YTP_VIDEOS_DOC).get(); return v.exists && Array.isArray(v.data().items) ? v.data().items.slice() : []; };
  /* 把這些影片從「等待清除」拿掉（重新加入後不該又被 Mac mini 刪掉） */
  const clearPendingRm = async (ids, at) => {
    const drop = new Set(ids.filter((id) => pend[id]));
    if (!drop.size) return;
    const cur0 = await db.doc(YTP_RM_DOC).get();
    const prev = cur0.exists && Array.isArray(cur0.data().items) ? cur0.data().items : [];
    await db.doc(YTP_RM_DOC).set({ items: prev.filter((r) => r && !drop.has(r.id)), updatedAt: at });
  };
  /* 新增：寫進後台「筆記影片」清單，Mac mini 下次執行排入佇列；之前失敗的同一支視為重試 */
  const addVideos = async () => {
    setBusy(true); setMsg(null);
    try {
      const at = new Date().toISOString(), vl = await readVids();
      const have = new Set(vl.map((y) => ytpVideoKey(y && y.url)).filter(Boolean));
      const byId = {}; all.forEach((x) => { byId[x.id] = x; });
      const r = ytpParseUrls(addText, []);
      const fresh = [], again = [], skipped = [];
      r.add.forEach((u) => {
        const k = ytpVideoKey(u), x = byId[k];
        if (x && x.state !== "failed" && !pend[k]) skipped.push(k);                 // 已在清單（排隊／轉錄中／已有草稿或筆記）
        else if (have.has(k)) again.push(k);
        else fresh.push(u);
      });
      if (!fresh.length && !again.length) throw new Error(r.bad.length ? `${r.bad.length} 行不是 YouTube 影片網址` : skipped.length ? "這些影片已在清單中" : "請貼上影片網址");
      if (vl.length + fresh.length > YTP_V_MAX) throw new Error(`「筆記影片」清單上限 ${YTP_V_MAX} 支（目前 ${vl.length} 支），請先刪除已送審的影片`);
      const note = addNote.trim().slice(0, 120);
      const out = vl.map((y) => (again.includes(ytpVideoKey(y && y.url)) ? Object.assign({}, y, { retry: at }, note ? { note } : {}) : y))
        .concat(fresh.map((u) => ({ url: u, note, addedAt: at })));
      await db.doc(YTP_VIDEOS_DOC).set({ items: out, updatedAt: at });
      await clearPendingRm(fresh.map(ytpVideoKey).concat(again), at);
      setAddText(r.bad.join("\n")); if (!r.bad.length) { setAddNote(""); setAddOpen(false); }
      const extra = [again.length ? `${again.length} 支重新排入` : "", skipped.length ? `${skipped.length} 支已在清單` : "", r.dup ? `${r.dup} 行重複` : "", r.bad.length ? `${r.bad.length} 行不是影片網址（留在輸入框）` : ""].filter(Boolean).join("、");
      setMsg({ ok: true, text: `已新增 ${fresh.length} 支${extra ? "（" + extra + "）" : ""}，Mac mini 下次執行（最慢約 15 分鐘）開始轉錄。` });
    } catch (ex) { setMsg({ ok: false, text: "新增失敗：" + errText(ex) }); }
    setBusy(false);
  };
  /* 編輯：改備註；還沒開始的影片可換網址（舊的那支一併從佇列與收件匣清掉） */
  const saveEdit = async () => {
    const x = items.find((y) => y.id === edit.id);
    if (!x) return setEdit(null);
    setBusy(true); setMsg(null);
    try {
      const at = new Date().toISOString(), vl = await readVids();
      const note = String(edit.note || "").trim().slice(0, 120);
      const newId = canEditUrl(x) ? ytpVideoKey(edit.url) : x.id;
      if (!newId) throw new Error("不是 YouTube 影片網址（支援 watch、youtu.be、Shorts、直播存檔）");
      const i = vl.findIndex((y) => ytpVideoKey(y && y.url) === x.id);
      if (newId !== x.id) {
        if (vl.some((y) => ytpVideoKey(y && y.url) === newId) || all.some((y) => y.id === newId && !pend[y.id])) throw new Error("新網址的影片已在清單中");
        vl[i] = { url: ytpVideoUrl(edit.url), note, addedAt: at };
        await db.doc(YTP_VIDEOS_DOC).set({ items: vl, updatedAt: at });
        const cur0 = await db.doc(YTP_RM_DOC).get();
        const prev = cur0.exists && Array.isArray(cur0.data().items) ? cur0.data().items : [];
        await db.doc(YTP_RM_DOC).set({ items: ytpMergeRm(prev.filter((r) => r && r.id !== newId), [x.id], at), updatedAt: at });
        setMsg({ ok: true, text: "已更換網址，Mac mini 下次執行（最慢約 15 分鐘）改轉錄新的影片。" });
      } else {
        if (i >= 0) vl[i] = Object.assign({}, vl[i], { note });
        else if (vl.length >= YTP_V_MAX) throw new Error(`「筆記影片」清單已滿 ${YTP_V_MAX} 支，無法存備註`);
        else vl.push({ url: "https://www.youtube.com/watch?v=" + x.id, note, addedAt: at });
        await db.doc(YTP_VIDEOS_DOC).set({ items: vl, updatedAt: at });
        setMsg({ ok: true, text: "已儲存備註。" });
      }
      setEdit(null);
    } catch (ex) { setMsg({ ok: false, text: "儲存失敗：" + errText(ex) }); }
    setBusy(false);
  };
  /* 失敗的影片重試：寫進後台「筆記影片」清單並更新 retry，Mac mini 下次執行重新排入 */
  const retry = async (x) => {
    setBusy(true); setMsg(null);
    try {
      const at = new Date().toISOString();
      const v = await db.doc(YTP_VIDEOS_DOC).get();
      const vl = v.exists && Array.isArray(v.data().items) ? v.data().items.slice() : [];
      const i = vl.findIndex((y) => ytpVideoKey(y && y.url) === x.id);
      if (i >= 0) vl[i] = Object.assign({}, vl[i], { retry: at });
      else if (vl.length >= 100) throw new Error("「筆記影片」清單已滿 100 支，請先到該分頁清掉已送審的影片");
      else vl.push({ url: "https://www.youtube.com/watch?v=" + x.id, note: "", addedAt: at, retry: at });
      await db.doc(YTP_VIDEOS_DOC).set({ items: vl, updatedAt: at });
      setMsg({ ok: true, text: `已要求重試「${x.title || x.id}」，Mac mini 下次執行（最慢約 15 分鐘）重新排入。` });
    } catch (ex) { setMsg({ ok: false, text: "重試失敗：" + errText(ex) }); }
    setBusy(false);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section aria-label="轉錄概況" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 14 }}>
        <Kpi label="Mac mini 引擎" value={<StTag st={h.tone} text={h.label} />} sub={<span title={h.tip}>最後回報 {ytpAgo(p.updatedAt, now)}{p.host ? " · " + p.host : ""}</span>} />
        <Kpi label="排隊中" value={c.queued || 0} sub={e.state === "running" ? `本輪已處理 ${e.processed || 0} 支` : e.endedAt ? "上一輪結束 " + ytpAgo(e.endedAt, now) : "每 15 分鐘檢查佇列"} />
        <Kpi label="草稿完成・待筆記" value={c.drafted || 0} sub={"下一次筆記排程 " + tpMdHm(new Date(next).toISOString())} />
        <Kpi label="已送審（14 日）" value={c.done || 0} sub={"失敗 " + (c.failed || 0) + (p.checkedAt ? " · 雲端檢查 " + ytpAgo(p.checkedAt, now) : "")} tone={c.failed ? "var(--danger)" : undefined} />
      </section>

      {h.tone === "failed" ? <div role="alert" style={{ ...card, padding: "12px 16px", borderColor: "var(--danger)", background: "var(--danger-soft)", color: "var(--danger)", fontSize: 13.5, lineHeight: 1.7 }}>
        {h.tip}
        {h.steps ? <ol style={{ margin: "6px 0 0", paddingLeft: 22, overflowWrap: "anywhere" }}>{h.steps.map((s) => <li key={s}>{s}</li>)}</ol> : null}
      </div> : null}

      <section style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
        <SecHead title="目前處理中" />
        {cur ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
              <a href={cur.url} target="_blank" rel="noopener" style={{ fontSize: 15, fontWeight: 700, color: "var(--text-1)" }}>{cur.title || cur.id}</a>
              <span style={muted}>{cur.author}{cur.durationSec ? " · 片長 " + ytpDur(cur.durationSec) : ""}{cur.lang ? " · " + (cur.lang === "zh" ? "中文" : "英文") : ""}</span>
            </div>
            <YtpSteps cur={cur} />
            <span style={muted}>此階段開始 {ytpAgo(cur.stageAt, now)} · 這支已處理 {ytpFor(cur.startedAt, now)}（轉錄無百分比，心跳每 60 秒更新）</span>
          </div>
        ) : p.current && p.current.stage === "scan" ? <div style={muted}>正在掃描常看頻道…</div>
          : <div style={muted}>{c.queued ? "佇列有影片，等 launchd 下一次喚醒（每 15 分鐘）。" : "目前沒有正在轉錄的影片。"}</div>}
      </section>

      <section style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h3 style={h2s}>影片清單</h3>
            <button className="ad-btn primary" style={{ padding: "5px 14px", fontSize: 13 }} disabled={busy || !canEdit} aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>＋ 新增影片</button>
          </div>
          <div role="group" aria-label="篩選狀態" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Pill on={filter === "all"} onClick={() => setFilter("all")}>全部 {items.length}</Pill>
            {["processing", "queued", "drafted", "done", "failed"].map((k) => c[k] ? <Pill key={k} on={filter === k} onClick={() => setFilter(k)}>{YTP_ST[k].label} {c[k]}</Pill> : null)}
          </div>
        </div>
        {addOpen ? (
          <form aria-label="新增影片" onSubmit={(ev) => { ev.preventDefault(); addVideos(); }} style={{ ...card, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8, borderColor: "var(--border-aurora)" }}>
            <label className="ad-lbl" htmlFor="ytp-add-url">影片網址（可一次多支，一行一個）</label>
            <textarea id="ytp-add-url" className="ad-in" rows={3} style={{ fontSize: 12.5 }} value={addText} onChange={(ev) => setAddText(ev.target.value)}
              placeholder={"https://www.youtube.com/watch?v=xxxxxxxxxxx\nhttps://youtu.be/xxxxxxxxxxx"} />
            <label className="ad-lbl" htmlFor="ytp-add-note">備註（選填，只在後台顯示）</label>
            <input id="ytp-add-note" className="ad-in" maxLength={120} value={addNote} onChange={(ev) => setAddNote(ev.target.value)} placeholder="例：想看的重點" />
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button type="submit" className="ad-btn primary" disabled={busy || !addText.trim()}>{busy ? "處理中…" : "加入轉錄清單"}</button>
              <button type="button" className="ad-btn ghost" disabled={busy} onClick={() => setAddOpen(false)}>取消</button>
              <span style={muted}>支援 watch、youtu.be、Shorts、直播存檔；會員限定影片無法轉錄，會自動排除。{vids ? `清單 ${vids.length}／${YTP_V_MAX}` : ""}</span>
            </div>
          </form>
        ) : null}
        {msg ? <div role="status" style={{ fontSize: 13, color: msg.ok ? "var(--success)" : "var(--danger)" }}>{msg.text}</div> : null}
        {excluded.length ? (
          <div style={{ fontSize: 12.5, color: "var(--text-3)" }}>
            已排除會員限定影片 {excluded.length} 支（無法下載，不列入清單）：
            {excluded.map((x, i) => <span key={x.id}>{i ? "、" : ""}<a href={x.url || "https://www.youtube.com/watch?v=" + x.id} target="_blank" rel="noopener">{x.title || x.id}</a></span>)}
          </div>
        ) : null}
        {pendIds.length ? (
          <div style={{ ...card, padding: "10px 14px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-2)" }}>
            <strong style={{ color: "var(--text-1)" }}>等待清除 {pendIds.length} 支</strong>
            <span style={muted}>Mac mini 下次執行時移除（最慢約 15 分鐘）；在那之前可復原：</span>
            {pendIds.map((id) => <button key={id} className="ad-btn ghost" style={{ padding: "3px 10px", fontSize: 12 }} disabled={busy || !canEdit} onClick={() => undo([id])} title={"復原 " + id}>↩ {String(titleOf(id)).slice(0, 24)}</button>)}
          </div>
        ) : null}
        {picked.length || ask ? (
          <div role="toolbar" aria-label="批次操作" style={{ ...card, padding: "10px 14px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, borderColor: "var(--border-aurora)" }}>
            {ask ? (
              <span role="alertdialog" aria-label="確認刪除" style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, color: "var(--danger, #E5484D)", fontWeight: 700 }}>
                  確定刪除{ask.length === 1 ? `「${String(titleOf(ask[0])).slice(0, 40)}」` : ` ${ask.length} 支影片`}？會從轉錄佇列與 Mac mini 收件匣移除；已產出的筆記與 PilotOne 貼文不受影響。
                </span>
                <button className="ad-btn danger" disabled={busy} onClick={() => remove(ask)}>{busy ? "處理中…" : "確認刪除"}</button>
                <button className="ad-btn ghost" disabled={busy} onClick={() => setAsk(null)}>取消</button>
              </span>
            ) : (
              <>
                <strong style={{ fontSize: 13.5, color: "var(--text-1)" }}>已選 {picked.length} 支</strong>
                <button className="ad-btn danger" disabled={busy || !canEdit} onClick={() => setAsk(picked)}>刪除</button>
                <span style={{ flex: 1 }} />
                <button className="ad-btn ghost" onClick={() => setSel(new Set())}>清除選取</button>
              </>
            )}
          </div>
        ) : null}
        {!canEdit ? <div style={muted}>目前登入非管理者帳號（{OWNER_EMAIL}），僅能檢視。</div> : null}
        {rows.length === 0 ? <div style={{ ...muted, padding: "12px 0" }}>沒有符合的影片。按「＋ 新增影片」貼上 YouTube 網址即可加入。</div> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--text-3)" }}>
                <th scope="col" style={{ padding: "8px 6px 8px 10px", borderBottom: "1px solid var(--border)", width: 28 }}>
                  <input type="checkbox" aria-label="全選可刪除的影片" disabled={!pickable.length || !canEdit} checked={pickable.length > 0 && picked.length === pickable.length} onChange={toggleAll} />
                </th>
                {["狀態", "影片", "片長", "時間", "PilotOne", "操作"].map((t) => <th key={t} scope="col" style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, whiteSpace: "nowrap" }}>{t}</th>)}
              </tr></thead>
              <tbody>{rows.map((x) => {
                const post = ytpPost(list, x.id), pst = post ? hubStatus(post) : null;
                const note = x.state === "processing" ? (x.stageLabel || "") : x.state === "drafted" ? "等 " + tpHm(new Date(next).toISOString()) + " 筆記排程"
                  : x.state === "failed" ? (ytpFail(x.error).label || String(x.error || "").slice(-120)) : x.waiting ? "等 Mac mini 讀取（最慢約 15 分鐘）"
                  : x.state === "done" && !post ? "等 Drive 橋接（約 10～20 分鐘）" : "";
                const vn = (vmap[x.id] && vmap[x.id].note) || "", ed = edit && edit.id === x.id ? edit : null, fk = x.state === "failed" ? ytpFail(x.error) : null;
                return (
                  <tr key={x.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={{ padding: "9px 6px 9px 10px" }}>
                      <input type="checkbox" aria-label={"選取 " + (x.title || x.id)} disabled={!canDel(x) || !canEdit} checked={sel.has(x.id) && canDel(x)} onChange={() => toggle(x.id)} />
                    </td>
                    <td style={{ padding: "9px 10px", whiteSpace: "nowrap" }}><YtpTag st={x.state} text={x.waiting ? "等待讀取" : undefined} /></td>
                    <td style={{ padding: "9px 10px", minWidth: 220 }}>
                      <a href={x.url} target="_blank" rel="noopener" style={{ color: "var(--text-1)", fontWeight: 600 }}>{x.title || x.id}</a>
                      <div style={{ fontSize: 12, color: x.state === "failed" ? "var(--danger)" : "var(--text-3)" }} title={x.state === "failed" ? String(x.error || "") : undefined}>{[x.author, note].filter(Boolean).join(" · ")}</div>
                      {ed ? (
                        <form aria-label={"編輯 " + (x.title || x.id)} onSubmit={(ev) => { ev.preventDefault(); saveEdit(); }} style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
                          {canEditUrl(x) ? <input className="ad-in" aria-label="影片網址" style={{ fontSize: 12.5, padding: "6px 9px" }} value={ed.url} onChange={(ev) => setEdit({ ...ed, url: ev.target.value })} placeholder="https://www.youtube.com/watch?v=…" /> : null}
                          <input className="ad-in" aria-label="備註" maxLength={120} style={{ fontSize: 12.5, padding: "6px 9px" }} value={ed.note} onChange={(ev) => setEdit({ ...ed, note: ev.target.value })} placeholder="備註（選填，只在後台顯示）" />
                          <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                            <button type="submit" className="ad-btn primary" style={{ padding: "3px 12px", fontSize: 12 }} disabled={busy}>{busy ? "儲存中…" : "儲存"}</button>
                            <button type="button" className="ad-btn ghost" style={{ padding: "3px 10px", fontSize: 12 }} disabled={busy} onClick={() => setEdit(null)}>取消</button>
                            {canEditUrl(x) ? null : <span style={{ fontSize: 11.5, color: "var(--text-4)" }}>{vmap[x.id] ? "已開始處理，網址不能更換" : "頻道掃描排入的影片只能加備註"}</span>}
                          </span>
                        </form>
                      ) : vn ? <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>📝 {vn}</div> : null}
                    </td>
                    <td style={{ padding: "9px 10px", fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>{ytpDur(x.durationSec)}{x.draftSeconds ? <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>轉 {ytpDur(x.draftSeconds)}</div> : null}</td>
                    <td style={{ padding: "9px 10px", whiteSpace: "nowrap", color: "var(--text-3)" }}>{x.at ? tpMdHm(x.at) : "—"}</td>
                    <td style={{ padding: "9px 10px", whiteSpace: "nowrap" }}>{post ? <StTag st={pst} /> : <span style={muted}>—</span>}</td>
                    <td style={{ padding: "9px 10px", whiteSpace: "nowrap" }}>
                      <span style={{ display: "inline-flex", gap: 6 }}>
                        {canEditRow(x) && !ed ? <button className="ad-btn ghost" style={{ padding: "3px 10px", fontSize: 12 }} disabled={busy || !canEdit} onClick={() => setEdit({ id: x.id, url: x.url, note: vn })}>編輯</button> : null}
                        {fk && !fk.permanent && ytpIsYt(x.id) ? <button className="ad-btn ghost" style={{ padding: "3px 10px", fontSize: 12 }} disabled={busy || !canEdit} onClick={() => retry(x)}>重試</button> : null}
                        <button className="ad-btn danger" style={{ padding: "3px 10px", fontSize: 12 }} disabled={busy || !canEdit || !canDel(x)}
                          title={x.state === "processing" ? "轉錄中，完成後才能刪除" : "從轉錄佇列與收件匣移除"} onClick={() => setAsk([x.id])}>刪除</button>
                      </span>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </section>

      {fails.length ? (
        <section style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 8 }}>
          <SecHead title="近 7 天失敗紀錄（failed.txt）" />
          {fails.slice().reverse().map((f, i) => (
            <div key={i} style={{ fontSize: 12.5, color: "var(--text-2)" }}>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-3)" }}>{f.at}</span> · <a href={f.url} target="_blank" rel="noopener">{f.id || f.url}</a> · <span style={{ color: "var(--danger)" }}>{ytpFail(f.error).label && !String(f.error).includes("｜") ? ytpFail(f.error).label + "｜" : ""}{f.error}</span>
            </div>
          ))}
          {fails.some((f) => { const k = ytpFail(f.error).kind; return !k || k === "outdated"; })
            ? <div style={muted}>HTTP 403、格式或解析類的錯誤多半是 yt-dlp 過舊：在 Mac mini 執行 brew upgrade yt-dlp，再到影片清單按「重試」。私人、下架、地區限制的影片重試無效，請直接刪除。</div>
            : <div style={muted}>私人、下架、地區限制的影片重試無效，請直接刪除；首播／直播尚未開始的，結束後再按「重試」。</div>}
        </section>
      ) : null}

      <details style={{ ...card, padding: "12px 18px" }}>
        <summary style={{ cursor: "pointer", color: "var(--text-2)", fontSize: 13.5 }}>引擎紀錄（run.log 最後 {(p.log || []).length} 行）</summary>
        <pre style={{ whiteSpace: "pre-wrap", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-3)", margin: "10px 0 0" }}>{(p.log || []).join("\n") || "（無）"}</pre>
      </details>
      <div style={muted}>資料來源：Mac mini ytnotes.py → Drive notes/youtube/_engine/progress.json → {YTP_DOC}（social-publish 每 2 分鐘同步，畫面即時更新）。</div>
    </div>
  );
}

/* =====================================================================
   PilotOne Reels 發布平台（2026-12-20，AI3A Agent）
   每則要發 FB 的貼文由排程器 reels-build.mjs 自動產生直式 24 秒 Reels（原創配樂），
   來源貼文核准後才產片，建好直接由排程器以 FB Reels API 發布，不再送審（2026-12-29）。本分頁：開關、清單、預覽。
   ===================================================================== */
const REELS_SETTINGS_DOC = "aurora_social_meta/reels_settings";
/* 手動 Reels 送審：已做好的直式影片（https 可直接下載的 MP4，例如本站 assets/reels/manual/）建一筆 FB Reels 草稿，
   欄位與 reels-core.mjs 的 buildReelPost 相同（fb.kind＝reel、只開 FB），核准後一樣由排程器以 FB Reels API 發布。 */
const REEL_MANUAL_EMPTY = { title: "", videoUrl: "", coverUrl: "", caption: "", when: "" };
function reelManualError(m) {
  if (!m.title.trim()) return "請填寫標題。";
  if (!/^https:\/\/\S+\.mp4(\?\S*)?$/i.test(m.videoUrl.trim())) return "影片網址需為 https:// 開頭、可直接下載的 .mp4。";
  if (m.coverUrl.trim() && !/^https:\/\//i.test(m.coverUrl.trim())) return "封面網址需為 https:// 開頭。";
  if (!m.caption.trim()) return "請填寫 Reels 說明文案。";
  if (m.when && !localInputToIso(m.when)) return "預定時間格式不正確。";
  return "";
}
function buildManualReelPost(m, nowIso) {
  const caption = m.caption.trim(), videoUrl = m.videoUrl.trim(), coverUrl = m.coverUrl.trim();
  const off = (extra = {}) => ({ enabled: false, caption: "", state: "draft", attempts: 0, error: null, ...extra });
  return {
    title: ("［Reels］" + m.title.trim()).slice(0, 120),
    imageUrl: coverUrl,
    note: "手動 Reels 送審（中控台「Reels」分頁）",
    scheduledAt: m.when ? localInputToIso(m.when) : "",
    queueState: "draft",
    source: { type: "reel", srcId: null, manual: true },
    fb: { enabled: true, kind: "reel", caption, videoUrl, coverUrl, state: "draft", attempts: 0, error: null, postId: null, link: "", imageUrls: [] },
    ig: off({ containerId: null }), th: off({ containerId: null }), yt: off({ videoId: null }),
    music: null,
    lock: { by: null, at: null },
    review: { approvedAt: null, by: null },
    hub: { stage: "review", body: caption, hashtags: "", category: "理財",
      platforms: { fb: true, ig: false, th: false, yt: false, pc: false }, variants: { fb: "", ig: "", th: "", yt: "", pc: "" } },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
function HubReelManual({ owner, flash }) {
  const [m, setM] = useState(REEL_MANUAL_EMPTY);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => { setM((x) => ({ ...x, [k]: v })); setErr(""); };
  const submit = async () => {
    const e = reelManualError(m); if (e) { setErr(e); return; }
    setBusy(true);
    try {
      const doc = buildManualReelPost(m, new Date().toISOString());
      socStore.put((await db.collection(SOC_COLL).add(doc)).id, doc);
      setM(REEL_MANUAL_EMPTY); flash("已建立 Reels 草稿，請到 PilotOne 審核");
    } catch (ex) { setErr("建立失敗：" + errText(ex)); }
    setBusy(false);
  };
  const row = { display: "flex", flexDirection: "column", gap: 4 };
  return (
    <section style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
      <h3 style={h2s}>手動新增 Reels 送審</h3>
      <span style={muted}>已做好的直式影片（1080x1920 MP4，需為 https 可直接下載的網址），建立一筆只發 FB Reels 的草稿；核准後依預定時間發布，未填時間則核准後立即發布。</span>
      <div style={row}><label className="ad-lbl" htmlFor="reel-m-title">標題（後台辨識用）</label>
        <input id="reel-m-title" className="ad-in" value={m.title} onChange={(e) => set("title", e.target.value)} /></div>
      <div style={row}><label className="ad-lbl" htmlFor="reel-m-video">影片網址（.mp4）</label>
        <input id="reel-m-video" className="ad-in" value={m.videoUrl} onChange={(e) => set("videoUrl", e.target.value)} placeholder="https://…/reel.mp4" /></div>
      <div style={row}><label className="ad-lbl" htmlFor="reel-m-cover">封面圖網址（選填）</label>
        <input id="reel-m-cover" className="ad-in" value={m.coverUrl} onChange={(e) => set("coverUrl", e.target.value)} placeholder="https://…/cover.jpg" /></div>
      <div style={row}><label className="ad-lbl" htmlFor="reel-m-caption">Reels 說明文案</label>
        <textarea id="reel-m-caption" className="ad-in" rows={7} value={m.caption} onChange={(e) => set("caption", e.target.value)} /></div>
      <div style={row}><label className="ad-lbl" htmlFor="reel-m-when">預定發布時間（選填）</label>
        <input id="reel-m-when" className="ad-in" type="datetime-local" value={m.when} onChange={(e) => set("when", e.target.value)} style={{ width: "auto" }} /></div>
      {err ? <span style={{ fontSize: 12.5, color: "var(--danger)" }}>{err}</span> : null}
      <div><button className="ad-btn primary" disabled={!owner || busy} onClick={submit} title={owner ? "" : "需管理者帳號"}>{busy ? "建立中…" : "建立草稿送審"}</button></div>
    </section>
  );
}
const REEL_STATE = { draft: "待審核", approved: "已核准・等待發布", publishing: "發布中", published: "已發布", failed: "失敗", cancel_requested: "取消中", skipped: "略過" };
function HubReels({ list, flash }) {
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const owner = who === OWNER_EMAIL;
  useEffect(() => { (async () => {
    try { const d = await db.doc(REELS_SETTINGS_DOC).get(); setCfg(d.exists ? d.data() : {}); } catch { setCfg({}); }
  })(); }, []);
  const on = !(cfg && cfg.enabled === false);
  const toggle = async () => {
    setBusy(true);
    try {
      const next = { enabled: !on, updatedAt: new Date().toISOString(), updatedBy: who };
      await db.doc(REELS_SETTINGS_DOC).set(next);
      setCfg(next); flash(next.enabled ? "已開啟：FB 貼文核准後會自動產生 Reels 並直接發布" : "已關閉 Reels 自動產生");
    } catch (ex) { flash("設定失敗：" + errText(ex)); }
    setBusy(false);
  };
  const reels = list.filter((r) => (r.source && r.source.type === "reel") || (r.fb && r.fb.kind === "reel"))
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const count = (st) => reels.filter((r) => ((r.fb || {}).state || "draft") === st).length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <section style={{ ...card, padding: 18, display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, maxWidth: 640 }}>
          <h3 style={h2s}>Reels 發布平台</h3>
          <span style={muted}>每則要發 FB 的 PilotOne 貼文，排程器會自動產生一支直式 24 秒 Reels（開場鉤子＋圖卡＋追蹤呼籲，配樂為艾倫報報原創曲）。來源貼文核准後才產片，做好直接發布到 FB Reels，不再另外送審；手動新增的 Reels 仍需審核。</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 13, color: on ? "var(--success)" : "var(--text-3)", fontWeight: 700 }}>{cfg == null ? "讀取中…" : on ? "自動產生：開啟" : "自動產生：關閉"}</span>
          <button className="ad-btn ghost" disabled={!owner || busy || cfg == null} onClick={toggle} title={owner ? "" : "需管理者帳號"}>{on ? "關閉" : "開啟"}</button>
          <a className="ad-btn primary" href={PILOTONE.url + "#review"} style={{ textDecoration: "none" }}>到 PilotOne 審核</a>
        </div>
      </section>
      <HubReelManual owner={owner} flash={flash} />
      <section style={{ ...card, padding: 18, display: "flex", gap: 22, flexWrap: "wrap" }}>
        {[["待審核", count("draft")], ["等待發布", count("approved") + count("publishing")], ["已發布", count("published")], ["失敗", count("failed")]].map(([k, v]) => (
          <div key={k} style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 12, color: "var(--text-3)" }}>{k}</span>
            <strong style={{ fontFamily: "var(--font-display)", fontSize: 24, color: "var(--text-1)" }}>{v}</strong></div>
        ))}
        <span style={{ ...muted, alignSelf: "flex-end" }}>近 {HUB_RECENT_DAYS} 天</span>
      </section>
      {!reels.length ? <div style={{ ...card, padding: 18, ...muted }}>還沒有 Reels。下一則 FB 貼文核准後約 6 分鐘內會自動產生並發布。</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>
          {reels.map((r) => {
            const fb = r.fb || {}, st = fb.state || "draft";
            return (
              <article key={r.id} style={{ ...card, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                {fb.videoUrl ? <video src={fb.videoUrl} poster={fb.coverUrl || undefined} controls playsInline preload="none"
                  style={{ width: "100%", aspectRatio: "9 / 16", borderRadius: 10, background: "#000" }} /> : null}
                <strong style={{ fontSize: 13.5, color: "var(--text-1)", lineHeight: 1.4 }}>{String(r.title || "").replace(/^［Reels］/, "")}</strong>
                <span style={{ fontSize: 12, color: st === "failed" ? "var(--danger)" : st === "published" ? "var(--success)" : "var(--text-2)" }}>{REEL_STATE[st] || st}{r.scheduledAt ? ` · ${tpMdHm(r.scheduledAt)}` : ""}</span>
                {fb.error ? <span style={{ fontSize: 11.5, color: "var(--danger)" }}>{fb.error}</span> : null}
                <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>配樂：{r.music ? r.music.title || r.music.id : "無"}{r.music && r.music.license === "original" ? "（原創）" : ""}</span>
                {fb.videoUrl ? <a href={fb.videoUrl} target="_blank" rel="noopener" download style={{ fontSize: 12, color: "var(--gold-300, #d4b26a)" }}>下載 MP4</a> : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* =====================================================================
   主元件：頂部分頁切換六個畫面，共用同一份 aurora_social_posts 資料
   ===================================================================== */
const HUB_VIEWS = [
  { id: "dash", label: "儀表板" }, { id: "calendar", label: "排程日曆" }, { id: "compose", label: "建立內容" },
  { id: "library", label: "內容庫" }, { id: "publish", label: "發布設定" }, { id: "reels", label: "Reels" }, { id: "platforms", label: "平台連線" }, { id: "ytp", label: "YouTube 轉錄" },
];

function ContentHubPanel() {
  const [view, setView] = useState(location.hash === "#publish" ? "publish" : "dash"); // #publish：審核頁與通知信直接連到發布設定
  const [meta, setMeta] = useState(null);
  const [ins, setIns] = useState(null); // aurora_social_meta/insights：成效同步摘要
  const [growth, setGrowth] = useState(null); // aurora_social_meta/growth：AI3A Agent 成長看板
  const [toast, setToast] = useState("");
  const [draft, setDraft] = useState(hubBlank);
  const [query, setQuery] = useState("");

  // 省 Firestore 讀取（2026-12-17）：預設只讀近 HUB_RECENT_DAYS 天有異動＋排程中，按「載入全部」才整包讀；資料來自本機快取＋增量同步（admin.jsx 的 useSocPosts）
  const [loadAll, setLoadAll] = useState(false);
  const { rows: list, syncing, syncErr: err, reload: syncPosts } = useSocPosts({ days: HUB_RECENT_DAYS, all: loadAll });
  const loadMeta = useCallback(async () => {
    const one = async (path, put, none) => { try { const m = await db.doc(path).get(); put(m.exists ? m.data() : none); } catch { put(none); } };
    await Promise.all([one(SOC_META_DOC, setMeta, {}), one("aurora_social_meta/insights", setIns, {}), one("aurora_social_meta/growth", setGrowth, null)]);
  }, []);
  useEffect(() => { loadMeta(); }, [loadMeta]);
  const load = useCallback(async () => { await Promise.all([syncPosts(), loadMeta()]); }, [syncPosts, loadMeta]);
  // 每日成效有新的一輪 → 清單同步完後在背景補抓，不擋畫面
  const insAt = ins && ins.lastRunAt;
  useEffect(() => { if (!syncing && insAt) socStore.syncStats(insAt).catch(() => {}); }, [syncing, insAt]);

  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 4200); };
  const live = (list || []).filter((r) => !hubArchived(r)); // 封存的內容只在內容庫「已封存」出現
  const openPost = (r) => {
    setDraft(hubFromPost(r)); setView("compose"); setToast("");
    // 畫面先用快取；伺服器上若已是新版（別處剛更新），換成最新內容再編修
    socStore.refreshOne(r.id).then((n) => { if (n && n.updatedAt !== r.updatedAt) setDraft((d) => (d.id === r.id && d.updatedAt === (r.updatedAt || "") ? hubFromPost(n) : d)); }).catch(() => {});
  };
  const newPost = () => { setDraft(hubBlank()); setView("compose"); setToast(""); };
  const go = (v) => { if (v === "compose") newPost(); else setView(v); };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>{PILOTONE.name} · 內容中控台</h2>
          <div style={{ color: "var(--text-3)", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>{SOC_COLL} · 一次製作 → 逐平台微調 → 排程發布（FB／IG／Threads 自動發布）</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="ad-btn ghost" onClick={load}>重新整理</button>
          <button className="ad-btn ghost" onClick={() => setLoadAll((v) => !v)} title={`預設只列最近 ${HUB_RECENT_DAYS} 天有異動與排程中的內容，以節省 Firestore 讀取`}>{loadAll ? `只看近 ${HUB_RECENT_DAYS} 天` : "載入全部"}</button>
          <button className="ad-btn primary" onClick={newPost}>＋ 建立內容</button>
        </div>
      </div>
      <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
        {HUB_VIEWS.map((v) => (
          <button key={v.id} role="tab" aria-selected={view === v.id} className={"ad-btn" + (view === v.id ? " primary" : " ghost")} style={{ padding: "8px 14px" }}
            onClick={() => (v.id === "compose" && view !== "compose" ? newPost() : setView(v.id))}>{v.label}</button>
        ))}
      </div>
      {err && <div style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{err}</div>}
      {toast && <div style={{ color: "var(--success)", fontSize: 13, marginBottom: 12 }}>{toast}</div>}
      <SocSyncNote syncing={syncing} hasRows={!!list} />
      {list == null ? <div style={{ color: "var(--text-3)" }}>載入中…</div>
        : view === "dash" ? <HubDashboard list={live} meta={meta} ins={ins} growth={growth} go={go} openPost={openPost} />
        : view === "calendar" ? <HubCalendar list={live} openPost={openPost} newPost={newPost} />
        : view === "compose" ? <HubComposer init={draft} reload={load} flash={flash} go={go} />
        : view === "library" ? <HubLibrary list={list} openPost={openPost} query={query} setQuery={setQuery} reload={load} />
        : view === "ytp" ? <HubYtProgress list={list} />
        : view === "publish" ? (window.DirectPublishPanel ? <window.DirectPublishPanel list={list} flash={flash} /> : <div style={muted}>請重新整理頁面以載入發布設定。</div>)
        : view === "reels" ? <HubReels list={live} flash={flash} />
        : <HubPlatforms list={live} meta={meta} reload={load} />}
    </div>
  );
}

const HUB_RECENT_DAYS = SOC_SYNC_DAYS; // 涵蓋儀表板／成效的近 30 天與排程日曆當月
window.ContentHubPanel = ContentHubPanel;
})();
