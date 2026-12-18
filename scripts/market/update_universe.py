"""從期交所成分股市值佔比頁產生 150 檔名單 market-data/universe/latest.csv（由 GitHub Actions 執行）。

上市取 weightedPropertion 前 100、上櫃取 tPEXPropertion 前 50；兩指數皆為發行量加權，
佔比排序＝總市值排序。格式與盤前速報排程自己產生的 universe.csv 相同（code,name,market,rank），
排程仍以它當下 WebFetch 的名單為準，這份主要給集保週資料回補用，也可當備援。
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import marketlib as ml  # noqa: E402

TWSE_URL = "https://www.taifex.com.tw/cht/2/weightedPropertion"
TPEX_URL = "https://www.taifex.com.tw/cht/2/tPEXPropertion"


def run(universe_dir: str = ml.UNIVERSE_DIR, http: ml.Http | None = None) -> bool:
    http = http or ml.Http(min_gap=2)
    try:
        twse = ml.parse_taifex_weights(http.text(TWSE_URL), "TWSE")[:100]
        tpex = ml.parse_taifex_weights(http.text(TPEX_URL), "TPEX")[:50]
    except Exception as e:  # noqa: BLE001
        print(f"::warning::期交所名單抓取失敗：{e}")
        return False
    if len(twse) < 100 or len(tpex) < 50:
        print(f"::warning::期交所名單不足（上市 {len(twse)}、上櫃 {len(tpex)}），保留舊名單")
        return False
    path = os.path.join(universe_dir, "latest.csv.gz")
    rows = twse + tpex
    old = ml.read_csv_gz(path) if os.path.exists(path) else []
    if [(r["code"], r["market"], str(r["rank"])) for r in old] != [(r["code"], r["market"], str(r["rank"])) for r in rows]:
        ml.write_csv_gz(path, ml.UNIVERSE_FIELDS, rows)
        ml.save_json(os.path.join(universe_dir, "meta.json"),
                     {"updated": ml.taipei_now().strftime("%Y-%m-%d"), "twse": len(twse), "tpex": len(tpex)})
        print(f"名單已更新：上市 {len(twse)}、上櫃 {len(tpex)}")
    else:
        print("名單無變動")
    return True


if __name__ == "__main__":
    run()
