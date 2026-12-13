/* =====================================================================
   極光日報・每日來一股 — 檢查是否有「該補登卻還沒補登」的送審包（2026-12-14）。

   由 social-publish.yml 常駐輪詢的 dailypick_sync 約每 10 分鐘呼叫：
     node scripts/dailypick/backfill-due.mjs --dir .content --ref HEAD --history <main 的 history.json>
   輸出「due <資料夾…>」表示 content 分支已有送審包、產出逾 45 分鐘、main 的分析紀錄卻仍沒有
   → 呼叫端觸發 focus-update.yml，由 update-latest.mjs 補登並更新前台。沒有則輸出「ok」。

   為什麼需要：social-publish 在送審包一進 content 分支就觸發 focus-update，但那時還在
   45 分鐘寬限內不會補登；之後只能等 focus-update 每 3 小時的 cron，而 GitHub 排程常被延後或略過
   （2026-12-13 智邦 2345 送審包 18:50 產出、18:52 觸發後就再沒有執行，前台停在 12/11 奇鋐）。
   判斷與 update-latest.mjs 共用 latest-core.mjs 的 missingRecords，兩邊條件一致。
   ===================================================================== */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { CONTENT_ROOT, missingRecords } from "./latest-core.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DIR = arg("--dir", ".");
const REF = arg("--ref", "HEAD");
const HISTORY = arg("--history", "data/dailypick/history.json");

const git = (...a) => execFileSync("git", ["-C", DIR, "-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

let history;
try { history = JSON.parse(readFileSync(HISTORY, "utf8")); }
catch { console.log("skip 讀不到分析紀錄"); process.exit(0); }

let tree = [];
try { tree = git("ls-tree", "-r", "--name-only", REF, CONTENT_ROOT + "/").split("\n").filter(Boolean); }
catch { console.log("skip 讀不到 content 分支"); process.exit(0); }
const readText = (path) => { try { return tree.includes(path) ? git("show", `${REF}:${path}`) : ""; } catch { return ""; } };

const miss = missingRecords({ history, tree, readText });
console.log(miss.length ? `due ${miss.map((r) => `${r.folder}（${r.code} ${r.name}）`).join(" ")}` : "ok");
