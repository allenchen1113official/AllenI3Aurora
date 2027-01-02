/* 偵察蜂（GitHub Actions：scout.yml，約每兩小時一輪，由 social-publish.yml 常駐輪詢準時觸發）
   每輪累積 Google 搜尋趨勢；台北 05:00再查 Threads、X 的官方熱門榜，寄一封給 Allen。
   只用官方來源，不爬平台網頁。狀態檔（SCOUT_STATE）放在 Actions 快取，只存公開的 Google 趨勢與寄送日期；
   Threads 資料依其條款不轉存、不公開。日誌只印狀態。SCOUT_FORCE=1 立刻寄。 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseTrendsRss, accumulate, parseThreads, readable, topTags, buildScoutMail, dueToday, waitMs, taipei } from "./scout-core.mjs";
import { createSmtpMailer } from "../mail/adapters.mjs";
import { maskEmails } from "../mail/core.mjs";

const env = (n) => (process.env[n] || "").trim();
let now = Date.now();
const FILE = env("SCOUT_STATE") || "scout-state.json";
let state = {}, known = true;
try { state = JSON.parse(readFileSync(FILE, "utf8")); } catch { known = false; console.log("沒有先前的累積，從這一輪開始"); }
const save = () => writeFileSync(FILE, JSON.stringify(state));

async function get(url, headers = {}) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(20e3) });
  const t = await r.text();
  if (!r.ok) { let m = ""; try { const j = JSON.parse(t); m = j.error?.message || j.detail || j.title || ""; } catch { /* 非 JSON */ } throw new Error(`HTTP ${r.status} ${String(m).slice(0, 160)}`); }
  return t;
}
const results = {}, errors = {};
const attempt = async (key, name, fn) => {
  try { results[key] = await fn(); if (!results[key].length) errors[key] = "今天沒有資料"; console.log(`${name}：已讀取`); }
  catch (e) { errors[key] = "今天讀取失敗"; console.log(`::warning::${name}讀取失敗：${(e && e.message) || e}`); }
};

let fresh = false;
await attempt("google", "Google 搜尋趨勢", async () => {
  const items = parseTrendsRss(await get("https://trends.google.com/trending/rss?geo=TW"));
  if (!items.length) throw new Error("RSS 沒有可讀的項目，格式可能改了");
  state.google = accumulate(state.google, items, now); fresh = true;
  return state.google.filter(readable);
});
if (!fresh && state.google) { results.google = accumulate(state.google, [], now).filter(readable); }
save();
// 讀不到狀態就不知道今天寄過沒，這一輪只累積，下一輪再寄，避免快取異常時重寄
const force = env("SCOUT_FORCE") === "1", wait = waitMs(now);
if (!force && known && wait && dueToday(state, now + wait)) { console.log(`等到台北 05:00 再寄（約 ${Math.ceil(wait / 60e3)} 分鐘）`); await new Promise((r) => setTimeout(r, wait)); now += wait; }
const due = dueToday(state, now);
if (!force && !(known && due)) { console.log(known ? "還不到寄送時間或今天已寄過，只累積" : "這一輪只累積，下一輪再寄"); process.exit(fresh ? 0 : 1); }

const th = [env("THREADS_APP_ID"), env("THREADS_APP_SECRET")], x = env("X_BEARER_TOKEN");
await Promise.all([
  th[0] && th[1] ? attempt("threads", "Threads 熱門話題", async () => {
    const q = (o) => new URLSearchParams(o).toString();
    const { access_token } = JSON.parse(await get("https://graph.threads.com/oauth/access_token?" + q({ client_id: th[0], client_secret: th[1], grant_type: "client_credentials" })));
    console.log(`::add-mask::${access_token}`); // 換來的權杖不在 Secrets 內，要自行遮罩
    const j = JSON.parse(await get("https://graph.threads.com/trending_topics?" + q({ country_code: "TW", access_token })));
    const list = parseThreads(j);
    if (!list.length) console.log(`Threads 回應欄位：${Object.keys(j).join("、")}`); // 只印欄位名稱，不印內容
    return topTags(list);
  }) : null,
  x ? attempt("x", "X 趨勢", async () => { // WOEID 23424971＝台灣
    const j = JSON.parse(await get("https://api.x.com/2/trends/by/woeid/23424971?max_trends=20&trend.fields=trend_name,tweet_count", { authorization: `Bearer ${x}` }));
    return topTags((j.data || []).map((t) => ({ name: String(t.trend_name || ""), volume: t.tweet_count || 0 })).filter((t) => t.name));
  }) : null,
]);
if (!Object.values(results).some((r) => r.length)) { console.log("::error::所有來源都讀不到，今天先不寄"); process.exit(1); }

const mail = buildScoutMail({ results, errors, now }), to = env("PILOTONE_NOTIFY_EMAIL") || env("SMTP_USER");
if (!to || !env("SMTP_HOST")) { console.log("::error::未設定 SMTP Secrets，無法寄送"); process.exit(1); }
try { await createSmtpMailer().send({ to, ...mail }); }
catch (e) { console.log(`::error::寄送失敗：${maskEmails((e && e.message) || e)}`); process.exit(1); }
if (due) { state.sent = taipei(now).slice(0, 10); save(); } // 05:00 前手動寄的不算當天那封
console.log("已寄出今天的熱門議題");
