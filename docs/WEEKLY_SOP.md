# 艾倫極光週報 SOP

每週六上午把上週日～週五共 6 天的「艾倫極光日報」彙整成一份週報，送 PilotOne 審核後發到 FB／IG／Threads。

| 項目 | 內容 |
|---|---|
| 排程 | Claude 排程 `trig_01Fc8rbze7tsazyhjvcGASYq`「艾倫極光週報｜PilotOne 送審（每週六 08:00 前）」，`CRON_TZ=Asia/Taipei 49 7 * * 6`（07:49 開始，約 08:00 送審） |
| 執行環境 | 綁定 Mac mini（需開機、Claude 桌面版開著、Drive 資料夾 AllenI3Aurora 已連接）；不使用瀏覽器、不需要 GitHub 權限 |
| 來源 | Drive `AllenI3Aurora/newsletter/day/<YYYYMMDD>/艾倫極光日報_<YYYYMMDD>.md` 與 `newsletter/noon/<YYYYMMDD>/艾倫極光午報_<YYYYMMDD>.md`（週日～週五；少於 3 天不出週報） |
| 主題 | 每期一個主題，3 則新聞必須同一主題（Allen 2026-12-02 指定）：理財（午報「財經」）、AI（午報）、智慧交通（午報 ITS）、智慧水務（午報 智慧水資源）、UAV（日報 無人機系統）。挑當週最有份量的主題，份量相近時選最久沒做的 |
| 內容 | 同主題最重要 3 則新聞（只能選日報／午報該主題段落出現過的，附來源網址）＋「艾倫啟發」2 則＋1 個行動方案；主題為理財時文案與圖卡自動加註「非投資建議」 |
| 產出 | Drive `newsletter/week/<YYYYMMDD>/`：`艾倫極光週報_<YYYYMMDD>.md`、`SocialPost_AuroraWeekly_<日期>.md`（三平台文案＋來源網址）、`weekly.json`；`pilotone/`：`fb.txt`／`ig.txt`／`threads.txt`、5 張圖卡、`manifest.json` |
| 圖卡 | 莫蘭迪亮橙。IG 輪播 4 張 1080×1350（Cover／News／Insights／Action）；FB 1200×630＋News／Insights／Action；Threads 只放 Cover |
| PilotOne | 主題代碼 `weekly`（`ingest-core.mjs` 的 `KNOWN_TOPICS`、`drive-bridge-core.mjs` 的 `DRIVE_PATHS` → `newsletter/week`），貼文 id `cs_weekly_<YYYYMMDD>`，`autoPublish` 固定 false，一律人工核准 |

## 引擎 `scripts/weekly/make_weekly.py`

排程實際執行的是 Drive `newsletter/week/_engine/` 的鏡像（`make_weekly.py`＋`render_social_card.py`）。**repo 改版後要把兩個檔案複製到 Drive 並比對 sha256。**

```
python3 make_weekly.py collect --day-root <newsletter/day> --noon-root <newsletter/noon> --week-root <newsletter/week> [--run-date YYYYMMDD]   # 依五大主題列出該週新聞與近幾期主題
python3 make_weekly.py build weekly.json --day-root <newsletter/day> --noon-root <newsletter/noon> --out <newsletter/week/YYYYMMDD> --draft
python3 make_weekly.py release <newsletter/week/YYYYMMDD>                             # 寫 manifest.json＝送審
```

- 週報區間：執行日之前最近的週五那一週（週日～週五）。週六執行＝剛結束的那一週；其他日子手動執行也取同一規則。
- `weekly.json` 由撰稿者（Claude 排程）撰寫，格式與字數上限見檔頭；引擎負責補標題列、3 則來源網址、品牌列、hashtag。
- Drive 檔案若尚未下載到 Mac mini（VM 讀取出現 Resource deadlock avoided），引擎會列出讀不到的檔案；先用 device_stage_files 把該週 12 個 md 帶一次（會觸發下載）再重跑。
- Threads 文案上限 500 字元：超過 120 字元的來源網址在 Threads 改列來源名稱，完整網址保留在 FB／IG 與 SocialPost md。
- 驗證（不過就不產出）：`theme` 為五大主題之一、3 則新聞都屬於該主題；新聞恰 3 則、啟發恰 2 則、行動方案 1 個（1～3 步）；每則新聞的來源網址必須出現在該週日報／午報、日期在區間內、不重複；headline ≤38 字且含數字；三平台內文各自撰寫、不含網址與 hashtag；IG ≤2,200 字元、hashtag ≤30；Threads 整篇 ≤500 字元；每份文案含執行日 `YYYY/MM/DD`。
- 圖卡不截字：內文由大到小試倍率，取放得下的最大字級；最小字級仍放不下就報錯，請縮短文字。
- `--draft` 先不寫 `pilotone/manifest.json`（Drive 橋接看到 manifest 才送審），目視檢查圖卡後再 `release`。已送審（manifest 已存在）不重寫。

## 手動補跑／重做

- 補跑：在 Claude 排程任務頁對該排程按「Run now」。同一天已送審（`pilotone/manifest.json` 存在）不會重做。
- 要重做當天的週報：先在 Drive 把 `newsletter/week/<YYYYMMDD>/pilotone/manifest.json` 移走，再「Run now」；PilotOne 上該筆若仍是草稿會被新內容更新，已核准或已發布則不覆蓋。

## 測試

`python3 -m unittest scripts/weekly/test_weekly.py`；主題與 Drive 路徑一致性 `node --test scripts/social/bridge.test.mjs scripts/social/ingest.test.mjs scripts/monitor/monitor.test.mjs`。
