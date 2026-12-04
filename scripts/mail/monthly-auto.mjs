/* =====================================================================
   月報 · 艾倫極光月報 自動寄送（social-publish.yml 常駐輪詢每 2 分鐘呼叫一次）

   條件全部成立才寄（判斷在 monthly.mjs 的 monthlyAutoCandidate／runMonthlyAuto）：
     1. 台北 08:00–22:00
     2. data/monthly.json 最新一期出刊 7 天內；更舊的期別不自動補寄
     3. PilotOne 那筆貼文（aurora_social_posts/cs_monthly_<送審資料夾>）至少一個平台已發布
        —— monthly.json 在送審包匯入時就更新，早於人工核准；核准發布才代表內容可以寄給讀者
   每期只寄一次（aurora_campaigns/月報-monthly-<YYYYMM>），失敗最多試 3 次，
   狀態記在 aurora_subscribers_meta/runner.monthlyAuto。條件 1、2 不成立時不碰 Firestore。

   環境變數：FIREBASE_SERVICE_ACCOUNT、SMTP_*、MAIL_FROM
     MONTHLY_AUTO=off        停用（Repo Variable）；停用後仍可用 newsletter-send.yml 手動寄
     SOCIAL_DRY_RUN=1 或 MAIL_DRY_RUN=1   只列出收件人，不寄、不記錄
     GH_TOKEN／GITHUB_REPOSITORY          讀 main 上最新的 data/monthly.json
   ===================================================================== */
import { readFileSync } from "node:fs";
import { maskedLog, maskEmails } from "./core.mjs";
import { runMonthlyAuto, monthlyAutoCandidate } from "./monthly.mjs";
import { env, createFirestoreStore, createSmtpMailer } from "./adapters.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 第一期出刊前 data/monthly.json 還不存在 → 視為沒有月報
const local = () => { try { return JSON.parse(readFileSync(new URL("../../data/monthly.json", import.meta.url), "utf8")); } catch { return {}; } };

async function loadMonthly() {
  const repo = env("GITHUB_REPOSITORY"), token = env("GH_TOKEN") || env("GITHUB_TOKEN");
  if (repo && token) {
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/data/monthly.json?ref=main`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) return JSON.parse(await r.text());
    } catch { /* 改用本機版本 */ }
  }
  return local();
}

async function main() {
  if ((env("MONTHLY_AUTO") || "").toLowerCase() === "off") return;
  // 先用本機版本粗篩時段（不打 API）；時段內才讀 main 的最新版
  if (monthlyAutoCandidate({ nowMs: Date.now(), monthly: { latest: { month: "299912", runDate: "29991231", headline: "x" } } }).reason === "時段外") return;
  const monthly = await loadMonthly();
  if (monthlyAutoCandidate({ nowMs: Date.now(), monthly }).action !== "check") return;   // 不碰 Firestore
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("艾倫極光月報自動寄送：未設定 FIREBASE_SERVICE_ACCOUNT，略過"); return; }
  const dryRun = process.env.SOCIAL_DRY_RUN === "1" || process.env.MAIL_DRY_RUN === "1";
  await runMonthlyAuto({
    store: await createFirestoreStore(sa), mailer: createSmtpMailer(), loadMonthly: async () => monthly,
    dryRun, mailReady: ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"].every((k) => env(k)),
    sleep, log: maskedLog(console.log),
  });
}

main().catch((e) => { console.log(`::warning::艾倫極光月報自動寄送異常：${maskEmails(e.message)}`); });
