/* 常看 YouTube 重點筆記 · 排程補位（2026-12-07；比照 scripts/podnotes/slot.mjs）
   GitHub cron 常延後數小時，由 social-publish.yml 常駐輪詢的 ytnotes_sync 補位：時點到了 8 分鐘以上、
   ytnotes.yml 自該時點起沒有任何執行（排程、手動、push 皆算）就以 workflow_dispatch 觸發；超過 200 分鐘不補。
   用法：node scripts/ytnotes/slot.mjs <ISO 時間…>（引數＝ytnotes.yml 最近幾次執行的 created_at）→ 該觸發時印「due <台北時間>」。 */
import { slotDecision, slotLabel } from "../podnotes/slot.mjs";

export const SLOTS = ["07:37", "12:37", "18:37", "22:37"];   // 台北時間，須與 .github/workflows/ytnotes.yml 的 cron 一致
export const decide = (nowMs, runs) => slotDecision(nowMs, runs, { slots: SLOTS });

if (import.meta.url === `file://${process.argv[1]}`) {
  const d = decide(Date.now(), process.argv.slice(2));
  if (d.due) console.log(`due ${slotLabel(d.slot)}`);
}
