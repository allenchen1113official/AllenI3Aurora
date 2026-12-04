#!/usr/bin/env python3
"""艾倫極光月報：每月 1 日彙整上個月的艾倫極光日報、午報與週報 → PilotOne 送審包。

（需與 make_weekly.py、render_social_card.py 同資料夾，或位於 repo 的 scripts/monthly/。）

定位：日報＝今天發生什麼；週報＝單一主題 3 則＋啟發＋行動；月報＝五大主題月度趨勢＋
      本月週報回顧與行動覆盤＋艾倫月度啟發＋下月行動方案＋下月觀察重點。
主題沿用週報（make_weekly.THEMES）：理財／AI／智慧交通／智慧水務／UAV。

用法：
  1) python3 make_monthly.py collect --day-root DAY --noon-root NOON --week-root WEEK [--run-date YYYYMMDD]
     → 列出上個月（執行日所在月份的前一個月）各主題新聞、當月週報與統計數字
  2) 撰寫 monthly.json（欄位見 docs/MONTHLY_SOP.md）
  3) python3 make_monthly.py build monthly.json --day-root DAY --noon-root NOON --week-root WEEK --out MONTH/<YYYYMMDD> --draft
     → 驗證、三平台文案、莫蘭迪粉紅圖卡、月報 md；--draft 先不寫 manifest.json
  4) python3 make_monthly.py release MONTH/<YYYYMMDD>   → 寫入 pilotone/manifest.json（送審）

送審包：Drive newsletter/month/<執行日 YYYYMMDD>/pilotone/（PilotOne 主題 monthly）。
期別：2026 年 11 月號＝第 1 期（Allen 2026-12-04），之後每月 +1。
"""
import argparse
import calendar
import datetime as dt
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
for _p in (HERE, HERE.parent / "weekly"):
    if (_p / "make_weekly.py").exists():
        sys.path.insert(0, str(_p))
        break
else:
    sys.exit("找不到 make_weekly.py（需與本檔同資料夾，或在 scripts/weekly/）")
import make_weekly as mw  # noqa: E402

BRAND = "艾倫極光月報 ALLEN I³ AURORA"
TOPIC = "monthly"
THEMES = mw.THEMES
FIRST_MONTH = (2026, 11)   # 2026 年 11 月號＝第 1 期
MIN_DAYS = 15              # 當月有資料的天數少於此數不出月報
LIMITS = mw.LIMITS
MAXLEN = {"headline": 38, "trend.trend": 44, "trend.point": 70, "news.title": 44, "insight.title": 24,
          "insight.think": 100, "insight.opportunity": 100, "insight.advice": 100,
          "action.title": 30, "action.goal": 50, "action.step": 46, "action.owner": 16, "action.when": 20,
          "action.metric": 46, "action.review": 70, "watch.when": 12, "watch.what": 34, "review": 60, "weeklyNote": 60}
INSIGHT_PARTS = (("think", "想問題"), ("opportunity", "找機會"), ("advice", "提建言"))

# 莫蘭迪粉紅（Allen 2026-12-04 指定；日報莫蘭迪金、週報莫蘭迪亮橙）
PINK = {
    "bg": (250, 243, 242), "panel": (243, 227, 226), "border": (227, 203, 203), "rule": (235, 216, 215),
    "text1": (74, 50, 54), "text2": (106, 78, 82), "text3": (150, 124, 127), "accent": (178, 104, 114),
    "band": {"fill": (186, 120, 128), "stripe": (232, 190, 192), "title": (255, 251, 250),
             "kicker": (255, 238, 238), "meta": (255, 234, 234)},
    "brand_grad": ((182, 112, 122), (232, 182, 186)), "brand_mark": (255, 251, 250),
    "brand_text": (74, 50, 54), "brand_sub": (150, 124, 127),
}

clen, md, parse_ymd, norm_url = mw.clen, mw.md, mw.parse_ymd, mw.norm_url


# ---------- 日期 ----------
def month_window(run):
    """執行日所在月份的前一個月：回傳 (首日, 末日)。"""
    last = run.replace(day=1) - dt.timedelta(days=1)
    return last.replace(day=1), last


def month_no(first):
    return max(1, (first.year - FIRST_MONTH[0]) * 12 + first.month - FIRST_MONTH[1] + 1)


def month_end(run):
    return run.replace(day=calendar.monthrange(run.year, run.month)[1])


# ---------- 彙整 ----------
def collect(day_root, run, noon_root=None, week_root=None):
    first, last = month_window(run)
    items, unreadable, urls = [], [], set()
    days = {"日報": 0, "午報": 0}
    noon_from, have = "", set()
    d = first
    while d <= last:
        for kind, root, prefix, parser in (("日報", day_root, "艾倫極光日報", mw.parse_daily),
                                           ("午報", noon_root, "艾倫極光午報", mw.parse_noon)):
            p = mw.daily_path(root, d, prefix) if root else None
            if not p:
                continue
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
            except OSError as e:   # Drive 檔案尚未下載到本機（Resource deadlock avoided）
                unreadable.append(f"{p}（{e.strerror or e}）")
                continue
            days[kind] += 1
            have.add(d)
            if kind == "午報" and not noon_from:
                noon_from = md(d)
            got, _ = parser(text)
            for it in got:
                th = mw.theme_of(it["category"])
                if th:
                    items.append({"date": d.isoformat(), "from": kind, "theme": th, "title": it["title"],
                                  "text": it.get("text", ""), "sourceName": it.get("sourceName", ""),
                                  "source": it.get("source", ""), "urls": mw.URL_RE.findall(json.dumps(it, ensure_ascii=False))})
            urls.update(mw.URL_RE.findall(text))
        d += dt.timedelta(days=1)
    weeklies = []
    if week_root and Path(week_root).is_dir():
        lo, hi = first.strftime("%Y%m%d"), last.strftime("%Y%m%d")
        for f in sorted(Path(week_root).glob("[0-9]" * 8 + "/weekly.json")):
            if not lo <= f.parent.name <= hi:
                continue
            try:
                w = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                unreadable.append(f"{f}（{e}）")
                continue
            a = w.get("action") or {}
            weeklies.append({"runDate": f.parent.name, "no": mw.week_no(parse_ymd(f.parent.name)), "theme": w.get("theme", ""),
                             "headline": w.get("headline", ""), "insights": [i.get("title", "") for i in w.get("insights") or []],
                             "action": a.get("title", ""), "when": a.get("when", ""), "reviewPlan": a.get("review", "")})
    stats = {"dailyDays": days["日報"], "noonDays": days["午報"], "noonFrom": noon_from, "dataDays": len(have),
             "items": len(items), "weeklies": len(weeklies), "byTheme": {t: sum(1 for i in items if i["theme"] == t) for t in THEMES}}
    return {"runDate": run.strftime("%Y%m%d"), "month": first.strftime("%Y%m"), "monthStart": first.isoformat(),
            "monthEnd": last.isoformat(), "label": f"{first.year} 年 {first.month} 月號", "no": month_no(first),
            "range": f"{md(first)}–{md(last)}", "stats": stats, "items": items, "urls": sorted(urls),
            "weeklies": weeklies, "unreadable": unreadable}


# ---------- 驗證 ----------
def validate(m, g):
    errs = []

    def need(obj, key, name, limit=None):
        v = str((obj or {}).get(key) or "").strip()
        if not v:
            errs.append(f"缺 {name}")
        elif limit and clen(v) > MAXLEN[limit]:
            errs.append(f"{name} {clen(v)} 字 > {MAXLEN[limit]}")
        return v

    if str(m.get("runDate") or "") != g["runDate"]:
        errs.append(f"runDate 須為 {g['runDate']}")
    h = need(m, "headline", "headline", "headline")
    if h and not re.search(r"\d", h):
        errs.append("headline 必須含數字")

    by_url = {}
    for it in g["items"]:
        for u in it["urls"]:
            by_url.setdefault(norm_url(u), set()).add((it["theme"], it["date"]))
    all_urls = {norm_url(u) for u in g["urls"]}
    trends = m.get("trends") or []
    want = [t for t in THEMES if g["stats"]["byTheme"].get(t)]
    if [t.get("theme") for t in trends] != want:
        errs.append("trends 須依序涵蓋當月有新聞的主題：" + "／".join(want))
    for t in trends:
        th = t.get("theme")
        need(t, "trend", f"trends[{th}].trend", "trend.trend")
        need(t, "point", f"trends[{th}].point", "trend.point")
        news = t.get("news") or []
        if not 1 <= len(news) <= 2:
            errs.append(f"trends[{th}].news 須 1～2 則（目前 {len(news)}）")
        for n in news:
            ti = need(n, "title", f"trends[{th}].news.title", "news.title")
            need(n, "sourceName", f"trends[{th}]「{ti[:12]}」sourceName")
            hit = by_url.get(norm_url(n.get("source")), set())
            if not any(x == th for x, _ in hit):
                errs.append(f"trends[{th}]「{ti[:12]}…」的來源網址不在當月日報／午報的「{th}」段落")
            elif (th, str(n.get("date"))) not in hit:
                errs.append(f"trends[{th}]「{ti[:12]}…」date {n.get('date')} 與日報／午報日期不符")

    reviews = m.get("reviews") or {}
    runs = {w["runDate"] for w in g["weeklies"]}
    for k, v in reviews.items():
        if k not in runs:
            errs.append(f"reviews 的期別 {k} 不是當月週報（{'、'.join(sorted(runs)) or '無'}）")
        elif clen(v) > MAXLEN["review"]:
            errs.append(f"reviews[{k}] {clen(v)} 字 > {MAXLEN['review']}")
    if clen(m.get("weeklyNote")) > MAXLEN["weeklyNote"]:
        errs.append(f"weeklyNote {clen(m.get('weeklyNote'))} 字 > {MAXLEN['weeklyNote']}")

    ins = m.get("insight") or {}
    need(ins, "title", "insight.title", "insight.title")
    for k, _ in INSIGHT_PARTS:
        need(ins, k, f"insight.{k}", f"insight.{k}")
    if clen(ins.get("advice")) and "我建議" not in str(ins.get("advice")):
        errs.append("insight.advice 須以「我建議…」提出具體建言")

    a = m.get("action") or {}
    for k in ("title", "goal", "owner", "when", "metric", "review"):
        need(a, k, f"action.{k}", f"action.{k}")
    due = month_end(parse_ymd(g["runDate"]))
    if clen(a.get("when")) and not re.search(rf"(?<!\d){due.month}/{due.day}(?!\d)", str(a.get("when"))):
        errs.append(f"action.when 須為當月最後一天 {mw.mdw(due)}，例「{mw.mdw(due)}前」")
    steps = a.get("steps") or []
    if not 1 <= len(steps) <= 3:
        errs.append(f"action.steps 須 1～3 步（目前 {len(steps)}）")
    for i, s in enumerate(steps, 1):
        if clen(s) > MAXLEN["action.step"]:
            errs.append(f"action.steps[{i}] {clen(s)} 字 > {MAXLEN['action.step']}")
    if re.search(r"買進|賣出|加碼|減碼|目標價", json.dumps(a, ensure_ascii=False)):
        errs.append("action 不可含投資買賣建議")

    watch = m.get("watch") or []
    if not 1 <= len(watch) <= 3:
        errs.append(f"watch 須 1～3 則（目前 {len(watch)}）")
    for w in watch:
        wt = need(w, "what", "watch.what", "watch.what")
        need(w, "when", "watch.when", "watch.when")
        need(w, "sourceName", f"watch「{wt[:10]}」sourceName")
        if norm_url(w.get("source")) not in all_urls:
            errs.append(f"watch「{wt[:10]}…」的來源網址不在當月日報／午報中")

    posts = m.get("posts") or {}
    for k in ("fb", "ig", "threads"):
        b = str(posts.get(k) or "").strip()
        if not b:
            errs.append(f"posts.{k} 空白")
        if mw.URL_RE.search(b):
            errs.append(f"posts.{k} 內文不要放網址（程式會補來源連結）")
        if mw.hashtags_of(b):
            errs.append(f"posts.{k} 內文不要放 hashtag（程式會補）")
    bodies = [re.sub(r"\s+", "", str(posts.get(k) or "")) for k in ("fb", "ig", "threads")]
    if bodies[0] and len(set(bodies)) < 3:
        errs.append("三平台內文須各自撰寫，不可相同")
    tags = m.get("hashtags") or []
    if not 3 <= len(tags) <= 8:
        errs.append(f"hashtags 須 3～8 個（目前 {len(tags)}）")
    for t in tags:
        if not re.fullmatch(r"#[^\s#]+", str(t)):
            errs.append(f"hashtag 格式錯誤：{t}")
    if g["stats"]["dataDays"] < MIN_DAYS:
        errs.append(f"當月只有 {g['stats']['dataDays']} 天資料（少於 {MIN_DAYS} 天），不出月報")
    return errs


def weekly_rows(m, g):
    """當月週報回顧：內容取自各期 weekly.json；行動覆盤用 monthly.json 的 reviews[期別]，沒寫就列追蹤反思計畫。"""
    rev = m.get("reviews") or {}
    return [dict(w, review=str(rev.get(w["runDate"]) or "").strip() or ("待覆盤｜" + w["reviewPlan"] if w["reviewPlan"] else "待覆盤"))
            for w in g["weeklies"]]


# ---------- 文案 ----------
def build_captions(m, g, publish):
    slash = publish.strftime("%Y/%m/%d")
    title = f"艾倫極光月報 {g['label']}｜{m['headline'].strip()}"
    s = g["stats"]
    sub = f"{slash}｜第 {g['no']} 期｜彙整 {g['range']} 艾倫極光日報 {s['dailyDays']} 天、午報 {s['noonDays']} 天、週報 {s['weeklies']} 期"
    news = [(t["theme"], n) for t in m["trends"] for n in t["news"]]
    tags = []
    for t in ["#艾倫極光月報"] + [str(x) for x in m["hashtags"]] + ["#艾倫報報", "#AllenI3Aurora"]:
        if t not in tags:
            tags.append(t)
    src_full = "\n".join(f"・{th}｜{n['title']}（{n['sourceName']}）\n🔗 {n['source']}" for th, n in news)
    src_names = "、".join(dict.fromkeys(n["sourceName"] for _, n in news))
    disc = "※ 內容為資訊整理與個人觀點，非投資建議。"
    fb = "\n".join([title, sub, "", m["posts"]["fb"].strip(), "", "📰 本月新聞來源", src_full, "", disc, BRAND, " ".join(tags[:6])]) + "\n"
    ig = "\n".join([title, sub, "", m["posts"]["ig"].strip(), "", "📰 新聞來源", src_full, "", disc, BRAND, "", " ".join(tags)]) + "\n"
    th = "\n".join([f"艾倫極光月報 {g['label']} {slash}", "", m["posts"]["threads"].strip(), "",
                    f"來源：{src_names}", "非投資建議", BRAND, tags[0]]) + "\n"
    return {"fb": fb, "ig": ig, "threads": th}, {"title": title, "slash": slash, "tags": tags}


def check_captions(caps, slash):
    errs = [f"{k} 未含送審日 {slash}" for k, t in caps.items() if slash not in t]
    if len(caps["ig"].strip()) > LIMITS["ig"]:
        errs.append(f"ig {len(caps['ig'].strip())} 字元 > {LIMITS['ig']}：posts.ig 請縮短")
    if len(mw.hashtags_of(caps["ig"])) > LIMITS["igHashtags"]:
        errs.append(f"ig hashtag {len(mw.hashtags_of(caps['ig']))} > {LIMITS['igHashtags']}")
    n = len(caps["threads"].strip())
    if n > LIMITS["threads"]:
        errs.append(f"threads 整篇 {n} 字元 > {LIMITS['threads']}：posts.threads 請再刪 {n - LIMITS['threads']} 字以上")
    return errs


# ---------- 圖卡（沿用週報 Card／render_fit 與品牌鎖定；莫蘭迪粉紅） ----------
def render_cards(m, g, outdir):
    R = mw._renderer()
    saved = dict(mw.THEME)
    mw.THEME.update(PINK)
    try:
        return _render_cards(R, m, g, Path(outdir))
    finally:
        mw.THEME.clear()
        mw.THEME.update(saved)


def _render_cards(R, m, g, outdir):
    T, Card, fit = mw.THEME, mw.Card, mw.render_fit
    IG = (1080, 1350)
    meta = f"{g['label']}・第 {g['no']} 期・{g['range']}"
    note = "整理自艾倫極光日報、午報與週報｜個人觀點，非投資建議"
    s_, ym = g["stats"], g["month"]
    rows = weekly_rows(m, g)
    nxt = month_end(parse_ymd(g["runDate"])).month
    names = {}

    def name(k):
        names[k] = f"AuroraMonthly_{k}_{ym}.png"
        return outdir / names[k]

    def cover(s):
        c = Card(R, IG, "MONTHLY · 艾倫極光月報", meta, m["headline"], s=s)
        c.text(f"日報 {s_['dailyDays']} 天・午報 {s_['noonDays']} 天・週報 {s_['weeklies']} 期", "bold", 30, T["accent"], max_lines=2, after=18)
        for i, t in enumerate(m["trends"], 1):
            x, by = c.badge(str(i))
            c.text(t["theme"], "bold", 23, T["text3"], x=x, max_lines=1, after=2)
            c.text(t["trend"], "bold", 29, T["text1"], x=x, max_lines=3, gap=1.36)
            c.y = max(c.y, by) + c.g(18)
        c.rule(22)
        c.text(f"＋ 週報回顧・艾倫月度啟發・{nxt} 月行動方案", "bold", 27, T["text2"], max_lines=2, after=4)
        c.text(mw.SOP_FLOW, "bold", 24, T["accent"], max_lines=2, after=4)
        c.text("左滑看完整內容 →", "reg", 24, T["text3"], max_lines=1)
        return c

    def trends(idx):
        title = "、".join(m["trends"][i]["theme"] for i in idx) + f"：{int(ym[4:])} 月發生什麼"

        def build(s):
            c = Card(R, IG, f"月度趨勢 {idx[0] + 1}–{idx[-1] + 1} / {len(m['trends'])}", meta, title, 52, s=s)
            for k, i in enumerate(idx):
                t = m["trends"][i]
                x, by = c.badge(str(i + 1))
                c.text(t["theme"], "bold", 24, T["accent"], x=x, max_lines=1, after=2)
                c.text(t["trend"], "bold", 31, T["text1"], x=x, max_lines=3, gap=1.36, after=6)
                c.text(t["point"], "reg", 26, T["text2"], x=x, max_lines=4, after=6)
                for n in t["news"]:
                    c.text(f"・{n['title']}（{n['sourceName']}，{md(dt.date.fromisoformat(n['date']))}）", "reg", 22,
                           T["text3"], x=x, max_lines=3, gap=1.4)
                c.y = max(c.y, by) + c.g(12)
                if k < len(idx) - 1:
                    c.rule(22)
            return c
        return build

    def weekly(part, total, chunk):
        def build(s):
            kick = "週報回顧 · 行動覆盤" + (f" {part}/{total}" if total > 1 else "")
            c = Card(R, IG, kick, meta, "這個月的週報，我做到了嗎？", 54, s=s)
            for k, w in enumerate(chunk):
                d = parse_ymd(w["runDate"])
                x, by = c.badge(str(w["no"]))
                c.text(f"第 {w['no']} 週・{md(d)}・{w['theme']}", "bold", 24, T["accent"], x=x, max_lines=1, after=2)
                c.text(w["headline"], "bold", 29, T["text1"], x=x, max_lines=3, gap=1.36, after=6)
                if len(chunk) == 1 and w["insights"]:
                    c.text("艾倫啟發｜" + "；".join(w["insights"]), "reg", 25, T["text2"], x=x, max_lines=4, after=6)
                c.text(f"行動方案｜{w['action']}（期限 {w['when']}）", "reg", 25, T["text2"], x=x, max_lines=4, after=6)
                c.text("行動覆盤｜" + w["review"], "bold", 25, T["accent"], x=x, max_lines=5)
                c.y = max(c.y, by) + c.g(14)
                if k < len(chunk) - 1:
                    c.rule(20)
            if not chunk:
                c.text("本月沒有週報。", "reg", 28, T["text2"], max_lines=2)
            if m.get("weeklyNote") and part == total:
                c.rule(22)
                c.text(m["weeklyNote"], "reg", 23, T["text3"], max_lines=4)
            return c
        return build

    def insight(s):
        it = m["insight"]
        c = Card(R, IG, "艾倫月度啟發", meta, it["title"], 54, s=s)

        def block(key, label):
            c.y += c.g(24)
            c.text(label, "bold", 30, T["accent"], max_lines=1, after=8)
            c.text(it[key], "reg", 29, T["text1"], max_lines=9, gap=1.52)
            c.y += c.g(20)

        for n, (key, label) in enumerate(INSIGHT_PARTS):
            top = c.y
            block(key, label)
            bottom = c.y
            c.panel(top, bottom)
            c.y = top
            block(key, label)
            c.y = bottom + (c.g(24) if n < 2 else 0)
        return c

    def action(s):
        a = m["action"]
        c = Card(R, IG, f"做行動 · {nxt} 月 1 個行動方案", meta, a["title"], 52, s=s)
        c.text("目標｜" + a["goal"], "bold", 27, T["accent"], max_lines=3, after=14)
        for i, st in enumerate(a["steps"], 1):
            x, by = c.badge(str(i))
            c.y += c.g(4)
            c.text(st, "reg", 27, T["text1"], x=x, max_lines=4, gap=1.42)
            c.y = max(c.y, by) + c.g(14)
        c.rule(18)
        for label, key in (("負責人", "owner"), ("完成期限", "when"), ("衡量指標", "metric"), ("追蹤反思", "review")):
            c.text(f"{label}｜{a[key]}", "bold" if key == "when" else "reg", 25, T["text2"], max_lines=3, after=6)
        c.rule(18)
        c.text("下月觀察", "bold", 25, T["accent"], max_lines=1, after=4)
        for w in m["watch"]:
            c.text(f"・{w['when']}｜{w['what']}", "reg", 24, T["text2"], max_lines=2, gap=1.4)
        return c

    def fb(s):
        c = Card(R, (1200, 630), "MONTHLY · 艾倫極光月報", meta, m["headline"], s=s)
        c.text("　".join(f"{i}. {t['theme']}" for i, t in enumerate(m["trends"], 1)), "bold", 27, T["text1"], max_lines=2, after=10)
        c.text(m["insight"]["title"], "bold", 25, T["accent"], max_lines=2)
        return c

    order = []
    fit(cover, note, name("Cover"))
    n = len(m["trends"])
    split = [list(range(0, min(3, n)))] + ([list(range(3, n))] if n > 3 else [])
    for k, idx in enumerate(split, 1):
        fit(trends(idx), note, name(f"Trends{k}"))
        order.append(f"Trends{k}")
    chunks = [rows[i:i + 3] for i in range(0, len(rows), 3)] or [[]]
    for k, ch in enumerate(chunks, 1):
        key = "Weekly" if len(chunks) == 1 else f"Weekly{k}"
        fit(weekly(k, len(chunks), ch), note, name(key))
        order.append(key)
    fit(insight, note, name("Insight"))
    fit(action, note, name("Action"))
    order += ["Insight", "Action"]
    fit(fb, f"五大主題月度趨勢 ＋ 週報回顧・月度啟發・{nxt} 月行動", name("FB"))
    return names, order


# ---------- 輸出 ----------
def write_outputs(m, g, outdir, produced_by, cards=True, draft=False):
    publish = parse_ymd(g["runDate"])
    outdir = Path(outdir)
    pk = outdir / "pilotone"
    pk.mkdir(parents=True, exist_ok=True)
    caps, info = build_captions(m, g, publish)
    errs = check_captions(caps, info["slash"])
    if errs:
        return errs, None
    names, order = render_cards(m, g, pk) if cards else ({}, [])
    for k, fn in (("fb", "fb.txt"), ("ig", "ig.txt"), ("threads", "threads.txt")):
        (pk / fn).write_text(caps[k], encoding="utf-8")
    s, ym, rows = g["stats"], g["month"], weekly_rows(m, g)

    L = [f"# 艾倫極光月報 ALLEN I³ AURORA｜{g['label']}（第 {g['no']} 期）", "",
         f"**{publish.isoformat()} 出刊｜彙整 {g['range']}：日報 {s['dailyDays']} 天、午報 {s['noonDays']} 天"
         + (f"（{s['noonFrom']} 起）" if s["noonFrom"] and s["noonDays"] < s["dailyDays"] else "") + f"、週報 {s['weeklies']} 期｜五大主題共 {s['items']} 則新聞**", "",
         f"## {m['headline']}", "", f"> 新聞啟發思維與行動轉化 SOP：{mw.SOP_FLOW}", "", "## 一、五大主題月度趨勢", ""]
    for i, t in enumerate(m["trends"], 1):
        L += [f"### {i}. {t['theme']}｜{t['trend']}", "", t["point"], ""]
        L += [f"- {n['title']}（[{n['sourceName']}]({n['source']})，{md(dt.date.fromisoformat(n['date']))}）" for n in t["news"]] + [""]
    L += ["## 二、本月週報回顧與行動覆盤", ""]
    for w in rows:
        L += [f"### 第 {w['no']} 週（{md(parse_ymd(w['runDate']))}）｜{w['theme']}", "", f"- 標題：{w['headline']}",
              f"- 艾倫啟發：{'；'.join(w['insights'])}", f"- 行動方案：{w['action']}（期限 {w['when']}）", f"- 行動覆盤：{w['review']}", ""]
    if not rows:
        L += ["本月沒有週報。", ""]
    if m.get("weeklyNote"):
        L += [f"> {m['weeklyNote']}", ""]
    ins, a = m["insight"], m["action"]
    L += ["## 三、艾倫月度啟發", "", f"### {ins['title']}", ""] + [f"- **{label}**：{ins[k]}" for k, label in INSIGHT_PARTS]
    L += ["", "## 四、下月行動方案", "", f"### {a['title']}", "", f"- **目標**：{a['goal']}", "- **執行步驟**："]
    L += [f"  {i}. {st}" for i, st in enumerate(a["steps"], 1)]
    L += [f"- **負責人**：{a['owner']}", f"- **完成期限**：{a['when']}", f"- **衡量指標**：{a['metric']}", f"- **追蹤反思**：{a['review']}", "",
          "## 五、下月觀察重點", ""]
    L += [f"- {w['when']}｜{w['what']}（[{w['sourceName']}]({w['source']})）" for w in m["watch"]]
    L += ["", "---", "整理自艾倫極光日報、午報與週報｜個人觀點，非投資建議。", "艾倫極光報報 ALLEN I³ AURORA"]
    (outdir / f"艾倫極光月報_{ym}.md").write_text("\n".join(L) + "\n", encoding="utf-8")

    sp = [f"# 艾倫極光月報 社群文案｜{g['label']}", "", f"彙整 {g['range']}。三平台文案各自撰寫；圖卡在 pilotone/。", ""]
    for label, k in (("Facebook", "fb"), ("Instagram", "ig"), ("Threads", "threads")):
        sp += [f"## {label}（{len(caps[k].strip())} 字元）", "", caps[k].rstrip(), "", "---", ""]
    sp += ["## 來源網址", ""] + [f"- [{t['theme']}｜{n['sourceName']}｜{n['title']}]({n['source']})" for t in m["trends"] for n in t["news"]]
    sp += [f"- [下月觀察｜{w['sourceName']}｜{w['what']}]({w['source']})" for w in m["watch"]] + [""]
    (outdir / f"SocialPost_AuroraMonthly_{ym}.md").write_text("\n".join(sp), encoding="utf-8")

    now = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%S+08:00")
    if cards:
        ig_imgs = [names[k] for k in ["Cover"] + order]
        site = {"no": g["no"], "month": ym, "label": g["label"], "runDate": g["runDate"], "date": publish.isoformat(),
                "range": g["range"], "monthStart": g["monthStart"], "monthEnd": g["monthEnd"], "headline": m["headline"],
                "stats": s, "trends": m["trends"], "weeklies": rows, "weeklyNote": m.get("weeklyNote", ""),
                "insight": ins, "action": a, "watch": m["watch"], "hashtags": info["tags"], "cards": ig_imgs, "fbCard": names["FB"]}
        manifest = {"version": 1, "topic": TOPIC, "date": publish.isoformat(), "title": info["title"], "autoPublish": False,
                    "verified": True, "site": site,
                    "platforms": {"fb": {"caption": "fb.txt", "images": [names["FB"]] + [names[k] for k in order]},
                                  "ig": {"caption": "ig.txt", "images": ig_imgs},
                                  "threads": {"caption": "threads.txt", "images": [names["Cover"]]}},
                    "producedBy": produced_by, "producedAt": now}
        # manifest 最後寫（Drive 橋接以它判斷送審包是否完成）；--draft 先存在送審包外，release 才搬進去
        (outdir / "manifest.draft.json" if draft else pk / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (outdir / "monthly.json").write_text(json.dumps(m, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return [], {"captions": {k: len(v.strip()) for k, v in caps.items()}, "cards": list(names.values()),
                "title": info["title"], "package": str(pk), "draft": bool(draft)}


def print_digest(g):
    s = g["stats"]
    print(f"月報 {g['label']}（第 {g['no']} 期）｜區間 {g['range']}｜日報 {s['dailyDays']} 天、午報 {s['noonDays']} 天"
          f"（{s['noonFrom'] or '無'} 起）、有資料 {s['dataDays']} 天｜五大主題 {s['items']} 則｜週報 {s['weeklies']} 期")
    if g["unreadable"]:
        print("讀不到的檔案（先用 device_stage_files 帶一次再重跑）：\n  " + "\n  ".join(g["unreadable"]))
    print("各主題則數：" + "、".join(f"{t} {s['byTheme'][t]}" for t in THEMES))
    for w in g["weeklies"]:
        print(f"週報 第 {w['no']} 週 {w['runDate']}｜{w['theme']}｜{w['headline']}｜啟發：{'；'.join(w['insights'])}"
              f"｜行動：{w['action']}（{w['when']}）｜追蹤：{w['reviewPlan']}")
    for t in THEMES:
        rows = [i for i in g["items"] if i["theme"] == t]
        print(f"\n===== 主題：{t}（{len(rows)} 則）")
        for i in rows:
            print(f"- {i['date']}｜{i['title']}｜{i['text'][:160]}｜{i['sourceName']} {i['source']}")


def main(argv=None):
    ap = argparse.ArgumentParser(description="艾倫極光月報")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for nm in ("collect", "build"):
        p = sub.add_parser(nm)
        if nm == "build":
            p.add_argument("monthly")
            p.add_argument("--out", required=True)
            p.add_argument("--produced-by", default="艾倫極光月報排程")
            p.add_argument("--no-cards", action="store_true")
            p.add_argument("--draft", action="store_true")
        p.add_argument("--day-root", required=True)
        p.add_argument("--noon-root")
        p.add_argument("--week-root")
        p.add_argument("--run-date")
    r = sub.add_parser("release")
    r.add_argument("out")
    a = ap.parse_args(argv)

    if a.cmd == "release":
        errs = mw.release(a.out)
        print(("失敗：\n- " + "\n- ".join(errs)) if errs else f"OK 已送審 {Path(a.out) / 'pilotone' / 'manifest.json'}")
        return 1 if errs else 0
    if a.cmd == "collect":
        g = collect(a.day_root, parse_ymd(a.run_date) if a.run_date else mw.taipei_today(), a.noon_root, a.week_root)
        print_digest(g)
        return 0
    m = json.loads(Path(a.monthly).read_text(encoding="utf-8"))
    run = parse_ymd(a.run_date or m.get("runDate") or mw.taipei_today().strftime("%Y%m%d"))
    g = collect(a.day_root, run, a.noon_root, a.week_root)
    errs = validate(m, g)
    if not errs:
        errs, info = write_outputs(m, g, a.out, a.produced_by, cards=not a.no_cards, draft=a.draft)
    if errs:
        print("驗證失敗：\n- " + "\n- ".join(errs))
        return 1
    print(f"OK {info['title']}\n文案字元：{info['captions']}\n圖卡：{'、'.join(info['cards'])}\n"
          + ("草稿完成（尚未送審）：檢查後執行 release" if info["draft"] else f"已送審 {info['package']}"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
