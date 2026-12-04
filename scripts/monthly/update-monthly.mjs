/* =====================================================================
   艾倫極光月報 — 更新前台 data/monthly.json（monthly.html 與「歷期彙整」月報分頁讀取）

   由 focus-update.yml 執行（每 3 小時；social-publish 偵測到 content/monthly 變動也會觸發）：
     git fetch --depth 1 origin content:refs/remotes/origin/content
     node scripts/monthly/update-monthly.mjs [--ref origin/content] [--out data/monthly.json]

   讀 content 分支的 PilotOne 送審包 content/monthly/<YYYYMMDD>/manifest.json（`site` 區塊），
   純邏輯在 site-core.mjs。content 分支讀不到或沒有任何一期時不覆寫既有檔案。
   ===================================================================== */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildMonthly, CONTENT_ROOT } from "./site-core.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const REF = arg("--ref", "origin/content");
const OUT = arg("--out", "data/monthly.json");
const REPO = process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora";
const git = (...a) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const stable = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.updatedAt; return JSON.stringify(c); };

let tree = [];
try { tree = git("ls-tree", "-r", "--name-only", REF, CONTENT_ROOT + "/").split("\n").filter(Boolean); }
catch { console.error(`讀不到 ${REF} 的 ${CONTENT_ROOT}/（尚未 fetch content 分支，或還沒有任何月報）→ 不更新。`); process.exit(0); }

const manifests = [];
for (const p of tree) {
  const m = p.match(new RegExp(`^${CONTENT_ROOT}/(\\d{8})/manifest\\.json$`));
  if (!m) continue;
  try { manifests.push({ folder: m[1], manifest: JSON.parse(git("show", `${REF}:${p}`)) }); }
  catch (e) { console.error(`略過 ${p}：${e.message}`); }
}
let prev = null;
try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch { prev = null; }
const data = buildMonthly({ manifests, tree, repo: REPO, prev });
if (!data) { console.error("沒有任何一期月報 → 不更新。"); process.exit(0); }
if (!prev || stable(prev) !== stable(data)) {
  writeFileSync(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`已寫入 ${OUT}：${data.latest.label}（第 ${data.latest.no} 期，圖卡 ${data.latest.cards.length} 張、共 ${data.count} 期）`);
} else console.log(`${OUT} 無變動。`);
