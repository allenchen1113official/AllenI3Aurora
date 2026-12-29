/* =====================================================================
   日報 · 今日關注動態 寄送 worker（GitHub Actions：newsletter-send.yml，僅手動觸發）

   把 data/focus.json 的今日關注動態（台股盤前速報、台股熱力圖、台股選股雷達、
   產業資金動能、台股均線多頭突破、艾倫極光日報、艾倫極光午報、每日來一股）寄給訂閱日報的已確認讀者；每位讀者只收到自己勾選的主題。
   每個主題只寄「比上次寄過的更新」的內容；同一天重跑不重複、名單大時分輪續寄。
   決策邏輯在 core.mjs 的 runDigest（node --test scripts/mail/mail.test.mjs）。

   環境變數：同 send-issue.mjs（不需 NL_KIND／NL_NO），
     NL_TEST_TO   只寄給這個地址（試寄，全部主題都帶，不寫寄送紀錄）
     MAIL_DRY_RUN=1  只列出收件人與各自會收到的主題，不寄送
   ===================================================================== */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runDigest, maskedLog, maskEmails } from "./core.mjs";
import { env, createFirestoreStore, createSmtpMailer } from "./adapters.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 台北今天 YYYYMMDD（Actions 執行環境是 UTC，不可直接用）。 */
const taipeiDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" })
  .format(new Date()).replace(/-/g, "");

async function main() {
  const dryRun = process.env.MAIL_DRY_RUN === "1";
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("::error::未設定 FIREBASE_SERVICE_ACCOUNT。見 docs/SUBSCRIBER_SOP.md。"); process.exit(1); }
  const missing = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"].filter((k) => !env(k));
  if (missing.length && !dryRun) { console.log(`::error::未設定寄信 Secrets（${missing.join(", ")}）。見 docs/SUBSCRIBER_SOP.md。`); process.exit(1); }

  const focus = JSON.parse(readFileSync(join(ROOT, "data/focus.json"), "utf8"));
  const store = await createFirestoreStore(sa);
  const mailer = createSmtpMailer();
  const r = await runDigest({
    store, mailer, focus, date: taipeiDate(), testTo: (env("NL_TEST_TO") || "").toLowerCase(),
    dryRun, sleep, log: maskedLog(console.log)   /* 公開 repo：日誌不可出現讀者 Email */,
  });
  if (r.error) { console.log("::error::" + maskEmails(r.error)); process.exit(1); }
  if (r.test) return;
  if (r.empty) { console.log("::notice::各主題都沒有比上次寄送更新的內容，本輪不寄。"); return; }
  if (r.done && r.sent === 0 && r.remain === 0) { console.log("本輪今日關注動態已全部寄送完成。"); return; }
  console.log(`本輪寄出 ${r.sent}、失敗 ${r.failed || 0}${r.remain > 0 ? `，尚餘 ${r.remain} 人（請再執行一次續寄）` : "，完成"}${dryRun ? "（dry-run）" : ""}`);
  if (r.remain > 0) console.log(`::notice::尚餘 ${r.remain} 人未寄，再 Run workflow 一次即可續寄（不會重複）。`);
}

main().catch((e) => { console.error("寄送流程異常：", maskEmails((e && (e.stack || e.message)) || e)); process.exit(1); });
