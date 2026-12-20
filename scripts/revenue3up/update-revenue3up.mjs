/* =====================================================================
   極光月報・營收三升選股 — 更新前台 data/revenue3up.json 與首頁「本月關注動態」data/monthly-focus.json

   由 focus-update.yml 執行（每 3 小時；social-publish 偵測到 content/revenue3up 變動也會觸發），
   須排在 update-monthly.mjs 之後（本月關注動態也列艾倫極光月報最新一期）：
     git fetch --depth 1 origin content:refs/remotes/origin/content
     node scripts/revenue3up/update-revenue3up.mjs [--ref origin/content]

   純邏輯在 site-core.mjs。content 分支讀不到時沿用既有 data/revenue3up.json，只重建 monthly-focus.json。
   ===================================================================== */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildRevenue3up, buildMonthlyFocus, CONTENT_ROOT } from "./site-core.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const REF = arg("--ref", "origin/content");
const OUT = arg("--out", "data/revenue3up.json");
const FOCUS_OUT = arg("--focus-out", "data/monthly-focus.json");
const MONTHLY = arg("--monthly", "data/monthly.json");
const REPO = process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora";
const git = (...a) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const stable = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.updatedAt; return JSON.stringify(c); };
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const save = (p, prev, data, msg) => {
  if (!prev || stable(prev) !== stable(data)) { writeFileSync(p, JSON.stringify(data, null, 2) + "\n"); console.log(`已寫入 ${p}：${msg}`); }
  else console.log(`${p} 無變動。`);
};

const prev = readJson(OUT);
let data = prev;
let tree = null;
try { tree = git("ls-tree", "-r", "--name-only", REF, CONTENT_ROOT + "/").split("\n").filter(Boolean); }
catch { console.error(`讀不到 ${REF} 的 ${CONTENT_ROOT}/（尚未 fetch content 分支，或還沒有任何一期）→ 沿用既有 ${OUT}。`); }
if (tree) {
  const manifests = [];
  for (const p of tree) {
    const m = p.match(new RegExp(`^${CONTENT_ROOT}/(\\d{8})/manifest\\.json$`));
    if (!m) continue;
    try { manifests.push({ folder: m[1], manifest: JSON.parse(git("show", `${REF}:${p}`)) }); }
    catch (e) { console.error(`略過 ${p}：${e.message}`); }
  }
  const built = buildRevenue3up({ manifests, tree, repo: REPO, prev });
  if (built) { data = built; save(OUT, prev, data, `${data.latest.label}（${data.latest.picks.length} 檔、圖卡 ${data.latest.cards.length} 張、共 ${data.count} 期）`); }
  else console.error("沒有任何一期營收三升選股 → 不更新。");
}

const focusPrev = readJson(FOCUS_OUT);
const focus = buildMonthlyFocus({ revenue3up: data, monthly: readJson(MONTHLY) });
if (focus) save(FOCUS_OUT, focusPrev, focus, `本月關注動態 ${focus.items.length} 則`);
else console.error("本月關注動態沒有任何來源 → 不更新。");
