"""台股盤前速報・績優選股掃描（只讀 market-data/，不連網；只用 Python 標準函式庫）。

三條件同時成立才入選：
  a. 均線多頭排列 5MA > 20MA > 60MA > 240MA（未還原權息收盤價，以該股有成交的交易日計）
  b. 集保「400 張以上」大戶持股比例 最近一期 − 前一期 > 1 個百分點（另列近四週變化）
  c. 量增 1 倍：上一交易日成交量 ≥ 前 20 個交易日（不含當日）平均量 × 2

用法：
  python3 scripts/market/scan_picks.py --universe universe.csv --date 2026-12-18 --json picks.json
  universe.csv 欄位 code,name,market,rank（market 為 TWSE 或 TPEX；省略 --universe 時用
  market-data/universe/latest.csv.gz）。

結束碼：0＝完成；2＝缺 --date 當日的日 K 檔（盤前速報應改走降級路線）。
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import sys
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DATA = os.path.join(HERE, "..", "..", "market-data")
TAIPEI = timezone(timedelta(hours=8))

MA_WINDOWS = (5, 20, 60, 240)
VOL_WINDOW = 20
VOL_MULT = 2.0
B_THRESHOLD_PP = 1.0
MAX_PICKS_PER_MARKET = 5
HISTORY_FILES = max(MA_WINDOWS) + VOL_WINDOW + 30  # 停牌日的餘裕

PARAMS = {
    "a": "5MA > 20MA > 60MA > 240MA；未還原權息收盤價，以該股有成交的交易日計算",
    "b": "集保戶股權分散表持股分級 12～15（400,001 股以上）占集保庫存比例，最近一期 − 前一期 > 1 個百分點",
    "c": "上一交易日成交量 ≥ 前 20 個交易日（不含當日）平均成交量 × 2；停牌日不計入，當日無成交視為 0",
    "volumeUnit": "張（成交股數 ÷ 1000）",
    "changePct": "(收盤 − 前一個有成交日收盤) ÷ 前一個有成交日收盤，未還原權息",
    "caveat": "均線為未還原權息價：近 240 日內有重大配股配息者 MA240 偏低，屬寬鬆判定",
    "source": "證交所 MI_INDEX、櫃買 dailyQuotes、集保開放資料 1-5／qryStock（GitHub Actions「台股全市場日 K 更新」）",
}


# ---------------------------------------------------------------- 讀檔

def read_gz_csv(path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def read_universe(path):
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    out = []
    for i, r in enumerate(rows):
        r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
        m = r.get("market", "").upper()
        m = {"上市": "TWSE", "TSE": "TWSE", "上櫃": "TPEX", "OTC": "TPEX", "TPEX": "TPEX"}.get(m, m)
        if r.get("code"):
            out.append({"code": r["code"], "name": r.get("name", ""), "market": m or "",
                        "rank": int(r["rank"]) if r.get("rank", "").isdigit() else i + 1})
    return out


def f(v):
    try:
        return float(v) if v not in (None, "") else None
    except ValueError:
        return None


def load_history(daily_dir, target):
    files = sorted(x for x in os.listdir(daily_dir) if x.endswith(".csv.gz") and x[:8] <= target)
    if not files or files[-1][:8] != target:
        return None, files[-1][:8] if files else None
    files = files[-HISTORY_FILES:]
    dates = [x[:8] for x in files]
    by_code = {}
    for i, x in enumerate(files):
        for r in read_gz_csv(os.path.join(daily_dir, x)):
            by_code.setdefault(r["code"], {})[i] = (f(r["close"]), f(r["volume"]) or 0.0, r.get("name", ""))
    return {"dates": dates, "by_code": by_code}, target


def load_tdcc(tdcc_dir, target):
    if not os.path.isdir(tdcc_dir):
        return []
    weeks = sorted(x[:8] for x in os.listdir(tdcc_dir) if x.endswith(".csv.gz") and x[:8] <= target)
    return weeks


def tdcc_lookup(tdcc_dir, week, cache):
    if week not in cache:
        cache[week] = {r["code"]: f(r["ratio_400up"]) for r in read_gz_csv(os.path.join(tdcc_dir, f"{week}.csv.gz"))}
    return cache[week]


def iso(d8):
    return f"{d8[:4]}-{d8[4:6]}-{d8[6:]}" if d8 else None


# ---------------------------------------------------------------- 單檔計算

def evaluate(stock, hist, tdcc_ctx):
    n = len(hist["dates"])
    t_idx = n - 1
    recs = hist["by_code"].get(stock["code"], {})
    out = {**stock, "valid": False, "a": None, "b": None, "c": None, "reasons": []}
    if t_idx not in recs:
        out["reasons"].append("上一交易日無此代號資料（停牌、下市或代號錯誤）")
        return out
    close_t, vol_t, name = recs[t_idx]
    out["name"] = out["name"] or name
    if close_t is None:
        out["reasons"].append("上一交易日無成交")
        return out
    closes = [recs[i][0] for i in sorted(recs) if recs[i][0] is not None]
    out["close"] = close_t
    out["volume"] = round(vol_t / 1000, 1)
    if len(closes) >= 2:
        out["changePct"] = round((closes[-1] - closes[-2]) / closes[-2] * 100, 2)

    # a. 均線
    if len(closes) >= max(MA_WINDOWS):
        mas = {f"ma{w}": round(sum(closes[-w:]) / w, 2) for w in MA_WINDOWS}
        out.update(mas)
        out["a"] = mas["ma5"] > mas["ma20"] > mas["ma60"] > mas["ma240"]
    else:
        out["reasons"].append(f"有成交的交易日僅 {len(closes)} 日，不足 240 日無法算 MA240")

    # c. 量能
    prior = [recs[i][1] for i in range(max(0, t_idx - VOL_WINDOW), t_idx) if i in recs]
    if t_idx >= VOL_WINDOW and len(prior) == VOL_WINDOW:
        avg = sum(prior) / VOL_WINDOW
        out["avgVol20"] = round(avg / 1000, 1)
        out["volRatio"] = round(vol_t / avg, 2) if avg > 0 else None
        out["c"] = bool(avg > 0 and vol_t >= VOL_MULT * avg)
    else:
        out["reasons"].append(f"前 20 個交易日僅 {len(prior)} 日有資料，無法算 20 日均量")

    out["valid"] = out["a"] is not None and out["c"] is not None

    # b. 集保大戶
    weeks, d, cache = tdcc_ctx
    if len(weeks) >= 2:
        lw, pw = weeks[-1], weeks[-2]
        cur = tdcc_lookup(d, lw, cache).get(stock["code"])
        prev = tdcc_lookup(d, pw, cache).get(stock["code"])
        w4 = next((w for w in reversed(weeks[:-1])
                   if (datetime.strptime(lw, "%Y%m%d") - datetime.strptime(w, "%Y%m%d")).days >= 26), None)
        four = tdcc_lookup(d, w4, cache).get(stock["code"]) if w4 else None
        if cur is not None and prev is not None:
            out["big"] = {"latestWeek": iso(lw), "previousWeek": iso(pw), "latest": cur, "previous": prev,
                          "change": round(cur - prev, 2),
                          "fourWeekBase": iso(w4) if four is not None else None,
                          "change4w": round(cur - four, 2) if four is not None else None}
            out["b"] = cur - prev > B_THRESHOLD_PP
        else:
            out["bReason"] = f"集保 {iso(lw) if cur is None else iso(pw)} 週無此股資料"
    else:
        out["bReason"] = "集保週資料不足兩期"
    return out


def a_closeness(s):
    m = [s.get(f"ma{w}") for w in MA_WINDOWS]
    pairs = list(zip(m, m[1:]))
    ok = sum(1 for x, y in pairs if x > y)
    gap = min((x - y) / y for x, y in pairs)
    return ok, gap


def _big_change(s):
    c = s.get("big", {}).get("change")
    return -99.0 if c is None else c


def brief(s):
    keys = ["code", "name", "market", "rank", "close", "changePct", "volume", "avgVol20", "volRatio",
            "ma5", "ma20", "ma60", "ma240", "a", "b", "c", "big", "bReason", "reasons"]
    return {k: s[k] for k in keys if k in s and s[k] not in (None, [], "")}


# ---------------------------------------------------------------- 主程式

def scan(universe, target, data_dir):
    hist, latest = load_history(os.path.join(data_dir, "daily"), target)
    if hist is None:
        return None, latest
    tdcc_dir = os.path.join(data_dir, "tdcc")
    tdcc_ctx = (load_tdcc(tdcc_dir, target), tdcc_dir, {})
    res = [evaluate(s, hist, tdcc_ctx) for s in universe]
    valid = [s for s in res if s["valid"]]
    pc = [s for s in valid if s["c"]]
    pa = [s for s in valid if s["a"]]
    ac = [s for s in valid if s["a"] and s["c"]]
    abc = [s for s in ac if s["b"]]
    b_unknown = [s for s in ac if s["b"] is None]

    def top(market):
        xs = sorted((s for s in abc if s["market"] == market), key=lambda s: -(s.get("volRatio") or 0))
        return [brief(s) for s in xs[:MAX_PICKS_PER_MARKET]]

    weeks = tdcc_ctx[0]
    report = {
        "date": iso(target),
        "tradingDays": {"first": iso(hist["dates"][0]), "last": iso(hist["dates"][-1]), "count": len(hist["dates"])},
        "generatedAt": datetime.now(TAIPEI).strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "params": PARAMS,
        "tdcc": {"latestWeek": iso(weeks[-1]) if weeks else None,
                 "previousWeek": iso(weeks[-2]) if len(weeks) > 1 else None},
        "funnel": {"universe": len(universe), "scanned": len(res), "valid": len(valid), "passC": len(pc),
                   "passA": len(pa), "passAC": len(ac), "passABC": len(abc), "acBUndetermined": len(b_unknown)},
        "coverage": {"valid": len(valid), "total": len(universe),
                     "pct": round(len(valid) / len(universe) * 100, 1) if universe else 0,
                     "undetermined": [{"code": s["code"], "name": s.get("name", ""), "market": s["market"],
                                       "reason": "；".join(s["reasons"])} for s in res if not s["valid"]],
                     "bUndetermined": [{"code": s["code"], "name": s.get("name", ""), "reason": s.get("bReason", "")}
                                       for s in b_unknown]},
        "picks": {"TWSE": top("TWSE"), "TPEX": top("TPEX")},
        "closest": {
            "acButNotB": [brief(s) for s in sorted((s for s in ac if s["b"] is not True),
                                                    key=lambda s: -_big_change(s))[:5]],
            "nearA": [brief(s) for s in sorted((s for s in pc if not s["a"]), key=a_closeness, reverse=True)[:5]]
                     if not ac else [],
            "nearC": [brief(s) for s in sorted((s for s in pa if not s["c"]),
                                               key=lambda s: -(s.get("volRatio") or 0))[:5]] if not ac else [],
        },
        "stocks": [brief(s) for s in res],
    }
    return report, latest


def summary(r):
    fu = r["funnel"]
    lines = [
        f"選股掃描 {r['date']}（日 K {r['tradingDays']['first']}～{r['tradingDays']['last']}，{r['tradingDays']['count']} 個交易日；"
        f"集保 {r['tdcc']['latestWeek']} vs {r['tdcc']['previousWeek']}）",
        f"漏斗：名單 {fu['universe']} → 掃描 {fu['scanned']} → 有效 {fu['valid']} → 過 c {fu['passC']} → 過 a {fu['passA']}"
        f" → a∩c {fu['passAC']} → 三條件 {fu['passABC']}（a∩c 中 b 無法判定 {fu['acBUndetermined']}）",
        f"覆蓋率 {r['coverage']['valid']}/{r['coverage']['total']}（{r['coverage']['pct']}%）",
    ]
    for m, label in (("TWSE", "上市"), ("TPEX", "上櫃")):
        xs = r["picks"][m]
        lines.append(f"{label}入選 {len(xs)} 檔：" + ("、".join(f"{s['code']} {s['name']}（量 {s.get('volRatio')}x，"
                     f"大戶 {s['big']['change']:+.2f}pp）" for s in xs) or "無"))
    for u in r["coverage"]["undetermined"][:10]:
        lines.append(f"  無法判定 {u['code']} {u['name']}：{u['reason']}")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--universe")
    ap.add_argument("--date", required=True, help="上一交易日 YYYY-MM-DD")
    ap.add_argument("--json", help="輸出 JSON 路徑")
    ap.add_argument("--data-dir", default=DEFAULT_DATA)
    a = ap.parse_args(argv)
    target = a.date.replace("-", "").replace("/", "")
    upath = a.universe or os.path.join(a.data_dir, "universe", "latest.csv.gz")
    universe = read_universe(upath)
    report, latest = scan(universe, target, a.data_dir)
    if report is None:
        print(f"缺 {iso(target)} 的日 K 檔（目前最新 {iso(latest) or '無'}），請改走降級路線並檢查"
              "「台股全市場日 K 更新」Action。", file=sys.stderr)
        return 2
    if a.json:
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
    print(summary(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
