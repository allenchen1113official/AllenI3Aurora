/* =====================================================================
   艾倫極光午報 — 前台資料的純邏輯（無 I/O，供 update-noon.mjs、update-focus.mjs 與測試共用）。

   來源格式（Drive newsletter/noon/<YYYYMMDD>/艾倫極光午報_<YYYYMMDD>.md）：
     # 艾倫極光午報｜2026/12/01（週二）
     ## 午間重點
     1. …  2. …  3. …
     ## 🤖 AI                （主題：AI／ITS 智慧型運輸／智慧水資源／科技／財經）
     **新聞標題**
     內文一段
     `來源：[名稱](網址)、[名稱](網址)`
     ---
     本文僅供資訊參考，非投資建議。
   ===================================================================== */

export const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
export const NOON_PAGE = SITE_URL + "noon.html";
export const ARCHIVE_MAX = 30;
const TONES = ["intelligence", "insight", "illumination"];

export const ymdDisplay = (ymd) => `${ymd.slice(0, 4)}.${ymd.slice(4, 6)}.${ymd.slice(6, 8)}`;
export function weekdayZh(ymd) {
  const wd = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8), 12)).getUTCDay();
  return "日一二三四五六"[wd];
}

/* 去掉 markdown 跳脫（\# \* \[ …）；Drive 匯出或連接器有時會加上。 */
const unescapeMd = (s) => String(s == null ? "" : s).replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, "$1");
const plain = (s) => String(s || "").replace(/\*\*/g, "").replace(/`/g, "").replace(/\s+/g, " ").trim();
/* 主題標題：去掉開頭的表情符號／亂碼，只留文字。 */
const cleanHeading = (s) => plain(s).replace(/^[^A-Za-z0-9一-鿿]+/, "").trim();
const httpUrl = (u) => (/^https?:\/\/\S+$/i.test(String(u || "")) ? String(u) : "");

/* 主題短標籤（導覽 chips 與 hashtag 用）。 */
export function sectionTag(title) {
  const t = String(title || "");
  if (/ITS|運輸|交通/i.test(t)) return "ITS";
  if (/水/.test(t)) return "水資源";
  if (/財經|理財|金融/.test(t)) return "財經";
  if (/AI|人工智慧/i.test(t)) return "AI";
  if (/科技/.test(t)) return "科技";
  if (/無人機|UAV/i.test(t)) return "UAV";
  return t.replace(/\s+/g, "").slice(0, 6) || "主題";
}

/* ---------- 解析 ---------- */
export function parseNoonMarkdown(md) {
  const lines = unescapeMd(md).split(/\r?\n/).map((s) => s.trim());
  let ymd = null;
  const highlights = [];
  const sections = [];
  let mode = "";      // "hl"＝午間重點；"sec"＝主題
  let cur = null;     // 目前主題
  let item = null;    // 目前新聞
  let disclaimer = "";
  const closeItem = () => { if (item && cur && item.title) { item.text = item.text.trim(); cur.items.push(item); } item = null; };

  for (const ln of lines) {
    if (!ln) continue;
    if (/^-{3,}$/.test(ln)) { closeItem(); mode = "end"; continue; }
    const h1 = ln.match(/^#\s+(.+)/);
    if (h1) {
      const m = h1[1].match(/(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/);
      if (m) ymd = m[1] + m[2].padStart(2, "0") + m[3].padStart(2, "0");
      continue;
    }
    const h2 = ln.match(/^##\s+(.+)/);
    if (h2) {
      closeItem();
      const title = cleanHeading(h2[1]);
      if (/午間重點|今日重點/.test(title)) { mode = "hl"; cur = null; }
      else { mode = "sec"; cur = { tag: sectionTag(title), title, items: [] }; sections.push(cur); }
      continue;
    }
    if (mode === "end") { if (/非投資建議/.test(ln)) disclaimer = plain(ln); continue; }
    if (mode === "hl") {
      const m = ln.match(/^(?:\d+[.、)]|[-*•])\s*(.+)/);
      if (m) highlights.push(plain(m[1]));
      else if (highlights.length) highlights[highlights.length - 1] += plain(ln);
      continue;
    }
    if (mode !== "sec" || !cur) continue;

    // 來源行：`來源：[名稱](網址)、[名稱](網址)`
    if (/^`?\s*來源[:：]/.test(ln)) {
      if (item) {
        const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
        let m;
        while ((m = re.exec(ln))) { const u = httpUrl(m[2]); if (u) item.sources.push({ name: plain(m[1]), url: u }); }
        closeItem();
      }
      continue;
    }
    // 新聞標題行：整行粗體
    const b = ln.match(/^\*\*(.+?)\*\*$/);
    if (b) { closeItem(); item = { title: plain(b[1]), text: "", sources: [] }; continue; }
    if (item) item.text += (item.text ? " " : "") + plain(ln);
  }
  closeItem();
  return { ymd, highlights, sections: sections.filter((s) => s.items.length), disclaimer };
}

/* ---------- 送審包社群文案（content 分支 noon 的 fb.txt）→ 與 parseNoonMarkdown 同形 ----------
   Drive 沒有當期完整 md 時的備援：前言＝午間重點，五個主題各一則（標題＋來源連結），不補寫內文。
     （標題行）／今日關注動態｜艾倫極光午報 2026/12/28／前言段落
     🤖 AI：標題
     🔗 https://…                                                        */
export function parseNoonCaption(text) {
  const lines = String(text || "").split(/\r?\n/).map((s) => s.trim());
  const at = lines.findIndex((l) => /^今日關注動態｜艾倫極光午報/.test(l));
  const d = at >= 0 && lines[at].match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!d) return { ymd: null, highlights: [], sections: [], disclaimer: "" };
  const intro = [];
  const sections = [];
  let pending = null;
  let disclaimer = "";
  for (const l of lines.slice(at + 1)) {
    const link = l.match(/^🔗\s*(\S+)$/u);
    if (link) {
      const url = httpUrl(link[1]);
      if (pending && url) {
        sections.push({ tag: sectionTag(pending.topic), title: pending.topic, items: [{ title: pending.title, text: "", sources: [{ name: new URL(url).hostname.replace(/^www\./, ""), url }] }] });
      }
      pending = null;
      continue;
    }
    const m = l.match(/^\p{Extended_Pictographic}\uFE0F?\s*([^：:]{1,12})[：:]\s*(.+)$/u);
    if (m) { pending = { topic: plain(m[1]), title: plain(m[2]) }; continue; }
    if (/非投資建議/.test(l)) { disclaimer = plain(l); continue; }
    if (l && !pending && !sections.length) intro.push(plain(l));
  }
  // 逐句成條；過短的句子（如「封關週第一天就不平靜。」）併入下一句
  const highlights = [];
  let buf = "";
  for (const s of intro.flatMap((p) => p.match(/[^。！？]+[。！？]?/g) || [])) {
    buf += s.trim();
    if (buf.length >= 24) { highlights.push(buf); buf = ""; }
  }
  if (buf) { if (highlights.length) highlights[highlights.length - 1] += buf; else highlights.push(buf); }
  return { ymd: d[1] + d[2].padStart(2, "0") + d[3].padStart(2, "0"), highlights, sections, disclaimer };
}

/* 濃縮成摘要（於句末標點收尾）。 */
export function condense(text, max = 120) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const cut = Math.max(head.lastIndexOf("。"), head.lastIndexOf("；"), head.lastIndexOf("，"));
  return (cut >= max * 0.5 ? head.slice(0, cut + 1) : head) + "…";
}

/* ---------- 組出 data/noon.json 的一期 ---------- */
export function buildNoonJson(parsed, ymd, opts = {}) {
  const date = ymdDisplay(ymd);
  const sections = (parsed.sections || []).map((s, i) => ({
    tag: s.tag, tone: TONES[i % TONES.length], title: s.title,
    items: s.items.map((it) => ({ title: it.title, text: it.text, sources: it.sources.map((x) => ({ name: x.name, url: x.url })) })),
  }));
  const highlights = (parsed.highlights || []).filter(Boolean);
  const count = sections.reduce((n, s) => n + s.items.length, 0);
  const lead = condense(highlights[0] || (sections[0] && sections[0].items[0] && sections[0].items[0].title) || "");
  const tags = [...new Set(sections.map((s) => s.tag))];
  return {
    ymd, date, dateLabel: `${ymd.slice(0, 4)}/${ymd.slice(4, 6)}/${ymd.slice(6, 8)}（${weekdayZh(ymd)}）`,
    title: "艾倫極光午報", subtitle: tags.join("・"),
    summary: `【午報】艾倫極光午報｜${date} ${lead}`.trim(),
    hashtags: ["#艾倫極光午報", "#午報"].concat(tags.map((t) => "#" + t)).concat(["#艾倫報報", "#AllenI3Aurora"]).join(" "),
    highlights, sections, count,
    disclaimer: parsed.disclaimer || "本文僅供資訊參考，非投資建議。",
    source: opts.source || "",
    ...(opts.digest ? { digest: true } : {}),
    updatedAt: opts.updatedAt || new Date().toISOString(),
  };
}

/* ---------- 歷期（完整內容，供 noon.html?d= 回看；最新在前、同日覆寫、上限 ARCHIVE_MAX） ---------- */
export function mergeArchive(archive, issue) {
  const list = (Array.isArray(archive) ? archive : []).filter((x) => x && x.ymd && x.ymd !== (issue && issue.ymd));
  if (issue && issue.ymd) list.push(issue);
  list.sort((a, b) => (a.ymd < b.ymd ? 1 : -1));
  return list.slice(0, ARCHIVE_MAX);
}

/* ---------- 首頁「今日關注動態」卡片 ---------- */
export function noonFocusItem(noon, today) {
  if (!noon || !noon.ymd || !Array.isArray(noon.sections) || !noon.sections.length) return null;
  const isToday = noon.ymd === String(today || "");
  return {
    tag: "午報", tone: "illumination", icon: "paper",
    title: "艾倫極光午報",
    desc: String(noon.subtitle || "").slice(0, 24),
    summary: (noon.highlights && noon.highlights.length)
      ? `【午報】${noon.date} 午間重點：` + noon.highlights.map((h, i) => `${i + 1}. ${condense(h, 70)}`).join(" ")
      : noon.summary,
    meta: `${noon.date} · 午間速報${isToday ? "" : "（最新）"}`,
    link: NOON_PAGE,
  };
}

/* 午報卡片排在「日報」之後（無日報則最後）；已存在者先移除（冪等）。 */
export function insertNoonFocus(items, item) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && x.tag !== "午報");
  if (!item) return list;
  const at = list.findIndex((x) => x.tag === "日報");
  list.splice(at >= 0 ? at + 1 : list.length, 0, item);
  return list;
}
