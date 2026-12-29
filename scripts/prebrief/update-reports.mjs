/* =====================================================================
   台股盤前速報 — 把 Drive 上的完整報告轉成前台可讀的內容（focus-update.yml 執行，
   排在 update-focus.mjs 之後）。

   1. 當日（data/prebrief.json 的日期）即寫入 data/prebrief-archive.json（歷期彙整當天就有）
   2. 歷期卡片連結一律改連本站 prebrief.html?d=<YYYYMMDD>（原本連 Drive 的 HTML 原始檔）
   3. 讀 Drive `finance/TSMPreBrief/<YYYYMMDD>/…盤前速報….html` → `data/prebrief/<YYYYMMDD>.json`
      （當日每輪重讀；歷期還沒有檔案的每輪補最多 40 天，自動補齊不必手動）

   未設定 GDRIVE_SERVICE_ACCOUNT 或讀取失敗時只做 1、2，不會失敗。
   純邏輯在 report-core.mjs，測試 node --test scripts/prebrief/report.test.mjs。
   ===================================================================== */
import { dayFolderIds } from "../drive-days.mjs";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { parseReport, archiveEntryOf, migrateArchive, upsertArchive, missingDays } from "./report-core.mjs";

const PB = "data/prebrief.json", PA = "data/prebrief-archive.json", DIR = "data/prebrief";
const HTML_PATTERNS = [/盤前速報_\d{8}\.html?$/i, /盤前速報.*\.html?$/i, /PreBrief.*\.html?$/i];

function taipeiYmd(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}`;
}
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };

async function main() {
  const cur = readJson(PB, {});
  let arch = readJson(PA, []);
  if (!Array.isArray(arch)) arch = [];
  let archChanged = false;

  const mig = migrateArchive(arch);
  if (mig.changed) { arch = mig.list; archChanged = true; }
  const entry = archiveEntryOf(cur);
  if (entry) { const up = upsertArchive(arch, entry); if (up.changed) { arch = up.list; archChanged = true; } }
  if (archChanged) { writeFileSync(PA, JSON.stringify(arch, null, 2) + "\n"); console.log("已更新 data/prebrief-archive.json（當日卡片／站內連結）"); }

  const SA = process.env.GDRIVE_SERVICE_ACCOUNT;
  if (!SA) { console.error("未提供 GDRIVE_SERVICE_ACCOUNT → 不讀完整報告。"); return; }
  let drive;
  try {
    const { google } = await import("googleapis");
    const auth = new google.auth.GoogleAuth({ credentials: JSON.parse(SA), scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
    drive = google.drive({ version: "v3", auth });
  } catch (e) { console.error("無法使用 Drive：" + e.message); return; }

  const list = async (q, fields) => (await drive.files.list({
    q: q + " and trashed=false", fields: `files(${fields})`, pageSize: 1000, supportsAllDrives: true, includeItemsFromAllDrives: true,
  })).data.files || [];
  const FOLDER = "mimeType='application/vnd.google-apps.folder'";
  const folders = async (name, parentId) => (await list(`name='${name.replace(/'/g, "\\'")}' and '${parentId}' in parents and ${FOLDER}`, "id")).map((f) => f.id);

  let parent;
  try {
    const roots = await list(`name='AllenI3Aurora' and ${FOLDER}`, "id");
    parent = roots[0] && roots[0].id;
    for (const seg of ["finance", "TSMPreBrief"]) parent = parent && (await folders(seg, parent))[0];
  } catch (e) { console.error("Drive 讀取失敗：" + e.message); return; }
  if (!parent) { console.error("找不到 finance/TSMPreBrief 資料夾。"); return; }

  mkdirSync(DIR, { recursive: true });
  const have = readdirSync(DIR).map((f) => (f.match(/^(\d{8})\.json$/) || [])[1]).filter(Boolean);
  const todayYmd = String(cur.date || "").replace(/\D/g, "");
  const want = [];
  if (todayYmd.length === 8) want.push(todayYmd);
  for (const y of missingDays(arch, have, taipeiYmd())) if (!want.includes(y)) want.push(y);

  let dayFolders = [];
  try { dayFolders = await list(`'${parent}' in parents and ${FOLDER}`, "id,name"); } catch (e) { console.error("Drive 讀取失敗：" + e.message); return; }

  for (const ymd of want) {
    try {
      const files = [];
      for (const id of dayFolderIds(dayFolders, ymd)) files.push(...await list(`'${id}' in parents`, "id,name"));
      let f = null;
      for (const p of HTML_PATTERNS) { f = files.find((x) => p.test(x.name)); if (f) break; }
      if (!f) { console.log(`${ymd}：資料夾內沒有完整報告 HTML，略過。`); continue; }
      const res = await drive.files.get({ fileId: f.id, alt: "media", supportsAllDrives: true }, { responseType: "text" });
      const report = parseReport(typeof res.data === "string" ? res.data : String(res.data || ""), ymd);
      if (!report) { console.log(`${ymd}：完整報告解析不出段落，略過。`); continue; }
      const out = JSON.stringify(report) + "\n", file = `${DIR}/${ymd}.json`;
      let old = ""; try { old = readFileSync(file, "utf8"); } catch { old = ""; }
      if (old !== out) { writeFileSync(file, out); console.log(`已寫入 ${file}（${report.sections.length} 段）`); }
    } catch (e) { console.error(`${ymd}：讀取完整報告失敗（略過）：` + e.message); }
  }
}

main().catch((e) => { console.error(e); process.exit(0); });
