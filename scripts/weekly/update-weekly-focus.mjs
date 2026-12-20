/* =====================================================================
   首頁「本週關注動態」— 產出 data/weekly-focus.json（純邏輯在 weekly-focus-core.mjs）
   ＋台股大戶籌碼週報成品頁資料 data/whale.json（純邏輯在 whale-core.mjs，whale.html 讀取）

   由 focus-update.yml 執行，須排在 update-weekly.mjs 之後（讀它寫好的 data/weekly.json）：
     git fetch --depth 1 origin content:refs/remotes/origin/content
     node scripts/weekly/update-weekly-focus.mjs [--ref origin/content]
   content 分支讀不到時只用週報；兩者都沒有就不覆寫。
   ===================================================================== */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildWeeklyFocus, WHALE_ROOT } from "./weekly-focus-core.mjs";
import { buildWhale } from "./whale-core.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const REF = arg("--ref", "origin/content");
const OUT = arg("--out", "data/weekly-focus.json");
const WEEKLY = arg("--weekly", "data/weekly.json");
const WHALE_OUT = arg("--whale-out", "data/whale.json");
const REPO = process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora";
const git = (...a) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const stable = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.updatedAt; return JSON.stringify(c); };

let tree = [];
const whales = [];
try {
  tree = git("ls-tree", "-r", "--name-only", REF, WHALE_ROOT + "/").split("\n").filter(Boolean);
  for (const p of tree) {
    const m = p.match(new RegExp(`^${WHALE_ROOT}/(\\d{8})/manifest\\.json$`));
    if (!m) continue;
    try {
      const manifest = JSON.parse(git("show", `${REF}:${p}`));
      let fb = "";
      const cap = manifest.platforms && manifest.platforms.fb && manifest.platforms.fb.caption;
      if (cap && /^[^/\\]+\.txt$/.test(cap)) { try { fb = git("show", `${REF}:${WHALE_ROOT}/${m[1]}/${cap}`); } catch { fb = ""; } }
      whales.push({ folder: m[1], manifest, fb });
    } catch (e) { console.error(`略過 ${p}：${e.message}`); }
  }
} catch { console.error(`讀不到 ${REF} 的 ${WHALE_ROOT}/ → 只用艾倫極光週報。`); }

/* 成品頁資料：content 分支讀不到或解析不出任何一期時沿用既有檔案 */
const whaleData = buildWhale({ whales, tree, repo: REPO });
if (whaleData) {
  const prevW = readJson(WHALE_OUT);
  if (!prevW || stable(prevW) !== stable(whaleData)) {
    writeFileSync(WHALE_OUT, JSON.stringify(whaleData, null, 2) + "\n");
    console.log(`已寫入 ${WHALE_OUT}：${whaleData.count} 期，最新 ${whaleData.latest.folder}`);
  } else console.log(`${WHALE_OUT} 無變動。`);
} else console.error(`台股大戶籌碼週報沒有可用的期別 → ${WHALE_OUT} 不更新。`);

const prev = readJson(OUT);
const data = buildWeeklyFocus({ weekly: readJson(WEEKLY), whales, tree, repo: REPO });
if (!data) { console.error("本週關注動態沒有任何來源 → 不更新。"); process.exit(0); }
if (!prev || stable(prev) !== stable(data)) {
  writeFileSync(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`已寫入 ${OUT}：顯示 ${data.items.length} 則、歷期彙整 ${data.archive.length} 則（共 ${data.total} 則）`);
} else console.log(`${OUT} 無變動。`);
