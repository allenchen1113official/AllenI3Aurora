# 艾倫極光月報 SOP

每月 1 日彙整上個月的艾倫極光日報、午報與週報，產出月報、三平台文案與莫蘭迪粉紅圖卡，送 PilotOne 審核。

## 定位

| 刊別 | 回答的問題 | 內容 |
|---|---|---|
| 日報／午報 | 今天發生什麼 | 各領域新聞 |
| 週報 | 這週哪個主題最值得想 | 單一主題 3 則＋艾倫啟發 2 則＋行動方案 1 個 |
| 月報 | 這個月的趨勢是什麼、行動做到了嗎 | 五大主題月度趨勢＋週報回顧與行動覆盤＋月度啟發＋下月行動＋下月觀察 |

## 排程

- Claude 排程 `trig_012qZZqVetoHf1VkfnkiWmdR`「艾倫極光月報｜PilotOne 送審（每月 1 日 07:00 前）」：`CRON_TZ=Asia/Taipei 43 6 1 * *`，綁定 Mac mini（需開機、Claude 桌面版開著），連接資料夾 Drive `AllenI3Aurora`，完成後推播。
- 不使用瀏覽器、不需要 GitHub 權限、不直接發文。
- 手動觸發（非 1 日）照常執行，一律彙整「執行日所在月份的前一個月」。

## 資料來源

- 日報 `newsletter/day/<YYYYMMDD>/艾倫極光日報_*.md`、午報 `newsletter/noon/<YYYYMMDD>/艾倫極光午報_*.md`。
- 週報 `newsletter/week/<YYYYMMDD>/weekly.json`，以資料夾日期落在當月為準。
- 行動覆盤：Allen 在 `newsletter/week/<期別>/review.txt` 寫一句覆盤（有沒有完成、心得）；沒有這個檔案時月報列「待覆盤」與原訂的追蹤反思計畫，不代寫。
- 主題與週報相同：理財＝午報「財經」；AI＝午報「AI」；智慧交通＝午報「ITS 智慧型運輸」；智慧水務＝午報「智慧水資源」；UAV＝日報「無人機系統」。
- 當月有資料的天數少於 15 天不出月報。

## 流程

1. `device_stage_files` 帶一次當月全部 md 與 weekly.json（每次最多 50 檔，分 2 次），觸發 Drive 下載。
2. `make_monthly.py collect`：列出期別、統計數字、當月各期週報、依主題分組的新聞。
3. 每個主題寫 1 個月度趨勢、挑 1～2 則代表新聞，WebFetch 查證（打不開標「未能查證」）。
4. 寫 `monthly.json`（欄位如下）。
5. `make_monthly.py build --draft`：驗證、補來源網址／品牌列／hashtag／非投資建議、產圖卡與月報 md → 目視檢查 → `release` 寫 manifest。
6. Drive 橋接 10～20 分鐘內建立 PilotOne 草稿（主題 `monthly`，貼文 id `cs_monthly_<執行日 YYYYMMDD>`）→ Allen 核准後發布。

## monthly.json 欄位

| 欄位 | 規則 |
|---|---|
| `runDate` | 執行日 YYYYMMDD |
| `headline` | ≤38 字、含數字，依下標準則 |
| `trends[]` | 當月有新聞的主題各一筆，依序 理財／AI／智慧交通／智慧水務／UAV：`theme`、`trend`（≤44）、`point`（≤70）、`news[]` 1～2 則（`title` ≤44、`date`、`sourceName`、`source`；網址與日期須出自當月該主題的日報／午報） |
| `reviews` | `{期別: 覆盤（≤60）}`，只放有 review.txt 的期別 |
| `weeklyNote` | 選填，≤60 |
| `insight` | `title`（≤24）、`think`／`opportunity`／`advice`（各 ≤100；advice 含「我建議」） |
| `action` | `title`（≤30）、`goal`（≤50）、`steps` 1～3（各 ≤46）、`owner`（≤16）、`when`（≤20，須含執行月最後一天）、`metric`（≤46）、`review`（≤70）；不含投資買賣建議 |
| `watch[]` | 1～3 則：`when`（≤12）、`what`（≤34）、`sourceName`、`source`（須出現在當月日報／午報） |
| `posts` | `fb`／`ig`／`threads` 各自撰寫，不放網址與 hashtag |
| `hashtags` | 3～8 個 |

## 產出

Drive `newsletter/month/<執行日 YYYYMMDD>/`：

- `艾倫極光月報_<YYYYMM>.md`、`SocialPost_AuroraMonthly_<YYYYMM>.md`、`monthly.json`
- `pilotone/`：`fb.txt`、`ig.txt`、`threads.txt`、`AuroraMonthly_Cover／Trends1／Trends2／Weekly／Insight／Action_<YYYYMM>.png`（1080×1350；當月超過 3 期週報時 Weekly 拆成 Weekly1、Weekly2）、`AuroraMonthly_FB_<YYYYMM>.png`（1200×630）、`manifest.json`
- 圖卡配置：IG 輪播＝Cover＋其餘；FB＝FB 圖＋其餘；Threads 只放 Cover。

## 期別與色彩

- 2026 年 11 月號＝第 1 期，之後每月 +1。
- 圖卡莫蘭迪粉紅（日報莫蘭迪金、週報莫蘭迪亮橙），右下角艾倫報報 ALLEN I³ AURORA 品牌鎖定。

## 引擎

- Repo `scripts/monthly/make_monthly.py`（匯入 `scripts/weekly/make_weekly.py` 與 `scripts/podcast/render_social_card.py`）。
- 排程執行的是 Drive `newsletter/month/_engine/` 的三個檔案；repo 改版後同步複製並比對 sha256。
- 測試：`python3 -m unittest scripts/monthly/test_monthly.py`。

## 前台呈現

- `data/monthly.json`：`focus-update.yml` → `scripts/monthly/update-monthly.mjs`（純邏輯 `site-core.mjs`）讀 content 分支 `content/monthly/<YYYYMMDD>/manifest.json` 的 `site` 區塊產生；送審包匯入後由 `social-publish.yml` 立即觸發，另有每 3 小時排程保底。與 PilotOne 是否核准無關。
- `monthly.html`（`?m=<YYYYMM>` 指定期別）：月度趨勢、週報回顧與行動覆盤、艾倫月度啟發、下月行動方案、下月觀察、社群圖卡、歷期月報清單。
- 「歷期彙整」月報分頁列出各期（點擊開 `monthly.html`）；「本期報報」月報分頁顯示最新一期。
- 首頁側欄「本月報報」卡（`ui_kits/aurora/kit.jsx` 的 `MonthlyTeaser`／純函式 `monthlyTeaser`，2026-12-09）比照週報卡讀 `data/monthly.json`，**不寫死期別**：最新一期出刊當天起 3 天顯示「本月報報已出刊・第 N 期」＋該期連結；其餘時間顯示「本月報報即將發送・第 N+1 期・MM/01 07:00 發送（M 月號）」，按鈕連到最新一期。期別依月份遞增。測試 `scripts/monthly/teaser.test.mjs`。
- 月報各期一律是透過 PilotOne 發布的艾倫極光月報；後台 `aurora_issues` 與內建預設的舊手動月報前台不再列出（`?issue=` 深連結仍可開）。
- 測試：`node --test scripts/monthly/site.test.mjs scripts/issue-daily.test.mjs`。

## 月報信件

- 自動寄送：`social-publish.yml` 常駐輪詢每 2 分鐘跑 `scripts/mail/monthly-auto.mjs`。條件：台北 08:00–22:00、最新一期出刊 7 天內、PilotOne 貼文 `cs_monthly_<送審資料夾>` 任一平台已發布。每期只寄一次給訂閱月報的讀者，失敗最多試 3 次。
- 停用：Repo Variable `MONTHLY_AUTO=off`。
- 手動寄／補寄舊期別：`newsletter-send.yml` 的期別選「月報」，期號留空＝最新一期，或填月份（如 `202611`）；可先 dry_run 或 test_to 試寄。
- 寄送紀錄 `aurora_campaigns/月報-monthly-<YYYYMM>`，狀態 `aurora_subscribers_meta/runner.monthlyAuto`。
- 測試：`node --test scripts/mail/monthly.test.mjs`。

## 重做與尚未完成

- 重做當期：先移走 Drive `newsletter/month/<執行日>/pilotone/manifest.json`，再對排程按 Run now。
- 後台「電子報」的月報分頁尚未改列 `data/monthly.json` 各期。
