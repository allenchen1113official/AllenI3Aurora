/* =====================================================================
   PilotOne 直接發布（免人工核准）· 純邏輯（2026-12-31）
   ---------------------------------------------------------------------
   管理者在 PilotOne 中控台「發布設定」（admin/direct-publish.jsx）逐類別選「直接發布／人工核准」，
   寫入 Firestore aurora_social_meta/direct_publish：
     { enabled, direct: [類別代碼…], graceMinutes, notify, updatedAt, updatedBy }
   ingest-content.mjs 匯入排程素材時：類別設為直接發布、且品質檢查全過 → 直接核准交給排程器；
   任一項沒過 → 退回草稿走人工審核，原因寫在貼文 autoHold（後台與審核通知信都看得到）。

   安全預設：文件不存在、讀取失敗、總開關關閉、類別不在清單 → 一律人工核准。
   manifest 的 autoPublish 由產出端固定寫 false，不影響這裡：是否免審只看管理者在後台的設定；
   manifest 的 verified（產出端自我驗證通過）則必須為 true。
   ===================================================================== */
import { KNOWN_TOPICS, topicInfo } from "./ingest-core.mjs";

export const DIRECT_DOC = "aurora_social_meta/direct_publish";
export const DIRECT_BY = "auto:direct"; // review.by：後台與通知用來辨識「免審直發」的貼文

/* 類別代碼：固定主題用主題代碼；主題家族（pn-xxx、yt-xxx…）整個家族共用一個開關 */
export function directKeyOf(topic) {
  if (Object.hasOwn(KNOWN_TOPICS, topic)) return topic;
  const info = topicInfo(topic);
  return (info && info.family) || null;
}

export const GRACE_CHOICES = [0, 10, 30]; // 分鐘；緩衝期滿前排程器完全不送（core.mjs planPost），後台可直接撤回

export function normalizeDirect(d) {
  const o = d && typeof d === "object" ? d : {};
  return {
    enabled: o.enabled === true,
    direct: Array.isArray(o.direct) ? o.direct.filter((x) => typeof x === "string") : [],
    graceMinutes: GRACE_CHOICES.includes(o.graceMinutes) ? o.graceMinutes : 0,
    notify: o.notify !== false,
  };
}
export function isDirect(settings, topic) {
  const s = normalizeDirect(settings), key = directKeyOf(topic);
  return !!key && s.enabled && s.direct.includes(key);
}

/* ---------- 品質檢查 ---------- */
export const MAX_AGE_MS = 6 * 3600 * 1000;       // 素材產出超過 6 小時才送到（例：Drive 停止同步）→ 可能已過時，改人工
export const FUTURE_SLACK_MS = 30 * 60 * 1000;
/* 這些類別的每一版文案都要有投資免責聲明（平常產出就有；缺了代表文案不完整） */
export const NEED_DISCLAIMER = ["txf-flash", "tsm-prebrief", "noon", "heatmap", "stockradar", "tw-whale-weekly", "dailypick", "industryflow", "revenue3up", "ma-breakout", "stock", "fin"];
const CH_NAME = { fb: "FB", ig: "IG", th: "Threads", pc: "Podcast" };
const BROKEN_TEXT = /\bundefined\b|\bNaN\b|\[object |\{\{|\}\}|\$\{|\uFFFD|\bTODO\b|\bTBD\b|待補/;
const INVISIBLE = /[\u200B\u2060\uFEFF]/;
/* 圖檔殘留的 AI 產製標記（C2PA／JUMBF、IPTC 數位來源）。PNG 轉 JPEG 時中繼資料已移除，主要防原樣複製的 JPEG */
const AI_MARKS = [["c2pa", "C2PA"], ["trainedAlgorithmicMedia", "AI 數位來源標記"]];
export function aiMarksIn(buf) {
  const b = Buffer.from(buf);
  return AI_MARKS.filter(([k]) => b.includes(k)).map(([, label]) => label);
}

/*
 * 回傳沒過的原因（空陣列＝可直接發布）。
 *   m         manifest
 *   channels  validateManifest 的 channels
 *   images    { [檔名]: { width, height, marks: [] } }：轉檔後的成品；讀不到就不給，會視為沒過
 *   existing  既有貼文（重產時）
 */
export function directIssues({ m, channels, images = {}, existing = null, now = Date.now() }) {
  const out = [];
  if (!m || m.verified !== true) out.push("素材未標記為已驗證（verified）");
  const at = Date.parse((m && m.producedAt) || "");
  if (!Number.isFinite(at)) out.push("缺少產出時間（producedAt）");
  else if (now - at > MAX_AGE_MS) out.push(`素材產出已超過 ${MAX_AGE_MS / 3600000} 小時，內容可能過時`);
  else if (at - now > FUTURE_SLACK_MS) out.push("產出時間在未來，請確認素材日期");
  if (existing && existing.queueState === "rejected") out.push("這一則先前已被退回，重產版本需要你再看過");
  if (existing && existing.hub && existing.hub.archived) out.push("這一則先前已封存");
  const need = NEED_DISCLAIMER.includes(directKeyOf(m && m.topic));
  for (const [ch, c] of Object.entries(channels || {})) {
    const cap = String(c.caption || ""), name = CH_NAME[ch] || ch;
    const bad = cap.match(BROKEN_TEXT);
    if (bad) out.push(`${name} 文案含未完成的內容「${bad[0].trim()}」`);
    if (INVISIBLE.test(cap)) out.push(`${name} 文案含隱形字元`);
    if (need && !/投資建議|買賣建議/.test(cap)) out.push(`${name} 文案缺少投資免責聲明`);
    if (ch === "pc") continue;
    if (!c.images.length) out.push(`${name} 沒有圖卡`);
    for (const img of c.images) {
      const i = images[img];
      if (!i || !(i.width > 0) || !(i.height > 0)) { out.push(`${name} 圖卡無法讀取：${img}`); continue; }
      if (Math.min(i.width, i.height) < 320) out.push(`${name} 圖卡尺寸過小（${i.width}×${i.height}）：${img}`);
      const r = i.width / i.height;
      if (ch === "ig" && (r < 0.795 || r > 1.915)) out.push(`IG 圖卡比例超出 4:5～1.91:1（${i.width}×${i.height}）：${img}`);
      if (i.marks && i.marks.length) out.push(`${name} 圖卡仍有 AI 標記（${i.marks.join("、")}）：${img}`);
    }
  }
  return [...new Set(out)];
}

/* 核准後的發布時間（緩衝期內可在後台撤回） */
export const directScheduledAt = (settings, now = Date.now()) => new Date(now + normalizeDirect(settings).graceMinutes * 60000).toISOString();
