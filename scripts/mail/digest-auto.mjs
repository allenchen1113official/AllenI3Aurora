/* =====================================================================
   日報 · 今日關注動態 自動寄送（social-publish.yml 常駐輪詢每 2 分鐘呼叫一次）

   一天兩輪（台北時間，時程與判斷在 core.mjs 的 DIGEST_SLOTS／digestDecision）：
     早上 08:20  平日等當天的台股盤前速報上線才寄，最晚等到 08:50；補寄期限 11:00
     晚上 21:15  帶收盤後更新的主題（熱力圖、產業資金動能、均線多頭突破、每日來一股、極光日報、極光午報）；補寄期限 23:30
   不放在 GitHub cron：本 repo 的 cron 實測會延遲數小時，盤前速報過了開盤就沒有價值。

   不在寄送時段時直接結束，不碰 Firestore。每輪結果記在
   aurora_subscribers_meta/runner.digestAuto.{am,pm} = { date, done, tries, at, note }；
   同一輪寄完不再寄，失敗最多試 3 次。內容與收件人邏輯同手動寄送（runDigest）。

   環境變數：FIREBASE_SERVICE_ACCOUNT、SMTP_*、MAIL_FROM（同 send-digest.mjs）
     DIGEST_AUTO=off        停用自動寄送（Repo Variable）
     SOCIAL_DRY_RUN=1 或 MAIL_DRY_RUN=1   只列出收件人，不寄、不記錄
     GH_TOKEN／GITHUB_REPOSITORY          讀 main 上最新的 data/focus.json（常駐 job 的 checkout 可能是 5 小時前的）
   ===================================================================== */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runDigestAuto, digestSlotAt, maskEmails } from "./core.mjs";
import { env, createFirestoreStore, createSmtpMailer } from "./adapters.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadFocus() {
  const repo = env("GITHUB_REPOSITORY"), token = env("GH_TOKEN") || env("GITHUB_TOKEN");
  if (repo && token) {
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/data/focus.json?ref=main`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) return JSON.parse(await r.text());
      console.log(`今日關注動態：讀 main 的 focus.json 失敗（HTTP ${r.status}），改用本機版本`);
    } catch (e) { console.log(`今日關注動態：讀 main 的 focus.json 失敗（${e.message}），改用本機版本`); }
  }
  return JSON.parse(readFileSync(join(ROOT, "data/focus.json"), "utf8"));
}

async function main() {
  if ((env("DIGEST_AUTO") || "").toLowerCase() === "off") return;
  if (!digestSlotAt(Date.now())) return;                  // 不在寄送時段：安靜結束，不載入 firebase-admin
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("今日關注動態自動寄送：未設定 FIREBASE_SERVICE_ACCOUNT，略過"); return; }
  const dryRun = process.env.SOCIAL_DRY_RUN === "1" || process.env.MAIL_DRY_RUN === "1";
  const mailReady = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"].every((k) => env(k));
  await runDigestAuto({
    store: await createFirestoreStore(sa), mailer: createSmtpMailer(), loadFocus,
    dryRun, mailReady, sleep, log: console.log,
  });
}

main().catch((e) => { console.log(`::warning::今日關注動態自動寄送異常：${maskEmails(e.message)}`); });
