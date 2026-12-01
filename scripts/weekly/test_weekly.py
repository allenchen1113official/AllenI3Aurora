# -*- coding: utf-8 -*-
"""python3 -m unittest scripts/weekly/test_weekly.py"""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_weekly as mw  # noqa: E402

DAILY = """# 艾倫極光日報 ALLEN I³ AURORA

**{d}**

## 🏠 智慧家庭 / IoT

### 新聞 {n} 甲

內文甲。

[來源：Site A](https://a.example.com/{n}/x)

## 🚁 無人機系統

### 新聞 {n} 乙

內文乙。

[來源：Site B](https://b.example.com/{n})

## 📌 今日重點

> 重點 {n}
"""


def make_days(root, days):
    for d in days:
        ymd = d.strftime("%Y%m%d")
        (root / ymd).mkdir(parents=True)
        (root / ymd / f"艾倫極光日報_{ymd}.md").write_text(DAILY.format(d=d.isoformat(), n=ymd), encoding="utf-8")


def weekly():
    return {
        "runDate": "20261205", "headline": "3 則本週必讀＋2 個大叔啟發",
        "news": [
            {"category": "智慧家庭", "title": "甲", "why": "因為甲", "date": "2026-11-29", "sourceName": "Site A", "source": "https://a.example.com/20261129/x"},
            {"category": "無人機", "title": "乙", "why": "因為乙", "date": "2026-11-30", "sourceName": "Site B", "source": "https://b.example.com/20261130"},
            {"category": "智慧家庭", "title": "丙", "why": "因為丙", "date": "2026-12-04", "sourceName": "Site A", "source": "https://a.example.com/20261204/x/"},
        ],
        "insights": [{"title": "啟發一", "text": "心得一"}, {"title": "啟發二", "text": "心得二"}],
        "action": {"title": "做一件事", "steps": ["第一步", "第二步"], "when": "週日前"},
        "posts": {"fb": "臉書內文", "ig": "IG 內文", "threads": "Threads 內文"},
        "hashtags": ["#智慧家庭", "#無人機", "#每週精選"],
    }


class WeeklyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "day"
        sun = dt.date(2026, 11, 29)
        make_days(self.root, [sun + dt.timedelta(days=i) for i in range(6)] + [dt.date(2026, 11, 28), dt.date(2026, 12, 5)])
        self.g = mw.collect(self.root, dt.date(2026, 12, 5))

    def tearDown(self):
        self.tmp.cleanup()

    def test_window_is_last_sunday_to_friday(self):
        self.assertEqual(mw.week_window(dt.date(2026, 12, 5)), (dt.date(2026, 11, 29), dt.date(2026, 12, 4)))
        # 非週六手動執行：取執行日之前最近的週五那一週
        self.assertEqual(mw.week_window(dt.date(2026, 12, 7)), (dt.date(2026, 11, 29), dt.date(2026, 12, 4)))
        self.assertEqual(mw.week_window(dt.date(2026, 12, 4)), (dt.date(2026, 11, 22), dt.date(2026, 11, 27)))

    def test_collect_parses_items_and_excludes_other_days(self):
        self.assertEqual([d["date"] for d in self.g["days"]], [f"2026-11-{x}" for x in (29, 30)] + [f"2026-12-0{x}" for x in (1, 2, 3, 4)])
        day = self.g["days"][0]
        self.assertEqual(len(day["items"]), 2)
        self.assertEqual(day["items"][0], {"category": "智慧家庭 / IoT", "title": "新聞 20261129 甲", "text": "內文甲。",
                                           "sourceName": "Site A", "source": "https://a.example.com/20261129/x"})
        self.assertEqual(day["focus"], "重點 20261129")

    def test_valid_weekly_passes(self):
        errs, _ = mw.validate(weekly(), self.g)
        self.assertEqual(errs, [])

    def test_rejects_news_outside_dailies_and_wrong_counts(self):
        w = weekly()
        w["news"][0]["source"] = "https://a.example.com/20261128/x"   # 上上週六的日報
        w["insights"].pop()
        w["action"]["steps"] = []
        w["headline"] = "沒有數字的標題"
        w["posts"]["ig"] = "內文 https://x.example.com #tag"
        errs, _ = mw.validate(w, self.g)
        joined = "\n".join(errs)
        for key in ("news[1].source 不在", "insights 須恰 2 則", "action.steps 須 1～3 步", "headline 須含具體數字",
                    "posts.ig 內文不要放網址", "posts.ig 內文不要放 hashtag"):
            self.assertIn(key, joined)

    def test_requires_three_days_of_dailies(self):
        g = mw.collect(self.root, dt.date(2026, 12, 12))   # 12/6～12/11 沒有日報
        errs, _ = mw.validate(weekly(), g)
        self.assertTrue(any("不足 3 天" in e for e in errs))

    def test_captions_and_draft_release(self):
        out = Path(self.tmp.name) / "week" / "20261205"
        errs, res = mw.write_outputs(weekly(), self.g, out, "t", cards=False)
        self.assertEqual(errs, [])
        fb = (out / "pilotone" / "fb.txt").read_text(encoding="utf-8")
        th = (out / "pilotone" / "threads.txt").read_text(encoding="utf-8")
        for t in (fb, th):
            self.assertIn("2026/12/05", t)
            for n in weekly()["news"]:
                self.assertIn(n["source"], t)
        self.assertLessEqual(len(th.strip()), 500)
        self.assertTrue((out / "艾倫極光週報_20261205.md").exists())
        self.assertFalse((out / "pilotone" / "manifest.json").exists())   # 無圖卡不寫 manifest
        w = weekly()
        w["posts"]["threads"] = "長" * 480
        errs, _ = mw.write_outputs(w, self.g, out, "t", cards=False)
        self.assertTrue(any("threads 整篇" in e for e in errs))
        self.assertEqual(mw.release(out), ["找不到 manifest.draft.json，請先執行 build --draft"])
        m = {"platforms": {"fb": {"caption": "fb.txt", "images": ["nope.png"]}}}
        (out / "manifest.draft.json").write_text(json.dumps(m), encoding="utf-8")
        self.assertIn("nope.png", mw.release(out)[0])
        m["platforms"]["fb"]["images"] = []
        (out / "manifest.draft.json").write_text(json.dumps(m), encoding="utf-8")
        self.assertEqual(mw.release(out), [])
        self.assertIn("+08:00", json.loads((out / "pilotone" / "manifest.json").read_text())["producedAt"])
        self.assertIn("已存在", mw.release(out)[0])


if __name__ == "__main__":
    unittest.main()
