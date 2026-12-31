/* =====================================================================
   PilotOne 審核通知（social-publish.yml 常駐輪詢，每次素材匯入之後執行）

   用法：node scripts/social/notify-review.mjs

   讀 Firestore aurora_social_posts 上次掃描後（最多 48 小時）有異動、狀態為「待審核」的貼文（增量掃描省讀取），
   對還沒通知過的寄出一則彙整通知（所有來源一體適用，見 notify-core.mjs）：
     - Email：沿用電子報的 SMTP Secrets（SMTP_HOST／SMTP_PORT／SMTP_USER／SMTP_PASS／MAIL_FROM），
              收件人 PILOTONE_NOTIFY_EMAIL（預設 allenchen1113.official@gmail.com）
     - LINE：LINE Messaging API push（LINE_CHANNEL_TOKEN＋LINE_USER_ID）
   已通知的記在 aurora_social_meta/review_notify（各管道分開記）；某管道寄送失敗不記帳，下一輪自動重試。
   免審直發的貼文（direct-core.mjs，2026-12-31）全部平台有結果後，另寄一封「已直接發布」結果通知，共用同一份帳本。
   未設定的管道自動略過；失敗只發警告，不影響發文。SOCIAL_DRY_RUN=1 時只印出內容、不寄不記。
   （Claude 推播由 Mac mini 上的發文排程在送審後發出，不在這裡。）
   ===================================================================== */
import { pendingNotices, markSent, seedLedger, buildReviewMessage, buildDirectMessage, directResultOf, isDirectPost, lineText, scanSince, shouldAdvanceScan } from "./notify-core.mjs";
import { createSmtpMailer } from "../mail/adapters.mjs";
import { autoOffChannels } from "./core.mjs";

const env = (n) => (process.env[n] || "").trim();
const COLL = "aurora_social_posts";
const LEDGER = "aurora_social_meta/review_notify";

async function sendLine(msg) {
  const r = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env("LINE_CHANNEL_TOKEN")}` },
    body: JSON.stringify({ to: env("LINE_USER_ID"), messages: [{ type: "text", text: lineText(msg) }] }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
}

async function main() {
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("審核通知：未設定 FIREBASE_SERVICE_ACCOUNT，略過。"); return; }
  const dryRun = env("SOCIAL_DRY_RUN") === "1";
  const senders = {};
  if (env("SMTP_HOST") && env("SMTP_USER")) {
    senders.email = (msg) => createSmtpMailer().send({ to: env("PILOTONE_NOTIFY_EMAIL") || "allenchen1113.official@gmail.com", subject: msg.subject, html: msg.html, text: msg.text });
  } else console.log("審核通知：未設定 SMTP Secrets，略過 Email。");
  if (env("LINE_CHANNEL_TOKEN") && env("LINE_USER_ID")) senders.line = sendLine;
  const channels = Object.keys(senders);
  if (!channels.length) return;

  const { initializeApp, cert, getApps } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });
  const db = getFirestore();

  const now = Date.now();
  const ledRef = db.doc(LEDGER);
  const ledSnap = await ledRef.get();
  const led = ledSnap.exists ? ledSnap.data() : null;
  // 增量掃描：只讀上次掃描點（往前 15 分鐘）之後有異動的貼文，最多 48 小時（見 notify-core.mjs scanSince）
  const since = scanSince(led, now);
  const snap = await db.collection(COLL).where("updatedAt", ">=", since).get(); // 單一欄位查詢，不需複合索引
  const posts = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  const advance = async (failed) => {
    if (dryRun || !shouldAdvanceScan(led, now, { failed })) return;
    await ledRef.set({ scanAt: new Date(now).toISOString() }, { merge: true });
  };
  if (!ledSnap.exists) {
    if (dryRun) { console.log("審核通知 DRY-RUN：帳本尚未建立，正式執行時會先把現有待審貼文記為已通知。"); return; }
    const sent = seedLedger(posts, channels, now);
    await ledRef.set({ sent, updatedAt: new Date(now).toISOString() });
    console.log(`審核通知：首次啟用，現有 ${Object.keys(sent).length} 則待審貼文記為已通知。`);
    return;
  }
  let sent = ledSnap.data().sent || {};
  const todo = pendingNotices(posts, sent, { channels, now });
  // 免審直發的發布結果；有這種貼文才讀平台開關（關閉自動發布的平台不必等）
  let autoOff = [];
  if (posts.some((p) => isDirectPost(p.data))) {
    try { const s = await db.doc("aurora_social_meta/publish_settings").get(); autoOff = autoOffChannels(s.exists ? s.data() : null); } catch { /* 當成全部開啟 */ }
  }
  const direct = pendingNotices(posts, sent, { channels, now, pick: (id, d) => directResultOf(id, d, autoOff) });
  if (!channels.some((c) => todo[c].length || direct[c].length)) { await advance(false); console.log(`審核通知：沒有新的待審貼文（掃描 ${posts.length} 筆異動）。`); return; }

  const done = [];
  let tried = 0;
  for (const c of channels) for (const [items, build, what] of [[todo[c], buildReviewMessage, "審核通知"], [direct[c], buildDirectMessage, "直接發布結果"]]) {
    if (!items.length) continue;
    const msg = build(items);
    if (dryRun) { console.log(`${what} DRY-RUN（${c}）：\n主旨：${msg.subject}\n${msg.text}`); continue; }
    tried++;
    try {
      await senders[c](msg);
      sent = markSent(sent, items, c, now);
      // 寄出後立刻記帳：萬一後續步驟失敗也不會重寄
      await ledRef.update({ sent, updatedAt: new Date().toISOString() });   // update：整個 sent 換新（清掉過期紀錄），保留 scanAt
      done.push(`${what} ${c === "email" ? "Email" : "LINE"} ${items.length} 則`);
    } catch (e) { console.log(`::warning::${what} ${c === "email" ? "Email" : "LINE"} 寄送失敗（下一輪重試）：${e.message}`); }
  }
  await advance(done.length < tried);   // 有管道失敗就不推進，下一輪仍掃得到
  if (!dryRun) console.log(`審核通知：已送出 ${done.length ? done.join("、") : "（無，全部失敗）"}`);
}

main().catch((e) => { console.log(`::warning::審核通知失敗：${(e && e.message) || e}`); });
