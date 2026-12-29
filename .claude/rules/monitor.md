---
paths:
  - "scripts/monitor/**"
  - "admin/schedule-monitor.jsx"
  - "admin/monitor/**"
  - ".github/workflows/*.yml"
  - "docs/SCHEDULE_MONITOR_SOP.md"
  - "docs/NEWS_SOURCES.md"
  - "admin/news-sources.jsx"
  - "data/news-sources.json"
---

# 排程監控

- 排程監控（`schedule-monitor.yml` 每 5 分鐘 → `scripts/monitor/run-monitor.mjs`；邏輯 `core.mjs`、政策 `registry.mjs`，瀏覽器與代理共用）：監控所有 GitHub Actions 排程（解析 yml 的 cron＋台北註解）、`data/*.json` 產出新鮮度、Claude 排程任務的產出；冪等工作失敗自動重跑一次（`autoRetry`）、GitHub 丟棄排程時以 workflow_dispatch 補跑（`catchUp`）、異常開 Issue（label `schedule-monitor`）恢復自動關閉；快照寫 `aurora_ops/schedule_status`。後台「排程監控」（`admin/#monitor`，獨立入口 `admin/monitor/`＝`window.AURORA_MONITOR=true`，面板 `admin/schedule-monitor.jsx`）可重新執行：預設寫 `aurora_ops_requests` 佇列由代理觸發，或在設定貼個人 Fine-grained Token（僅存瀏覽器）即時觸發；`newsletter-send` 不開放。Claude 排程另由「AllenI3Aurora Agent」（Claude 排程 `trig_014J2SYkJeqeJ8S2QvSM4WAH`，台北 07:41／09:41／19:41／21:41／23:41）巡檢產出檔、文案圖卡與三平台發文並自動補跑／重新備稿（不代按發布），報告寫 Drive `ops/agent/status_latest.json`，監控代理以 `GDRIVE_SERVICE_ACCOUNT` 讀入成 `schedule_status.claudeAgent`；新增 workflow 或 Claude 排程時同步更新 `registry.mjs` 與該 Agent 的監控清單；測試 `node --test scripts/monitor/monitor.test.mjs`（含規則白名單比對）；SOP 見 `docs/SCHEDULE_MONITOR_SOP.md`。
- **心跳與代位涵蓋（2026-12-15）**：`schedule-monitor.yml` 的 `*/5` cron 實測一天只觸發約 2 次，補跑／重試／告警全部停擺 → `social-publish.yml` 常駐輪詢每 15 分鐘以 workflow_dispatch 喚醒監控代理（`monitor_kick`，Repo Variable `MONITOR_KICK=off` 可停用）。`core.mjs`：workflow 有一輪執行中時不計漏跑；`registry.mjs` 的 `coveredBy`（目前 `subscriber-mail.yml` → `social-publish.yml`）在常駐輪詢運作中（執行中或 6 小時內有一輪）時不計漏跑、不補跑。YouTube 快照門檻放寬為 30／54 小時（`sync-channel.mjs` 無變動時最多 20 小時才刷新）。
- **Garmin 429（2026-12-15）**：`update-exercise.mjs` 改為 Token 存 Firestore `aurora_social_secrets/garmin` 重用（`scripts/garmin-session.mjs`），遇 429 冷卻 6→12→24→48 小時；測試 `node --test scripts/garmin-session.test.mjs`。
- **Firestore 配額告警（2026-12-15）**：Spark 方案每日 5 萬讀／2 萬寫，用完後全部讀寫回 `RESOURCE_EXHAUSTED`，到美西午夜（台北 16:00，夏令 15:00）重置；此時快照寫不進、後台也讀不到。監控代理以本輪 Firestore 讀寫結果判斷（`core.mjs` 的 `isQuotaError`／`evaluateQuota`／`nextQuotaReset`），用完即開 Issue（key `firestore:quota`）並在開單當下以 LINE（`LINE_CHANNEL_TOKEN`／`LINE_USER_ID`）＋Email（SMTP Secrets，收件 `PILOTONE_NOTIFY_EMAIL`）通知一次，恢復後自動關閉；後台 `errText` 對 resource-exhausted 顯示說明。主要讀取來源：前台首頁每次瀏覽讀 8 個集合全部文件（`aurora-data.js`）、`social-publish.yml` 常駐輪詢每 2 分鐘的發文／寄信佇列查詢與每 6 分鐘的匯入／審核通知、後台 PilotOne 每次載入讀整個 `aurora_social_posts`。
- **Firebase 使用情形（2026-12-17）**：監控代理每輪以 Cloud Monitoring API（`collectFirebaseUsage`，服務帳戶需 `roles/monitoring.viewer`）讀 Firestore 每小時讀／寫／刪與連線／監聽數，`core.mjs` 的 `summarizeFirestoreUsage` 依配額日（`quotaDayStart`～`nextQuotaReset`）彙整成快照 `schedule_status.firebaseUsage`（今日用量、% 免費額度、近 24 小時、近 7 日）；後台排程監控「Firebase 用量」分頁（`FirebaseUsage` 元件）顯示，≥80% 注意、≥100% 異常；讀取失敗存 `{ ok:false, error, hint }`。**Cloud Monitoring API 要求專案啟用帳單**，Spark 方案一律 403「requires billing」；Allen 決定維持 Spark（2026-12-17），此時存 `{ ok:false, billing:true }`，面板改顯示說明＋控制台用量頁連結。升級 Blaze 後不需改程式即會開始顯示數字。
- **排程新聞抓取現況（2026-12-18）**：後台排程監控「新聞來源」分頁（`admin/news-sources.jsx`，純邏輯 `scripts/monitor/news-sources.mjs`）列各排程的來源、網址、最近抓取與成敗，可新增／修改／停用／刪除來源與排程。設定存 Firestore `aurora_news_sources/config` 單一文件（開分頁 `get()` 1 次、儲存 `set()` 1 次，不訂閱；規則 r24 欄位白名單、不可刪除）；監控代理每輪讀 1 次，內容與 main 的 `data/news-sources.json` 不同時以 Contents API 提交（workflow 需 `contents: write`），結果寫快照 `newsSync`。各 Claude 排程每輪覆寫 Drive `ops/fetch/fetch_report_<id>.json`（逐筆成敗），監控代理讀進快照 `newsFetch`；未回報時顯示種子檔每筆來源的 `audit`（2026-12-18 盤點）。Claude 排程要讀清單／寫回報須在各排程指令貼上 `docs/NEWS_SOURCES.md` 的段落（只能由 Allen 在 Claude App 排程頁修改）。新增排程時同步在後台加排程 id。測試 `node --test scripts/monitor/news-sources.test.mjs`。
- **Mac mini 雲端硬碟同步（2026-12-29）**：監控代理讀 Drive `notes/youtube/_engine/progress.json` 的 `updatedAt`，`core.mjs` 的 `evaluateMacMini` 判斷（門檻 `registry.mjs` 的 `MACMINI`：2 小時注意、6 小時異常），異常時開 Issue（key `data:macmini`）並以 LINE／Email 通知一次；快照欄位 `macMini`，後台「產出新鮮度」多一列。`ytnotes.yml` 顯示成功不代表有新草稿，草稿來源是 Mac mini。
