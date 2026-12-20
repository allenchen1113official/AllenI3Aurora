/* 首頁「本週關注動態」data/weekly-focus.json — 由 focus-update.yml 執行（須在 update-weekly.mjs 之後）：
     git fetch --depth 1 origin content:refs/remotes/origin/content
     node scripts/weekly-focus/update-weekly-focus.mjs [--ref origin/content]
   純邏輯在 core.mjs。content 分支讀不到時只用週報。 */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildWeeklyFocus, WHALE_ROOT } from "./core.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const REF = arg("--ref", "origin/content");
const OUT = arg("--out", "data/weekly-focus.json");
const REPO = process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora";
const git = (...a) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const stable = (o) => { const c = JSON.parse(JSON.stringify(o || {})); delete c.updatedAt; return JSON.stringify(c); };

const whales = [];
try {
  const tree = git("ls-tree", "-r", "--name-only", REF, WHALE_ROOT + "/").split("\n").filter(Boolean);
  const folders = [...new Set(tree.map((p) => (p.match(new RegExp(`^${WHALE_ROOT}/(\\d{8})/manifest\\.json$`)) || [])[1]).filter(Boolean))];
  for (const folder of folders.sort().slice(-4)) {
    try {
      const base = `${REF}:${WHALE_ROOT}/${folder}/`;
      const manifest = JSON.parse(git("show", base + "manifest.json"));
      let fb = ""; try { fb = git("show", base + "fb.txt"); } catch { /* 沒有 fb.txt 只列標題 */ }
      whales.push({ folder, manifest, fb, tree, repo: REPO });
    } catch (e) { console.error(`略過大戶籌碼週報 ${folder}：${e.message}`); }
  }
} catch { console.error(`讀不到 ${REF} 的 ${WHALE_ROOT}/ → 只用週報。`); }

const data = buildWeeklyFocus({ weekly: readJson("data/weekly.json"), whales });
if (!data) { console.error("本週關注動態沒有任何來源 → 不更新。"); process.exit(0); }
const prev = readJson(OUT);
if (stable(prev) !== stable(data)) { writeFileSync(OUT, JSON.stringify(data, null, 2) + "\n"); console.log(`已寫入 ${OUT}：${data.total} 則`); }
else console.log(`${OUT} 無變動。`);
