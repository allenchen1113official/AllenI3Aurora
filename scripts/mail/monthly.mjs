/* =====================================================================
   月報＝艾倫極光月報（data/monthly.json；各期一律是透過 PilotOne 發布者，不在 aurora_issues）
   純邏輯（與 Firestore／SMTP 解耦），比照 core.mjs 的週報：selectWeekly／runWeekly／runWeeklyAuto。
   寄送紀錄 aurora_campaigns/月報-monthly-<YYYYMM>。
   ===================================================================== */
import { topicTargets, unsubHeaders, isTransportError, taipeiParts, postPublished, MAX_PER_RUN, SEND_INTERVAL_MS } from "./core.mjs";
import { monthlyMail } from "./template.mjs";

export function selectMonthly(data, no = "") {
  const all = [data && data.latest, ...((data && data.history) || [])].filter((m) => m && /^\d{6}$/.test(String(m.month || "")) && m.headline);
  if (!all.length) return { error: "data/monthly.json 沒有已出刊的月報" };
  const want = String(no || "").trim().replace(/^monthly-/, "");
  if (!want) return { monthly: all[0] };
  const hit = all.find((m) => String(m.month) === want || String(m.no) === want);
  return hit ? { monthly: hit } : { error: `找不到月報「${no}」（可填月份如 ${all[0].month}，或第幾期如 ${all[0].no}）` };
}

export async function runMonthly({
  store, mailer, loadMonthly, no = "", testTo = "", dryRun = false,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const picked = selectMonthly(await loadMonthly(), no);
  if (picked.error) return { error: picked.error };
  const mo = picked.monthly;
  log(`本期：艾倫極光月報 ${mo.label}（第 ${mo.no} 期）· ${mo.date || mo.runDate} · ${mo.headline}`);
  const send = async (to, token) => {
    const mail = monthlyMail(mo, token);
    if (dryRun) { log(`  [dry-run] → ${to}　「${mail.subject}」`); return; }
    await mailer.send({ to, subject: mail.subject, html: mail.html, text: mail.text, headers: unsubHeaders(token) });
  };
  if (testTo) {
    await send(testTo, "TEST-TOKEN");
    log(`試寄完成 → ${testTo}（未寫入寄送紀錄）`);
    return { test: true, issue: { kind: "月報", no: `monthly-${mo.month}` } };
  }
  const targets = topicTargets(await store.listByField("status", "confirmed"), "月報", "aurora");
  const campaignId = `月報-monthly-${mo.month}`;
  const camp = (await store.getCampaign(campaignId)) || null;
  const already = new Set((camp && camp.sentTo) || []);
  const queue = targets.filter((r) => !already.has(r.email));
  log(`訂閱艾倫極光月報：${targets.length} 人；已寄過 ${already.size} 人；本輪待寄 ${queue.length} 人`);
  if (!queue.length) return { done: true, sent: 0, remain: 0, targets: targets.length };
  const sentNow = [], failures = [];
  for (const r of queue.slice(0, maxPerRun)) {
    try { await send(r.email, r.token); sentNow.push(r.email); }
    catch (e) {
      failures.push({ email: r.email, error: String(e.message || e).slice(0, 200) }); log(`  ✗ ${r.email}：${e.message}`);
      if (isTransportError(e)) { log("::warning::寄信主機連不上或登入被拒，本輪中止（未寄的人下一輪續寄）"); break; }
    }
    await sleep(SEND_INTERVAL_MS);
  }
  if (!dryRun) {
    const sentTo = [...already, ...sentNow];
    await store.setCampaign(campaignId, {
      campaignId, kind: "月報", no: `monthly-${mo.month}`, title: mo.headline, date: mo.date || "",
      cadenceKey: "month", sentTo, sentCount: sentTo.length, targetCount: targets.length,
      failures: failures.slice(0, 50),
      startedAt: (camp && camp.startedAt) || now(), updatedAt: now(),
      finishedAt: sentTo.length >= targets.length ? now() : null,
    });
  }
  const remain = queue.length - sentNow.length - failures.length;
  return { done: remain === 0 && !failures.length, sent: sentNow.length, failed: failures.length, remain, targets: targets.length };
}

/* 月報自動寄送：social-publish.yml 常駐輪詢每 2 分鐘呼叫。
   data/monthly.json 在送審包匯入時就更新（早於人工核准），所以一定要等 PilotOne 那筆貼文
   （aurora_social_posts/cs_monthly_<送審資料夾>）至少一個平台「已發布」才寄——核准發布＝同意寄信。
   只寄最新一期、出刊 7 天內、台北 08:00–22:00；舊期別不會被自動補寄。
   狀態 aurora_subscribers_meta/runner.monthlyAuto = { month, done, tries, at, note }，失敗最多試 3 次。 */
export const MONTHLY_AUTO_WINDOW = { from: 8 * 60, until: 22 * 60 };
export const MONTHLY_AUTO_MAX_AGE_DAYS = 7;
export const MONTHLY_MAX_TRIES = 3;
const ymdToMs = (y) => Date.UTC(Number(y.slice(0, 4)), Number(y.slice(4, 6)) - 1, Number(y.slice(6, 8)));

/** 不碰 Firestore 的前置判斷：現在該不該檢查這一期。 */
export function monthlyAutoCandidate({ nowMs, monthly }) {
  const t = taipeiParts(nowMs);
  if (t.minutes < MONTHLY_AUTO_WINDOW.from || t.minutes >= MONTHLY_AUTO_WINDOW.until) return { action: "idle", reason: "時段外" };
  const picked = selectMonthly(monthly);
  if (picked.error) return { action: "idle", reason: picked.error };
  const mo = picked.monthly;
  if (!/^\d{8}$/.test(String(mo.runDate))) return { action: "idle", reason: "出刊日期格式不符" };
  const age = Math.round((ymdToMs(t.date) - ymdToMs(String(mo.runDate))) / 86400000);
  if (age < 0 || age > MONTHLY_AUTO_MAX_AGE_DAYS) return { action: "idle", reason: `最新一期已出刊 ${age} 天，不自動寄` };
  const folder = /^\d{8}$/.test(String(mo.folder || "")) ? String(mo.folder) : String(mo.runDate);
  return { action: "check", monthly: mo, month: String(mo.month), postId: `cs_monthly_${folder}` };
}

export async function runMonthlyAuto({
  store, mailer, loadMonthly, nowMs = Date.now(), dryRun = false, mailReady = true,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const monthly = await loadMonthly();
  const c = monthlyAutoCandidate({ nowMs, monthly });
  if (c.action !== "check") return c;
  const st = ((await store.getMeta()) || {}).monthlyAuto || {};
  const same = st.month === c.month;
  if (same && (st.done || Number(st.tries || 0) >= MONTHLY_MAX_TRIES)) return { action: "done", month: c.month };
  if (!postPublished(await store.getSocialPost(c.postId))) return { action: "wait", month: c.month, reason: "PilotOne 尚未發布這一期" };
  const tries = (same ? Number(st.tries || 0) : 0) + 1;
  const record = async (done, note) => { if (!dryRun) await store.setMeta({ monthlyAuto: { month: c.month, done, tries, at: now(), note: String(note).slice(0, 200) } }); };
  if (!mailReady && !dryRun) { log("::warning::艾倫極光月報自動寄送：未設定寄信 Secrets"); await record(false, "未設定寄信 Secrets"); return { action: "failed", month: c.month }; }
  log(`艾倫極光月報（${c.month}）自動寄送開始，第 ${tries} 次`);
  const r = await runMonthly({ store, mailer, loadMonthly: async () => monthly, no: c.month, dryRun, now, sleep, maxPerRun, log });
  if (r.error) { log(`::warning::艾倫極光月報未寄：${r.error}`); await record(false, r.error); return { action: "failed", month: c.month, result: r }; }
  const done = !!r.done && !r.failed;
  log(`艾倫極光月報（${c.month}）：寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}${done ? "，本期完成" : "，下一次輪詢續寄"}`);
  if (r.failed) log(`::warning::艾倫極光月報有 ${r.failed} 封寄送失敗`);
  // 名單分批續寄不算失敗：沒有失敗時不累計次數
  if (!dryRun) await store.setMeta({ monthlyAuto: { month: c.month, done, tries: r.failed ? tries : tries - 1, at: now(), note: `寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}` } });
  return { action: done ? "sent" : "partial", month: c.month, result: r };
}
