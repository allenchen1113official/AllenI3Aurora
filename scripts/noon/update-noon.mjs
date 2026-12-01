/* =====================================================================
   艾倫極光午報 — 上網站（伺服器端，由 focus-update.yml 執行，排在 update-focus.mjs 之前）。

   讀 Drive AllenI3Aurora/newsletter/noon/<台北今日或最近一日>/艾倫極光午報_<YYYYMMDD>.md
   → data/noon.json（最新一期，noon.html 讀取）＋ data/noon-archive.json（近 30 期完整內容）。
   首頁「今日關注動態」的午報卡片由 update-focus.mjs 讀 data/noon.json 帶入。
   授權同 update-focus.mjs：GDRIVE_SERVICE_ACCOUNT。未設定或讀取失敗時維持現有檔案（不會失敗）。
   ===================================================================== */
import { writeFileSync, readFileSync } from "node:fs";
import { parseNoonMarkdown, buildNoonJson, mergeArchive } from "./noon-core.mjs";

const OUT = "data/noon.json";
const ARCHIVE = "data/noon-archive.json";

function taipeiYmd(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).reduce((a, x) => ((a[x.type] = x.value), a), {});
  return `${p.year}${p.month}${p.day}`;
}
const readJson = (p, fb) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fb; } };
const keep = (reason) => { console.error(reason + " → 維持現有 " + OUT + " 不變。"); process.exit(0); };

async function main() {
  const SA = process.env.GDRIVE_SERVICE_ACCOUNT;
  if (!SA) keep("未提供 GDRIVE_SERVICE_ACCOUNT");
  let google;
  try { ({ google } = await import("googleapis")); } catch (e) { keep("無法載入 googleapis：" + e.message); }
  let drive;
  try {
    const auth = new google.auth.GoogleAuth({ credentials: JSON.parse(SA), scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
    drive = google.drive({ version: "v3", auth });
  } catch (e) { keep("服務帳戶金鑰無效：" + e.message); }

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
    if (!roots.length) keep("找不到（或未分享）AllenI3Aurora 資料夾給服務帳戶");
    parent = roots[0].id;
    for (const seg of ["newsletter", "noon"]) parent = parent && (await childFolder(seg, parent));
  } catch (e) { keep("Drive 讀取失敗：" + e.message); }
  if (!parent) keep("找不到 newsletter/noon 資料夾");

  // 由新到舊找第一個有午報 .md 的日期資料夾（不晚於台北今日；最多往回 5 個）。
  const today = taipeiYmd();
  const dates = (await list(`'${parent}' in parents and mimeType='application/vnd.google-apps.folder'`, "id,name"))
    .filter((f) => /^\d{8}$/.test(f.name) && f.name <= today).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(0, 5);
  let issue = null;
  for (const d of dates) {
    try {
      const files = await list(`'${d.id}' in parents`, "id,name,mimeType,webViewLink");
      const f = files.find((x) => new RegExp("^艾倫極光午報_" + d.name + "\\.md$").test(x.name)) || files.find((x) => /午報.*\.md$/i.test(x.name));
      if (!f) continue;
      const res = await drive.files.get({ fileId: f.id, alt: "media", supportsAllDrives: true }, { responseType: "text" });
      const parsed = parseNoonMarkdown(typeof res.data === "string" ? res.data : String(res.data || ""));
      if (!parsed.sections.length) { console.error(`newsletter/noon/${d.name} 解析不到主題區塊，往前一期找`); continue; }
      issue = buildNoonJson(parsed, d.name, { source: f.webViewLink || "" });
      break;
    } catch (e) { console.error(`newsletter/noon/${d.name} 讀取失敗：`, e.message); }
  }
  if (!issue) keep("近 5 個日期資料夾都沒有可用的午報");

  // 內容沒變就不重寫（避免只改時間戳的空提交）。
  const prev = readJson(OUT, null);
  const sig = (x) => JSON.stringify(x && { ...x, updatedAt: "" });
  if (prev && sig(prev) === sig(issue)) { console.log("午報內容無變動：" + issue.date); return; }

  writeFileSync(OUT, JSON.stringify(issue, null, 2) + "\n");
  writeFileSync(ARCHIVE, JSON.stringify(mergeArchive(readJson(ARCHIVE, []), issue), null, 2) + "\n");
  console.log(`已更新 ${OUT}（${issue.date}，${issue.sections.length} 個主題、${issue.count} 則）`);
}

main().catch((e) => { console.error(e); process.exit(0); });
