/* =====================================================================
   週報 · 台股大戶籌碼週報／月報 · 極光月報・營收三升選股 自動寄送
   （social-publish.yml 常駐輪詢每 2 分鐘呼叫一次；判斷在 series.mjs 的 seriesAutoCandidate／runSeriesAuto）

   用法：node scripts/mail/series-auto.mjs [whale|rev3 ...]   不帶參數＝兩個系列都檢查
   環境變數：FIREBASE_SERVICE_ACCOUNT、SMTP_*、MAIL_FROM
     WHALE_AUTO=off／REV3_AUTO=off   個別停用（Repo Variable）；停用後仍可用 newsletter-send.yml 手動寄
     SOCIAL_DRY_RUN=1 或 MAIL_DRY_RUN=1   只列出收件人，不寄、不記錄
     GH_TOKEN／GITHUB_REPOSITORY          讀 main 上最新的資料檔
   ===================================================================== */
import { readFileSync } from "node:fs";
import { maskedLog, maskEmails } from "./core.mjs";
import { SERIES, seriesAutoCandidate, runSeriesAuto } from "./series.mjs";
import { env, createFirestoreStore, createSmtpMailer } from "./adapters.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadData(path) {
  const repo = env("GITHUB_REPOSITORY"), token = env("GH_TOKEN") || env("GITHUB_TOKEN");
  if (repo && token) {
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=main`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) return JSON.parse(await r.text());
    } catch { /* 改用本機版本 */ }
  }
  try { return JSON.parse(readFileSync(new URL("../../" + path, import.meta.url), "utf8")); } catch { return null; }
}

async function main() {
  const want = process.argv.slice(2).filter((k) => SERIES[k]);
  const keys = (want.length ? want : Object.keys(SERIES)).filter((k) => (env(SERIES[k].envOff) || "").toLowerCase() !== "off");
  let store = null;
  for (const k of keys) {
    const def = SERIES[k];
    try {
      // 先用假資料粗篩時段（不打 API）；時段內才讀 main 的最新版
      if (seriesAutoCandidate({ def, nowMs: Date.now(), data: null }).reason === "時段外") return;
      const data = await loadData(def.data);
      if (seriesAutoCandidate({ def, nowMs: Date.now(), data }).action !== "check") continue;   // 不碰 Firestore
      const sa = env("FIREBASE_SERVICE_ACCOUNT");
      if (!sa) { console.log(`${def.name}自動寄送：未設定 FIREBASE_SERVICE_ACCOUNT，略過`); return; }
      if (!store) store = await createFirestoreStore(sa);
      const dryRun = process.env.SOCIAL_DRY_RUN === "1" || process.env.MAIL_DRY_RUN === "1";
      await runSeriesAuto({
        def, store, mailer: createSmtpMailer(), load: async () => data,
        dryRun, mailReady: ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"].every((x) => env(x)),
        sleep, log: maskedLog(console.log),
      });
    } catch (e) { console.log(`::warning::${def.name}自動寄送異常：${maskEmails(e.message)}`); }
  }
}

main().catch((e) => { console.log(`::warning::週報／月報系列自動寄送異常：${maskEmails(e.message)}`); });
