/* 回饋蜂每週成效（GitHub Actions：hive-weekly.yml）
   只讀 Search Console、Cloudflare 網站統計與 Firestore，組信寄給 Allen；不寫入任何資料。
   repo 與 Actions 日誌都是公開的：日誌只印狀態，不印任何成效數字、關鍵字或收件人。
   HIVE_DRY_RUN=1 只組信、不寄。單一來源失敗仍寄出，信中註明；全部失敗或寄信失敗則 exit 1。 */
import { accessToken, createGoogle, SCOPES } from "./google.mjs";
import { readPageviews } from "./cloudflare.mjs";
import { searchRanges, webRanges, signupFunnel, waitlist, buildReport, buildMail } from "./report-core.mjs";
import { createSmtpMailer } from "../mail/adapters.mjs";
import { maskEmails } from "../mail/core.mjs";

const env = (n) => (process.env[n] || "").trim();
const now = Date.now(), DAY = 86400e3;

async function readSearch() {
  const g = createGoogle(await accessToken(JSON.parse(env("GDRIVE_SERVICE_ACCOUNT")), [SCOPES.read]));
  const r = searchRanges(now);
  const [current, previous, queries, pages] = await Promise.all([
    g.query({ ...r.current }), g.query({ ...r.previous }),
    g.query({ ...r.month, dimensions: ["query"], rowLimit: 500 }), g.query({ ...r.month, dimensions: ["page"], rowLimit: 500 }),
  ]);
  return { current, previous, queries, pages };
}

async function openDb() {
  const { initializeApp, cert } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  initializeApp({ credential: cert(JSON.parse(env("FIREBASE_SERVICE_ACCOUNT"))) });
  return getFirestore();
}

const errors = [];
const attempt = async (name, fn) => {
  try { const v = await fn(); console.log(`${name}：已讀取`); return v; }
  catch (e) { errors.push(`${name}讀取失敗`); console.log(`::warning::${name}讀取失敗：${(e && e.message) || e}`); return null; }
};
const db = openDb();
db.catch(() => {}); // 錯誤由各來源的 attempt 回報
const cf = { token: env("CLOUDFLARE_API_TOKEN"), account: env("CLOUDFLARE_ACCOUNT_ID") };
if (!cf.token || !cf.account) console.log("網站瀏覽：未設定 Cloudflare Secrets，略過");
const [search, posts, growth, subscribers, web] = await Promise.all([
  attempt("Google 搜尋", readSearch),
  // 成效同步每天更新近 30 天貼文的 stats，用它篩選可避免整包讀取
  attempt("社群成效", async () => (await (await db).collection("aurora_social_posts").where("stats.updatedAt", ">=", new Date(now - 28 * DAY).toISOString()).get()).docs.map((d) => d.data())),
  attempt("粉專追蹤者", async () => {
    const g = (await (await db).doc("aurora_social_meta/growth").get()).data();
    return g && g.latest ? { followers: g.latest.followers, gain7: g.progress && g.progress.gain7 } : null;
  }),
  attempt("電子報訂閱", async () => {
    const col = (await db).collection("aurora_subscribers");
    const since = new Date(now - 7 * DAY).toISOString();
    const [a, b, c, w] = await Promise.all([
      col.where("status", "==", "confirmed").count().get(), col.where("confirmedAt", ">=", since).count().get(),
      col.where("createdAt", ">=", since).select("status", "source").get(),
      col.where("source", ">=", "page:products/").where("source", "<", "page:products0").select("status", "source").get()]); // 不讀 Email
    return { total: a.data().count, new7: b.data().count, funnel: signupFunnel(c.docs.map((d) => d.data())), waitlist: waitlist(w.docs.map((d) => d.data())) };
  }),
  cf.token && cf.account ? attempt("網站瀏覽", () => readPageviews({ ...cf, ranges: webRanges(now + DAY) })) : null,
]);
if (!search && !posts) { console.log("::error::搜尋與社群都讀不到，本週不寄報告"); process.exit(1); }

const mail = buildMail(buildReport({ search, posts, growth, subscribers, web, now }), errors);
mail.subject = `【試產 2】${mail.subject}`;
if (env("HIVE_DRY_RUN") === "1") {
  if (web) { // 只印有無，不印數字
    const day = { start: new Date(now - DAY).toISOString(), end: new Date(now).toISOString() };
    const r = await attempt("近 24 小時瀏覽", () => readPageviews({ ...cf, ranges: { current: day, previous: day } }));
    if (r) console.log(`網站統計近 24 小時：${r.current.views ? "有資料" : "沒有資料"}`);
  }
  console.log("試跑：報告已組好，未寄出");
}
else {
  const to = env("PILOTONE_NOTIFY_EMAIL") || env("SMTP_USER");
  if (!to || !env("SMTP_HOST")) { console.log("::error::未設定 SMTP Secrets，無法寄送"); process.exit(1); }
  try { await createSmtpMailer().send({ to, ...mail }); console.log("已寄出每週成效報告"); }
  catch (e) { console.log(`::error::寄送失敗：${maskEmails((e && e.message) || e)}`); process.exit(1); }
}
