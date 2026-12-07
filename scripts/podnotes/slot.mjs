/* 常聽 Podcast 重點筆記 · 排程補位（2026-12-03）
   GitHub cron 實測延後數小時（台北 10:17 那輪常到下午才觸發），改由 social-publish.yml 常駐輪詢補位：
   每個時點（台北 10:17／13:47／20:17／22:47，與 podnotes.yml 的 cron 一致）到了之後，
   若 podnotes.yml 自該時點起還沒有任何一次執行（排程、手動、push 皆算），就以 workflow_dispatch 觸發。
   用法：node scripts/podnotes/slot.mjs <ISO 時間…>   （引數＝podnotes.yml 最近幾次執行的 created_at）
   輸出：該觸發時印出「due <台北 YYYY-MM-DD HH:MM>」，否則不輸出。 */
export const SLOTS = ["10:17", "13:47", "20:17", "22:47"];   // 台北時間，須與 .github/workflows/podnotes.yml 的 cron 一致
const TPE = 8 * 3600 * 1000;

/* 最近一個已到的時點（回傳 UTC 毫秒）；今天第一個時點之前＝昨天最後一個。 */
export function latestSlot(nowMs, slots = SLOTS) {
  const t = new Date(nowMs + TPE);
  const dayStart = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - TPE;
  const at = (base, hhmm) => { const [h, m] = hhmm.split(":").map(Number); return base + (h * 60 + m) * 60000; };
  const today = slots.map((s) => at(dayStart, s)).filter((ms) => ms <= nowMs);
  return today.length ? Math.max(...today) : at(dayStart - 86400000, slots[slots.length - 1]);
}

/* runs＝podnotes.yml 最近幾次執行的 created_at（ISO 字串）。該時點起已有執行就不觸發。
   時點過了 graceMin 分鐘才補位（讓準時的 cron 先跑）；超過 maxLateMin 就不補（留給下一個時點）。 */
export function slotDecision(nowMs, runs, { graceMin = 8, maxLateMin = 200, slots = SLOTS } = {}) {
  const slot = latestSlot(nowMs, slots);
  const late = (nowMs - slot) / 60000;
  if (late < graceMin || late > maxLateMin) return { due: false, slot };
  const served = (runs || []).some((r) => { const ms = Date.parse(r); return Number.isFinite(ms) && ms >= slot; });
  return { due: !served, slot };
}

export const slotLabel = (ms) => new Date(ms + TPE).toISOString().slice(0, 16).replace("T", " ");

if (import.meta.url === `file://${process.argv[1]}`) {
  const d = slotDecision(Date.now(), process.argv.slice(2));
  if (d.due) console.log(`due ${slotLabel(d.slot)}`);
}
