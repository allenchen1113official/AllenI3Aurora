# market-data：台股全市場官方日 K 資料橋

由 GitHub Actions「台股全市場日 K 更新」（`.github/workflows/market-daily.yml`）自動維護，給 Claude 排程「台股盤前速報」讀取。
證交所、櫃買、集保、期交所的官方端點在 Claude 雲端環境一律 403，GitHub Actions 的機器可以直連，所以資料在這裡落地，
速報排程只要 `git clone` 本 repo 就能讀到。**請勿手動編輯本資料夾的資料檔。**

| 路徑 | 內容 | 來源 | 更新 |
|---|---|---|---|
| `daily/YYYYMMDD.csv.gz` | 每交易日上市＋上櫃全部個股（含 ETF，不含權證）：`code,name,market,open,high,low,close,volume` | 證交所 MI_INDEX（ALLBUT0999）、櫃買 dailyQuotes | 交易日台北 17:25／20:25／23:25，03:13 補抓 |
| `daily/calendar.json` | 已確認的休市日（`closed`） | 證交所查無資料的工作日 | 同上 |
| `daily/status.json` | 最新／最舊交易日、檔數、最近一輪寫入與失敗 | — | 同上 |
| `tdcc/YYYYMMDD.csv.gz` | 集保「400 張以上」（持股分級 12～15）大戶：`code,holders_400up,shares_400up,ratio_400up`（%） | 集保開放資料 1-5、qryStock | 每週（週六 10:37 及每輪） |
| `tdcc/index.json` | 各週檔是全部個股（`full`）或只有名單個股（`partial`，由 qryStock 回補） | — | — |
| `universe/latest.csv.gz` | 期交所市值佔比：上市前 100＋上櫃前 50，`code,name,market,rank` | 期交所 weightedPropertion／tPEXPropertion | 每輪 |

- 兩市場都抓到才寫當日檔，所以「檔案存在＝當日資料完整」。
- `close` 空白＝當日無成交；`volume` 單位為股。價格未還原權息。
- 保留最近 300 個交易日；第一次執行會自動回補約 270 個交易日（足夠 MA240 與 20 日均量）。

## 選股掃描

```bash
python3 scripts/market/scan_picks.py --universe universe.csv --date 2026-12-18 --json picks.json
```

三條件與口徑寫在 `scan_picks.py` 開頭與輸出 JSON 的 `params`；缺當日檔時結束碼為 2（速報改走降級路線）。
測試：`python3 -m unittest discover -s scripts/market -p 'test_*.py'`。
