#!/usr/bin/env node
// PostToolUse（Edit|Write）：檢查 CLAUDE.md 與 .claude/rules 的專案規則。
//   必須處理（exit 2，訊息回給 Claude）：排程 cron 缺台北時間註解、firestore.rules 版次未遞增。
//   提醒（additionalContext）：UTC「今天」寫法、新 workflow 未登記 registry、手改排程產生的 data 檔。
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { readInput, relPath, writtenText, git, ROOT, isMain } from "./lib.mjs";

const UTC_TODAY = /new Date\(\s*\)\.toISOString\(\)\s*\.(slice\(\s*0\s*,\s*10\s*\)|split\(\s*["']T["']\s*\))/;

/** 指定了固定小時、卻沒有「# 台北…」註解的 cron 行（回傳行號與內容）。
    小時欄是 * 或 *∕N 的間隔排程與時區無關，不要求註解。 */
export function cronWithoutTaipei(yaml) {
  const out = [];
  yaml.split("\n").forEach((line, i) => {
    const m = /^\s*-\s*cron\s*:\s*["']?([^"'#]+)["']?/.exec(line);
    if (!m || /#.*台北/.test(line)) return;
    const hour = m[1].trim().split(/\s+/)[1] || "";
    if (/^\*(\/\d+)?$/.test(hour)) return;
    out.push(`第 ${i + 1} 行：${line.trim()}`);
  });
  return out;
}

export const rulesVersion = (text) => {
  const m = /規則版次：r(\d+)/.exec(text || "");
  return m ? Number(m[1]) : null;
};

/** 回傳 { errors, notes }。prev* 為比較基準（git 內的上一版），供測試注入。 */
export function checkEdit({ file, text, written, prevRules, registry }) {
  const errors = [], notes = [];
  if (/^\.github\/workflows\/[^/]+\.yml$/.test(file)) {
    const bad = cronWithoutTaipei(text);
    if (bad.length) errors.push(`${file} 有指定固定時刻的排程行缺「# 台北…」時間註解（GitHub cron 是 UTC，排程監控靠這個註解解析）：\n  ${bad.join("\n  ")}`);
    const name = file.split("/").pop();
    if (registry != null && !registry.includes(`"${name}"`)) notes.push(`${name} 尚未登記在 scripts/monitor/registry.mjs 的 WORKFLOWS；新增 workflow 時同步補上（並更新 AllenI3Aurora Agent 的監控清單）。`);
  }
  if (file === "firebase/firestore.rules") {
    if (!/^rules_version = '2';/.test(text)) errors.push("firestore.rules 首行必須是 rules_version = '2';（Firestore 語法版本，不可遞增）。");
    const cur = rulesVersion(text), prev = rulesVersion(prevRules);
    if (cur == null) errors.push("firestore.rules 檔頭缺「規則版次：rN」。");
    else if (prev != null && prevRules !== text && cur <= prev) errors.push(`firestore.rules 已修改但規則版次未遞增（上一版 r${prev}，目前 r${cur}）。把「規則版次」+1，並把「最後更新」改為台北時間（TZ=Asia/Taipei date "+%Y-%m-%d %H:%M"）加上本次變更簡述。`);
    notes.push("改了規則或寫入欄位：跑 node --test scripts/mail/rules-shape.test.mjs scripts/monitor/monitor.test.mjs（靜態比對前後台 payload 與規則白名單）。");
  }
  if (/\.(mjs|js|jsx)$/.test(file) && !/\.test\.mjs$/.test(file) && UTC_TODAY.test(written || "")) {
    notes.push(`${file} 新增了 new Date().toISOString() 取日期的寫法，這是 UTC 日期；若用來當「今天」，台北 08:00 前會差一天。改用 Intl.DateTimeFormat({ timeZone: "Asia/Taipei" }) 或 Date.now() + 8*3600*1000 再取 UTC 欄位。純時間戳（updatedAt）可維持 UTC。`);
  }
  if (/^data\/[^/]+\.json$/.test(file)) notes.push(`${file} 多半由排程腳本產生，手改會在下一輪被覆寫；要改內容請改來源或產生它的腳本。`);
  return { errors, notes };
}

if (isMain(import.meta.url)) {
  const input = await readInput();
  const file = relPath(input);
  const abs = file && join(ROOT, file);
  if (file && existsSync(abs)) {
    const text = readFileSync(abs, "utf8");
    let prevRules = null, registry = null;
    if (file === "firebase/firestore.rules") {
      const base = (git(["merge-base", "HEAD", "origin/main"]) || "").trim() || "HEAD";
      prevRules = git(["show", `${base}:${file}`]);
    }
    if (file.startsWith(".github/workflows/")) {
      try { registry = readFileSync(join(ROOT, "scripts/monitor/registry.mjs"), "utf8"); } catch { /* 沒有就略過 */ }
    }
    const { errors, notes } = checkEdit({ file, text, written: writtenText(input), prevRules, registry });
    if (errors.length) {
      process.stderr.write(["專案規則檢查未通過：", ...errors, ...notes].join("\n") + "\n");
      process.exit(2);
    }
    if (notes.length) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: notes.join("\n") } }));
    }
  }
}
