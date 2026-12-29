/* =====================================================================
   電子報信件版型（伺服器端共用）
   ---------------------------------------------------------------------
   暗色極光風格，全部行內樣式。郵件客戶端不支援 <style> 與 CSS 變數，
   所以這裡是 tokens/colors.css 的硬編對應值 —— 改品牌色時兩邊要一起改。

   Outlook 桌面版用 Word 排版引擎：不支援 linear-gradient 與 rgba()。
   若只寫 background:gradient，它會「沒有背景」—— 深色文字落在深色卡片上，
   「確認訂閱」按鈕直接消失。因此一律：實色打底（background-color，Outlook 讀這個）
   ＋ background-image 疊加漸層（現代客戶端讀這個），並輔以 bgcolor 屬性。
   ===================================================================== */

export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";

export const C = {
  bg: "#0B1020",        // --night-900
  card: "#121933",      // --night-800
  line: "#232B47",      // 實色，取代 rgba(255,255,255,.09)
  wash: "#1A2141",      // Callout 底色
  hair: "#1C2340",      // 表格分隔線
  text1: "#F4F7FF",
  text2: "#B9C2DC",
  text4: "#6F7A99",
  link: "#8FA0C4",
  insight: "#3DDC97",
  intelligence: "#7C3AED",
  illumination: "#F0B429",
  up: "#E23B3B",        // 台股慣例 紅漲
  down: "#28A56C",      //           綠跌
  auroraSolid: "#3DDC97",
  aurora: "linear-gradient(120deg,#3DDC97,#2DD4BF,#4F7BF0,#7C3AED)",
  ctaSolid: "#3DDC97",
  cta: "linear-gradient(120deg,#3DDC97,#4F7BF0)",
  onAccent: "#06111F",
};

export const FONT = "'Nunito','Noto Sans TC',Arial,sans-serif";
export const FONT_BODY = "'Noto Sans TC',Arial,sans-serif";

/** 同時相容 Outlook 與現代客戶端的背景樣式。 */
export const bgFallback = (solid, gradient) =>
  `background-color:${solid};background-image:${gradient};`;

export const confirmUrl = (t) => SITE + "confirm.html?t=" + encodeURIComponent(t);
export const manageUrl = (t) => SITE + "manage.html?t=" + encodeURIComponent(t);
export const issueUrl = (no) => SITE + "?issue=" + encodeURIComponent(no);
export const privacyUrl = SITE + "privacy.html";
/** 贊助連結 Buy Me a Coffee：須與 ui_kits/aurora/kit.jsx、support-link.js 的 SUPPORT_URL 一致（scripts/support-link.test.mjs 比對）。
    只放在讀者已確認訂閱後的信（歡迎信、各期電子報、今日關注動態）；確認信／已在名單通知不放。 */
export const SUPPORT_URL = "https://buymeacoffee.com/allenchen1n";
/** 品牌咖啡杯 icon（PNG，信件相容；與首頁 AuroraCoffeeIcon、assets/bmc-cup.svg 同款，2026-12-10）。 */
export const SUPPORT_ICON = SITE + "assets/bmc-cup.png";
export const supportText = "喜歡這封信？請艾倫喝杯咖啡：" + SUPPORT_URL;

export function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* 日報＝今日關注動態，讀者可逐項選擇（key 與 subscriber-data.js、firestore.rules 一致）。
   page 用來把 data/focus.json 的卡片對應到主題。 */
export const DAILY_TOPICS = [
  { k: "prebrief", label: "台股盤前速報", page: "prebrief.html" },
  { k: "heatmap", label: "台股熱力圖 · 上市／上櫃", page: "heatmap.html" },
  { k: "flow", label: "極光日報・產業資金動能", page: "industryflow.html" },
  { k: "breakout", label: "台股均線多頭突破", page: "mabreakout.html" },
  { k: "radar", label: "台股選股雷達", page: "stockradar.html" },
  { k: "aurora", label: "艾倫極光日報", page: "daily.html" },
  { k: "noon", label: "艾倫極光午報", page: "noon.html" },
  { k: "pick", label: "每日來一股", page: "dailypick.html" },
];
/** 舊訂閱沒有 daily 欄位 → 全收。 */
export function normalizeDaily(d) {
  const legacy = !d || typeof d !== "object";
  return Object.fromEntries(DAILY_TOPICS.map((t) => [t.k, legacy ? true : !!d[t.k]]));
}
export function dailyLabel(d) {
  const n = normalizeDaily(d);
  const on = DAILY_TOPICS.filter((t) => n[t.k]);
  return on.length === DAILY_TOPICS.length ? "全部主題" : on.map((t) => t.label).join("、");
}

/* 週報／月報也可逐項選擇（2026-12-20；key 與 subscriber-data.js、admin.jsx、firestore.rules 一致）。
   舊訂閱沒有 weekly／monthly 欄位 → 全收（比照日報）。 */
export const WEEKLY_TOPICS = [
  { k: "aurora", label: "艾倫極光週報" },
  { k: "whale", label: "台股大戶籌碼週報" },
];
export const MONTHLY_TOPICS = [
  { k: "aurora", label: "艾倫極光月報" },
  { k: "rev3", label: "極光月報・營收三升選股" },
];
const normalizeBy = (defs) => (d) => {
  const legacy = !d || typeof d !== "object";
  return Object.fromEntries(defs.map((t) => [t.k, legacy ? true : !!d[t.k]]));
};
export const normalizeWeekly = normalizeBy(WEEKLY_TOPICS);
export const normalizeMonthly = normalizeBy(MONTHLY_TOPICS);
/** 全選 → 空字串（只顯示「週報」）；部分 → 「（艾倫極光週報）」 */
const partLabel = (defs, n) => {
  const on = defs.filter((t) => n[t.k]);
  return on.length === defs.length ? "" : `（${on.map((t) => t.label).join("、")}）`;
};

export function cadenceLabel(c, daily, weekly, monthly) {
  const o = c || {}, out = [];
  if (o.day) out.push(`日報（${dailyLabel(daily)}）`);
  if (o.week) out.push("週報" + partLabel(WEEKLY_TOPICS, normalizeWeekly(weekly)));
  if (o.month) out.push("月報" + partLabel(MONTHLY_TOPICS, normalizeMonthly(monthly)));
  return out.length ? out.join("、") : "（未選擇）";
}

/**
 * 信件外框：品牌標頭 + 主標 + 前言 + （可選）CTA + 主體 + 頁尾。
 * @param {object} o
 * @param {string}  o.preheader   收件匣預覽文字
 * @param {string}  o.heading     主標（純文字）
 * @param {string}  [o.lead]      前言（允許 HTML）
 * @param {string}  [o.ctaUrl]    行動按鈕連結
 * @param {string}  [o.ctaText]   行動按鈕文字
 * @param {string}  [o.body]      主體（允許 HTML）
 * @param {string}  [o.footerNote] 頁尾第一行說明
 * @param {string}  [o.manage]    管理／退訂連結；有值才顯示退訂區
 * @param {boolean} [o.support]   頁尾是否附 Buy Me a Coffee 贊助連結
 */
export function shell(o) {
  const { preheader, heading, lead, ctaUrl, ctaText, body, footerNote, manage, support } = o;
  return `<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<!--[if mso]><style>body,table,td,a{font-family:Arial,sans-serif !important;}</style><![endif]--></head>
<body bgcolor="${C.bg}" style="margin:0;padding:0;background-color:${C.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.bg}" style="background-color:${C.bg};padding:32px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.card}" style="max-width:600px;background-color:${C.card};border:1px solid ${C.line};border-radius:20px;">
    <tr><td style="padding:34px 34px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td bgcolor="${C.auroraSolid}" style="width:40px;height:40px;${bgFallback(C.auroraSolid, C.aurora)}border-radius:12px;text-align:center;vertical-align:middle;color:${C.onAccent};font-family:${FONT};font-weight:900;font-size:16px;">I³</td>
        <td style="padding-left:11px;font-family:${FONT};font-weight:900;font-size:19px;color:${C.text1};">艾倫報報</td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:26px 34px 0;font-family:${FONT};font-weight:900;font-size:24px;line-height:1.3;color:${C.text1};">${esc(heading)}</td></tr>
    ${lead ? `<tr><td style="padding:14px 34px 0;font-family:${FONT_BODY};font-size:15px;line-height:1.75;color:${C.text2};">${lead}</td></tr>` : ""}
    ${ctaUrl ? `<tr><td style="padding:26px 34px 0;">
      <a href="${esc(ctaUrl)}" style="display:inline-block;${bgFallback(C.ctaSolid, C.cta)}color:${C.onAccent};text-decoration:none;font-family:${FONT};font-weight:800;font-size:15px;padding:14px 26px;border-radius:12px;mso-padding-alt:0;">${esc(ctaText)}</a>
    </td></tr>
    <tr><td style="padding:14px 34px 0;font-family:Arial,sans-serif;font-size:12px;line-height:1.6;color:${C.text4};word-break:break-all;">按鈕沒反應？把這段網址貼到瀏覽器：<br>${esc(ctaUrl)}</td></tr>` : ""}
    ${body ? `<tr><td style="padding:24px 34px 0;font-family:${FONT_BODY};font-size:14.5px;line-height:1.75;color:${C.text2};">${body}</td></tr>` : ""}
    <tr><td style="padding:28px 34px 30px;">
      <div style="border-top:1px solid ${C.line};padding-top:18px;font-family:${FONT_BODY};font-size:12px;line-height:1.7;color:${C.text4};">
        ${footerNote ? esc(footerNote) + "<br>" : ""}
        洞察世界．累積智慧．點亮未來。<br>
        ${support ? `喜歡這封信？<a href="${esc(SUPPORT_URL)}" style="color:${C.illumination};font-weight:700;text-decoration:none;"><img src="${esc(SUPPORT_ICON)}" width="22" height="22" alt="☕" style="display:inline-block;vertical-align:middle;border:0;margin:0 4px 2px 0;">請艾倫喝杯咖啡（Buy Me a Coffee）</a><br>` : ""}
        ${manage ? `<a href="${esc(manage)}" style="color:${C.link};">管理訂閱</a> · <a href="${esc(manage)}" style="color:${C.link};">退訂</a> · ` : ""}<a href="${esc(privacyUrl)}" style="color:${C.link};">隱私權政策</a> · <a href="${esc(SITE)}" style="color:${C.link};">艾倫報報</a>
      </div>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/* ---------- 交易性信件 ---------- */

export function confirmMail(rec) {
  const url = confirmUrl(rec.token);
  return {
    subject: "請確認你的艾倫報報訂閱",
    html: shell({
      preheader: "只要一個點擊，訂閱就完成了。",
      heading: "還差一步，訂閱就完成了",
      lead: "謝謝你願意讓艾倫報報進到你的信箱。<br>為了確認這個地址真的是你的，請點下面的按鈕完成啟用。",
      ctaText: "確認訂閱",
      ctaUrl: url,
      body: `你選擇的節奏：<strong style="color:${C.text1};">${esc(cadenceLabel(rec.cadence, rec.daily, rec.weekly, rec.monthly))}</strong>（之後隨時可以調整）。<br>如果這不是你本人的操作，忽略這封信即可，我們不會再寄信給你。`,
      footerNote: "這封信寄給 " + rec.email,
      manage: null,
    }),
    text: [
      "還差一步，訂閱就完成了。", "",
      "請點擊以下連結，啟用你的艾倫報報訂閱：", url, "",
      "你選擇的節奏：" + cadenceLabel(rec.cadence, rec.daily, rec.weekly, rec.monthly),
      "如果這不是你本人的操作，忽略這封信即可。", "",
      "艾倫報報 " + SITE,
    ].join("\n"),
  };
}

export function welcomeMail(rec) {
  const mg = manageUrl(rec.token);
  return {
    subject: "歡迎加入艾倫報報 ✨",
    html: shell({
      preheader: "訂閱已啟用，下一期就會送到你信箱。",
      heading: "訂閱已啟用，歡迎你",
      lead: "我是 Allen。艾倫報報是我把每天散落的觀察——理財、工作、研究與生活——收斂成值得你花時間閱讀的東西。",
      ctaText: "看看最新一期",
      ctaUrl: SITE,
      body: `你目前訂閱的節奏是 <strong style="color:${C.text1};">${esc(cadenceLabel(rec.cadence, rec.daily, rec.weekly, rec.monthly))}</strong>。<br>
覺得太多或太少？隨時到<a href="${esc(mg)}" style="color:${C.insight};">偏好中心</a>調整，或一鍵退訂，我不會介意。<br><br>
最後一件事：這封信可以直接回覆。讀者的回信是我寫下去最大的動力。`,
      footerNote: "這封信寄給 " + rec.email,
      manage: mg,
      support: true,
    }),
    text: [
      "訂閱已啟用，歡迎你。", "",
      "我是 Allen。艾倫報報把每天散落的觀察——理財、工作、研究與生活——收斂成值得你花時間閱讀的東西。", "",
      "你目前訂閱的節奏：" + cadenceLabel(rec.cadence, rec.daily, rec.weekly, rec.monthly),
      "調整節奏或退訂：" + mg, "",
      "這封信可以直接回覆，讀者的回信是我寫下去最大的動力。", "",
      supportText,
      "艾倫報報 " + SITE,
    ].join("\n"),
  };
}

export function duplicateMail(rec, existingToken) {
  const mg = manageUrl(existingToken);
  return {
    subject: "你已經在艾倫報報的訂閱名單上了",
    html: shell({
      preheader: "不用重複訂閱，這是你的管理連結。",
      heading: "你已經訂閱了",
      lead: "這個地址已經在名單上，所以不需要再訂閱一次 —— 也不會收到兩份。",
      ctaText: "管理我的訂閱",
      ctaUrl: mg,
      body: "想調整節奏或退訂，都在同一個頁面。",
      footerNote: "這封信寄給 " + rec.email,
      manage: mg,
    }),
    text: [
      "你已經在艾倫報報的訂閱名單上了，不需要重複訂閱。", "",
      "調整節奏或退訂：" + mg, "",
      "艾倫報報 " + SITE,
    ].join("\n"),
  };
}

/* ---------- 電子報本文：內文區塊 → 信件 HTML ----------
   對應後台 NL_BLOCKS 與前台 NewsletterIssue.jsx 的區塊型別。 */

function parseRows(rows) {
  if (typeof rows === "string") { try { rows = JSON.parse(rows); } catch { rows = []; } }
  return Array.isArray(rows) ? rows : [];
}
const br = (s) => esc(s).replace(/\n/g, "<br>");
/* 區塊型別：後台與前台儲存為 b.t（NL_BLOCKS），舊測試資料用 b.type —— 兩者都接受。
   （先前只認 b.type，後台寫入的 b.t 區塊在正式信件中會被整段略過。） */
const typeOf = (b) => (b && (b.t || b.type)) || "";
/* YouTube 影片 ID：接受 ID 或各種網址（與 scripts/youtube/core.mjs ytId 相同規則） */
export function ytIdOf(s) {
  const v = String(s || "").trim();
  const m = v.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(v) ? v : "";
}

export function renderBlocks(blocks) {
  const out = [];
  for (const b of blocks || []) {
    const type = typeOf(b);
    if (type === "rule") {
      out.push(`<div style="margin:30px 0 18px;border-top:1px solid ${C.line};padding-top:16px;font-family:${FONT};font-weight:800;font-size:11.5px;letter-spacing:.12em;color:${C.insight};">${esc(b.label || "")}</div>`);
    } else if (type === "h2") {
      out.push(`<h2 style="margin:26px 0 10px;font-family:${FONT};font-weight:900;font-size:19px;line-height:1.4;color:${C.text1};">${esc(b.text || "")}</h2>`);
    } else if (type === "lead") {
      out.push(`<p style="margin:0 0 15px;font-family:${FONT_BODY};font-size:15px;line-height:1.8;color:${C.text2};">${br(b.text || "")}</p>`);
    } else if (type === "callout") {
      const tone = { insight: C.insight, intelligence: C.intelligence, illumination: C.illumination }[b.tone] || C.insight;
      out.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0;"><tr>
        <td bgcolor="${C.wash}" style="border-left:3px solid ${tone};background-color:${C.wash};border-radius:0 12px 12px 0;padding:14px 18px;">
          ${b.title ? `<div style="font-family:${FONT};font-weight:800;font-size:14.5px;color:${C.text1};margin-bottom:5px;">${esc(b.title)}</div>` : ""}
          <div style="font-family:${FONT_BODY};font-size:14px;line-height:1.7;color:${C.text2};">${br(b.text || "")}</div>
        </td></tr></table>`);
    } else if (type === "quote") {
      out.push(`<blockquote style="margin:22px 0;padding:0 0 0 18px;border-left:3px solid ${C.intelligence};font-family:${FONT_BODY};font-size:16px;line-height:1.7;color:${C.text1};font-style:italic;">${br(b.text || "")}</blockquote>`);
    } else if (type === "note") {
      out.push(`<p style="margin:14px 0;font-family:${FONT_BODY};font-size:12px;line-height:1.7;color:${C.text4};">${br(b.text || "")}</p>`);
    } else if (type === "table") {
      const head = String(b.head || "").split(",").map((h) => h.trim()).filter(Boolean);
      const th = head.map((h) => `<th style="text-align:left;padding:8px 10px;font-family:${FONT};font-size:11.5px;font-weight:800;letter-spacing:.05em;color:${C.text4};border-bottom:1px solid ${C.line};">${esc(h)}</th>`).join("");
      const tr = parseRows(b.rows).map((r) => {
        const cells = Array.isArray(r) ? r : [];
        // 最後一欄若為布林：true 漲／false 跌（台股慣例 紅漲綠跌），用於著色數值欄
        const flag = typeof cells[cells.length - 1] === "boolean" ? cells[cells.length - 1] : null;
        const cols = flag === null ? cells : cells.slice(0, -1);
        return "<tr>" + cols.map((c, i) => {
          const color = flag !== null && i === cols.length - 1 ? (flag ? C.up : C.down) : (i === 0 ? C.text1 : C.text2);
          const mono = i > 0 ? "font-family:'Courier New',monospace;" : `font-family:${FONT_BODY};`;
          return `<td style="padding:9px 10px;${mono}font-size:13.5px;color:${color};border-bottom:1px solid ${C.hair};">${esc(c)}</td>`;
        }).join("") + "</tr>";
      }).join("");
      out.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0;border-collapse:collapse;"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`);
      if (b.note) out.push(`<p style="margin:-8px 0 16px;font-family:${FONT_BODY};font-size:11.5px;color:${C.text4};">${esc(b.note)}</p>`);
    }
    else if (type === "youtube") {
      // 信件無法內嵌播放器：縮圖（連到 YouTube）＋實色「觀看影片」按鈕
      const id = ytIdOf(b.url || b.videoId);
      if (id) {
        const href = esc("https://www.youtube.com/watch?v=" + id);
        out.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;"><tr>
        <td bgcolor="${C.wash}" style="background-color:${C.wash};border:1px solid ${C.line};border-radius:12px;padding:0;overflow:hidden;">
          <a href="${href}" style="display:block;text-decoration:none;"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" width="100%" alt="${esc(b.title || "YouTube 影片")}" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:12px 12px 0 0;"></a>
          <div style="padding:14px 18px 16px;">
            ${b.title ? `<div style="font-family:${FONT};font-weight:800;font-size:15.5px;line-height:1.45;color:${C.text1};margin-bottom:6px;">${esc(b.title)}</div>` : ""}
            ${b.text ? `<div style="font-family:${FONT_BODY};font-size:14px;line-height:1.7;color:${C.text2};margin-bottom:12px;">${br(b.text)}</div>` : ""}
            <a href="${href}" style="display:inline-block;background-color:#E62117;color:#FFFFFF;font-family:${FONT};font-weight:800;font-size:13.5px;text-decoration:none;padding:9px 16px;border-radius:999px;">&#9654; 在 YouTube 觀看</a>
          </div>
        </td></tr></table>`);
      }
    }
    // 未知型別：安靜略過，不讓整封信爆掉
  }
  return out.join("\n");
}

/** 純文字版：客戶端關閉 HTML 時的備援，也有助降低垃圾信評分。 */
export function renderText(issue, blocks, mgUrl) {
  const lines = [`艾倫報報 · ${issue.kind} 第 ${issue.no} 期`, issue.date || "", "", issue.title || "", ""];
  if (issue.subtitle) lines.push(issue.subtitle, "");
  for (const raw of blocks || []) {
    const b = { ...raw, type: typeOf(raw) };
    if (b.type === "rule") lines.push("", "── " + (b.label || "") + " ──");
    else if (b.type === "h2") lines.push("", "【" + (b.text || "") + "】");
    else if (b.type === "lead" || b.type === "note") lines.push(b.text || "");
    else if (b.type === "callout") lines.push((b.title ? "▍" + b.title + "：" : "▍") + (b.text || ""));
    else if (b.type === "quote") {
      // 作者常常自己就打了引號，別再包一層變成「「…」」
      const q = String(b.text || "").trim();
      lines.push(/^[「『"'].*[」』"']$/.test(q) ? q : "「" + q + "」");
    } else if (b.type === "table") {
      lines.push(String(b.head || "").split(",").map((s) => s.trim()).join(" | "));
      for (const r of parseRows(b.rows)) {
        const cells = Array.isArray(r) ? r : [];
        const cols = typeof cells[cells.length - 1] === "boolean" ? cells.slice(0, -1) : cells;
        lines.push(cols.join(" | "));
      }
      if (b.note) lines.push(b.note);
    } else if (b.type === "youtube") {
      const id = ytIdOf(b.url || b.videoId);
      if (id) lines.push("", "▶ " + (b.title || "YouTube 影片") + "：https://www.youtube.com/watch?v=" + id, ...(b.text ? [b.text] : []));
    }
  }
  lines.push("", "線上閱讀：" + issueUrl(issue.no), "調整節奏或退訂：" + mgUrl, "", supportText, "艾倫報報 " + SITE);
  return lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}

export function issueMail(issue, blocks, token) {
  const mg = manageUrl(token);
  const head = [issue.kind, "第 " + issue.no + " 期", issue.date].filter(Boolean).join(" · ");
  return {
    subject: `${issue.kind} 第 ${issue.no} 期｜${issue.title || "艾倫報報"}`,
    html: shell({
      preheader: issue.subtitle || issue.title || "本期艾倫報報已送達。",
      heading: issue.title || "艾倫報報",
      lead: `<span style="font-family:'Courier New',monospace;font-size:12.5px;color:${C.text4};letter-spacing:.04em;">${esc(head)}</span>`
        + (issue.subtitle ? `<br><br>${br(issue.subtitle)}` : ""),
      body: renderBlocks(blocks) +
        `<div style="margin-top:26px;"><a href="${esc(issueUrl(issue.no))}" style="color:${C.insight};font-family:${FONT};font-weight:800;font-size:14px;text-decoration:none;">在網站上閱讀本期 →</a></div>`,
      footerNote: "本期為 " + issue.kind + "。",
      manage: mg,
      support: true,
    }),
    text: renderText(issue, blocks, mg),
  };
}

/* ---------- 日報：今日關注動態摘要 ----------
   items 為 core.mjs focusItems() 的結果，且已依這位讀者勾選的主題篩過。 */
export const weeklyUrl = (runDate) => SITE + "weekly.html?wk=" + encodeURIComponent(runDate);
const httpUrl = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "");

/** 艾倫極光週報（data/weekly.json 的一期：透過 PilotOne 發布者）→ 信件。 */
export function weeklyMail(wk, token) {
  const mg = manageUrl(token), url = weeklyUrl(wk.runDate);
  const news = (wk.news || []).slice(0, 3), insights = (wk.insights || []).slice(0, 2), act = wk.action || null;
  const label = (t) => `<div style="margin:22px 0 10px;font-family:'Courier New',monospace;font-size:12px;color:${C.text4};letter-spacing:.08em;">${esc(t)}</div>`;
  const card = (inner) => `<div style="margin:0 0 14px;padding:16px 18px;background-color:${C.wash};border:1px solid ${C.line};border-radius:14px;">${inner}</div>`;
  const h = (t) => `<div style="font-family:${FONT};font-weight:800;font-size:16px;line-height:1.45;color:${C.text1};">${esc(t)}</div>`;
  const para = (t) => (t ? `<div style="margin-top:8px;font-size:14px;line-height:1.75;color:${C.text2};">${esc(t)}</div>` : "");
  const body =
    label("本週 3 則重點新聞") + news.map((n) => card(h(n.title) + para(n.why) +
      (httpUrl(n.source) ? `<div style="margin-top:10px;font-size:12.5px;"><a href="${esc(httpUrl(n.source))}" style="color:${C.link};text-decoration:none;">來源：${esc(n.sourceName || "原文")} →</a></div>` : ""))).join("") +
    (insights.length ? label("艾倫啟發") + insights.map((i) => card(h(i.title) + para(i.advice || i.think))).join("") : "") +
    (act ? label("本週行動") + card(h(act.title) + para(act.goal) +
      ((act.steps || []).length ? `<ol style="margin:10px 0 0;padding-left:20px;font-size:14px;line-height:1.75;color:${C.text2};">${act.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : "")) : "") +
    `<div style="margin-top:22px;"><a href="${esc(url)}" style="color:${C.insight};font-family:${FONT};font-weight:800;font-size:14px;text-decoration:none;">在網站上閱讀完整週報 →</a></div>` +
    (wk.theme === "理財" ? `<div style="margin-top:16px;font-size:12.5px;line-height:1.7;color:${C.text4};">理財相關內容為公開資料彙整與個人觀察，非投資建議。</div>` : "");
  const text = [`艾倫極光週報 第 ${wk.no} 週｜${wk.headline}`, `本週主題：${wk.theme}（${wk.rangeShort || wk.range || ""}）`, "", "【本週 3 則重點新聞】"];
  for (const n of news) text.push(`・${n.title}`, n.why || "", httpUrl(n.source), "");
  if (insights.length) { text.push("【艾倫啟發】"); for (const i of insights) text.push(`・${i.title}`, i.advice || i.think || "", ""); }
  if (act) { text.push("【本週行動】" + act.title, act.goal || ""); (act.steps || []).forEach((x, k) => text.push(`${k + 1}. ${x}`)); text.push(""); }
  text.push("完整週報：" + url, wk.theme === "理財" ? "理財相關內容為公開資料彙整與個人觀察，非投資建議。" : "", "調整訂閱或退訂：" + mg, "", supportText, "艾倫報報 " + SITE);
  return {
    subject: `艾倫極光週報 第 ${wk.no} 週｜${wk.headline}`,
    html: shell({
      preheader: `本週主題：${wk.theme}・${news.map((n) => n.title).join("／")}`,
      heading: wk.headline,
      lead: `<span style="font-family:'Courier New',monospace;font-size:12.5px;color:${C.text4};letter-spacing:.04em;">${esc(`艾倫極光週報 · 第 ${wk.no} 週 · ${wk.dateLabel || wk.date || ""}`)}</span><br><br>${esc(`本週主題：${wk.theme}・${wk.range || wk.rangeShort || ""} 日報精選`)}`,
      body, footerNote: "本信為週報 · 艾倫極光週報。", manage: mg, support: true,
    }),
    text: text.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n"),
  };
}

export const monthlyUrl = (month) => SITE + "monthly.html?m=" + encodeURIComponent(month);

/** 艾倫極光月報（data/monthly.json 的一期：透過 PilotOne 發布者）→ 信件。 */
export function monthlyMail(mo, token) {
  const mg = manageUrl(token), url = monthlyUrl(mo.month);
  const trends = (mo.trends || []).slice(0, 5), wks = (mo.weeklies || []).slice(0, 6), ins = mo.insight || null, act = mo.action || null, watch = (mo.watch || []).slice(0, 3);
  const label = (t) => `<div style="margin:22px 0 10px;font-family:'Courier New',monospace;font-size:12px;color:${C.text4};letter-spacing:.08em;">${esc(t)}</div>`;
  const card = (inner) => `<div style="margin:0 0 14px;padding:16px 18px;background-color:${C.wash};border:1px solid ${C.line};border-radius:14px;">${inner}</div>`;
  const tag = (t) => `<div style="margin-bottom:6px;font-family:'Courier New',monospace;font-size:12px;color:${C.text4};letter-spacing:.04em;">${esc(t)}</div>`;
  const h = (t) => `<div style="font-family:${FONT};font-weight:800;font-size:16px;line-height:1.45;color:${C.text1};">${esc(t)}</div>`;
  const para = (t) => (t ? `<div style="margin-top:8px;font-size:14px;line-height:1.75;color:${C.text2};">${esc(t)}</div>` : "");
  const src = (n) => (httpUrl(n.source) ? `<div style="margin-top:8px;font-size:12.5px;line-height:1.6;"><a href="${esc(httpUrl(n.source))}" style="color:${C.link};text-decoration:none;">${esc(n.title)}（${esc(n.sourceName || "原文")}）→</a></div>` : "");
  const body =
    label(`${trends.length} 個主題的月度趨勢`) + trends.map((t) => card(tag(t.theme) + h(t.trend) + para(t.point) + (t.news || []).map(src).join(""))).join("") +
    (wks.length ? label("本月週報回顧與行動覆盤") + wks.map((w) => card(tag(`第 ${w.no} 週・${w.theme}`) + h(w.headline) +
      para(w.action ? `行動方案：${w.action}${w.when ? `（期限 ${w.when}）` : ""}` : "") + para(w.review ? `行動覆盤：${w.review}` : ""))).join("") : "") +
    (ins ? label("艾倫月度啟發") + card(h(ins.title) + para(ins.think) + para(ins.advice)) : "") +
    (act ? label("下月行動方案") + card(h(act.title) + para(act.goal) +
      ((act.steps || []).length ? `<ol style="margin:10px 0 0;padding-left:20px;font-size:14px;line-height:1.75;color:${C.text2};">${act.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : "") +
      para(act.when ? `完成期限：${act.when}` : "")) : "") +
    (watch.length ? label("下月觀察重點") + card(`<ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.8;color:${C.text2};">${watch.map((w) => `<li>${esc((w.when ? w.when + "｜" : "") + w.what)}</li>`).join("")}</ul>`) : "") +
    `<div style="margin-top:22px;"><a href="${esc(url)}" style="color:${C.insight};font-family:${FONT};font-weight:800;font-size:14px;text-decoration:none;">在網站上閱讀完整月報 →</a></div>` +
    `<div style="margin-top:16px;font-size:12.5px;line-height:1.7;color:${C.text4};">內容為公開資料彙整與個人觀察，非投資建議。</div>`;
  const text = [`艾倫極光月報 ${mo.label}｜${mo.headline}`, `彙整 ${mo.range || ""} 艾倫極光日報、午報與週報`, "", "【月度趨勢】"];
  for (const t of trends) { text.push(`・${t.theme}｜${t.trend}`, t.point || ""); for (const n of t.news || []) if (httpUrl(n.source)) text.push(`  ${n.title}（${n.sourceName || "原文"}）${httpUrl(n.source)}`); text.push(""); }
  if (wks.length) { text.push("【本月週報回顧與行動覆盤】"); for (const w of wks) text.push(`・第 ${w.no} 週｜${w.headline}`, w.action ? `行動方案：${w.action}` : "", w.review ? `行動覆盤：${w.review}` : "", ""); }
  if (ins) text.push("【艾倫月度啟發】" + ins.title, ins.think || "", ins.advice || "", "");
  if (act) { text.push("【下月行動方案】" + act.title, act.goal || ""); (act.steps || []).forEach((x, k) => text.push(`${k + 1}. ${x}`)); if (act.when) text.push(`完成期限：${act.when}`); text.push(""); }
  if (watch.length) { text.push("【下月觀察重點】"); for (const w of watch) text.push(`・${(w.when ? w.when + "｜" : "") + w.what}`); text.push(""); }
  text.push("完整月報：" + url, "內容為公開資料彙整與個人觀察，非投資建議。", "調整訂閱或退訂：" + mg, "", supportText, "艾倫報報 " + SITE);
  return {
    subject: `艾倫極光月報 ${mo.label}｜${mo.headline}`,
    html: shell({
      preheader: trends.map((t) => `${t.theme}：${t.trend}`).join("／"),
      heading: mo.headline,
      lead: `<span style="font-family:'Courier New',monospace;font-size:12.5px;color:${C.text4};letter-spacing:.04em;">${esc(`艾倫極光月報 · ${mo.label} · 第 ${mo.no} 期 · ${mo.dateLabel || mo.date || ""}`)}</span><br><br>${esc(`彙整 ${mo.range || ""} 的艾倫極光日報、午報與週報`)}`,
      body, footerNote: "本信為月報 · 艾倫極光月報。", manage: mg, support: true,
    }),
    text: text.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n"),
  };
}

export function digestMail(items, token, date) {
  const mg = manageUrl(token);
  const md = `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))}`;
  const names = items.map((i) => i.label);
  const subject = `今日關注動態 ${md}｜${names.slice(0, 2).join("、")}${names.length > 2 ? ` 等 ${names.length} 則` : ""}`;
  const body = items.map((i) => `
<div style="margin:0 0 18px;padding:16px 18px;background-color:${C.wash};border:1px solid ${C.line};border-radius:14px;">
  <div style="font-family:'Courier New',monospace;font-size:12px;color:${C.text4};letter-spacing:.04em;">${esc(i.label)} · ${esc(i.date)}</div>
  <div style="margin-top:6px;font-family:${FONT};font-weight:800;font-size:17px;line-height:1.4;color:${C.text1};">${esc(i.title)}</div>
  ${i.summary ? `<div style="margin-top:8px;font-size:14px;line-height:1.75;color:${C.text2};">${esc(i.summary)}</div>` : ""}
  <div style="margin-top:12px;"><a href="${esc(i.link)}" style="color:${C.insight};font-family:${FONT};font-weight:800;font-size:14px;text-decoration:none;">閱讀全文 →</a></div>
</div>`).join("") +
    `<div style="font-size:12.5px;line-height:1.7;color:${C.text4};">理財相關內容為公開資料彙整與個人觀察，非投資建議。想增減日報主題，到<a href="${esc(mg)}" style="color:${C.link};">偏好中心</a>勾選即可。</div>`;
  const text = [`今日關注動態 ${md}`, ""];
  for (const i of items) text.push(`【${i.label}】${i.title}（${i.date}）`, i.summary || "", i.link, "");
  text.push("理財相關內容為公開資料彙整與個人觀察，非投資建議。", "調整日報主題或退訂：" + mg, "", supportText, "艾倫報報 " + SITE);
  return {
    subject,
    html: shell({
      preheader: names.join("、"),
      heading: `今日關注動態 ${md}`,
      lead: `依你勾選的日報主題，這裡是 ${items.length} 則最新內容。`,
      body,
      footerNote: "本信為日報 · 今日關注動態。",
      manage: mg,
      support: true,
    }),
    text: text.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n"),
  };
}

/* ---------- 週報 · 台股大戶籌碼週報（2026-12-20）----------
   w＝data/weekly-focus.json 的 whales[] 一期：{ folder, title, headline, desc, summary, meta, image } */
const ymdSlash = (y) => `${String(y).slice(0, 4)}/${String(y).slice(4, 6)}/${String(y).slice(6, 8)}`;
const mailLabel = (t) => `<div style="margin:22px 0 10px;font-family:'Courier New',monospace;font-size:12px;color:${C.text4};letter-spacing:.08em;">${esc(t)}</div>`;
const mailCard = (inner) => `<div style="margin:0 0 14px;padding:16px 18px;background-color:${C.wash};border:1px solid ${C.line};border-radius:14px;">${inner}</div>`;
const mailImg = (src, href, alt) => (httpUrl(src)
  ? `<a href="${esc(httpUrl(href) || httpUrl(src))}" style="text-decoration:none;"><img src="${esc(httpUrl(src))}" width="532" alt="${esc(alt)}" style="display:block;width:100%;max-width:532px;height:auto;border:0;border-radius:12px;"></a>`
  : "");

export function whaleMail(w, token) {
  const mg = manageUrl(token), day = ymdSlash(w.folder);
  const head = w.headline || String(w.title || "").replace(/^台股大戶籌碼週報｜/, "");
  const note = "集保 ≥400 張大戶持股比率週變化，公開資料彙整，非投資建議。";
  const body =
    (w.image ? mailImg(w.image, w.image, "台股大戶籌碼週報圖卡") : "") +
    (w.desc ? mailLabel("本週重點") + mailCard(`<div style="font-size:14.5px;line-height:1.75;color:${C.text2};">${esc(w.desc)}</div>`) : "") +
    `<div style="margin-top:22px;"><a href="${esc(SITE)}" style="color:${C.insight};font-family:${FONT};font-weight:800;font-size:14px;text-decoration:none;">到艾倫報報看本週關注動態 →</a></div>` +
    `<div style="margin-top:16px;font-size:12.5px;line-height:1.7;color:${C.text4};">${esc(note)}</div>`;
  const text = [`台股大戶籌碼週報 ${day}｜${head}`, "", w.desc || "", "", w.image ? "圖卡：" + w.image : "", "本週關注動態：" + SITE, note, "調整訂閱或退訂：" + mg, "", supportText, "艾倫報報 " + SITE];
  return {
    subject: `台股大戶籌碼週報 ${day}｜${head}`,
    html: shell({
      preheader: w.desc || head,
      heading: head,
      lead: `<span style="font-family:'Courier New',monospace;font-size:12.5px;color:${C.text4};letter-spacing:.04em;">${esc(`台股大戶籌碼週報 · ${w.meta || day}`)}</span>`,
      body, footerNote: "本信為週報 · 台股大戶籌碼週報。", manage: mg, support: true,
    }),
    text: text.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n"),
  };
}

/* ---------- 月報 · 極光月報・營收三升選股（2026-12-20）----------
   r＝data/revenue3up.json 的一期（latest／history[]） */
export const revenue3upUrl = (month) => SITE + "revenue3up.html?m=" + encodeURIComponent(month);
const pct = (v) => (Number.isFinite(Number(v)) ? `${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(2)}%` : "—");
const num = (v, d = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : "—");

export function revenue3upMail(r, token) {
  const mg = manageUrl(token), url = revenue3upUrl(r.month);
  const picks = (r.picks || []).slice(0, 20), watch = (r.watch || []).slice(0, 5);
  const f = r.funnel || {};
  const note = "篩選結果為公開資料彙整，非投資建議；投資前請自行研究並評估風險。";
  const funnel = [["上市櫃", f.universe], ["營收三升", f.rev3], ["三率三升", f.margin3], ["EPS>0", f.eps], ["量≥1000 張", f.volume], ["均線多頭", f.ma]]
    .filter((x) => x[1] != null).map((x) => `${x[0]} ${x[1]}`).join(" → ");
  const stock = (s) => mailCard(
    `<div style="font-family:${FONT};font-weight:800;font-size:16px;color:${C.text1};">${esc(`${s.code} ${s.name}`)}<span style="font-weight:400;font-size:12.5px;color:${C.text4};margin-left:8px;">${esc(s.industry || "")}</span></div>` +
    `<div style="margin-top:8px;font-size:13.5px;line-height:1.75;color:${C.text2};">收盤 ${esc(num(s.close))}・EPS ${esc(num(s.eps))}<br>` +
    `營收 月增 ${esc(pct(s.mom))}／年增 ${esc(pct(s.yoy))}／累計年增 ${esc(pct(s.cumYoy))}<br>` +
    `毛利率 ${esc(num(s.gmPrev))}→${esc(num(s.gm))}%・營益率 ${esc(num(s.omPrev))}→${esc(num(s.om))}%・淨利率 ${esc(num(s.nmPrev))}→${esc(num(s.nm))}%</div>`);
  const body =
    (r.fbCard ? mailImg(r.fbCard, url, "極光月報・營收三升選股圖卡") : "") +
    (funnel ? mailLabel("篩選漏斗") + mailCard(`<div style="font-size:13.5px;line-height:1.75;color:${C.text2};">${esc(funnel)}</div>`) : "") +
    mailLabel(`入選名單（${picks.length} 檔）`) + (picks.length ? picks.map(stock).join("") : mailCard(`<div style="font-size:14px;color:${C.text2};">本期沒有同時符合全部條件的個股。</div>`)) +
    (watch.length ? mailLabel("觀察名單（離完整條件最近）") + watch.map(stock).join("") : "") +
    ((r.criteria || []).length ? mailLabel("篩選條件") + mailCard(`<ul style="margin:0;padding-left:20px;font-size:13.5px;line-height:1.8;color:${C.text2};">${r.criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`) : "") +
    `<div style="margin-top:22px;"><a href="${esc(url)}" style="color:${C.insight};font-family:${FONT};font-weight:800;font-size:14px;text-decoration:none;">在網站上看完整名單 →</a></div>` +
    `<div style="margin-top:16px;font-size:12.5px;line-height:1.7;color:${C.text4};">${esc(note)}</div>`;
  const line = (s) => `・${s.code} ${s.name}（${s.industry || ""}）收盤 ${num(s.close)}｜月增 ${pct(s.mom)} 年增 ${pct(s.yoy)} 累計年增 ${pct(s.cumYoy)}｜EPS ${num(s.eps)}`;
  const text = [`極光月報・營收三升選股｜${r.label}`, r.dateLabel || r.date || "", "", funnel ? "【篩選漏斗】" + funnel : "", "",
    `【入選名單 ${picks.length} 檔】`, ...(picks.length ? picks.map(line) : ["本期沒有同時符合全部條件的個股。"]), ""];
  if (watch.length) text.push("【觀察名單】", ...watch.map(line), "");
  if ((r.criteria || []).length) text.push("【篩選條件】", ...r.criteria.map((c) => "・" + c), "");
  text.push("完整名單：" + url, note, "調整訂閱或退訂：" + mg, "", supportText, "艾倫報報 " + SITE);
  return {
    subject: `極光月報・營收三升選股｜${r.label}：${picks.length} 檔入選`,
    html: shell({
      preheader: picks.length ? picks.map((s) => `${s.code} ${s.name}`).join("、") : `${r.label} 營收三升選股`,
      heading: `${r.label}・營收三升選股`,
      lead: `<span style="font-family:'Courier New',monospace;font-size:12.5px;color:${C.text4};letter-spacing:.04em;">${esc(`極光月報・營收三升選股 · ${r.dateLabel || r.date || ""}`)}</span><br><br>${esc("營收三升 × 三率三升 × EPS 為正 × 量能 × 均線多頭，一次篩完全市場。")}`,
      body, footerNote: "本信為月報 · 極光月報・營收三升選股。", manage: mg, support: true,
    }),
    text: text.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n"),
  };
}
