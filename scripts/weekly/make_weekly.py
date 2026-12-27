#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""艾倫極光週報：日報彙整 → 驗證 → 三平台文案 → 品牌圖卡 → PilotOne 送審包。

每週日 08:00（台北）由 Claude 排程執行（2026-12-05 起由週六改為週日）；本檔照抄執行、不要重新設計。
引擎同時放在 repo scripts/weekly/ 與 Drive AllenI3Aurora/newsletter/week/_engine/
（需與 render_social_card.py 同資料夾，或位於 repo 的 scripts/podcast/）。

用法
  1) 彙整日報＋午報（列出上週日～週六共 7 天每則新聞，依五大主題分組，供挑選同一主題最重要 3 則）：
     python3 make_weekly.py collect --day-root <newsletter/day> [--noon-root <newsletter/noon>]
        [--week-root <newsletter/week>] [--run-date YYYYMMDD] [--out digest.json]
     主題（THEMES）：理財（午報「財經」）、AI（午報）、智慧交通（午報 ITS）、智慧水務（午報 智慧水資源）、UAV（日報 無人機系統）
  2) 產出（weekly.json 由撰稿者依 digest 撰寫，格式見下）：
     python3 make_weekly.py build weekly.json --day-root <newsletter/day> [--noon-root <newsletter/noon>]
        --out <newsletter/week/YYYYMMDD> [--produced-by trig_xxx] [--draft] [--no-cards] [--publish-date YYYYMMDD]
     期別：11/28＝第 1 週，之後每週 +1（week_no）。--publish-date＝補發（PilotOne 只收今天與昨天的日期）。
     --draft：先不寫 pilotone/manifest.json（Drive 橋接看到 manifest 才會送審），目視檢查圖卡後再：
  3) python3 make_weekly.py release <newsletter/week/YYYYMMDD>     # 寫入 manifest.json，正式送審

weekly.json
  {
    "runDate": "20261206",                      # 執行日，週日（台北）；收錄 11/29（日）–12/5（六）
    "theme": "AI",                              # 本週主題：理財／AI／智慧交通／智慧水務／UAV 擇一；3 則新聞都必須屬於這個主題
    "headline": "3 則本週必讀＋2 個大叔啟發：……",   # 依下標準則，≤ 38 字，須含數字
    "news": [                                   # 恰 3 則同主題，依重要性排序；source 必須是該週日報／午報「該主題」段落出現過的網址
      {"category": "無人機系統", "title": "…", "why": "為什麼重要（1～2 句）",
       "date": "2026-11-30", "sourceName": "DroneLife", "source": "https://…"}
    ],
    # 啟發與行動依「新聞啟發思維與行動轉化 SOP」七步驟：看新聞 → 想問題 → 找機會 → 提建言 → 做行動
    #   Step1 蒐集新聞＝news；Step2 掌握重點＝news[].why（說什麼、改變什麼）＋news[].cause（背後原因）
    "insights": [                               # 恰 2 則「艾倫啟發」（中年大叔艾倫第一人稱）
      {"title": "…",
       "think": "…",                            # Step3 啟發思維：為什麼會發生、對未來的影響、如果我是決策者會怎麼做
       "opportunity": "…",                      # Step4 問題與機會：連結自己的工作與生活——可改善的問題、值得掌握的機會、要提前預防的風險
       "advice": "…"}                           # Step5 建言：建議改善什麼、為什麼、預期效益
    ],
    "action": {"title": "…",                    # Step6 行動方案（恰 1 個）
               "goal": "…",                     #   明確目標
               "steps": ["…", "…"],             #   執行步驟 1～3 步
               "owner": "你自己",                #   負責人
               "when": "12/7（一）晚上前",        #   完成期限＝週日發布 → 週一（執行日＋1 天）；非週日執行＝執行日＋2 天；須含該日期 M/D
               "metric": "…",                   #   衡量指標
               "review": "…"},                  # Step7 追蹤與反思：何時回頭檢視、問自己什麼
    "posts": {"fb": "…", "ig": "…", "threads": "…"},   # 三平台各自撰寫的內文；不放網址、品牌列、hashtag（程式會補）
    "hashtags": ["#智慧家庭", "#無人機"]              # 3～8 個；程式另補 #艾倫極光週報 #艾倫報報
  }
"""
import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BRAND = "艾倫極光週報 ALLEN I³ AURORA"
TOPIC = "weekly"
WD = "一二三四五六日"
LIMITS = {"ig": 2200, "threads": 500, "igHashtags": 30}
MAXLEN = {"headline": 38, "news.title": 44, "news.why": 96, "news.cause": 60, "insight.title": 24,
          "insight.think": 100, "insight.opportunity": 100, "insight.advice": 100,
          "action.title": 30, "action.goal": 50, "action.step": 46, "action.owner": 16, "action.when": 20,
          "action.metric": 46, "action.review": 70}
FIRST_ISSUE = dt.date(2026, 11, 28)   # 第 1 週（Allen 2026-12-02 指定：11/28 為第 1 週，之後每 7 天 +1）


def week_no(run):
    return max(1, (run - FIRST_ISSUE).days // 7 + 1)


SOP_FLOW = "看新聞 → 想問題 → 找機會 → 提建言 → 做行動"
INSIGHT_PARTS = (("think", "想問題", "Step 3 啟發思維"), ("opportunity", "找機會", "Step 4 問題與機會"), ("advice", "提建言", "Step 5 建言"))
THEMES = ["理財", "AI", "智慧交通", "智慧水務", "UAV"]
THEME_RULES = [("理財", ("財經", "理財")), ("智慧交通", ("ITS", "運輸", "交通")), ("智慧水務", ("水資源", "水務", "智慧水")),
               ("UAV", ("無人機", "UAV")), ("AI", ("AI",))]


def theme_of(category):
    """日報／午報的分類名稱 → 五大主題；其餘分類（農業、智慧家庭、旅行、攝影…）回傳空字串。"""
    c = str(category or "")
    for theme, keys in THEME_RULES:
        if any(k in c for k in keys):
            return theme
    return ""


URL_RE = re.compile(r"https?://[^\s)\]>\"'）」]+")
EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF\U00002600-\U000027BF\U0001F1E6-\U0001F1FF️‍]")


# ---------- 日期 ----------
def taipei_today():
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).date()


def parse_ymd(s):
    s = re.sub(r"\D", "", str(s))
    return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def week_window(run):
    """回傳 (週日, 週六)：執行日之前（不含當天）最近的週六，與它前 6 天的週日，共 7 天。
    例：2026-12-27（日）執行 → 12/20（日）–12/26（六）。"""
    sat = run - dt.timedelta(days=1)
    while sat.weekday() != 5:
        sat -= dt.timedelta(days=1)
    return sat - dt.timedelta(days=6), sat


def md(d):
    return f"{d.month}/{d.day}"


def mdw(d):
    return f"{d.month}/{d.day}（{WD[d.weekday()]}）"


# ---------- 讀日報 ----------
def daily_path(day_root, d, prefix="艾倫極光日報"):
    ymd = d.strftime("%Y%m%d")
    folder = Path(day_root) / ymd
    hits = sorted(folder.glob(f"{prefix}_*.md"))
    return hits[0] if hits else None


def parse_noon(text):
    """解析午報 md：## 分類 → **標題** → 內文 → `來源：[名稱](網址)`。回傳 (items, focus)。"""
    items, focus, cat, cur = [], [], "", None

    def push():
        nonlocal cur
        if cur and cur["title"] and cur["source"]:
            cur["text"] = " ".join(cur["text"]).strip()
            items.append(cur)
        cur = None

    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("## "):
            push()
            cat = EMOJI_RE.sub("", line[3:]).strip()
            continue
        if "重點" in cat:
            if re.match(r"\d+[.、]", line):
                focus.append(re.sub(r"^\d+[.、]\s*", "", line))
            continue
        m = re.fullmatch(r"\*\*(.+?)\*\*", line)
        if m:
            push()
            cur = {"category": cat, "title": m.group(1).strip(), "text": [], "sourceName": "", "source": ""}
            continue
        if cur is None or not line:
            continue
        m = re.search(r"來源[:：]\s*\[(.+?)\]\((https?://[^)\s]+)\)", line)
        if m:
            if not cur["source"]:
                cur["sourceName"], cur["source"] = m.group(1).strip(), m.group(2).strip()
        else:
            cur["text"].append(line.strip("`"))
    push()
    return items, " ".join(focus)


def parse_daily(text):
    """解析日報 md：## 分類 → ### 標題 → 內文 → [來源：名稱](網址)。回傳 (items, focus)。"""
    items, focus, cat, cur = [], "", "", None

    def push():
        nonlocal cur
        if cur and cur["title"]:
            cur["text"] = " ".join(cur["text"]).strip()
            items.append(cur)
        cur = None

    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("## "):
            push()
            cat = EMOJI_RE.sub("", line[3:]).strip()
            continue
        if line.startswith("### "):
            push()
            cur = {"category": cat, "title": line[4:].strip(), "text": [], "sourceName": "", "source": ""}
            continue
        if line.startswith(">") and "重點" in cat:
            focus = (focus + " " + line.lstrip("> ").strip()).strip()
            continue
        if cur is None or not line:
            continue
        m = re.match(r"\[來源[:：]\s*(.+?)\]\((https?://[^)\s]+)\)", line)
        if m:
            if not cur["source"]:
                cur["sourceName"], cur["source"] = m.group(1).strip(), m.group(2).strip()
        else:
            cur["text"].append(line)
    push()
    return [i for i in items if "重點" not in i["category"]], focus


def collect(day_root, run, noon_root=None, week_root=None):
    sun, sat = week_window(run)
    days, missing, unreadable = [], [], []
    d = sun
    while d <= sat:
        day = {"date": d.isoformat(), "label": mdw(d), "files": [], "focus": [], "items": [], "urls": []}
        for kind, root, prefix, parser in (("日報", day_root, "艾倫極光日報", parse_daily), ("午報", noon_root, "艾倫極光午報", parse_noon)):
            p = daily_path(root, d, prefix) if root else None
            if not p:
                continue
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
            except OSError as e:   # Drive 檔案尚未下載到本機（Resource deadlock avoided）
                unreadable.append(f"{p}（{e.strerror or e}）")
                continue
            items, focus = parser(text)
            for it in items:
                it["from"], it["theme"] = kind, theme_of(it["category"])
            day["files"].append(p.name)
            day["items"] += items
            if focus:
                day["focus"].append(f"{kind}：{focus}")
            day["urls"] += URL_RE.findall(text)
        day["urls"] = sorted(set(day["urls"]))
        if day["files"]:
            days.append(day)
        else:
            missing.append(d.isoformat())
        d += dt.timedelta(days=1)
    recent = []
    if week_root and Path(week_root).is_dir():   # 近幾期用過的主題（挑主題時避免連續重複）
        for f in sorted(Path(week_root).glob("[0-9]" * 8 + "/weekly.json"), reverse=True):
            if f.parent.name >= run.strftime("%Y%m%d"):
                continue
            try:
                recent.append({"runDate": f.parent.name, "theme": json.loads(f.read_text(encoding="utf-8")).get("theme", "")})
            except (OSError, ValueError):
                pass
            if len(recent) >= 5:
                break
    return {"runDate": run.strftime("%Y%m%d"), "weekStart": sun.isoformat(), "weekEnd": sat.isoformat(),
            "range": f"{mdw(sun)}–{mdw(sat)}", "days": days, "missing": missing, "unreadable": unreadable,
            "recentThemes": recent}


# ---------- 驗證 ----------
def clen(s):
    return len(str(s or "").strip())


def hashtags_of(t):
    return re.findall(r"(?:^|\s)(#[^\s#]+)", t)


def norm_url(u):
    return str(u or "").strip().rstrip("/").lower()


def validate(w, digest):
    errs, warns = [], []
    sun, sat = dt.date.fromisoformat(digest["weekStart"]), dt.date.fromisoformat(digest["weekEnd"])
    known, themed = {}, {}
    for day in digest["days"]:
        for u in day["urls"]:
            known.setdefault(norm_url(u), day["date"])
        for it in day["items"]:
            if it.get("theme"):
                themed.setdefault(norm_url(it["source"]), set()).add(it["theme"])
    if digest.get("unreadable"):
        errs.append("有檔案讀不到（Drive 尚未下載到本機，先用 device_stage_files 帶一次再重跑）：" + "；".join(digest["unreadable"]))
    if len(digest["days"]) < 3:
        errs.append(f"該週只有 {len(digest['days'])} 天日報／午報（缺 {', '.join(digest['missing'])}），不足 3 天不出週報")
    theme = str(w.get("theme") or "").strip()
    if theme not in THEMES:
        errs.append(f"theme 須為 {'／'.join(THEMES)} 其中之一（目前「{theme}」）")

    h = str(w.get("headline") or "").strip()
    if not h:
        errs.append("缺 headline")
    elif clen(h) > MAXLEN["headline"]:
        errs.append(f"headline {clen(h)} 字 > {MAXLEN['headline']}")
    elif not re.search(r"\d", h):
        errs.append("headline 須含具體數字（下標準則）")

    news = w.get("news") or []
    if len(news) != 3:
        errs.append(f"news 須恰 3 則（目前 {len(news)}）")
    seen = set()
    for i, n in enumerate(news, 1):
        for k in ("title", "why", "cause", "sourceName", "source", "date"):
            if not str(n.get(k) or "").strip():
                errs.append(f"news[{i}] 缺 {k}")
        if clen(n.get("title")) > MAXLEN["news.title"]:
            errs.append(f"news[{i}].title {clen(n.get('title'))} 字 > {MAXLEN['news.title']}")
        if clen(n.get("cause")) > MAXLEN["news.cause"]:
            errs.append(f"news[{i}].cause {clen(n.get('cause'))} 字 > {MAXLEN['news.cause']}")
        if clen(n.get("why")) > MAXLEN["news.why"]:
            errs.append(f"news[{i}].why {clen(n.get('why'))} 字 > {MAXLEN['news.why']}")
        u = norm_url(n.get("source"))
        if u:
            if not u.startswith("https://") and not u.startswith("http://"):
                errs.append(f"news[{i}].source 不是網址")
            elif u not in known:
                errs.append(f"news[{i}].source 不在 {digest['range']} 的日報／午報裡（只能選出現過的新聞）：{n.get('source')}")
            elif theme in THEMES and theme not in themed.get(u, set()):
                errs.append(f"news[{i}] 不屬於主題「{theme}」（3 則新聞必須同一主題；此網址所在段落：{'、'.join(sorted(themed.get(u, set()))) or '非五大主題'}）")
            if u in seen:
                errs.append(f"news[{i}].source 與其他則重複")
            seen.add(u)
        try:
            nd = dt.date.fromisoformat(str(n.get("date")))
            if not (sun <= nd <= sat):
                errs.append(f"news[{i}].date {nd} 不在 {sun}～{sat}（填該則所在日報／午報的日期）")
        except ValueError:
            errs.append(f"news[{i}].date 格式須為 YYYY-MM-DD")

    ins = w.get("insights") or []
    if len(ins) != 2:
        errs.append(f"insights 須恰 2 則（目前 {len(ins)}）")
    for i, s in enumerate(ins, 1):
        for k in ("title", "think", "opportunity", "advice"):
            if not clen(s.get(k)):
                errs.append(f"insights[{i}] 缺 {k}")
            elif clen(s.get(k)) > MAXLEN[f"insight.{k}"]:
                errs.append(f"insights[{i}].{k} {clen(s.get(k))} 字 > {MAXLEN[f'insight.{k}']}")

    a = w.get("action") or {}
    steps = a.get("steps") or []
    for k in ("title", "goal", "owner", "when", "metric", "review"):
        if not clen(a.get(k)):
            errs.append(f"缺 action.{k}")
        elif clen(a.get(k)) > MAXLEN[f"action.{k}"]:
            errs.append(f"action.{k} {clen(a.get(k))} 字 > {MAXLEN[f'action.{k}']}")
    run_d = parse_ymd(w["runDate"]) if re.fullmatch(r"\d{8}", str(w.get("runDate") or "")) else None
    due_days = 1 if run_d and run_d.weekday() == 6 else 2   # 週日發布 → 週一（＋1 天）；其他日子（含舊制週六）＋2 天
    due = run_d + dt.timedelta(days=due_days) if run_d else None
    if due and clen(a.get("when")) and not re.search(rf"(?<!\d){due.month}/{due.day}(?!\d)", str(a.get("when"))):
        errs.append(f"action.when 須為執行日＋{due_days} 天的 {mdw(due)}，例「{mdw(due)}晚上前」")
    if not 1 <= len(steps) <= 3:
        errs.append(f"action.steps 須 1～3 步（目前 {len(steps)}）")
    for i, s in enumerate(steps, 1):
        if clen(s) > MAXLEN["action.step"]:
            errs.append(f"action.steps[{i}] {clen(s)} 字 > {MAXLEN['action.step']}")

    posts = w.get("posts") or {}
    for k in ("fb", "ig", "threads"):
        b = str(posts.get(k) or "").strip()
        if not b:
            errs.append(f"posts.{k} 空白")
        if URL_RE.search(b):
            errs.append(f"posts.{k} 內文不要放網址（程式會補來源連結）")
        if hashtags_of(b):
            errs.append(f"posts.{k} 內文不要放 hashtag（程式會補）")
    bodies = [re.sub(r"\s+", "", str(posts.get(k) or "")) for k in ("fb", "ig", "threads")]
    if bodies[0] and (bodies[0] == bodies[1] or bodies[1] == bodies[2] or bodies[0] == bodies[2]):
        errs.append("三平台內文須各自撰寫，不可相同")
    tags = w.get("hashtags") or []
    if not 3 <= len(tags) <= 8:
        errs.append(f"hashtags 須 3～8 個（目前 {len(tags)}）")
    for t in tags:
        if not re.fullmatch(r"#[^\s#]+", str(t)):
            errs.append(f"hashtag 格式錯誤：{t}")
    return errs, warns


# ---------- 文案 ----------
def build_captions(w, digest, publish=None):
    run = parse_ymd(w["runDate"])
    slash = run.strftime("%Y/%m/%d")
    rng = digest["range"]
    no = week_no(run)
    head = f"艾倫極光週報 第 {no} 週｜{w['headline'].strip()}"
    late = f"・{publish.strftime('%Y/%m/%d')} 補發" if publish and publish != run else ""   # 補發：PilotOne 以發布日建檔，文案須含該日期
    sub = f"{slash}（週{WD[run.weekday()]}）{late}｜本週主題：{w['theme']}｜精選自 {rng} 艾倫極光日報"
    news = w["news"]
    tags = []
    for t in ["#艾倫極光週報", "#" + w["theme"]] + [str(x) for x in w["hashtags"]] + ["#艾倫報報", "#AllenI3Aurora"]:
        if t not in tags:
            tags.append(t)
    src_full = "\n".join(f"{i}. {n['title']}（{n['sourceName']}）\n🔗 {n['source']}" for i, n in enumerate(news, 1))
    # Threads 上限 500 字元：過長的網址（>120）改列來源名稱，完整網址見 FB／IG 與 SocialPost md
    src_short = "\n".join(f"🔗 {n['source']}" if len(n["source"]) <= 120 else f"🔗 來源：{n['sourceName']}" for n in news)
    disc = ["※ 內容為資訊整理與個人觀點，非投資建議。"] if w["theme"] == "理財" else []

    fb = "\n".join([head, sub, "", w["posts"]["fb"].strip(), "", "📰 本週 3 則新聞來源", src_full, ""] + disc +
                   [BRAND, " ".join(tags[:6])]) + "\n"
    ig = "\n".join([head, sub, "", w["posts"]["ig"].strip(), "", "📰 新聞來源", src_full, ""] + disc +
                   [BRAND, "", " ".join(tags)]) + "\n"
    th_head = f"艾倫極光週報 第 {no} 週 {slash}{late}｜{w['theme']}"
    th = "\n".join([th_head, "", w["posts"]["threads"].strip(), "", src_short, ""] +
                   (["非投資建議"] if disc else []) + [BRAND, tags[0]]) + "\n"
    return {"fb": fb, "ig": ig, "threads": th}, {"title": head, "slash": (publish or run).strftime("%Y/%m/%d"), "tags": tags, "no": no}


def check_captions(caps, slash):
    errs = []
    for k, t in caps.items():
        if slash not in t:
            errs.append(f"{k} 未含執行日 {slash}")
    if len(caps["ig"].strip()) > LIMITS["ig"]:
        errs.append(f"ig {len(caps['ig'].strip())} 字元 > {LIMITS['ig']}")
    if len(hashtags_of(caps["ig"])) > LIMITS["igHashtags"]:
        errs.append(f"ig hashtag {len(hashtags_of(caps['ig']))} > {LIMITS['igHashtags']}")
    n = len(caps["threads"].strip())
    if n > LIMITS["threads"]:
        errs.append(f"threads 整篇 {n} 字元 > {LIMITS['threads']}（含程式補的標題、3 個來源網址與品牌列）：posts.threads 請再刪 {n - LIMITS['threads']} 字以上")
    return errs


# ---------- 圖卡（Pillow；莫蘭迪亮橙） ----------
THEME = {
    "bg": (251, 244, 235), "panel": (247, 230, 212), "border": (234, 206, 180), "rule": (238, 218, 198),
    "text1": (72, 48, 34), "text2": (104, 76, 60), "text3": (150, 124, 108), "accent": (208, 110, 60),
    "band": {"fill": (212, 122, 74), "stripe": (243, 186, 138), "title": (255, 251, 245),
             "kicker": (255, 240, 224), "meta": (255, 236, 218)},
    "brand_grad": ((212, 118, 68), (243, 180, 130)), "brand_mark": (255, 251, 245),
    "brand_text": (72, 48, 34), "brand_sub": (150, 124, 108),
}


def _renderer():
    for p in (HERE, HERE.parent / "podcast"):
        if (p / "render_social_card.py").exists():
            sys.path.insert(0, str(p))
            import render_social_card as r  # noqa: E402
            return r
    sys.exit("找不到 render_social_card.py（需與本檔同資料夾，或在 scripts/podcast/）")


def plain(s):
    return re.sub(r"\s+", " ", EMOJI_RE.sub("", str(s or ""))).strip()


class Overflow(Exception):
    pass


class Card:
    """頁首帶＋內文＋右下品牌鎖定。s＝內文縮放倍率（render_fit 會挑能塞滿版面的最大值）。"""

    def __init__(self, R, size, kicker, meta, title, title_size=None, s=1.0):
        from PIL import Image, ImageDraw
        self.R, self.W, self.H, self.s = R, size[0], size[1], s
        self.tall = self.H > 800
        self.M = 72 if self.tall else 56
        self.img = Image.new("RGB", size, THEME["bg"])
        self.d = ImageDraw.Draw(self.img)
        b = THEME["band"]
        ks = 26 if self.tall else 22
        f_t = R.F("bold", title_size or (58 if self.tall else 44))
        lines = R.clamp_lines(self.d, R.wrap_text(self.d, plain(title), f_t, self.W - 2 * self.M), f_t,
                              self.W - 2 * self.M, 3 if self.tall else 2)
        lh = int(f_t.size * 1.3)
        top = 56 if self.tall else 40
        band_h = top + ks + 26 + lh * len(lines) + (40 if self.tall else 28)
        self.d.rectangle((0, 0, self.W, band_h), fill=b["fill"])
        self.d.rectangle((0, band_h, self.W, band_h + 8), fill=b["stripe"])
        self.mixed(self.M, top, kicker, ks, b["kicker"])
        f_m = R.F("reg", 26 if self.tall else 22)
        self.d.text((self.W - self.M - self.d.textlength(meta, font=f_m), top - 2), meta, font=f_m, fill=b["meta"])
        y = top + ks + 26
        for ln in lines:
            self.d.text((self.M, y), ln, font=f_t, fill=b["title"])
            y += lh
        self.y = band_h + 8 + (44 if self.tall else 28)
        self.foot = self.H - (150 if self.tall else 112)

    def g(self, n):
        return int(round(n * self.s))

    def mixed(self, x, y, s, size, fill):
        """英數用 Poppins、中文用 Noto（Poppins 沒有中文字，直接畫會變方框）。"""
        R = self.R
        for run in re.findall(r"[\x00-\x7f]+|[^\x00-\x7f]+", s):
            asc = run.isascii()
            f = R.F("latb" if asc else "bold", size)
            self.d.text((x, y if asc else y - int(size * 0.12)), run, font=f, fill=fill)
            x += self.d.textlength(run, font=f)

    def wrap(self, s, f, width, max_lines):
        R = self.R
        lines = R.wrap_text(self.d, plain(s), f, width)
        if len(lines) > 1 and len(lines[-1]) <= 2:  # 避免最後一行只剩 1～2 個字
            alt = R.wrap_text(self.d, plain(s), f, int(width * 0.88))
            if len(alt) == len(lines):
                lines = alt
        if len(lines) > max_lines:  # 不截字：交給 render_fit 換小一級倍率，最小倍率仍放不下就報錯
            raise Overflow(f"「{plain(s)[:14]}…」超過 {max_lines} 行")
        return lines

    def text(self, s, kind, size, fill, x=None, max_lines=9, gap=1.45, after=0):
        x = self.M if x is None else x
        f = self.R.F(kind, self.g(size))
        for ln in self.wrap(s, f, self.W - self.M - x, max_lines):
            self.d.text((x, self.y), ln, font=f, fill=fill)
            self.y += int(f.size * gap)
        self.y += self.g(after)

    def badge(self, label):
        """編號方牌；回傳 (內文起始 x, 方牌底 y)。"""
        s = self.g(64 if self.tall else 50)
        y = self.y
        self.d.rounded_rectangle((self.M, y, self.M + s, y + s), radius=int(s * 0.25), fill=THEME["accent"])
        f = self.R.F("latb", int(s * 0.5))
        bb = f.getbbox(label)
        self.d.text((self.M + (s - (bb[2] - bb[0])) / 2 - bb[0], y + (s - (bb[3] - bb[1])) / 2 - bb[1]), label,
                    font=f, fill=(252, 249, 244))
        return self.M + s + self.g(24), y + s

    def rule(self, after=28):
        self.d.line((self.M, self.y, self.W - self.M, self.y), fill=THEME["rule"], width=2)
        self.y += self.g(after)

    def panel(self, top, bottom):
        self.d.rounded_rectangle((self.M - 28, top, self.W - self.M + 28, bottom), radius=24, fill=THEME["panel"],
                                 outline=THEME["border"], width=2)

    def finish(self, note, out):
        R = self.R
        if self.y > self.foot:
            raise Overflow(f"{Path(out).name}：y={self.y} > {self.foot}")
        lock = R.make_brand_lockup(84 if self.tall else 68, THEME)
        ly = self.H - lock.size[1] - (44 if self.tall else 30)
        self.img.paste(lock, (self.W - self.M - lock.size[0], ly), lock)
        f = R.F("reg", 22 if self.tall else 19)
        maxw = self.W - 2 * self.M - lock.size[0] - 30
        lines = R.clamp_lines(self.d, R.wrap_text(self.d, plain(note), f, maxw), f, maxw, 2)
        ny = ly + lock.size[1] - len(lines) * int(f.size * 1.4) - 2
        for ln in lines:
            self.d.text((self.M, ny), ln, font=f, fill=THEME["text3"])
            ny += int(f.size * 1.4)
        self.img.save(out, "PNG", optimize=True)


def render_fit(build, note, out):
    """由大到小試內文倍率，取第一個不超出版面的（內容少時字放大、不留大片空白）。"""
    for k in range(17):   # 1.60 → 0.80
        try:
            build(1.6 - 0.05 * k).finish(note, out)
            return
        except Overflow as e:
            last = e
    raise SystemExit(f"圖卡內容超出版面（{last}），請縮短文字")


def render_cards(w, digest, outdir, dash):
    R = _renderer()
    T = THEME
    rng = f"{md(dt.date.fromisoformat(digest['weekStart']))}–{md(dt.date.fromisoformat(digest['weekEnd']))}"
    meta = f"第 {week_no(parse_ymd(w['runDate']))} 週・{rng}・{w['theme']}"
    note = "整理自艾倫極光日報｜個人觀點，" + ("非投資建議" if w["theme"] == "理財" else "僅供參考")
    news, ins, act = w["news"], w["insights"], w["action"]
    names = {k: f"AuroraWeekly_{k}_{dash}.png" for k in ("Cover", "News", "Insight1", "Insight2", "Action", "FB")}
    IG = (1080, 1350)

    def cover(s):
        c = Card(R, IG, "WEEKLY · 艾倫極光週報", meta, w["headline"], s=s)
        c.text(f"本週主題「{w['theme']}」・3 則最重要新聞", "bold", 32, T["accent"], max_lines=2, after=20)
        for i, n in enumerate(news, 1):
            x, by = c.badge(str(i))
            c.text(f"{n['sourceName']}・{md(dt.date.fromisoformat(n['date']))}", "bold", 24, T["text3"], x=x, max_lines=1, after=2)
            c.text(n["title"], "bold", 36, T["text1"], x=x, max_lines=3, gap=1.36)
            c.y = max(c.y, by) + c.g(26)
        c.rule(28)
        c.text("＋ 艾倫啟發 2 則・行動方案 1 個", "bold", 30, T["text2"], max_lines=2, after=6)
        c.text(SOP_FLOW, "bold", 25, T["accent"], max_lines=2, after=4)
        c.text("左滑看完整內容 →", "reg", 25, T["text3"], max_lines=1)
        return c

    def top3(s):
        c = Card(R, IG, f"看新聞 · {w['theme']} TOP 3", meta, f"本週{w['theme']} 3 則：發生什麼、為什麼", 52, s=s)
        for i, n in enumerate(news, 1):
            x, by = c.badge(str(i))
            c.text(n["title"], "bold", 33, T["text1"], x=x, max_lines=3, gap=1.36, after=6)
            c.text(n["why"], "reg", 28, T["text2"], x=x, max_lines=5, after=4)
            c.text("背後原因｜" + n["cause"], "reg", 26, T["accent"], x=x, max_lines=4, after=6)
            c.text(f"{n['sourceName']}・{md(dt.date.fromisoformat(n['date']))}", "reg", 22,
                   T["text3"], x=x, max_lines=1)
            c.y = max(c.y, by) + c.g(14)
            if i < 3:
                c.rule(24)
        return c

    def insight(i):
        it = ins[i - 1]

        def build(s):
            c = Card(R, IG, f"艾倫啟發 {i}/2 · 想問題 → 找機會 → 提建言", meta, it["title"], 54, s=s)

            def block(key, label):
                c.y += c.g(24)
                c.text(label, "bold", 30, T["accent"], max_lines=1, after=8)
                c.text(it[key], "reg", 29, T["text1"], max_lines=9, gap=1.52)
                c.y += c.g(20)

            for n, (key, label, _) in enumerate(INSIGHT_PARTS):
                top = c.y
                block(key, label)      # 第一次量高度
                bottom = c.y
                c.panel(top, bottom)   # 面板蓋過後重畫文字
                c.y = top
                block(key, label)
                c.y = bottom + (c.g(24) if n < 2 else 0)
            return c
        return build

    def action(s):
        c = Card(R, IG, "做行動 · 本週 1 個行動方案", meta, act["title"], 54, s=s)
        c.text("目標｜" + act["goal"], "bold", 29, T["accent"], max_lines=3, after=18)
        for i, st in enumerate(act["steps"], 1):
            x, by = c.badge(str(i))
            c.y += c.g(6)
            c.text(st, "reg", 29, T["text1"], x=x, max_lines=4, gap=1.42)
            c.y = max(c.y, by) + c.g(18)
        c.rule(22)
        for label, key in (("負責人", "owner"), ("完成期限", "when"), ("衡量指標", "metric"), ("追蹤反思", "review")):
            c.text(f"{label}｜{plain(act[key])}", "bold" if key in ("owner", "when") else "reg", 27, T["text2"], max_lines=4, after=8)
        return c

    def fb(s):
        c = Card(R, (1200, 630), "WEEKLY · 艾倫極光週報", meta, w["headline"], s=s)
        for i, n in enumerate(news, 1):
            x, by = c.badge(str(i))
            c.y += c.g(8)
            c.text(n["title"], "bold", 27, T["text1"], x=x, max_lines=2, gap=1.3)
            c.y = max(c.y, by) + c.g(12)
        return c

    render_fit(cover, note, outdir / names["Cover"])
    render_fit(top3, note, outdir / names["News"])
    render_fit(insight(1), note, outdir / names["Insight1"])
    render_fit(insight(2), note, outdir / names["Insight2"])
    render_fit(action, note, outdir / names["Action"])
    render_fit(fb, f"本週主題：{w['theme']}　＋ 艾倫啟發 2 則・行動方案 1 個", outdir / names["FB"])
    return names


# ---------- 輸出 ----------
def write_outputs(w, digest, outdir, produced_by, cards=True, draft=False, publish=None):
    run = parse_ymd(w["runDate"])
    ymd, dash = run.strftime("%Y%m%d"), run.isoformat()
    publish = publish or run
    outdir = Path(outdir)
    pk = outdir / "pilotone"
    pk.mkdir(parents=True, exist_ok=True)
    caps, info = build_captions(w, digest, publish)
    errs = check_captions(caps, info["slash"])
    if errs:
        return errs, None
    names = render_cards(w, digest, pk, dash) if cards else {}
    for k, fn in (("fb", "fb.txt"), ("ig", "ig.txt"), ("threads", "threads.txt")):
        (pk / fn).write_text(caps[k], encoding="utf-8")

    news, ins, act = w["news"], w["insights"], w["action"]
    rep = [f"# 艾倫極光週報 ALLEN I³ AURORA｜第 {info['no']} 週", "", f"**{dash}（週{WD[run.weekday()]}）｜精選自 {digest['range']} 艾倫極光日報**", "",
           f"## {w['headline']}", "", f"> 新聞啟發思維與行動轉化 SOP：{SOP_FLOW}", "",
           f"## Step 1｜蒐集新聞：本週主題「{w['theme']}」3 則", ""]
    for i, n in enumerate(news, 1):
        rep += [f"{i}. {n['title']}（[{n['sourceName']}]({n['source']})，出自 {md(dt.date.fromisoformat(n['date']))} 的日報／午報）"]
    rep += ["", "## Step 2｜掌握重點：說了什麼、改變了什麼、背後原因", ""]
    for i, n in enumerate(news, 1):
        rep += [f"### {i}. {n['title']}", "", f"- 重點與改變：{n['why']}", f"- 背後原因：{n['cause']}", ""]
    rep += ["## Step 3～5｜艾倫啟發：想問題 → 找機會 → 提建言", ""]
    for i, s in enumerate(ins, 1):
        rep += [f"### 艾倫啟發 {i}：{s['title']}", ""]
        rep += [f"- **{label}（{step}）**：{s[key]}" for key, label, step in INSIGHT_PARTS] + [""]
    rep += ["## Step 6｜行動方案", "", f"### {act['title']}", "", f"- **目標**：{act['goal']}", "- **執行步驟**："]
    rep += [f"  {i}. {s}" for i, s in enumerate(act["steps"], 1)]
    rep += [f"- **負責人**：{act['owner']}", f"- **完成期限**：{act['when']}", f"- **衡量指標**：{act['metric']}", "",
            "## Step 7｜追蹤與反思", "", act["review"], "",
            "- 行動是否完成？", "- 是否產生預期效益？", "- 有哪些經驗可以複製？", "- 下一步如何精進？"]
    if digest["missing"]:
        rep += ["", f"> 資料限制：{', '.join(digest['missing'])} 無日報／午報，未納入彙整。"]
    (outdir / f"艾倫極光週報_{ymd}.md").write_text("\n".join(rep) + "\n", encoding="utf-8")

    sp = [f"# 艾倫極光週報 社群文案｜{dash}", "", f"精選自 {digest['range']} 艾倫極光日報。三平台文案各自撰寫；圖卡在 pilotone/。", ""]
    for label, k in (("Facebook", "fb"), ("Instagram", "ig"), ("Threads", "threads")):
        sp += [f"## {label}（{len(caps[k].strip())} 字元）", "", caps[k].rstrip(), "", "---", ""]
    sp += ["## 來源網址", ""] + [f"- [{n['sourceName']}｜{n['title']}]({n['source']})" for n in news] + [""]
    (outdir / f"SocialPost_AuroraWeekly_{dash}.md").write_text("\n".join(sp), encoding="utf-8")

    now = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%S+08:00")
    manifest = None
    if cards:
        sun, sat = dt.date.fromisoformat(digest["weekStart"]), dt.date.fromisoformat(digest["weekEnd"])
        site = {"no": info["no"], "runDate": ymd, "date": dash, "theme": w["theme"], "headline": w["headline"],
                "range": digest["range"], "weekStart": digest["weekStart"], "weekEnd": digest["weekEnd"],
                "rangeShort": f"{md(sun)}–{md(sat)}", "news": w["news"], "insights": w["insights"], "action": w["action"],
                "hashtags": info["tags"], "cards": [names[k] for k in ("Cover", "News", "Insight1", "Insight2", "Action")],
                "fbCard": names["FB"]}
        # site＝前台 weekly.html 用的結構化內容（scripts/weekly/update-weekly.mjs 從 content 分支的 manifest 讀取）
        manifest = {"version": 1, "topic": TOPIC, "date": publish.isoformat(), "title": info["title"], "autoPublish": False,
                    "verified": True, "site": site,
                    "platforms": {
                        "fb": {"caption": "fb.txt", "images": [names[k] for k in ("FB", "News", "Insight1", "Insight2", "Action")]},
                        "ig": {"caption": "ig.txt", "images": [names[k] for k in ("Cover", "News", "Insight1", "Insight2", "Action")]},
                        "threads": {"caption": "threads.txt", "images": [names["Cover"]]}},
                    "producedBy": produced_by, "producedAt": now}
        # manifest 最後寫（Drive 橋接以它判斷送審包是否完成）；--draft 先存在送審包外，release 才搬進去
        target = outdir / "manifest.draft.json" if draft else pk / "manifest.json"
        target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (outdir / "weekly.json").write_text(json.dumps(w, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return [], {"captions": {k: len(v.strip()) for k, v in caps.items()}, "igHashtags": len(hashtags_of(caps["ig"])),
                "cards": list(names.values()), "title": info["title"], "package": str(pk), "draft": bool(draft)}


def release(outdir):
    """把 --draft 產生的 manifest.draft.json 寫成 pilotone/manifest.json（producedAt 更新為現在）。"""
    outdir = Path(outdir)
    pk, src = outdir / "pilotone", outdir / "manifest.draft.json"
    if (pk / "manifest.json").exists():
        return ["pilotone/manifest.json 已存在（已送審），不重寫"]
    if not src.exists():
        return ["找不到 manifest.draft.json，請先執行 build --draft"]
    m = json.loads(src.read_text(encoding="utf-8"))
    files = {c["caption"] for c in m["platforms"].values()} | {i for c in m["platforms"].values() for i in c["images"]}
    bad = [f for f in sorted(files) if not (pk / f).exists() or (pk / f).stat().st_size == 0]
    if bad:
        return ["送審包缺檔或 0 位元組：" + "、".join(bad)]
    m["producedAt"] = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%S+08:00")
    (pk / "manifest.json").write_text(json.dumps(m, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return []


def main(argv=None):
    ap = argparse.ArgumentParser(description="艾倫極光週報")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("collect")
    c.add_argument("--day-root", required=True)
    c.add_argument("--noon-root")
    c.add_argument("--week-root")
    c.add_argument("--run-date")
    c.add_argument("--out")
    b = sub.add_parser("build")
    b.add_argument("weekly")
    b.add_argument("--day-root", required=True)
    b.add_argument("--noon-root")
    b.add_argument("--out", required=True)
    b.add_argument("--produced-by", default="艾倫極光週報排程")
    b.add_argument("--no-cards", action="store_true")
    b.add_argument("--draft", action="store_true")
    b.add_argument("--publish-date", help="補發用：PilotOne 送審包的日期（YYYYMMDD，預設＝runDate）")
    r = sub.add_parser("release")
    r.add_argument("out")
    a = ap.parse_args(argv)

    if a.cmd == "release":
        errs = release(a.out)
        print(("失敗：\n- " + "\n- ".join(errs)) if errs else f"OK 已送審 {Path(a.out) / 'pilotone' / 'manifest.json'}")
        return 1 if errs else 0

    if a.cmd == "collect":
        run = parse_ymd(a.run_date) if a.run_date else taipei_today()
        g = collect(a.day_root, run, a.noon_root, a.week_root)
        if a.out:
            Path(a.out).parent.mkdir(parents=True, exist_ok=True)
            Path(a.out).write_text(json.dumps(g, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"週報區間 {g['range']}｜有資料 {len(g['days'])} 天｜缺 {', '.join(g['missing']) or '無'}")
        if g["unreadable"]:
            print("讀不到的檔案（先用 device_stage_files 帶一次再重跑）：\n  " + "\n  ".join(g["unreadable"]))
        if g["recentThemes"]:
            print("近幾期主題：" + "、".join(f"{r['runDate']} {r['theme']}" for r in g["recentThemes"]))
        counts = {t: sum(1 for day in g["days"] for it in day["items"] if it["theme"] == t) for t in THEMES}
        print("各主題則數：" + "、".join(f"{t} {n}" for t, n in counts.items()))
        for day in g["days"]:
            for f in day["focus"]:
                print(f"〔{day['label']} 重點〕{f}")
        for t in THEMES:   # 依主題分組，方便挑同一主題的 3 則
            print(f"\n===== 主題：{t}（{counts[t]} 則）")
            for day in g["days"]:
                for it in day["items"]:
                    if it["theme"] == t:
                        print(f"- {day['date']}｜{it['title']}｜{it['text']}｜{it['sourceName']} {it['source']}")
        return 0

    w = json.loads(Path(a.weekly).read_text(encoding="utf-8"))
    if not re.fullmatch(r"\d{8}", str(w.get("runDate") or "")):
        print("驗證失敗：\n- 缺 runDate（YYYYMMDD）")
        return 1
    g = collect(a.day_root, parse_ymd(w["runDate"]), a.noon_root)
    errs, warns = validate(w, g)
    res = None
    if not errs:
        errs, res = write_outputs(w, g, a.out, a.produced_by, cards=not a.no_cards, draft=a.draft,
                                  publish=parse_ymd(a.publish_date) if a.publish_date else None)
    if errs:
        print("驗證失敗：\n- " + "\n- ".join(errs))
        return 1
    for x in warns:
        print("提醒：" + x)
    print("OK " + json.dumps(res, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
