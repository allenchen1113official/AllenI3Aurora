---
paths:
  - "scripts/hive/**"
  - ".github/workflows/hive-*.yml"
  - ".github/workflows/scout.yml"
---

# 蜂巢系統：回饋蜂、偵察蜂

## 回饋蜂

- `hive-weekly.yml` 每週一台北 09:37（週一沒寄成功時週二補寄；每輪先查本週是否已寄）執行 `scripts/hive/weekly-report.mjs`，寄一封信給 Allen（`PILOTONE_NOTIFY_EMAIL`）：三個選題建議、一個調整、本週數字。規則固定（`report-core.mjs`），不呼叫 AI；樣本不足時明說。
- **只讀不寫**，不新增 Firestore 資料；歷史比較直接向 Search Console 查前一週。社群貼文以 `stats.updatedAt` 篩近 28 天，避免整包讀取。
- **repo 與 Actions 日誌都是公開的**：不把成效數字、搜尋關鍵字、訂閱人數寫進 repo 或日誌。
- **選題不列個股**（`stock-*`、`dailypick`、股票代號查詢）；建議要不要採用由 Allen 決定，不自動產文或發文。
- **Search Console 存取**：介面無法把服務帳戶加為使用者，改由 `GDRIVE_SERVICE_ACCOUNT` 以 Site Verification API 自行驗證（GCP 專案 `alleni3aurora` 需啟用 Search Console API 與 Site Verification API）。根目錄的 `googleab0b7d8f3b08381f.html`（服務帳戶用）與 `google32bddc50d9ed276e.html`（Allen 用）驗證檔不可改名、修改或刪除；權限遺失時手動執行 `hive-check.yml`（驗證網站＋試跑，不寄信）。
- **網站瀏覽**：`cloudflare.mjs` 以 `CLOUDFLARE_API_TOKEN`（只給 Account Analytics：Read）與 `CLOUDFLARE_ACCOUNT_ID` 查 Web Analytics；沒設定就略過。數字是取樣推估、不含機器人；2026-12-31 開始蒐集，前一週不完整時不比較。`web-analytics.js` 的 TOKEN 不是查詢用的 siteTag，所以改用主機與路徑篩選。
- 搜尋資料晚兩三天定案，區間固定往前推三天。
- 測試：`node --test scripts/hive/hive.test.mjs`。

## 偵察蜂（2027-01-03）

- `scout.yml` 每兩小時累積 Google 搜尋趨勢（RSS 只有最新 10 筆），每天台北 05:00 寄「每日熱門議題」給 Allen（`scripts/hive/scout.mjs`，純邏輯 `scout-core.mjs`）。寄送日期與累積資料放 Actions 快取，不進 repo、不寫 Firestore。
- 準時靠 `social-publish.yml` 的 `scout_sync`（`scout-slot.mjs`）：04:40 起觸發，`scout.mjs` 等到 05:00 才寄；cron 實測延後 2～7 小時，只當保險。改寄送時間要同步改 `SEND_HOUR`、`scout.yml` 的 cron 與註解。
- **只用官方來源**：Google 趨勢 RSS、Threads `trending_topics`（`THREADS_APP_ID`／`THREADS_APP_SECRET`）、X `trends/by/woeid`（`X_BEARER_TOKEN`，按次付費）。沒有官方熱門榜的平台列出權重並註明沒有資料，不爬網頁、不以猜測填補。Threads 條款禁止轉存與轉載，熱門話題只進寄給 Allen 的信，不可公開或寫進快取。
- 市佔在 `SOURCES`，每年更新一次，連同 `SHARE_NOTE` 的年份一起改。計分：名次 3:2:1 × 市佔，在有資料的平台間重新分配；搜尋與社群各半。
- 議題只供參考，不自動產文；傷亡、隱私、報明牌類標示不建議跟。
- 測試：`node --test scripts/hive/scout.test.mjs`。
