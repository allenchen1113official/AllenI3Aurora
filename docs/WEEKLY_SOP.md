# 艾倫極光週報 SOP

每週日上午把上週日～週六共 7 天的「艾倫極光日報」彙整成一份週報，送 PilotOne 審核後發到 FB／IG／Threads。

| 項目 | 內容 |
|---|---|
| 排程 | Claude 排程 `trig_01DiRv3Jj3J2Zamjj8PnnkeU`「艾倫極光週報|PilotOne 送審(每週日 08:00 前)」，`CRON_TZ=Asia/Taipei 49 7 * * 0`（07:49 開始，約 08:00 送審；Allen 2026-12-05 指定改週日，12/27 再次確認維持週日） |
| 執行環境 | 綁定 Mac mini（需開機、Claude 桌面版開著、Drive 資料夾 AllenI3Aurora 已連接）；不使用瀏覽器、不需要 GitHub 權限 |
| 來源 | Drive `AllenI3Aurora/newsletter/day/<YYYYMMDD>/艾倫極光日報_<YYYYMMDD>.md` 與 `newsletter/noon/<YYYYMMDD>/艾倫極光午報_<YYYYMMDD>.md`（週日～週六；少於 3 天不出週報） |
| 主題 | 每期一個主題，3 則新聞必須同一主題（Allen 2026-12-02 指定）：理財（午報「財經」）、AI（午報）、智慧交通（午報 ITS）、智慧水務（午報 智慧水資源）、UAV（日報 無人機系統）。挑當週最有份量的主題，份量相近時選最久沒做的 |
| 內容 | 同主題最重要 3 則新聞（只能選日報／午報該主題段落出現過的，附來源網址）＋「艾倫啟發」2 則＋1 個行動方案；主題為理財時文案與圖卡自動加註「非投資建議」 |
| 產出 | Drive `newsletter/week/<YYYYMMDD>/`：`艾倫極光週報_<YYYYMMDD>.md`、`SocialPost_AuroraWeekly_<日期>.md`（三平台文案＋來源網址）、`weekly.json`；`pilotone/`：`fb.txt`／`ig.txt`／`threads.txt`、6 張圖卡、`manifest.json` |
| 圖卡 | 莫蘭迪亮橙。IG 輪播 5 張 1080×1350（Cover／News／Insight1／Insight2／Action）；FB 1200×630＋News／Insight1／Insight2／Action；Threads 只放 Cover |
| PilotOne | 主題代碼 `weekly`（`ingest-core.mjs` 的 `KNOWN_TOPICS`、`drive-bridge-core.mjs` 的 `DRIVE_PATHS` → `newsletter/week`），貼文 id `cs_weekly_<YYYYMMDD>`，`autoPublish` 固定 false，一律人工核准 |

## 新聞啟發思維與行動轉化 SOP（Allen 2026-12-02 指定）

啟發與行動方案一律依這套 SOP 思考，並以「中年大叔艾倫」第一人稱說明。核心方法：**看新聞 → 想問題 → 找機會 → 提建言 → 做行動**。

| 步驟 | 要回答的問題 | 對應 `weekly.json` 欄位 | 呈現位置 |
|---|---|---|---|
| Step 1 蒐集新聞（Information） | 同主題最有啟發性的 3 則 | `news[]` | Cover、News 圖卡 |
| Step 2 掌握重點（Understand） | 在說什麼？發生什麼改變？背後真正的原因？ | `news[].why`、`news[].cause` | News 圖卡 |
| Step 3 啟發思維（Thinking） | 為什麼會發生？對未來的影響？如果我是決策者怎麼做？ | `insights[].think`（想問題） | Insight1／Insight2 圖卡 |
| Step 4 問題與機會（Opportunity） | 連結自身工作與生活：可改善的問題、值得掌握的機會、要預防的風險 | `insights[].opportunity`（找機會） | 同上 |
| Step 5 提出建言（Recommendation） | 建議改善什麼？為什麼？預期效益？（具體建議，不是只有評論） | `insights[].advice`（提建言） | 同上 |
| Step 6 行動方案（Action） | 明確目標、執行步驟、負責人與完成期限（週日發布 → 週一＝執行日＋1 天；非週日手動執行＝執行日＋2 天；引擎會驗證）、衡量指標 | `action.goal`／`steps`／`owner`／`when`／`metric` | Action 圖卡 |
| Step 7 追蹤與反思（Review） | 是否完成？有無預期效益？哪些經驗可複製？下一步如何精進？ | `action.review` | Action 圖卡、週報 md |

週報全文 `艾倫極光週報_<YYYYMMDD>.md` 依 Step 1～7 分節。圖卡共 6 張：IG 輪播 5 張（Cover／News／Insight1／Insight2／Action），FB＝FB 圖＋後 4 張，Threads 只放 Cover。

## 引擎 `scripts/weekly/make_weekly.py`

排程實際執行的是 Drive `newsletter/week/_engine/` 的鏡像（`make_weekly.py`＋`render_social_card.py`）。**repo 改版後要把兩個檔案複製到 Drive 並比對 sha256。**週報排程每次執行會先檢查引擎的收錄區間是不是週日～週六，不是就從 main 取新版換上（2026-12-27 起，需先把新段落貼進排程）。

```
python3 make_weekly.py collect --day-root <newsletter/day> --noon-root <newsletter/noon> --week-root <newsletter/week> [--run-date YYYYMMDD]   # 依五大主題列出該週新聞與近幾期主題
python3 make_weekly.py build weekly.json --day-root <newsletter/day> --noon-root <newsletter/noon> --out <newsletter/week/YYYYMMDD> --draft
python3 make_weekly.py release <newsletter/week/YYYYMMDD>                             # 寫 manifest.json＝送審
```

- 週報區間：執行日之前最近的週六那一週（週日～週六，共 7 天）。週日執行＝前一天結束的那一週，例如 12/27 出刊收 12/20（日）–12/26（六）（Allen 2026-12-27 指定，先前只收到週五）；其他日子手動執行也取同一規則。
- `weekly.json` 由撰稿者（Claude 排程）撰寫，格式與字數上限見檔頭；引擎負責補標題列、3 則來源網址、品牌列、hashtag。
- Drive 檔案若尚未下載到 Mac mini（VM 讀取出現 Resource deadlock avoided），引擎會列出讀不到的檔案；先用 device_stage_files 把該週 14 個 md 帶一次（會觸發下載）再重跑。
- Threads 文案上限 500 字元：超過 120 字元的來源網址在 Threads 改列來源名稱，完整網址保留在 FB／IG 與 SocialPost md。
- 驗證（不過就不產出）：`theme` 為五大主題之一、3 則新聞都屬於該主題；新聞恰 3 則、啟發恰 2 則、行動方案 1 個（1～3 步）；每則新聞的來源網址必須出現在該週日報／午報、日期在區間內、不重複；headline ≤38 字且含數字；三平台內文各自撰寫、不含網址與 hashtag；IG ≤2,200 字元、hashtag ≤30；Threads 整篇 ≤500 字元；每份文案含執行日 `YYYY/MM/DD`。
- 圖卡不截字：內文由大到小試倍率，取放得下的最大字級；最小字級仍放不下就報錯，請縮短文字。
- `--draft` 先不寫 `pilotone/manifest.json`（Drive 橋接看到 manifest 才送審），目視檢查圖卡後再 `release`。已送審（manifest 已存在）不重寫。

## 期別與前台

- 期別：2026-11-28＝第 1 週，之後每 7 天 +1（`week_no`；12/06 起週日出刊，期別連續不變）；文案標題、圖卡右上角、週報 md 都會標「第 N 週」。
- 前台：`weekly.html`（`?wk=<YYYYMMDD>` 指定期別；依 Step 1～7 呈現新聞、艾倫啟發、行動方案、社群圖卡與歷期清單）讀 `data/weekly.json`；「歷期彙整」的週報分頁也讀同一份（`ui_kits/aurora/kit.jsx` 的 `loadDailyArchive`）。
- `data/weekly.json` 由 `focus-update.yml`（每 3 小時）→ `scripts/weekly/update-weekly.mjs`（純邏輯 `site-core.mjs`）從 content 分支 `content/weekly/<YYYYMMDD>/manifest.json` 的 `site` 區塊產生；圖卡用 content 分支 raw 網址（優先 `_publish/*.jpg`）。送審包進 content 分支後最慢 3 小時前台更新，與 PilotOne 是否核准無關。測試 `node --test scripts/weekly/site.test.mjs`。
- 首頁側欄「本週報報」卡（`ui_kits/aurora/kit.jsx` 的 `WeeklyTeaser`／純函式 `weeklyTeaser`）讀同一份 `data/weekly.json`，**不寫死期別、不需人工更新**：最新一期出刊當天起 3 天（週日～週二）顯示「本週報報已出刊・第 N 期」＋該期連結；其餘時間顯示「本週報報即將發送・第 N+1 期・MM/DD（日）08:00」，按鈕連到最新一期。期別依日曆週遞增（同 `week_no`）。
- 即時同步：`social-publish.yml` 常駐輪詢每次匯入後比對 content 分支 `content/weekly` 的 tree（`weekly_sync`），有新一期／重產／補發就以 workflow_dispatch 觸發 `focus-update.yml`，前台約 10 分鐘內換到新一期；每 3 小時排程為保底。
- 補發（PilotOne 的 Drive 橋接與匯入只收台北「今天與昨天」的日期）：`build --publish-date <今天 YYYYMMDD>`，送審包日期用今天、文案會註明「YYYY/MM/DD 補發」，再把 `pilotone/` 內容放到 content 分支 `content/weekly/<今天>/`（或 Drive `newsletter/week/<今天>/pilotone/`）。第 1 週（11/28）即以此方式於 12/02 補發。

### 週報各期一律來自 PilotOne（2026-12-02）

- 「週報」＝透過 PilotOne 發布的艾倫極光週報，各期資料只有一個來源：`data/weekly.json`。
- 前台：歷期彙整、搜尋、本期報報退回值一律經 `ui_kits/aurora/kit.jsx` 的 `listedIssues`，`aurora_issues`／內建預設裡手動建立的舊週報不再列出（`?issue=<期號>` 深連結仍可開啟）。
- 後台「電子報 → 週報」：列出 `data/weekly.json` 各期（`admin/admin.jsx` 的 `nlWeeklyRows`），標示 PilotOne 審核狀態（`aurora_social_posts/cs_weekly_<送審資料夾>`），附「閱讀全文」與「到 PilotOne 審核／發布」。
- 舊手動週報收在同分頁最下方「舊版手動週報」：可開啟後改期別為特刊保留，或直接刪除。新增電子報的期別不再提供「週報」。

## 手動補跑／重做

- 補跑：在 Claude 排程任務頁對該排程按「Run now」。同一天已送審（`pilotone/manifest.json` 存在）不會重做。
- 要重做當天的週報：先在 Drive 把 `newsletter/week/<YYYYMMDD>/pilotone/manifest.json` 移走，再「Run now」；PilotOne 上該筆若仍是草稿會被新內容更新，已核准或已發布則不覆蓋。

## 測試

`python3 -m unittest scripts/weekly/test_weekly.py`；主題與 Drive 路徑一致性 `node --test scripts/social/bridge.test.mjs scripts/social/ingest.test.mjs scripts/monitor/monitor.test.mjs`。
