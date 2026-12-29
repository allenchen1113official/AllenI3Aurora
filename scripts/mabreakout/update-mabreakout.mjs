/* =====================================================================
   台股均線多頭突破 — 產出 data/mabreakout.json（純邏輯在 site-core.mjs，mabreakout.html 讀取）
   由 focus-update.yml 執行，須在 content 分支 fetch 之後、update-focus.mjs 之前（卡片讀這份）。
   content 分支讀不到或沒有任何可用的一期 → 維持現有檔案。
   ===================================================================== */
import { readFileSync, writeFileSync } from "node:fs";
import { buildBreakout, MAB_ROOT } from "./site-core.mjs";
import { listTree, readBlob } from "../content-package.mjs";

const OUT = "data/mabreakout.json";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()).replace(/\D/g, "");
const stable = (o) => JSON.stringify({ ...o, updatedAt: "" });

const data = buildBreakout({
  tree: listTree(MAB_ROOT), today, read: (p) => readBlob(p),
  repo: process.env.GITHUB_REPOSITORY || "allenchen1113official/AllenI3Aurora",
  onError: (ymd, e) => console.error(`略過台股均線多頭突破 ${ymd}：${e.message}`),
});
let prev = null;
try { prev = JSON.parse(readFileSync(OUT, "utf8")); } catch { prev = null; }
if (!data) console.error(`content 分支沒有可用的台股均線多頭突破 → 維持現有 ${OUT}。`);
else if (prev && stable(prev) === stable(data)) console.log(`${OUT} 無變動（最新 ${data.latest.date}）。`);
else {
  writeFileSync(OUT, JSON.stringify(data, null, 2) + "\n");
  console.log(`已寫入 ${OUT}：${data.count} 期，最新 ${data.latest.date}`);
}
