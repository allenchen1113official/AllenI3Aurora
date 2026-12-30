---
paths:
  - "scripts/hive/**"
  - ".github/workflows/hive-*.yml"
---

# 蜂巢系統：回饋蜂

- `hive-weekly.yml` 每週一台北 09:37（週一沒寄成功時週二補寄；每輪先查本週是否已寄）執行 `scripts/hive/weekly-report.mjs`，寄一封信給 Allen（`PILOTONE_NOTIFY_EMAIL`）：三個選題建議、一個調整、本週數字。規則固定（`report-core.mjs`），不呼叫 AI；樣本不足時明說。
- **只讀不寫**，不新增 Firestore 資料；歷史比較直接向 Search Console 查前一週。社群貼文以 `stats.updatedAt` 篩近 28 天，避免整包讀取。
- **repo 與 Actions 日誌都是公開的**：不把成效數字、搜尋關鍵字、訂閱人數寫進 repo 或日誌。
- **選題不列個股**（`stock-*`、`dailypick`、股票代號查詢）；建議要不要採用由 Allen 決定，不自動產文或發文。
- **Search Console 存取**：介面無法把服務帳戶加為使用者，改由 `GDRIVE_SERVICE_ACCOUNT` 以 Site Verification API 自行驗證（GCP 專案 `alleni3aurora` 需啟用 Search Console API 與 Site Verification API）。根目錄的 `googleab0b7d8f3b08381f.html`（服務帳戶用）與 `google32bddc50d9ed276e.html`（Allen 用）驗證檔不可改名、修改或刪除；權限遺失時手動執行 `hive-check.yml`（驗證網站＋試跑，不寄信）。
- **網站瀏覽**：`cloudflare.mjs` 以 `CLOUDFLARE_API_TOKEN`（只給 Account Analytics：Read）與 `CLOUDFLARE_ACCOUNT_ID` 查 Web Analytics；沒設定就略過。數字是取樣推估、不含機器人；2026-12-31 開始蒐集，前一週不完整時不比較。`web-analytics.js` 的 TOKEN 不是查詢用的 siteTag，所以改用主機與路徑篩選。
- 搜尋資料晚兩三天定案，區間固定往前推三天。
- 測試：`node --test scripts/hive/hive.test.mjs`。
