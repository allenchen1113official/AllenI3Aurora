/* 常聽 Podcast 重點筆記 · 排程補位（scripts/podnotes/slot.mjs）＋ workflow 接線。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { SLOTS, latestSlot, slotDecision, slotLabel } from "./slot.mjs";

const tpe = (s) => Date.parse(s + "+08:00");   // 台北時間字串 → UTC 毫秒
const root = new URL("../../", import.meta.url);

test("時點與 podnotes.yml 的 cron（UTC）一致", () => {
  const yml = readFileSync(new URL(".github/workflows/podnotes.yml", root), "utf8");
  const crons = [...yml.matchAll(/cron:\s*"(\d+) (\d+) \* \* \*"/g)].map((m) => {
    const h = (Number(m[2]) + 8) % 24; return `${String(h).padStart(2, "0")}:${String(m[1]).padStart(2, "0")}`;
  }).sort();
  assert.deepEqual(crons, [...SLOTS].sort());
});

test("latestSlot：取最近一個已到的台北時點；第一個時點之前算昨天最後一個", () => {
  assert.equal(slotLabel(latestSlot(tpe("2026-12-03T12:30:00"))), "2026-12-03 10:17");
  assert.equal(slotLabel(latestSlot(tpe("2026-12-03T13:47:00"))), "2026-12-03 13:47");
  assert.equal(slotLabel(latestSlot(tpe("2026-12-03T07:00:00"))), "2026-12-02 22:47");
  assert.equal(slotLabel(latestSlot(tpe("2026-12-03T23:59:00"))), "2026-12-03 22:47");
});

test("2026-12-03 實例：10:17 那輪到 12:30 都沒觸發（最後一次執行是 08:40）→ 補位", () => {
  const d = slotDecision(tpe("2026-12-03T12:30:00"), ["2026-12-03T00:40:23Z", "2026-12-02T14:42:32Z"]);
  assert.equal(d.due, true);
  assert.equal(slotLabel(d.slot), "2026-12-03 10:17");
});

test("該時點起已有執行（排程、手動或 push 皆算）→ 不重複觸發", () => {
  assert.equal(slotDecision(tpe("2026-12-03T12:30:00"), ["2026-12-03T04:31:00Z"]).due, false);
  assert.equal(slotDecision(tpe("2026-12-03T10:40:00"), ["2026-12-03T02:17:30Z"]).due, false);
});

test("時點剛到先等準時的 cron；隔太久不補（留給下一個時點）；沒有紀錄也補", () => {
  assert.equal(slotDecision(tpe("2026-12-03T10:20:00"), []).due, false);
  assert.equal(slotDecision(tpe("2026-12-03T10:26:00"), []).due, true);
  assert.equal(slotDecision(tpe("2026-12-03T07:00:00"), []).due, false);   // 昨晚 22:47 已過 8 小時
  assert.equal(slotDecision(tpe("2026-12-03T10:26:00"), ["不是日期"]).due, true);
});

test("命令列：該觸發才輸出 due", () => {
  const out = execFileSync(process.execPath, [new URL("scripts/podnotes/slot.mjs", root).pathname, new Date().toISOString()], { encoding: "utf8" });
  assert.equal(out.trim(), "");
});

test("social-publish.yml：常駐輪詢有 podnotes_sync，且 push 路徑含 slot.mjs", () => {
  const sp = readFileSync(new URL(".github/workflows/social-publish.yml", root), "utf8");
  assert.match(sp, /podnotes_sync\(\) \{/);
  assert.match(sp, /node scripts\/podnotes\/slot\.mjs/);
  assert.match(sp, /gh workflow run podnotes\.yml --ref main/);
  assert.match(sp, /progress_once; echo "::endgroup::"\n\s+podnotes_sync\n(?:\s+ytnotes_sync\n)?\s+submail_once/);
  assert.match(sp, /- "scripts\/podnotes\/slot\.mjs"/);
});
