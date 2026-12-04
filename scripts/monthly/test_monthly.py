# -*- coding: utf-8 -*-
"""python3 -m unittest scripts/monthly/test_monthly.py"""
import copy
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_monthly as mm  # noqa: E402

DAILY = "# 艾倫極光日報\n\n**{d}**\n\n## 🚁 無人機系統\n\n### 無人機新聞 {n}\n\n內文。\n\n[來源：Drone](https://d.example.com/{n})\n\n## 🏠 智慧家庭 / IoT\n\n### 家庭 {n}\n\n內文。\n\n[來源：Home](https://h.example.com/{n})\n"
NOON = ("# 艾倫極光午報｜{d}\n\n## 午間重點\n1. 重點\n\n## 🤖 AI\n**AI 新聞 {n}**\n內文。\n來源：[AI Site](https://ai.example.com/{n})\n\n"
        "## 🚦 ITS 智慧型運輸\n**交通新聞 {n}**\n內文。\n來源：[ITS](https://its.example.com/{n})\n\n"
        "## 💧 智慧水資源\n**水務新聞 {n}**\n內文。\n來源：[Water](https://w.example.com/{n})\n\n"
        "## 📈 財經\n**財經新聞 {n}**\n內文。\n來源：[Fin](https://f.example.com/{n})\n")
WEEKLY = {"runDate": "", "theme": "理財", "headline": "週報標題 3 件事",
          "insights": [{"title": "啟發一"}, {"title": "啟發二"}],
          "action": {"title": "寫一張小抄", "when": "11/30（一）晚上前", "review": "12/5 回頭看"}}


def make_tree(root, weeklies=("20261128",), days=30):
    for i in range(1, days + 1):
        ymd = f"202611{i:02d}"
        p = root / "day" / ymd
        p.mkdir(parents=True)
        (p / f"艾倫極光日報_{ymd}.md").write_text(DAILY.format(d=ymd, n=i), encoding="utf-8")
        if i >= 14:
            p = root / "noon" / ymd
            p.mkdir(parents=True)
            (p / f"艾倫極光午報_{ymd}.md").write_text(NOON.format(d=ymd, n=i), encoding="utf-8")
    for w in weeklies:
        p = root / "week" / w
        p.mkdir(parents=True)
        (p / "weekly.json").write_text(json.dumps(dict(WEEKLY, runDate=w), ensure_ascii=False), encoding="utf-8")
    (root / "week" / "_trial").mkdir(parents=True, exist_ok=True)


def sample():
    def news(host, n, th):
        return {"title": f"{th}代表新聞 {n}", "date": f"2026-11-{n:02d}", "sourceName": "來源", "source": f"https://{host}.example.com/{n}"}
    hosts = {"理財": "f", "AI": "ai", "智慧交通": "its", "智慧水務": "w", "UAV": "d"}
    return {"runDate": "20261204", "headline": "11 月 5 個趨勢給忙碌的你",
            "trends": [{"theme": t, "trend": f"{t}這個月的變化", "point": "補充觀察", "news": [news(h, 20, t), news(h, 25, t)]}
                       for t, h in hosts.items()],
            "reviews": {"20261128": "首週週報，覆盤併入下月"}, "weeklyNote": "週報本月創刊",
            "insight": {"title": "技術到位，卡在規則", "think": "想問題的內容", "opportunity": "找機會的內容", "advice": "我建議先分類再動手"},
            "action": {"title": "12 月寫一頁建議", "goal": "找出卡點", "steps": ["第 1 週挑一件事", "第 4 週寫成一頁"], "owner": "你自己",
                       "when": "12/31（四）前", "metric": "一頁建議寫完", "review": "下期月報回頭看"},
            "watch": [{"when": "12/7", "what": "某法規期限", "sourceName": "Drone", "source": "https://d.example.com/3"}],
            "posts": {"fb": "FB 內文", "ig": "IG 內文", "threads": "Threads 內文"},
            "hashtags": ["#AI", "#智慧交通", "#無人機"]}


class MonthlyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        make_tree(self.root)
        self.run = dt.date(2026, 12, 4)

    def tearDown(self):
        self.tmp.cleanup()

    def collect(self, run=None):
        return mm.collect(self.root / "day", run or self.run, self.root / "noon", self.root / "week")

    def test_window_and_issue_no(self):
        self.assertEqual(mm.month_window(dt.date(2027, 1, 1)), (dt.date(2026, 12, 1), dt.date(2026, 12, 31)))
        self.assertEqual(mm.month_window(dt.date(2027, 3, 1)), (dt.date(2027, 2, 1), dt.date(2027, 2, 28)))
        self.assertEqual(mm.month_no(dt.date(2026, 11, 1)), 1)
        self.assertEqual(mm.month_no(dt.date(2027, 1, 1)), 3)
        self.assertEqual(mm.month_end(dt.date(2028, 2, 1)), dt.date(2028, 2, 29))

    def test_collect(self):
        g = self.collect()
        s = g["stats"]
        self.assertEqual((g["month"], g["label"], g["no"], g["range"]), ("202611", "2026 年 11 月號", 1, "11/1–11/30"))
        self.assertEqual((s["dailyDays"], s["noonDays"], s["noonFrom"], s["weeklies"]), (30, 17, "11/14", 1))
        self.assertEqual(s["byTheme"], {"理財": 17, "AI": 17, "智慧交通": 17, "智慧水務": 17, "UAV": 30})
        self.assertEqual(s["items"], 98)   # 智慧家庭不計入
        self.assertEqual(g["weeklies"][0]["action"], "寫一張小抄")

    def test_weeklies_only_in_month(self):
        for w in ("20261031", "20261205"):
            (self.root / "week" / w).mkdir()
            (self.root / "week" / w / "weekly.json").write_text(json.dumps(dict(WEEKLY, runDate=w)), encoding="utf-8")
        self.assertEqual([w["runDate"] for w in self.collect()["weeklies"]], ["20261128"])

    def test_validate_ok_and_errors(self):
        g = self.collect()
        self.assertEqual(mm.validate(sample(), g), [])
        m = sample()
        m["trends"][0]["news"][0]["source"] = "https://ai.example.com/20"      # 別的主題的網址
        m["trends"][1]["news"][0]["date"] = "2026-11-21"                       # 日期不符
        m["trends"].pop()                                                      # 少一個主題
        m["action"]["when"] = "12/30 前"
        m["action"]["goal"] = "逢低買進"
        m["insight"]["advice"] = "先分類"
        m["watch"][0]["source"] = "https://nowhere.example.com/"
        m["reviews"]["20261205"] = "不是當月"
        m["posts"]["ig"] = "FB 內文"
        m["headline"] = "沒有數字"
        e = "\n".join(mm.validate(m, g))
        for frag in ("不在當月日報／午報的「理財」段落", "與日報／午報日期不符", "trends 須依序涵蓋", "action.when 須為當月最後一天 12/31",
                     "投資買賣建議", "我建議", "watch「", "不是當月週報", "三平台內文須各自撰寫", "headline 必須含數字"):
            self.assertIn(frag, e)

    def test_too_few_days(self):
        with tempfile.TemporaryDirectory() as t:
            make_tree(Path(t), days=10)
            g = mm.collect(Path(t) / "day", self.run, Path(t) / "noon", Path(t) / "week")
            self.assertTrue(any("不出月報" in x for x in mm.validate(sample(), g)))

    def test_weekly_rows_review(self):
        g = self.collect()
        self.assertEqual(mm.weekly_rows(sample(), g)[0]["review"], "首週週報，覆盤併入下月")
        m = sample()
        m["reviews"] = {}
        self.assertEqual(mm.weekly_rows(m, g)[0]["review"], "待覆盤｜12/5 回頭看")

    def test_build_and_release(self):
        g, out = self.collect(), self.root / "month" / "20261204"
        saved = copy.deepcopy(mm.mw.THEME)
        errs, info = mm.write_outputs(sample(), g, out, "test", draft=True)
        self.assertEqual(errs, [])
        self.assertEqual(mm.mw.THEME, saved)   # 粉紅色票不可外漏到週報
        pk = out / "pilotone"
        self.assertFalse((pk / "manifest.json").exists())
        for k in ("fb", "ig", "threads"):
            t = (pk / f"{k}.txt").read_text(encoding="utf-8")
            self.assertIn("2026/12/04", t)
            self.assertIn("非投資建議", t)
        self.assertLessEqual(len((pk / "threads.txt").read_text(encoding="utf-8").strip()), 500)
        self.assertEqual(mm.mw.release(out), [])
        m = json.loads((pk / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual((m["topic"], m["date"], m["autoPublish"]), ("monthly", "2026-12-04", False))
        self.assertEqual(m["platforms"]["ig"]["images"][0], "AuroraMonthly_Cover_202611.png")
        self.assertEqual(len(m["platforms"]["ig"]["images"]), 6)
        self.assertEqual(m["platforms"]["fb"]["images"][0], "AuroraMonthly_FB_202611.png")
        self.assertEqual(m["platforms"]["threads"]["images"], ["AuroraMonthly_Cover_202611.png"])
        for f in {i for p in m["platforms"].values() for i in p["images"]}:
            self.assertGreater((pk / f).stat().st_size, 0)
        self.assertEqual(m["site"]["month"], "202611")
        self.assertTrue((out / "艾倫極光月報_202611.md").exists())

    def test_five_weeklies_split_cards(self):
        with tempfile.TemporaryDirectory() as t:
            make_tree(Path(t), weeklies=("20261101", "20261108", "20261115", "20261122", "20261129"))
            g = mm.collect(Path(t) / "day", self.run, Path(t) / "noon", Path(t) / "week")
            m = sample()
            m["reviews"] = {}
            errs, info = mm.write_outputs(m, g, Path(t) / "out", "test", draft=True)
            self.assertEqual(errs, [])
            self.assertIn("AuroraMonthly_Weekly2_202611.png", info["cards"])


if __name__ == "__main__":
    unittest.main()
