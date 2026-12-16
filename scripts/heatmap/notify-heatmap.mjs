/* =====================================================================
   台股熱力圖 · 完成通知信（focus-update.yml 在 update-focus.mjs 之後、提交之前執行）

   用法：node scripts/heatmap/notify-heatmap.mjs

   讀 data/heatmap.json，符合條件（見 notify-core.mjs shouldNotify）就寄一封
   艾倫報報品牌的完成通知給 Allen，成功後在 heatmap.json 記 notified，
   隨「今日關注動態」一起提交；寄送失敗不記，下一輪自動重試。
     - SMTP：沿用電子報的 SMTP_HOST／SMTP_PORT／SMTP_USER／SMTP_PASS／MAIL_FROM
     - 收件人：PILOTONE_NOTIFY_EMAIL（未設定則寄 SMTP_USER）
   未設定 SMTP 時只印出略過；HEATMAP_NOTIFY_DRY_RUN=1 只印出內容、不寄不記。
   任何失敗只發警告，不影響今日關注動態的提交（exit 0）。
   ===================================================================== */
import { readFileSync, writeFileSync } from "node:fs";
import { shouldNotify, buildHeatmapMail } from "./notify-core.mjs";
import { createSmtpMailer } from "../mail/adapters.mjs";

const env = (n) => (process.env[n] || "").trim();
const HM = "data/heatmap.json";

async function main() {
  let hm;
  try { hm = JSON.parse(readFileSync(HM, "utf8")); } catch (e) { console.log("熱力圖通知：讀不到", HM, e.message); return; }
  const gate = shouldNotify(hm);
  if (!gate.ok) { console.log("熱力圖通知：略過 —", gate.reason); return; }
  const msg = buildHeatmapMail(hm);
  if (env("HEATMAP_NOTIFY_DRY_RUN") === "1") { console.log("熱力圖通知（dry-run）：", msg.subject, "\n" + msg.text); return; }
  if (!env("SMTP_HOST") || !env("SMTP_USER")) { console.log("熱力圖通知：未設定 SMTP Secrets，略過。"); return; }
  const to = env("PILOTONE_NOTIFY_EMAIL") || env("SMTP_USER");
  await createSmtpMailer().send({ to, subject: msg.subject, html: msg.html, text: msg.text });
  hm.notified = { date: hm.date, at: new Date().toISOString() };
  writeFileSync(HM, JSON.stringify(hm, null, 2) + "\n");
  console.log("熱力圖通知：已寄出", msg.subject);
}

main().catch((e) => { console.log(`::warning::熱力圖完成通知寄送失敗（下一輪重試）：${e.message || e}`); });
