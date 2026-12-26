/* =====================================================================
   PilotOne Reels 發布平台 · 純邏輯（AI3A Agent，2026-12-20）
   ---------------------------------------------------------------------
   每一則要發到 FB 的 PilotOne 貼文，自動產生一支直式 24 秒 Reels（含原創／授權配樂），
   另建一筆 aurora_social_posts/reel_<來源貼文id>（只開 FB 頻道、fb.kind＝'reel'）送審，
   核准後由排程器以 FB Reels API 發布。實際下載／產片／推檔／寫入在 reels-build.mjs。
   ===================================================================== */
import { topicInfo } from "./ingest-core.mjs";

export const REEL_PREFIX = "reel_";
export const REEL_WINDOW_MS = 72 * 3600 * 1000;   // 只替最近 72 小時建立的貼文產生 Reels
export const REEL_MAX_PER_RUN = 3;                // 每輪最多產 3 支（每支約 15 秒），避免拖慢發文輪詢
export const SETTINGS_DOC = "aurora_social_meta/reels_settings";
export const LEDGER_DOC = "aurora_social_meta/reels_build";
export const OVERLAP_MS = 15 * 60 * 1000;

const ms = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : NaN; };
export const reelIdOf = (srcId) => REEL_PREFIX + String(srcId).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120);
export const isReelPost = (id, p) => String(id).startsWith(REEL_PREFIX) || (p && p.source && p.source.type === "reel") || (p && p.fb && p.fb.kind === "reel");

/* 增量掃描起點：上次掃描點往前 15 分鐘，最多回溯 72 小時 */
export function scanSince(ledger, now = Date.now()) {
  const floor = now - REEL_WINDOW_MS;
  const at = ms(ledger && ledger.scanAt);
  if (!Number.isFinite(at) || at > now) return new Date(floor).toISOString();
  return new Date(Math.max(floor, at - OVERLAP_MS)).toISOString();
}

/* 自動產生開關：文件不存在或沒寫 enabled＝開啟 */
export const reelsEnabled = (settings) => !(settings && settings.enabled === false);

/* FB 頻道要發的圖（與 core.mjs imagesFor 同順序）；只收 https 網址（p1up: 佔位未託管前不產片） */
export function fbImages(post) {
  const c = (post && post.fb) || {};
  const pick = Array.isArray(c.imageUrls) && c.imageUrls.length ? c.imageUrls
    : Array.isArray(post.imageUrls) && post.imageUrls.length ? post.imageUrls
    : post.imageUrl ? [post.imageUrl] : [];
  return pick.map((u) => String(u || "").trim()).filter(Boolean);
}

/* 這筆貼文要不要產 Reels？要 → null；不要 → 原因字串（日誌用） */
export function skipReason(id, post, now = Date.now()) {
  if (!post) return "無資料";
  if (isReelPost(id, post)) return "本身是 Reels";
  if (post.reel && post.reel.id) return "已產生";
  const fb = post.fb || {};
  if (!fb.enabled) return "未發 FB";
  const hub = post.hub || {};
  if (hub.archived) return "已封存";
  const type = (post.source && post.source.type) || "manual";
  if ((type === "hub" || type === "copy") && hub.stage === "draft") return "中控台草稿未送審";
  if (!["draft", "pending"].includes(post.queueState)) return "非待審／排程中";
  if (["published", "failed", "skipped"].includes(fb.state)) return "FB 已結案";
  const created = ms(post.createdAt);
  if (Number.isFinite(created) && now - created > REEL_WINDOW_MS) return "超過 72 小時";
  const imgs = fbImages(post);
  if (imgs.some((u) => u.startsWith("p1up:"))) return "上傳圖尚未託管";
  if (!imgs.length && !String(post.title || fb.caption || "").trim()) return "沒有圖也沒有文字";
  return null;
}

/* 開場鉤子：標題（或 FB 文案第一行）以「：」切成大字＋副標，去掉品牌與 hashtag */
export function reelText(post) {
  const fb = post.fb || {};
  const first = String(fb.caption || "").split(/\n/).map((s) => s.trim()).find((s) => s && !s.startsWith("#")) || "";
  let t = String(post.title || "").trim() || first;
  t = t.replace(/[#＃]\S+/g, "").replace(/\s+/g, " ").trim();
  let hook = t, sub = "";
  const m = /^(.{4,40}?)[：:｜|](.+)$/.exec(t);
  if (m) { hook = m[1].trim(); sub = m[2].trim(); }
  if (hook.length > 40) hook = hook.slice(0, 39) + "…";
  if (sub.length > 34) sub = sub.slice(0, 33) + "…";
  const date = post.source && post.source.date ? String(post.source.date).replace(/^(\d{4})-?(\d{2})-?(\d{2})$/, "$1/$2/$3") : "";
  if (date && !sub.includes(date)) sub = sub ? `${sub}｜${date}` : date;
  const topic = post.source && post.source.topic;
  const info = topic ? topicInfo(topic) : null;
  const kicker = (info && info.label) || (post.source && post.source.type === "issue" ? "艾倫極光報報" : "艾倫報報精選");
  return { hook: hook || "艾倫報報", sub, kicker };
}

/* Reels 說明文字：沿用 FB 文案（Reels 說明上限約 2,200 字），結尾補追蹤呼籲 */
export function reelCaption(post) {
  const base = String((post.fb && post.fb.caption) || post.title || "").trim();
  const tail = "🎬 追蹤「艾倫報報」，每個交易日一起看懂台股。";
  const body = base.includes("追蹤「艾倫報報」") ? base : [base, tail].filter(Boolean).join("\n\n");
  return body.length > 2200 ? body.slice(0, 2199) + "…" : body;
}

/* 建立 Reels 貼文文件（只開 FB 頻道；排程時間與來源同步，審核時可改） */
export function buildReelPost(srcId, src, { videoUrl, coverUrl, track, nowIso }) {
  const title = `［Reels］${String(src.title || reelText(src).hook).trim()}`.slice(0, 120);
  const caption = reelCaption(src);
  const off = (extra = {}) => ({ enabled: false, caption: "", state: "draft", attempts: 0, error: null, ...extra });
  return {
    title,
    imageUrl: coverUrl || "",
    note: `AI3A Agent 自動產生：來源貼文 ${srcId}（直式 24 秒，配樂「${(track && track.title) || "無"}」）`,
    scheduledAt: src.scheduledAt || "",
    queueState: "draft",
    source: { type: "reel", srcId, topic: (src.source && src.source.topic) || null, date: (src.source && src.source.date) || null },
    fb: { enabled: true, kind: "reel", caption, videoUrl, coverUrl: coverUrl || "", state: "draft", attempts: 0, error: null, postId: null, link: "", imageUrls: [] },
    ig: off({ containerId: null }), th: off({ containerId: null }),
    yt: off({ videoId: null }),
    music: track ? { id: track.id || null, title: track.title || null, license: track.license || null, credit: track.credit || null } : null,
    lock: { by: null, at: null },
    review: { approvedAt: null, by: null },
    hub: { stage: "review", body: caption, hashtags: "", category: (src.hub && src.hub.category) || "理財",
      platforms: { fb: true, ig: false, th: false, yt: false, pc: false }, variants: { fb: "", ig: "", th: "", yt: "", pc: "" } },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/* content 分支存放路徑：content/_reels/<台北YYYYMMDD>/<reelId>.mp4（與 .jpg 封面） */
export function reelPaths(reelId, now = Date.now()) {
  const ymd = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
  const base = `content/_reels/${ymd}/${reelId}`;
  return { video: `${base}.mp4`, cover: `${base}.jpg` };
}
export const rawUrl = (repo, sha, path) => `https://raw.githubusercontent.com/${repo}/${sha}/${path}`;

/* =====================================================================
   手動 Reels 送審包（2026-12-23）：已做好的直式 MP4，不必登入中控台也能送審。
   在 content 分支放 content/_manual_reels/<id>.json：
     { "id": "intro-ai3a", "title": "…", "caption": "…", "videoUrl": "https://…mp4", "coverUrl": "https://…jpg", "scheduledAt": "" }
   排程器每輪（manual-reels.mjs）把還沒標 done 的送審包建成 aurora_social_posts/reel_manual_<id> 草稿，
   建好後在送審包寫回 done／postId 並推回 content 分支：之後不再讀 Firestore，後台刪掉也不會重建。
   ===================================================================== */
export const MANUAL_REEL_DIR = "content/_manual_reels";
export const manualReelIdOf = (id) => REEL_PREFIX + "manual_" + String(id).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100);

/* 送審包檢查：可建 → null；不可建 → 原因字串 */
export function manualReelError(m) {
  if (!m || typeof m !== "object") return "不是 JSON 物件";
  if (!/^[A-Za-z0-9_-]{2,60}$/.test(String(m.id || ""))) return "id 需為 2～60 個英數、底線或連字號";
  if (!String(m.title || "").trim()) return "缺少 title";
  if (!String(m.caption || "").trim()) return "缺少 caption";
  if (!/^https:\/\/\S+\.mp4(\?\S*)?$/i.test(String(m.videoUrl || "").trim())) return "videoUrl 需為 https 開頭的 .mp4";
  if (m.coverUrl && !/^https:\/\/\S+$/i.test(String(m.coverUrl).trim())) return "coverUrl 需為 https 開頭";
  if (m.scheduledAt && !Number.isFinite(Date.parse(m.scheduledAt))) return "scheduledAt 不是有效時間";
  return null;
}

/* 欄位比照 buildReelPost（fb.kind＝reel、只開 FB），中控台「手動新增 Reels 送審」表單建出的文件也是同一形狀 */
export function buildManualReelPost(m, nowIso) {
  const caption = String(m.caption).trim().slice(0, 2200);
  const videoUrl = String(m.videoUrl).trim(), coverUrl = String(m.coverUrl || "").trim();
  const off = (extra = {}) => ({ enabled: false, caption: "", state: "draft", attempts: 0, error: null, ...extra });
  return {
    title: ("［Reels］" + String(m.title).trim()).slice(0, 120),
    imageUrl: coverUrl,
    note: `手動 Reels 送審包：${MANUAL_REEL_DIR}/${m.id}.json`,
    scheduledAt: m.scheduledAt ? new Date(Date.parse(m.scheduledAt)).toISOString() : "",
    queueState: "draft",
    source: { type: "reel", srcId: null, manual: true, manifest: `${MANUAL_REEL_DIR}/${m.id}.json` },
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
