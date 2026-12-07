/* 常看 YouTube 重點筆記 · 排程補位（scripts/ytnotes/slot.mjs）＋ workflow 接線。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SLOTS, decide } from "./slot.mjs";
import { slotLabel } from "../podnotes/slot.mjs";

const tpe = (s) => Date.parse(s + "+08:00");
const root = new URL("../../", import.meta.url);

test("時點與 ytnotes.yml 的 cron（UTC）一致", () => {
  const yml = readFileSync(new URL(".github/workflows/ytnotes.yml", root), "utf8");
  const crons = [...yml.matchAll(/cron:\s*"(\d+) (\d+) \* \* \*"/g)].map((m) => {
    const h = (Number(m[2]) + 8) % 24; return `${String(h).padStart(2, "0")}:${String(m[1]).padStart(2, "0")}`;
  }).sort();
  assert.deepEqual(crons, [...SLOTS].sort());
});

test("07:37 那輪到 09:00 還沒執行 → 補位；已有執行或太早、太晚 → 不補", () => {
  const d = decide(tpe("2026-12-08T09:00:00"), ["2026-12-07T14:40:00Z"]);
  assert.equal(d.due, true);
  assert.equal(slotLabel(d.slot), "2026-12-08 07:37");
  assert.equal(decide(tpe("2026-12-08T09:00:00"), ["2026-12-08T00:10:00Z"]).due, false);   // 08:10 已跑
  assert.equal(decide(tpe("2026-12-08T07:40:00"), []).due, false);                          // 寬限 8 分鐘內
  assert.equal(decide(tpe("2026-12-08T11:30:00"), []).due, false);                          // 超過 200 分鐘
  assert.equal(slotLabel(decide(tpe("2026-12-08T06:00:00"), []).slot), "2026-12-07 22:37"); // 第一個時點之前＝昨天最後一個
});

test("social-publish.yml 常駐輪詢接上 ytnotes_sync，行為測試含本檔", () => {
  const yml = readFileSync(new URL(".github/workflows/social-publish.yml", root), "utf8");
  assert.match(yml, /ytnotes_sync\(\) \{/);
  assert.match(yml, /node scripts\/ytnotes\/slot\.mjs \$runs/);
  assert.match(yml, /gh workflow run ytnotes\.yml/);
  assert.match(yml, /\n\s+ytnotes_sync\n/);
  assert.match(yml, /scripts\/ytnotes\/slot\.test\.mjs/);
});
