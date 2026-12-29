/* =====================================================================
   content 分支送審包 → 今日關注動態的備援來源（update-focus.mjs、noon/update-noon.mjs 與測試共用）

   背景（2026-12-28）：Mac mini 的 Google Drive 桌面版停止上傳時，Drive 日期資料夾會停在舊的一天，
   但 PilotOne 送審包可能已由其他途徑推上 content 分支。content 分支的日期比 Drive 新就改用它，
   Drive 補上同一天的完整檔後自動換回 Drive 版（同日以 Drive 為準）。
   ===================================================================== */
import { execFileSync } from "node:child_process";

const git = (...a) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const IMG = /\.(png|jpe?g)$/i;

/** content 分支某主題底下的全部檔案路徑；讀不到回傳空陣列。 */
export function listTree(root, ref = "origin/content") {
  try { return git("ls-tree", "-r", "--name-only", ref, root + "/").split("\n").filter(Boolean); } catch { return []; }
}
export const readBlob = (path, ref = "origin/content") => git("show", `${ref}:${path}`);

/** 送審包日期（新到舊）；只收有 manifest.json 且不晚於 today 的日期資料夾。 */
export function packageDates(tree, root, today) {
  const re = new RegExp("^" + root + "/(\\d{8})/manifest\\.json$");
  return tree.map((p) => (p.match(re) || [])[1]).filter((d) => d && d <= today).sort().reverse();
}

/** 圖卡網址：ingest 轉好的 _publish JPEG 優先，其次原檔；找不到回傳空字串。 */
export function imageUrl(tree, dir, name, repo, ref = "content") {
  if (!IMG.test(String(name)) || /[/\\]/.test(String(name))) return "";
  const url = (rel) => `https://raw.githubusercontent.com/${repo}/${ref}/${dir}/${rel.split("/").map(encodeURIComponent).join("/")}`;
  const jpg = "_publish/" + String(name).replace(IMG, ".jpg");
  if (tree.includes(`${dir}/${jpg}`)) return url(jpg);
  return tree.includes(`${dir}/${name}`) ? url(name) : "";
}

/** 是否改用送審包：日期較新，或同日但 Drive 資料夾還沒齊全（缺圖或文案）。 */
export const preferPackage = (pkgYmd, driveYmd, driveReady) =>
  !!pkgYmd && (!driveYmd || pkgYmd > driveYmd || (pkgYmd === driveYmd && !driveReady));

/* 送審包 → 與 Drive files.list 同形的檔案清單（多了 url／text），沿用 update-focus.mjs 既有的挑檔與解析流程。
   textName：文案對應的 Drive 檔名（讓 textPatterns 挑得到）；IG 圖排前面。 */
export function packageFiles({ tree, root, ymd, repo, caption, textName, text }) {
  const dir = `${root}/${ymd}`;
  const names = tree.filter((p) => p.startsWith(dir + "/")).map((p) => p.slice(dir.length + 1)).filter((n) => !n.includes("/") && IMG.test(n));
  const ig = (n) => (/(Instagram|_IG)/i.test(n) ? 0 : 1);
  const files = names.sort((a, b) => ig(a) - ig(b) || (a < b ? -1 : 1))
    .map((name) => { const url = imageUrl(tree, dir, name, repo); return { id: "", name, url, webViewLink: url }; });
  // 首行「今日關注動態｜…」是貼文抬頭、不是內文，去掉後才與 Drive 文案同形
  const body = String(text || "").replace(/^\s*今日關注動態｜[^\n]*\n/, "");
  files.push({ id: "", name: textName || caption, text: body, webViewLink: "" });
  return files;
}

/* 選股雷達社群文案（ig.txt，2026-12-23 起的格式）→ TOP10 明細。
   文案只有名單，列的順序＝漲跌幅排序。十檔與五項訊號行缺任何一項就回傳空陣列，不猜。 */
const SIGNAL_LINES = [["gc", /KD\s*黃金交叉[:：](.*)/], ["ma", /均線多頭排列[:：](.*)/], ["om", /營益率達標[:：](.*)/], ["rev", /營收年增達標[:：](.*)/], ["eps", /EPS\s*年增達標[:：](.*)/]];
const SIGNAL_LINES_NUM = [["gc", /KD\s*黃金交叉/], ["ma", /均線多頭/], ["om", /營益率/], ["rev", /營收年增/], ["eps", /EPS\s*年增/]];

/* 2026-12-28 起的格式：【今日排行】「1. 2464 盟立　193.00 元　🔺2.39%」＋【五項訊號】「🔸 名稱（說明）：代號 股名、…｜無」。 */
function parseRadarNumbered(text) {
  const lines = String(text || "").split(/\r?\n/);
  const rows = [];
  for (const l of lines) {
    const m = l.match(/^\s*(\d{1,2})\.\s*(\d{4,6})\s+(\S+)\s+[\d,.]+\s*元\s+(?:(🔺|🔻)\s*(\d+(?:\.\d+)?)%|平盤)/u);
    if (!m) continue;
    if (Number(m[1]) !== rows.length + 1) return [];
    rows.push({ code: m[2], name: m[3], changePct: m[5] ? (m[4] === "🔻" ? "-" : "+") + m[5] + "%" : "0.00%", up: m[4] !== "🔻", signals: [] });
  }
  if (rows.length !== 10) return [];
  const sig = lines.filter((l) => /^\s*🔸/u.test(l));
  for (const [key, pat] of SIGNAL_LINES_NUM) {
    const hit = sig.map((l) => l.match(/^\s*🔸\s*([^（(：:]+)(?:[（(][^）)]*[）)])?\s*[：:]\s*(.+)$/u)).find((m) => m && pat.test(m[1]));
    if (!hit) return [];
    if (/^(本期)?無/.test(hit[2].trim())) continue;
    for (const raw of hit[2].split("、")) {
      const row = rows.find((r) => r.code === (raw.match(/\d{4,6}/) || [])[0]);
      if (!row) return [];
      row.signals.push(key);
    }
  }
  return rows;
}

export function parseRadarCaption(text) {
  const numbered = parseRadarNumbered(text);
  if (numbered.length) return numbered;
  const lines = String(text || "").split(/\r?\n/).filter((l) => /^\s*▸/.test(l));
  const rows = [];
  const re = /([^\s、，：:▸()（）]+)[(（](\d{4,6})[)）]\s*(?:(🔺|🔻)\s*(\d+(?:\.\d+)?)%|平盤)/gu;
  for (const l of lines) {
    for (const m of l.matchAll(re)) {
      if (rows.some((r) => r.code === m[2])) continue;
      const down = m[3] === "🔻";
      rows.push({ code: m[2], name: m[1], changePct: m[4] ? (down ? "-" : "+") + m[4] + "%" : "0.00%", up: !down, signals: [] });
    }
  }
  if (rows.length !== 10) return [];
  for (const [key, pat] of SIGNAL_LINES) {
    const hit = lines.map((l) => l.match(pat)).find(Boolean);
    if (!hit) return [];
    if (/本期無/.test(hit[1])) continue;
    for (const raw of hit[1].split(/[、，,]/)) {
      const name = raw.replace(/[(（].*$/, "").trim();
      const row = rows.find((r) => r.name === name);
      if (!row) return [];
      row.signals.push(key);
    }
  }
  return rows;
}
