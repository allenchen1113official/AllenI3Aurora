/* =====================================================================
   極光日報・每日來一股 — 更新前台「分析成果」data/dailypick/latest.json，
   並把首頁「今日關注動態」（data/focus.json）的每日來一股卡片同步到最新。

   由 focus-update.yml 執行（每 3 小時＋history.json 推送即觸發）：
     git fetch --depth 1 origin content:refs/remotes/origin/content
     node scripts/dailypick/update-latest.mjs [--ref origin/content] [--today YYYYMMDD]

   讀 data/dailypick/history.json 與 content 分支的 PilotOne 送審包
   （content/dailypick/<YYYYMMDD>/），純邏輯在 latest-core.mjs。
   content 分支讀不到時只用 history.json 的摘要；任何失敗都不覆寫既有檔案。
   送審包已在 content 分支、history.json 卻缺該筆（排程沒推上來）時，依 fb.txt 自動補登。
   ===================================================================== */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { buildLatest, buildPick, pickId, PICK_ID_RE, focusItem, insertFocus, CONTENT_ROOT, REISSUE_PREFIX, missingRecords, appendHistoryText } from "./latest-core.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const REF = arg("--ref", "origin/content");
const HISTORY = arg("--history", "data/dailypick/history.json");
const OUT = arg("--out", "data/dailypick/latest.json");
const FOCUS = arg("--focus", "data/focus.json");
const QUEUE = arg("--queue", "data/dailypick/queue.json");
const PICKS = arg("--picks", "data/dailypick/picks");   // 歷期每一檔的完整成果（dailypick.html?id=）
const REPO = process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora";

function taipeiYmd(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}`;
}
const TODAY = arg("--today", taipeiYmd());

const git = (...a) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const stable = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.updatedAt; return JSON.stringify(c); };

let history, historyText = "";
try { historyText = readFileSync(HISTORY, "utf8"); history = JSON.parse(historyText); }
catch (e) { console.error(`讀不到 ${HISTORY}（${e.message}）→ 不更新。`); process.exit(0); }

let tree = [];
try {
  // 含補發送審包 content/fin-dailypick-<原日期>/（pickPkg 在當日資料夾沒有圖卡時退回這裡）。
  const reissue = git("ls-tree", "-d", "--name-only", REF, "content/").split("\n").filter((d) => d.startsWith(REISSUE_PREFIX)).map((d) => d + "/");
  tree = git("ls-tree", "-r", "--name-only", REF, CONTENT_ROOT + "/", ...reissue).split("\n").filter(Boolean);
}
catch { console.error(`讀不到 ${REF} 的 ${CONTENT_ROOT}/（尚未 fetch content 分支？）→ 只用分析紀錄摘要。`); }
const readText = (path) => { try { return tree.includes(path) ? git("show", `${REF}:${path}`) : ""; } catch { return ""; } };

// 送審包已進 content 分支、history.json 卻沒有對應紀錄（排程沒推上來）→ 依 fb.txt 自動補登。
try {
  let items = [];
  try { items = JSON.parse(readFileSync(QUEUE, "utf8")).items || []; } catch { items = []; }
  const lookup = (code) => items.find((x) => String(x.code) === String(code)) || null;
  const miss = missingRecords({ history, tree, readText, lookup });
  if (miss.length) {
    const next = appendHistoryText(historyText, miss);
    const parsed = JSON.parse(next);
    if (Array.isArray(parsed) && parsed.length === history.length + miss.length) {
      writeFileSync(HISTORY, next);
      history = parsed;
      for (const r of miss) console.log(`::warning::分析紀錄缺 ${r.folder}（${r.code} ${r.name}）→ 已依送審包自動補登 ${HISTORY}`);
    }
  }
} catch (e) { console.error(`自動補登分析紀錄失敗（略過）：${e.message}`); }

const data = buildLatest({ history, tree, readText, repo: REPO, ref: "content" });
if (!data) { console.error("分析紀錄是空的 → 不更新。"); process.exit(0); }

let prev = null;
try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch { prev = null; }
// 送審包暫時讀不到時，不要把已經有圖卡／面向分數的同一檔蓋成空的。
if (prev && prev.latest && prev.latest.code === data.latest.code && prev.latest.date === data.latest.date
    && (prev.latest.cards || []).length && !data.latest.cards.length) {
  console.log("同一檔的送審包本次讀不到，保留既有圖卡與面向分數。");
  data.latest = Object.assign({}, prev.latest, { tone: data.latest.tone });
}
if (!prev || stable(prev) !== stable(data)) {
  writeFileSync(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`已寫入 ${OUT}：${data.latest.dateLabel} ${data.latest.code} ${data.latest.name} ${data.latest.score} 分（圖卡 ${data.latest.cards.length} 張、歷期 ${data.count} 檔）`);
} else console.log(`${OUT} 無變動。`);

// 歷期每一檔：data/dailypick/picks/<id>.json（歷期彙整「每日來一股」分頁 → dailypick.html?id=）。
// 送審包暫時讀不到時，不把已有圖卡的檔案蓋成空的。
try {
  mkdirSync(PICKS, { recursive: true });
  let wrote = 0;
  for (const r of history) {
    if (!r || !r.code || !PICK_ID_RE.test(pickId(r))) continue;
    const pick = buildPick(r, { tree, readText, repo: REPO, ref: "content" });
    const file = join(PICKS, `${pick.id}.json`);
    let old = null;
    try { old = JSON.parse(readFileSync(file, "utf8")); } catch { old = null; }
    if (old && (old.cards || []).length && !pick.cards.length) continue;
    if (old && JSON.stringify(old) === JSON.stringify(pick)) continue;
    writeFileSync(file, JSON.stringify(pick, null, 2) + "\n");
    wrote++;
  }
  if (wrote) console.log(`已寫入 ${PICKS}/ 共 ${wrote} 檔。`);
} catch (e) { console.error(`寫入歷期每一檔失敗（略過）：${e.message}`); }

// 首頁「今日關注動態」：就地同步每日來一股卡片（update-focus.mjs 重寫 focus.json 時也會帶入）。
try {
  const focus = JSON.parse(readFileSync(FOCUS, "utf8"));
  if (focus && Array.isArray(focus.items)) {
    const next = insertFocus(focus.items, focusItem(data, TODAY));
    if (JSON.stringify(next) !== JSON.stringify(focus.items)) {
      focus.items = next;
      focus.updatedAt = new Date().toISOString();
      writeFileSync(FOCUS, JSON.stringify(focus, null, 2) + "\n");
      console.log(`已同步 ${FOCUS} 的每日來一股卡片（共 ${next.length} 則）。`);
    }
  }
} catch (e) { console.error(`同步 ${FOCUS} 失敗（略過）：${e.message}`); }
