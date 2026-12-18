---
paths:
  - "market-data/**"
  - "scripts/market/**"
  - ".github/workflows/market-daily.yml"
---

# 台股全市場日 K 資料橋（2026-12-18 建立）

- 用途：Claude 排程「台股盤前速報」（`trig_015t1mPpSXjxpW9UvpexfaLs`，台北週一至週五 06:00）自 2026-12-03 改版起，選股先 `git clone` 本 repo 讀 `market-data/daily/` 上一交易日的檔、跑 `scripts/market/scan_picks.py`（A 路，150 檔 100% 覆蓋）；缺檔就走 B 路逐檔抽樣（約 19～32／150）。12/03～12/18 期間資料橋從未建立，所以一直是 B 路。
- `market-daily.yml`（「台股全市場日 K 更新」）抓證交所 MI_INDEX＋櫃買 dailyQuotes（新版 GET／POST、舊版 stk_quote_result 依序試；兩市場都到才寫檔）、期交所名單、集保 1-5 週資料；每輪自動回補缺口（約 270 交易日），休市日記 `daily/calendar.json`。官方端點在 Claude 雲端 403，只能在 Actions 抓。
- **介面契約（速報排程指令依賴，改名或改格式前先改排程指令）**：檔名 `market-data/daily/YYYYMMDD.csv.gz`；`scan_picks.py --universe <code,name,market,rank> --date YYYY-MM-DD --json <out>`，缺當日檔結束碼 2；Action 名稱「台股全市場日 K 更新」。
- 程式只用 Python 標準函式庫（排程雲端環境不裝套件）。改 `scripts/market/` 後跑 `python3 -m unittest discover -s scripts/market -p 'test_*.py'`。
- 排程監控：`registry.mjs` 的 `market-daily.yml`（autoRetry、catchUp）；`DATA_CHECKS` 的 `marketdaily` 讀 `market-data/daily/status.json` 的 `date`。
