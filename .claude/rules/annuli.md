---
paths:
  - "annuli-live.js"
  - "scripts/update-annuli.mjs"
  - ".github/workflows/annuli-update.yml"
  - "data/annuli.json"
  - "ui_kits/aurora/Dashboard.jsx"
---

# 個人年輪（AllenAnnuli 整合）

- 個人年輪：整合 AllenAnnuli 網站（https://allenchen1113official.github.io/allenannuli/ ，Supabase 後端）。`annuli-live.js` 於前台載入其 `config.js`（網域授權解密）與 supabase-js，讀取大事紀＋數字統計覆蓋 `KIT.annuli`；讀取失敗先退回 `data/annuli.json`（`annuli-update.yml`→`update-annuli.mjs` 每日台北凌晨 01:00 同步的快照，Node 端以與瀏覽器相同流程解密 config.js、免 Secret），再退 Firestore／內建預設。首頁右下角年輪卡僅顯示年度（年度晶片＋同步狀態註記；點選年度展開該年度紀事、再點收合，見 `Dashboard.jsx` 的 `AnnuliYearsCard`）。視覺沿用本站 Aurora tokens，不引入 AllenAnnuli 樣式；年輪頁附連往互動年輪與後台新增的按鈕。
