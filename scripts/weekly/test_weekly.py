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

NOON = """# 艾倫極光午報｜{d}

## 午間重點

1. 午間重點 {n}

## 🤖 AI

**AI 新聞 {n} 甲**
內文。
`來源：[Site C](https://c.example.com/{n}/ai1)`

**AI 新聞 {n} 乙**
內文。
`來源：[Site C](https://c.example.com/{n}/ai2)`

## 🚦 ITS 智慧型運輸

**交通新聞 {n}**
內文。
`來源：[Site D](https://d.example.com/{n})`

## 💧 智慧水資源

**水務新聞 {n}**
內文。
`來源：[Site E](https://e.example.com/{n})`

## 📈 財經

**財經新聞 {n}**
內文。
`來源：[Site F](https://f.example.com/{n})`
"""


def make_days(root, days):
    for d in days:
        ymd = d.strftime("%Y%m%d")
        (root / ymd).mkdir(parents=True)
        (root / ymd / f"艾倫極光日報_{ymd}.md").write_text(DAILY.format(d=d.isoformat(), n=ymd), encoding="utf-8")
        noon = root.parent / "noon" / ymd
        noon.mkdir(parents=True)
        (noon / f"艾倫極光午報_{ymd}.md").write_text(NOON.format(d=d.isoformat(), n=ymd), encoding="utf-8")


def weekly():
    return {
        "runDate": "20261206", "theme": "AI", "headline": "3 則本週 AI 必讀＋2 個艾倫啟發",
        "news": [
            {"title": "甲", "why": "因為甲", "cause": "原因甲", "date": "2026-11-29", "sourceName": "Site C", "source": "https://c.example.com/20261129/ai1"},
            {"title": "乙", "why": "因為乙", "cause": "原因乙", "date": "2026-11-30", "sourceName": "Site C", "source": "https://c.example.com/20261130/ai2"},
            {"title": "丙", "why": "因為丙", "cause": "原因丙", "date": "2026-12-04", "sourceName": "Site C", "source": "https://c.example.com/20261204/ai1/"},
        ],
        "insights": [{"title": "啟發一", "think": "想一", "opportunity": "機會一", "advice": "建言一"},
                     {"title": "啟發二", "think": "想二", "opportunity": "機會二", "advice": "建言二"}],
        "action": {"title": "做一件事", "goal": "目標", "steps": ["第一步", "第二步"], "owner": "你自己", "when": "12/7（一）晚上前",
                   "metric": "做完一次", "review": "下週六回頭看"},
        "posts": {"fb": "臉書內文", "ig": "IG 內文", "threads": "Threads 內文"},
        "hashtags": ["#智慧家庭", "#無人機", "#每週精選"],
    }


class WeeklyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "day"
        sun = dt.date(2026, 11, 29)
        make_days(self.root, [sun + dt.timedelta(days=i) for i in range(7)] + [dt.date(2026, 11, 28), dt.date(2026, 12, 6)])
        self.noon = self.root.parent / "noon"
        self.g = mw.collect(self.root, dt.date(2026, 12, 6), self.noon)

    def tearDown(self):
        self.tmp.cleanup()

    def test_window_is_last_sunday_to_saturday(self):
        # Allen 2026-12-27 指定：收上一週的週日到週六共 7 天（12/27 出刊 → 12/20–12/26）
        self.assertEqual(mw.week_window(dt.date(2026, 12, 27)), (dt.date(2026, 12, 20), dt.date(2026, 12, 26)))
        self.assertEqual(mw.week_window(dt.date(2027, 1, 3)), (dt.date(2026, 12, 27), dt.date(2027, 1, 2)))
        # 非週日手動執行：取執行日之前（不含當天）最近的週六那一週
        self.assertEqual(mw.week_window(dt.date(2026, 12, 28)), (dt.date(2026, 12, 20), dt.date(2026, 12, 26)))
        self.assertEqual(mw.week_window(dt.date(2026, 12, 26)), (dt.date(2026, 12, 13), dt.date(2026, 12, 19)))
        # 每週日連續出刊，區間首尾相接、不重複不漏天
        for k in range(8):
            run = dt.date(2026, 12, 27) + dt.timedelta(days=7 * k)
            sun, sat = mw.week_window(run)
            self.assertEqual((sun, sat), (run - dt.timedelta(days=7), run - dt.timedelta(days=1)))

    def test_range_label_and_saturday_news(self):
        self.assertEqual(self.g["range"], "11/29（日）–12/5（六）")
        w = weekly()
        w["news"][2].update(date="2026-12-05", source="https://c.example.com/20261205/ai1")   # 週六的新聞可入選
        self.assertEqual(mw.validate(w, self.g)[0], [])
        w["news"][2].update(date="2026-12-06", source="https://c.example.com/20261206/ai1")   # 執行日當天的不收
        self.assertTrue(any("news[3].source 不在" in e for e in mw.validate(w, self.g)[0]))
        self.assertIn("11/29（日）–12/5（六）", mw.build_captions(weekly(), self.g)[0]["fb"])

    def test_collect_parses_items_and_excludes_other_days(self):
        self.assertEqual([d["date"] for d in self.g["days"]], [f"2026-11-{x}" for x in (29, 30)] + [f"2026-12-0{x}" for x in (1, 2, 3, 4, 5)])
        day = self.g["days"][0]
        self.assertEqual(len(day["items"]), 7)
        self.assertEqual(day["items"][0], {"category": "智慧家庭 / IoT", "title": "新聞 20261129 甲", "text": "內文甲。", "sourceName": "Site A",
                                           "source": "https://a.example.com/20261129/x", "from": "日報", "theme": ""})
        self.assertEqual([i["theme"] for i in day["items"]], ["", "UAV", "AI", "AI", "智慧交通", "智慧水務", "理財"])
        self.assertEqual(day["items"][-1]["from"], "午報")
        self.assertEqual(day["focus"], ["日報：重點 20261129", "午報：午間重點 20261129"])

    def test_week_number_and_backfill_date(self):
        self.assertEqual([mw.week_no(dt.date(2026, 11, 28)), mw.week_no(dt.date(2026, 12, 5)), mw.week_no(dt.date(2026, 12, 9)),
                          mw.week_no(dt.date(2027, 1, 2))], [1, 2, 2, 6])
        caps, info = mw.build_captions(weekly(), self.g)
        self.assertTrue(caps["fb"].startswith("艾倫極光週報 第 2 週｜"))
        self.assertEqual(info["slash"], "2026/12/06")
        caps, info = mw.build_captions(weekly(), self.g, dt.date(2026, 12, 8))
        self.assertEqual(info["slash"], "2026/12/08")
        for t in caps.values():
            self.assertIn("2026/12/06", t)
            self.assertIn("2026/12/08 補發", t)

    def test_three_news_must_share_the_theme(self):
        w = weekly()
        w["news"][1].update(source="https://b.example.com/20261130")      # 無人機 → UAV，不是 AI
        w["news"][2].update(source="https://a.example.com/20261204/x")    # 智慧家庭，非五大主題
        errs, _ = mw.validate(w, self.g)
        self.assertTrue(any("news[2] 不屬於主題「AI」" in e and "UAV" in e for e in errs))
        self.assertTrue(any("news[3] 不屬於主題「AI」" in e and "非五大主題" in e for e in errs))
        w = weekly()
        w["theme"] = "攝影"
        self.assertTrue(any("theme 須為" in e for e in mw.validate(w, self.g)[0]))

    def test_recent_themes_and_finance_disclaimer(self):
        week = self.root.parent / "week"
        (week / "20261128").mkdir(parents=True)
        (week / "20261128" / "weekly.json").write_text(json.dumps({"theme": "UAV"}), encoding="utf-8")
        g = mw.collect(self.root, dt.date(2026, 12, 6), self.noon, week)
        self.assertEqual(g["recentThemes"], [{"runDate": "20261128", "theme": "UAV"}])
        w = weekly()
        w["theme"] = "理財"
        for i, n in enumerate(w["news"]):
            n["source"] = "https://f.example.com/2026%s" % ("1129", "1130", "1204")[i] + "/" + "x" * 130 * (i == 0)
        caps, _ = mw.build_captions(w, self.g)
        self.assertIn("非投資建議", caps["fb"])
        self.assertIn("非投資建議", caps["threads"])
        self.assertIn("🔗 來源：Site C", caps["threads"])            # 過長網址在 Threads 改列來源名稱
        self.assertIn(w["news"][0]["source"], caps["fb"])

    def test_valid_weekly_passes(self):
        errs, _ = mw.validate(weekly(), self.g)
        self.assertEqual(errs, [])

    def test_rejects_news_outside_dailies_and_wrong_counts(self):
        w = weekly()
        w["news"][0]["source"] = "https://a.example.com/20261128/x"   # 上上週六的日報
        w["insights"].pop()
        w["action"]["steps"] = []
        del w["insights"][0]["advice"]
        del w["action"]["metric"]
        w["news"][1]["cause"] = ""
        w["action"]["when"] = "12/6（日）晚上前"
        w["headline"] = "沒有數字的標題"
        w["posts"]["ig"] = "內文 https://x.example.com #tag"
        errs, _ = mw.validate(w, self.g)
        joined = "\n".join(errs)
        for key in ("action.when 須為執行日＋1 天的 12/7（一）", "insights[1] 缺 advice", "缺 action.metric", "news[2] 缺 cause", "news[1].source 不在", "insights 須恰 2 則", "action.steps 須 1～3 步", "headline 須含具體數字",
                    "posts.ig 內文不要放網址", "posts.ig 內文不要放 hashtag"):
            self.assertIn(key, joined)

    def test_due_day_depends_on_run_day(self):
        # 週日出刊：完成期限＝執行日＋1 天（週一），期別接續週六的第 2 週；其他日子＋2 天
        self.assertEqual(mw.week_no(dt.date(2026, 12, 6)), 2)
        self.assertEqual(mw.week_no(dt.date(2026, 12, 27)), 5)
        self.assertEqual(mw.week_no(dt.date(2027, 1, 3)), 6)
        w = weekly()
        w["action"]["when"] = "12/8（二）晚上前"
        self.assertTrue(any("執行日＋1 天的 12/7（一）" in e for e in mw.validate(w, self.g)[0]))
        w["runDate"] = "20261207"
        self.assertTrue(any("執行日＋2 天的 12/9（三）" in e for e in mw.validate(w, self.g)[0]))

    def test_requires_three_days_of_dailies(self):
        g = mw.collect(self.root, dt.date(2026, 12, 13), self.noon)   # 12/6～12/12 只有 12/6 有日報
        errs, _ = mw.validate(weekly(), g)
        self.assertTrue(any("不足 3 天" in e for e in errs))

    def test_captions_and_draft_release(self):
        out = Path(self.tmp.name) / "week" / "20261206"
        errs, res = mw.write_outputs(weekly(), self.g, out, "t", cards=False)
        self.assertEqual(errs, [])
        fb = (out / "pilotone" / "fb.txt").read_text(encoding="utf-8")
        th = (out / "pilotone" / "threads.txt").read_text(encoding="utf-8")
        for t in (fb, th):
            self.assertIn("2026/12/06", t)
            for n in weekly()["news"]:
                self.assertIn(n["source"], t)
        self.assertLessEqual(len(th.strip()), 500)
        report = (out / "艾倫極光週報_20261206.md").read_text(encoding="utf-8")
        for key in ("Step 1｜蒐集新聞", "Step 2｜掌握重點", "背後原因：原因甲", "想問題（Step 3 啟發思維）**：想一", "找機會（Step 4 問題與機會）**：機會二",
                    "提建言（Step 5 建言）**：建言一", "Step 6｜行動方案", "**衡量指標**：做完一次", "Step 7｜追蹤與反思", "下週六回頭看"):
            self.assertIn(key, report)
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
