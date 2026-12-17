/* =====================================================================
   訂閱確認信／歡迎信 worker（GitHub Actions：subscriber-mail.yml 每 10 分鐘）

   1. 把舊格式訂閱者（PR #69：email 為 doc id）搬成 token 文件（只在尚未完成時掃描）
   2. 掃 aurora_subscribers 的 mailState 佇列：need_confirm → 確認信；need_welcome → 歡迎信
      （同 Email 重複訂閱在這裡併入原本那一筆，不會產生第二份）
   3. 每日一次：訂閱中名單同 Email 去重（留最早確認者，其餘標 duplicate）
   決策邏輯全在 core.mjs，可用 node --test scripts/mail/mail.test.mjs 驗證。

   環境變數（GitHub Secrets）：
     FIREBASE_SERVICE_ACCOUNT  服務帳戶 JSON（需「Cloud Datastore 使用者」角色）
     SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / MAIL_FROM
     MAIL_REPLY_TO             選填，預設同 MAIL_FROM
     MAIL_DRY_RUN=1            只列出不寄送
   缺設定時以 ::warning 略過本輪，不讓排程變紅燈（比照 social）。
   寄信主機連不上／登入被拒（設定有誤）則以 ::error 結束並回傳非 0：信留在佇列、不扣收件人重試次數。
   social-publish.yml 常駐輪詢也會每 2 分鐘呼叫本程式（GitHub cron 實測數小時才觸發一次）。
   ===================================================================== */
import { migrateLegacy, runTransactional, dedupeConfirmed, DEDUPE_INTERVAL_MS, maskedLog, maskEmails } from "./core.mjs";

const RECOVER_INTERVAL_MS = 60 * 60 * 1000;
import { env, createFirestoreStore, createSmtpMailer, smtpProblems } from "./adapters.mjs";

async function main() {
  const dryRun = process.env.MAIL_DRY_RUN === "1";
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("::warning::未設定 FIREBASE_SERVICE_ACCOUNT，略過本輪。見 docs/SUBSCRIBER_SOP.md。"); return; }
  const missing = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"].filter((k) => !env(k));
  if (missing.length && !dryRun) { console.log(`::warning::未設定寄信 Secrets（${missing.join(", ")}），略過本輪。見 docs/SUBSCRIBER_SOP.md。`); return; }

  if (!dryRun) for (const p of smtpProblems()) console.log(`::warning::${p}`);

  const store = await createFirestoreStore(sa);
  const mailer = createSmtpMailer();
  const nowIso = new Date().toISOString();

  // 舊資料搬遷：完成後寫下旗標，之後不再全表掃描
  const meta = await store.getMeta();
  let migration = null;
  if (!meta.legacyMigratedAt) {
    migration = await migrateLegacy({ store });
    console.log(`搬遷舊格式：掃描 ${migration.scanned}、舊格式 ${migration.legacy}、新建 ${migration.migrated}、合併 ${migration.merged}`);
    if (!dryRun) await store.setMeta({ legacyMigratedAt: nowIso, legacyMigration: migration });
  }

  // 「寄信主機失敗」復原查詢每小時一次就夠（2026-12-17 省 Firestore 讀取）
  const lastRecover = Date.parse(meta.recoverAt || "");
  const recover = !isFinite(lastRecover) || Date.now() - lastRecover >= RECOVER_INTERVAL_MS;
  const r = await runTransactional({ store, mailer, dryRun, recover, log: maskedLog(console.log)   /* 公開 repo：日誌不可出現讀者 Email */ });
  console.log(`完成：寄出 ${r.sent}、略過 ${r.skipped}、失敗 ${r.failed}${r.requeued ? `、重新排入 ${r.requeued}` : ""}${dryRun ? "（dry-run）" : ""}`);
  if (!dryRun) await store.setMeta({ lastRunAt: nowIso, lastRun: r, runner: `gha-${process.env.GITHUB_RUN_ID || "local"}`, ...(recover ? { recoverAt: nowIso } : {}) });

  // 同 Email 去重：整份訂閱中名單要讀一遍，所以一天只掃一次（寄送名單本身另有去重，不會因此寄兩份）
  const last = Date.parse(meta.dedupeAt || "");
  if (!isFinite(last) || Date.now() - last >= DEDUPE_INTERVAL_MS) {
    const d = await dedupeConfirmed({ store, dryRun, log: maskedLog(console.log) });
    console.log(`同 Email 去重：訂閱中 ${d.scanned} 筆、標記重複 ${d.marked} 筆${dryRun ? "（dry-run）" : ""}`);
    if (!dryRun) await store.setMeta({ dedupeAt: nowIso, dedupe: d });
  }

  // 寄信主機連不上／登入被拒：信還留在佇列，但要讓這次執行顯示失敗（排程監控才會開 Issue 提醒），
  // 不能像以前一樣「全部寄不出去卻是綠燈」。
  if (r.transportError) {
    console.log(`::error::寄信主機連線或登入失敗（${maskEmails(r.transportError)}），確認信／歡迎信仍在佇列。請手動執行本工作流程並勾選 diagnose 找原因，見 docs/SUBSCRIBER_SOP.md。`);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error("寄送流程異常：", maskEmails((e && (e.stack || e.message)) || e)); process.exit(1); });
