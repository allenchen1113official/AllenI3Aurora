/* 偵察蜂 · 排程補位：GitHub cron 實測常延後 2～7 小時，由 social-publish.yml 常駐輪詢的 scout_sync 準時觸發。
   台北 04:40 起當天還沒跑過就觸發（scout.mjs 會等到 05:00 才寄），其餘時間距上次 110 分鐘以上就觸發以累積熱搜。
   用法：node scripts/hive/scout-slot.mjs <created_at,conclusion …>（scout.yml 在 main 最近幾次執行）→ 該觸發時印「due <原因>」 */
import { SEND_HOUR, READY_MIN, taipei } from "./scout-core.mjs";

export function decide(now, runs) {
  const list = runs.map((r) => { const [at, result] = r.split(","); return { at: Date.parse(at), failed: /failure|timed_out|cancelled/.test(result || "") }; }).filter((r) => r.at);
  const last = Math.max(0, ...list.map((r) => r.at));
  const ready = Date.parse(`${taipei(now).slice(0, 10)}T00:00:00+08:00`) + (SEND_HOUR * 60 - READY_MIN) * 60e3;
  if (now >= ready) {
    const today = list.filter((r) => r.at >= ready);
    if (!today.length) return "今天寄信";
    // 今天那輪失敗：隔 10 分鐘再試，最多 3 次，之後回到每 110 分鐘一次
    if (today.every((r) => r.failed) && today.length < 3 && now - last >= 10 * 60e3) return "今天寄信失敗，重試";
  }
  return now - last >= 110 * 60e3 ? "累積熱搜" : "";
}
if (import.meta.url === `file://${process.argv[1]}`) { const d = decide(Date.now(), process.argv.slice(2)); if (d) console.log(`due ${d}`); }
