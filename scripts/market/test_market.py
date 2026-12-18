"""台股全市場日 K 資料橋的單元測試：python3 -m unittest discover -s scripts/market -p 'test_*.py'"""

import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.dirname(__file__))
import marketlib as ml  # noqa: E402
import scan_picks  # noqa: E402
from pathlib import Path  # noqa: E402
import update_daily  # noqa: E402

TWSE_FIELDS = ["證券代號", "證券名稱", "成交股數", "成交筆數", "成交金額", "開盤價", "最高價", "最低價", "收盤價",
               "漲跌(+/-)", "漲跌價差", "最後揭示買價", "最後揭示買量", "最後揭示賣價", "最後揭示賣量", "本益比"]
TPEX_FIELDS = ["代號", "名稱", "收盤 ", "漲跌", "開盤 ", "最高 ", "最低", "均價 ", "成交股數  ", "成交金額(元)", "成交筆數 "]


def twse_payload(d8, n=600):
    rows = [["2330", "台積電", "30,123,456", "1", "1", "1,080.00", "1,090.00", "1,075.00", "1,085.00",
             "<p style= color:red>+</p>", "5.00", "", "", "", "", "20"],
            ["030001", "權證", "1", "1", "1", "1", "1", "1", "1", "", "", "", "", "", "", ""],
            ["1101", "台泥", "0", "0", "0", "--", "--", "--", "--", "", "", "", "", "", "", ""]]
    rows += [[f"{2000 + i}", f"股{i}", "1,000", "1", "1", "10", "10", "10", "10", "", "", "", "", "", "", ""]
             for i in range(n)]
    return {"stat": "OK", "date": d8, "tables": [{"title": "大盤統計"}, {"fields": TWSE_FIELDS, "data": rows}]}


def tpex_payload(d8, n=400):
    rows = [[f"{6000 + i}", f"櫃{i}", "50.5", "+0.5", "50", "51", "49", "50.2", "2,000,000", "1", "1"] for i in range(n)]
    return {"date": d8, "stat": "ok", "tables": [{"date": d8, "fields": TPEX_FIELDS, "data": rows}]}


class Parsers(unittest.TestCase):
    def test_twse(self):
        rows = ml.parse_twse_mi_index(twse_payload("20261217"), "20261217")
        tsmc = next(r for r in rows if r["code"] == "2330")
        self.assertEqual((tsmc["close"], tsmc["volume"], tsmc["market"]), (1085.0, 30123456.0, "TWSE"))
        self.assertFalse(any(r["code"] == "030001" for r in rows), "權證要排除")
        tn = next(r for r in rows if r["code"] == "1101")
        self.assertIsNone(tn["close"])
        self.assertEqual(tn["volume"], 0)

    def test_twse_holiday_and_wrong_date(self):
        self.assertIsNone(ml.parse_twse_mi_index({"stat": "很抱歉，沒有符合條件的資料!"}, "20261225"))
        self.assertIsNone(ml.parse_twse_mi_index(twse_payload("20261216"), "20261217"))

    def test_tpex_new_and_legacy(self):
        rows = ml.parse_tpex_daily(tpex_payload("20261217"), "20261217")
        self.assertEqual(len(rows), 400)
        self.assertEqual(rows[0]["close"], 50.5)
        self.assertEqual(rows[0]["volume"], 2000000)
        self.assertIsNone(ml.parse_tpex_daily(tpex_payload("20261216"), "20261217"))
        self.assertIsNone(ml.parse_tpex_daily({"tables": [{"date": "20261217", "data": []}]}, "20261217"))
        legacy = {"reportDate": "115/12/17", "aaData": [["6488", "環球晶", "500.00", "+1", "499", "505", "495", "500", "1,234,000"]]}
        self.assertEqual(ml.parse_tpex_daily(legacy, "20261217")[0]["volume"], 1234000)
        self.assertIsNone(ml.parse_tpex_daily(legacy, "20261216"))

    def test_tdcc_opendata(self):
        lines = ["資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%"]
        for lvl in range(1, 18):
            lines.append(f"20261211,2330,{lvl},10,{lvl * 1000},{5.0 if 12 <= lvl <= 15 else 1.0}")
        ddate, out = ml.parse_tdcc_opendata("\ufeff" + "\n".join(lines))
        self.assertEqual(ddate, "20261211")
        self.assertEqual(out["2330"]["ratio_400up"], 20.0)
        self.assertEqual(out["2330"]["holders_400up"], 40)

    def test_tdcc_qry(self):
        rows = "".join(f"<tr><td>{i}</td><td>級{i}</td><td>{i}</td><td>{i * 100:,}</td><td>{2.5 if i >= 12 else 1}</td></tr>"
                       for i in range(1, 18))
        html = (f'<input type="hidden" name="SYNCHRONIZER_TOKEN" value="abc-123">'
                f'<select id="scaDate" name="scaDate"><option value="20261211">20261211</option>'
                f'<option value="20261204">20261204</option></select><table>{rows}</table>')
        self.assertEqual(ml.parse_tdcc_qry_token(html), "abc-123")
        self.assertEqual(ml.parse_tdcc_qry_dates(html), ["20261211", "20261204"])
        self.assertEqual(ml.parse_tdcc_qry_result(html)["ratio_400up"], 10.0)
        self.assertIsNone(ml.parse_tdcc_qry_result("<table><tr><td>查無資料</td></tr></table>"))

    def test_taifex(self):
        tr = "".join(f"<tr><td>{i}</td><td>{2300 + i}</td><td>名{i}</td><td>{30 - i * 0.1:.4f}%</td>"
                     f"<td>{i + 1}</td><td>{2400 + i}</td><td>名{i + 1}</td><td>1.0%</td></tr>" for i in range(1, 120, 2))
        out = ml.parse_taifex_weights(f"<table><tr><th>排行</th></tr>{tr}</table>", "TWSE")
        self.assertEqual([o["rank"] for o in out[:3]], [1, 2, 3])
        self.assertEqual(out[0]["code"], "2301")

    def test_gzip_is_deterministic(self):
        d = tempfile.mkdtemp()
        try:
            p = os.path.join(d, "x.csv.gz")
            ml.write_csv_gz(p, ["code", "close"], [{"code": "2330", "close": 1085.0}])
            a = Path(p).read_bytes()
            ml.write_csv_gz(p, ["code", "close"], [{"code": "2330", "close": 1085.0}])
            self.assertEqual(a, Path(p).read_bytes())
            self.assertEqual(ml.read_csv_gz(p), [{"code": "2330", "close": "1085"}])
        finally:
            shutil.rmtree(d)


class FakeHttp:
    """依網址回傳假資料：20261225 休市，其餘工作日有資料；20261216 櫃買失敗。"""

    def __init__(self):
        self.count = 0

    def json(self, url):
        self.count += 1
        if "twse" in url:
            d8 = url.split("date=")[1][:8]
            return {"stat": "很抱歉，沒有符合條件的資料!"} if d8 == "20261225" else twse_payload(d8)
        if "dailyQuotes" in url:
            d8 = url.split("date=")[1][:14].replace("%2F", "")
            if d8 == "20261216":
                raise RuntimeError("HTTP 500")
            return tpex_payload(d8)
        raise RuntimeError("legacy down")


class UpdateDaily(unittest.TestCase):
    def test_backfill_closed_and_partial_failure(self):
        d = tempfile.mkdtemp()
        try:
            now = datetime(2026, 12, 28, 18, 0, tzinfo=ml.TAIPEI)  # 週一 18:00
            with redirect_stdout(io.StringIO()):
                st = update_daily.run(days=8, max_minutes=5, keep=300, daily_dir=d, http=FakeHttp(), now=now)
            files = sorted(x[:8] for x in os.listdir(d) if x.endswith(".csv.gz"))
            self.assertIn("20261228", files)
            self.assertNotIn("20261225", files)
            self.assertNotIn("20261216", files, "櫃買失敗的日子不可寫檔")
            self.assertIn("20261225", json.loads(Path(d, "calendar.json").read_text("utf-8"))["closed"])
            self.assertEqual(st["expected"], "20261228")
            self.assertEqual(st["latest"], "20261228")
            rows = ml.read_csv_gz(os.path.join(d, "20261228.csv.gz"))
            self.assertEqual({r["market"] for r in rows}, {"TWSE", "TPEX"})
        finally:
            shutil.rmtree(d)

    def test_latest_ready(self):
        self.assertEqual(update_daily.latest_ready_date(datetime(2026, 12, 18, 15, 0, tzinfo=ml.TAIPEI)), date(2026, 12, 17))
        self.assertEqual(update_daily.latest_ready_date(datetime(2026, 12, 18, 17, 25, tzinfo=ml.TAIPEI)), date(2026, 12, 18))


class ScanPicks(unittest.TestCase):
    """合成 260 個交易日：AAAA 三條件成立、BBBB 量不夠、CCCC 均線空頭但爆量、DDDD 上市未滿 240 日、EEEE 上櫃三條件成立。"""

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        daily, tdcc = os.path.join(cls.dir, "daily"), os.path.join(cls.dir, "tdcc")
        days, d = [], date(2025, 12, 1)
        while len(days) < 260:
            if d.weekday() < 5:
                days.append(d)
            d += timedelta(days=1)
        cls.target = days[-1]
        for i, day in enumerate(days):
            last = i == len(days) - 1
            rows = [
                {"code": "AAAA", "name": "多頭", "market": "TWSE", "close": 100 + i, "volume": 3_000_000 if last else 1_000_000},
                {"code": "BBBB", "name": "量平", "market": "TWSE", "close": 100 + i, "volume": 1_500_000 if last else 1_000_000},
                {"code": "CCCC", "name": "空頭", "market": "TWSE", "close": 400 - i, "volume": 5_000_000 if last else 1_000_000},
                {"code": "EEEE", "name": "櫃多", "market": "TPEX", "close": 50 + i * 0.5, "volume": 900_000 if last else 300_000},
            ]
            if i >= 200:
                rows.append({"code": "DDDD", "name": "新股", "market": "TWSE", "close": 10 + i, "volume": 9_000_000 if last else 100})
            ml.write_csv_gz(os.path.join(daily, f"{ml.ymd(day)}.csv.gz"), ml.DAILY_FIELDS, rows)
        prev_w, cur_w, w4 = cls.target - timedelta(days=11), cls.target - timedelta(days=4), cls.target - timedelta(days=32)
        for w, ratios in ((w4, {"AAAA": 40.0, "CCCC": 50, "EEEE": 30}), (prev_w, {"AAAA": 41.0, "CCCC": 50, "EEEE": 30}),
                          (cur_w, {"AAAA": 42.5, "CCCC": 50, "EEEE": 31.2})):
            ml.write_csv_gz(os.path.join(tdcc, f"{ml.ymd(w)}.csv.gz"), ml.TDCC_FIELDS,
                            [{"code": c, "ratio_400up": r} for c, r in ratios.items()])
        cls.uni = os.path.join(cls.dir, "universe.csv")
        with open(cls.uni, "w", encoding="utf-8") as fh:
            fh.write("code,name,market,rank\nAAAA,多頭,TWSE,1\nBBBB,量平,TWSE,2\nCCCC,空頭,TWSE,3\nDDDD,新股,TWSE,4\nZZZZ,不存在,TWSE,5\nEEEE,櫃多,TPEX,1\n")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir)

    def run_scan(self, d):
        out = os.path.join(self.dir, "picks.json")
        with redirect_stdout(io.StringIO()) as buf:
            code = scan_picks.main(["--universe", self.uni, "--date", d.isoformat(), "--json", out, "--data-dir", self.dir])
        return code, (json.loads(Path(out).read_text("utf-8")) if code == 0 else None), buf.getvalue()

    def test_picks_and_funnel(self):
        code, r, text = self.run_scan(self.target)
        self.assertEqual(code, 0)
        self.assertEqual([p["code"] for p in r["picks"]["TWSE"]], ["AAAA"])
        self.assertEqual([p["code"] for p in r["picks"]["TPEX"]], ["EEEE"])
        a = r["picks"]["TWSE"][0]
        self.assertEqual(a["volRatio"], 3.0)
        self.assertEqual(a["big"]["change"], 1.5)
        self.assertEqual(a["big"]["change4w"], 2.5)
        self.assertEqual(a["volume"], 3000.0)
        self.assertGreater(a["ma5"], a["ma20"])
        fu = r["funnel"]
        self.assertEqual((fu["universe"], fu["valid"], fu["passC"], fu["passA"], fu["passAC"], fu["passABC"]), (6, 4, 3, 3, 2, 2))
        reasons = {u["code"]: u["reason"] for u in r["coverage"]["undetermined"]}
        self.assertIn("240", reasons["DDDD"])
        self.assertIn("無此代號", reasons["ZZZZ"])
        self.assertIn("三條件 2", text)

    def test_missing_target_day(self):
        code, _, _ = self.run_scan(self.target + timedelta(days=1))
        self.assertEqual(code, 2)


class TpexFallback(unittest.TestCase):
    def test_to_ymd(self):
        self.assertEqual(ml.to_ymd("115/12/17"), "20261217")
        self.assertEqual(ml.to_ymd("2026/12/17"), "20261217")
        self.assertEqual(ml.to_ymd("20261217"), "20261217")
        self.assertEqual(ml.to_ymd(""), "")

    def test_roc_date_in_table(self):
        p = tpex_payload("20261217")
        p["tables"][0]["date"] = "115/12/17"
        p["date"] = "115/12/17"
        self.assertEqual(len(ml.parse_tpex_daily(p, "20261217")), 400)
        self.assertIsNone(ml.parse_tpex_daily(p, "20261216"))

    def test_post_used_when_get_empty(self):
        class H(FakeHttp):
            def json(self, url):
                if "dailyQuotes" in url:
                    self.count += 1
                    return {"stat": "ok", "tables": []}
                return super().json(url)

            def text(self, url, data=None, referer=None):
                self.count += 1
                return json.dumps(tpex_payload(data["date"].replace("/", "")))

        diag = []
        rows = update_daily.fetch_tpex(H(), date(2026, 12, 17), "20261217", diag)
        self.assertEqual(len(rows), 400)
        self.assertTrue(diag and "新版 GET 無資料" in diag[0])

    def test_gives_up_after_streak(self):
        class H(FakeHttp):
            def json(self, url):
                if "tpex" in url:
                    raise RuntimeError("down")
                return super().json(url)

        d = tempfile.mkdtemp()
        try:
            now = datetime(2026, 12, 28, 18, 0, tzinfo=ml.TAIPEI)
            out = io.StringIO()
            with redirect_stdout(out):
                st = update_daily.run(days=20, max_minutes=5, keep=300, daily_dir=d, http=H(), now=now)
            self.assertEqual(st["files"], 0)
            self.assertEqual(len(st["lastRun"]["failures"]), update_daily.TPEX_GIVE_UP)
            self.assertIn("停止本輪", out.getvalue())
        finally:
            shutil.rmtree(d)


if __name__ == "__main__":
    unittest.main()
