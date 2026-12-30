#!/usr/bin/env node
// 由 data/*.json 重產 sitemap.xml 與 feed.xml。focus-update.yml 在所有資料更新之後執行，隨同一筆提交上線。
// 須在 build-issues.mjs 之後執行：已產生單期靜態頁的期別改列靜態網址。
// 單一資料檔壞掉時只略過該來源；期數比現有檔案少一半以上就不覆寫（避免來源異常時把網址清掉）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STATIC_PAGES, buildFeed, buildSitemap, collectIssues, preferStatic } from "./seo-core.mjs";
import { loadData } from "./load-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { data, hasDay } = loadData(ROOT);
const issues = preferStatic(collectIssues(data, hasDay), (p) => fs.existsSync(path.join(ROOT, p)));
const DIR = path.join(ROOT, "issues");
const kept = fs.existsSync(DIR) ? fs.readdirSync(DIR, { recursive: true }).filter((f) => f.endsWith(".html")).map((f) => "issues/" + f.split(path.sep).join("/")).sort().reverse() : [];
const sitemap = buildSitemap(issues, STATIC_PAGES, kept);
const count = (s) => (s.match(/<url>/g) || []).length;
const file = path.join(ROOT, "sitemap.xml");
const before = fs.existsSync(file) ? count(fs.readFileSync(file, "utf8")) : 0;
if (count(sitemap) < before / 2) {
  console.warn(`::warning::sitemap 由 ${before} 筆驟減為 ${count(sitemap)} 筆，疑似來源異常，本輪不覆寫。`);
} else {
  fs.writeFileSync(file, sitemap);
  fs.writeFileSync(path.join(ROOT, "feed.xml"), buildFeed(issues));
  console.log(`sitemap.xml ${count(sitemap)} 筆、feed.xml 已更新（最新 ${issues[0]?.date || "無"}）。`);
}
