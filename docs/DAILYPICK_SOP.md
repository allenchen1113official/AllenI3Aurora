# 極光日報・每日來一股 · 個股分析順序 SOP

## 架構
| 元件 | 位置 | 說明 |
|---|---|---|
| 分析順序清單 | `data/dailypick/queue.json`、`queue.csv` | `dailypick-queue.yml` 自動產生，勿手改 |
| 分析紀錄 | `data/dailypick/history.json` | Claude 排程分析完追加一筆（append-only） |
| 後台設定 | Firestore `aurora_dailypick/overrides` | `pin`（指定下一檔，依序）、`skip`（不分析）；公開讀、管理者寫 |
| 後台頁 | `admin/#dailypick`（`admin/dailypick.jsx`） | 分析順序／分析紀錄／新增股票、指定與略過、下載 CSV |
| 更新程式 | `scripts/dailypick/update-queue.mjs`（純邏輯 `core.mjs`） | 測試 `node --test scripts/dailypick/dailypick.test.mjs` |
| 分析引擎 | StockAdvisor repo `daily_pick/`、`skills/aurora-daily-pick/SKILL.md` | Claude 排程 `trig_01JMUAXono7JQPPdog2D9byy`「極光日報・每日來一股（每日 17:41）」＋`trig_01Ry179YweYhjcFnzmriGQao`「PilotOne 送審（每日 18:49）」（2026-12-09 移入 Claude 專案後的新 ID；舊 `trig_015VCDQcyY63P2AixT6a4St8` 已停用）（台北每日 17:41，綁定 Mac mini、用其 Chrome 抓官方資料；舊 trigger 皆已停用；本機排程備援設定見 `docs/DAILYPICK_MACMINI.md`，不可與此排程同時啟用） |

## 順序規則
1. 後台「指定下一檔」（依指定順序）
2. 優先組：上市市值前 100＋上櫃市值前 50，合併後依市值由大到小
3. 其餘上市櫃 4 碼普通股，依市值由大到小（排除 ETF、特別股、TDR、權證）

市值＝OpenAPI 收盤價 × 已發行股數（上市 `t187ap03_L`、上櫃收盤行情 `Capitals`），每個交易日重算排名。
已分析者不再排入；略過者狀態為「略過」；當日不在母體者（下市、暫停交易）標「下市／暫停」並保留紀錄。
母體第一次出現的代號記 `addedAt`、當日標 `isNew`（第一次建立清單時不算新增）。

## 每日流程（台北時間）
- 16:47 `dailypick-queue.yml` 重算清單；17:23 再算一次（套用 16:47 後才儲存的後台指定／略過）；06:13 補位；監控代理丟棄時自動補跑
- 17:41 Claude 排程 `trig_01JMUAXono7JQPPdog2D9byy`（每日，非交易日以最近交易日資料；StockAdvisor `python3 -m daily_pick.pick`）以 GitHub API 讀 `queue.json` 取第一檔待分析（能連到 Firestore 時再套一次後台設定；雲端環境通常連不到，所以後台設定請 17:20 前儲存）→ 分析 → `python3 -m daily_pick.record` 追加 `history.json` 推送 main → 觸發本 workflow 立即重排
- 資料量不足（上市 < 700 或上櫃 < 500 檔有市值）時不覆寫清單

## history.json 格式
```json
{"date":"2026-11-23","code":"2609","name":"陽明","market":"TWSE","industry":"航運業","score":69.8,"light":"黃燈","rating":"中性","folder":"daily_pick/20261123"}
```
`folder` 為 StockAdvisor repo（私人）內的產出資料夾，後台「報告 ↗」連到 GitHub。
資料基準日：`date` 在休市日是發布日，所以前台與日報信的「資料基準」自動取送審包 `fb.txt` 的「資料基準：YYYY/MM/DD」，送審包未到才用 `date`。
`basis`（選填）：要改用其他文字時手動填（例 `"12/31（週四）封關"`），優先於文案。

## 前台分析成果（首頁「今日關注動態」＋ `dailypick.html`）
| 元件 | 位置 | 說明 |
|---|---|---|
| 成果資料 | `data/dailypick/latest.json` | `latest`（最新一檔：分數、燈號、12 面向、分析重點、參考價位、圖卡）＋`history`（歷期摘要＋封面圖）；自動產生，勿手改 |
| 更新程式 | `scripts/dailypick/update-latest.mjs`（純邏輯 `latest-core.mjs`） | 測試 `node --test scripts/dailypick/latest.test.mjs` |
| 排程 | `focus-update.yml` | 每 3 小時；`data/dailypick/history.json` 推送即觸發 |
| 前台頁 | `dailypick.html` | 首頁「今日關注動態」第 4 則「每日來一股｜名稱 代號」連到此頁 |

資料來源都在本 repo：`data/dailypick/history.json`（分數、燈號、判讀）＋ `content` 分支的 PilotOne 送審包 `content/dailypick/<YYYYMMDD>/`（`fb.txt`、圖卡）。不讀 StockAdvisor 私人 repo。

時間軸（台北）：17:41 分析 → 推 `history.json` → 首頁卡片幾分鐘內換成當日個股（此時只有分數／燈號）→ 送審包經 Drive 橋接進 `content` 分支後，下一輪 `focus-update`（最慢 3 小時；可在後台「排程監控」手動重跑「更新今日關注動態」）補上 12 面向、分析重點與圖卡。

注意：
- 圖卡網址指向 `content` 分支（`raw.githubusercontent.com/.../content/content/dailypick/...`），送審包被刪除時圖卡會失效。
- 送審包資料夾內的圖檔代號必須與當日分析紀錄相同，否則不採用（避免補產出放錯日期）。
- 12 面向、分段重點、參考價位由 `fb.txt` 解析；StockAdvisor `daily_pick/copywriter.py` 改版型時要同步調整 `latest-core.mjs` 的 `parseFbCaption` 並補測試。
- 網站在送審前就會顯示分析成果（與熱力圖、選股雷達相同），不受 PilotOne 審核狀態影響。


## 同一基準日多檔與連續推送（2026-11-30 修正）

- 假日加跑或補推時，多檔的 `date`（資料基準日）會相同、`folder`（`daily_pick/<YYYYMMDD>`，產出當天）不同。
  「最新一檔」的判定順序：資料基準日 → `folder` 日期 → `history.json` 中較後面的一筆；
  送審包（content 分支 `content/dailypick/<YYYYMMDD>/`）一律依 `folder` 日期找，沒有 `folder` 才退回基準日。
- `history.json` 短時間連推兩次時，`dailypick-queue.yml` 與 `focus-update.yml` 會各排兩次：
  兩個 workflow 都改為 checkout `main` 最新，推送時 rebase 衝突以本次產出為準（`-X theirs`），
  三次重試都失敗會讓該次執行標為失敗（不再靜默成功）。
- 後台仍顯示「待分析」時：到「排程監控」重新執行「每日來一股 · 分析順序清單」與「更新今日關注動態」。

## 分析紀錄自動補登（2026-12-03）

排程分析完應追加 `history.json` 推送 main，但 12/1（南亞）、12/2（國泰金）都發生「送審包已進 `content` 分支、`history.json` 沒推上來」，前台與後台停在上一檔。現在由 `focus-update.yml` 自動補上：

- `update-latest.mjs` 每次執行先比對（`latest-core.mjs` 的 `missingRecords`）：`content/dailypick/<YYYYMMDD>/` 有送審包（manifest `topic`＝dailypick、圖卡檔名帶代號）、該代號不在 `history.json`、資料夾日期晚於最後一筆紀錄、且產出已超過 45 分鐘（`BACKFILL_GRACE_MIN`，先留給排程自己推）→ 依 `fb.txt` 還原一筆（`recordFromCaption`；市場／產業取自 `queue.json`），接在 `history.json` 尾端並標 `"backfilled": true`。
- workflow 把 `history.json` 一併提交，並觸發 `dailypick-queue.yml` 重排（後台已分析／下一檔跟著更新）。執行摘要會有「已依送審包自動補登」警告。
- `social-publish.yml` 匯入後偵測 `content/dailypick` 有變動即觸發 `focus-update.yml`（與週報／午報共用 `weekly_sync`），圖卡不必等 3 小時。
- `coverage` 取文案「資料完整度 N%」（整數百分比），比排程原始值少小數位；`copywriter.py` 版型改動時同步調整 `recordFromCaption` 與 `parseFbCaption`。
- 根因（2026-12-10 查明）：Mac mini 推送代理 `official.allen.dailypick-sync` 的 launchd 直接執行 Google Drive 內的 `dp_sync.sh`，macOS 不讓背景程式讀 `~/Library/CloudStorage`，所以只有手動執行 install.sh 時才推送（12/6 起完全停擺）。StockAdvisor PR #12 改成 launchd 跑本機副本、install.sh 以 launchd 試跑驗證，讀不到 Drive 時提示給 `/bin/bash` 完整磁碟取用權限；代理恢復後 `daily_pick.record` 會以正式紀錄取代補登紀錄。補登仍保留，作為代理故障時的保險。

## 2026-12-13 修復紀錄

- **PilotOne 送審被擋**：12/11、12/12 的送審包在匯入時被判 invalid（「文案未包含當日日期」）。資料基準日早於送審包日期時，文案只寫了資料基準日。StockAdvisor PR #15 讓兩個日期不同時，文案寫成「YYYY/MM/DD（週X）發布｜資料基準：…」；`latest-core.mjs` 的 `資料基準` 解析不受影響。
- **12/11 誤判休市**：週五正常交易日卻用 12/10 的資料分析。SKILL.md 補上交易日判斷規則：週一至週五預設為交易日，要有休市公告，或 17:30 後重抓仍無當日資料，才當成休市。
- **AllenI3Aurora 推送失敗**：12/11 起推送代理的 `history.json` rebase 都和網站補登衝突。StockAdvisor PR #14 改成每輪對齊遠端最新、重做登錄，並取代 backfilled 紀錄。
