#!/usr/bin/env node
/* 單期靜態頁：把各欄目頁（daily.html?d=… 等）以 jsdom 跑一次，存成 issues/<欄目>/<期別>.html。
   版面與內容完全沿用欄目頁的程式，這裡只換 <head> 的標題／說明／分享圖／canonical，並拿掉歷期清單與內嵌程式。
   輸出不含時間戳，資料與版面沒變就不會改檔。來源已移除的舊期別保留原檔。單頁失敗只略過該頁。
   用法：node scripts/seo/build-issues.mjs（需先 npm install --no-save jsdom@26） */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SITE, collectIssues } from "./seo-core.mjs";
import { loadData } from "./load-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BASE = new URL(SITE).pathname;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** 期別頁的本機資料讀取：只允許讀本 repo 的 data/。 */
export function localFetch(root) {
  return async (u) => {
    const p = new URL(u, SITE).pathname;
    const file = path.join(root, p.slice(BASE.length));
    const ok = p.startsWith(BASE + "data/") && file.startsWith(path.join(root, "data") + path.sep) && fs.existsSync(file);
    return { ok, status: ok ? 200 : 404, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
  };
}

export async function renderIssue(JSDOM, template, issue, { root = ROOT, older = null, newer = null } = {}) {
  const dom = new JSDOM(template, { url: issue.url, runScripts: "dangerously", beforeParse(w) { w.fetch = localFetch(root); w.AuroraIssue = { best: (u) => u, path: () => "" }; } });
  const { document: d } = dom.window;
  try {
    for (let i = 0; i < 12; i++) await tick();
    if ([...d.querySelectorAll('[id="empty"]')].some((e) => !e.hidden)) throw new Error("欄目頁顯示為無資料");
    // 先拿掉列有各期日期的歷期清單，再確認畫面真的是這一期（欄目頁找不到指定期別時會退回最新一期）。
    for (const id of ["histPanel", "past-box", "b-hist"]) d.getElementById(id)?.remove();
    const text = d.querySelector(".wrap").textContent;
    if (!issue.marks.some((k) => text.includes(k))) throw new Error("內容不是 " + issue.date);

    d.querySelectorAll("script").forEach((s) => { if (!/support-link|subscribe-box|web-analytics/.test(s.src)) s.remove(); });
    d.getElementById("toast").textContent = "";
    d.querySelectorAll("a[href]").forEach((a) => {
      const h = a.getAttribute("href");
      if (!/^(#|\/|[a-z]+:)/i.test(h)) a.setAttribute("href", BASE + h.replace(/^\.\//, ""));
    });

    const nav = d.createElement("nav"); nav.className = "actions"; nav.setAttribute("aria-label", "其他期別");
    const link = (label, href) => { const a = d.createElement("a"); a.className = "btn"; a.style.textDecoration = "none"; a.textContent = label; a.setAttribute("href", href); nav.append(a); };
    if (older) link("← 上一期", BASE + older.path);
    if (newer) link("下一期 →", BASE + newer.path);
    link("最新一期與歷期清單", BASE + issue.page);
    d.querySelector(".wrap").append(nav);

    const title = `${issue.title} — 艾倫報報`, desc = issue.desc || d.querySelector('meta[name="description"]').content;
    const url = SITE + issue.path;
    d.title = title;
    const set = (attr, key, v) => {
      let e = d.head.querySelector(`meta[${attr}="${key}"]`);
      if (!e) { e = d.createElement("meta"); e.setAttribute(attr, key); d.head.append(e, "\n"); }
      e.setAttribute("content", v);
    };
    set("name", "description", desc); set("property", "og:title", title); set("property", "og:description", desc);
    set("property", "og:url", url); set("property", "og:site_name", "艾倫報報 · Allen I³ Aurora");
    set("property", "article:published_time", issue.date);
    if (issue.image) set("property", "og:image", issue.image);
    const image = d.head.querySelector('meta[property="og:image"]').content;
    const can = d.createElement("link"); can.rel = "canonical"; can.setAttribute("href", url); d.head.append(can, "\n");
    const ld = d.createElement("script"); ld.type = "application/ld+json";
    ld.textContent = JSON.stringify({
      "@context": "https://schema.org", "@type": "Article", headline: issue.title, description: desc, image: [image],
      datePublished: issue.date, inLanguage: "zh-Hant", mainEntityOfPage: url,
      author: { "@type": "Person", name: "Allen Chen" }, publisher: { "@type": "Organization", name: "艾倫報報", url: SITE },
    }).replace(/</g, "\\u003c");
    d.head.append(ld, "\n");
    const js = d.createElement("script"); js.setAttribute("src", BASE + "issue-page.js"); js.defer = true; d.body.append(js, "\n");
    return dom.serialize() + "\n";
  } finally { dom.window.close(); }
}

export async function buildIssues(JSDOM, issues, { root = ROOT } = {}) {
  const tpl = {}, res = { written: 0, same: 0, failed: [] }, pages = new Map();
  let list = issues.filter((x) => x.path);
  // 有期別產生失敗（且沒有舊檔）時，拿掉它再接一次上一期／下一期，避免鄰期連到不存在的頁面。
  for (let retry = true; retry;) {
    retry = false; pages.clear();
    const drop = new Set();
    for (const x of list) {
      const peers = list.filter((y) => y.page === x.page), i = peers.indexOf(x); // 新到舊
      try {
        tpl[x.page] ??= fs.readFileSync(path.join(root, x.page), "utf8");
        pages.set(x.path, await renderIssue(JSDOM, tpl[x.page], x, { root, newer: peers[i - 1], older: peers[i + 1] }));
      } catch (e) {
        const msg = `${x.path}：${e.message}`;
        if (!res.failed.includes(msg)) res.failed.push(msg);
        if (!fs.existsSync(path.join(root, x.path))) drop.add(x);
      }
    }
    if (drop.size) { list = list.filter((x) => !drop.has(x)); retry = true; }
  }
  for (const [p, html] of pages) {
    const file = path.join(root, p);
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === html) { res.same++; continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html); res.written++;
  }
  return res;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let JSDOM = null;
  try { ({ JSDOM } = await import("jsdom")); } catch { console.warn("::warning::沒有 jsdom，本輪不產生單期靜態頁。"); }
  if (JSDOM) {
    const { data, hasDay } = loadData(ROOT);
    const r = await buildIssues(JSDOM, collectIssues(data, hasDay));
    console.log(`單期靜態頁：更新 ${r.written}、未變 ${r.same}、失敗 ${r.failed.length}`);
    if (r.failed.length) console.warn("::warning::單期靜態頁失敗：" + r.failed.slice(0, 10).join("；"));
  }
}
