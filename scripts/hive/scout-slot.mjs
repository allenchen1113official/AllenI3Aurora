/* 偵察蜂 · 排程補位：GitHub cron 實測常延後 2～7 小時，由 social-publish.yml 常駐輪詢的 scout_sync 準時觸發。
   台北 04:40 起當天還沒跑過就觸發（scout.mjs 會等到 05:00 才寄），其餘時間距上次 110 分鐘以上就觸發以累積熱搜。
   用法：node scripts/hive/scout-slot.mjs <ISO 時間…>（scout.yml 在 main 最近幾次執行的 created_at）→ 該觸發時印「due <原因>」 */
import { SEND_HOUR, READY_MIN, taipei } from "./scout-core.mjs";

export function decide(now, runs) {
  const last = Math.max(0, ...runs.map((t) => Date.parse(t)).filter(Number.isFinite));
  const ready = Date.parse(`${taipei(now).slice(0, 10)}T00:00:00+08:00`) + (SEND_HOUR * 60 - READY_MIN) * 60e3;
  if (now >= ready && last < ready) return "今天寄信";
  return now - last >= 110 * 60e3 ? "累積熱搜" : "";
}
if (import.meta.url === `file://${process.argv[1]}`) { const d = decide(Date.now(), process.argv.slice(2)); if (d) console.log(`due ${d}`); }
