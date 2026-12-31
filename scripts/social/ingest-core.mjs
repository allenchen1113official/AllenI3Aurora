/* =====================================================================
   Claude 排程素材匯入 · 純邏輯（與 Firestore／git／檔案系統解耦）
   ---------------------------------------------------------------------
   Claude 排程任務把當日成品推到 repo 的 content 分支：
     content/<topic>/<YYYYMMDD>/manifest.json ＋ fb.txt／ig.txt／threads.txt ＋ 圖卡
   ingest-content.mjs（social-publish.yml 每 10 分鐘先執行）讀這些素材，
   轉成 PilotOne 佇列 aurora_social_posts 的一筆貼文：
     - 一般主題 → 草稿（queueState=draft），等 Allen 在「PilotOne 審核」核准
     - 管理者在中控台「發布設定」設為直接發布的類別 → 品質檢查全過就直接核准（direct-core.mjs，2026-12-31）
     - 允許自動發布的主題（SOCIAL_AUTO_TOPICS，預設無＝全部人工審核）且
       manifest.autoPublish && manifest.verified → 直接核准、立即發布
   文件 id 固定 cs_<topic>_<YYYYMMDD>：同一天同主題只會有一筆，重跑不重複。
   ===================================================================== */

export const KNOWN_TOPICS = {
  "txf-flash": { label: "台股台指期快訊", category: "理財" },
  "tsm-prebrief": { label: "台股盤前速報", category: "理財" },
  daily: { label: "艾倫極光日報", category: "生活" },
  noon: { label: "艾倫極光午報", category: "AI 應用" },
  heatmap: { label: "台股熱力圖．上市／上櫃", category: "理財" },
  stockradar: { label: "台股選股雷達", category: "理財" },
  "tw-whale-weekly": { label: "台股大戶籌碼週報", category: "理財" },
  dailypick: { label: "極光日報・每日來一股", category: "理財" },
  industryflow: { label: "極光日報・產業資金動能", category: "理財" },
  revenue3up: { label: "極光月報・營收三升選股", category: "理財" },
  "ma-breakout": { label: "台股均線多頭突破", category: "理財" },
  weekly: { label: "艾倫極光週報", category: "生活" },
  monthly: { label: "艾倫極光月報", category: "生活" },
};
/* 主題家族：一個主題代碼對應多檔個股（同一天可各有一筆貼文）。
   stock-<代號> ＝ 台股個股交易診斷（StockAdvisor tw-stock-diagnosis-card skill，不定時手動觸發的 Claude 排程產出）。
   不放進 KNOWN_TOPICS（那是固定主題清單，與 Drive 橋接 DRIVE_PATHS 一一對應）；個股素材直接推 content 分支。 */
export const TOPIC_FAMILIES = [
  { re: /^stock-(\d{4,6}[A-Z]?)$/, info: (m) => ({ label: `個股交易診斷 ${m[1]}`, category: "理財", family: "stock" }) },
  // yt-<影片ID> ＝ 常看 YouTube 重點筆記（每支影片一筆；Drive notes/youtube/<YYYYMMDD>/pilotone/<影片ID>/，見 drive-bridge-core DRIVE_FAMILIES）
  { re: /^yt-([A-Za-z0-9_-]{6,20})$/, info: (m) => ({ label: `常看 YouTube 重點筆記 ${m[1]}`, category: "AI 應用", family: "yt" }) },
  // pc-<子代碼> ＝ 自有 Podcast 節目單集（Drive podcast/episodes/<YYYYMMDD>/pilotone/<子代碼>/，見 drive-bridge-core DRIVE_FAMILIES.pc）
  { re: /^pc-([A-Za-z0-9_-]{2,40})$/, info: (m) => ({ label: `Podcast 單集 ${m[1]}`, category: "AI 應用", family: "pc" }) },
  // pn-<節目代碼>-<YYYYMMDD> ＝ 常聽 Podcast 重點筆記（他人節目每集一筆；Drive notes/podcast/<YYYYMMDD>/pilotone/<集數ID>/，見 DRIVE_FAMILIES.pn）
  { re: /^pn-([a-z0-9][a-z0-9-]{1,30}-\d{8})$/, info: (m) => ({ label: `常聽 Podcast 重點筆記 ${m[1]}`, category: "理財", family: "pn" }) },
  // fin-<子代碼> ＝ 理財專題（不定時、一次性的多檔評估或主題文，例如 fin-defensive「台股防禦股健檢」）；直接推 content 分支，不走 Drive 橋接，一律人工審核
  { re: /^fin-([a-z0-9][a-z0-9-]{1,40})$/, info: (m) => ({ label: `理財專題 ${m[1]}`, category: "理財", family: "fin" }) },
  // book-<子代碼> ＝ 啟發之光・讀書筆記（待讀清單成品頁的社群宣傳，例如 book-atomic-habits「原子習慣 × 艾倫實踐筆記」）；直接推 content 分支，一律人工審核
  { re: /^book-([a-z0-9][a-z0-9-]{1,40})$/, info: (m) => ({ label: `讀書筆記 ${m[1]}`, category: "生活", family: "book" }) },
];
export function topicInfo(topic) {
  if (KNOWN_TOPICS[topic]) return KNOWN_TOPICS[topic];
  for (const f of TOPIC_FAMILIES) { const m = String(topic || "").match(f.re); if (m) return f.info(m); }
  return null;
}
// 2026-11-18 Allen 決定：所有主題（含台指期快訊）一律經 PilotOne 人工審核；要開放自動發布請設 Repo Variable SOCIAL_AUTO_TOPICS
export const DEFAULT_AUTO_TOPICS = [];
export const LIMITS = { ig: 2200, th: 500, igHashtags: 30, maxImages: { fb: 10, ig: 10, th: 20 } };
export const CHANNEL_FILES = { fb: "fb.txt", ig: "ig.txt", th: "threads.txt", pc: "podcast.txt" };
const MANIFEST_CH = { fb: "fb", ig: "ig", threads: "th", podcast: "pc" }; // manifest.platforms 的 key → PilotOne 頻道
const AUDIO_RE = /\.(mp3|m4a|mp4|aac|wav)$/i;
export const DRIVE_STUB = ".drive.json"; // Drive 橋接對音檔只寫指標檔（drive-bridge-core 同名常數）
const EP_TYPES = ["full", "trailer", "bonus"];
const IMG_RE = /\.(png|jpe?g)$/i;

export const docIdOf = (topic, ymd) => `cs_${topic}_${ymd}`;

/* 台北日期：today 與 yesterday（YYYYMMDD、YYYY-MM-DD、YYYY/MM/DD） */
export function taipeiDays(now = Date.now(), back = 1) {
  const out = [];
  for (let i = 0; i <= back; i++) {
    const d = new Date(now + 8 * 3600 * 1000 - i * 86400 * 1000);
    const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, "0"), dd = String(d.getUTCDate()).padStart(2, "0");
    out.push({ ymd: `${y}${m}${dd}`, dash: `${y}-${m}-${dd}`, slash: `${y}/${m}/${dd}` });
  }
  return out;
}

const countHashtags = (t) => (String(t).match(/(^|\s)#[^\s#]+/g) || []).length;
const len = (t) => [...String(t || "")].length;

/*
 * 驗證一份 manifest。
 *   m        manifest 物件
 *   folder   { topic, ymd }（由資料夾路徑得出，manifest 內容須與之相符）
 *   files    { has(name) → bool, text(name) → string }（資料夾內檔案存取）
 * 回傳 { ok, errors[], channels: { fb|ig|th: { caption, images[] } } }
 */
export function validateManifest(m, folder, files) {
  const errors = [];
  const channels = {};
  if (!m || typeof m !== "object") return { ok: false, errors: ["manifest.json 不是有效的 JSON 物件"], channels };
  if (m.version !== 1) errors.push(`version 應為 1（目前 ${m.version}）`);
  if (m.topic !== folder.topic) errors.push(`topic「${m.topic}」與資料夾「${folder.topic}」不符`);
  if (!topicInfo(folder.topic)) errors.push(`未知的主題代碼「${folder.topic}」`);
  const dash = `${folder.ymd.slice(0, 4)}-${folder.ymd.slice(4, 6)}-${folder.ymd.slice(6, 8)}`;
  const slash = dash.replace(/-/g, "/");
  if (m.date !== dash) errors.push(`date「${m.date}」與資料夾日期 ${dash} 不符`);
  if (!String(m.title || "").trim()) errors.push("缺少 title");
  if (m.link != null && m.link !== "" && !/^https:\/\//i.test(String(m.link))) errors.push(`link 需為 https:// 網址（目前「${m.link}」）`);
  const plats = m.platforms && typeof m.platforms === "object" ? m.platforms : {};
  const keys = Object.keys(plats);
  if (!keys.length) errors.push("platforms 沒有任何平台");
  for (const k of keys) {
    const ch = MANIFEST_CH[k];
    if (!ch) { errors.push(`不支援的平台「${k}」（只接受 fb、ig、threads、podcast）`); continue; }
    const p = plats[k] || {};
    const capName = p.caption || CHANNEL_FILES[ch];
    let caption = "";
    if (!files.has(capName)) errors.push(`${k}：找不到文案檔 ${capName}`);
    else caption = String(files.text(capName) || "").replace(/\r\n/g, "\n").trim();
    if (files.has(capName) && !caption) errors.push(`${k}：文案檔 ${capName} 是空的`);
    if (ch === "pc") { channels.pc = podcastChannel(k, p, caption, m, files, errors); continue; }
    if (caption && !caption.includes(slash)) errors.push(`${k}：文案未包含當日日期 ${slash}`);
    if (ch === "ig" && len(caption) > LIMITS.ig) errors.push(`ig：文案 ${len(caption)} 字元，超過 ${LIMITS.ig}`);
    if (ch === "ig" && countHashtags(caption) > LIMITS.igHashtags) errors.push(`ig：hashtag ${countHashtags(caption)} 個，超過 ${LIMITS.igHashtags}`);
    if (ch === "th" && len(caption) > LIMITS.th) errors.push(`threads：文案 ${len(caption)} 字元，超過 ${LIMITS.th}`);
    const images = Array.isArray(p.images) ? p.images.map(String) : [];
    for (const img of images) {
      if (!IMG_RE.test(img)) errors.push(`${k}：圖片 ${img} 不是 PNG／JPEG`);
      else if (!files.has(img)) errors.push(`${k}：找不到圖片 ${img}`);
    }
    if (ch === "ig" && !images.length) errors.push("ig：Instagram 貼文必須有圖片");
    if (images.length > LIMITS.maxImages[ch]) errors.push(`${k}：圖片 ${images.length} 張，超過 ${LIMITS.maxImages[ch]} 張`);
    channels[ch] = { caption, images };
  }
  return { ok: errors.length === 0, errors, channels };
}

/* Podcast（platforms.podcast）：show notes＋音檔（直接放檔，或 Drive 橋接的 <音檔>.drive.json 指標）。
   不要求文案含日期（集數標題另給）；集數長度可由 duration（秒）指定，否則排程器自動解析。 */
function podcastChannel(k, p, caption, m, files, errors) {
  const audio = String(p.audio || "");
  let stub = null;
  if (!audio) errors.push(`${k}：缺少 audio（音檔檔名，MP3／M4A）`);
  else if (!AUDIO_RE.test(audio)) errors.push(`${k}：音檔 ${audio} 不是 MP3／M4A／AAC／WAV`);
  else if (files.has(audio + DRIVE_STUB)) {
    try { stub = JSON.parse(files.text(audio + DRIVE_STUB)); } catch { stub = null; }
    if (!stub || !stub.id) errors.push(`${k}：音檔指標 ${audio}${DRIVE_STUB} 無效`);
  } else if (!files.has(audio)) errors.push(`${k}：找不到音檔 ${audio}`);
  const title = String(p.title || m.title || "").trim();
  if ([...title].length > 255) errors.push(`${k}：集數標題超過 255 字`);
  const duration = p.duration == null || p.duration === "" ? null : Number(p.duration);
  if (duration != null && !(duration > 0)) errors.push(`${k}：duration 需為正數秒數`);
  const episodeType = p.episodeType || "full";
  if (!EP_TYPES.includes(episodeType)) errors.push(`${k}：episodeType 只接受 ${EP_TYPES.join("／")}`);
  return { caption, images: [], audio, stub, title, duration, explicit: p.explicit === true, episodeType };
}

/* 是否可自動發布：主題在白名單，且 manifest 宣告 autoPublish 與 verified 皆為 true */
export function isAutoPublish(m, autoTopics = DEFAULT_AUTO_TOPICS) {
  return !!(m && autoTopics.includes(m.topic) && m.autoPublish === true && m.verified === true);
}

/*
 * 組出 aurora_social_posts 文件（欄位與後台「建立內容」相同，另加頻道 imageUrls）。
 *   urlOf(file) → 該圖片已轉 JPEG 的公開 https 網址
 *   auto        → 免審直接核准；scheduledAt（預設立即）、by（review.by）、notify（發布後寄結果通知）
 *   hold        → 原本設定直接發布、但品質檢查沒過而改送人工審核的原因（direct-core.mjs）
 */
export function buildPost(m, folder, channels, { urlOf, rawOf = () => "", auto, nowIso, scheduledAt, by = "auto:claude-schedule", notify = false, hold = [] }) {
  const t = topicInfo(folder.topic) || { category: "生活" };
  const ch = (id) => {
    const c = channels[id];
    const base = { enabled: !!c, caption: c ? c.caption : "", state: c ? (auto ? "approved" : "draft") : "draft", attempts: 0, error: null,
      imageUrls: c ? c.images.map(urlOf) : [] };
    if (id === "fb") Object.assign(base, { link: String(m.link || "").trim(), postId: null });   // manifest.link：FB 文末連結（如網站筆記頁）
    else Object.assign(base, { containerId: null });
    return base;
  };
  const fb = ch("fb"), ig = ch("ig"), th = ch("th");
  const p = channels.pc;
  const pc = { enabled: !!p, caption: p ? p.caption : "", state: p ? (auto ? "approved" : "draft") : "draft", attempts: 0, error: null,
    ...(p ? { title: p.title, audioName: p.audio, audioDriveId: p.stub ? p.stub.id : "", audioUrl: p.stub ? "" : rawOf(p.audio),
      duration: p.duration, explicit: p.explicit, episodeType: p.episodeType, link: String(m.link || "").trim() } : {}) };
  const first = fb.imageUrls[0] || ig.imageUrls[0] || th.imageUrls[0] || "";
  return {
    title: String(m.title).trim(),
    imageUrl: first,
    note: `Claude 排程素材匯入：${t.label || folder.topic} ${m.date}`,
    scheduledAt: auto ? scheduledAt || nowIso : "",
    queueState: auto ? "pending" : "draft",
    source: { type: "claude-schedule", topic: folder.topic, date: m.date, producedBy: m.producedBy || null, producedAt: m.producedAt || null,
      manifestPath: `content/${folder.topic}/${folder.ymd}/manifest.json`, autoPublish: !!auto, notify: !!(auto && notify) },
    autoHold: auto ? [] : hold,
    fb, ig, th, pc,
    yt: { enabled: false, caption: "", state: "draft", attempts: 0, error: null, videoId: null },
    lock: { by: null, at: null },
    review: auto ? { approvedAt: nowIso, by } : { approvedAt: null, by: null },
    // 後台「建立內容」編輯器讀 hub：主稿＝FB 文案，IG／Threads 以逐平台覆寫保留原文，避免編修時被主稿蓋掉
    hub: { stage: "review", body: fb.caption, hashtags: "", category: t.category,
      platforms: { fb: !!channels.fb, ig: !!channels.ig, th: !!channels.th, yt: false, pc: !!p },
      variants: { fb: "", ig: ig.caption, th: th.caption, yt: "", pc: pc.caption } },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/* 既有文件的處理方式：create／update／skip（附原因） */
const UNTOUCHED = ["draft", "failed", undefined, null, ""];
/* prior＝ops/ingest_log 裡這個 id 上一次的匯入結果：文件不在、但同一份素材（producedAt 相同）先前已匯入過，
   代表管理者在後台刪除了它——不重建，否則今天／昨天的貼文刪除後下一輪（約 6 分鐘）又會冒出來。
   素材重產（producedAt 改變）才會重新匯入。 */
export const DELETED_REASON = "後台已刪除，不重建（素材重產後才會重新匯入）";
export function planIngest(existing, m, prior) {
  if (!existing) {
    const seen = prior && ["created", "updated"].includes(prior.status) || (prior && prior.status === "skipped" && prior.reason === DELETED_REASON);
    if (seen && prior.producedAt && m && m.producedAt && prior.producedAt === m.producedAt) return { action: "skip", reason: DELETED_REASON };
    return { action: "create" };
  }
  const src = existing.source || {};
  if (src.type !== "claude-schedule") return { action: "skip", reason: "同 id 文件不是 Claude 排程素材，不覆蓋" };
  if (src.producedAt && m.producedAt && src.producedAt === m.producedAt) return { action: "skip", reason: "素材未變更" };
  const busy = ["fb", "ig", "th", "pc"].some((c) => existing[c] && existing[c].enabled && !UNTOUCHED.includes(existing[c].state));
  if (busy) return { action: "skip", reason: "已核准、發布中或已發布，不覆蓋（如需改稿請在後台處理）" };
  return { action: "update" };
}

/* 匯入紀錄中每筆貼文的狀態摘要（給 AllenI3Aurora Agent 讀） */
export function postSummary(id, d) {
  const ch = (c) => {
    const x = d && d[c];
    if (!x || !x.enabled) return null;
    const url = x.permalink || (c === "fb" && x.postId ? `https://www.facebook.com/${x.postId}` : null) || (c === "pc" && x.url) || null;
    return { state: x.state || "draft", url, error: x.error || null };
  };
  return { id, topic: d && d.source ? d.source.topic : null, queueState: d ? d.queueState : null, fb: ch("fb"), ig: ch("ig"), th: ch("th"), ...(d && d.pc && d.pc.enabled ? { pc: ch("pc") } : {}) };
}
