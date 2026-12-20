/* =====================================================================
   PilotOne 審核通知（純邏輯）：找出「待審核、還沒通知過」的貼文，組出 Email 與 LINE 訊息。
   實際讀寫與寄送在 notify-review.mjs。

   2026-12-03 改版：通知改以 Firestore 佇列狀態為準（不再只看「本輪素材匯入結果」），
   所有送進 PilotOne 待審核的貼文都會通知——Claude 排程／Drive 送審包／GitHub Actions 管線
   （source.type＝claude-schedule）、中控台「建立內容」送交審核（hub）、電子報一鍵送審（issue）、
   Vlog 影片系列（vlog）、後台手動新增（manual）。寄送失敗下一輪重試，寄過的記在帳本不重寄。
   ===================================================================== */
import { topicInfo } from "./ingest-core.mjs";

export const REVIEW_URL = "https://allenchen1113official.github.io/AllenI3Aurora/admin/pilotone/#review";
const CH_LABEL = { fb: "FB", ig: "IG", th: "Threads", yt: "YouTube", pc: "Podcast" };
const CH_ORDER = ["fb", "ig", "th", "yt", "pc"];

/* 匯入結果 → 需要人工審核的項目（新建或重產、且非自動發布）。素材匯入的日誌用；通知本身改看佇列。 */
export function reviewItems(results) {
  return (results || []).filter((r) => r && (r.status === "created" || r.status === "updated") && !r.auto);
}

/* ---------- 佇列 → 待通知項目 ---------- */
export const NOTIFY_WINDOW_MS = 48 * 3600 * 1000;  // 只看最近 48 小時內有異動的貼文（控制 Firestore 讀取量）
export const SETTLE_MS = 3 * 60 * 1000;            // 後台人工建立的貼文：最後一次儲存滿 3 分鐘才通知（避免還在編修）
export const LEDGER_KEEP_MS = 14 * 24 * 3600 * 1000;
/* 增量掃描（2026-12-17，Firestore 免費額度每日 5 萬讀取）：每 6 分鐘一輪若都讀 48 小時內異動的貼文（約 30～40 筆），
   一天就近 9 千讀。改成只讀「上次掃描時點往前 15 分鐘」之後有異動的貼文；帳本 scanAt 至多每 30 分鐘推進一次（省寫入），
   有管道寄送失敗時不推進，下一輪仍掃得到、照舊重試。overlap 須大於 SETTLE_MS＋輪詢間隔。 */
export const NOTIFY_OVERLAP_MS = 15 * 60 * 1000;
export const SCAN_ADVANCE_MS = 30 * 60 * 1000;
const msOrNaN = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : NaN; };
export function scanSince(ledger, now = Date.now()) {
  const floor = now - NOTIFY_WINDOW_MS;
  const at = msOrNaN(ledger && ledger.scanAt);
  if (!Number.isFinite(at) || at > now) return new Date(floor).toISOString();
  return new Date(Math.max(floor, at - NOTIFY_OVERLAP_MS)).toISOString();
}
/** 本輪結束後要不要把 scanAt 推進到 now：沒有失敗、且距上次推進滿 SCAN_ADVANCE_MS（或從未推進）。 */
export function shouldAdvanceScan(ledger, now = Date.now(), { failed = false } = {}) {
  if (failed) return false;
  const at = msOrNaN(ledger && ledger.scanAt);
  return !Number.isFinite(at) || at > now || now - at >= SCAN_ADVANCE_MS;
}
const SOURCE_LABEL = { hub: "中控台建立內容", copy: "中控台建立內容", issue: "電子報送審", vlog: "Vlog 影片系列", manual: "手動新增貼文", composer: "新增社群貼文", reel: "Reels 影片（AI3A Agent 自動產生）" };

const taipeiYmd = (iso) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, "") : "";
};
const ms = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : 0; };

/* 一筆 aurora_social_posts → 通知項目；不需通知回傳 null。
   key＝這一版素材的識別：排程素材用 producedAt（重產會變 → 再通知一次並標「素材已重產」），其餘用 createdAt（每筆只通知一次）。 */
export function reviewItemOf(id, d, now = Date.now()) {
  if (!d || d.queueState !== "draft") return null;                       // 已核准／已發布／已退回都不通知
  const hub = d.hub || {};
  if (hub.archived) return null;
  const src = d.source || {};
  const type = src.type || "manual";
  if ((type === "hub" || type === "copy") && hub.stage === "draft") return null; // 中控台「儲存草稿」尚未送交審核
  const channels = CH_ORDER.filter((c) => d[c] && d[c].enabled && (!d[c].state || d[c].state === "draft"));
  if (!channels.length) return null;
  const title = String(d.title || "").trim();
  if (!title && !channels.some((c) => String(d[c].caption || "").trim())) return null; // 空白貼文
  const sched = type === "claude-schedule";
  if (!sched && now - ms(d.updatedAt || d.createdAt) < SETTLE_MS) return null;
  const info = sched ? topicInfo(src.topic) : null;
  return {
    id, title, channels,
    topic: sched ? src.topic : null,
    label: sched ? ((info && info.label) || src.topic || "排程素材") : (SOURCE_LABEL[type] || "PilotOne 貼文"),
    date: sched ? String(src.date || "").replace(/-/g, "") || taipeiYmd(d.createdAt) : taipeiYmd(d.createdAt || d.updatedAt),
    key: sched ? `p:${src.producedAt || d.createdAt || ""}` : `c:${d.createdAt || ""}`,
  };
}

/* 帳本 sent：{ [貼文id]: { key, email?: true, line?: true, at } }
   回傳每個管道還沒通知的項目；同一貼文帳本上是另一個 key＝素材重產（status "updated"）。 */
export function pendingNotices(posts, sent, { channels = ["email", "line"], now = Date.now() } = {}) {
  const out = Object.fromEntries(channels.map((c) => [c, []]));
  for (const p of posts || []) {
    const it = reviewItemOf(p.id, p.data, now);
    if (!it) continue;
    const led = (sent || {})[it.id];
    const same = led && led.key === it.key;
    const item = { ...it, status: led && !same ? "updated" : "created" };
    for (const c of channels) if (!(same && led[c])) out[c].push(item);
  }
  for (const c of channels) out[c].sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

/* 寄出後更新帳本；順手清掉 14 天前的紀錄 */
export function markSent(sent, items, channel, now = Date.now()) {
  const next = {};
  for (const [id, v] of Object.entries(sent || {})) if (v && now - ms(v.at) < LEDGER_KEEP_MS) next[id] = v;
  const at = new Date(now).toISOString();
  for (const it of items) {
    const prev = next[it.id] && next[it.id].key === it.key ? next[it.id] : { key: it.key };
    next[it.id] = { ...prev, [channel]: true, at };
  }
  return next;
}

/* 第一次啟用：現有待審貼文視為已通知過（舊機制已寄過），不重寄 */
export function seedLedger(posts, channels, now = Date.now()) {
  let sent = {};
  const items = (posts || []).map((p) => reviewItemOf(p.id, p.data, now + SETTLE_MS)).filter(Boolean);
  for (const c of channels) sent = markSent(sent, items, c, now);
  return sent;
}

/* ---------- 訊息 ---------- */
const slash = (ymd) => (/^\d{8}$/.test(ymd || "") ? `${ymd.slice(0, 4)}/${ymd.slice(4, 6)}/${ymd.slice(6, 8)}` : ymd || "");
const label = (r) => r.label || (topicInfo(r.topic) && topicInfo(r.topic).label) || r.topic || "PilotOne 貼文";
const chans = (r) => (Array.isArray(r.channels) && r.channels.length ? r.channels.map((c) => CH_LABEL[c] || c).join("＋") : "FB＋IG＋Threads");

export function buildReviewMessage(items, { url = REVIEW_URL } = {}) {
  if (!items.length) return null;
  const lines = items.map((r) => `・${label(r)} ${slash(r.date)}｜${chans(r)}${r.status === "updated" ? "（素材已重產）" : ""}${r.title ? `\n  ${r.title}` : ""}`);
  const head = `PilotOne 有 ${items.length} 則貼文待審核`;
  const text = `【${head}】\n${lines.join("\n")}\n\n請到 PilotOne 審核：核准後由官方 API 發布；未核准的貼文不會發出，也不會過期。\n${url}`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const rows = items.map((r) =>
    `<tr><td style="padding:8px 10px;border-bottom:1px solid #e5e5e5;font-weight:700;color:#12332B">${esc(label(r))}</td>` +
    `<td style="padding:8px 10px;border-bottom:1px solid #e5e5e5;color:#2F6152">${esc(slash(r.date))}</td>` +
    `<td style="padding:8px 10px;border-bottom:1px solid #e5e5e5;color:#2F6152">${esc(chans(r))}${r.status === "updated" ? "（重產）" : ""}</td>` +
    `<td style="padding:8px 10px;border-bottom:1px solid #e5e5e5;color:#12332B">${esc(r.title || "")}</td></tr>`).join("");
  // 發布目的地依本批貼文實際啟用的平台說明
  const used = new Set(items.flatMap((r) => (Array.isArray(r.channels) && r.channels.length ? r.channels : ["fb", "ig", "th"])));
  const DEST = { fb: "FB 粉專「艾倫報報」", ig: "Instagram", th: "Threads", yt: "YouTube", pc: "Podcast" };
  const dest = CH_ORDER.filter((c) => used.has(c)).map((c) => DEST[c]).join(" / ");
  const html =
    `<div style="font-family:Arial,'Noto Sans TC',sans-serif;background:#DEE7E2;padding:24px">` +
    `<div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">` +
    `<div style="font-size:12px;letter-spacing:.12em;color:#2F6152;font-weight:700">PILOTONE · 艾倫報報 ALLEN I³ AURORA</div>` +
    `<h2 style="margin:8px 0 16px;color:#12332B;font-size:20px">${esc(head)}</h2>` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>` +
    `<p style="color:#2F6152;font-size:13px;line-height:1.6;margin:16px 0">核准後由官方 API 發布到 ${esc(dest)}；未核准的貼文不會發出，也不會過期。</p>` +
    `<a href="${esc(url)}" style="display:inline-block;background:#12332B;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">前往 PilotOne 審核</a>` +
    `</div></div>`;
  return { subject: `［PilotOne 待審核］${items.map((r) => `${label(r)} ${slash(r.date)}`).join("、")}`.slice(0, 180), text, html };
}

/* LINE 文字訊息上限 5,000 字元 */
export const lineText = (msg) => (msg.text.length > 4900 ? msg.text.slice(0, 4890) + "…" : msg.text);
