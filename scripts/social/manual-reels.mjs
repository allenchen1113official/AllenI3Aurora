/* =====================================================================
   手動 Reels 送審包 → PilotOne 草稿（social-publish.yml 每輪 reels_once 之後執行）
   ---------------------------------------------------------------------
   用法：node scripts/social/manual-reels.mjs .content
   讀 content 分支 content/_manual_reels/*.json，沒有 done 的才處理：
   建 aurora_social_posts/reel_manual_<id>（草稿送審，審核通知照常寄出）→ 送審包寫回 done／postId／at → 推回 content 分支。
   全部都已 done 時不讀 Firestore（省免費額度）。格式與檢查見 reels-core.mjs 的 manualReelError。
   環境變數：FIREBASE_SERVICE_ACCOUNT、CONTENT_BRANCH（預設 content）、SOCIAL_DRY_RUN
   ===================================================================== */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { MANUAL_REEL_DIR, manualReelError, manualReelIdOf, buildManualReelPost } from "./reels-core.mjs";

const env = (n) => (process.env[n] || "").trim();
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 120000 }).trim();

async function main() {
  const dir = process.argv[2];
  const dryRun = env("SOCIAL_DRY_RUN") === "1";
  const branch = env("CONTENT_BRANCH") || "content";
  if (!dir || !existsSync(join(dir, ".git"))) { console.log(`手動 Reels：找不到 content 分支工作目錄 ${dir || "(未指定)"}，略過。`); return; }
  const root = join(dir, MANUAL_REEL_DIR);
  if (!existsSync(root)) return;
  const todo = [];
  for (const f of readdirSync(root).filter((x) => x.endsWith(".json")).sort()) {
    let m;
    try { m = JSON.parse(readFileSync(join(root, f), "utf8")); } catch (e) { console.log(`::warning::手動 Reels ${f} 不是有效 JSON：${e.message}`); continue; }
    if (m && m.done) continue;
    const err = manualReelError(m);
    if (err) { console.log(`::warning::手動 Reels ${f} 略過：${err}`); continue; }
    if (`${m.id}.json` !== f) { console.log(`::warning::手動 Reels ${f} 略過：檔名需為 <id>.json`); continue; }
    todo.push({ f, m });
  }
  if (!todo.length) return;
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("手動 Reels：未設定 FIREBASE_SERVICE_ACCOUNT，略過。"); return; }
  if (dryRun) { for (const { m } of todo) console.log(`（dry_run）手動 Reels ${manualReelIdOf(m.id)}：${m.title}`); return; }

  const { initializeApp, cert, getApps } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });
  const db = getFirestore();
  let changed = 0;
  for (const { f, m } of todo) {
    const pid = manualReelIdOf(m.id);
    const ref = db.collection("aurora_social_posts").doc(pid);
    const nowIso = new Date().toISOString();
    try {
      const snap = await ref.get();
      if (!snap.exists) { await ref.set(buildManualReelPost(m, nowIso)); console.log(`手動 Reels：已建立 ${pid} 送審（${m.title}）`); }
      else console.log(`手動 Reels：${pid} 已存在，只補標 done`);
      writeFileSync(join(root, f), JSON.stringify({ ...m, done: true, postId: pid, at: nowIso }, null, 2) + "\n");
      changed++;
    } catch (e) { console.log(`::warning::手動 Reels ${pid} 建立失敗：${(e && e.message) || e}`); }
  }
  if (!changed) return;
  try {
    git(dir, "add", MANUAL_REEL_DIR);
    git(dir, "commit", "-m", `content: 手動 Reels 已送審 ${changed} 支 [skip ci]`);
    try { git(dir, "push", "origin", `HEAD:${branch}`); }
    catch { git(dir, "fetch", "-q", "origin", branch); git(dir, "rebase", "-q", `origin/${branch}`); git(dir, "push", "origin", `HEAD:${branch}`); }
  } catch (e) {
    // 推不上去：下一輪會再讀到沒標 done 的送審包，文件已存在只會補標，不會重複建立
    console.log(`::warning::手動 Reels 標記 done 推送失敗（下一輪補標）：${(e && e.message) || e}`);
  }
}

main().catch((e) => { console.log(`::warning::手動 Reels 失敗（下一輪再試）：${(e && e.message) || e}`); process.exitCode = 1; });
