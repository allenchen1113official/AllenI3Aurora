/* =====================================================================
   「新增社群貼文」上傳圖託管（social-publish.yml 每輪發文前執行）
   ---------------------------------------------------------------------
   用法：node scripts/social/stage-uploads.mjs .content
   1. 讀 Firestore aurora_social_uploads 中 state == 'pending' 的上傳（瀏覽器端已縮圖轉 JPEG、base64）
   2. 以 sharp 去除中繼資料並轉 JPEG（沒有 sharp 時原檔照用），寫到 content 分支
      content/_uploads/<台北YYYYMMDD>/<id>.jpg，commit＋push，以 commit SHA 組成固定網址
   3. 上傳文件改寫 state: hosted、url，刪除 base64（省 Firestore 空間）
   4. 託管後 30 分鐘內，把 draft／pending 貼文裡的 p1up:<id> 佔位換成託管網址（換完 core.mjs 才會放行該頻道）；
      託管失敗的上傳 → 引用它、已核准的頻道改成 failed（後台失敗清單看得到，換圖後重新核准）
   純邏輯在 uploads-core.mjs（測試 scripts/social/uploads.test.mjs）。
   環境變數：FIREBASE_SERVICE_ACCOUNT、GITHUB_REPOSITORY、CONTENT_BRANCH（預設 content）、SOCIAL_DRY_RUN
   ===================================================================== */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { UPLOAD_COLL, decodeUpload, uploadPath, rawUrl, refsOf, resolvePatch, failPatch } from "./uploads-core.mjs";
import { nextQueueState } from "./core.mjs";

const POSTS = "aurora_social_posts";
const env = (n) => (process.env[n] || "").trim();
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

async function toCleanJpeg(buf) {
  try {
    const sharp = (await import("sharp")).default;
    return await sharp(buf).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  } catch (e) {
    if (buf[0] === 0xff && buf[1] === 0xd8) return buf; // 已是 JPEG（瀏覽器端產生），沒有 sharp 也能用
    throw new Error("PNG 需要 sharp 轉 JPEG：" + e.message);
  }
}

async function main() {
  const dir = process.argv[2];
  const dryRun = env("SOCIAL_DRY_RUN") === "1";
  const repo = env("GITHUB_REPOSITORY") || "allenchen1113official/AllenI3Aurora";
  const branch = env("CONTENT_BRANCH") || "content";
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (!sa) { console.log("上傳圖託管：未設定 FIREBASE_SERVICE_ACCOUNT，略過。"); return; }
  if (!dir || !existsSync(join(dir, ".git"))) { console.log(`上傳圖託管：找不到 content 分支工作目錄 ${dir || "(未指定)"}，略過。`); return; }

  const { initializeApp, cert, getApps } = await import("firebase-admin/app");
  const { getFirestore, FieldValue } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });
  const fs = getFirestore();
  const ups = fs.collection(UPLOAD_COLL);

  /* 1～3：託管 pending 上傳 */
  const pend = await ups.where("state", "==", "pending").limit(40).get();
  const staged = [];
  const now = Date.now();
  for (const d of pend.docs) {
    const x = d.data();
    const dec = decodeUpload(d.id, x);
    if (dec.error) {
      console.log(`::warning::上傳 ${d.id} 不合格：${dec.error}`);
      if (!dryRun) await d.ref.update({ state: "failed", error: dec.error, applied: false, data: FieldValue.delete(), updatedAt: new Date().toISOString() });
      continue;
    }
    let jpg;
    try { jpg = await toCleanJpeg(dec.buf); } catch (e) {
      console.log(`::warning::上傳 ${d.id} 轉檔失敗：${e.message}`);
      if (!dryRun) await d.ref.update({ state: "failed", error: "轉檔失敗：" + e.message, applied: false, data: FieldValue.delete(), updatedAt: new Date().toISOString() });
      continue;
    }
    const path = uploadPath(d.id, x.createdAt, now);
    if (!dryRun) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), jpg); }
    staged.push({ ref: d.ref, id: d.id, path, bytes: jpg.length });
  }
  if (staged.length && !dryRun) {
    git(dir, "add", "-A", "content/_uploads");
    if (git(dir, "status", "--porcelain", "content/_uploads")) {
      git(dir, "commit", "-m", `content: 新增社群貼文上傳圖 ${staged.length} 張 [skip ci]`);
      git(dir, "push", "origin", `HEAD:${branch}`); // 失敗丟例外，上傳維持 pending，下一輪重試
    }
    const sha = git(dir, "rev-parse", "HEAD");
    const at = new Date().toISOString();
    for (const s of staged) {
      await s.ref.update({ state: "hosted", url: rawUrl(repo, sha, s.path), path: s.path, bytes: s.bytes, hostedAt: at, applied: false, data: FieldValue.delete(), error: null });
    }
    console.log(`上傳圖託管：${staged.length} 張已推上 ${branch}（${sha.slice(0, 7)}）`);
  } else if (staged.length) {
    console.log(`（dry_run）上傳圖託管：將推上 ${staged.length} 張：${staged.map((s) => s.path).join("、")}`);
  }

  /* 4：貼文佔位換成網址。只在有「託管後 30 分鐘內」的上傳時才掃貼文（避免每 2 分鐘讀整個草稿佇列）；
     超過 30 分鐘標 applied，之後不再觸發掃描（編輯器收到託管網址後存檔就直接用網址，不會再留佔位）。 */
  // 一個查詢取代原本 hosted／failed 兩個（每 2 分鐘一輪，空結果也各算 1 讀；2026-12-17 省 Firestore 讀取）
  const unapplied = (await ups.where("applied", "==", false).limit(100).get()).docs;
  const hostedNew = { docs: unapplied.filter((d) => d.data().state === "hosted") };
  const failedNew = { docs: unapplied.filter((d) => d.data().state === "failed") };
  if (!hostedNew.docs.length && !failedNew.docs.length) return;
  const recent = { docs: [...hostedNew.docs, ...failedNew.docs] };
  const cache = {}, failed = {};
  for (const d of hostedNew.docs) if (d.data().url) cache[d.id] = d.data().url;
  for (const d of failedNew.docs) failed[d.id] = d.data().error || "";
  const posts = await fs.collection(POSTS).where("queueState", "in", ["draft", "pending"]).get();
  let fixed = 0;
  for (const p of posts.docs) {
    const post = p.data();
    const ids = refsOf(post);
    if (!ids.length) continue;
    for (const id of ids) {
      if (cache[id] !== undefined) continue;
      const u = await ups.doc(id).get();
      cache[id] = u.exists && u.data().state === "hosted" && u.data().url ? u.data().url : null;
      if (u.exists && u.data().state === "failed") failed[id] = u.data().error || "";
    }
    const urls = Object.fromEntries(Object.entries(cache).filter(([, v]) => v));
    const fp = failPatch(post, failed);
    if (fp) {
      console.log(`::warning::貼文 ${p.id} 的上傳圖託管失敗，${Object.keys(fp).filter((k) => k.endsWith(".state")).map((k) => k.split(".")[0]).join("、")} 改為失敗（請在後台換圖）`);
      const merged = structuredClone(post);
      for (const [k, v] of Object.entries(fp)) { const [ch, f] = k.split("."); merged[ch] = { ...(merged[ch] || {}), [f]: v }; }
      fp.queueState = nextQueueState(merged);
    }
    const rp = resolvePatch(post, urls);
    if (!rp && !fp) continue;
    const patch = { ...(rp || {}), ...(fp || {}) };
    if (dryRun) { console.log(`（dry_run）貼文 ${p.id} 將換上 ${Object.keys(patch).join("、")}`); continue; }
    await p.ref.update({ ...patch, updatedAt: new Date().toISOString() });
    fixed++;
  }
  if (!dryRun) {
    for (const d of recent.docs) {
      const t = Date.parse(d.data().hostedAt || "");
      if (!Number.isFinite(t) || Date.now() - t > 30 * 60 * 1000) await d.ref.update({ applied: true });
    }
  }
  if (fixed) console.log(`上傳圖託管：${fixed} 筆貼文已換成託管網址`);
}

main().catch((e) => {
  console.log(`::warning::上傳圖託管失敗（下一輪再試）：${(e && e.message) || e}`);
  process.exitCode = 1;
});
