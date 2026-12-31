/* =====================================================================
   Claude 排程素材匯入（social-publish.yml 每 10 分鐘，在發文排程器之前執行）

   用法：node scripts/social/ingest-content.mjs <content 分支的工作目錄>

   1. 掃描台北「今天＋昨天」的 content/<topic>/<YYYYMMDD>/manifest.json
   2. 驗證素材（ingest-core.mjs）；不合格者記錄原因、不建立貼文
   3. 圖卡轉 JPEG（Instagram 只保證支援 JPEG）存到同資料夾 _publish/，
      推回 content 分支，以 commit SHA 組成不會變動的 raw.githubusercontent.com 網址
   4. 建立／更新 aurora_social_posts/cs_<topic>_<YYYYMMDD>：
        一般主題 → 草稿，等後台「PilotOne 審核」核准
        中控台「發布設定」設為直接發布的類別、且品質檢查全過（direct-core.mjs）→ 直接核准；沒過 → 草稿並記原因 autoHold
        SOCIAL_AUTO_TOPICS 內且 autoPublish＋verified → 直接核准、立即發布（2026-11-18 起預設全部人工審核）
   5. 把今天／昨天各主題的貼文狀態寫到 ops/ingest_log/<YYYYMMDD>.json（給巡檢 Agent 讀）

   環境變數：
     FIREBASE_SERVICE_ACCOUNT  服務帳戶 JSON（同發文排程器）
     SOCIAL_DRY_RUN            '1' 時只驗證、轉檔到暫存區並列出計畫，不寫 Firestore、不推 git
     SOCIAL_AUTO_TOPICS        允許自動發布的主題，逗號分隔（預設不開放＝全部人工審核；none 同義）
     INGEST_RESULT             （選用）把本輪匯入結果寫成 JSON，供 notify-review.mjs 寄審核通知
     GITHUB_REPOSITORY         owner/repo，用來組 raw 網址（GitHub Actions 自動提供）
     CONTENT_BRANCH            預設 content
   ===================================================================== */
import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync, statSync, mkdtempSync } from "node:fs";
import { join, basename, extname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { taipeiDays, validateManifest, isAutoPublish, buildPost, planIngest, DELETED_REASON, postSummary, docIdOf, KNOWN_TOPICS, DEFAULT_AUTO_TOPICS, topicInfo } from "./ingest-core.mjs";
import { DIRECT_DOC, DIRECT_BY, normalizeDirect, isDirect, directIssues, directScheduledAt, aiMarksIn } from "./direct-core.mjs";

const COLL = "aurora_social_posts";
const env = (n) => (process.env[n] || "").trim();
const MAX_JPEG = 8 * 1024 * 1024;

async function toJpeg(src, dst) {
  if (/\.jpe?g$/i.test(src)) { writeFileSync(dst, readFileSync(src)); return; }
  let sharp;
  try { sharp = (await import("sharp")).default; } catch { throw new Error("需要 sharp 套件才能把 PNG 轉成 JPEG（workflow 會自動安裝）"); }
  for (const quality of [90, 82, 74, 66]) {
    const buf = await sharp(src).flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (buf.length <= MAX_JPEG || quality === 66) { writeFileSync(dst, buf); return; }
  }
}

/* 直接發布的品質檢查用：讀轉檔後成品的尺寸與殘留標記；讀不到回傳 null（檢查會判定沒過） */
async function inspectJpeg(path) {
  try {
    const sharp = (await import("sharp")).default;
    const { width, height } = await sharp(path).metadata();
    return { width, height, marks: aiMarksIn(readFileSync(path)) };
  } catch { return null; }
}

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

async function main() {
  const dir = process.argv[2];
  const dryRun = env("SOCIAL_DRY_RUN") === "1";
  const auto = env("SOCIAL_AUTO_TOPICS") ? (env("SOCIAL_AUTO_TOPICS") === "none" ? [] : env("SOCIAL_AUTO_TOPICS").split(",").map((x) => x.trim())) : DEFAULT_AUTO_TOPICS;
  const repo = env("GITHUB_REPOSITORY") || "allenchen1113official/AllenI3Aurora";
  const branch = env("CONTENT_BRANCH") || "content";
  if (!dir || !existsSync(join(dir, "content"))) {
    console.log(`素材匯入：找不到 ${dir || "(未指定)"}/content，略過（content 分支尚未建立或尚無素材）。`);
    return;
  }

  /* Firestore（dry-run 且沒有服務帳戶時只做驗證） */
  let col = null, db = null;
  const sa = env("FIREBASE_SERVICE_ACCOUNT");
  if (sa) {
    const { initializeApp, cert, getApps } = await import("firebase-admin/app");
    const { getFirestore } = await import("firebase-admin/firestore");
    if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });
    db = getFirestore();
    col = db.collection(COLL);
  } else if (!dryRun) {
    console.log("::warning::未設定 FIREBASE_SERVICE_ACCOUNT，素材匯入略過。");
    return;
  }

  const days = taipeiDays(Date.now(), 1);
  const found = [];
  for (const topic of readdirSync(join(dir, "content"))) {
    for (const d of days) {
      const folder = join(dir, "content", topic, d.ymd);
      if (existsSync(join(folder, "manifest.json"))) found.push({ topic, ymd: d.ymd, folder });
    }
  }
  console.log(`素材匯入：今天／昨天共 ${found.length} 份 manifest${dryRun ? "（DRY-RUN）" : ""}`);

  /* 上一輪的匯入紀錄（判斷「後台刪除的貼文不重建」用） */
  const priorById = new Map();
  for (const d of days) {
    const lp = join(dir, "ops", "ingest_log", `${d.ymd}.json`);
    try { if (existsSync(lp)) for (const r of JSON.parse(readFileSync(lp, "utf8")).lastIngest || []) priorById.set(r.id, r); } catch (e) { /* 紀錄壞掉就當沒有 */ }
  }

  const results = [];
  const toWrite = [];
  // 本輪已讀過的貼文快照：下方「匯入紀錄」再用同一批 id 時直接沿用，不重讀（每 6 分鐘一輪，省一半讀取）
  const snapCache = new Map();
  const outDir = dryRun ? mkdtempSync(join(tmpdir(), "ingest-")) : null;
  for (const f of found) {
    const tag = `[${f.topic}/${f.ymd}]`;
    let m = null;
    try { m = JSON.parse(readFileSync(join(f.folder, "manifest.json"), "utf8")); } catch (e) { m = null; }
    const files = { has: (n) => !n.includes("..") && existsSync(join(f.folder, n)) && statSync(join(f.folder, n)).isFile(), text: (n) => readFileSync(join(f.folder, n), "utf8") };
    const v = validateManifest(m, f, files);
    const id = docIdOf(f.topic, f.ymd);
    if (!v.ok) {
      console.log(`::warning::${tag} 素材不合格，未建立貼文：${v.errors.join("；")}`);
      results.push({ id, topic: f.topic, date: f.ymd, status: "invalid", errors: v.errors });
      continue;
    }
    const snap = col ? await col.doc(id).get() : null;
    if (snap) snapCache.set(id, snap);
    const existing = snap && snap.exists ? snap.data() : null;
    const plan = planIngest(existing, m, priorById.get(id));
    if (plan.action === "skip") {
      console.log(`${tag} 略過：${plan.reason}`);
      results.push({ id, topic: f.topic, date: f.ymd, status: "skipped", reason: plan.reason, ...(plan.reason === DELETED_REASON ? { producedAt: m.producedAt } : {}) });
      continue;
    }
    // 轉 JPEG：同一張圖跨平台只轉一次
    const imgs = [...new Set(Object.values(v.channels).flatMap((c) => c.images))];
    const pub = dryRun ? join(outDir, f.topic, f.ymd) : join(f.folder, "_publish");
    mkdirSync(pub, { recursive: true });
    const jpgName = (img) => basename(img, extname(img)) + ".jpg";
    try {
      for (const img of imgs) await toJpeg(join(f.folder, img), join(pub, jpgName(img)));
    } catch (e) {
      console.log(`::warning::${tag} 圖卡轉檔失敗：${e.message}`);
      results.push({ id, topic: f.topic, date: f.ymd, status: "invalid", errors: ["圖卡轉檔失敗：" + e.message] });
      continue;
    }
    toWrite.push({ f, m, v, id, plan, jpgName, pub, existing, autoOk: isAutoPublish(m, auto), direct: false, hold: [] });
  }

  /* 免審直發：管理者在中控台「發布設定」選為直接發布的類別（有新素材才讀設定；讀不到＝全部人工審核） */
  let directSet = null;
  if (db && toWrite.length) {
    try { const s = await db.doc(DIRECT_DOC).get(); directSet = s.exists ? s.data() : null; }
    catch (e) { console.log(`::warning::讀取直接發布設定失敗，本輪全部改送人工審核：${e.message}`); }
  }
  for (const w of toWrite) {
    if (!isDirect(directSet, w.f.topic)) continue;
    const images = {};
    for (const img of new Set(Object.values(w.v.channels).flatMap((c) => c.images))) images[img] = await inspectJpeg(join(w.pub, w.jpgName(img)));
    w.hold = directIssues({ m: w.m, channels: w.v.channels, images, existing: w.existing });
    w.direct = !w.hold.length;
    w.autoOk = w.direct;
    if (w.hold.length) console.log(`::warning::[${w.f.topic}/${w.f.ymd}] 設定為直接發布，但品質檢查未過，改送人工審核：${w.hold.join("；")}`);
  }

  /* 推送 JPEG 到 content 分支，取得 commit SHA（網址固定不變，平台快取不會拿到舊圖） */
  let sha = "DRY-RUN";
  if (!dryRun && toWrite.length) {
    git(dir, "add", "-A", "content");
    if (git(dir, "status", "--porcelain", "content")) {
      git(dir, "commit", "-m", `content: 圖卡轉 JPEG（${toWrite.map((x) => x.id).join("、")}）[skip ci]`);
      git(dir, "push", "origin", `HEAD:${branch}`);
    }
    sha = git(dir, "rev-parse", "HEAD");
  }

  const nowIso = new Date().toISOString();
  for (const w of toWrite) {
    const tag = `[${w.f.topic}/${w.f.ymd}]`;
    const urlOf = (img) => `https://raw.githubusercontent.com/${repo}/${sha}/content/${w.f.topic}/${w.f.ymd}/_publish/${encodeURIComponent(w.jpgName(img))}`;
    // Podcast 音檔直接放在 content 分支時（非 Drive 指標）：排程器從 raw 網址下載
    const rawOf = (name) => `https://raw.githubusercontent.com/${repo}/${sha}/content/${w.f.topic}/${w.f.ymd}/${encodeURIComponent(name)}`;
    const doc = buildPost(w.m, w.f, w.v.channels, { urlOf, rawOf, auto: w.autoOk, nowIso, hold: w.hold,
      ...(w.direct ? { by: DIRECT_BY, scheduledAt: directScheduledAt(directSet), notify: normalizeDirect(directSet).notify } : {}) });
    if (w.plan.action === "update") delete doc.createdAt;
    const how = w.direct ? "直接發布（免人工核准）" : w.autoOk ? "自動發布（已核准）" : "草稿，待後台審核";
    if (dryRun) {
      console.log(`${tag} DRY-RUN 將${w.plan.action === "create" ? "建立" : "更新"} ${w.id}：${how}；` +
        Object.entries(w.v.channels).map(([c, x]) => c === "pc" ? `pc 音檔 ${x.audio}${x.stub ? "（Drive）" : ""}／${[...x.caption].length} 字` : `${c} ${x.images.length} 張圖／${[...x.caption].length} 字`).join("，"));
    } else {
      await col.doc(w.id).set(doc, { merge: w.plan.action === "update" });
      snapCache.delete(w.id); // 剛寫入，紀錄要讀新版
      console.log(`${tag} 已${w.plan.action === "create" ? "建立" : "更新"} ${w.id}：${how}`);
    }
    results.push({ id: w.id, topic: w.f.topic, date: w.f.ymd, status: w.plan.action === "create" ? "created" : "updated", auto: w.autoOk, ...(w.hold.length ? { hold: w.hold } : {}), producedAt: w.m.producedAt || null,
      title: String(w.m.title || "").trim(), channels: Object.keys(w.v.channels) });
  }

  /* 匯入紀錄＋貼文狀態（內容沒變就不提交，避免每 10 分鐘一個 commit） */
  if (!dryRun && col) {
    for (const d of days) {
      const posts = [];
      const liveProduced = new Map(); // 現存貼文的素材版本：補進紀錄，之後被刪除才認得出來（含本功能上線前建立的貼文）
      // 固定主題＋本輪在 content/ 找到的主題家族（如 stock-6274）
      const topics = [...new Set([...Object.keys(KNOWN_TOPICS), ...found.map((x) => x.topic).filter((t) => !KNOWN_TOPICS[t] && topicInfo(t))])];
      for (const topic of topics) {
        const pid = docIdOf(topic, d.ymd);
        const s = snapCache.get(pid) || await col.doc(pid).get();
        if (s.exists) { posts.push(postSummary(s.id, s.data())); liveProduced.set(s.id, { topic, producedAt: (s.data().source || {}).producedAt || null }); }
      }
      const logPath = join(dir, "ops", "ingest_log", `${d.ymd}.json`);
      const prev = existsSync(logPath) ? JSON.parse(readFileSync(logPath, "utf8")) : null;
      // 每個貼文 id 保留最近一次「有意義」的匯入結果（素材未變更的略過不覆蓋，避免每輪都產生 commit）
      const byId = new Map(((prev && prev.lastIngest) || []).map((r) => [r.id, r]));
      for (const r of results.filter((x) => x.date === d.ymd && !(x.status === "skipped" && x.reason === "素材未變更"))) byId.set(r.id, r);
      for (const [id, x] of liveProduced) {
        const r = byId.get(id);
        if (!x.producedAt || (r && r.producedAt === x.producedAt)) continue;
        byId.set(id, r ? { ...r, producedAt: x.producedAt } : { id, topic: x.topic, date: d.ymd, status: "created", producedAt: x.producedAt });
      }
      const lastIngest = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
      if (!posts.length && !lastIngest.length) continue;
      const body = { date: d.dash, posts, lastIngest };
      if (prev && JSON.stringify({ ...prev, generatedAt: undefined }) === JSON.stringify({ ...body, generatedAt: undefined })) continue;
      mkdirSync(join(dir, "ops", "ingest_log"), { recursive: true });
      writeFileSync(logPath, JSON.stringify({ ...body, generatedAt: nowIso }, null, 2) + "\n");
    }
    git(dir, "add", "-A", "ops");
    if (git(dir, "status", "--porcelain", "ops")) {
      git(dir, "commit", "-m", "ops: 素材匯入與發文狀態紀錄 [skip ci]");
      try { git(dir, "push", "origin", `HEAD:${branch}`); } catch (e) { console.log(`::warning::紀錄推送失敗（下一輪再試）：${e.message}`); }
    }
  }

  // 本輪結果給 notify-review.mjs 寄審核通知（ops/ingest_log 只保留每篇最近一次結果，不適合判斷「本輪新增」）
  if (env("INGEST_RESULT")) writeFileSync(env("INGEST_RESULT"), JSON.stringify(results, null, 2) + "\n");

  const bad = results.filter((r) => r.status === "invalid");
  console.log(`素材匯入完成：建立 ${results.filter((r) => r.status === "created").length}、更新 ${results.filter((r) => r.status === "updated").length}、略過 ${results.filter((r) => r.status === "skipped").length}、不合格 ${bad.length}`);
}

main().catch((e) => {
  console.error("素材匯入失敗：", e);
  console.log(`::error::素材匯入失敗：${(e && e.message) || e}`);
  process.exitCode = 1;
});
