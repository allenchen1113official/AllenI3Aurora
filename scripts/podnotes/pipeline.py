#!/usr/bin/env python3
"""
常聽 Podcast 重點筆記 · 雲端管線（GitHub Actions podnotes.yml；2026-11-24 起取代 Mac mini 路線）
=====================================================================
音檔 → 逐字稿 → 摘要，全程在 GitHub Actions：
  1. 讀 scripts/podcast/feeds.json＋後台啟用設定（Firestore aurora_podnotes/shows），每個啟用節目
     取 36 小時內、同一台北日期最新的一集（集數ID＝<代碼>-<YYYYMMDD>；選集邏輯沿用 ytnotes.py）
  2. 下載 RSS 音檔 → ffmpeg 16 kHz 單聲道 → 中文 FunASR（scripts/ytnotes/funasr_run.py：paraformer-zh＋VAD＋標點＋
     說話者＋OpenCC 台灣繁體）／英文 faster-whisper → 逐字稿（每段 [分:秒]〔說話者N〕）
  3. 逐字稿寫 Firestore aurora_podcast_transcripts/<集數ID>（規則：管理者唯讀、前端不可寫；stage＝transcribed）
     ——公開 repo，逐字稿絕不寫進 repo、不印在 Actions 日誌
  4. 有 ANTHROPIC_API_KEY：把逐字稿交給 Claude（scripts/podnotes/prompt.md）→ 校正清單、headline、重點摘要、
     康乃爾筆記、FB／IG／Threads 三版文案 → make_package.py 驗證（失敗帶錯誤重寫，最多 3 次）、產莫蘭迪藍圖卡
     → 送審包寫到 content 分支工作目錄 content/pn-<集數ID>/<YYYYMMDD>/（social-publish 匯入 PilotOne 草稿）
     → 圖卡 assets/podnotes/、索引 data/podnotes.json（前台；不含逐字稿）→ Firestore 套用校正、stage＝noted
     沒有金鑰：只轉錄並保存逐字稿，加上金鑰後下一輪自動補做筆記
  5. 後台「Podcast 重點筆記 → 手動新增」指定的單集（Firestore aurora_podnotes/manual）每輪優先處理：
     rss＝常聽節目依發布日期／標題關鍵字從 RSS 找、apple＝Apple Podcasts 單集連結（iTunes lookup）、audio＝直接給音檔網址；
     audio 也接受「單集網頁」網址（如 Firstory／SoundOn 的單集頁）：常聽節目先到 RSS 以網址對出該集（音檔、實際發布日期），
     對不到再從網頁原始碼找音檔；貼 Apple Podcasts 單集連結則自動改走 iTunes lookup；
     不看 36 小時時間窗、不受「啟用節目」限制；解析結果寫 aurora_podnotes/manual_status 供後台顯示
  6. 後台「處理進度」對失敗的集數按「自動分析」或「人工分析」（Firestore aurora_podnotes/retry：{items:[{id, mode, at}]}），
     每輪最優先處理、失敗次數歸零，處理後在集數文件記 retryAt＝at：
     auto＝重新下載音檔轉錄＋寫筆記（紀錄沒有音檔網址時到 RSS 用發布日期＋標題對回那一集；已有逐字稿只重寫筆記）；
     manual＝不轉錄，用後台貼在 aurora_podnotes_input/<集數ID>（管理者讀寫、不公開）的逐字稿／收聽筆記直接寫筆記送審。
     --retry-failed（workflow_dispatch 的 retry_failed）＝近 14 天所有失敗的集數一次重新自動分析
用法（workflow 內）：
  python3 scripts/podnotes/pipeline.py --content-dir _content [--episode <代碼>] [--force] [--retry-failed]
環境變數：FIREBASE_SERVICE_ACCOUNT（必要）、ANTHROPIC_API_KEY（選用）、PODNOTES_MODEL（預設 claude-sonnet-5-5）
"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile, time, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts" / "ytnotes"))
sys.path.insert(0, str(HERE))
import ytnotes as Y            # noqa: E402  parse_rss、pick_episodes、merge_shows、segs_to_md
import make_package as MP      # noqa: E402  build_copy、validate

TPE = timezone(timedelta(hours=8))
COLL = "aurora_podcast_transcripts"
SHOWS_DOC = ("aurora_podnotes", "shows")
MANUAL_DOC = ("aurora_podnotes", "manual")                 # 後台手動新增的單集（管理者寫）
MANUAL_STATUS_DOC = ("aurora_podnotes", "manual_status")   # 管線回寫的解析結果（僅 Admin SDK 寫）
MANUAL_MAX = 30
RETRY_DOC = ("aurora_podnotes", "retry")                   # 後台「處理進度」的自動分析／人工分析請求（管理者寫）
INPUT_COLL = "aurora_podnotes_input"                       # 人工分析貼上的逐字稿／收聽筆記（管理者讀寫，不公開）
RETRY_MAX = 30
MANUAL_MIN_CHARS = 200                                     # 人工分析的內容至少幾個字
ID_PARTS = re.compile(r"^([a-z0-9][a-z0-9-]*?)(?:-(\d))?-(\d{8})$")
MANUAL_RESOLVE_ATTEMPTS = 3                                # 找不到集數時自動再試幾輪（之後等後台按「重試」）
CODE_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,30}$")
RID_RE = re.compile(r"^[a-z0-9]{6,24}$")
APPLE_RE = re.compile(r"^https://podcasts\.apple\.com/(?:([a-z]{2})/)?podcast/(?:[^/?#]+/)?id(\d+)(?:\?(?:[^#]*&)?i=(\d+))?", re.I)
FEEDS = REPO / "scripts" / "podcast" / "feeds.json"
DATA = REPO / "data" / "podnotes.json"
CARDS = REPO / "assets" / "podnotes"
MAX_ITEMS = 60
MAX_TRANSCRIPT = 250000          # Firestore 單一文件 1 MiB 以內
LLM_CHARS = 90000                # 交給模型的逐字稿上限（約 1.5 小時中文）
MAX_ATTEMPTS = 2
UA = "Mozilla/5.0 AllenI3Aurora-podnotes/2.0 (+https://allenchen1113official.github.io/AllenI3Aurora/)"


def log(*a):
    print(datetime.now(TPE).strftime("%H:%M:%S"), *a, flush=True)


def now_tpe():
    return datetime.now(TPE)


# ───────────────────────── 選集 ─────────────────────────
SHOW_FIELDS = ("show", "lang", "feed", "page", "tone", "asr", "maxLines", "term")   # 後台可覆寫的節目欄位（與 admin/podnotes.jsx、feeds-core.mjs 一致）
SHOW_CODE = re.compile(r"^[a-z0-9][a-z0-9-]{1,30}$")
SHOW_TONES = ("insight", "intelligence", "illumination")


def clean_show_override(it):
    """後台一筆節目設定 → 合法的覆寫欄位（只留 SHOW_FIELDS；網址限 http(s)、其餘不合法的值丟掉）"""
    o = {}
    for k in SHOW_FIELDS:
        if k not in it:
            continue
        v = it[k]
        if k == "maxLines":
            try:
                o[k] = max(0, min(20, int(v or 0)))
            except (TypeError, ValueError):
                pass
            continue
        v = str(v or "").strip()[:300]
        if k in ("feed", "page") and v and not re.match(r"^https?://[^\s]+$", v):
            continue
        if k == "lang" and v not in ("zh", "en"):
            continue
        if k == "asr" and v not in ("", "whisper"):
            continue
        if k == "tone" and v not in SHOW_TONES:
            continue
        if k == "show" and not v:
            continue
        o[k] = v
    return o


def merge_feeds(base, remote_doc):
    """feeds.json 的節目 × 後台「啟用節目」（aurora_podnotes/shows）→ 完整節目清單。
    後台可改既有節目的欄位、新增 feeds.json 沒有的節目（需代碼＋名稱）、以 removed 刪除；
    每筆的 notes＝是否做筆記（後台有設定以後台為準，否則看 feeds.json）。"""
    remote = {}
    for it in (remote_doc or {}).get("items") or []:
        code = str(it.get("code") or "").strip() if isinstance(it, dict) else ""
        if SHOW_CODE.match(code) and code not in remote:
            remote[code] = it
    out, seen = [], set()
    for f in base:
        code = str(f.get("code") or "").strip()
        if not code:
            continue
        seen.add(code)
        r = remote.get(code)
        if r is None:
            out.append(dict(f, notes=bool(f.get("notes"))))
        elif r.get("removed") is not True:
            out.append(dict(f, **clean_show_override(r), notes=r.get("enabled") is True))
    for code, r in remote.items():
        if code in seen or r.get("removed") is True:
            continue
        o = clean_show_override(r)
        if o.get("show"):
            out.append(dict({"lang": "zh", "feed": "", "tone": "insight"}, **o, code=code, notes=r.get("enabled") is True))
    return out


def base_feeds():
    return json.loads(FEEDS.read_text(encoding="utf-8")).get("shows") or []


def enabled_shows(remote_doc):
    return [f for f in merge_feeds(base_feeds(), remote_doc) if f["notes"] and f.get("feed")]


def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/xml, */*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


_FEED_ITEMS = {}


def feed_items(url):
    """同一輪同一個 RSS 只抓一次（財經一路發的 RSS 約 17 MB）"""
    if url not in _FEED_ITEMS:
        _FEED_ITEMS[url] = Y.parse_rss(fetch(url))
    return _FEED_ITEMS[url]


def plan(shows, states, now, only=None, force=False, max_age_h=36):
    """→ [(ep, 動作)]：動作 transcribe＝要轉錄、note＝已轉錄待寫筆記。states：{集數ID: Firestore 文件}"""
    out = []
    for show in shows:
        if only and show["code"] != only:
            continue
        try:
            items = Y.parse_rss(fetch(show["feed"]))
        except Exception as e:                      # noqa: BLE001
            log(f"✗ RSS 讀取失敗 {show.get('show')}：{e}")
            continue
        if only:                                    # 手動指定節目：不看時間窗，取最新一集
            eps = Y.pick_episodes(show, items[:1], items[0]["pub"] if items else now, set(), 10 ** 6)
        else:
            eps = Y.pick_episodes(show, items, now, set(), max_age_h)[-1:]   # 每節目每次只取最新一天
        for ep in eps:
            ep["asr"] = show.get("asr") or ""          # feeds.json 可逐節目指定轉錄器（whisper：中英夾雜的節目）
            st = states.get(ep["id"]) or {}
            stage = st.get("stage")
            if force:
                out.append((ep, "transcribe"))
            elif stage == "noted":
                continue
            elif stage == "failed" and int(st.get("attempts") or 0) >= MAX_ATTEMPTS:
                log(f"略過（已失敗 {st.get('attempts')} 次）：{ep['id']}")
            elif stage == "transcribed" and st.get("transcript"):
                out.append((ep, "note"))
            else:
                out.append((ep, "transcribe"))
    return out


# ───────────────────────── 手動新增的單集 ─────────────────────────
REQ_KEYS = ("rid", "kind", "code", "show", "lang", "date", "keyword", "link", "audioUrl", "title", "published", "retry")


def all_feeds(remote_doc=None):
    return merge_feeds(base_feeds(), remote_doc)


def clean_requests(doc):
    """aurora_podnotes/manual → 合法的請求（最多 MANUAL_MAX 筆；欄位一律轉字串）"""
    out, seen = [], set()
    for it in (doc or {}).get("items") or []:
        if not isinstance(it, dict):
            continue
        r = {k: str(it.get(k) or "").strip()[:600] for k in REQ_KEYS}
        if not RID_RE.match(r["rid"]) or r["rid"] in seen or r["kind"] not in ("rss", "apple", "audio"):
            continue
        seen.add(r["rid"])
        out.append(r)
    return out[:MANUAL_MAX]


def guess_lang(text):
    return "zh" if re.search(r"[一-鿿]", text or "") else "en"


def ep_from_item(show, it):
    """RSS／iTunes 的一集 → 管線用的集數 dict（欄位同 ytnotes.pick_episodes）"""
    link = it.get("link") or ""
    return {"id": f"{show['code']}-{Y.tpe_ymd(it['pub'])}", "code": show["code"], "show": show.get("show") or show["code"],
            "title": it["title"], "url": link if link.startswith("http") else (show.get("page") or ""),
            "audio_url": it["audio_url"], "published": it["pub"].astimezone(TPE).strftime("%Y-%m-%d"),
            "pub_iso": it["pub"].astimezone(TPE).isoformat(timespec="seconds"), "duration_sec": int(it.get("duration_sec") or 0),
            "lang": show.get("lang") or guess_lang(it["title"]), "asr": show.get("asr") or "",
            "description": (it.get("description") or "")[:2000], "guid": it.get("guid") or ""}


def match_item(items, date, keyword):
    """RSS 集數（新到舊）裡找：台北發布日期＝date、標題含 keyword；多筆取最新"""
    ymd, kw = re.sub(r"\D", "", date or ""), (keyword or "").lower()
    if not ymd and not kw:
        raise ValueError("請指定發布日期或標題關鍵字")
    for it in items:
        if (not ymd or Y.tpe_ymd(it["pub"]) == ymd) and (not kw or kw in it["title"].lower()):
            return it
    what = "、".join(x for x in (f"{date} 發布" if ymd else "", f"標題含「{keyword}」" if kw else "") if x)
    raise ValueError(f"RSS 最近 {len(items)} 集裡找不到{what}的集數")


def resolve_rss(req, feeds):
    show = next((f for f in feeds if f.get("code") == req["code"] and f.get("feed")), None)
    if not show:
        raise ValueError(f"feeds.json 沒有節目代碼「{req['code']}」的 RSS")
    return ep_from_item(show, match_item(feed_items(show["feed"]), req["date"], req["keyword"]))


def _norm_feed(u):
    return re.sub(r"^https?://", "", str(u or "").strip().lower()).rstrip("/")


def resolve_apple(req, feeds):
    m = APPLE_RE.match(req["link"])
    if not m or not m.group(3):
        raise ValueError("不是 Apple Podcasts 單集連結（網址需含 ?i=…；請在 Apple Podcasts 對「單集」按分享→拷貝連結）")
    cc, pid, tid = (m.group(1) or "tw").lower(), m.group(2), m.group(3)
    d = json.loads(fetch(f"https://itunes.apple.com/lookup?id={pid}&entity=podcastEpisode&limit=200&country={cc}").decode("utf-8"))
    res = [r for r in d.get("results") or [] if isinstance(r, dict)]
    hit = next((r for r in res if str(r.get("trackId")) == tid and str(r.get("episodeUrl") or "").startswith("http")), None)
    if not hit:
        raise ValueError("Apple Podcasts 查不到這一集（只能查到該節目最近 200 集，或這集沒有公開音檔）")
    col = next((r for r in res if r.get("feedUrl")), {})
    name = str(hit.get("collectionName") or col.get("collectionName") or "").strip()
    show = next((f for f in feeds if f.get("code") and f.get("feed") and _norm_feed(f["feed"]) == _norm_feed(col.get("feedUrl"))), None) \
        or next((f for f in feeds if f.get("code") and name and (f.get("show", "") in name or name in f.get("show", ""))), None) \
        or {"show": name or f"Apple Podcasts {pid}", "code": f"ap{pid}", "lang": req["lang"] if req["lang"] in ("zh", "en") else ""}
    try:
        pub = datetime.fromisoformat(str(hit.get("releaseDate") or "").replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("Apple Podcasts 回傳的發布時間無法解析")
    if pub.tzinfo is None:
        pub = pub.replace(tzinfo=timezone.utc)
    return ep_from_item(show, {"title": str(hit.get("trackName") or "").strip(), "link": str(hit.get("trackViewUrl") or req["link"]),
                               "audio_url": hit["episodeUrl"], "pub": pub, "duration_sec": int((hit.get("trackTimeMillis") or 0) / 1000),
                               "description": re.sub(r"<[^>]+>", " ", str(hit.get("description") or "")), "guid": str(hit.get("episodeGuid") or "")})


NO_AUDIO_HOST_RE = re.compile(r"^https://(?:open\.spotify\.com|(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)/", re.I)
AUDIO_EXT_RE = re.compile(r"\.(?:mp3|m4a|aac|ogg|oga|opus|wav|flac|mp4)(?:$|[?#])", re.I)


def _url_key(u):
    return re.sub(r"^https?://(?:www\.)?", "", str(u or "").split("#")[0].split("?")[0].strip().lower()).rstrip("/")


def find_feed_item(items, url):
    """貼上的網址（音檔直連或單集網頁）→ RSS 裡的那一集；對不到回 None。
    比對：音檔網址相同、單集連結相同，或單集連結最後一段（集數代號，≥12 字）出現在貼上的網址裡"""
    key = _url_key(url)
    if not key:
        return None
    for it in items:
        if key in (_url_key(it.get("audio_url")), _url_key(it.get("link"))):
            return it
    for it in items:
        seg = _url_key(it.get("link")).rsplit("/", 1)[-1]
        if len(seg) >= 12 and seg in key.split("/"):
            return it
    return None


def title_key(t):
    return re.sub(r"[\W_]+", "", str(t or "").lower())


def find_feed_item_by_title(items, title):
    """集數標題 → RSS 裡的那一集（標題互相包含、且只對到一集）；否則 None"""
    want = title_key(title)
    if len(want) < 6:
        return None
    hits = [it for it in items if want in title_key(it["title"]) or (len(title_key(it["title"])) >= 6 and title_key(it["title"]) in want)]
    return hits[0] if len({h["audio_url"] for h in hits}) == 1 else None


def resolve_audio(req, feeds):
    url = req["audioUrl"]
    if not url.startswith("https://"):
        raise ValueError("音檔網址須為 https://")
    m = APPLE_RE.match(url)
    if m and m.group(3):                                 # 貼的是 Apple Podcasts 單集連結 → 走 iTunes lookup
        return resolve_apple(dict(req, link=url), feeds)
    if not req["title"]:
        raise ValueError("缺集數標題")
    if not CODE_RE.match(req["code"]):
        raise ValueError("節目代碼須為英數小寫（2～31 字，可含 -）")
    try:
        pub = datetime.strptime(req["published"], "%Y-%m-%d").replace(hour=12, tzinfo=TPE)
    except ValueError:
        raise ValueError("發布日期格式須為 YYYY-MM-DD")
    known = next((f for f in feeds if f.get("code") == req["code"]), None)
    show = dict(known) if known else {"show": req["show"] or req["code"], "code": req["code"]}
    if req["lang"] in ("zh", "en") and not known:
        show["lang"] = req["lang"]
    if known and known.get("feed") and not AUDIO_EXT_RE.search(url):
        # 常聽節目貼的不是音檔直連（多半是單集網頁）：到 RSS 對出該集，用它的音檔與實際發布日期
        try:
            items = feed_items(known["feed"])
            hit = find_feed_item(items, url) or find_feed_item_by_title(items, req["title"])
        except Exception as e:                           # noqa: BLE001  RSS 讀不到就照填的資料做，下載時再從網頁找音檔
            hit = None
            log(f"  （{req['code']} RSS 讀取失敗，照填寫的資料處理：{str(e)[:120]}）")
        if hit:
            return ep_from_item(show, dict(hit, title=req["title"], link=hit.get("link") or url))
    if NO_AUDIO_HOST_RE.match(url):
        raise ValueError("Spotify／YouTube 的網址抓不到音檔，請改貼 Apple Podcasts 單集連結、音檔直連，或用「常聽節目挑一集」填發布日期／標題關鍵字")
    return ep_from_item(show, {"title": req["title"], "link": req["link"] or ("" if AUDIO_EXT_RE.search(url) else url),
                               "audio_url": url, "pub": pub})


RESOLVERS = {"rss": resolve_rss, "apple": resolve_apple, "audio": resolve_audio}


def unique_id(ep, states, taken):
    """同節目同一天已有「另一集」時改用 <代碼>-2-<日期>、-3…（集數ID 仍符合 pn-<代碼>-<YYYYMMDD> 規則）"""
    ymd = ep["id"][-8:]
    for n in range(1, 10):
        eid = ep["id"] if n == 1 else f"{ep['code']}-{n}-{ymd}"
        st = states.get(eid)
        if not Y.POD_ID.match(eid):
            break
        if st is None and eid not in taken:
            return eid
        if (st or {}).get("audioUrl") == ep["audio_url"] or taken.get(eid) == ep["audio_url"]:
            return eid                                   # 同一個音檔＝同一集（已做過或本輪已排入）
    raise ValueError("同節目同一天的集數太多，無法編號")


def plan_manual(requests, status, states, feeds, taken, now_iso):
    """後台手動新增 → ([(ep, 動作)], 新的 manual_status items)。
    status：上一輪的 {rid: {...}}；taken：{本輪已排入的集數ID: 音檔網址}（自動選集先填入，避免同一集做兩次）"""
    jobs, new = [], {}
    for req in requests:
        rid, s = req["rid"], (status or {}).get(req["rid"]) or {}
        retry = req["retry"] != str(s.get("retry") or "")           # 後台按了「重試」
        cached = dict(s["ep"]) if s.get("state") == "resolved" and isinstance(s.get("ep"), dict) and s["ep"].get("id") else None
        replaces = str(s.get("replaces") or "")
        if cached and req["kind"] == "audio" and (states.get(cached["id"]) or {}).get("stage") in (None, "failed") \
                and not (states.get(cached["id"]) or {}).get("transcript"):
            # 還沒轉錄成功的「音檔網址」請求：重新解析一次（貼成單集網頁時，改用 RSS 對出的音檔與實際發布日期）
            try:
                ep = resolve_audio(req, feeds)
                if ep["audio_url"] != cached.get("audio_url") or ep["published"] != cached.get("published"):
                    ep["id"] = unique_id(ep, states, taken)
                    if ep["id"] != cached["id"]:
                        replaces = cached["id"]          # main() 會清掉舊集數ID 的失敗紀錄
                else:
                    ep = cached
            except Exception:                            # noqa: BLE001  重新解析失敗就沿用上一輪的結果
                ep = cached
        elif cached:
            ep = cached
        else:
            tries = 0 if retry else int(s.get("attempts") or 0)
            if s.get("state") == "failed" and tries >= MANUAL_RESOLVE_ATTEMPTS:
                new[rid] = s
                continue
            try:
                ep = RESOLVERS[req["kind"]](req, feeds)
                ep["id"] = unique_id(ep, states, taken)
            except Exception as e:                       # noqa: BLE001  找不到集數：記錄原因，下一輪再試
                new[rid] = {"state": "failed", "error": str(e)[:300], "attempts": tries + 1, "retry": req["retry"], "at": now_iso}
                log(f"✗ 手動新增 {rid}（{req['kind']}）：{e}")
                continue
        new[rid] = {"state": "resolved", "episodeId": ep["id"], "show": ep["show"], "title": ep["title"][:200],
                    "published": ep["published"], "ep": ep, "retry": req["retry"], "at": s.get("at") or now_iso}
        if replaces and replaces != ep["id"]:
            new[rid]["replaces"] = replaces
        st = states.get(ep["id"]) or {}
        stage = st.get("stage")
        ready = stage == "transcribed" and st.get("transcript")
        if ep["id"] in taken and not retry:
            continue
        if retry:
            action = "note" if ready else "transcribe"
        elif stage == "noted" or (stage == "failed" and int(st.get("attempts") or 0) >= MAX_ATTEMPTS):
            continue
        else:
            action = "note" if ready else "transcribe"
        if ep["id"] in taken:                            # 重試且自動選集本輪也排了同一集：以重試的動作為準
            jobs[:] = [j for j in jobs if j[0]["id"] != ep["id"]]
        taken[ep["id"]] = ep["audio_url"]
        jobs.append((ep, action))
    return jobs, new


# ───────────────────────── 後台「處理進度」：自動分析／人工分析 ─────────────────────────
def clean_retries(doc):
    """aurora_podnotes/retry → [{id, mode, at}]：mode auto＝重新下載音檔轉錄＋寫筆記；manual＝用後台貼上的內容直接寫筆記"""
    out, seen = [], set()
    for it in (doc or {}).get("items") or []:
        if not isinstance(it, dict):
            continue
        eid, mode, at = (str(it.get(k) or "").strip()[:80] for k in ("id", "mode", "at"))
        if not Y.POD_ID.match(eid) or mode not in ("auto", "manual") or not at or eid in seen:
            continue
        seen.add(eid)
        out.append({"id": eid, "mode": mode, "at": at})
    return out[:RETRY_MAX]


def pending_retries(reqs, states):
    """還沒處理過的請求：集數文件的 retryAt ≠ 請求的 at（後台每按一次就換一個 at）"""
    return [r for r in reqs if str((states.get(r["id"]) or {}).get("retryAt") or "") != r["at"]]


def failed_retries(states, now_iso, days=14):
    """--retry-failed：近 days 天內所有失敗的集數一律重新自動分析（失敗次數歸零）"""
    cut = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    return [{"id": eid, "mode": "auto", "at": f"retry-failed-{now_iso}"} for eid, st in sorted(states.items())
            if st.get("stage") == "failed" and Y.POD_ID.match(eid) and str(st.get("syncedAt") or "") >= cut]


def ep_from_state(eid, st, feeds):
    """集數紀錄 → 管線用的集數 dict：紀錄有音檔網址就直接用；沒有就到該節目 RSS 用發布日期（＋標題）對回那一集"""
    m = ID_PARTS.match(eid)
    if not m:
        raise ValueError(f"集數ID 格式不對：{eid}")
    code, ymd = st.get("code") or m.group(1), m.group(3)
    show = next((f for f in feeds if f.get("code") == code), None) or {}
    if st.get("audioUrl"):
        title = st.get("title") or ""
        return {"id": eid, "code": code, "show": st.get("show") or show.get("show") or code, "title": title,
                "url": st.get("url") or show.get("page") or "", "audio_url": st["audioUrl"],
                "published": st.get("published") or f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}", "duration_sec": int(st.get("durationSec") or 0),
                "lang": show.get("lang") or guess_lang(title), "asr": show.get("asr") or "", "description": st.get("description") or ""}
    if not show.get("feed"):
        raise ValueError(f"找不到節目代碼「{code}」的 RSS，無法重新下載音檔；可改用「人工分析」貼上逐字稿")
    same = [it for it in feed_items(show["feed"]) if Y.tpe_ymd(it["pub"]) == ymd]
    if not same:
        raise ValueError(f"RSS 已找不到 {ymd} 發布的集數（可能已下架或超出 RSS 範圍）；可改用「人工分析」貼上逐字稿")
    it = find_feed_item_by_title(same, st.get("title")) or same[0]
    ep = ep_from_item(show, it)
    ep["id"] = eid
    return ep


def plan_retries(reqs, states, feeds, inputs):
    """→ ([(ep, 動作)], {集數ID: 錯誤})。動作：transcribe／note（自動分析）、manual（人工分析）。inputs：{集數ID: 貼上的內容}"""
    jobs, errs = [], {}
    for r in reqs:
        eid, st = r["id"], states.get(r["id"]) or {}
        try:
            if r["mode"] == "manual":
                text = str(inputs.get(eid) or "").strip()
                if len(text) < MANUAL_MIN_CHARS:
                    raise ValueError(f"人工分析：貼上的逐字稿／收聽筆記少於 {MANUAL_MIN_CHARS} 字，請在後台補上內容後再送出")
                try:
                    ep = ep_from_state(eid, st, feeds)
                except Exception:                    # noqa: BLE001  人工分析不需要音檔：用紀錄裡的節目資訊即可
                    m = ID_PARTS.match(eid)
                    ymd = m.group(3)
                    ep = {"id": eid, "code": st.get("code") or m.group(1), "show": st.get("show") or m.group(1), "title": st.get("title") or eid,
                          "url": st.get("url") or "", "audio_url": "", "published": st.get("published") or f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:]}",
                          "duration_sec": int(st.get("durationSec") or 0), "lang": guess_lang(text), "asr": "", "description": st.get("description") or ""}
                ep["manual_text"] = text[:MAX_TRANSCRIPT]
                action = "manual"
            else:
                ep = ep_from_state(eid, st, feeds)
                action = "note" if st.get("transcript") and st.get("stage") in ("transcribed", "failed") else "transcribe"
            ep["retry_at"] = r["at"]
            jobs.append((ep, action))
        except Exception as e:                       # noqa: BLE001
            errs[eid] = str(e)[:300]
    return jobs, errs


# ───────────────────────── 轉錄 ─────────────────────────
def sh(cmd, timeout=None):
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        why = "被系統終止（多半是記憶體不足）" if r.returncode in (-9, 137) else f"結束碼 {r.returncode}"
        tail = re.sub(r"\s+", " ", (r.stderr or r.stdout or ""))[-600:]
        raise RuntimeError(f"{Path(cmd[1] if Path(cmd[0]).name.startswith('python') and len(cmd) > 1 else cmd[0]).name} 失敗（{why}）：{tail}")
    return r.stdout


CHUNK_SEC = 600          # 超過 SINGLE_MAX 秒的音檔切成 10 分鐘一段、逐段獨立程序轉錄（避免記憶體不足）
SINGLE_MAX = 1200


def offset_segs(segs, offset):
    return [dict(s, start=round(float(s.get("start") or 0) + offset, 2), end=round(float(s.get("end") or 0) + offset, 2), spk=None)
            for s in segs]


def funasr(wav, work, dur):
    """中文 FunASR：≤20 分鐘整段（含說話者辨識）；更長切 10 分鐘一段（不做說話者辨識）"""
    base = [sys.executable, str(REPO / "scripts" / "ytnotes" / "funasr_run.py")]
    extra = []
    for flag, p in (("--hotwords", HERE / "dict" / "熱詞.txt"), ("--replace", HERE / "dict" / "替換規則.tsv")):
        if p.exists():
            extra += [flag, str(p)]
    if dur <= SINGLE_MAX:
        out = work / "funasr.json"
        sh(base + [str(wav), str(out)] + extra, timeout=5400)
        return json.loads(out.read_text(encoding="utf-8")), "cam++"
    parts = work / "parts"; parts.mkdir()
    sh(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-f", "segment", "-segment_time", str(CHUNK_SEC), "-c", "copy",
        str(parts / "p%03d.wav")], timeout=600)
    segs = []
    files = sorted(parts.glob("p*.wav"))
    for i, f in enumerate(files):
        out = work / f"funasr_{i:03d}.json"
        sh(base + [str(f), str(out), "--no-spk"] + extra, timeout=3600)
        segs += offset_segs(json.loads(out.read_text(encoding="utf-8")), i * CHUNK_SEC)
        f.unlink()
    log(f"  分 {len(files)} 段轉錄完成")
    return segs, ""


class TransientError(RuntimeError):
    """對方伺服器暫時性錯誤（5xx／429／連線中斷／逾時）：同一輪已重試過，下一輪再試、不計入失敗次數上限"""


RETRY_WAITS = (5, 20, 60)                            # 音檔下載遇暫時性錯誤時的等待秒數（共試 4 次）


def is_transient(e):
    if isinstance(e, urllib.error.HTTPError):
        return e.code in (408, 425, 429) or e.code >= 500
    return isinstance(e, (urllib.error.URLError, TimeoutError, ConnectionError, OSError)) and not isinstance(e, RuntimeError)


def _download_once(url, dest, max_mb):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    n = 0
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        ctype = str(r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            n += len(b)
            if n > max_mb * 1024 * 1024:
                raise RuntimeError(f"音檔超過 {max_mb} MB")
            f.write(b)
    return n, ctype


def download(url, dest, max_mb=600, waits=RETRY_WAITS, sleep=time.sleep):
    """→ (位元組數, Content-Type)。5xx／429／連線中斷／逾時會等一下重試；重試完仍失敗丟 TransientError"""
    for i in range(len(waits) + 1):
        try:
            return _download_once(url, dest, max_mb)
        except Exception as e:                       # noqa: BLE001
            if not is_transient(e):
                raise
            if i >= len(waits):
                raise TransientError(f"音檔主機暫時性錯誤（已重試 {len(waits)} 次）：{e}。下一輪排程會自動再試") from e
            log(f"  下載失敗（{e}），{waits[i]} 秒後重試（第 {i + 1}/{len(waits)} 次）")
            sleep(waits[i])


def looks_like_page(path, ctype=""):
    """下載回來的是網頁／文字而不是音檔？（看 Content-Type 與檔頭）"""
    if ctype.startswith(("audio/", "video/")) or ctype == "application/octet-stream":
        return False
    with open(path, "rb") as f:
        head = f.read(2048).lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    if head.startswith((b"<!doctype", b"<html", b"<?xml", b"<head", b"<rss", b"{", b"[")) or b"<html" in head:
        return True
    textual = ctype.startswith("text/") or ctype in ("application/json", "application/xhtml+xml", "application/xml")
    return textual and b"\x00" not in head and not head.startswith(b"id3")      # Content-Type 亂標但內容是二進位 → 仍當音檔


PAGE_AUDIO_RES = (
    re.compile(r"""<meta[^>]+(?:property|name)=["'](?:og:audio(?::secure_url|:url)?|twitter:player:stream)["'][^>]*content=["']([^"']+)""", re.I),
    re.compile(r"""<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:audio(?::secure_url|:url)?|twitter:player:stream)["']""", re.I),
    re.compile(r"""<(?:audio|source)[^>]+src=["']([^"']+)""", re.I),
    re.compile(r"""<enclosure[^>]+url=["']([^"']+)""", re.I),
    re.compile(r"""(https?:(?:\\?/){2}[^"'\s<>\\]+(?:\\?/[^"'\s<>\\]+)*\.(?:mp3|m4a|aac|ogg|opus|wav)(?:\?[^"'\s<>\\]*)?)""", re.I),
)


def audio_from_page(html, base=""):
    """單集網頁原始碼 → 音檔網址（og:audio／<audio>／<enclosure>／頁面內嵌資料裡的 .mp3 等）；找不到回 ''"""
    from html import unescape
    from urllib.parse import urljoin
    for rx in PAGE_AUDIO_RES:
        for m in rx.finditer(html):
            u = unescape(m.group(1)).replace("\\/", "/").replace("\\u0026", "&").strip()
            u = urljoin(base, u) if base else u
            if u.startswith("https://") or u.startswith("http://"):
                return u.replace("http://", "https://", 1)
    return ""


def fetch_audio(ep, media, feeds=None):
    """下載音檔 → 位元組數。網址給的其實是網頁（單集頁）時：從網頁找音檔，再不行用標題到該節目 RSS 找"""
    url = ep["audio_url"]
    n, ctype = download(url, media)
    if looks_like_page(media, ctype):
        page = media.read_bytes()[:3_000_000].decode("utf-8", "replace")
        real = audio_from_page(page, url)
        if not real or real == url:
            try:
                show = next((f for f in feeds or [] if f.get("code") == ep.get("code") and f.get("feed")), None)
                hit = find_feed_item_by_title(feed_items(show["feed"]), ep.get("title")) if show else None
                real = hit["audio_url"] if hit else ""
            except Exception:                            # noqa: BLE001
                real = ""
        if not real or real == url:
            raise RuntimeError("這個網址是網頁、不是音檔，也找不到頁面裡的音檔連結。請改貼音檔直連（mp3／m4a）、Apple Podcasts 單集連結，"
                               "或用「常聽節目挑一集」填發布日期／標題關鍵字")
        log("  網址是單集網頁，改用頁面／RSS 裡的音檔")
        n, ctype = download(real, media)
        if looks_like_page(media, ctype):
            raise RuntimeError("從單集網頁找到的音檔連結下載回來仍不是音檔。請改貼音檔直連或 Apple Podcasts 單集連結")
        ep["audio_src"] = real
    if n < 10240:
        raise RuntimeError(f"音檔太小（{n} bytes）")
    return n


def load_replace():
    p = HERE / "dict" / "替換規則.tsv"
    out = []
    if p.exists():
        for l in p.read_text(encoding="utf-8").splitlines():
            if l.strip() and not l.startswith("#") and "\t" in l:
                a, b = l.split("\t", 1)
                if a.strip():
                    out.append((a.strip(), b.strip()))
    return out


def whisper(wav, lang):
    """faster-whisper（英文，或 feeds.json asr=whisper 的中英夾雜節目）；中文轉台灣繁體並套替換規則"""
    from faster_whisper import WhisperModel
    name = os.environ.get("PODNOTES_WHISPER", "large-v3-turbo")
    model = WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    hot = HERE / "dict" / "熱詞.txt"
    prompt = None
    if lang == "zh" and hot.exists():          # 用熱詞當起始提示，提高專有名詞與繁體輸出的機率
        words = [w.split("#")[0].strip() for w in hot.read_text(encoding="utf-8").splitlines()]
        prompt = "以下是台灣繁體中文的財經與科技節目：" + "、".join(w for w in words if w)[:200]
    it, _ = model.transcribe(str(wav), language=lang, vad_filter=True, initial_prompt=prompt, condition_on_previous_text=False)
    segs = [{"start": s.start, "end": s.end, "text": s.text} for s in it]
    if lang == "zh":
        import opencc
        cc, reps = opencc.OpenCC("s2twp"), load_replace()
        for s in segs:
            t = cc.convert(s["text"])
            for a, b in reps:
                t = t.replace(a, b)
            s["text"] = t
    return segs, f"faster-whisper {name}" + ("，OpenCC s2twp" if lang == "zh" else "")


def transcribe(ep, work, feeds=None):
    """→ (逐字稿 markdown, 秒數, 語言, 轉錄器)"""
    media = work / "media.bin"
    mb = fetch_audio(ep, media, feeds) / 1048576
    wav = work / "audio.wav"
    sh(["ffmpeg", "-y", "-loglevel", "error", "-i", str(media), "-vn", "-ac", "1", "-ar", "16000", str(wav)], timeout=1800)
    media.unlink(missing_ok=True)
    dur = max(0.0, (wav.stat().st_size - 44) / 32000.0)
    lang = ep.get("lang") if ep.get("lang") in ("zh", "en") else ("zh" if re.search(r"[一-鿿]", ep.get("title") or "") else "en")
    log(f"  音檔 {mb:.1f} MB、{dur / 60:.1f} 分鐘、語言 {lang}")
    t0 = time.time()
    if lang == "zh" and ep.get("asr") != "whisper":
        segs, spk = funasr(wav, work, dur)
        engine = "FunASR paraformer-zh＋fsmn-vad＋ct-punc" + ("＋cam++" if spk else "（分段）") + "，OpenCC s2twp"
    else:
        segs, engine = whisper(wav, lang)
    md = Y.segs_to_md(segs)
    if len(re.sub(r"\s|\[[\d:]+\]|〔說話者\d+〕", "", md)) < 200:
        raise RuntimeError("逐字稿太短，可能辨識失敗")
    log(f"  轉錄完成：{len(md)} 字元、耗時 {int(time.time() - t0)} 秒")
    return md, int(dur), lang, engine


# ───────────────────────── 筆記（Claude API） ─────────────────────────
def call_claude(system, user, key, model, max_tokens=8000):
    body = json.dumps({"model": model, "max_tokens": max_tokens, "system": system,
                       "messages": [{"role": "user", "content": user}]}).encode("utf-8")
    req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, method="POST", headers={
        "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"})
    last = None
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                d = json.loads(r.read().decode("utf-8"))
            return "".join(c.get("text", "") for c in d.get("content") or [] if c.get("type") == "text"), d.get("usage") or {}
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:300]
            last = RuntimeError(f"Claude API HTTP {e.code}：{msg}")
            if e.code in (400, 401, 403, 404):
                raise last
        except Exception as e:                      # noqa: BLE001
            last = e
        time.sleep(10 * (i + 1))
    raise last


def parse_json(text):
    s = str(text or "").strip()
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s)
    a, b = s.find("{"), s.rfind("}")
    if a < 0 or b <= a:
        raise ValueError("模型回覆不是 JSON")
    return json.loads(s[a:b + 1])


def apply_corrections(transcript, corrections, limit=40):
    """只套用逐字稿裡真的有的 from→to；回傳 (新逐字稿, 實際套用數)"""
    n = 0
    for c in (corrections or [])[:limit]:
        a, b = str((c or {}).get("from") or ""), str((c or {}).get("to") or "")
        if len(a) >= 2 and a != b and a in transcript and "\n" not in a + b and len(b) <= 40:
            transcript = transcript.replace(a, b); n += 1
    return transcript, n


def user_message(meta, transcript):
    body = transcript if len(transcript) <= LLM_CHARS else transcript[:LLM_CHARS] + "\n\n【以下逐字稿過長已截斷】"
    return "\n".join([
        f"節目：{meta['show']}", f"集數標題：{meta['title']}", f"發布日期：{meta['published']}",
        f"時長：{MP.dur_text(meta['duration_sec'])}", f"節目說明（僅供參考，可能含廣告）：{(meta.get('description') or '')[:1200]}",
        "", "<逐字稿>", body, "</逐字稿>"])


def write_note(meta, transcript, key, model):
    system = (HERE / "prompt.md").read_text(encoding="utf-8")
    msg = user_message(meta, transcript)
    note, errs, usage_all = None, [], []
    for attempt in range(3):
        u = msg if not errs else msg + "\n\n上一版 JSON 沒通過檢查，請修正後重新輸出完整 JSON：\n- " + "\n- ".join(errs)
        text, usage = call_claude(system, u, key, model)
        usage_all.append(usage)
        try:
            note = parse_json(text)
        except ValueError as e:
            errs = [str(e)]; continue
        copy, slash = MP.build_copy(meta, note, now_tpe().strftime("%Y%m%d"))
        errs = MP.validate(copy, slash, note, meta)
        if not errs:
            break
        log(f"  第 {attempt + 1} 版未通過：{'；'.join(errs)[:300]}")
    if errs:
        raise RuntimeError("筆記三次都沒通過驗證：" + "；".join(errs)[:500])
    tin = sum(int(u.get("input_tokens") or 0) for u in usage_all)
    tout = sum(int(u.get("output_tokens") or 0) for u in usage_all)
    log(f"  Claude {model}：{len(usage_all)} 次呼叫、輸入 {tin} tokens、輸出 {tout} tokens")
    return note


def slim_entry(entry, cards):
    c = entry.get("cornell") or {}
    pub = str(entry.get("published") or "")[:10]
    return {"id": entry["id"], "code": entry.get("code") or "", "show": entry.get("show") or "", "title": str(entry.get("title") or "")[:200],
            "url": entry.get("url") if str(entry.get("url") or "").startswith("https://") else "",
            "published": pub, "date": pub.replace("-", "."), "duration": entry.get("duration") or "",
            "category": entry.get("category") or "", "headline": str(entry.get("headline") or "")[:120], "language": entry.get("language") or "",
            "summary": [str(x)[:200] for x in (entry.get("summary") or [])][:5],
            "cornell": {"rows": [{"cue": str(r.get("cue", ""))[:40], "note": str(r.get("note", ""))[:240]} for r in (c.get("rows") or [])][:6],
                        "summary": str(c.get("summary") or "")[:240]},
            "cards": cards, "added": entry.get("added") or ""}


def merge_index(entry):
    d = json.loads(DATA.read_text(encoding="utf-8")) if DATA.exists() else {"items": []}
    items = [x for x in d.get("items") or [] if x.get("id") != entry["id"]] + [entry]
    items.sort(key=lambda x: (x.get("added", ""), x.get("published", ""), x.get("id", "")), reverse=True)
    items = items[:MAX_ITEMS]
    keep = {p.split("/")[-1] for x in items for p in (x.get("cards") or {}).values() if p}
    if CARDS.is_dir():
        for f in CARDS.glob("*.png"):
            if f.name not in keep:
                f.unlink()
    DATA.write_text(json.dumps({"updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "items": items},
                               ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def package(meta, transcript, note, content_dir, work):
    """make_package.py → content/pn-<ID>/<D>/、assets/podnotes/、data/podnotes.json"""
    D = now_tpe().strftime("%Y%m%d")
    inbox = work / "inbox" / meta["id"]; inbox.mkdir(parents=True, exist_ok=True)
    for name, obj in (("meta.json", meta), ("note.json", note)):
        (inbox / name).write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    (inbox / "transcript.md").write_text(transcript, encoding="utf-8")
    out = work / "out"
    sh([sys.executable, str(HERE / "make_package.py"), str(inbox), "--out", str(out), "--date", D,
        "--produced-by", "podnotes.yml（GitHub Actions）"], timeout=600)
    pkg = out / D / "pilotone" / meta["id"]
    dest = Path(content_dir) / "content" / f"pn-{meta['id']}" / D
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    for f in pkg.iterdir():
        if f.is_file():
            shutil.copy2(f, dest / f.name)
    CARDS.mkdir(parents=True, exist_ok=True)
    cards = {}
    for k in ("fb", "ig"):
        src = pkg / f"PodNotes_{meta['id']}_{k.upper()}.png"
        site = f"assets/podnotes/{meta['id']}_{k.upper()}.png"
        shutil.copy2(src, REPO / site)
        cards[k] = site
    entry = json.loads((out / "index_entry.json").read_text(encoding="utf-8"))
    merge_index(slim_entry(entry, cards))
    return f"content/pn-{meta['id']}/{D}"


# ───────────────────────── Firestore ─────────────────────────
def firestore():
    from google.cloud import firestore as fs
    from google.oauth2 import service_account
    info = json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT"])
    creds = service_account.Credentials.from_service_account_info(info)
    return fs.Client(project=info["project_id"], credentials=creds)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--content-dir", required=True, help="content 分支的工作目錄")
    ap.add_argument("--episode", default="", help="只處理這個節目代碼的最新一集（不看時間窗）")
    ap.add_argument("--force", action="store_true", help="已處理過也重做")
    ap.add_argument("--max", type=int, default=6, help="本輪最多處理幾集")
    ap.add_argument("--retry-failed", action="store_true", help="近 14 天失敗的集數全部重新自動分析（失敗次數歸零）")
    a = ap.parse_args()
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    model = os.environ.get("PODNOTES_MODEL", "").strip() or "claude-sonnet-5-5"
    db = firestore()
    sd = db.collection(SHOWS_DOC[0]).document(SHOWS_DOC[1]).get()
    shows_doc = sd.to_dict() if sd.exists else None
    shows = enabled_shows(shows_doc)
    feeds = all_feeds(shows_doc)                     # feeds.json＋後台新增／修改／刪除的節目
    log(f"啟用節目 {len(shows)} 個：{'、'.join(s['show'] for s in shows)}｜筆記引擎：{model if key else '未設定 ANTHROPIC_API_KEY（只轉錄）'}")
    ids_states = {}
    now = now_tpe()
    # 先讀候選集數的狀態（plan 需要）
    todo = []
    for show in shows:
        if a.episode and show["code"] != a.episode:
            continue
        todo.append(show)
    states = {d.id: d.to_dict() for d in db.collection(COLL).where("stage", "in", ["transcribed", "noted", "failed"]).limit(500).stream()}
    auto = plan(todo, states, now, only=a.episode or None, force=a.force)
    manual = []
    if not a.episode:                                # 手動指定節目代碼的執行不處理後台「手動新增」
        mref, sref = (db.collection(c).document(d) for c, d in (MANUAL_DOC, MANUAL_STATUS_DOC))
        md, ms = mref.get(), sref.get()
        reqs = clean_requests(md.to_dict() if md.exists else None)
        if reqs or ms.exists:
            taken = {ep["id"]: ep["audio_url"] for ep, _ in auto}
            manual, status = plan_manual(reqs, (ms.to_dict() or {}).get("items") if ms.exists else {}, states, feeds, taken,
                                         datetime.now(timezone.utc).isoformat(timespec="seconds"))
            for it in status.values():                # 重新解析後換了集數ID：清掉舊 ID 沒有逐字稿的失敗紀錄
                old = it.pop("replaces", "")
                if old and (states.get(old) or {}).get("stage") == "failed" and not (states.get(old) or {}).get("transcript"):
                    db.collection(COLL).document(old).delete()
                    states.pop(old, None)
                    log(f"手動新增：集數改為 {it.get('episodeId')}，移除舊的失敗紀錄 {old}")
            sref.set({"items": status, "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")})
            ids = {ep["id"] for ep, _ in manual}
            auto = [j for j in auto if j[0]["id"] not in ids]
            log(f"後台手動新增 {len(reqs)} 筆：本輪處理 {len(manual)} 集")
    retry = []
    if not a.episode:                                # 後台「處理進度」的自動分析／人工分析（或 --retry-failed）
        rd = db.collection(RETRY_DOC[0]).document(RETRY_DOC[1]).get()
        reqs = pending_retries(clean_retries(rd.to_dict() if rd.exists else None), states)
        if a.retry_failed:
            have = {r["id"] for r in reqs}
            reqs += [r for r in failed_retries(states, datetime.now(timezone.utc).isoformat(timespec="seconds")) if r["id"] not in have]
        if reqs:
            inputs = {}
            for r in reqs:
                if r["mode"] == "manual":
                    d = db.collection(INPUT_COLL).document(r["id"]).get()
                    inputs[r["id"]] = (d.to_dict() or {}).get("transcript") if d.exists else ""
            retry, errs = plan_retries(reqs, states, feeds, inputs)
            at = {r["id"]: r["at"] for r in reqs}
            for eid, msg in errs.items():
                db.collection(COLL).document(eid).set({"id": eid, "stage": "failed", "error": msg, "retryAt": at[eid],
                                                       "syncedAt": datetime.now(timezone.utc).isoformat()}, merge=True)
                log(f"✗ 重新分析 {eid}：{msg}")
            log(f"後台重新分析 {len(reqs)} 集：本輪處理 {len(retry)} 集")
    seen, jobs = set(), []
    for ep, action in retry + manual + auto:         # 後台重新分析＞手動新增＞自動選集，同一集只做一次
        if ep["id"] not in seen:
            seen.add(ep["id"])
            jobs.append((ep, action))
    jobs = jobs[: a.max]
    if not jobs:
        log("沒有要處理的集數"); return
    done = {"transcribed": 0, "noted": 0, "failed": 0}
    for ep, action in jobs:
        ref = db.collection(COLL).document(ep["id"])
        st = states.get(ep["id"]) or {}
        log(f"▶ {ep['id']}｜{ep['show']}｜{ep['title']}｜{action}")
        work = Path(tempfile.mkdtemp(prefix="pn-"))
        if ep.get("retry_at"):                          # 後台按了重新分析：失敗次數歸零、記下已處理這次請求
            ref.set({"retryAt": ep["retry_at"], "attempts": 0}, merge=True)
            st = dict(st, attempts=0)
        try:
            if action == "manual":
                md = ep["manual_text"]
                st = {"id": ep["id"], "code": ep["code"], "show": ep["show"], "title": ep["title"], "published": ep["published"],
                      "durationSec": int(st.get("durationSec") or ep.get("duration_sec") or 0), "language": guess_lang(md),
                      "transcriber": "人工分析（後台貼上）", "url": ep.get("url") or "", "audioUrl": ep.get("audio_url") or "",
                      "description": (ep.get("description") or "")[:2000], "transcript": md, "chars": len(md), "truncated": False,
                      "stage": "transcribed", "attempts": 0, "error": "", "retryAt": ep["retry_at"], "manual": True,
                      "syncedAt": datetime.now(timezone.utc).isoformat()}
                ref.set(st)
                done["transcribed"] += 1
            if action == "transcribe":
                md, dur, lang, engine = transcribe(ep, work, feeds)
                st = {"id": ep["id"], "code": ep["code"], "show": ep["show"], "title": ep["title"], "published": ep["published"],
                      "durationSec": dur, "language": lang, "transcriber": engine, "url": ep.get("url") or "",
                      "audioUrl": ep["audio_url"], "description": (ep.get("description") or "")[:2000],
                      "transcript": md[:MAX_TRANSCRIPT], "chars": len(md), "truncated": len(md) > MAX_TRANSCRIPT,
                      "stage": "transcribed", "attempts": 0, "error": "", "syncedAt": datetime.now(timezone.utc).isoformat()}
                ref.set(st)
                done["transcribed"] += 1
            if not key:
                continue
            meta = {"id": ep["id"], "code": ep["code"], "show": ep["show"], "title": ep["title"], "url": ep.get("url") or "",
                    "audio_url": ep["audio_url"], "published": ep["published"], "duration_sec": int(st.get("durationSec") or ep.get("duration_sec") or 0),
                    "language": st.get("language") or "", "transcriber": st.get("transcriber") or "", "description": st.get("description") or ""}
            note = write_note(meta, st["transcript"], key, model)
            fixed, n = apply_corrections(st["transcript"], note.get("corrections"))
            rel = package(meta, fixed, note, a.content_dir, work)
            ref.update({"transcript": fixed[:MAX_TRANSCRIPT], "chars": len(fixed), "stage": "noted", "corrections": n,
                        "headline": note.get("headline") or "", "check": [str(x)[:200] for x in (note.get("check") or [])][:20],
                        "notedAt": datetime.now(timezone.utc).isoformat(), "noteModel": model,
                        "transcriber": (st.get("transcriber") or "") + f"，Claude 校正 {n} 處"})
            done["noted"] += 1
            log(f"  ✓ 筆記完成、校正 {n} 處、送審包 {rel}")
        except Exception as e:                      # noqa: BLE001  單集失敗不影響其他集
            done["failed"] += 1
            msg = str(e)[:500]
            log(f"  ✗ {ep['id']} 失敗：{msg}")
            prev = int(st.get("attempts") or 0) + 1
            if isinstance(e, TransientError):           # 對方主機暫時性錯誤：不讓它用掉失敗次數上限，下一輪一定再試
                prev = min(prev, MAX_ATTEMPTS - 1)
            if st.get("stage") == "transcribed" and st.get("transcript"):
                ref.update({"attempts": prev, "error": msg})          # 已有逐字稿：保留 transcribed，下輪再試筆記
                if prev >= MAX_ATTEMPTS + 1:
                    ref.update({"stage": "failed"})
            else:
                ref.set({"id": ep["id"], "code": ep.get("code") or "", "show": ep["show"], "title": ep["title"], "published": ep["published"],
                         "url": ep.get("url") or "", "audioUrl": ep.get("audio_url") or "", "stage": "failed", "attempts": prev, "error": msg, "syncedAt": datetime.now(timezone.utc).isoformat()}, merge=True)
        finally:
            shutil.rmtree(work, ignore_errors=True)
    log(f"本輪：轉錄 {done['transcribed']}、筆記 {done['noted']}、失敗 {done['failed']}")
    gh = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh:
        with open(gh, "a", encoding="utf-8") as f:
            f.write(f"### 常聽 Podcast 重點筆記\n- 轉錄 {done['transcribed']} 集、筆記 {done['noted']} 集、失敗 {done['failed']} 集\n"
                    + ("" if key else "- 尚未設定 `ANTHROPIC_API_KEY`：只轉錄並保存逐字稿，設定後下一輪補做筆記\n"))


if __name__ == "__main__":
    main()
