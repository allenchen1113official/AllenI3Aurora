/* =====================================================================
   偵察蜂 · 每日熱門議題（純邏輯，無 I/O）
   搜尋引擎與社群平台各取前三名，依台灣市佔加權、合併同題，寄給 Allen 參考。
   沒有官方熱門榜的平台只列權重並註明「沒有資料」，不用猜測值填補。
   規則固定、不呼叫 AI；只提供議題，不產文也不發文。
   ===================================================================== */
import { shell, esc, C, FONT, FONT_BODY } from "../mail/template.mjs";

const HOUR = 3600e3, TW = 8 * HOUR;

/* 市佔（更新時連同 asOf 一起改）
   搜尋：StatCounter 台灣 2026/09，只取三大引擎。
   社群：DataReportal《Digital 2027: Taiwan》廣告觸及人數（百萬，2026 下半年；TikTok 只含 18 歲以上）。
         LINE 沒有廣告觸及，以同報告「92.0% 網路使用者每月使用 × 2,240 萬網路使用者」估算。 */
export const SOURCES = [
  { key: "google", group: "search", label: "Google", size: 79.48 },
  { key: "yahoo", group: "search", label: "Yahoo奇摩", size: 11.37, none: "沒有官方熱搜榜" },
  { key: "bing", group: "search", label: "Bing", size: 8.24, none: "沒有官方熱搜榜" },
  { key: "line", group: "social", label: "LINE", size: 20.6, none: "沒有官方熱門標籤" },
  { key: "facebook", group: "social", label: "Facebook", size: 17.1, none: "官方不提供熱門標籤" },
  { key: "instagram", group: "social", label: "Instagram", size: 12.6, none: "官方只能查指定標籤，沒有熱門榜" },
  { key: "tiktok", group: "social", label: "TikTok", size: 9.96, none: "只有網頁版榜單，沒有官方 API" },
  { key: "threads", group: "social", label: "Threads", size: 8.95 },
  { key: "x", group: "social", label: "X", size: 5.95 },
];
export const SHARE_NOTE = "市佔：搜尋為 StatCounter 台灣 2026 年 9 月；社群依 DataReportal《Digital 2027: Taiwan》的觸及人數換算，LINE 由月使用率估算。";

/** 各平台在自己那一組（搜尋／社群）的市佔，合計 1 */
export function shares(sources = SOURCES) {
  const sum = {};
  for (const s of sources) sum[s.group] = (sum[s.group] || 0) + s.size;
  return Object.fromEntries(sources.map((s) => [s.key, s.size / sum[s.group]]));
}

/* ---------- Google 搜尋趨勢 RSS ---------- */
const unxml = (s) => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();
const tag = (x, t) => unxml((new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(x) || [])[1]);
export function parseTrendsRss(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => {
    const url = tag(x, "ht:news_item_url");
    return { name: tag(x, "title"), volume: Number(tag(x, "ht:approx_traffic").replace(/\D/g, "")) || 0, at: Date.parse(tag(x, "pubDate")) || 0,
      news: tag(x, "ht:news_item_title"), url: /^https?:\/\//.test(url) ? url : "" };
  }).filter((i) => i.name && i.at);
}

/** RSS 一次只給最新 10 筆，所以每兩小時累積一次；同詞取最高搜尋量，只留 24 小時 */
export function accumulate(old, fresh, now = Date.now()) {
  const by = new Map();
  for (const i of [...(old || []), ...fresh]) {
    if (now - i.at > 24 * HOUR) continue;
    const k = norm(i.name), p = by.get(k);
    if (!p || i.volume >= p.volume) by.set(k, i);
  }
  return [...by.values()].sort((a, b) => b.volume - a.volume || b.at - a.at);
}

/** 台灣的熱搜夾有移工族群的越南文、泰文等關鍵字，與讀者無關，不列入（中文、英文、日文保留） */
export const readable = (i) => !/[ăđơưĂĐƠƯ\u1ea0-\u1ef9\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f]/.test(String(i.name).normalize("NFC"));

/* ---------- 合併與計分 ---------- */
export const norm = (s) => String(s).normalize("NFKC").toLowerCase().replace(/[\s#＃_\-–—・·.,，。!！?？:：'"「」『』()（）]/g, "");
const same = (a, b) => { const [p, q] = a.length <= b.length ? [a, b] : [b, a]; return p === q || (p.length >= (/^[\u4e00-\u9fff]+$/.test(p) ? 2 : 4) && q.includes(p)); };

/** Threads trending_topics 回應：官方文件為頂層 trends 陣列；也接受包在 data 內的寫法 */
export const parseThreads = (j) => [].concat(j?.trends || (j?.data || []).flatMap((d) => d.trends || d)).map((t) => ({ name: String(t.title || ""), news: String(t.description || "") })).filter((t) => t.name);

/** 社群前三：有 # 的優先，不足三個再用話題補 */
export const topTags = (items) => [...items].map((i, n) => ({ ...i, n })).sort((a, b) => b.name.startsWith("#") - a.name.startsWith("#") || a.n - b.n).slice(0, 3).map(({ n, ...i }) => i);

/** 名次分 3:2:1 × 平台市佔（在該組有資料的平台間重新分配）；搜尋與社群各占一半，只有一組有資料時由那組占滿 */
export function rank(results, sources = SOURCES) {
  const have = sources.filter((s) => results[s.key]?.length), groups = [...new Set(have.map((s) => s.group))];
  const total = (g) => have.filter((s) => s.group === g).reduce((a, s) => a + s.size, 0);
  const topics = [];
  for (const s of have) results[s.key].slice(0, 3).forEach((it, i) => {
    const score = (100 / groups.length) * (s.size / total(s.group)) * (3 - i) / 3, k = norm(it.name);
    const t = topics.find((x) => x.keys.some((y) => same(y, k)));
    if (t) { t.score += score; t.keys.push(k); t.from.push(`${s.label} 第 ${i + 1}`); t.news ||= it.news || ""; t.url ||= it.url || ""; }
    else topics.push({ name: it.name, keys: [k], score, from: [`${s.label} 第 ${i + 1}`], news: it.news || "", url: it.url || "" });
  });
  return topics.sort((a, b) => b.score - a.score).map(({ keys, ...t }) => ({ ...t, ...fit(t.name + " " + t.news) }));
}

/* ---------- 適不適合寫 ---------- */
const AVOID = /命案|兇殺|殺人|自殺|輕生|身亡|死亡|罹難|過世|逝世|病逝|性侵|性騷|虐|霸凌|墜樓|車禍|偷拍|不倫|外遇|緋聞|離婚/;
const TIPS = /漲停|跌停|飆股|目標價|明牌|存股名單|股價/;
const POLITICS = /選舉|候選人|立委|市長|總統|罷免|政黨|民進黨|國民黨|民眾黨/;
const THEMES = [
  ["AI 與科技", /(^|[^a-z])ai([^a-z]|$)|人工智慧|chatgpt|claude|gemini|openai|輝達|nvidia|晶片|半導體|機器人|iphone|ipad|ios|android|蘋果|資安|無人機/i],
  ["智慧交通", /交通|高鐵|台鐵|捷運|公車|國道|塞車|自駕|電動車|特斯拉|tesla|停車|道路/i],
  ["水資源與氣候", /缺水|限水|水庫|豪雨|颱風|淹水|寒流|氣候|地震|停水/],
  ["理財", /台股|大盤|股市|利率|升息|降息|通膨|油價|匯率|台幣|退休|保險|存款|etf|房貸|報稅|發票|普發/i],
  ["旅行與攝影", /旅遊|旅行|機票|簽證|攝影|相機|櫻花|賞楓|流星雨|日本旅|日本自由行|連假/],
  ["音樂與閱讀", /演唱會|音樂|專輯|葛萊美|金曲|薩克斯風|書展|新書/],
  ["網球", /網球|澳網|法網|溫網|美網|atp|wta/i],
];
export function fit(text) {
  if (AVOID.test(text)) return { fit: "avoid", label: "不建議跟：涉及傷亡或個人隱私" };
  if (TIPS.test(text)) return { fit: "avoid", label: "不建議跟：容易變成報明牌" };
  const t = THEMES.find(([, re]) => re.test(text));
  if (POLITICS.test(text)) return { fit: "care", label: "政治議題，要寫請查證並保持中立" };
  return t ? { fit: "good", label: `適合寫：${t[0]}` } : { fit: "none", label: "與你的欄目關聯低" };
}

/* ---------- 信件 ---------- */
export const taipei = (now) => new Date(now + TW).toISOString();
const pct = (v) => `${Math.round(v * 100)}%`;
/** { subject, html, text }；results＝{來源: [{name, volume?, news?, url?}]}；errors＝{來源: 說明} */
export function buildScoutMail({ results, errors = {}, now = Date.now() }) {
  const topics = rank(results), good = topics.filter((t) => t.fit === "good"), share = shares();
  // 前三名常是球賽與影劇，所以從第 4 名以後再挑最多三個和欄目有關的
  const more = (results.google || []).slice(3).map((i) => ({ ...i, ...fit(i.name + " " + i.news) })).filter((i) => i.fit === "good" && !topics.some((t) => same(norm(t.name), norm(i.name)))).slice(0, 3);
  const d = taipei(now), day = `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const covered = (g) => SOURCES.filter((s) => s.group === g && results[s.key]?.length).reduce((a, s) => a + share[s.key], 0);
  const cover = `今天取得資料的平台，占搜尋市場 ${pct(covered("search"))}、社群 ${pct(covered("social"))}。熱門度在有資料的平台之間重新分配權重，滿分 100；Google 已略過越南文、泰文等關鍵字。`;
  const pick = good.length ? `今天最適合寫的是「${good[0].name}」。` : more.length ? `前三名和你的欄目關聯不高，可以考慮「${more[0].name}」。` : "今天的熱門議題和你的欄目關聯都不高，不必硬跟。";
  const h = (t) => `<div style="font-family:${FONT};font-size:17px;font-weight:900;color:${C.text1};margin:24px 0 10px;">${esc(t)}</div>`;
  const color = { good: C.insight, care: C.illumination, avoid: C.text4, none: C.text4 };
  const card = (t, i) => `<div style="padding:12px 14px;margin:0 0 8px;background-color:${C.wash};border:1px solid ${C.line};border-radius:12px;">` +
    `<div style="font-weight:700;color:${C.text1};">${i + 1}. ${esc(t.name)}</div>` +
    `<div style="font-size:13px;color:${C.text2};">熱門度 ${Math.round(t.score)}・${esc(t.from.join("、"))}</div>` +
    `<div style="font-size:13px;font-weight:700;color:${color[t.fit]};">${esc(t.label)}</div>` +
    (t.news ? `<div style="font-size:13px;">${t.url ? `<a href="${esc(t.url)}" style="color:${C.link};">${esc(t.news)}</a>` : esc(t.news)}</div>` : "") + `</div>`;
  const cell = (s) => (results[s.key]?.length ? results[s.key].slice(0, 3).map((i, n) => `${n + 1}. ${i.name}${i.volume ? `（${i.volume.toLocaleString("en-US")}+）` : ""}`) : [errors[s.key] || s.none || "尚未設定金鑰"]);
  const table = (g) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-family:${FONT_BODY};">` + SOURCES.filter((s) => s.group === g).map((s) =>
    `<tr><td valign="top" style="padding:8px 12px 8px 0;border-bottom:1px solid ${C.line};white-space:nowrap;"><strong style="color:${C.text1};">${esc(s.label)}</strong><br><span style="font-size:12px;color:${C.text4};">市佔 ${pct(share[s.key])}</span></td>` +
    `<td style="padding:8px 0;border-bottom:1px solid ${C.line};font-size:14px;color:${results[s.key]?.length ? C.text1 : C.text4};">${cell(s).map(esc).join("<br>")}</td></tr>`).join("") + `</table>`;
  const list = (g) => SOURCES.filter((s) => s.group === g).map((s) => `${s.label}（市佔 ${pct(share[s.key])}）：${cell(s).join("、")}`);
  return {
    subject: `【偵察蜂】${day} 熱門議題：${topics.slice(0, 3).map((t) => t.name).join("、")}`.slice(0, 120),
    html: shell({ preheader: pick, heading: `${day} 熱門議題`, lead: esc(pick), footerNote: "這封信只寄給艾倫，由每日排程產生。",
      body: h("今天的熱門議題") + topics.slice(0, 5).map(card).join("") + (more.length ? h("前三名以外，適合你寫的") + more.map((i) => `<div style="margin:0 0 8px;"><strong style="color:${C.text1};">${esc(i.name)}</strong><div style="font-size:13px;">Google ${i.volume.toLocaleString("en-US")}+ 次搜尋・${esc(i.label)}${i.news ? `<br>${i.url ? `<a href="${esc(i.url)}" style="color:${C.link};">${esc(i.news)}</a>` : esc(i.news)}` : ""}</div></div>`).join("") : "") + h("搜尋引擎前三名") + table("search") + h("社群平台前三名（話題／標籤）") + table("social") +
        `<div style="font-size:12px;color:${C.text4};margin-top:12px;">${esc(cover)}${esc(SHARE_NOTE)}</div>` }),
    text: [pick, "", "今天的熱門議題", ...topics.slice(0, 5).map((t, i) => `${i + 1}. ${t.name}（熱門度 ${Math.round(t.score)}；${t.from.join("、")}）\n   ${t.label}${t.news ? `\n   ${t.news}${t.url ? " " + t.url : ""}` : ""}`),
      ...(more.length ? ["", "前三名以外，適合你寫的", ...more.map((i) => `・${i.name}（Google ${i.volume.toLocaleString("en-US")}+；${i.label}）${i.news ? `\n   ${i.news} ${i.url}` : ""}`)] : []),
      "", "搜尋引擎前三名", ...list("search"), "", "社群平台前三名（話題／標籤）", ...list("social"), "", cover, SHARE_NOTE].join("\n"),
  };
}

/* 每天台北 05:00 寄；04:40 起就先啟動，讀好資料等到整點 */
export const SEND_HOUR = 5, READY_MIN = 20;
/** 台北 05:00 之後、今天還沒寄過才寄 */
export const dueToday = (state, now = Date.now()) => { const d = taipei(now); return Number(d.slice(11, 13)) >= SEND_HOUR && state?.sent !== d.slice(0, 10); };
/** 04:40–05:00 之間啟動時，距離 05:00 還要等多久（毫秒）；其他時間為 0 */
export const waitMs = (now = Date.now()) => { const left = SEND_HOUR * HOUR - ((now + TW) % (24 * HOUR)); return left > 0 && left <= READY_MIN * 60e3 ? left : 0; };
