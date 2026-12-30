/* 搜尋與訂閱地基：由 data/*.json 組出 sitemap.xml 與 feed.xml（純函式，無相依）。
   內容相同時輸出必須逐位元組相同（不寫產生時間），才不會每輪都多一筆提交。 */
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";

// 不進 sitemap 的頁面：confirm／manage 帶讀者私密 token，本來就是 noindex。
export const STATIC_PAGES = [
  "atomic-habits.html", "naval-almanack.html", "sunzi-cards.html", "tennovaq.html", "products.html",
  "podcast.html", "ytnotes.html", "vlog.html",
  "privacy.html", "terms.html", "data-deletion.html",
];

export const xml = (s) => String(s ?? "")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "2026.12.30"／"2026-12-30"／"20261230" → "2026-12-30"；不是有效日期回傳 ""。 */
export function isoDay(v) {
  const m = String(v ?? "").match(/^(\d{4})[.\-/]?(\d{2})[.\-/]?(\d{2})/);
  if (!m) return "";
  const s = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : "";
}

const list = (v) => (Array.isArray(v) ? v : []);
const httpsImage = (u) => (/^https:\/\/raw\.githubusercontent\.com\/\S+\.(png|jpe?g)$/i.test(String(u ?? "")) ? String(u) : "");
const compact = (d) => d.replace(/-/g, "");
const clip = (s, n = 300) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  const c = [...t];
  return c.length > n ? c.slice(0, n).join("") + "…" : t;
};

/** 全部期別（新到舊）。data＝各 JSON；hasDay(kind, ymd)＝該期完整內容檔是否存在。 */
export function collectIssues(data, hasDay = () => true) {
  const out = [];
  // path＝單期靜態頁；marks＝該期畫面上一定會出現的字（build-issues.mjs 用來確認沒有退回最新一期）。
  const add = (page, query, date, title, desc, image, marks = []) => {
    const day = isoDay(date), key = query.slice(query.indexOf("=") + 1);
    if (!day || !title || !/^\d{6,8}(-[0-9A-Z]{4,6})?$/.test(key)) return;
    out.push({ page, url: SITE + page + query, path: `issues/${page.slice(0, -5)}/${key}.html`, date: day, title: clip(title, 120), desc: clip(desc),
      image: httpsImage(image), marks: [...marks, day.replace(/-/g, "."), day.replace(/-/g, "/")].filter(Boolean) });
  };
  for (const x of list(data.daily)) {
    const y = compact(isoDay(x.date));
    // 沒有完整內容檔的日期只剩摘要，不送給搜尋引擎。
    if (y && hasDay("daily", y)) add("daily.html", "?d=" + y, x.date, [x.title, x.subtitle].filter(Boolean).join("："), x.summary);
  }
  for (const x of list(data.prebrief)) {
    const y = compact(isoDay(x.date));
    if (y && hasDay("prebrief", y)) add("prebrief.html", "?d=" + y, x.date, [x.title, x.desc].filter(Boolean).join("："), x.summary);
  }
  for (const x of list(data.noon)) add("noon.html", "?d=" + x.ymd, x.date, `${x.title || "艾倫極光午報"}｜${x.date}`, list(x.highlights).join(" "));
  for (const x of list(data.weekly?.history)) add("weekly.html", "?wk=" + x.runDate, x.date, `艾倫極光週報｜${x.headline}`, list(x.news).map((n) => n.title).join("；"), x.fbCard);
  for (const x of list(data.monthly?.history)) add("monthly.html", "?m=" + x.month, x.date, `艾倫極光月報 ${x.label}｜${x.headline}`, list(x.trends).map((t) => t.trend).join("；"), x.fbCard, [x.label]);
  for (const x of list(data.whale?.history)) add("whale.html", "?wk=" + x.folder, x.date, `台股大戶籌碼週報｜${x.title}`, x.summary, x.fbCard);
  for (const x of list(data.industryflow?.history)) add("industryflow.html", "?d=" + x.ymd, x.date, `產業資金動能｜${x.title}`, x.hook, list(x.cards)[0]);
  for (const x of list(data.mabreakout?.history)) add("mabreakout.html", "?d=" + x.ymd, x.date, `台股均線多頭突破｜${x.title}`, "", list(x.cards)[0]);
  for (const x of list(data.revenue3up?.history)) add("revenue3up.html", "?m=" + x.month, x.date, `極光月報・營收三升選股｜${x.label}`, "", x.fbCard, [x.label]);
  for (const x of list(data.dailypick?.history)) add("dailypick.html", "?id=" + x.id, x.date, `每日來一股｜${x.name}（${x.code}）12 面向健檢`, "", x.cover);
  for (const [page, d] of [["heatmap.html", data.heatmap], ["stockradar.html", data.stockradar]]) {
    // 這兩頁只有「最新一期」，沒有單期網址。
    if (d && isoDay(d.date)) out.push({ page, url: SITE + page, path: "", date: isoDay(d.date), title: "", desc: "" });
  }
  const seen = new Set();
  return out.filter((x) => !seen.has(x.url) && seen.add(x.url))
    .sort((a, b) => (a.date === b.date ? (a.url < b.url ? -1 : 1) : a.date < b.date ? 1 : -1));
}

/** 已產生靜態頁的期別改用靜態網址；exists(path)＝檔案是否存在。 */
export const preferStatic = (issues, exists) => issues.map((x) => (x.path && exists(x.path) ? { ...x, url: SITE + x.path } : x));

/** extra＝已不在歷期資料中、但靜態頁仍保留的路徑。 */
export function buildSitemap(issues, staticPages = STATIC_PAGES, extra = []) {
  const rows = [], seen = new Set();
  const add = (loc, lastmod) => { if (!seen.has(loc)) { seen.add(loc); rows.push({ loc, lastmod }); } };
  add(SITE, issues[0]?.date);
  for (const x of issues) add(SITE + x.page, x.date); // issues 已新到舊，第一筆＝該頁最新日期
  for (const p of staticPages) add(SITE + p, "");
  for (const x of issues) add(x.url, x.date);
  for (const p of extra) add(SITE + p, "");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    rows.map((r) => `  <url><loc>${xml(r.loc)}</loc>${r.lastmod ? `<lastmod>${r.lastmod}</lastmod>` : ""}</url>`).join("\n") +
    `\n</urlset>\n`;
}

/** 來源只有日期沒有時刻，pubDate 一律記台北 08:00。 */
export const rssDate = (day) => new Date(day + "T00:00:00Z").toUTCString();

export function buildFeed(issues, limit = 40) {
  const items = issues.filter((x) => x.title).slice(0, limit);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>艾倫報報 · Allen I³ Aurora</title>
    <link>${SITE}</link>
    <atom:link href="${SITE}feed.xml" rel="self" type="application/rss+xml"/>
    <description>AI、智慧交通、智慧水資源、無人機與台股的日報、週報與月報。內容僅供參考，非投資建議。</description>
    <language>zh-tw</language>${items.length ? `\n    <lastBuildDate>${rssDate(items[0].date)}</lastBuildDate>` : ""}
${items.map((x) => `    <item>
      <title>${xml(x.title)}</title>
      <link>${xml(x.url)}</link>
      <guid isPermaLink="true">${xml(x.url)}</guid>
      <pubDate>${rssDate(x.date)}</pubDate>${x.desc ? `\n      <description>${xml(x.desc)}</description>` : ""}
    </item>`).join("\n")}
  </channel>
</rss>
`;
}
