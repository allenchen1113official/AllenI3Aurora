/* =====================================================================
   回饋蜂 · 每週成效（純邏輯，無 I/O）
   輸入：Search Console 列、近 28 天社群貼文（含 stats）、訂閱與粉專快照。
   輸出：本週與前一週比較、三個選題建議、一個調整建議、通知信。
   規則固定、不呼叫 AI；樣本不足時明說，不硬下結論。
   ===================================================================== */
import { shell, esc, C, FONT, FONT_BODY, SITE } from "../mail/template.mjs";
import { topicInfo } from "../social/ingest-core.mjs";

const DAY = 86400e3;
const LAG_DAYS = 3; // Search Console 最近兩三天的資料還不完整
export const MIN_IMPRESSIONS = 10, MIN_PAGE_IMPRESSIONS = 50, MIN_POSTS = 3, SMALL_SAMPLE = 5;
const BRAND = /艾倫|allen|aurora|極光/i;
const CH = ["fb", "ig", "th"];

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
/** 搜尋比較區間（YYYY-MM-DD，含首尾）；以台北日期往前推 */
export function searchRanges(now = Date.now()) {
  const end = now + 8 * 3600e3 - LAG_DAYS * DAY;
  return {
    current: { startDate: iso(end - 6 * DAY), endDate: iso(end) },
    previous: { startDate: iso(end - 13 * DAY), endDate: iso(end - 7 * DAY) },
    month: { startDate: iso(end - 27 * DAY), endDate: iso(end) },
  };
}

const WEB_SINCE = Date.parse("2026-12-31T00:00:00+08:00"); // 網站統計開始蒐集
/** 網站瀏覽比較區間（ISO UTC，不含尾）：台北今天 00:00 往前各 7 天 */
export function webRanges(now = Date.now()) {
  const end = Math.floor((now + 8 * 3600e3) / DAY) * DAY - 8 * 3600e3, t = (d) => new Date(end - d * DAY).toISOString();
  return { current: { start: t(7), end: t(0) }, previous: { start: t(14), end: t(7) } };
}

export const totals = (rows) => ({
  clicks: rows.reduce((a, r) => a + (r.clicks || 0), 0),
  impressions: rows.reduce((a, r) => a + (r.impressions || 0), 0),
});

export const publishedMs = (p) => Math.max(...CH.map((c) => (p[c] && p[c].state === "published" ? Date.parse(p[c].publishedAt || p.scheduledAt || "") : NaN)).filter(Number.isFinite), 0);
const sum = (xs) => { const k = xs.filter((x) => x != null); return k.length ? k.reduce((a, b) => a + b, 0) : null; };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

export function socialWeek(posts, now = Date.now()) {
  const pick = (from, to) => {
    const xs = posts.filter((p) => { const t = publishedMs(p); return t > now - from * DAY && t <= now - to * DAY; });
    return { posts: xs.length, reach: sum(xs.map((p) => p.stats?.reach)), engagement: sum(xs.map((p) => p.stats?.engagement)) };
  };
  return { current: pick(7, 0), previous: pick(14, 7) };
}

const kindOf = (p) => {
  let t = p.source && p.source.topic;
  // 補發包 fin-<原欄目>-<原刊日>：算回原欄目，不當成理財專題
  const re = /^fin-([a-z]+)-\d{8}$/.exec(t || ""), orig = re && (re[1] === "mabreakout" ? "ma-breakout" : re[1]);
  if (orig && topicInfo(orig)) t = orig;
  const info = t && topicInfo(t);
  if (!info) return null;
  const label = info.family ? { stock: "個股交易診斷", yt: "常看 YouTube 重點筆記", pc: "Podcast 單集", pn: "常聽 Podcast 重點筆記", fin: "理財專題", book: "讀書筆記" }[info.family] : info.label;
  return { key: info.family || t, label, category: info.category, family: info.family || "" };
};

/** 近 28 天各欄目的每篇互動中位數（只算有互動數字、且已發布滿 1 天的貼文；Reels 不併入） */
export function columns(posts, now = Date.now()) {
  const by = new Map();
  for (const p of posts) {
    const k = kindOf(p), t = publishedMs(p), e = p.stats?.engagement;
    if (!k || p.source.type === "reel" || e == null || !t || now - t < DAY || now - t > 28 * DAY) continue;
    if (!by.has(k.key)) by.set(k.key, { ...k, values: [] });
    by.get(k.key).values.push(e);
  }
  return [...by.values()].map(({ values, ...k }) => ({ ...k, posts: values.length, median: median(values) }))
    .sort((a, b) => b.median - a.median || b.posts - a.posts);
}

const EVERGREEN = new Set(["yt", "pc", "pn", "fin", "book"]);
const shortTitle = (s) => { const c = [...String(s || "").replace(/^［[^］]*］/, "").replace(/\s+/g, " ").trim()]; return c.length > 60 ? c.slice(0, 60).join("") + "…" : c.join(""); };

/** 三個選題：先用搜尋需求，再用反應最好的單篇，最後用反應最好的欄目。個股類不列入選題。 */
export function suggestTopics({ queries, posts, cols, now = Date.now() }) {
  const out = [], used = new Set();
  const add = (key, title, why) => { if (out.length < 3 && !used.has(key)) { used.add(key); out.push({ title, why }); } };
  queries.filter((q) => q.impressions >= MIN_IMPRESSIONS && q.position > 5 && !BRAND.test(q.keys[0]) && !/^\d{4,6}$/.test(q.keys[0].trim()))
    .sort((a, b) => b.impressions - a.impressions).slice(0, 2)
    .forEach((q) => add("q:" + q.keys[0], `寫一篇直接回答「${q.keys[0]}」`, `近 28 天出現在搜尋結果 ${q.impressions} 次、點擊 ${q.clicks} 次，平均排名 ${q.position.toFixed(1)}`));
  posts.map((p) => ({ p, k: kindOf(p), e: p.stats?.engagement || 0, t: publishedMs(p) }))
    .filter((x) => x.k && EVERGREEN.has(x.k.family) && x.p.source.type !== "reel" && x.e > 0 && now - x.t <= 28 * DAY)
    .sort((a, b) => b.e - a.e || b.t - a.t).slice(0, 2)
    .forEach((x) => add("p:" + shortTitle(x.p.title), `延伸「${shortTitle(x.p.title)}」`, `${x.k.label}，近 28 天互動 ${x.e} 次${x.e < SMALL_SAMPLE ? "（樣本很小，僅供參考）" : ""}`));
  cols.filter((c) => c.family !== "stock" && c.key !== "dailypick" && c.posts >= MIN_POSTS && c.median > 0)
    .forEach((c) => add("c:" + c.key, `為「${c.label}」多做一篇重點解說`, `近 28 天 ${c.posts} 篇，每篇互動中位數 ${c.median}`));
  return out;
}

/** 只給一個調整，依影響大小擇一。 */
export function suggestAdjustment({ pages, cols }) {
  const weak = pages.filter((p) => p.impressions >= MIN_PAGE_IMPRESSIONS && p.clicks / p.impressions < 0.01).sort((a, b) => b.impressions - a.impressions)[0];
  if (weak) return { title: "改寫一頁的標題與摘要", why: `這頁近 28 天曝光 ${weak.impressions} 次，只有 ${weak.clicks} 次點擊`, url: weak.keys[0] };
  const enough = cols.filter((c) => c.posts >= 5);
  if (enough.length >= 3) {
    const mid = median(enough.map((c) => c.median)), low = enough[enough.length - 1];
    if (mid >= 2 && low.median <= mid / 2) // 互動普遍只有 0～1 次時，差距多半是雜訊
      return { title: `減少「${low.label}」的發文量，或換一種開頭`, why: `每篇互動中位數 ${low.median}，各欄目的中間值是 ${mid}` };
  }
  return { title: "本週先不調整", why: "目前的數字不足以支持任何改變，先維持現況、累積資料" };
}

const PAGE_LABEL = { daily: "艾倫極光日報", noon: "艾倫極光午報", prebrief: "台股盤前速報", heatmap: "台股熱力圖", stockradar: "台股選股雷達", industryflow: "產業資金動能",
  mabreakout: "台股均線多頭突破", dailypick: "每日來一股", weekly: "艾倫極光週報", whale: "台股大戶籌碼週報", monthly: "艾倫極光月報", revenue3up: "營收三升選股", products: "產品頁" };
const INTEREST = { toolkit: "AI 內容自動化工具包", ebook: "電子書實戰版" };
/** 產品候補名單累計（只算已確認、未退訂），多到少 */
export function waitlist(rows) {
  const by = new Map();
  for (const r of rows) {
    const m = /^page:products\/([a-z]+)$/.exec(r.source || "");
    if (!m || r.status !== "confirmed") continue;
    by.set(m[1], (by.get(m[1]) || 0) + 1);
  }
  return [...by].map(([k, count]) => ({ label: INTEREST[k] || k, count })).sort((a, b) => b.count - a.count);
}
/** 近 7 天送出訂閱的人從哪一頁來、有多少人點了確認信（重複訂閱不計） */
export function signupFunnel(rows) {
  const by = new Map();
  for (const r of rows) {
    if (r.status === "duplicate") continue;
    const m = /^(page|issue):([a-z0-9]+)/.exec(r.source || "");
    const label = m ? PAGE_LABEL[m[2]] || m[2] : r.source === "web" ? "首頁訂閱管理" : "其他";
    const x = by.get(label) || { label, sent: 0, confirmed: 0 };
    x.sent++; if (r.status !== "pending") x.confirmed++;
    by.set(label, x);
  }
  return [...by.values()].sort((a, b) => b.sent - a.sent || b.confirmed - a.confirmed);
}

const SITE_LABEL = { "": "首頁", index: "首頁", podcast: "Podcast", vlog: "Vlog", ytnotes: "常看 YouTube 重點筆記",
  "sunzi-cards": "先勝而後持盈保泰圖卡", tennovaq: "TENNOVAQ", "atomic-habits": "原子習慣筆記", "naval-almanack": "納瓦爾寶典筆記" };
const LEGAL = new Set(["privacy", "terms", "data-deletion"]);
/** 各欄目的瀏覽量（欄目頁與各期文章頁合計），多到少 */
export function pageGroups(pages) {
  const by = new Map();
  for (const { path, views } of pages) {
    const m = /^\/AllenI3Aurora\/(?:issues\/)?([^/.]*)/.exec(path);
    if (!m || LEGAL.has(m[1])) continue;
    const label = PAGE_LABEL[m[1]] || SITE_LABEL[m[1]] || m[1];
    by.set(label, (by.get(label) || 0) + views);
  }
  return [...by].map(([label, views]) => ({ label, views })).sort((a, b) => b.views - a.views);
}

export function buildReport({ search, posts, growth, subscribers, web = null, now = Date.now() }) {
  const cols = columns(posts || [], now);
  return {
    ranges: searchRanges(now), search: search && { current: totals(search.current), previous: totals(search.previous) },
    pages: search ? [...search.pages].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 5) : [],
    social: posts && socialWeek(posts, now), columns: cols, growth, subscribers,
    web: web && { current: web.current, groups: pageGroups(web.pages), partial: Date.parse(webRanges(now).current.start) < WEB_SINCE,
      previous: Date.parse(webRanges(now).previous.start) < WEB_SINCE ? null : web.previous }, // 開始蒐集前的週次不比較
    topics: suggestTopics({ queries: search ? search.queries : [], posts: posts || [], cols, now }),
    adjustment: suggestAdjustment({ pages: search ? search.pages : [], cols }),
  };
}

const num = (v) => (v == null ? "讀不到" : Number(v).toLocaleString("en-US"));
export function change(cur, prev) {
  if (cur == null || prev == null) return "";
  const d = cur - prev;
  return d === 0 ? "與前一週相同" : `比前一週${d > 0 ? "多" : "少"} ${num(Math.abs(d))}`;
}
const md = (s) => s.slice(5).replace("-", "/");

/** { subject, html, text }；errors＝讀取失敗的來源說明 */
export function buildMail(r, errors = []) {
  const stats = [
    r.web && ["網站瀏覽", num(r.web.current.views), r.web.partial ? "12/31 才開始統計，未滿一週" : change(r.web.current.views, r.web.previous && r.web.previous.views)],
    r.web && ["網站造訪", num(r.web.current.visits), r.web.partial ? "" : change(r.web.current.visits, r.web.previous && r.web.previous.visits)],
    r.search && ["搜尋點擊", num(r.search.current.clicks), change(r.search.current.clicks, r.search.previous.clicks)],
    r.search && ["搜尋曝光", num(r.search.current.impressions), change(r.search.current.impressions, r.search.previous.impressions)],
    r.social && ["社群互動", num(r.social.current.engagement), change(r.social.current.engagement, r.social.previous.engagement)],
    r.social && ["社群觸及", num(r.social.current.reach), change(r.social.current.reach, r.social.previous.reach)],
    r.subscribers && ["電子報訂閱者", num(r.subscribers.total), `近 7 天新增 ${num(r.subscribers.new7)}`],
    r.growth && ["粉專追蹤者", num(r.growth.followers), r.growth.gain7 == null ? "" : `近 7 天淨增 ${num(r.growth.gain7)}`],
  ].filter(Boolean);
  const { startDate, endDate } = r.ranges.current;
  const note = `搜尋數字為 ${md(startDate)} 到 ${md(endDate)}（Google 晚兩三天才定案），社群為最近 7 天。本週貼文累積反應的時間較短，比較時請保留；社群觸及不含平台沒有提供數字的貼文。${r.web ? "網站瀏覽為到昨天為止的 7 天，是 Cloudflare 的推估值；包含你自己的瀏覽，不含使用廣告阻擋器的讀者。" : ""}`;
  const waiting = (r.subscribers && r.subscribers.waitlist) || [];
  const groups = r.web ? r.web.groups : [], viewsOf = (label) => groups.find((g) => g.label === label)?.views;
  const funnel = (r.subscribers && r.subscribers.funnel) || [];
  const funnelText = (x) => `${viewsOf(x.label) ? `瀏覽 ${num(viewsOf(x.label))} 次，` : ""}送出 ${x.sent} 人，已確認 ${x.confirmed} 人`;
  const topics = r.topics.length ? r.topics : [{ title: "本週資料不足，先照原定選題", why: "搜尋與社群都還沒有足夠的反應可以判斷" }];
  const h = (t) => `<div style="font-family:${FONT};font-size:17px;font-weight:900;color:${C.text1};margin:24px 0 10px;">${esc(t)}</div>`;
  const item = (t, w, url) => `<div style="padding:12px 14px;margin:0 0 8px;background-color:${C.wash};border:1px solid ${C.line};border-radius:12px;">` +
    `<div style="font-weight:700;color:${C.text1};">${esc(t)}</div><div style="font-size:13px;color:${C.text4};">${esc(w)}</div>` +
    (url ? `<a href="${esc(url)}" style="font-size:13px;color:${C.link};word-break:break-all;">${esc(url)}</a>` : "") + `</div>`;
  const row = ([a, b, c]) => `<tr><td style="padding:8px 0;border-bottom:1px solid ${C.line};color:${C.text2};">${esc(a)}</td>` +
    `<td align="right" style="padding:8px 0;border-bottom:1px solid ${C.line};"><strong style="font-family:${FONT};font-size:18px;color:${C.text1};">${esc(b)}</strong><br><span style="font-size:12px;color:${C.text4};">${esc(c)}</span></td></tr>`;
  const body = h("三個選題建議") + topics.map((t, i) => item(`${i + 1}. ${t.title}`, t.why)).join("") +
    h("一個調整") + item(r.adjustment.title, r.adjustment.why, r.adjustment.url) +
    h("本週數字") + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-family:${FONT_BODY};">${stats.map(row).join("")}</table>` +
    `<div style="font-size:12px;color:${C.text4};margin-top:8px;">${esc(note)}</div>` +
    (groups.length ? h("近 7 天瀏覽最多的欄目") + groups.slice(0, 5).map((g) => item(g.label, `瀏覽 ${num(g.views)} 次`)).join("") : "") +
    (r.pages.length ? h("搜尋帶來最多點擊的頁面") + r.pages.map((p) => item(`點擊 ${p.clicks}・曝光 ${p.impressions}`, "", p.keys[0])).join("") : "") +
    (funnel.length ? h("近 7 天的新訂閱從哪裡來") + funnel.map((x) => item(x.label, funnelText(x))).join("") : "") +
    (waiting.length ? h("產品候補名單（累計）") + waiting.map((x) => item(x.label, `${x.count} 人`)).join("") : "") +
    (errors.length ? h("這次沒讀到的資料") + errors.map((e) => item(e, "")).join("") : "");
  const text = ["三個選題建議", ...topics.map((t, i) => `${i + 1}. ${t.title}\n   ${t.why}`), "", "一個調整", r.adjustment.title, r.adjustment.why, r.adjustment.url || "",
    "", "本週數字", ...stats.map(([a, b, c]) => `${a}：${b}${c ? `（${c}）` : ""}`), note,
    ...(groups.length ? ["", "近 7 天瀏覽最多的欄目", ...groups.slice(0, 5).map((g) => `${g.label}：瀏覽 ${num(g.views)} 次`)] : []),
    ...(funnel.length ? ["", "近 7 天的新訂閱從哪裡來", ...funnel.map((x) => `${x.label}：${funnelText(x)}`)] : []),
    ...(waiting.length ? ["", "產品候補名單（累計）", ...waiting.map((x) => `${x.label}：${x.count} 人`)] : []),
    ...(errors.length ? ["", "這次沒讀到的資料", ...errors] : [])].join("\n");
  return {
    subject: `【回饋蜂】每週成效 ${md(startDate)}–${md(endDate)}：${topics[0].title}`.slice(0, 120),
    html: shell({ preheader: r.adjustment.title, heading: "每週成效與選題建議", lead: esc("以下是建議，要不要採用由你決定。"), body, footerNote: "這封信只寄給艾倫，由每週排程產生。" }),
    text,
  };
}
