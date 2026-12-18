"""抓證交所＋櫃買每日收盤行情，寫成 market-data/daily/YYYYMMDD.csv.gz（由 GitHub Actions 執行）。

- 每個交易日一個檔，上市＋上櫃兩市場都抓到才寫檔（檔案存在＝當日資料完整）。
- 每次執行都會往回補齊缺的交易日（預設保留約 300 個交易日，足夠 MA240 與 20 日均量），
  新到舊依序抓，所以第一次執行就是完整回補；之後每次只補缺口。
- 休市日記在 calendar.json 的 closed，之後不再重抓。
- 證交所會封鎖過於頻繁的請求，同一主機間隔至少 3.5 秒。

用法：python3 scripts/market/update_daily.py [--days 270] [--max-minutes 70]
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(__file__))
import marketlib as ml  # noqa: E402

MIN_TWSE_ROWS = 500
MIN_TPEX_ROWS = 300
TPEX_GIVE_UP = 5  # 櫃買連續失敗幾個交易日就提早結束本輪
_TPEX_FIRST = 0  # 上次成功的櫃買端點（attempts 的索引）


def latest_ready_date(now) -> date:
    """台北 15:30 以後才把「今天」列入（櫃買約 14:30～15:00 公布）。"""
    today = now.date()
    return today if now.hour * 60 + now.minute >= 15 * 60 + 30 else today - timedelta(days=1)


def candidate_dates(latest: date, days: int, closed: set[str], have: set[str]) -> list[date]:
    span = math.ceil(days * 7 / 5 * 1.12) + 14  # 交易日換算日曆日，含國定假日餘裕
    out = []
    d = latest
    for _ in range(span):
        if d.weekday() < 5 and ml.ymd(d) not in closed and ml.ymd(d) not in have:
            out.append(d)
        d -= timedelta(days=1)
    return out  # 新到舊


def fetch_tpex(http: ml.Http, d: date, want: str, diag: list | None = None):
    """依序試：新版 GET、新版 POST、舊版 GET。diag 給定時記下每個端點的回應摘要。"""
    attempts = [
        ("新版 GET", lambda: http.json(ml.tpex_url(d))),
        ("新版 POST", lambda: json.loads(http.text(ml.TPEX_POST_URL, ml.tpex_form(d),
                                                   referer="https://www.tpex.org.tw/zh-tw/mainboard/trading/info/pricing.html"))),
        ("舊版 GET", lambda: http.json(ml.tpex_url_legacy(d))),
    ]
    global _TPEX_FIRST
    order = attempts[_TPEX_FIRST:] + attempts[:_TPEX_FIRST]  # 上次成功的端點先試，省下無效請求
    for label, get in order:
        try:
            payload = get()
        except Exception as e:  # noqa: BLE001
            if diag is not None:
                diag.append(f"{label} 失敗：{e}")
            continue
        rows = ml.parse_tpex_daily(payload, want)
        if rows:
            _TPEX_FIRST = [a[0] for a in attempts].index(label)
            return rows
        if diag is not None:
            diag.append(f"{label} 無資料：{ml.describe_payload(payload)}")
    return None


def run(days: int, max_minutes: float, keep: int, daily_dir: str = ml.DAILY_DIR, http: ml.Http | None = None,
        now=None) -> dict:
    http = http or ml.Http(min_gap=3.5)
    now = now or ml.taipei_now()
    os.makedirs(daily_dir, exist_ok=True)
    cal_path = os.path.join(daily_dir, "calendar.json")
    cal = ml.load_json(cal_path, {"closed": []})
    closed = set(cal.get("closed", []))
    have = {f[:8] for f in os.listdir(daily_dir) if f.endswith(".csv.gz")}
    latest = latest_ready_date(now)
    todo = candidate_dates(latest, days, closed, have)
    print(f"台北 {now:%Y-%m-%d %H:%M}；最新可抓 {latest}；已有 {len(have)} 檔，待補 {len(todo)} 個工作日")

    started = time.monotonic()
    written, failures, newly_closed = [], [], []
    tpex_streak = 0
    for d in todo:
        if time.monotonic() - started > max_minutes * 60:
            print(f"達到 {max_minutes} 分鐘上限，剩餘留待下一輪。")
            break
        want = ml.ymd(d)
        try:
            twse = ml.parse_twse_mi_index(http.json(ml.twse_url(d)), want)
        except Exception as e:  # noqa: BLE001
            failures.append(f"{want} 證交所：{e}")
            print(f"{want} 證交所失敗：{e}")
            continue
        if twse is None:
            # 過去的工作日、或今天 17:00 後仍查無資料＝休市（證交所約 14:00 已公布）
            if d < now.date() or now.hour >= 17:
                newly_closed.append(want)
                print(f"{want} 休市")
            else:
                print(f"{want} 證交所尚未公布")
            continue
        if len(twse) < MIN_TWSE_ROWS:
            failures.append(f"{want} 證交所只有 {len(twse)} 列")
            continue
        diag: list[str] = []
        tpex = fetch_tpex(http, d, want, diag)
        if tpex is None or len(tpex) < MIN_TPEX_ROWS:
            failures.append(f"{want} 櫃買資料不足（{0 if tpex is None else len(tpex)} 列）")
            print(failures[-1])
            if tpex_streak < 2:  # 只印前兩日的端點摘要，避免紀錄過長
                for line in diag:
                    print(f"  {line}")
            tpex_streak += 1
            if tpex_streak >= TPEX_GIVE_UP:
                print(f"櫃買連續 {TPEX_GIVE_UP} 個交易日都抓不到，停止本輪（避免空耗；修正後下一輪自動回補）。")
                break
            continue
        tpex_streak = 0
        rows = sorted(twse + tpex, key=lambda r: (r["market"], r["code"]))
        ml.write_csv_gz(os.path.join(daily_dir, f"{want}.csv.gz"), ml.DAILY_FIELDS, rows)
        written.append(want)
        print(f"{want} 寫入 上市 {len(twse)}＋上櫃 {len(tpex)} 檔")

    if newly_closed:
        cal["closed"] = sorted(closed | set(newly_closed))
        ml.save_json(cal_path, cal)

    files = sorted(f for f in os.listdir(daily_dir) if f.endswith(".csv.gz"))
    for f in files[:-keep] if len(files) > keep else []:
        os.remove(os.path.join(daily_dir, f))
    files = files[-keep:]

    closed_all = set(cal.get("closed", []))
    expected = next((d for d in (latest - timedelta(days=i) for i in range(10))
                     if d.weekday() < 5 and ml.ymd(d) not in closed_all), None)
    status = {
        "expected": ml.ymd(expected) if expected else None,
        "latest": files[-1][:8] if files else None,
        # 排程監控 DATA_CHECKS 用（YYYY.MM.DD）
        "date": f"{files[-1][:4]}.{files[-1][4:6]}.{files[-1][6:8]}" if files else "",
        "oldest": files[0][:8] if files else None,
        "files": len(files),
        "lastRun": {"written": written, "failures": failures[:20], "requests": http.count},
    }
    status_path = os.path.join(daily_dir, "status.json")
    old = ml.load_json(status_path, {})
    if {k: v for k, v in old.items() if k != "updatedAt"} != status:
        status["updatedAt"] = now.strftime("%Y-%m-%dT%H:%M:%S+08:00")
        ml.save_json(status_path, status)
    print(f"完成：本輪寫入 {len(written)} 檔，失敗 {len(failures)}，共 {len(files)} 檔（{status['oldest']}～{status['latest']}）")
    return status


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=270, help="回補的交易日數（MA240 需 240＋20 日均量）")
    ap.add_argument("--keep", type=int, default=300, help="最多保留的交易日檔數")
    ap.add_argument("--max-minutes", type=float, default=70)
    a = ap.parse_args()
    st = run(a.days, a.max_minutes, a.keep)
    # 最近一個交易日的檔若仍缺，回傳非 0 讓 Action 標紅、監控代理補跑
    ok = st["latest"] and st["expected"] and st["latest"] >= st["expected"]
    if not ok:
        print(f"::error::最近交易日 {st['expected']} 的日 K 檔仍缺（目前最新 {st['latest']}）")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
