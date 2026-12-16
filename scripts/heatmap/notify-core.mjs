/* =====================================================================
   台股熱力圖 · 完成通知信（純邏輯，無 I/O）——2026-12-16
   ---------------------------------------------------------------------
   「今日關注動態」更新（focus-update.yml）把 Drive 當日熱力圖接上前台
   data/heatmap.json 之後，寄一封艾倫報報品牌的完成通知給 Allen，取代
   Claude 排程預設的英文「scheduled task completed」信。

   寄送條件（shouldNotify）：
     - date＝台北今天（週末／休市日前台顯示的是前一交易日，不寄）
     - 上市、上櫃兩張 Drive 圖都已接上（Mac mini 還在上傳時先不寄，下一輪再看）
     - 當日還沒寄過（heatmap.json 的 notified.date；寄成功才寫入，失敗下一輪自動重試）
   ===================================================================== */
import { shell, esc, C, FONT, FONT_BODY, SITE } from "../mail/template.mjs";

export const HEATMAP_URL = SITE + "heatmap.html";
export const REVIEW_URL = SITE + "admin/pilotone/#review";
export const DRIVE_FOLDER_URL = "https://drive.google.com/drive/folders/1EPwjz8tbQ28lkE7u2QfE3fDTaiwsshLj";
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

/** 台北日期 "YYYY.MM.DD"（data/*.json 的 date 格式）。 */
export function taipeiDot(now = Date.now()) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, ".");
}
/** 台北時間 "HH:MM"。 */
export function taipeiHm(iso) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? new Date(t + 8 * 3600 * 1000).toISOString().slice(11, 16) : "";
}
/** "2026.12.16" → { md: "12/16", wd: "三", full: "2026/12/16（三）" } */
export function dateParts(dot) {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(String(dot || ""));
  if (!m) return { md: String(dot || ""), wd: "", full: String(dot || "") };
  const wd = WEEK[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  return { md: `${m[2]}/${m[3]}`, wd, full: `${m[1]}/${m[2]}/${m[3]}（${wd}）` };
}

/** 回傳 { ok, reason }，reason 供日誌說明為何略過。 */
export function shouldNotify(hm, now = Date.now()) {
  if (!hm || !hm.date) return { ok: false, reason: "heatmap.json 沒有 date" };
  const today = taipeiDot(now);
  if (hm.date !== today) return { ok: false, reason: `前台熱力圖日期 ${hm.date} 不是今天 ${today}` };
  if (!(hm.listed && hm.listed.drive) || !(hm.otc && hm.otc.drive)) return { ok: false, reason: "上市／上櫃圖卡尚未都接上（等下一輪）" };
  if (hm.notified && hm.notified.date === hm.date) return { ok: false, reason: `${hm.date} 已寄過完成通知` };
  return { ok: true, reason: "" };
}

/** 盤勢摘要：去掉社群文案的「完整熱力圖看這裡👇」等尾巴與多餘標點，截到 max 字。 */
export function cleanSummary(s, max = 150) {
  let t = String(s || "").replace(/\s+/g, " ").replace(/。，/g, "。").replace(/完整熱力圖看這裡.*$/, "").replace(/\s+$/, "").trim();
  if ([...t].length > max) t = [...t].slice(0, max).join("") + "…";
  return t;
}

const btn = (url, text, solid) =>
  `<a href="${esc(url)}" style="display:inline-block;background-color:${solid ? C.ctaSolid : C.wash};color:${solid ? C.onAccent : C.text1};border:1px solid ${solid ? C.ctaSolid : C.line};text-decoration:none;font-family:${FONT};font-weight:800;font-size:14px;padding:12px 20px;border-radius:12px;margin:0 8px 10px 0;">${esc(text)}</a>`;

const step = (n, title, sub) =>
  `<td valign="top" width="33%" style="padding:12px 10px;background-color:${C.wash};border:1px solid ${C.line};border-radius:12px;">` +
  `<div style="font-family:${FONT};font-size:12px;font-weight:800;color:${C.insight};">✓ STEP ${n}</div>` +
  `<div style="font-family:${FONT_BODY};font-size:14px;font-weight:700;color:${C.text1};margin-top:4px;">${esc(title)}</div>` +
  `<div style="font-family:${FONT_BODY};font-size:12px;color:${C.text4};margin-top:2px;">${esc(sub)}</div></td>`;

const card = (title, sub, img) =>
  `<div style="margin:0 0 16px;">` +
  `<div style="font-family:${FONT};font-size:14px;font-weight:800;color:${C.text1};margin-bottom:6px;">${esc(title)} <span style="font-weight:400;color:${C.text4};font-size:12px;">${esc(sub)}</span></div>` +
  `<a href="${esc(HEATMAP_URL)}"><img src="${esc(img)}" width="532" alt="${esc(title)} 熱力圖" style="display:block;width:100%;max-width:532px;height:auto;border:1px solid ${C.line};border-radius:12px;"></a></div>`;

/** 指數（data/heatmap.json 的 taiex／tpex，只在 indexDate＝當日時顯示，避免帶到舊值）。 */
export function indexLines(hm) {
  if (!hm || hm.indexDate !== hm.date) return [];
  return [hm.taiex, hm.tpex].filter((o) => o && o.index).map((o) => ({
    name: o.name || "", index: o.index, chg: [o.change, o.changePct].filter(Boolean).join(" · "), up: o.up !== false,
  }));
}
function statsRow(hm, C) {
  const rows = indexLines(hm);
  if (!rows.length) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="6" style="border-collapse:separate;margin:0 -6px 14px;"><tr>` +
    rows.map((r) => `<td valign="top" style="padding:12px 14px;background-color:${C.wash};border:1px solid ${C.line};border-radius:12px;">` +
      `<div style="font-family:${FONT_BODY};font-size:12px;color:${C.text4};">${esc(r.name)}</div>` +
      `<div style="font-family:${FONT};font-size:22px;font-weight:900;color:${C.text1};margin-top:2px;">${esc(r.index)}</div>` +
      `<div style="font-family:${FONT};font-size:13px;font-weight:800;color:${r.up ? C.up : C.down};margin-top:2px;">${r.up ? "▲" : "▼"} ${esc(r.chg)}</div></td>`).join("") +
    `</tr></table>`;
}

/** 組信：{ subject, html, text } */
export function buildHeatmapMail(hm, { now = Date.now() } = {}) {
  const d = dateParts(hm.date);
  const listed = hm.listed || {}, otc = hm.otc || {};
  const at = taipeiHm(hm.updatedAt) || taipeiHm(new Date(now).toISOString());
  const summary = cleanSummary(hm.summary);
  const subject = `【艾倫報報】✅ 今日台股熱力圖已上線｜${d.md}（${d.wd}）上市／上櫃`;
  const preheader = `Mac mini 產圖 → 雲端硬碟 → 前台都完成了，${at} 已更新。`;

  const body =
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="6" style="border-collapse:separate;margin:0 -6px 18px;"><tr>` +
    step(1, "Mac mini 產圖", "上市 FB／IG、上櫃 FB／IG") +
    step(2, "Google 雲端硬碟", `finance/heatmap/${String(hm.date).replace(/\D/g, "")}`) +
    step(3, "前台已更新", `heatmap.html · ${at}`) +
    `</tr></table>` +
    statsRow(hm, C) +
    (summary
      ? `<div style="background-color:${C.wash};border-left:4px solid ${C.illumination};border-radius:10px;padding:14px 16px;margin:0 0 20px;">` +
        `<div style="font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.08em;color:${C.illumination};margin-bottom:6px;">今日盤勢一句話</div>` +
        `<div style="font-size:14px;line-height:1.75;color:${C.text1};">${esc(summary)}</div></div>`
      : "") +
    card(listed.title || "上市 · TWSE", listed.subtitle || "市值前 100 大代表股", listed.drive) +
    card(otc.title || "上櫃 · TPEx", otc.subtitle || "市值前 50 大代表股", otc.drive) +
    `<div style="margin:6px 0 4px;">` +
    btn(REVIEW_URL, "審核社群貼文（PilotOne）", false) +
    btn(DRIVE_FOLDER_URL, "開雲端資料夾", false) +
    `</div>` +
    `<div style="font-size:13px;line-height:1.7;color:${C.text2};margin-top:8px;">📌 社群貼文走 PilotOne 審核：核准後才會發到 FB／IG／Threads；圖卡看起來不對就直接退回，不會發出。</div>`;

  const html = shell({
    preheader,
    heading: `今日台股熱力圖已上線 🎉`,
    lead: `Allen，辛苦了！<b style="color:${C.text1};">${esc(d.full)}</b> 的上市／上櫃市值熱力圖已經完成，前台也同步更新好了。`,
    ctaUrl: HEATMAP_URL,
    ctaText: "看今天的熱力圖",
    body,
    footerNote: "這封信由「今日關注動態」更新流程在熱力圖上線後自動寄出，只寄給你自己。",
  });

  const text = [
    `【艾倫報報】今日台股熱力圖已上線｜${d.full}`,
    "",
    "Allen，辛苦了！今天的上市／上櫃市值熱力圖已完成：",
    "✓ Mac mini 產圖（上市 FB／IG、上櫃 FB／IG）",
    `✓ Google 雲端硬碟 finance/heatmap/${String(hm.date).replace(/\D/g, "")}`,
    `✓ 前台 heatmap.html 已更新（${at}）`,
    ...indexLines(hm).map((r) => `${r.name}：${r.index}（${r.chg}）`),
    ...(summary ? ["", `今日盤勢一句話：${summary}`] : []),
    "",
    `看今天的熱力圖：${HEATMAP_URL}`,
    `審核社群貼文（PilotOne）：${REVIEW_URL}`,
    `開雲端資料夾：${DRIVE_FOLDER_URL}`,
    "",
    "社群貼文走 PilotOne 審核：核准後才會發到 FB／IG／Threads。",
    "",
    "艾倫報報 ALLEN I³ AURORA · 洞察世界．累積智慧．點亮未來。",
  ].join("\n");

  return { subject, html, text };
}
