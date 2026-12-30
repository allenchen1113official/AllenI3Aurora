#!/usr/bin/env node
// 由 data/*.json 重產 sitemap.xml 與 feed.xml。focus-update.yml 在所有資料更新之後執行，隨同一筆提交上線。
// 單一資料檔壞掉時只略過該來源；期數比現有檔案少一半以上就不覆寫（避免來源異常時把網址清掉）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFeed, buildSitemap, collectIssues } from "./seo-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8")); }
  catch (e) { console.warn(`略過 data/${f}：${e.message}`); return null; }
};
const data = {
  daily: read("daily-archive.json"), prebrief: read("prebrief-archive.json"), noon: read("noon-archive.json"),
  weekly: read("weekly.json"), monthly: read("monthly.json"), whale: read("whale.json"),
  industryflow: read("industryflow.json"), mabreakout: read("mabreakout.json"), revenue3up: read("revenue3up.json"),
  dailypick: read("dailypick/latest.json"), heatmap: read("heatmap.json"), stockradar: read("stockradar.json"),
};
const issues = collectIssues(data, (kind, ymd) => fs.existsSync(path.join(ROOT, "data", kind, ymd + ".json")));
const sitemap = buildSitemap(issues);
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
