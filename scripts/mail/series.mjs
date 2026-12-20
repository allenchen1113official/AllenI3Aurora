/* =====================================================================
   週報／月報的「其他系列」寄信（2026-12-20）
     週報 · 台股大戶籌碼週報    data/weekly-focus.json 的 whales[]（update-weekly-focus.mjs 從 content 分支產出）
     月報 · 極光月報・營收三升選股 data/revenue3up.json（update-revenue3up.mjs 從 content 分支產出）
   讀者在訂閱頁／偏好中心勾選（aurora_subscribers.weekly.whale／monthly.rev3；沒有欄位的舊訂閱＝全收）。
   純邏輯（與 Firestore／SMTP 解耦），比照艾倫極光週報／月報：core.mjs 的 runWeekly／runWeeklyAuto、monthly.mjs。

   自動寄送：social-publish.yml 常駐輪詢每 2 分鐘呼叫 series-auto.mjs，條件全部成立才寄：
     1. 台北 08:00–22:00
     2. 最新一期出刊 MAX_AGE 天內（舊期別不自動補寄）
     3. PilotOne 那筆貼文（aurora_social_posts/cs_<PilotOne 主題>_<送審資料夾>）至少一個平台已發布
        —— 資料在送審包匯入時就更新，早於人工核准；核准發布才代表內容可以寄給讀者
   每期只寄一次（aurora_campaigns/<campaign>），失敗最多試 3 次，狀態 aurora_subscribers_meta/runner.<metaKey>。
   ===================================================================== */
import { topicTargets, unsubHeaders, isTransportError, taipeiParts, postPublished, MAX_PER_RUN, SEND_INTERVAL_MS } from "./core.mjs";
import { whaleMail, revenue3upMail } from "./template.mjs";

const ymd8 = (v) => /^\d{8}$/.test(String(v || ""));

export const SERIES = {
  whale: {
    name: "台股大戶籌碼週報", kind: "週報", topic: "whale", metaKey: "whaleAuto", maxAgeDays: 3,
    data: "data/weekly-focus.json", envOff: "WHALE_AUTO",
    list: (d) => ((d && d.whales) || []).filter((w) => w && ymd8(w.folder) && (w.headline || w.title)),
    idOf: (w) => String(w.folder),
    dateOf: (w) => String(w.folder),
    postId: (w) => `cs_tw-whale-weekly_${w.folder}`,
    campaign: (w) => `週報-whale-${w.folder}`,
    title: (w) => w.headline || w.title,
    hint: "期別日期如 20261219",
    mail: whaleMail,
  },
  rev3: {
    name: "極光月報・營收三升選股", kind: "月報", topic: "rev3", metaKey: "rev3Auto", maxAgeDays: 7,
    data: "data/revenue3up.json", envOff: "REV3_AUTO",
    list: (d) => [d && d.latest, ...((d && d.history) || [])]
      .filter((r, i, a) => r && /^\d{6}$/.test(String(r.month || "")) && ymd8(r.runDate) && a.findIndex((x) => x && x.month === r.month) === i),
    idOf: (r) => String(r.month),
    dateOf: (r) => String(r.runDate),
    postId: (r) => `cs_revenue3up_${ymd8(r.folder) ? r.folder : r.runDate}`,
    campaign: (r) => `月報-revenue3up-${r.month}`,
    title: (r) => `${r.label}・營收三升選股`,
    hint: "營收月份如 202611",
    mail: revenue3upMail,
  },
};

export function selectSeries(def, data, no = "") {
  const all = def.list(data);
  if (!all.length) return { error: `${def.data} 沒有已出刊的${def.name}` };
  const want = String(no || "").trim();
  if (!want) return { issue: all[0] };
  const hit = all.find((x) => def.idOf(x) === want || def.dateOf(x) === want);
  return hit ? { issue: hit } : { error: `找不到${def.name}「${no}」（可填${def.hint}）` };
}

export async function runSeries({
  def, store, mailer, load, no = "", testTo = "", dryRun = false,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const picked = selectSeries(def, await load(), no);
  if (picked.error) return { error: picked.error };
  const it = picked.issue;
  log(`本期：${def.name} · ${def.idOf(it)} · ${def.title(it)}`);
  const send = async (to, token) => {
    const mail = def.mail(it, token);
    if (dryRun) { log(`  [dry-run] → ${to}　「${mail.subject}」`); return; }
    await mailer.send({ to, subject: mail.subject, html: mail.html, text: mail.text, headers: unsubHeaders(token) });
  };
  const campaignId = def.campaign(it);
  if (testTo) {
    await send(testTo, "TEST-TOKEN");
    log(`試寄完成 → ${testTo}（未寫入寄送紀錄）`);
    return { test: true, issue: { kind: def.kind, no: campaignId } };
  }
  const targets = topicTargets(await store.listByField("status", "confirmed"), def.kind, def.topic);
  const camp = (await store.getCampaign(campaignId)) || null;
  const already = new Set((camp && camp.sentTo) || []);
  const queue = targets.filter((r) => !already.has(r.email));
  log(`訂閱${def.name}：${targets.length} 人；已寄過 ${already.size} 人；本輪待寄 ${queue.length} 人`);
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
      campaignId, kind: def.kind, no: campaignId.replace(/^[^-]+-/, ""), title: def.title(it), date: def.dateOf(it),
      cadenceKey: def.kind === "週報" ? "week" : "month", topic: def.topic, sentTo, sentCount: sentTo.length, targetCount: targets.length,
      failures: failures.slice(0, 50),
      startedAt: (camp && camp.startedAt) || now(), updatedAt: now(),
      finishedAt: sentTo.length >= targets.length ? now() : null,
    });
  }
  const remain = queue.length - sentNow.length - failures.length;
  return { done: remain === 0 && !failures.length, sent: sentNow.length, failed: failures.length, remain, targets: targets.length };
}

export const SERIES_AUTO_WINDOW = { from: 8 * 60, until: 22 * 60 };
export const SERIES_MAX_TRIES = 3;
const ymdToMs = (y) => Date.UTC(Number(y.slice(0, 4)), Number(y.slice(4, 6)) - 1, Number(y.slice(6, 8)));

/** 不碰 Firestore 的前置判斷：現在該不該檢查這一期。 */
export function seriesAutoCandidate({ def, nowMs, data }) {
  const t = taipeiParts(nowMs);
  if (t.minutes < SERIES_AUTO_WINDOW.from || t.minutes >= SERIES_AUTO_WINDOW.until) return { action: "idle", reason: "時段外" };
  const picked = selectSeries(def, data);
  if (picked.error) return { action: "idle", reason: picked.error };
  const it = picked.issue;
  const age = Math.round((ymdToMs(t.date) - ymdToMs(def.dateOf(it))) / 86400000);
  if (age < 0 || age > def.maxAgeDays) return { action: "idle", reason: `最新一期已出刊 ${age} 天，不自動寄` };
  return { action: "check", issue: it, id: def.idOf(it), postId: def.postId(it) };
}

export async function runSeriesAuto({
  def, store, mailer, load, nowMs = Date.now(), dryRun = false, mailReady = true,
  now = () => new Date().toISOString(), sleep = async () => {}, maxPerRun = MAX_PER_RUN, log = () => {},
}) {
  const data = await load();
  const c = seriesAutoCandidate({ def, nowMs, data });
  if (c.action !== "check") return c;
  const st = ((await store.getMeta()) || {})[def.metaKey] || {};
  const same = st.id === c.id;
  if (same && (st.done || Number(st.tries || 0) >= SERIES_MAX_TRIES)) return { action: "done", id: c.id };
  if (!postPublished(await store.getSocialPost(c.postId))) return { action: "wait", id: c.id, reason: "PilotOne 尚未發布這一期" };
  const tries = (same ? Number(st.tries || 0) : 0) + 1;
  const record = async (done, note, n = tries) => { if (!dryRun) await store.setMeta({ [def.metaKey]: { id: c.id, done, tries: n, at: now(), note: String(note).slice(0, 200) } }); };
  if (!mailReady && !dryRun) { log(`::warning::${def.name}自動寄送：未設定寄信 Secrets`); await record(false, "未設定寄信 Secrets"); return { action: "failed", id: c.id }; }
  log(`${def.name}（${c.id}）自動寄送開始，第 ${tries} 次`);
  const r = await runSeries({ def, store, mailer, load: async () => data, no: c.id, dryRun, now, sleep, maxPerRun, log });
  if (r.error) { log(`::warning::${def.name}未寄：${r.error}`); await record(false, r.error); return { action: "failed", id: c.id, result: r }; }
  const done = !!r.done && !r.failed;
  log(`${def.name}（${c.id}）：寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}${done ? "，本期完成" : "，下一次輪詢續寄"}`);
  if (r.failed) log(`::warning::${def.name}有 ${r.failed} 封寄送失敗`);
  // 名單分批續寄不算失敗：沒有失敗時不累計次數
  await record(done, `寄出 ${r.sent}、失敗 ${r.failed || 0}、尚餘 ${r.remain}`, r.failed ? tries : tries - 1);
  return { action: done ? "sent" : "partial", id: c.id, result: r };
}
