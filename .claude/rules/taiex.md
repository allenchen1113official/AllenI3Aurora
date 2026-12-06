---
paths:
  - "scripts/update-taiex*.mjs"
  - "scripts/taiex-schedule.mjs"
  - ".github/workflows/taiex-update.yml"
  - "data/taiex.json"
  - "ui_kits/aurora/Dashboard.jsx"
---

# 首頁 TAIEX 加權指數

- 首頁 TAIEX 加權指數：盤中經證交所 MIS 即時 API（`tse_t00.tw`，透過 CORS 代理），非交易時段用證交所 OpenAPI 收盤；見 `ui_kits/aurora/Dashboard.jsx`。伺服器端 `taiex-update.yml`（2026-11-26 改版，時程邏輯 `scripts/taiex-schedule.mjs`）：交易日交易期間（台北週一至週五 09:00–13:35）每 2 分鐘即時更新；收盤後 13:36／13:45 取收盤、15:10 以 OpenAPI 確認；其餘（夜間、週末、休市日）每日 01:00 更新一次。平日 09:40 後仍無當日資料視為休市，改每 15 分鐘探測到收盤。因 GitHub cron 嚴重節流（開盤前喚醒常延遲數小時），比照 `social-publish.yml` 改為常駐輪詢：任一次喚醒即在同一 job 內「睡到下一個時點→更新」，約 5 小時 20 分後以 workflow_dispatch 自我接力；cron 只是接力鏈中斷時的喚醒保險。內容相同且 6 小時內寫過不重寫（無空提交）。測試 `node --test scripts/update-taiex.test.mjs`。前端一律先顯示同源 `data/taiex.json`（交易期間每 20 秒重讀、13:30–14:00 每分鐘），瀏覽器端 MIS 只在背景嘗試（每來源 5 秒逾時、連續失敗 3 次後每 5 分鐘才再試；公用 CORS 代理不可靠，corsproxy.io 需 API key 已移除）；前端在基準仍為「盤中」快照或平日 13:30 後資料日落後時，非交易時段也會經 CORS 代理補抓 MIS 收盤快照。
