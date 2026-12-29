/* =====================================================================
   PilotOne Reels 發布平台 · 產片＋直接發布（social-publish.yml 每輪匯入後執行）
   ---------------------------------------------------------------------
   用法：node scripts/social/reels-build.mjs .content
   1. 讀開關 aurora_social_meta/reels_settings（enabled=false 就略過；預設開啟）
   2. 增量掃描 aurora_social_posts（updatedAt ≥ 上次掃描點往前 15 分鐘，最多 72 小時；帳本 aurora_social_meta/reels_build）
   3. 每筆已核准要發 FB、還沒產過 Reels 的貼文：下載 FB 圖卡 → scripts/social/make_reel.py 產 24 秒直式影片（原創配樂）
      → 推到 content 分支 content/_reels/<台北YYYYMMDD>/ → 建 aurora_social_posts/reel_<id>（2026-12-29 起直接為已核准，
      排程器下一輪發布，不送審、不寄審核通知；24 小時內 Reels 太多時順延，見 reelSlot）
      → 來源貼文記 reel.id（不動 updatedAt，避免觸發重複通知）
   每輪最多 REEL_MAX_PER_RUN 支；失敗的貼文記 reel.error 與次數，3 次後不再重試。
   純邏輯在 reels-core.mjs（測試 scripts/social/reels.test.mjs）。
   環境變數：FIREBASE_SERVICE_ACCOUNT、GITHUB_REPOSITORY、CONTENT_BRANCH（預設 content）、SOCIAL_DRY_RUN
   ===================================================================== */
import { existsSync, mkdirSync, writeFileSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { skipReason, reelText, buildReelPost, reelIdOf, scanSince, reelsEnabled, reelPaths, rawUrl, fbImages, reelSlot,
  REEL_MAX_PER_RUN, SETTINGS_DOC, LEDGER_DOC } from "./reels-core.mjs";

const POSTS = "aurora_social_posts";
const MAX_TRIES = 3;
const env = (n) => (process.env[n] || "").trim();
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 120000 }).trim();
const FONT_PATHS = ["/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc", "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", "/System/Library/Fonts/PingFang.ttc"];

/* 產片環境（ffmpeg、Pillow、中文字型）缺一就整輪略過，不算任何貼文的失敗次數 */
function toolsMissing() {
  const miss = [];
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 10000 }); } catch { miss.push("ffmpeg"); }
  try { execFileSync("python3", ["-c", "import PIL"], { stdio: "ignore", timeout: 10000 }); } catch { miss.push("Pillow"); }
  if (!FONT_PATHS.some((f) => existsSync(f))) miss.push("中文字型");
  return miss;
}

/* 推上 content 分支：被其他推送者搶先（非 fast-forward）時 fetch＋rebase 再推一次 */
function pushContent(dir, branch) {
  try { git(dir, "push", "origin", `HEAD:${branch}`); return; } catch { /* 重試一次 */ }
  git(dir, "fetch", "-q", "origin", branch);
  git(dir, "rebase", "-q", `origin/${branch}`);
  git(dir, "push", "origin", `HEAD:${branch}`);
}
class InfraError extends Error {}

/* 過去 24 小時已發布＋佇列中已排定的 Reels 時間（算每日上限用；只有要產片時才讀，兩個單欄位查詢免複合索引） */
async function reelTimes(db, now) {
  const [pub, pend] = await Promise.all([
    db.collection(POSTS).where("fb.publishedAt", ">=", new Date(now - 24 * 3600 * 1000).toISOString()).select("fb.kind", "fb.publishedAt").get(),
    db.collection(POSTS).where("queueState", "==", "pending").select("fb.kind", "scheduledAt").get(),
  ]);
  const reel = (d) => (d.data().fb || {}).kind === "reel";
  return [...pub.docs.filter(reel).map((d) => d.data().fb.publishedAt),
    ...pend.docs.filter(reel).map((d) => d.data().scheduledAt || new Date(now).toISOString())];
}

async function download(url, path) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`下載圖卡失敗 HTTP ${r.status}：${url}`);
  writeFileSync(path, Buffer.from(await r.arrayBuffer()));
}

async function makeVideo(id, post, work) {
  const imgs = fbImages(post).filter((u) => /^https:\/\//.test(u)).slice(0, 6);
  const cards = [];
  for (const [i, u] of imgs.entries()) { const p = join(work, `card${i}.img`); await download(u, p); cards.push(p); }
  const { hook, sub, kicker } = reelText(post);
  const spec = { hook, sub, kicker, cards, out: join(work, "reel.mp4"), cover: join(work, "cover.jpg"), seed: id };
  writeFileSync(join(work, "spec.json"), JSON.stringify(spec));
  const out = execFileSync("python3", ["scripts/social/make_reel.py", join(work, "spec.json")], { encoding: "utf8", timeout: 180000 });
  const info = JSON.parse(out.trim().split("\n").pop());
  return { ...spec, track: info.track };
}

async function main() {
  const dir = process.argv[2];
  const dryRun = env("SOCIAL_DRY_RUN") === "1";
  const repo = env("GITHUB_REPOSITORY") || "allenchen1113official/AllenI3Aurora";
  const branch = env("CONTENT_BRANCH") || "content";
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("Reels：未設定 FIREBASE_SERVICE_ACCOUNT，略過。"); return; }
  if (!dir || !existsSync(join(dir, ".git"))) { console.log(`Reels：找不到 content 分支工作目錄 ${dir || "(未指定)"}，略過。`); return; }

  const { initializeApp, cert, getApps } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });
  const db = getFirestore();
  const now = Date.now();

  const miss = toolsMissing();
  if (miss.length) { console.log(`::warning::Reels：產片環境缺少 ${miss.join("、")}，本輪略過（不計失敗次數）。`); return; }
  const settings = (await db.doc(SETTINGS_DOC).get()).data();
  if (!reelsEnabled(settings)) { console.log("Reels：後台已關閉自動產生，略過。"); return; }
  const ledRef = db.doc(LEDGER_DOC);
  const led = (await ledRef.get()).data() || {};
  const since = scanSince(led, now);
  const snap = await db.collection(POSTS).where("updatedAt", ">=", since).get(); // 單一欄位查詢，不需複合索引

  const todo = [];
  for (const d of snap.docs) {
    const p = d.data();
    if (skipReason(d.id, p, now)) continue;
    if ((p.reelTries || 0) >= MAX_TRIES) continue;
    todo.push(d);
  }
  let made = 0, failed = 0;
  const used = todo.length ? await reelTimes(db, now) : [];
  for (const d of todo.slice(0, REEL_MAX_PER_RUN)) {
    const src = d.data();
    const rid = reelIdOf(d.id);
    const rref = db.collection(POSTS).doc(rid);
    if ((await rref.get()).exists) { if (!dryRun) await d.ref.update({ reel: { id: rid, at: new Date().toISOString() } }); continue; }
    const work = mkdtempSync(join(tmpdir(), "reel-"));
    try {
      const v = await makeVideo(d.id, src, work);
      const paths = reelPaths(rid, now);
      if (dryRun) { console.log(`（dry_run）Reels ${rid}：${v.hook}／配樂 ${v.track ? v.track.title : "無"}`); continue; }
      for (const [from, to] of [[v.out, paths.video], [v.cover, paths.cover]]) {
        mkdirSync(dirname(join(dir, to)), { recursive: true }); copyFileSync(from, join(dir, to));
      }
      try {
        git(dir, "add", "content/_reels");
        git(dir, "commit", "-m", `content: PilotOne Reels ${rid} [skip ci]`);
        pushContent(dir, branch);
      } catch (e) { throw new InfraError("推上 content 分支失敗：" + ((e && e.message) || e)); }
      const sha = git(dir, "rev-parse", "HEAD");
      const nowIso = new Date().toISOString();
      // 產片期間來源可能被取消或退回：寫入前重讀一次，已不符合就不發（影片留在 content 分支，不影響）
      const why = skipReason(d.id, (await d.ref.get()).data(), Date.now());
      if (why) { console.log(`Reels ${rid}：來源貼文已變更（${why}），不發布`); continue; }
      const scheduledAt = reelSlot(src.scheduledAt, used, Date.now());
      await rref.set(buildReelPost(d.id, src, { videoUrl: rawUrl(repo, sha, paths.video), coverUrl: rawUrl(repo, sha, paths.cover), track: v.track, nowIso, scheduledAt }));
      used.push(scheduledAt || nowIso);
      await d.ref.update({ reel: { id: rid, at: nowIso } });
      console.log(`Reels：已產生 ${rid}（配樂「${v.track ? v.track.title : "無"}」），${scheduledAt ? `排定 ${scheduledAt} 發布` : "下一輪直接發布"}`);
      made++;
    } catch (e) {
      failed++;
      const msg = String((e && (e.stderr || e.message)) || e).trim().slice(-300); // 取尾段：Python traceback 的錯誤在最後一行
      console.log(`::warning::Reels ${rid} 產生失敗：${msg}`);
      // 推送失敗是環境問題，不計入這則貼文的重試次數
      if (!dryRun && !(e instanceof InfraError)) await d.ref.update({ reelTries: (src.reelTries || 0) + 1, reelError: msg });
      try { git(dir, "reset", "-q", "--hard", `origin/${branch}`); } catch { /* 下輪重新同步 */ }
    } finally { rmSync(work, { recursive: true, force: true }); }
  }
  // 還有沒做完的（超過每輪上限）或失敗 → 不推進掃描點，下輪仍掃得到
  if (!dryRun && !failed && todo.length <= REEL_MAX_PER_RUN) await ledRef.set({ scanAt: new Date(now).toISOString(), made, at: new Date().toISOString() }, { merge: true });
  if (todo.length || made) console.log(`Reels：候選 ${todo.length} 筆，本輪產生 ${made} 支${failed ? `、失敗 ${failed} 支` : ""}`);
}

main().catch((e) => {
  console.log(`::warning::Reels 產生失敗（下一輪再試）：${(e && e.message) || e}`);
  process.exitCode = 1;
});
