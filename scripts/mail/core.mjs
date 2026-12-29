/* =====================================================================
   電子報寄送核心（純邏輯，無 I/O）
   ---------------------------------------------------------------------
   比照 scripts/social/core.mjs：所有 Firestore／SMTP 存取都透過注入的
   store / mailer 介面，這裡只做決策，因此可用 node --test 完整驗證。

   資料模型 aurora_subscribers/{token}
     token 為 32 字元亂數 doc id，同時是讀者的自助憑證（信中連結 ?t=token）。
     status     pending | confirmed | unsubscribed | duplicate
     cadence    { day, week, month } 布林
     daily      { prebrief, heatmap, flow, breakout, radar, aurora, noon, pick } 布林 — 日報（今日關注動態）要收的主題；無此欄位＝全收
     mailState  need_confirm | need_welcome | idle | failed   ← 單欄位查詢佇列
     consent, source, createdAt, updatedAt, confirmedAt, unsubscribedAt,
     confirmSentAt, welcomeSentAt, retries, lastError, note

   舊資料（PR #69）以 email 為 doc id、status 為 active；
   migrateLegacy() 會把它們搬成 token 文件並視為已確認（讀者當時已在表單同意）。
   ===================================================================== */

import { stripInternal } from "./reader-safe.mjs";
import { confirmMail, welcomeMail, duplicateMail, issueMail, digestMail, weeklyMail, manageUrl, DAILY_TOPICS, normalizeDaily, normalizeWeekly, normalizeMonthly } from "./template.mjs";

export { DAILY_TOPICS, normalizeDaily, normalizeWeekly, normalizeMonthly };

/* 週報／月報各項目的收件人（2026-12-20）：先依節奏（targetsFor），再看該項目有沒有勾。
   kind＝"週報"｜"月報"，key＝WEEKLY_TOPICS／MONTHLY_TOPICS 的 k；沒有 weekly／monthly 欄位的舊訂閱＝全收。 */
export function topicTargets(subs, kind, key) {
  const norm = kind === "週報" ? (r) => normalizeWeekly(r.weekly) : (r) => normalizeMonthly(r.monthly);
  return targetsFor(subs, kind).filter((r) => !!norm(r)[key]);
}

export const RESEND_COOLDOWN_MS = 10 * 60 * 1000;
export const MAX_RETRIES = 3;
export const BATCH = 50;
export const MAX_PER_RUN = 200;
export const SEND_INTERVAL_MS = 400;

export const KIND_CADENCE = { "日報": "day", "週報": "week", "月報": "month" }; // 特刊 → 全體

/* 日誌遮蔽：repo 是公開的，Actions 日誌任何人都能看——讀者 Email 一律遮成 a***@example.com。
   三支 worker 與自動寄送都把 log 包一層 maskedLog；失敗明細的完整地址只寫進 Firestore（管理者唯讀）。 */
export const maskEmails = (s) => String(s).replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+)/g, "$1***@$2");
export const maskedLog = (log) => (...a) => log(...a.map((x) => (typeof x === "string" ? maskEmails(x) : x)));

/* 寄信主機層級的失敗（連不上、逾時、登入被拒）：問題在我們的設定，不在收件人。
   不計入該收件人的重試次數、不把人標成 failed，並中止本輪（否則每封都要空等逾時）。 */
const TRANSPORT_CODES = new Set(["ETIMEDOUT", "ECONNECTION", "ECONNREFUSED", "ESOCKET", "EDNS", "ENOTFOUND", "EAUTH", "EHOSTUNREACH", "ENETUNREACH", "ETLS"]);
export const TRANSPORT_ERR_RE = /Connection timeout|Greeting never received|Invalid login|getaddrinfo|ECONNREFUSED|Connection closed|Missing credentials|Username and Password not accepted/i;
export const isTransportError = (e) => !!e && (TRANSPORT_CODES.has(e.code) || e.command === "CONN" || TRANSPORT_ERR_RE.test(String(e.message || e)));

export const normalizeCadence = (c) => {
  const o = c || {};
  return { day: !!o.day, week: !!o.week, month: !!o.month };
};
export const anyCadence = (c) => { const n = normalizeCadence(c); return n.day || n.week || n.month; };
export const isLegacyId = (id) => typeof id === "string" && id.includes("@");

export const unsubHeaders = (token) => ({
  "List-Unsubscribe": `<${manageUrl(token)}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

/* ---------------------------------------------------------------------
   舊資料搬遷：email 為 id → token 為 id。冪等：同 email 已有 token 文件就只刪舊的。
   --------------------------------------------------------------------- */
export async function migrateLegacy({ store, now = () => new Date().toISOString() }) {
  const all = await store.listAll();
  const legacy = all.filter((r) => isLegacyId(r.token));
  const byEmail = new Map();
  for (const r of all) if (!isLegacyId(r.token) && r.email) byEmail.set(r.email, r);

  let migrated = 0, merged = 0;
  for (const old of legacy) {
    const email = String(old.email || old.token).trim().toLowerCase();
    if (!byEmail.has(email)) {
      const token = store.newToken();
      const ts = now();
      const status = old.status === "unsubscribed" ? "unsubscribed" : "confirmed";
      const doc = {
        email,
        status,
        cadence: normalizeCadence(old.cadence || old.topics),
        mailState: "idle",
        consent: old.consent !== false,
        source: "web-legacy",
        locale: "zh-Hant",
        createdAt: old.createdAt || ts,
        updatedAt: ts,
        confirmedAt: old.createdAt || ts, // 當時已於表單同意，視為已確認
        note: [old.note, "自舊格式搬遷（原 doc id 為 email）"].filter(Boolean).join("；"),
      };
      if (status === "unsubscribed") doc.unsubscribedAt = old.updatedAt || ts;
      if (!anyCadence(doc.cadence)) doc.cadence = { day: false, week: true, month: true };
      await store.set(token, doc);
      byEmail.set(email, { token, ...doc });
      migrated++;
    } else {
      merged++;
    }
    await store.delete(old.token);
  }
  return { scanned: all.length, legacy: legacy.length, migrated, merged };
}

/* ---------------------------------------------------------------------
   同 Email 防呆：一個 Email 只會有一筆生效中的訂閱
   ---------------------------------------------------------------------
   前台不能查名單（規則禁止 list，否則任何人都能探測某 Email 是否訂閱），
   所以去重一律在 worker 端做，共四道：
     1. 確認信佇列：同 Email 已有「訂閱中」→ 改寄「已在名單」通知；已有較早的「待確認」→
        併入那一筆（沿用最新勾選的節奏／主題），不產生第二份待確認。
     2. 歡迎信佇列：確認當下若同 Email 已有另一筆訂閱中 → 這筆標 duplicate、不寄歡迎信。
     3. dedupeConfirmed()：每日掃一次訂閱中名單，同 Email 只留最早確認的那筆
        （涵蓋舊資料，以及讀者用舊信連結「復訂」造成的兩筆生效）。
     4. 寄送名單 uniqueByEmail()：就算上面都還沒跑到，同一封信同一個 Email 也只寄一次。
   --------------------------------------------------------------------- */
export const DEDUPE_INTERVAL_MS = 24 * 3600 * 1000;
const emailKey = (r) => String((r && r.email) || "").trim().toLowerCase();
/* 誰是「原本那一筆」：確認時間（待確認者用建立時間）早的優先，同時間以 token 排序定案。 */
const seniority = (r) => String(r.confirmedAt || r.createdAt || "9999");
export const elderFirst = (a, b) => seniority(a).localeCompare(seniority(b)) || String(a.token).localeCompare(String(b.token));

/** 同 Email 只留最資深的一筆（寄送名單用）。 */
export function uniqueByEmail(subs) {
  const best = new Map();
  for (const r of subs || []) {
    const k = emailKey(r);
    if (!k) continue;
    const cur = best.get(k);
    if (!cur || elderFirst(r, cur) < 0) best.set(k, r);
  }
  return (subs || []).filter((r) => best.get(emailKey(r)) === r);
}

/** 訂閱中名單去重：同 Email 多筆 → 留最早確認者，其餘標 duplicate。回傳 { scanned, marked }。 */
export async function dedupeConfirmed({ store, now = () => new Date().toISOString(), dryRun = false, log = () => {} }) {
  const confirmed = await store.listByField("status", "confirmed");
  const keep = new Set(uniqueByEmail(confirmed).map((r) => r.token));
  let marked = 0;
  for (const r of confirmed) {
    if (!emailKey(r) || keep.has(r.token)) continue;
    marked++;
    log(`同 Email 重複生效：${r.email} → 標記為重複訂閱`);
    if (!dryRun) await store.update(r.token, { status: "duplicate", mailState: "idle", updatedAt: now() });
  }
  return { scanned: confirmed.length, marked };
}

/* ---------------------------------------------------------------------
   週報＝艾倫極光週報（data/weekly.json；2026-12-02 起週報各期一律是透過 PilotOne 發布者，
   不再存在 aurora_issues，所以不能走 runIssue）。寄送紀錄 aurora_campaigns/週報-weekly-<期別日期>。
   --------------------------------------------------------------------- */
export function selectWeekly(data, no = "") {
  const all = [data && data.latest, ...((data && data.history) || [])].filter((w) => w && w.runDate && w.headline);
  if (!all.length) return { error: "data/weekly.json 沒有已出刊的週報" };
  const want = String(no || "").trim().replace(/^weekly-/, "");
  if (!want) return { weekly: all[0] };
  const hit = all.find((w) => String(w.runDate) === want || String(w.no) === want);
  return hit ? { weekly: hit } : { error: `找不到週報「${no}」（可填期別日期如 ${all[0].runDate}，或第幾週如 ${all[0].no}）` };
}

export async function runWeekly({
  store, mailer, loadWeekly, no = "", testTo = "", dryRun = false,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const picked = selectWeekly(await loadWeekly(), no);
  if (picked.error) return { error: picked.error };
  const wk = picked.weekly;
  log(`本期：艾倫極光週報 第 ${wk.no} 週 · ${wk.date || wk.runDate} · ${wk.headline}`);
  const send = async (to, token) => {
    const mail = weeklyMail(wk, token);
    if (dryRun) { log(`  [dry-run] → ${to}　「${mail.subject}」`); return; }
    await mailer.send({ to, subject: mail.subject, html: mail.html, text: mail.text, headers: unsubHeaders(token) });
  };
  if (testTo) {
    await send(testTo, "TEST-TOKEN");
    log(`試寄完成 → ${testTo}（未寫入寄送紀錄）`);
    return { test: true, issue: { kind: "週報", no: `weekly-${wk.runDate}` } };
  }
  const targets = topicTargets(await store.listByField("status", "confirmed"), "週報", "aurora");
  const campaignId = `週報-weekly-${wk.runDate}`;
  const camp = (await store.getCampaign(campaignId)) || null;
  const already = new Set((camp && camp.sentTo) || []);
  const queue = targets.filter((r) => !already.has(r.email));
  log(`訂閱艾倫極光週報：${targets.length} 人；已寄過 ${already.size} 人；本輪待寄 ${queue.length} 人`);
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
      campaignId, kind: "週報", no: `weekly-${wk.runDate}`, title: wk.headline, date: wk.date || "",
      cadenceKey: "week", sentTo, sentCount: sentTo.length, targetCount: targets.length,
      failures: failures.slice(0, 50),
      startedAt: (camp && camp.startedAt) || now(), updatedAt: now(),
      finishedAt: sentTo.length >= targets.length ? now() : null,
    });
  }
  const remain = queue.length - sentNow.length - failures.length;
  return { done: remain === 0 && !failures.length, sent: sentNow.length, failed: failures.length, remain, targets: targets.length };
}

/* 週報自動寄送（2026-12-02）：social-publish.yml 常駐輪詢每 2 分鐘呼叫。
   data/weekly.json 在送審包匯入時就更新（早於人工核准），所以一定要等 PilotOne 那筆貼文
   （aurora_social_posts/cs_weekly_<送審資料夾>）至少一個平台「已發布」才寄——核准發布＝同意寄信。
   只寄最新一期、出刊 3 天內（週日出刊→最晚週三）、台北 08:00–22:00；舊期別不會被自動補寄。
   狀態 aurora_subscribers_meta/runner.weeklyAuto = { runDate, done, tries, at, note }，失敗最多試 3 次。 */
export const WEEKLY_AUTO_WINDOW = { from: 8 * 60, until: 22 * 60 };
export const WEEKLY_AUTO_MAX_AGE_DAYS = 3;
export const WEEKLY_MAX_TRIES = 3;
const ymdToMs = (y) => Date.UTC(Number(y.slice(0, 4)), Number(y.slice(4, 6)) - 1, Number(y.slice(6, 8)));
export const postPublished = (post) => !!post && ["fb", "ig", "th"].some((ch) => post[ch] && post[ch].enabled !== false && post[ch].state === "published");

/** 不碰 Firestore 的前置判斷：現在該不該檢查這一期。 */
export function weeklyAutoCandidate({ nowMs, weekly }) {
  const t = taipeiParts(nowMs);
  if (t.minutes < WEEKLY_AUTO_WINDOW.from || t.minutes >= WEEKLY_AUTO_WINDOW.until) return { action: "idle", reason: "時段外" };
  const picked = selectWeekly(weekly);
  if (picked.error) return { action: "idle", reason: picked.error };
  const wk = picked.weekly;
  if (!/^\d{8}$/.test(String(wk.runDate))) return { action: "idle", reason: "期別日期格式不符" };
  const age = Math.round((ymdToMs(t.date) - ymdToMs(String(wk.runDate))) / 86400000);
  if (age < 0 || age > WEEKLY_AUTO_MAX_AGE_DAYS) return { action: "idle", reason: `最新一期已出刊 ${age} 天，不自動寄` };
  const folder = /^\d{8}$/.test(String(wk.folder || "")) ? String(wk.folder) : String(wk.runDate);
  return { action: "check", weekly: wk, runDate: String(wk.runDate), postId: `cs_weekly_${folder}` };
}

export async function runWeeklyAuto({
  store, mailer, loadWeekly, nowMs = Date.now(), dryRun = false, mailReady = true,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const weekly = await loadWeekly();
  const c = weeklyAutoCandidate({ nowMs, weekly });
  if (c.action !== "check") return c;
  const st = ((await store.getMeta()) || {}).weeklyAuto || {};
  const same = st.runDate === c.runDate;
  if (same && (st.done || Number(st.tries || 0) >= WEEKLY_MAX_TRIES)) return { action: "done", runDate: c.runDate };
  if (!postPublished(await store.getSocialPost(c.postId))) return { action: "wait", runDate: c.runDate, reason: "PilotOne 尚未發布這一期" };
  const tries = (same ? Number(st.tries || 0) : 0) + 1;
  const record = async (done, note) => { if (!dryRun) await store.setMeta({ weeklyAuto: { runDate: c.runDate, done, tries, at: now(), note: String(note).slice(0, 200) } }); };
  if (!mailReady && !dryRun) { log("::warning::艾倫極光週報自動寄送：未設定寄信 Secrets"); await record(false, "未設定寄信 Secrets"); return { action: "failed", runDate: c.runDate }; }
  log(`艾倫極光週報（${c.runDate}）自動寄送開始，第 ${tries} 次`);
  const r = await runWeekly({ store, mailer, loadWeekly: async () => weekly, no: c.runDate, dryRun, now, sleep, maxPerRun, log });
  if (r.error) { log(`::warning::艾倫極光週報未寄：${r.error}`); await record(false, r.error); return { action: "failed", runDate: c.runDate, result: r }; }
  const done = !!r.done && !r.failed;
  log(`艾倫極光週報（${c.runDate}）：寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}${done ? "，本期完成" : "，下一次輪詢續寄"}`);
  if (r.failed) log(`::warning::艾倫極光週報有 ${r.failed} 封寄送失敗`);
  // 名單分批續寄不算失敗：沒有失敗時不累計次數
  if (!dryRun) await store.setMeta({ weeklyAuto: { runDate: c.runDate, done, tries: r.failed ? tries : tries - 1, at: now(), note: `寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}` } });
  return { action: done ? "sent" : "partial", runDate: c.runDate, result: r };
}

/* ---------------------------------------------------------------------
   交易性信件：確認信／歡迎信佇列
   --------------------------------------------------------------------- */
export async function runTransactional({ store, mailer, now = () => new Date().toISOString(), nowMs = Date.now, dryRun = false, recover = true, log = () => {} }) {
  let sent = 0, skipped = 0, failed = 0, requeued = 0;
  let transportError = null;

  /* 0. 復原：先前因「寄信主機連不上」被標成 failed 的紀錄（不是收件人的問題）重新排入佇列。
        2026-12-02 之前這類失敗會累計 3 次後停手，SMTP 修好後也不會再寄。 */
  if (!dryRun && recover) {   // recover=false：本輪不查（常駐輪詢每 2 分鐘一次，復原只需每小時查一次，省 Firestore 讀取）
    for (const rec of await store.listByField("mailState", "failed")) {
      if (!TRANSPORT_ERR_RE.test(String(rec.lastError || ""))) continue;
      const back = rec.status === "pending" ? "need_confirm" : (rec.status === "confirmed" && !rec.welcomeSentAt) ? "need_welcome" : null;
      if (!back) continue;
      await store.update(rec.token, { mailState: back, retries: 0, lastError: "", updatedAt: now() });
      requeued++;
      log(`↻ ${rec.email}：先前因寄信主機連線失敗而停寄，重新排入佇列`);
    }
  }

  // unsubToken：一鍵退訂表頭要指向「生效中」的那筆；重複訂閱通知的收件紀錄本身
  // 即將標為 duplicate，若表頭指向它，讀者按退訂會打到一筆死紀錄、什麼都不會發生。
  const deliver = async (rec, mail, { unsubToken }) => {
    const headers = unsubToken ? unsubHeaders(unsubToken) : {};
    if (dryRun) { log(`[dry-run] → ${rec.email} 「${mail.subject}」`); return; }
    await mailer.send({ to: rec.email, subject: mail.subject, html: mail.html, text: mail.text, headers });
  };
  const markFail = async (rec, e) => {
    if (isTransportError(e)) {
      // 主機層級失敗：保留在佇列、不扣收件人的重試次數，本輪中止
      failed++;
      transportError = String(e.message || e).slice(0, 200);
      log(`✗ ${rec.email}：${e.message}（寄信主機問題，保留在佇列）`);
      await store.update(rec.token, { lastError: transportError, updatedAt: now() });
      return;
    }
    const retries = Number(rec.retries || 0) + 1;
    failed++;
    log(`✗ ${rec.email}：${e.message}（第 ${retries} 次）`);
    await store.update(rec.token, {
      retries,
      lastError: String(e.message || e).slice(0, 300),
      mailState: retries >= MAX_RETRIES ? "failed" : rec.mailState,
      updatedAt: now(),
    });
  };

  /* 1. 確認信 */
  // 依建立時間由舊到新處理：同一輪內同 Email 送出兩次時，先到的那筆成為「原本那一筆」
  const pending = (await store.listByField("mailState", "need_confirm")).sort(elderFirst).slice(0, BATCH);
  for (const rec of pending) {
    if (transportError) break;
    try {
      if (rec.confirmSentAt && nowMs() - Date.parse(rec.confirmSentAt) < RESEND_COOLDOWN_MS) { skipped++; continue; }
      if (rec.status === "duplicate") { await store.update(rec.token, { mailState: "idle", updatedAt: now() }); skipped++; continue; }
      // 同 email 已有生效中的訂閱 → 不再產生第二份，改寄「已在名單」通知
      const same = await store.listByField("email", rec.email);
      const live = same.filter((d) => d.token !== rec.token && d.status === "confirmed").sort(elderFirst)[0];
      if (live) {
        await deliver(rec, duplicateMail(rec, live.token), { unsubToken: live.token });
        await store.update(rec.token, { status: "duplicate", mailState: "idle", updatedAt: now() });
        sent++; continue;
      }
      // 同 email 已有較早的「待確認」→ 併入那一筆：沿用這次勾選的節奏／主題，確認連結只留一個。
      // 冷卻期內不重寄（也避免有人拿別人的 Email 連續送出、灌爆對方信箱）。
      const elder = same.filter((d) => d.token !== rec.token && d.status === "pending" && elderFirst(d, rec) < 0).sort(elderFirst)[0];
      if (elder) {
        const merged = { cadence: normalizeCadence(rec.cadence), updatedAt: now() };
        if (rec.daily && typeof rec.daily === "object") merged.daily = normalizeDaily(rec.daily);
        if (rec.weekly && typeof rec.weekly === "object") merged.weekly = normalizeWeekly(rec.weekly);
        if (rec.monthly && typeof rec.monthly === "object") merged.monthly = normalizeMonthly(rec.monthly);
        const cooling = elder.confirmSentAt && nowMs() - Date.parse(elder.confirmSentAt) < RESEND_COOLDOWN_MS;
        if (cooling) { skipped++; }
        else {
          await deliver(elder, confirmMail({ ...elder, ...merged }), { unsubToken: null });
          Object.assign(merged, { mailState: "idle", confirmSentAt: now(), retries: 0 });
          sent++;
        }
        await store.update(elder.token, merged);
        await store.update(rec.token, { status: "duplicate", mailState: "idle", updatedAt: now() });
        continue;
      }
      await deliver(rec, confirmMail(rec), { unsubToken: null });
      await store.update(rec.token, { mailState: "idle", confirmSentAt: now(), retries: 0, updatedAt: now() });
      sent++;
    } catch (e) { await markFail(rec, e); }
  }

  /* 2. 歡迎信 */
  const welcome = transportError ? [] : (await store.listByField("mailState", "need_welcome")).slice(0, BATCH);
  for (const rec of welcome) {
    if (transportError) break;
    try {
      if (rec.status !== "confirmed") { await store.update(rec.token, { mailState: "idle" }); skipped++; continue; }
      // 確認當下同 email 已有另一筆訂閱中（例如舊的待確認連結、或管理者已手動加入）→ 這筆不生效
      const live = (await store.listByField("email", rec.email))
        .filter((d) => d.token !== rec.token && d.status === "confirmed" && elderFirst(d, rec) < 0).sort(elderFirst)[0];
      if (live) {
        await deliver(rec, duplicateMail(rec, live.token), { unsubToken: live.token });
        await store.update(rec.token, { status: "duplicate", mailState: "idle", updatedAt: now() });
        sent++; continue;
      }
      await deliver(rec, welcomeMail(rec), { unsubToken: rec.token });
      await store.update(rec.token, { mailState: "idle", welcomeSentAt: now(), retries: 0, updatedAt: now() });
      sent++;
    } catch (e) { await markFail(rec, e); }
  }

  const out = { sent, skipped, failed };
  if (requeued) out.requeued = requeued;
  if (transportError) out.transportError = transportError;
  return out;
}

/* ---------------------------------------------------------------------
   電子報本文
   --------------------------------------------------------------------- */

/** 挑出要寄的那一期；草稿不寄、排程未到不寄。回傳 { issue } 或 { error }。 */
export function selectIssue(issues, kind, no, nowMs = Date.now()) {
  const list = (issues || []).filter((i) => i && i.kind === kind);
  if (!list.length) return { error: `找不到任何「${kind}」` };
  // 與前台 aurora-data.js 的 issueVisible 同一條規則：草稿不算、排程要到時間
  const visible = (i) => {
    const st = i.pubStatus || "published";
    if (st === "published") return true;
    if (st === "scheduled") { const t = Date.parse(i.publishAt || ""); return isFinite(t) && t <= nowMs; }
    return false;
  };
  const newest = (arr) => [...arr].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || Number(b.no) - Number(a.no))[0];
  let issue;
  if (no) {
    issue = list.find((i) => String(i.no) === String(no));
    if (!issue) return { error: `找不到 ${kind} 第 ${no} 期` };
  } else {
    // 留空＝最新一期「可寄的」：草稿與未到時間的排程不算最新
    issue = newest(list.filter(visible));
    if (!issue) return { error: `「${kind}」沒有任何已發布的期別可寄` };
  }
  const st = issue.pubStatus || "published";
  if (st === "draft") return { error: `${kind} 第 ${issue.no} 期仍是草稿，請先在後台發布` };
  if (st === "scheduled" && !visible(issue)) return { error: `${kind} 第 ${issue.no} 期排程於 ${issue.publishAt || "?"} 發布，尚未到時間` };
  const blocks = Array.isArray(issue.blocks) ? issue.blocks : [];
  if (!blocks.length) return { error: `${kind} 第 ${issue.no} 期還沒有內文區塊` };
  return { issue, blocks };
}

/** 符合節奏的已確認讀者。特刊 → 全體。 */
export function targetsFor(subs, kind) {
  const key = KIND_CADENCE[kind] || null;
  // 先去重再看節奏：同 Email 以「原本那一筆」的偏好為準，不會收到兩份
  return uniqueByEmail((subs || []).filter((r) => r.status === "confirmed" && r.email))
    .filter((r) => (key ? !!normalizeCadence(r.cadence)[key] : true));
}

export async function runIssue({
  store, mailer, kind, no = "", testTo = "", dryRun = false,
  now = () => new Date().toISOString(), nowMs = Date.now, sleep = async () => {},
  maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const issues = await store.listIssuesByKind(kind);
  const picked = selectIssue(issues, kind, no, nowMs());
  if (picked.error) return { error: picked.error };
  const { issue, blocks } = picked;
  log(`本期：${kind} 第 ${issue.no} 期 · ${issue.date || "無日期"} · ${issue.title || "(無標題)"}（${blocks.length} 個區塊）`);

  const send = async (to, token) => {
    const mail = issueMail(issue, blocks, token);
    if (dryRun) { log(`  [dry-run] → ${to}　「${mail.subject}」`); return; }
    await mailer.send({ to, subject: mail.subject, html: mail.html, text: mail.text, headers: unsubHeaders(token) });
  };

  if (testTo) {
    await send(testTo, "TEST-TOKEN");
    log(`試寄完成 → ${testTo}（未寫入寄送紀錄）`);
    return { test: true, issue: { kind, no: issue.no } };
  }

  const targets = targetsFor(await store.listByField("status", "confirmed"), kind);
  const campaignId = `${kind}-${issue.no}`;
  const camp = (await store.getCampaign(campaignId)) || null;
  const already = new Set((camp && camp.sentTo) || []);
  const queue = targets.filter((r) => !already.has(r.email));
  log(`符合節奏：${targets.length} 人；已寄過 ${already.size} 人；本輪待寄 ${queue.length} 人`);
  if (!queue.length) return { done: true, sent: 0, remain: 0, targets: targets.length };

  const batch = queue.slice(0, maxPerRun);
  const sentNow = [], failures = [];
  for (const r of batch) {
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
      campaignId, kind, no: String(issue.no), title: issue.title || "", date: issue.date || "",
      cadenceKey: KIND_CADENCE[kind] || "all",
      sentTo, sentCount: sentTo.length, targetCount: targets.length,
      failures: failures.slice(0, 50),
      startedAt: (camp && camp.startedAt) || now(),
      updatedAt: now(),
      finishedAt: sentTo.length >= targets.length ? now() : null,
    });
  }
  const remain = queue.length - sentNow.length - failures.length;   // 含因主機問題中止而沒寄到的人
  return { done: remain === 0, sent: sentNow.length, failed: failures.length, remain, targets: targets.length };
}

/* ---------------------------------------------------------------------
   日報：今日關注動態摘要（data/focus.json → 依讀者勾選的主題各寄一封）
   ---------------------------------------------------------------------
   每個主題記「上次寄到哪一天」（aurora_subscribers_meta/runner.digestLastSent），
   只寄比它新的內容：選股雷達 23:00 才產出，隔天早上那封會帶到，不會漏也不會重複。
   同一輪重跑沿用 aurora_campaigns/今日關注-<YYYYMMDD>[-am|-pm] 記下的那批內容續寄。
   自動寄送一天兩輪（DIGEST_SLOTS：台北 08:20、21:15），由 social-publish.yml 常駐輪詢每 2 分鐘呼叫
   digest-auto.mjs → digestDecision() 判斷；手動觸發（newsletter-send.yml）不帶 slot。 */
export const DIGEST_KIND = "今日關注";

/** focus.json 的卡片 → [{ k, label, title, summary, link, date }]；認不出主題或日期的略過。 */
export function focusItems(focus) {
  const out = [];
  for (const it of (focus && focus.items) || []) {
    const link = String((it && it.link) || "");
    const topic = DAILY_TOPICS.find((t) => link.split(/[?#]/)[0].endsWith("/" + t.page));
    const m = String((it && it.meta) || "").match(/^(\d{4})\.(\d{2})\.(\d{2})/);
    if (!topic || !m || out.some((o) => o.k === topic.k)) continue;
    // 多數卡片的 title 就是主題名稱；這時改用 desc 當標題，信裡才不會同一個名稱連寫兩次
    const title = String(it.title || "");
    out.push({
      // 交付連結、寫入結果、本機路徑等內部作業資訊不寄給讀者（reader-safe.mjs）
      k: topic.k, label: topic.label, title: stripInternal(title && title !== topic.label ? title : String(it.desc || topic.label)) || topic.label,
      summary: stripInternal(String(it.summary || it.desc || "")), link, date: `${m[1]}.${m[2]}.${m[3]}`,
    });
  }
  return DAILY_TOPICS.map((t) => out.find((o) => o.k === t.k)).filter(Boolean);
}

/** 這位讀者在這批內容裡要收的項目（需訂日報）。 */
export function digestItemsFor(rec, items) {
  if (!rec || rec.status !== "confirmed" || !rec.email || !normalizeCadence(rec.cadence).day) return [];
  const want = normalizeDaily(rec.daily);
  return items.filter((i) => want[i.k]);
}

export async function runDigest({
  store, mailer, focus, date, slot = "", testTo = "", dryRun = false,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  if (!/^\d{8}$/.test(String(date || ""))) return { error: "未指定台北日期（YYYYMMDD）" };
  const all = focusItems(focus);
  if (!all.length) return { error: "data/focus.json 沒有可辨識的今日關注動態" };

  const send = async (to, token, items) => {
    const mail = digestMail(items, token, date);
    if (dryRun) { log(`  [dry-run] → ${to}　「${mail.subject}」（${items.map((i) => i.label).join("、")}）`); return; }
    await mailer.send({ to, subject: mail.subject, html: mail.html, text: mail.text, headers: unsubHeaders(token) });
  };

  if (testTo) {
    await send(testTo, "TEST-TOKEN", all);
    log(`試寄完成 → ${testTo}（全部主題都帶，未寫入寄送紀錄）`);
    return { test: true };
  }

  const campaignId = `${DIGEST_KIND}-${date}${slot ? "-" + slot : ""}`;
  const camp = (await store.getCampaign(campaignId)) || null;
  const meta = (await store.getMeta()) || {};
  const lastSent = meta.digestLastSent || {};
  const items = camp && Array.isArray(camp.items) && camp.items.length
    ? camp.items
    : all.filter((i) => i.date > String(lastSent[i.k] || ""));
  log(`本輪內容：${items.length ? items.map((i) => `${i.label}（${i.date}）`).join("、") : "無新內容"}`);
  if (!items.length) return { done: true, sent: 0, remain: 0, targets: 0, empty: true };

  const targets = uniqueByEmail((await store.listByField("status", "confirmed")).filter((r) => r.email))
    .map((r) => ({ r, own: digestItemsFor(r, items) })).filter((x) => x.own.length);
  const already = new Set((camp && camp.sentTo) || []);
  const queue = targets.filter((x) => !already.has(x.r.email));
  log(`訂閱日報且有勾選到本輪主題：${targets.length} 人；已寄過 ${already.size} 人；本輪待寄 ${queue.length} 人`);

  const batch = queue.slice(0, maxPerRun);
  const sentNow = [], failures = [];
  for (const { r, own } of batch) {
    try { await send(r.email, r.token, own); sentNow.push(r.email); }
    catch (e) {
      failures.push({ email: r.email, error: String(e.message || e).slice(0, 200) }); log(`  ✗ ${r.email}：${e.message}`);
      if (isTransportError(e)) { log("::warning::寄信主機連不上或登入被拒，本輪中止（未寄的人下一輪續寄）"); break; }
    }
    await sleep(SEND_INTERVAL_MS);
  }

  if (!dryRun) {
    const sentTo = [...already, ...sentNow];
    await store.setCampaign(campaignId, {
      campaignId, kind: DIGEST_KIND, no: date, title: items.map((i) => i.label).join("、"), date,
      cadenceKey: "day", items,
      sentTo, sentCount: sentTo.length, targetCount: targets.length,
      failures: failures.slice(0, 50),
      startedAt: (camp && camp.startedAt) || now(),
      updatedAt: now(),
      finishedAt: sentTo.length >= targets.length ? now() : null,
    });
    // 這批內容已定案（寫進 campaign），之後的日期不再重複帶到
    const next = { ...lastSent };
    for (const i of items) if (i.date > String(next[i.k] || "")) next[i.k] = i.date;
    await store.setMeta({ digestLastSent: next });
  }
  const remain = queue.length - sentNow.length - failures.length;   // 含因主機問題中止而沒寄到的人
  return { done: remain === 0, sent: sentNow.length, failed: failures.length, remain, targets: targets.length };
}

/* ---------- 自動寄送時程（台北時間；純邏輯） ----------
   at／until／deadline 為當日第幾分鐘。until 是補寄期限：常駐輪詢中斷後恢復，仍在期限內就補寄。
   waitFor：平日要等該主題當天的內容上線才寄（盤前速報 06:30 產出、實測 06:53～07:58 上到網站），
   等到 deadline 仍未到就先寄其他主題——休市日沒有盤前速報，也是走這條路。 */
export const DIGEST_SLOTS = [
  { k: "am", label: "早上", at: 8 * 60 + 20, until: 11 * 60, waitFor: "prebrief", deadline: 8 * 60 + 50 },
  { k: "pm", label: "晚上", at: 21 * 60 + 15, until: 23 * 60 + 30 },
];
export const DIGEST_MAX_TRIES = 3;

export function taipeiParts(nowMs) {
  const d = new Date(nowMs + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  const y = d.getUTCFullYear(), m = p(d.getUTCMonth() + 1), day = p(d.getUTCDate());
  return { date: `${y}${m}${day}`, dotted: `${y}.${m}.${day}`, minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay() };
}

/** 現在落在哪一輪的寄送時段；不在任何時段回傳 null（呼叫端可直接結束，不必碰 Firestore）。 */
export function digestSlotAt(nowMs) {
  const t = taipeiParts(nowMs);
  return DIGEST_SLOTS.find((s) => t.minutes >= s.at && t.minutes < s.until) || null;
}

/**
 * 這一刻該不該寄。auto＝aurora_subscribers_meta/runner.digestAuto：{ am: { date, done, tries }, pm: {...} }
 * 回傳 action：idle（不在時段）／done（本輪已完成或已試滿次數）／wait（等盤前速報）／send。
 */
export function digestDecision({ nowMs, focus, auto }) {
  const slot = digestSlotAt(nowMs);
  if (!slot) return { action: "idle" };
  const t = taipeiParts(nowMs);
  const st = (auto || {})[slot.k] || {};
  const base = { slot: slot.k, label: slot.label, date: t.date, tries: st.date === t.date ? Number(st.tries || 0) : 0 };
  if (st.date === t.date && (st.done || Number(st.tries || 0) >= DIGEST_MAX_TRIES)) return { ...base, action: "done" };
  if (slot.waitFor && t.dow >= 1 && t.dow <= 5 && t.minutes < slot.deadline) {
    const item = focusItems(focus).find((i) => i.k === slot.waitFor);
    if (!item || item.date !== t.dotted) {
      const name = DAILY_TOPICS.find((x) => x.k === slot.waitFor).label;
      return { ...base, action: "wait", reason: `等「${name}」${t.dotted} 上線（最晚等到 ${Math.floor(slot.deadline / 60)}:${String(slot.deadline % 60).padStart(2, "0")}）` };
    }
  }
  return { ...base, action: "send" };
}

/**
 * 自動寄送一次輪詢（digest-auto.mjs 的全部決策；store／mailer／loadFocus 皆注入，可測）。
 * 每輪結果記在 meta.digestAuto[slot] = { date, done, tries, at, note }。
 * 名單超過單輪上限（remain > 0、無失敗）是正常續寄，不算一次失敗嘗試。
 */
export async function runDigestAuto({
  store, mailer, loadFocus, nowMs = Date.now(), dryRun = false, mailReady = true,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  if (!digestSlotAt(nowMs)) return { action: "idle" };          // 不在寄送時段：不碰 Firestore
  // 這支在公開 repo 的 Actions 裡無人看管地跑：日誌不可出現讀者 Email
  log = maskedLog(log);
  const auto = ((await store.getMeta()) || {}).digestAuto || {};
  const focus = await loadFocus();
  const d = digestDecision({ nowMs, focus, auto });
  if (d.action !== "send") { if (d.action === "wait") log(`今日關注動態（${d.label}）：${d.reason}`); return d; }

  const record = async (done, note, countTry = true) => {
    if (dryRun) return;
    await store.setMeta({ digestAuto: { ...auto, [d.slot]: { date: d.date, done, tries: d.tries + (countTry ? 1 : 0), at: now(), note: String(note).slice(0, 200) } } });
  };
  if (!mailReady && !dryRun) {
    log(`::warning::今日關注動態（${d.label}）未寄：未設定寄信 Secrets`);
    await record(false, "未設定寄信 Secrets");
    return { ...d, action: "failed" };
  }
  log(`今日關注動態（${d.label}，${d.date}）自動寄送開始${dryRun ? "（dry-run）" : ""}，第 ${d.tries + 1} 次`);
  let r;
  try { r = await runDigest({ store, mailer, focus, date: d.date, slot: d.slot, dryRun, now, sleep, maxPerRun, log }); }
  catch (e) { r = { error: String(e.message || e) }; }
  if (r.error) { log(`::warning::今日關注動態（${d.label}）未寄：${r.error}`); await record(false, r.error); return { ...d, action: "failed", result: r }; }
  if (r.empty) { log(`今日關注動態（${d.label}）：各主題都沒有新內容，本輪不寄`); await record(true, "無新內容"); return { ...d, action: "sent", result: r }; }
  const done = r.done && !r.failed;
  log(`今日關注動態（${d.label}）：寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}${done ? "，本輪完成" : "，下一次輪詢續寄"}`);
  if (r.failed) log(`::warning::今日關注動態（${d.label}）有 ${r.failed} 封寄送失敗`);
  await record(done, `寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}`, !!r.failed);
  return { ...d, action: "sent", result: r };
}
