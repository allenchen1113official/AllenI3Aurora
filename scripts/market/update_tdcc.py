"""集保戶股權分散表「400 張以上」大戶持股比例，每週一個檔 market-data/tdcc/YYYYMMDD.csv.gz（由 GitHub Actions 執行）。

- 每次執行抓集保開放資料 1-5（最新一週、全部個股），寫成完整週檔。
- 名單（market-data/universe/latest.csv.gz）內的個股若缺前幾週資料，用集保 qryStock 逐檔回補，
  回補的週檔只含名單個股（index.json 標為 partial）。只需第一次或名單換股時回補。
- 抓不到時不影響日 K；scan_picks.py 會把條件 b 標為「無法判定」並寫明原因。

用法：python3 scripts/market/update_tdcc.py [--weeks 5] [--max-minutes 25]
"""

from __future__ import annotations

import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
import marketlib as ml  # noqa: E402

OPENDATA_URL = "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5"
QRY_URL = "https://www.tdcc.com.tw/portal/zh/smWeb/qryStock"


def load_week(tdcc_dir: str, w: str) -> dict[str, dict]:
    p = os.path.join(tdcc_dir, f"{w}.csv.gz")
    return {r["code"]: r for r in ml.read_csv_gz(p)} if os.path.exists(p) else {}


def save_week(tdcc_dir: str, w: str, rows: dict[str, dict]):
    ml.write_csv_gz(os.path.join(tdcc_dir, f"{w}.csv.gz"), ml.TDCC_FIELDS,
                    [dict(code=c, **{k: v for k, v in r.items() if k != "code"}) for c, r in sorted(rows.items())])


def run(weeks: int, max_minutes: float, tdcc_dir: str = ml.TDCC_DIR, universe_dir: str = ml.UNIVERSE_DIR,
        http: ml.Http | None = None) -> dict:
    http = http or ml.Http(min_gap=1.2)
    os.makedirs(tdcc_dir, exist_ok=True)
    idx_path = os.path.join(tdcc_dir, "index.json")
    idx = ml.load_json(idx_path, {})
    changed = False

    # 1) 最新一週全部個股
    try:
        ddate, rows = ml.parse_tdcc_opendata(http.text(OPENDATA_URL))
        if ddate and len(rows) > 1000 and idx.get(ddate) != "full":
            save_week(tdcc_dir, ddate, rows)
            idx[ddate] = "full"
            changed = True
            print(f"集保 {ddate} 全部個股 {len(rows)} 檔")
        else:
            print(f"集保開放資料最新週 {ddate or '未知'}（已存在或資料不足）")
    except Exception as e:  # noqa: BLE001
        print(f"::warning::集保開放資料抓取失敗：{e}")

    # 2) 名單個股回補前幾週
    upath = os.path.join(universe_dir, "latest.csv.gz")
    codes = [r["code"] for r in ml.read_csv_gz(upath)] if os.path.exists(upath) else []
    started, filled, misses = time.monotonic(), 0, 0
    if codes:
        try:
            page = http.text(QRY_URL)
            token, dates = ml.parse_tdcc_qry_token(page), ml.parse_tdcc_qry_dates(page)[:weeks]
        except Exception as e:  # noqa: BLE001
            print(f"::warning::集保 qryStock 頁面失敗：{e}")
            token, dates = None, []
        for w in dates:
            if idx.get(w) == "full":
                continue
            have = load_week(tdcc_dir, w)
            need = [c for c in codes if c not in have]
            for c in need:
                if time.monotonic() - started > max_minutes * 60 or misses >= 30:
                    break
                try:
                    if not token:
                        page = http.text(QRY_URL)
                        token = ml.parse_tdcc_qry_token(page)
                    html = http.text(QRY_URL, data={
                        "SYNCHRONIZER_TOKEN": token or "", "SYNCHRONIZER_URI": "/portal/zh/smWeb/qryStock",
                        "method": "submit", "firDate": dates[0], "scaDate": w, "sqlMethod": "StockNo",
                        "stockNo": c, "stockName": "",
                    }, referer=QRY_URL)
                    token = ml.parse_tdcc_qry_token(html)
                    r = ml.parse_tdcc_qry_result(html)
                except Exception as e:  # noqa: BLE001
                    print(f"  {w} {c} 失敗：{e}")
                    token, r = None, None
                if r is None:
                    misses += 1
                    continue
                have[c] = {"code": c, **r}
                filled += 1
            if have:
                save_week(tdcc_dir, w, have)
                idx.setdefault(w, "partial")
                changed = True
        print(f"qryStock 回補 {filled} 筆，失敗 {misses} 筆（週別 {', '.join(dates) or '無'}）")

    if changed:
        ml.save_json(idx_path, idx)
    return {"weeks": sorted(idx), "filled": filled, "misses": misses}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weeks", type=int, default=5)
    ap.add_argument("--max-minutes", type=float, default=25)
    a = ap.parse_args()
    run(a.weeks, a.max_minutes)


if __name__ == "__main__":
    main()
