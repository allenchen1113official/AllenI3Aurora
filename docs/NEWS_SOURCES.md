# 排程新聞來源與抓取現況（2026-12-18）

後台「排程監控 › 新聞來源」（`admin/#monitor` 或 `admin/monitor/`）列出各排程的新聞來源、網址、最近抓取時間與成敗，並可新增、修改、停用、刪除來源與排程。

## 資料流

| 環節 | 位置 | 讀寫成本 |
|---|---|---|
| 來源清單（後台編修） | Firestore `aurora_news_sources/config`（單一文件） | 開分頁讀 1 次、每次儲存寫 1 次，不即時訂閱 |
| 同步到網站 | 監控代理 `run-monitor.mjs` 的 `syncNewsSources`：內容與 main 的 `data/news-sources.json` 不同時以 Contents API 提交 | 每輪讀 1 次 Firestore；相同就不提交 |
| 排程讀來源 | `https://allenchen1113official.github.io/AllenI3Aurora/data/news-sources.json` | 不用 Firestore |
| 逐筆抓取回報 | 各排程寫 Drive `AllenI3Aurora/ops/fetch/fetch_report_<排程 id>.json`（每輪覆寫） | 不用 Firestore |
| 回報進後台 | 監控代理讀 Drive → 快照 `aurora_ops/schedule_status.newsFetch`（同一份快照，不另寫文件） | 0 額外讀寫 |

- 後台第一次儲存前，Firestore 沒有文件，後台改讀網站上的 `data/news-sources.json`（種子＝2026-12-18 來源盤點，含 Hacker News 原站）。
- 排程還沒回報前，「最近抓取」顯示每筆來源的 `audit`（盤點結果）；有回報後改顯示回報內容。回報沒提到的啟用來源標「本輪沒抓」。
- 邏輯：`scripts/monitor/news-sources.mjs`（瀏覽器與 Node 共用）；測試 `node --test scripts/monitor/news-sources.test.mjs`。

## 讓 Claude 排程讀清單並回報（要貼進各排程指令）

Claude 排程的指令只能在 Claude App 的「排程」頁修改。把下面這段貼在各排程指令的最後，`<id>` 換成後台顯示的排程 id（`noon`、`prebrief`、`daily`、`futures`、`heatmap`、`stockradar`、`ma-breakout`、`sector-flow`、`dailypick`、`chips-weekly`、`weekly`）：

```
## 新聞來源清單與抓取回報（排程 id：<id>）
1. 開始抓資料前，用 WebFetch 讀 https://allenchen1113official.github.io/AllenI3Aurora/data/news-sources.json（讀不到改讀 https://raw.githubusercontent.com/allenchen1113official/AllenI3Aurora/main/data/news-sources.json），取 schedules 中 id 為「<id>」那一項的 sources：enabled 為 true 的都要讀，note 是讀取說明；enabled 為 false 的略過。清單有、本指令沒寫的來源照樣讀。兩處都讀不到時，沿用本指令原本列的來源。
2. 結束前（不論成敗）在 Google Drive 的 AllenI3Aurora/ops/fetch/ 資料夾覆寫 fetch_report_<id>.json，內容如下（JSON，時間用台北時間 ISO 8601，含 +08:00）：
{"schedule":"<id>","runAt":"本輪開始時間","finishedAt":"本輪結束時間","sources":[{"id":"清單裡的 id","url":"實際讀的網址","name":"來源名稱","result":"ok｜partial｜fail｜skipped｜unknown","at":"抓取時間","note":"一句話：被擋、資料停在哪天、改用什麼替代"}]}
   result：ok＝拿到當日資料；partial＝只拿到部分或過期資料；fail＝讀不到或被擋；skipped＝本輪沒讀；unknown＝無法判斷。清單以外臨時讀的網站也可列入（id 留空）。回報寫入失敗不影響本輪產出。
```

GitHub Actions 的筆記流程（常看 YouTube、常聽 Podcast）來源清單在 repo 的頻道與節目設定，狀態看「GitHub Actions」卡片；新聞來源頁只列出供參考。
