/* =====================================================================
   PilotOne Drive 橋接（純邏輯，供 drive-bridge.mjs 與測試共用）

   Claude 發文排程（Mac mini）不再用 Chrome 發文，而是在各主題的 Drive 日期資料夾下
   寫一個標準「送審包」：

     AllenI3Aurora/<主題資料夾>/<YYYYMMDD>/pilotone/
        manifest.json  ＋  fb.txt／ig.txt／threads.txt  ＋  圖卡 PNG／JPEG

   social-publish.yml 每輪先跑 drive-bridge.mjs：以 GDRIVE_SERVICE_ACCOUNT（唯讀）讀取
   台北「今天＋昨天」的送審包，原樣複製到 content 分支 content/<topic>/<YYYYMMDD>/，
   再交給既有的 ingest-content.mjs 驗證、轉 JPEG、建立 PilotOne 審核草稿。
   ===================================================================== */

/* 主題代碼 → AllenI3Aurora 底下的 Drive 資料夾路徑（與 ingest-core.mjs KNOWN_TOPICS 一致） */
export const DRIVE_PATHS = {
  "txf-flash": ["finance", "twex"],
  "tsm-prebrief": ["finance", "TSMPreBrief"],
  daily: ["newsletter", "day"],
  noon: ["newsletter", "noon"],
  heatmap: ["finance", "heatmap"],
  stockradar: ["finance", "stockradar"],
  "tw-whale-weekly": ["finance", "whale"],
  weekly: ["newsletter", "week"],        // 艾倫極光週報（每週日 08:00；scripts/weekly/make_weekly.py 產出，SOP docs/WEEKLY_SOP.md）
  monthly: ["newsletter", "month"],      // 艾倫極光月報（每月 1 日 07:00；scripts/monthly/make_monthly.py 產出，SOP docs/MONTHLY_SOP.md）
  dailypick: ["finance", "dailypick"],   // 極光日報・每日來一股（StockAdvisor daily_pick 產出；送審包由 trig_01Ry179YweYhjcFnzmriGQao 每日 18:49 寫入）
  industryflow: ["finance", "industryflow"], // 極光日報・產業資金動能（StockAdvisor industry_flow 產出；Mac mini launchd 每日 20:00）
  revenue3up: ["finance", "revenue3up"],     // 極光月報・營收三升選股（StockAdvisor revenue_screen 產出；Mac mini launchd 每月 20 日 21:00）
  "ma-breakout": ["finance", "mabreakout"],  // 今日關注動態・台股均線多頭突破（Claude 排程 trig_016ocRoGkEaM7AcXoJ1icNKE 交易日 16:08 寫入；2026-12-23 補登，先前送審包未被匯入）
};
/* 主題家族：同一天可有多份送審包，各放在 pilotone/<子代碼>/ 底下，topic＝<前綴>-<子代碼>。
   yt ＝ 常看 YouTube 重點筆記（每支影片一份；子代碼＝YouTube 影片 ID 或 IG 短碼），
   Drive：AllenI3Aurora/notes/youtube/<YYYYMMDD>/pilotone/<影片ID>/manifest.json… */
export const DRIVE_FAMILIES = {
  yt: { path: ["notes", "youtube"], sub: /^[A-Za-z0-9_-]{6,20}$/ },
  // pc ＝ 自有 Podcast 節目單集（每集一份；子代碼自訂英數，如 ep012、daily-1124），
  // Drive：AllenI3Aurora/podcast/episodes/<YYYYMMDD>/pilotone/<子代碼>/（manifest＋podcast.txt＋音檔）
  pc: { path: ["podcast", "episodes"], sub: /^[A-Za-z0-9_-]{2,40}$/ },
  // pn ＝ 常聽 Podcast 重點筆記（他人節目每集一份；子代碼＝<節目代碼>-<YYYYMMDD>，如 yutinghao-20261124），
  // Drive：AllenI3Aurora/notes/podcast/<YYYYMMDD>/pilotone/<集數ID>/（scripts/podnotes/make_package.py 產出）
  pn: { path: ["notes", "podcast"], sub: /^[a-z0-9][a-z0-9-]{1,30}-\d{8}$/ },
};
/* 音檔不推進 git（content 分支會暴肥）：橋接只寫 <檔名>.drive.json 指向 Drive 檔案，
   發布時由排程器以服務帳戶直接從 Drive 下載後上傳 GitHub Releases。 */
export const AUDIO_NAME = /\.(mp3|m4a|mp4|aac|wav)$/i;
export const DRIVE_STUB = ".drive.json";
export const driveStub = (f) => ({ id: f.id, name: f.name, size: f.size != null ? Number(f.size) : null, mimeType: f.mimeType || null, modifiedTime: f.modifiedTime || null });
export function familyTopic(prefix, sub) {
  const f = DRIVE_FAMILIES[prefix];
  return f && f.sub.test(String(sub || "")) ? `${prefix}-${sub}` : null;
}
export const PKG_DIR = "pilotone";
export const MANIFEST = "manifest.json";
const SAFE_NAME = /^[^/\\]+$/;

/* manifest 內引用的所有檔名（文案＋圖卡），去重、排除不安全路徑 */
export function referencedFiles(m) {
  const out = new Set();
  const bad = [];
  const p = (m && m.platforms) || {};
  for (const key of Object.keys(p)) {
    const c = p[key] || {};
    for (const n of [c.caption, c.audio, ...(Array.isArray(c.images) ? c.images : [])]) {
      if (n == null || n === "") continue;
      const s = String(n);
      if (!SAFE_NAME.test(s) || s.includes("..") || s === MANIFEST) bad.push(s);
      else out.add(s);
    }
  }
  return { files: [...out], bad };
}

/* 是否需要把 Drive 送審包同步到 content 分支 */
export function needsSync(local, drive) {
  if (!drive) return { sync: false, reason: "Drive 無送審包" };
  if (!local) return { sync: true, reason: "content 分支尚無此送審包" };
  if (!drive.producedAt) return { sync: JSON.stringify(local) !== JSON.stringify(drive), reason: "manifest 無 producedAt，以內容比對" };
  if (local.producedAt === drive.producedAt) return { sync: false, reason: "producedAt 相同，素材未變更" };
  return { sync: true, reason: `producedAt 變更（${local.producedAt || "無"} → ${drive.producedAt}）` };
}

/* Drive 同名檔（含「(1)」副本或重複上傳）：取完全同名、最後修改者 */
export function pickFile(list, name) {
  const same = (list || []).filter((f) => f && f.name === name && !f.trashed);
  if (!same.length) return null;
  return same.sort((a, b) => String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || "")))[0];
}

/* Drive 同名資料夾（例如「20261118」與「20261118 2」）：只認完全同名，多筆時取最早建立者 */
export function pickFolder(list, name) {
  const same = (list || []).filter((f) => f && f.name === name && !f.trashed);
  if (!same.length) return null;
  return same.sort((a, b) => String(a.createdTime || "").localeCompare(String(b.createdTime || "")))[0];
}

/* Drive 查詢字串的單引號跳脫 */
export const q = (s) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
