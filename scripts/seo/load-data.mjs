// 讀取組網站地圖、RSS 與單期靜態頁所需的 data/*.json；單一檔案壞掉只略過該來源。
import fs from "node:fs";
import path from "node:path";

export function loadData(root) {
  const read = (f) => {
    try { return JSON.parse(fs.readFileSync(path.join(root, "data", f), "utf8")); }
    catch (e) { console.warn(`略過 data/${f}：${e.message}`); return null; }
  };
  return {
    data: {
      daily: read("daily-archive.json"), prebrief: read("prebrief-archive.json"), noon: read("noon-archive.json"),
      weekly: read("weekly.json"), monthly: read("monthly.json"), whale: read("whale.json"),
      industryflow: read("industryflow.json"), mabreakout: read("mabreakout.json"), revenue3up: read("revenue3up.json"),
      dailypick: read("dailypick/latest.json"), heatmap: read("heatmap.json"), stockradar: read("stockradar.json"),
    },
    hasDay: (kind, ymd) => fs.existsSync(path.join(root, "data", kind, ymd + ".json")),
  };
}
