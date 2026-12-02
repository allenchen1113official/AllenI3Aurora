#!/usr/bin/env node
// 前台連結檢查：掃描前台頁面／元件／data/*.json 內所有連結，
// 站內連結比對 repo 檔案，站外連結實際連線。只讀不寫；有失效連結時結束碼 1。
// 用法：node scripts/check-links.mjs [--internal-only] [--json 報告路徑]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_HOST = "allenchen1113official.github.io";
const SITE_BASE = "/AllenI3Aurora/";
const KIT_DIR = "ui_kits/aurora";
const ANNULI_SITE = "https://allenchen1113official.github.io/allenannuli/";
const ANNULI_REFS = ["admin.html", "config.js"];

const URL_RE = /https?:\/\/[^\s"'<>`\\)\]}]+/g;
const ATTR_RE = /(?:href|src|action|poster)\s*[=:]\s*["'`]([^"'`]+)["'`]/g;
const REL_RE = /["'`]((?:\.{0,2}\/)?[\w\-./%]+\.(?:html|json|js|jsx|css|png|jpe?g|svg|webp|xml|ico|mp3|pdf|woff2?)(?:[?#][^"'`]*)?)["'`]/g;

// 前台會載入的檔案（後台 admin/ 不在範圍）
export function frontFiles(root = ROOT) {
  const ls = (dir, re) => fs.existsSync(path.join(root, dir))
    ? fs.readdirSync(path.join(root, dir)).filter((f) => re.test(f)).map((f) => path.posix.join(dir, f)) : [];
  const out = [
    ...ls(".", /\.(html|js|xml)$/).filter((f) => !/^_ds_/.test(f)),
    "styles.css",
    ...ls(KIT_DIR, /\.(jsx|html)$/),
    ...ls("data", /\.json$/),
  ];
  for (const d of fs.readdirSync(path.join(root, "data"), { withFileTypes: true })) {
    if (d.isDirectory()) out.push(...ls(path.posix.join("data", d.name), /\.json$/));
  }
  return out.map((f) => f.replace(/^\.\//, "")).filter((f) => fs.existsSync(path.join(root, f))).sort();
}

export function extractLinks(text) {
  const external = new Set(), internal = new Set();
  for (const m of text.matchAll(URL_RE)) external.add(m[0].replace(/[.,;，。、）]+$/, ""));
  for (const re of [ATTR_RE, REL_RE]) {
    for (const m of text.matchAll(re)) {
      const v = m[1];
      if (/^(https?:|\/\/|mailto:|tel:|data:|javascript:|blob:|#)/.test(v) || /[${}\s]/.test(v)) continue;
      if (!/[./]/.test(v)) continue; // 純文字（非路徑）
      internal.add(v);
    }
  }
  return { external: [...external], internal: [...internal] };
}

// 站內路徑 → repo 相對路徑候選（頁面有 <base href="/AllenI3Aurora/ui_kits/aurora/">）
export function internalCandidates(file, ref) {
  let p = ref.split("#")[0].split("?")[0];
  try { p = decodeURIComponent(p); } catch { /* 保留原樣 */ }
  if (!p) return null;
  if (p.startsWith(SITE_BASE)) p = p.slice(SITE_BASE.length);
  else if (p.startsWith("/")) return [path.posix.normalize("__outside__" + p)];
  if (p === "" ) return ["index.html"];
  const idx = (x) => (x.endsWith("/") || x === "." ? path.posix.join(x, "index.html") : x);
  return [...new Set([
    path.posix.normalize(path.posix.join(path.posix.dirname(file), p)),
    path.posix.normalize(p),
    path.posix.normalize(path.posix.join(KIT_DIR, p)),
  ].map(idx))];
}

// 本站絕對網址 → repo 路徑；路徑大小寫不符（GitHub Pages 區分大小寫）回傳 caseError
export function siteUrlToPath(url) {
  const u = new URL(url);
  if (u.hostname !== SITE_HOST) return null;
  let p; try { p = decodeURIComponent(u.pathname); } catch { p = u.pathname; }
  if (!p.toLowerCase().startsWith(SITE_BASE.toLowerCase())) return null; // 其他 Pages 網站 → 走連線檢查
  const rel = p.slice(SITE_BASE.length);
  return { rel: rel === "" || rel.endsWith("/") ? rel + "index.html" : rel, caseError: !p.startsWith(SITE_BASE) };
}

// 不檢查：API 端點／需登入或帶參數才有意義的位址／XML 命名空間
const SKIP = [
  /^https?:\/\/(www\.)?w3\.org\//, /^http:\/\/www\.itunes\.com\/dtds/, /^https?:\/\/(www\.)?google\.com\/schemas/,
  /^https?:\/\/purl\.org\//, /^https?:\/\/podcastindex\.org\/namespace/, /schemas\.|\/xmlns/,
  /^https:\/\/(firestore|identitytoolkit|securetoken|www)\.googleapis\.com/, /^https:\/\/[\w-]+\.supabase\.co/,
  /^https:\/\/mis\.twse\.com\.tw/, /^https:\/\/openapi\.twse\.com\.tw/, /^https:\/\/www\.tpex\.org\.tw\/openapi/,
  /^https:\/\/api\./, /allorigins|corsproxy|codetabs|cors\./, /^https:\/\/calendar\.google\.com\/calendar\/(embed|u\/)/,
  /^https:\/\/accounts\.google\.com/, /^https:\/\/myaccount\.google\.com/, /^https?:\/\/localhost/,
];
// 程式裡接參數用的網址前綴（如分享連結 ...?u=），不是完整連結
const PARTIAL = /[=?&]$|\$\{|\$$/;
// 會擋機器人的網站：403／429／999 不算失效，列「無法自動確認」
const BOT_WALL = /(facebook|instagram|threads|linkedin|ptt|yahoo|x|twitter|tradingview|medium|reuters|bloomberg|wsj|sina|sohu|udn|ctee|cnyes|foxbusiness|cbsnews|atptour)\.(com|net|cc|com\.cn|com\.tw)$/;

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function get(url, method = "GET") {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch(url, { method, redirect: "follow", signal: ctl.signal,
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,image/*,*/*;q=0.8", "accept-language": "zh-TW,zh;q=0.9,en;q=0.8" } });
    const type = r.headers.get("content-type") || "";
    try { await r.body?.cancel(); } catch { /* 忽略 */ }
    return { status: r.status, final: r.url, type };
  } catch (e) {
    return { status: 0, error: String(e?.cause?.code || e?.name || e).slice(0, 60) };
  } finally { clearTimeout(t); }
}

// 回傳 { state: ok|broken|private|unknown, note }
export async function checkExternal(url) {
  const host = new URL(url).hostname;
  // YouTube：watch 頁永遠 200，改問 oEmbed（404＝影片不存在、401／403＝私人或不可嵌入）
  const yt = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  if (yt) {
    const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + yt[1])}`);
    if (r.status === 200) return { state: "ok", note: "200" };
    if (r.status === 404 || r.status === 400) return { state: "broken", note: "影片不存在" };
    if (r.status === 401 || r.status === 403) return { state: "private", note: "影片為私人或不可嵌入" };
    return { state: "unknown", note: String(r.status || r.error) };
  }
  let r = await get(url);
  if (r.status === 0) r = await get(url); // 連線錯誤重試一次
  if (r.status === 0) return { state: "unknown", note: r.error };
  const final = r.final || url;
  if (/accounts\.google\.com\/(v3\/signin|ServiceLogin|signin)/.test(final)) return { state: "private", note: "需登入 Google（未公開分享）" };
  if (r.status >= 200 && r.status < 400) {
    if (/drive\.google\.com\/thumbnail/.test(url) && !/^image\//.test(r.type)) return { state: "private", note: "縮圖讀不到（未公開分享）" };
    return { state: "ok", note: String(r.status) };
  }
  if (r.status === 404 || r.status === 410) return { state: "broken", note: String(r.status) };
  if (r.status === 400 && /(facebook|instagram|threads)\.(com|net)$/.test(host)) return { state: "unknown", note: "400（Meta 擋自動檢查）" };
  if ([401, 403, 405, 406, 429, 451, 999].includes(r.status) || r.status >= 500) {
    if (/^(drive|docs)\.google\.com$/.test(host) && (r.status === 401 || r.status === 403)) return { state: "private", note: `${r.status}（未公開分享）` };
    return { state: BOT_WALL.test(host) || r.status !== 404 ? "unknown" : "broken", note: String(r.status) };
  }
  return { state: "broken", note: String(r.status) };
}

// 後台維護、前台直接顯示的 Firestore 公開集合（覆蓋 kit.jsx 內建預設）
const FS_BASE = "https://firestore.googleapis.com/v1/projects/alleni3aurora/databases/(default)/documents/";
const FS_COLLECTIONS = ["aurora_stats", "aurora_focus", "aurora_reading", "aurora_podcasts", "aurora_podcast_episodes", "aurora_links", "aurora_issues", "aurora_annuli"];
export async function firestoreLinks(fetchImpl = fetch) {
  const out = new Map();
  for (const col of FS_COLLECTIONS) {
    try {
      const r = await fetchImpl(`${FS_BASE}${col}?pageSize=300`);
      if (!r.ok) { console.log(`（Firestore ${col} 讀不到：${r.status}，略過）`); continue; }
      const text = JSON.stringify(await r.json());
      for (const u of extractLinks(text).external) if (!u.startsWith(FS_BASE)) out.set(u, `Firestore ${col}（後台維護）`);
    } catch (e) { console.log(`（Firestore ${col} 讀取失敗，略過）`); }
  }
  return out;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export function scan(root = ROOT) {
  const ext = new Map(), problems = [];
  for (const f of frontFiles(root)) {
    const { external, internal } = extractLinks(fs.readFileSync(path.join(root, f), "utf8"));
    for (const ref of internal) {
      if (f.startsWith("data/vlog/")) continue; // Drive 上的成片檔名，不是連結
      if (ANNULI_REFS.includes(ref) && /annuli-live\.js$|Timeline\.jsx$/.test(f)) { // 接在個人年輪網站網址後面的路徑
        const u = ANNULI_SITE + ref; if (!ext.has(u)) ext.set(u, []); ext.get(u).push(f); continue;
      }
      const c = internalCandidates(f, ref);
      if (c && !c.some((p) => fs.existsSync(path.join(root, p)))) problems.push({ file: f, url: ref, state: "broken", note: "站內檔案不存在" });
    }
    for (const u of external) {
      let parsed; try { parsed = new URL(u); } catch { continue; }
      const site = siteUrlToPath(u);
      if (site) {
        if (site.caseError) problems.push({ file: f, url: u, state: "broken", note: "路徑大小寫不符（GitHub Pages 區分大小寫）" });
        else if (!fs.existsSync(path.join(root, site.rel))) problems.push({ file: f, url: u, state: "broken", note: "站內檔案不存在" });
        continue;
      }
      if (parsed.hostname === "raw.githubusercontent.com" && /\/AllenI3Aurora\/main\//i.test(parsed.pathname)) {
        const rel = decodeURIComponent(parsed.pathname.split(/\/main\//)[1]);
        if (!fs.existsSync(path.join(root, rel))) problems.push({ file: f, url: u, state: "broken", note: "main 分支沒有這個檔案" });
        continue;
      }
      if (SKIP.some((re) => re.test(u)) || PARTIAL.test(u)) continue;
      if (!ext.has(u)) ext.set(u, []);
      ext.get(u).push(f);
    }
  }
  return { ext, problems };
}

async function main() {
  const args = process.argv.slice(2);
  const jsonAt = args.includes("--json") ? args[args.indexOf("--json") + 1] : "";
  const { ext, problems } = scan();
  console.log(`前台檔案 ${frontFiles().length} 個；站外連結 ${ext.size} 個；站內問題 ${problems.length} 個`);
  const results = [...problems];
  if (!args.includes("--internal-only")) {
    for (const [u, where] of await firestoreLinks()) {
      if (siteUrlToPath(u) || SKIP.some((re) => re.test(u)) || PARTIAL.test(u)) continue;
      if (!ext.has(u)) ext.set(u, []);
      ext.get(u).push(where);
    }
    const urls = [...ext.keys()];
    const checked = await pool(urls, 12, checkExternal);
    urls.forEach((u, i) => { if (checked[i].state !== "ok") results.push({ file: ext.get(u).join(", "), url: u, ...checked[i] }); });
    console.log(`站外連結正常 ${checked.filter((c) => c.state === "ok").length}／${urls.length}`);
  }
  const label = { broken: "失效", private: "未公開", unknown: "無法自動確認" };
  for (const s of ["broken", "private", "unknown"]) {
    const rows = results.filter((r) => r.state === s);
    console.log(`\n== ${label[s]}（${rows.length}）==`);
    for (const r of rows) console.log(`[${r.note}] ${r.url}\n    ← ${r.file}`);
  }
  if (jsonAt) fs.writeFileSync(jsonAt, JSON.stringify(results, null, 1));
  process.exitCode = results.some((r) => r.state === "broken" || r.state === "private") ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
