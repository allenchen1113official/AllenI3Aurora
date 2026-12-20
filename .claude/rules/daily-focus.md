---
paths:
  - "scripts/update-focus.mjs"
  - "scripts/update-daily*.mjs"
  - "scripts/rotate-daily.mjs"
  - "scripts/update-issues.mjs"
  - "scripts/prebrief/**"
  - "scripts/noon/**"
  - "scripts/revenue3up/**"
  - "revenue3up.html"
  - "scripts/heatmap/**"
  - "scripts/issue-daily.test.mjs"
  - "scripts/admin-daily.test.mjs"
  - ".github/workflows/focus-update.yml"
  - ".github/workflows/daily-update.yml"
  - ".github/workflows/daily-rollover.yml"
  - "daily.html"
  - "prebrief.html"
  - "noon.html"
  - "heatmap.html"
  - "stockradar.html"
  - "ui_kits/aurora/NewsletterIssue.jsx"
  - "admin/admin.jsx"
  - "data/focus.json"
---

# 今日關注動態、日報、盤前速報、午報、本期報報

- 今日關注動態（`data/focus.json`，由 `focus-update.yml`→`update-focus.mjs` 讀 Drive 產出）六則（第六則為艾倫極光午報，見下方「艾倫極光午報上網站」）；前五則：前四則來自 Drive，第五則「每日來一股」（tag「個股」，排在選股之後、連 `dailypick.html`）讀同源 `data/dailypick/latest.json`（見 `.claude/rules/dailypick.md`）。Drive 四來源：台股盤前速報（`finance/TSMPreBrief`→`prebrief.html`＋`data/prebrief.json`；當日 Drive 圖卡優先、無則退回 `assets/prebrief/prebrief-card.png` 品牌圖卡（`scripts/prebrief/render_prebrief_card.py` 產出），換日時前一日移入 `data/prebrief-archive.json`，歷期彙整頁以 kind「盤前速報」呈現）、台股熱力圖（`finance/heatmap`→`heatmap.html`）、選股雷達（`finance/stockradar`→`stockradar.html`）、艾倫極光日報（`newsletter/day`→`daily.html`）。
- 艾倫極光日報上網站與歷期彙整（2026-12-02 修正）：`daily-update.yml` → `scripts/update-daily.mjs` 讀 Drive `newsletter/day/<YYYYMMDD>/`，來源優先「艾倫極光日報_<YYYYMMDD>.md」（`parseDailyMd`：`## 主題`／`### 標題`／內文／`[來源：](…)`／`## 今日重點` 引言），沒有才退回 Google 文件（`parseDailyMarkdown`）；**Drive 同一天可能有兩個同名日期資料夾**（桌面版同步放 md／pdf、連接器另建放 Google 文件），一律合併讀取（`pickDailySource`），原文連結用當日 Google 文件、沒有才用 md。寫 `data/daily.json`，並**當日即寫入** `data/daily-archive.json`（`archiveDaily`，以 `daily-<YYYYMMDD>` 覆寫不重複；歷期彙整「日報」分頁當天就有，不等隔日換日）。觸發：GitHub cron 00:00 UTC 實測延後 6～15 小時，改由 `social-publish.yml` 常駐輪詢的 `daily_sync` 補位（台北 07:10 起約每 10 分鐘查 main 的 daily-archive.json，沒有當日那筆就觸發 `daily-update.yml`，觸發後 20 分鐘內不重觸發）。`daily-rollover.yml`（`rotate-daily.mjs`）只換日期、不帶內容，是 Drive 讀不到時的保底。手動觸發 `daily-update.yml` 填 `backfill_days`（最多 60）可依 Drive 原文重建歷期卡片。提交步驟推送衝突時以最新 main 重做（最多 3 次）。測試 `node --test scripts/update-daily.test.mjs`。
- 日報／盤前速報歷期頁面（2026-12-04）：歷期彙整的「日報」「盤前速報」卡片一律連站內頁面（先前連 Google 文件與 Drive 上的 HTML 原始檔），版面與 `weekly.html`／`monthly.html` 相同（徽章、標題、區塊卡、編號條目、歷期清單、分享；一律 DOM API 建節點）。**日報**：`daily.html?d=<YYYYMMDD>` 讀 `data/daily/<YYYYMMDD>.json`（`update-daily.mjs` 的 `writeDayFile`，與 `data/daily.json` 同形；沒有該檔時退回歷期卡片摘要＋原始文件連結），不帶 `d` 讀 `data/daily.json`；歷期卡片 `link`＝`daily.html?d=`、Drive 原文移到 `source`（`archiveEntry`／`migrateArchive`；`rotate-daily.mjs` 同）；`update-daily.mjs` 每輪自動補齊歷期中還沒有完整內容檔的日期（`missingDays`，90 天內、每輪最多 40 天）。**盤前速報**：`focus-update.yml` 在 `update-focus.mjs` 之後跑 `scripts/prebrief/update-reports.mjs`（純邏輯 `report-core.mjs`）——把 Drive `finance/TSMPreBrief/<YYYYMMDD>/…盤前速報….html` 完整報告解析成 `data/prebrief/<YYYYMMDD>.json`（`sections[].blocks`：h／lead／p／note／caveat／verdict／formula／kpi／table／flow／list／src；行內 `runs` 保留粗體與漲跌 `up`／`dn`，前台紅漲綠跌），當日即寫入 `data/prebrief-archive.json`（不等隔日）、歷期卡片 `link`＝`prebrief.html?d=`（原始報告在 `source`），並自動補齊歷期缺的日期；`prebrief.html`（`?d=`）有完整報告就顯示各段，沒有就顯示盤前重點條列。報告 HTML 的 class（`.sec`／`.kpi`／`.sw`／`.caveat`／`.verdict`／`.flow`／`.src`…）改版時同步調整 `report-core.mjs`；看不懂的區塊一律退回成文字段落、不漏內容。提交步驟已加 `data/daily`、`data/prebrief`。測試 `node --test scripts/prebrief/report.test.mjs scripts/update-daily.test.mjs`。
- 本期報報（`ui_kits/aurora/NewsletterIssue.jsx` 的 `CadenceOverview`，2026-12-02）：「日報」分頁列出每日發布的所有日報＝今日關注動態全部項目（`dailyDigest` 純函式讀同源 `data/focus.json`，每則一張卡：標籤／日期／摘要／閱讀全文；頁面開著每 10 分鐘重讀；當日尚未發布的項目標「顯示上一期」；focus.json 讀不到才退回 `data/newsletter-current.json` 的單張摘要卡）。今日關注動態新增項目時這裡自動跟著多一則。「週報」分頁讀同源 `data/weekly.json` 的 `latest`（`weeklyCurrent`，「閱讀全文」連 `weekly.html?wk=<期別日期>`；讀不到退回 `newsletter-current.json`，其週報 link 同樣指向 `weekly.html`）；「月報」分頁讀同源 `data/monthly.json` 的 `latest`（`monthlyCurrent`，「閱讀全文」連 `monthly.html?m=<YYYYMM>`；讀不到退回 `newsletter-current.json`）。測試 `node --test scripts/issue-daily.test.mjs`。
- 後台電子報「日報」分頁（2026-12-02）：`admin/admin.jsx` 的 `NewsletterPanel` 在「日報」篩選下，除 `aurora_issues` 的日報外，另列「透過 PilotOne 發布的日報」＝`aurora_social_posts` 中主題屬今日關注動態六則（`NL_P1_DAILY`：`tsm-prebrief`／`heatmap`／`stockradar`／`dailypick`／`daily`／`noon`，與前台日報分頁一致）且 FB／IG／Threads 任一平台已發布者（純函式 `pilotOneDaily`，日期新到舊、附各平台貼文連結、唯讀）；日報計數含這些則數。今日關注動態新增主題時同步加進 `NL_P1_DAILY`。測試 `node --test scripts/admin-daily.test.mjs`。
- 艾倫極光午報上網站（2026-12-02）：`focus-update.yml` → `scripts/noon/update-noon.mjs`（純邏輯 `noon-core.mjs`；**須排在 `update-focus.mjs` 之前**）讀 Drive `newsletter/noon/<YYYYMMDD>/艾倫極光午報_<YYYYMMDD>.md`（台北今日或最近一期）→ `data/noon.json`（最新一期：午間重點＋各主題新聞，每則標題／內文／多個來源）＋`data/noon-archive.json`（近 30 期完整內容）；前台 `noon.html`（`?d=<YYYYMMDD>` 看歷期，一律 DOM API 建節點）；`update-focus.mjs` 讀 `data/noon.json` 把「午報」卡片排在「日報」之後（今日關注動態第六則，本期報報日報分頁自動多一則）。`social-publish.yml` 匯入後偵測 `content/noon` 有變動即觸發 `focus-update.yml`（與週報共用 `weekly_sync`）。午報**不屬於電子報日報的五個訂閱主題**，`focusItems` 會略過、不會寄出；要寄需四處加主題 key。排程監控 `DATA_CHECKS.noon`（readyAt 18:00）。測試 `node --test scripts/noon/noon.test.mjs`。
- 熱力圖完成通知信（2026-12-16）：`focus-update.yml` 在 `update-focus.mjs` 之後執行 `scripts/heatmap/notify-heatmap.mjs`，`data/heatmap.json` 的 date＝台北今天、上市／上櫃 Drive 圖都已接上、且 `notified.date` 不是今天時，以電子報 SMTP Secrets 寄一封艾倫報報品牌（`mail/template.mjs` 的 `shell`）的完成通知給 `PILOTONE_NOTIFY_EMAIL`，寄成功才寫 `notified` 隨同提交（失敗下一輪重試）。用來取代 Claude 排程預設的英文完成信。純邏輯 `scripts/heatmap/notify-core.mjs`，測試 `node --test scripts/heatmap/notify.test.mjs`。
- 熱力圖指數（2026-12-16）：`update-focus.mjs` 更新 `data/heatmap.json` 時，以 `scripts/heatmap/index-parse.mjs` 從當日 `SocialPost_Listed／OTC` 文案解析加權／櫃買指數（收盤、漲跌點數、漲跌幅）並重組 `note`、寫 `indexDate`；取不到就清空（前台卡片隱藏），不沿用舊值。之前這些欄位從未更新、停在 2026/08/14 範例值。上櫃文案常沒有櫃買指數數字，屆時只顯示加權。
- 本月關注動態（2026-12-20）：首頁「今日關注動態」下方另一區塊（kicker 同為「INSIGHT · 洞察」，`Dashboard.jsx` 的 `useFocusLive(MONTHLY_FOCUS_JSON_URL)`＋共用卡片 `FocusItemCard`），讀同源 `data/monthly-focus.json`（欄位同 focus.json 的 items；讀不到就不顯示）。由 `focus-update.yml` → `scripts/revenue3up/update-revenue3up.mjs`（純邏輯 `site-core.mjs`，須排在 `update-monthly.mjs` 之後）產出：極光月報・營收三升選股（content 分支 `content/revenue3up/<YYYYMMDD>/manifest.json` 的 `site` 區塊，StockAdvisor `revenue_screen/pilotone.py` 每月 20 日送審時寫入 → `data/revenue3up.json`，詳情頁 `revenue3up.html?m=<YYYYMM>`）＋艾倫極光月報 `data/monthly.json` 最新一期，依出刊日新到舊。2026-12-20 首期送審包沒有 `site` 區塊，`data/revenue3up.json` 由分析檔手動種入，之後只從該送審包補圖卡。`social-publish.yml` 的 `weekly_tree` 偵測 `content/revenue3up` 變動即觸發 focus-update。不寄信、不進本期報報日報分頁。測試 `node --test scripts/revenue3up/site.test.mjs`。
- 本週關注動態（2026-12-20）：首頁「今日關注動態」與「本月關注動態」之間（kicker「INSIGHT · 洞察」），讀同源 `data/weekly-focus.json`：`items`＝艾倫極光週報（`data/weekly.json` history，連 weekly.html）＋台股大戶籌碼週報（content 分支 `content/tw-whale-weekly/<YYYYMMDD>/` 的 manifest＋fb.txt 📊 摘要行，連 FB 圖卡）合併、依日期新到舊取前 3 則；第 4 則起進 `archive`（最多 20），首頁以「歷期彙整（N 則）」可展開清單（`WeeklyFocusArchive`）。產生器 `scripts/weekly/update-weekly-focus.mjs`（純邏輯 `weekly-focus-core.mjs`，須排在 `update-weekly.mjs` 之後），`social-publish.yml` 的 `weekly_tree` 也偵測 `content/tw-whale-weekly`。測試 `node --test scripts/weekly/weekly-focus.test.mjs`。
