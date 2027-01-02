# 協作備忘（永久記憶）

## 工作流程偏好
- **驗證成功後，直接合併／commit 到 `main`，不需每次詢問或提醒。**
  - 仍照常在功能分支開發、推送、開 PR。
  - 驗證通過（語法解析／邏輯檢查／可行的測試）後，即自行將該 PR 合併進 `main`，不必等待再次確認。
- 回報保持精簡，不重複提醒既定的合併流程。
- **修改 `firebase/firestore.rules` 時**：版次 +1 與部署規定見 `.claude/rules/firestore-rules.md`（讀寫該檔時自動載入）。

## 時區規則（全站統一台北時間 UTC+8）
- **本站所有「今天／當日／交易日／星期」一律以台北時間（`Asia/Taipei`，UTC+8）為準。** 雲端執行環境給的 today 是 UTC，不可直接使用——台北 08:00 以前 UTC 仍是前一天，直接用會讓日期差一天。
- **Shell**：一律 `TZ=Asia/Taipei date +%Y%m%d`（資料夾名）／`+%Y-%m-%d`（檔名）／`+%Y.%m.%d`（`data/*.json` 的 `date`）／`+%u`（星期），不要用不帶 TZ 的 `date`。
- **Node 腳本**：日期用 `Intl.DateTimeFormat(..., { timeZone: "Asia/Taipei" })` 或 `Date.now() + 8*3600*1000` 再取 UTC 欄位（既有 `update-*.mjs`／`rotate-*.mjs` 皆已照此實作）；新腳本比照，勿用 `new Date().toISOString().slice(0,10)` 當「今天」。`updatedAt` 這類時間戳可維持 ISO UTC。
- **換日腳本**：排程或手動執行 `rotate-daily.mjs`／`rotate-heatmap.mjs` 時，盡量明確帶入台北日期參數或 payload 日期，不依賴預設值。
- **GitHub Actions cron 一律為 UTC**：新增或修改排程時，換算台北時間（UTC = 台北 − 8 小時），並在該行註解寫出對應的台北時間（如 `"0 0 * * *"   # 台北每日 08:00`）。注意跨日：台北 08:00 以前的排程，UTC 的星期會是前一天（如台北週一 04:00＝UTC 週日 20:00）。
- **Claude 排程任務**：cron 以 `CRON_TZ=Asia/Taipei` 撰寫；任務指令開頭須寫明「先用 `TZ=Asia/Taipei date` 取得台北日期，環境 today 是 UTC 不可直接用」。

## Skill 建立、測試與 Google Drive 備份
- 把可重複的產出流程打包成 skill、或把 skill／二進位產出備份到 Drive 之前，先 Read `.claude/rules/skills.md` 照做。

## Claude Code 自動化（`.claude/`）
- **Hooks**（`.claude/settings.json`→`.claude/hooks/*.mjs`）：寫檔前擋金鑰／Token（公開 repo）；寫檔後檢查排程 cron 的台北註解、`firestore.rules` 版次、UTC「今天」寫法；收工前有未合併的程式變更就跑 Node 測試（改到 `.py` 另跑 Python 測試、裝了 oxlint 再跑 lint），失敗會擋下。改 hook 後跑 `node --test .claude/hooks/hooks.test.mjs`。
- **Subagents**（`.claude/agents/`）：改 Firestore 規則或寫入欄位後用 `firestore-rules-reviewer`；改排程或輪詢後用 `workflow-schedule-reviewer`。兩者只審查不修改。
- **Skills**（`.claude/skills/`）：圖卡與筆記類產出流程、設計系統。
- **MCP**（`.mcp.json`）：`firebase`（限 Firestore；連的是正式資料，寫入與刪除前先向 Allen 確認）、`playwright`（改前台／後台畫面後開頁面檢查版面與 console 錯誤）。

## 專案概要
- 純前端靜態網站（GitHub Pages），React 透過瀏覽器端 Babel standalone 載入，無建置步驟、無後端。
- 資料層：Firestore（`aurora-data.js`）覆蓋 `kit.jsx` 內建預設；讀取失敗則保留內建值。

## 子系統規則（`.claude/rules/`，依路徑自動載入）
各子系統的細節（排程、資料流、Firestore 集合、須同步修改之處、測試指令）已移到 `.claude/rules/*.md`，讀寫到對應路徑的檔案時自動載入。
- 要處理某子系統、但還沒讀到它的檔案時（規劃、回答問題、新增檔案），先 Read 下表對應的規則檔。
- 跨子系統的檔案只掛在主要的規則檔：`social-publish.yml` 的常駐輪詢還負責日報／週報／月報／Podcast 筆記的補位與寄信，改這些步驟時另讀該子系統的規則檔。
- 新增或更新子系統說明時寫進對應規則檔（新子系統就新增一個檔並補進下表、設定 `paths:`），不要加回本檔；本檔只放每次工作都用得到的通則。

| 規則檔 | 內容 |
|---|---|
| `firestore-rules.md` | Firestore 安全規則：版次與部署 |
| `skills.md` | Skill 建立、測試與 Google Drive 備份 |
| `taiex.md` | 首頁 TAIEX 加權指數 |
| `daily-focus.md` | 今日關注動態、日報、盤前速報、午報、產業資金動能、本期報報 |
| `site-pages.md` | 獨立內容頁共通事項：贊助連結、前台連結檢查 |
| `annuli.md` | 個人年輪（AllenAnnuli 整合） |
| `podcast.md` | Podcast 節目系統、常聽 Podcast 重點筆記 |
| `video.md` | Vlog 影片系列、常看 YouTube 重點筆記、YouTube 頻道同步 |
| `subscribers-mail.md` | 電子報訂閱與寄信 |
| `pilotone.md` | PilotOne 社群自動發文與內容中控台 |
| `dailypick.md` | 極光日報・每日來一股 |
| `weekly-monthly.md` | 艾倫極光週報、月報 |
| `monitor.md` | 排程監控 |
| `hive.md` | 蜂巢系統：回饋蜂每週成效、Search Console 存取、偵察蜂每日熱門議題 |
| `market-data.md` | 台股全市場日 K 資料橋（盤前速報選股） |
