/* =====================================================================
   艾倫極光午報 — 上網站（伺服器端，由 focus-update.yml 執行，排在 update-focus.mjs 之前）。

   讀 Drive AllenI3Aurora/newsletter/noon/<台北今日或最近一日>/艾倫極光午報_<YYYYMMDD>.md
   → data/noon.json（最新一期，noon.html 讀取）＋ data/noon-archive.json（近 30 期完整內容）。
   首頁「今日關注動態」的午報卡片由 update-focus.mjs 讀 data/noon.json 帶入。
   Drive 沒有的日期（Mac mini 的 Drive 同步中斷時）改用 content 分支 PilotOne 送審包文案組出摘要版（digest:true），
   Drive 補上完整版後自動取代。
   授權同 update-focus.mjs：GDRIVE_SERVICE_ACCOUNT。未設定或讀取失敗時維持現有檔案（不會失敗）。
   ===================================================================== */
import { writeFileSync, readFileSync } from "node:fs";
import { parseNoonMarkdown, parseNoonCaption, buildNoonJson, mergeArchive } from "./noon-core.mjs";
import { listTree, readBlob } from "../content-package.mjs";

const OUT = "data/noon.json";
const ARCHIVE = "data/noon-archive.json";

function taipeiYmd(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}`;
}
const readJson = (p, fb) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fb; } };

/* Drive 近 5 個日期資料夾的完整午報（新到舊）；任何失敗都回傳已讀到的部分。 */
async function fromDrive(today) {
  const out = [];
  const stop = (reason) => { console.error(reason); return out; };
  const SA = process.env.GDRIVE_SERVICE_ACCOUNT;
  if (!SA) return stop("未提供 GDRIVE_SERVICE_ACCOUNT");
  let google;
  try { ({ google } = await import("googleapis")); } catch (e) { return stop("無法載入 googleapis：" + e.message); }
  let drive;
  try {
    const auth = new google.auth.GoogleAuth({ credentials: JSON.parse(SA), scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
    drive = google.drive({ version: "v3", auth });
  } catch (e) { return stop("服務帳戶金鑰無效：" + e.message); }

  const list = async (q, fields) => (await drive.files.list({
    q: q + " and trashed=false", fields: `files(${fields})`, pageSize: 200,
    supportsAllDrives: true, includeItemsFromAllDrives: true,
  })).data.files || [];
  const childFolder = async (name, parentId) => {
    const l = await list(`name='${name}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name");
    return l[0] ? l[0].id : null;
  };

  let parent;
  try {
    const roots = await list("name='AllenI3Aurora' and mimeType='application/vnd.google-apps.folder'", "id,name");
    if (!roots.length) return stop("找不到（或未分享）AllenI3Aurora 資料夾給服務帳戶");
    parent = roots[0].id;
    for (const seg of ["newsletter", "noon"]) parent = parent && (await childFolder(seg, parent));
  } catch (e) { return stop("Drive 讀取失敗：" + e.message); }
  if (!parent) return stop("找不到 newsletter/noon 資料夾");

  let dates = [];
  try {
    dates = (await list(`'${parent}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name"))
      .filter((f) => /^\d{8}$/.test(f.name) && f.name <= today).sort((a, b) => (a.name < b.name ? 1 : -1));
    const recent = [...new Set(dates.map((f) => f.name))].slice(0, 5); // 同一天可能有兩個同名資料夾，以「天」計
    dates = recent.map((name) => ({ name, ids: dates.filter((f) => f.name === name).map((f) => f.id) }));
  } catch (e) { return stop("Drive 讀取失敗：" + e.message); }
  for (const d of dates) {
    try {
      const files = [];
      for (const id of d.ids) files.push(...await list(`'${id}' in parents`, "id,name,mimeType,webViewLink"));
      const f = files.find((x) => new RegExp("^艾倫極光午報_" + d.name + "\\.md$").test(x.name)) || files.find((x) => /午報.*\.md$/i.test(x.name));
      if (!f) continue;
      const res = await drive.files.get({ fileId: f.id, alt: "media", supportsAllDrives: true }, { responseType: "text" });
      const parsed = parseNoonMarkdown(typeof res.data === "string" ? res.data : String(res.data || ""));
      if (!parsed.sections.length) { console.error(`newsletter/noon/${d.name} 解析不到主題區塊，略過`); continue; }
      out.push(buildNoonJson(parsed, d.name, { source: f.webViewLink || "" }));
    } catch (e) { console.error(`newsletter/noon/${d.name} 讀取失敗：`, e.message); }
  }
  return out;
}

/* content 分支送審包（content/noon/<日期>，以及補發的 content/fin-noon-<原刊日期>/<發布日>）的摘要版。
   只取 need(ymd) 為真的日期。 */
function fromContent(today, need) {
  const out = [];
  for (const p of listTree("content")) {
    const m = p.match(/^content\/(?:noon|fin-noon-(\d{8}))\/(\d{8})\/fb\.txt$/);
    const ymd = m && (m[1] || m[2]);
    if (!ymd || ymd > today || !need(ymd)) continue;
    try {
      const parsed = parseNoonCaption(readBlob(p));
      if (parsed.ymd !== ymd || !parsed.sections.length) { console.error(`${p} 格式不符，略過`); continue; }
      out.push(buildNoonJson(parsed, ymd, { digest: true }));
    } catch (e) { console.error(`${p} 讀取失敗：`, e.message); }
  }
  return out;
}

async function main() {
  const today = taipeiYmd();
  const prev = readJson(OUT, null);
  const oldArchive = readJson(ARCHIVE, []);
  let archive = oldArchive;
  const sig = (x) => JSON.stringify(x && { ...x, updatedAt: "" });

  // 完整版（Drive）優先：最新一期一律更新；較舊的只在歷期缺漏或仍是摘要版時補上。
  const have = (ymd) => archive.find((x) => x && x.ymd === ymd);
  const full = await fromDrive(today);
  full.forEach((issue, i) => {
    const old = have(issue.ymd);
    if (!old || old.digest || (i === 0 && sig(old) !== sig(issue))) archive = mergeArchive(archive, issue);
  });
  // 備援：歷期涵蓋範圍內仍缺的日期，用 content 分支送審包的摘要版補；既有摘要版的送審包更正時跟著更新。
  const oldest = archive.length ? archive[archive.length - 1].ymd : "00000000";
  for (const issue of fromContent(today, (ymd) => ymd > oldest && (!have(ymd) || have(ymd).digest))) {
    if (sig(have(issue.ymd)) !== sig(issue)) archive = mergeArchive(archive, issue);
  }

  const issue = [full[0], archive[0]].filter(Boolean).sort((a, b) => (a.ymd < b.ymd ? 1 : -1))[0];
  if (!issue) { console.error("Drive 與 content 分支都沒有可用的午報 → 維持現有 " + OUT + " 不變。"); return; }

  // 內容沒變就不重寫（避免只改時間戳的空提交）。
  if (JSON.stringify(archive) !== JSON.stringify(oldArchive)) {
    writeFileSync(ARCHIVE, JSON.stringify(archive, null, 2) + "\n");
    console.log(`已更新 ${ARCHIVE}（${archive.length} 期）`);
  }
  if (prev && sig(prev) === sig(issue)) { console.log("午報內容無變動：" + issue.date); return; }
  writeFileSync(OUT, JSON.stringify(issue, null, 2) + "\n");
  console.log(`已更新 ${OUT}（${issue.date}${issue.digest ? "・摘要版" : ""}，${issue.sections.length} 個主題、${issue.count} 則）`);
}

main().catch((e) => { console.error(e); process.exit(0); });
