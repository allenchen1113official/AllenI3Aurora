---
paths:
  - "scripts/dailypick/**"
  - "admin/dailypick.jsx"
  - "dailypick.html"
  - ".github/workflows/dailypick-queue.yml"
  - "data/dailypick/**"
  - "docs/DAILYPICK_SOP.md"
  - "docs/DAILYPICK_MACMINI.md"
---

# 極光日報・每日來一股

- 極光日報・每日來一股 分析順序（2026-11-24，SOP `docs/DAILYPICK_SOP.md`）：`dailypick-queue.yml`（台北交易日 16:47／17:23、06:13 補位、`history.json` 推送即觸發）→ `scripts/dailypick/update-queue.mjs`（純邏輯 `core.mjs`，證交所／櫃買 OpenAPI 收盤×已發行股數＝市值）寫 `data/dailypick/queue.json`＋`queue.csv`：順序＝後台指定（Firestore `aurora_dailypick/overrides` 的 `pin`，公開讀、管理者寫）→ 優先組（上市市值前 100＋上櫃前 50，依市值）→ 其餘上市櫃 4 碼普通股依市值；已分析（`data/dailypick/history.json`，Claude 排程 `trig_01JMUAXono7JQPPdog2D9byy`「極光日報・每日來一股（每日 17:41）」（綁定 Mac mini：需該電腦開機、Claude 桌面版與 Chrome 開著，以 Claude in Chrome 抓官方資料；不限交易日，非交易日以最近交易日資料分析，文案寫「發布日｜資料基準日」；送審包由 `trig_01Ry179YweYhjcFnzmriGQao`（每日 18:49）寫 Drive `finance/dailypick/<YYYYMMDD>/pilotone/`；推送由 Mac mini launchd `official.allen.dailypick-sync`（StockAdvisor `ops/dailypick_sync/`）處理；2026-12-09 移入 Claude 專案前的舊 ID `trig_015VCDQcyY63P2AixT6a4St8` 已停用；舊 trigger `trig_01AvzcAubP2YPje9PTMJ7JEA`／`trig_01VC1abuTATbeq5ZtLdr8i9y`／`trig_014g7ZgDMTzq5LY75tV9V7KG` 皆停用、不可補跑；`registry.mjs` 以此 ID 登記；Mac mini 桌面版本機排程的備援設定見 `docs/DAILYPICK_MACMINI.md`，兩者不可同時啟用以免一天分析兩檔）分析完追加）不重複、`skip` 排除、下市保留紀錄、新上市標 `isNew`。後台「每日來一股」（`admin/dailypick.jsx`、`admin/#dailypick`，掛 `window.DailyPickPanel`）看順序／分析紀錄／新增股票、指定下一檔與略過、下載 CSV。分析引擎在 StockAdvisor repo（私人）`daily_pick/`。測試 `node --test scripts/dailypick/dailypick.test.mjs`。**前台分析成果（2026-11-29）**：`focus-update.yml`（每 3 小時＋`history.json` 推送即觸發）先 fetch `content` 分支再跑 `scripts/dailypick/update-latest.mjs`（純邏輯 `latest-core.mjs`）→ 由 `history.json` 最新一筆＋PilotOne 送審包 `content/dailypick/<YYYYMMDD>/`（`fb.txt` 解析收盤、12 面向分數、分段重點、參考價位；圖卡用 content 分支 raw 網址，優先 `_publish/*.jpg`）寫 `data/dailypick/latest.json`（`latest`＋`history`），並同步 `data/focus.json` 的每日來一股卡片；送審包未到時只有分數／燈號摘要，下一輪補圖卡；同日資料夾不是同一檔代號不採用。前台 `dailypick.html`（綜合分數環、12 面向長條、分析重點、參考價位、圖卡、歷期清單、一鍵分享）。**不讀 StockAdvisor 私人 repo**；文案版型（`copywriter.py`）改動時同步調整 `parseFbCaption`。**分析紀錄自動補登（2026-12-03）**：排程多次只把送審包送進 content 分支、沒把 `history.json` 推上 main（前台後台停在上一檔）；`update-latest.mjs` 以 `missingRecords`／`recordFromCaption` 比對，送審包產出逾 45 分鐘仍無對應紀錄即依 `fb.txt` 補一筆（標 `backfilled`），`focus-update.yml` 一併提交並觸發 `dailypick-queue.yml`；`social-publish.yml` 偵測 `content/dailypick` 變動即觸發 `focus-update.yml`。測試 `node --test scripts/dailypick/latest.test.mjs`。
- **歷期彙整「每日來一股」分頁（2026-12-10）**：前台「歷期彙整」新增「每日來一股」分頁（`Archive.jsx`；`kit.jsx` 的 `loadDailyPickArchive`／`dailyPickIssue` 讀 `data/dailypick/latest.json` 的 `history`，併入 `KIT.issues`，kind「每日來一股」、no＝`dailypick-<id>`，「全部」一併列出）。每檔 id＝`<送審包資料夾 YYYYMMDD>-<代號>`（`latest-core.mjs` 的 `pickId`，同一基準日多檔仍唯一）；`update-latest.mjs` 每輪替分析紀錄中的每一檔寫 `data/dailypick/picks/<id>.json`（`buildPick`，與 `latest` 同形；送審包讀不到時不把已有圖卡的檔蓋掉），`focus-update.yml` 一併提交 `data/dailypick/picks`。卡片連 `dailypick.html?id=<id>`：讀該檔顯示完整成果（標「歷期」徽章、分享連結帶 `?id=`），沒有該檔就退回歷期摘要；頁尾歷期清單每列可點到該檔。沒有送審包的期別（11/23 陽明、12/4 欣興）只有分數／燈號摘要。
