"""常聽 Podcast 重點筆記 · 雲端管線測試：python3 -m unittest scripts/podnotes/test_pipeline.py（不連網、不碰 Firestore）"""
import json, sys, tempfile, unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pipeline as P  # noqa: E402

TPE = timezone(timedelta(hours=8))
RSS = b"""<?xml version="1.0"?><rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
<item><title>A today</title><pubDate>Tue, 24 Nov 2026 00:30:00 GMT</pubDate><link>https://ex.com/a</link><enclosure url="https://cdn/a.mp3"/><itunes:duration>1800</itunes:duration></item>
<item><title>B yesterday</title><pubDate>Mon, 23 Nov 2026 00:30:00 GMT</pubDate><enclosure url="https://cdn/b.mp3"/></item>
</channel></rss>"""
SHOW = {"show": "游庭皓的財經皓角", "code": "yutinghao", "feed": "https://f", "lang": "zh", "notes": True}
NOW = datetime(2026, 11, 24, 12, 0, tzinfo=TPE)
META = {"id": "yutinghao-20261124", "code": "yutinghao", "show": "游庭皓的財經皓角", "title": "A today", "url": "https://ex.com/a",
        "audio_url": "https://cdn/a.mp3", "published": "2026-11-24", "duration_sec": 1800}
GOOD = {"corrections": [{"from": "輝打", "to": "輝達"}], "headline": "輝達一週狂飆 31%，3 個訊號告訴你：回檔還是泡沫？",
        "summary": ["a", "b", "c"], "cornell": {"rows": [{"cue": f"c{i}", "note": f"n{i}"} for i in range(4)], "summary": "總結"},
        "posts": {"fb": "FB 文案" * 20, "ig": "IG 文案" * 20, "threads": "Threads 文案" * 10}, "hashtags": ["#台股"], "category": "理財", "check": []}


class PlanTest(unittest.TestCase):
    def run_plan(self, states, **kw):
        with mock.patch.object(P, "fetch", lambda url, timeout=60: RSS):
            return [(e["id"], act) for e, act in P.plan([SHOW], states, NOW, **kw)]

    def test_latest_day_only(self):
        self.assertEqual(self.run_plan({}), [("yutinghao-20261124", "transcribe")])    # 昨天那集不補做

    def test_stage_decides_action(self):
        self.assertEqual(self.run_plan({"yutinghao-20261124": {"stage": "noted"}}), [])
        self.assertEqual(self.run_plan({"yutinghao-20261124": {"stage": "transcribed", "transcript": "x"}}), [("yutinghao-20261124", "note")])
        self.assertEqual(self.run_plan({"yutinghao-20261124": {"stage": "failed", "attempts": 1}}), [("yutinghao-20261124", "transcribe")])
        self.assertEqual(self.run_plan({"yutinghao-20261124": {"stage": "failed", "attempts": 2}}), [])
        self.assertEqual(self.run_plan({"yutinghao-20261124": {"stage": "noted"}}, force=True), [("yutinghao-20261124", "transcribe")])

    def test_enabled_shows_remote_overrides_feeds(self):
        codes = [s["code"] for s in P.enabled_shows(None)]
        self.assertEqual(sorted(codes), ["ailanren", "yutinghao", "zhaohua"])
        codes = [s["code"] for s in P.enabled_shows({"items": [{"code": "zhaohua", "enabled": False}, {"code": "gooaye", "enabled": True}]})]
        self.assertEqual(sorted(codes), ["ailanren", "gooaye", "yutinghao"])

    def test_merge_feeds_backend_crud(self):
        """後台「啟用節目」可新增／修改／刪除節目；不合法的欄位值丟掉、沿用 feeds.json"""
        base = [{"show": "甲", "code": "aa", "feed": "https://a/rss", "lang": "zh", "notes": True},
                {"show": "乙", "code": "bb", "feed": "https://b/rss", "lang": "zh", "notes": False},
                {"show": "丙", "code": "cc", "feed": "https://c/rss", "lang": "en", "notes": True}]
        doc = {"items": [
            {"code": "aa", "enabled": True, "show": "甲（改名）", "feed": "javascript:alert(1)", "lang": "xx", "asr": "whisper", "maxLines": "3"},
            {"code": "bb", "enabled": False, "removed": True},
            {"code": "new1", "enabled": True, "show": "新節目", "feed": "https://n/rss", "lang": "en", "evil": "x"},
            {"code": "new2", "enabled": True, "feed": "https://x/rss"},          # 沒有名稱 → 不收
            {"code": "BAD CODE", "enabled": True, "show": "壞代碼"},
            "not-a-dict",
        ]}
        got = {f["code"]: f for f in P.merge_feeds(base, doc)}
        self.assertEqual(list(got), ["aa", "cc", "new1"])
        self.assertEqual((got["aa"]["show"], got["aa"]["feed"], got["aa"]["lang"], got["aa"]["asr"], got["aa"]["maxLines"]),
                         ("甲（改名）", "https://a/rss", "zh", "whisper", 3))
        self.assertEqual((got["cc"]["notes"], got["cc"]["lang"]), (True, "en"))     # 後台沒設定 → 看 feeds.json
        self.assertEqual((got["new1"]["show"], got["new1"]["feed"], got["new1"]["lang"], got["new1"]["notes"]), ("新節目", "https://n/rss", "en", True))
        self.assertNotIn("evil", got["new1"])
        self.assertEqual([f["code"] for f in P.merge_feeds(base, None)], ["aa", "bb", "cc"])
        # 內建清單＋後台：啟用中的節目含後台新增者
        codes = [s["code"] for s in P.enabled_shows({"items": [{"code": "pod9", "enabled": True, "show": "九", "feed": "https://9/rss"},
                                                              {"code": "yutinghao", "enabled": True, "removed": True}]})]
        self.assertEqual(sorted(codes), ["ailanren", "pod9", "zhaohua"])


ITUNES = json.dumps({"resultCount": 3, "results": [
    {"wrapperType": "track", "kind": "podcast", "collectionId": 1500000001, "collectionName": "Some Other Show", "feedUrl": "https://other/feed.xml"},
    {"wrapperType": "podcastEpisode", "kind": "podcast-episode", "trackId": 1000700000001, "trackName": "EP88 AI agents", "collectionName": "Some Other Show",
     "releaseDate": "2026-11-27T17:30:00Z", "episodeUrl": "https://cdn/ep88.mp3", "trackTimeMillis": 1800000,
     "trackViewUrl": "https://podcasts.apple.com/us/podcast/ep88/id1500000001?i=1000700000001", "description": "<p>hi</p>", "episodeGuid": "g88"},
    {"wrapperType": "podcastEpisode", "trackId": 1000700000002, "trackName": "EP87", "releaseDate": "2026-11-20T17:30:00Z", "episodeUrl": "https://cdn/ep87.mp3"},
]}).encode("utf-8")
FEEDS = [SHOW, {"show": "沒有RSS", "code": "norss", "feed": ""}]
REQ = {"rid": "abc123", "kind": "rss", "code": "yutinghao", "date": "2026-11-23", "keyword": "", "retry": ""}


def req(**kw):
    return P.clean_requests({"items": [dict(REQ, **kw)]})[0]


class ManualTest(unittest.TestCase):
    """後台「手動新增」：aurora_podnotes/manual → 解析成集數、與自動選集不重複、狀態回寫"""

    def plan(self, reqs, status=None, states=None, taken=None):
        with mock.patch.object(P, "fetch", lambda url, timeout=60: ITUNES if "itunes.apple.com" in url else RSS):
            jobs, new = P.plan_manual(reqs, status or {}, states or {}, FEEDS, taken if taken is not None else {}, "T")
        return [(e["id"], act) for e, act in jobs], new

    def test_clean_requests_drops_invalid(self):
        out = P.clean_requests({"items": [REQ, dict(REQ), dict(REQ, rid="x"), dict(REQ, rid="zzzzzz", kind="evil"), "str", dict(REQ, rid="okokok", date=20261123)]})
        self.assertEqual([r["rid"] for r in out], ["abc123", "okokok"])            # 重複 rid、太短、未知 kind 都丟掉
        self.assertEqual(out[1]["date"], "20261123")

    def test_rss_by_date_ignores_time_window_and_enabled_setting(self):
        jobs, new = self.plan([req()])                                             # 昨天那集：自動選集不會補做，手動可以
        self.assertEqual(jobs, [("yutinghao-20261123", "transcribe")])
        st = new["abc123"]
        self.assertEqual((st["state"], st["episodeId"], st["title"], st["ep"]["audio_url"]), ("resolved", "yutinghao-20261123", "B yesterday", "https://cdn/b.mp3"))
        json.dumps(new)                                                            # 可直接寫進 Firestore

    def test_rss_by_keyword_and_not_found(self):
        self.assertEqual(self.plan([req(date="", keyword="a TODAY")])[0], [("yutinghao-20261124", "transcribe")])
        jobs, new = self.plan([req(date="2026-11-01")])
        self.assertEqual(jobs, [])
        self.assertEqual((new["abc123"]["state"], new["abc123"]["attempts"]), ("failed", 1))
        self.assertIn("找不到", new["abc123"]["error"])
        self.assertIn("沒有節目代碼", self.plan([req(code="norss")])[1]["abc123"]["error"])
        self.assertIn("請指定", self.plan([req(date="")])[1]["abc123"]["error"])

    def test_resolve_failure_stops_after_attempts_until_retry(self):
        r = req(date="2026-11-01")
        stuck = {"abc123": {"state": "failed", "attempts": P.MANUAL_RESOLVE_ATTEMPTS, "error": "x", "retry": ""}}
        with mock.patch.object(P, "fetch", side_effect=AssertionError("不該再抓 RSS")):
            jobs, new = P.plan_manual([r], stuck, {}, FEEDS, {}, "T")
        self.assertEqual((jobs, new), ([], stuck))
        jobs, new = self.plan([req(date="2026-11-23", retry="2026-11-29T00:00:00Z")], stuck)   # 後台改日期並按重試
        self.assertEqual(jobs, [("yutinghao-20261123", "transcribe")])
        self.assertEqual(new["abc123"]["retry"], "2026-11-29T00:00:00Z")

    def test_stage_decides_action_and_resolved_ep_is_reused(self):
        _, new = self.plan([req()])
        for states, want in (({"yutinghao-20261123": {"stage": "noted", "audioUrl": "https://cdn/b.mp3"}}, []),
                             ({"yutinghao-20261123": {"stage": "transcribed", "transcript": "x"}}, [("yutinghao-20261123", "note")]),
                             ({"yutinghao-20261123": {"stage": "failed", "attempts": 2}}, []),
                             ({"yutinghao-20261123": {"stage": "failed", "attempts": 1}}, [("yutinghao-20261123", "transcribe")])):
            with mock.patch.object(P, "fetch", side_effect=AssertionError("已解析過不該再抓")):
                jobs, _ = P.plan_manual([req()], new, states, FEEDS, {}, "T")
            self.assertEqual([(e["id"], a) for e, a in jobs], want)
        with mock.patch.object(P, "fetch", side_effect=AssertionError):                 # 重試：已完成的也重做
            jobs, n2 = P.plan_manual([req(retry="r1")], new, {"yutinghao-20261123": {"stage": "noted"}}, FEEDS, {}, "T")
        self.assertEqual([(e["id"], a) for e, a in jobs], [("yutinghao-20261123", "transcribe")])
        self.assertEqual(n2["abc123"]["retry"], "r1")

    def test_same_day_other_episode_gets_suffix_and_same_audio_dedupes(self):
        other = {"yutinghao-20261123": {"stage": "noted", "audioUrl": "https://cdn/another.mp3"}}
        jobs, new = self.plan([req()], states=other)
        self.assertEqual(jobs, [("yutinghao-2-20261123", "transcribe")])
        self.assertRegex("pn-" + new["abc123"]["episodeId"], r"^pn-([a-z0-9][a-z0-9-]{1,30}-\d{8})$")   # ingest-core 的主題家族規則
        jobs, _ = self.plan([req(date="2026-11-24")], taken={"yutinghao-20261124": "https://cdn/a.mp3"})   # 自動選集本輪已排同一集
        self.assertEqual(jobs, [])
        jobs, _ = self.plan([req(), req(rid="second1")])                               # 兩筆請求指到同一集
        self.assertEqual(jobs, [("yutinghao-20261123", "transcribe")])

    def test_apple_link(self):
        link = "https://podcasts.apple.com/us/podcast/ep88-ai-agents/id1500000001?i=1000700000001"
        jobs, new = self.plan([req(kind="apple", link=link, code="")])
        self.assertEqual(jobs, [("ap1500000001-20261128", "transcribe")])               # 17:30Z＝台北隔天 01:30
        ep = new["abc123"]["ep"]
        self.assertEqual((ep["show"], ep["title"], ep["audio_url"], ep["duration_sec"], ep["lang"], ep["description"].strip()),
                         ("Some Other Show", "EP88 AI agents", "https://cdn/ep88.mp3", 1800, "en", "hi"))
        self.assertIn("單集連結", self.plan([req(kind="apple", link="https://podcasts.apple.com/tw/podcast/x/id1500000001")])[1]["abc123"]["error"])
        self.assertIn("查不到", self.plan([req(kind="apple", link=link.replace("0001?i=1000700000001", "0001?i=999"))])[1]["abc123"]["error"])
        known = [dict(SHOW, feed="https://OTHER/feed.xml/")]                           # RSS 與 feeds.json 相同 → 沿用該節目代碼與設定
        with mock.patch.object(P, "fetch", lambda url, timeout=60: ITUNES):
            jobs, _ = P.plan_manual([req(kind="apple", link=link)], {}, {}, known, {}, "T")
        self.assertEqual(jobs[0][0]["id"], "yutinghao-20261128")

    def test_direct_audio(self):
        a = dict(kind="audio", code="myshow", show="我的節目", title="第 1 集", audioUrl="https://cdn/x.mp3", published="2026-11-20", lang="zh")
        jobs, new = self.plan([req(**a)])
        self.assertEqual(jobs, [("myshow-20261120", "transcribe")])
        self.assertEqual((new["abc123"]["ep"]["show"], new["abc123"]["ep"]["lang"]), ("我的節目", "zh"))
        jobs, new = self.plan([req(**dict(a, code="yutinghao"))])                      # 常聽節目：節目名稱與語言取自 feeds.json
        self.assertEqual(new["abc123"]["ep"]["show"], "游庭皓的財經皓角")
        for bad, why in ((dict(a, audioUrl="http://cdn/x.mp3"), "https"), (dict(a, title=""), "標題"), (dict(a, code="Bad Code"), "節目代碼"), (dict(a, published="11/20"), "日期")):
            self.assertIn(why, self.plan([req(**bad)])[1]["abc123"]["error"])

    def test_episode_page_url_of_known_show_resolves_via_rss(self):
        """2026-11-29：音檔網址貼成單集網頁 → ffmpeg Invalid data。常聽節目改由 RSS 對出音檔與實際發布日期"""
        P._FEED_ITEMS.clear()
        a = dict(kind="audio", code="yutinghao", title="自訂標題", audioUrl="https://ex.com/a?utm=1", published="2026-11-29")
        jobs, new = self.plan([req(**a)])
        ep = new["abc123"]["ep"]
        self.assertEqual((jobs, ep["audio_url"], ep["published"], ep["title"], ep["url"]),
                         ([("yutinghao-20261124", "transcribe")], "https://cdn/a.mp3", "2026-11-24", "自訂標題", "https://ex.com/a"))
        jobs, new = self.plan([req(**dict(a, audioUrl="https://open.spotify.com/episode/xyz", title="b YESTERDAY"))])   # 網址對不到 → 標題
        self.assertEqual((jobs, new["abc123"]["ep"]["audio_url"]), ([("yutinghao-20261123", "transcribe")], "https://cdn/b.mp3"))
        _, new = self.plan([req(**dict(a, audioUrl="https://open.spotify.com/episode/xyz", title="對不到的標題哦哦"))])
        self.assertIn("Spotify", new["abc123"]["error"])
        jobs, new = self.plan([req(**dict(a, code="myshow", audioUrl="https://host/ep/1"))])            # 非常聽節目：照填的資料，下載時再從網頁找
        self.assertEqual((jobs, new["abc123"]["ep"]["url"]), ([("myshow-20261129", "transcribe")], "https://host/ep/1"))
        link = "https://podcasts.apple.com/us/podcast/ep88-ai-agents/id1500000001?i=1000700000001"     # Apple 單集連結貼在音檔網址欄
        self.assertEqual(self.plan([req(**dict(a, audioUrl=link))])[0], [("ap1500000001-20261128", "transcribe")])

    def test_failed_page_url_request_is_reresolved_and_old_failure_replaced(self):
        P._FEED_ITEMS.clear()
        r = req(kind="audio", code="yutinghao", title="自訂標題", audioUrl="https://ex.com/a", published="2026-11-29")
        old = {"id": "yutinghao-20261129", "code": "yutinghao", "show": "游庭皓的財經皓角", "title": "自訂標題", "audio_url": "https://ex.com/a",
               "published": "2026-11-29", "url": "", "lang": "zh"}
        status = {"abc123": {"state": "resolved", "episodeId": old["id"], "ep": old, "retry": ""}}
        jobs, new = self.plan([r], status=status, states={old["id"]: {"stage": "failed", "attempts": 1}})
        self.assertEqual((jobs, new["abc123"]["replaces"], new["abc123"]["ep"]["audio_url"]),
                         ([("yutinghao-20261124", "transcribe")], "yutinghao-20261129", "https://cdn/a.mp3"))
        done = {"abc123": dict(status["abc123"])}                                                      # 已轉錄的不重新解析
        jobs, new = self.plan([r], status=done, states={old["id"]: {"stage": "transcribed", "transcript": "x"}})
        self.assertEqual((jobs, "replaces" in new["abc123"]), ([("yutinghao-20261129", "note")], False))

    def test_removed_requests_are_pruned_from_status(self):
        _, new = self.plan([req()], status={"gone99": {"state": "resolved"}})
        self.assertEqual(list(new), ["abc123"])


class DownloadRetryTest(unittest.TestCase):
    """音檔主機暫時性錯誤（如 SoundCloud HTTP 500）：同一輪重試，重試完丟 TransientError"""

    def run_dl(self, outcomes):
        import urllib.error
        seq, waits = list(outcomes), []
        def once(url, dest, max_mb):
            o = seq.pop(0)
            if isinstance(o, int):
                raise urllib.error.HTTPError(url, o, "err", {}, None)
            if isinstance(o, Exception):
                raise o
            return o
        with mock.patch.object(P, "_download_once", once):
            return P.download("https://cdn/a.mp3", "x", sleep=waits.append), waits

    def test_retries_5xx_then_succeeds(self):
        out, waits = self.run_dl([500, 503, (123, "audio/mpeg")])
        self.assertEqual((out, waits), ((123, "audio/mpeg"), [5, 20]))

    def test_gives_up_as_transient(self):
        with self.assertRaisesRegex(P.TransientError, "暫時性錯誤"):
            self.run_dl([500, 502, TimeoutError("t"), 500])

    def test_permanent_errors_not_retried(self):
        import urllib.error
        with self.assertRaises(urllib.error.HTTPError):
            self.run_dl([404, (1, "audio/mpeg")])
        with self.assertRaisesRegex(RuntimeError, "超過"):
            self.run_dl([RuntimeError("音檔超過 600 MB")])


class DownloadTest(unittest.TestCase):
    """音檔網址其實是網頁時：從網頁／RSS 找出真正的音檔"""
    PAGE = ('<!DOCTYPE html><html><head><title>x</title></head><body><script>self.__next_f.push([1,"{\\"audio\\":'
            '\\"https://file.cdn.firstory.me/Record/u1/abc.mp3\\",\\"t\\":1}"])</script></body></html>').encode()
    MP3 = b"ID3\x04" + b"\x00" * 20000

    def run_fetch(self, table, ep, feeds=None):
        calls = []
        def fake(url, dest, max_mb=600):
            calls.append(url)
            body, ctype = table[url]
            Path(dest).write_bytes(body)
            return len(body), ctype
        with tempfile.TemporaryDirectory() as d, mock.patch.object(P, "download", fake), \
                mock.patch.object(P, "fetch", lambda url, timeout=60: RSS):
            return P.fetch_audio(ep, Path(d) / "media.bin", feeds), calls

    def test_real_audio_passes_through(self):
        n, calls = self.run_fetch({"https://cdn/a.mp3": (self.MP3, "audio/mpeg")}, {"audio_url": "https://cdn/a.mp3"})
        self.assertEqual((n, calls), (len(self.MP3), ["https://cdn/a.mp3"]))
        n, _ = self.run_fetch({"https://cdn/a": (self.MP3, "text/plain")}, {"audio_url": "https://cdn/a"})   # Content-Type 亂標但檔頭是音檔
        self.assertEqual(n, len(self.MP3))

    def test_episode_page_falls_back_to_embedded_audio(self):
        ep = {"audio_url": "https://open.firstory.fm/story/s1", "code": "x", "title": "t"}
        n, calls = self.run_fetch({ep["audio_url"]: (self.PAGE, "text/html"),
                                   "https://file.cdn.firstory.me/Record/u1/abc.mp3": (self.MP3, "audio/mpeg")}, ep)
        self.assertEqual((n, calls[1], ep["audio_src"]), (len(self.MP3), "https://file.cdn.firstory.me/Record/u1/abc.mp3", calls[1]))

    def test_page_without_audio_uses_rss_title_or_explains(self):
        P._FEED_ITEMS.clear()
        html = (b"<html><body>no audio here</body></html>" + b" " * 20000, "text/html")
        ep = {"audio_url": "https://open.spotify.com/episode/x", "code": "yutinghao", "title": "A today"}
        n, calls = self.run_fetch({ep["audio_url"]: html, "https://cdn/a.mp3": (self.MP3, "audio/mpeg")}, ep, [SHOW])
        self.assertEqual(calls[1], "https://cdn/a.mp3")
        with self.assertRaisesRegex(RuntimeError, "是網頁、不是音檔"):
            self.run_fetch({"https://h/p": html}, {"audio_url": "https://h/p", "code": "none", "title": "zzzzzzzz"}, [SHOW])
        with self.assertRaisesRegex(RuntimeError, "太小"):
            self.run_fetch({"https://cdn/s.mp3": (b"ID3" + b"0" * 100, "audio/mpeg")}, {"audio_url": "https://cdn/s.mp3"})

    def test_audio_from_page_variants(self):
        self.assertEqual(P.audio_from_page('<meta property="og:audio" content="https://c/x.m4a?a=1&amp;b=2">'), "https://c/x.m4a?a=1&b=2")
        self.assertEqual(P.audio_from_page('<audio controls src="/media/e1.mp3"></audio>', "https://h.com/ep/1"), "https://h.com/media/e1.mp3")
        self.assertEqual(P.audio_from_page('{"url":"https:\\/\\/c.io\\/a\\/b.mp3?x=1"}'), "https://c.io/a/b.mp3?x=1")
        self.assertEqual(P.audio_from_page("<html>nothing</html>"), "")


class NoteTest(unittest.TestCase):
    def test_parse_json_tolerates_fences(self):
        self.assertEqual(P.parse_json('```json\n{"a": 1}\n```'), {"a": 1})
        self.assertEqual(P.parse_json('好的：{"a": {"b": 2}} 以上'), {"a": {"b": 2}})
        with self.assertRaises(ValueError):
            P.parse_json("沒有 JSON")

    def test_apply_corrections_only_existing_and_safe(self):
        t, n = P.apply_corrections("[00:00] 輝打大漲，台雞電也漲。", [{"from": "輝打", "to": "輝達"}, {"from": "台雞電", "to": "台積電"},
                                    {"from": "不存在", "to": "x"}, {"from": "漲", "to": "跌"}, {"from": "大漲", "to": "a\nb"}])
        self.assertEqual(t, "[00:00] 輝達大漲，台積電也漲。")
        self.assertEqual(n, 2)                                     # 單字、換行、不存在的都不套用

    def test_write_note_retries_with_errors_then_passes(self):
        bad = dict(GOOD, posts={"fb": "同" * 50, "ig": "同" * 50, "threads": "同" * 50})
        calls = []
        def fake(system, user, key, model, max_tokens=8000):
            calls.append(user)
            return json.dumps(bad if len(calls) == 1 else GOOD, ensure_ascii=False), {"input_tokens": 10, "output_tokens": 5}
        with mock.patch.object(P, "call_claude", fake):
            note = P.write_note(META, "[00:00] 輝打", "k", "m")
        self.assertEqual(note["headline"], GOOD["headline"])
        self.assertEqual(len(calls), 2)
        self.assertIn("不可相同", calls[1])                         # 第二次帶著驗證錯誤重寫
        self.assertIn("<逐字稿>", calls[0])

    def test_write_note_gives_up_after_three(self):
        with mock.patch.object(P, "call_claude", lambda *a, **k: ("不是 JSON", {})):
            with self.assertRaises(RuntimeError):
                P.write_note(META, "x", "k", "m")

    def test_long_transcript_truncated_for_model(self):
        msg = P.user_message(META, "字" * (P.LLM_CHARS + 500))
        self.assertIn("已截斷", msg)
        self.assertLess(len(msg), P.LLM_CHARS + 1000)


class IndexTest(unittest.TestCase):
    def test_merge_index_replaces_and_prunes_cards(self):
        tmp = Path(tempfile.mkdtemp())
        data, cards = tmp / "podnotes.json", tmp / "cards"
        cards.mkdir()
        (cards / "old-20260101_IG.png").write_bytes(b"x")
        (cards / "yutinghao-20261124_IG.png").write_bytes(b"x")
        with mock.patch.object(P, "DATA", data), mock.patch.object(P, "CARDS", cards), mock.patch.object(P, "MAX_ITEMS", 2):
            data.write_text(json.dumps({"items": [{"id": "old-20260101", "added": "20260101", "cards": {"ig": "assets/podnotes/old-20260101_IG.png"}},
                                                  {"id": "x-20260102", "added": "20260102", "cards": {}}]}), encoding="utf-8")
            e = P.slim_entry({"id": "yutinghao-20261124", "published": "2026-11-24", "added": "20261124", "summary": ["a"] * 9,
                              "cornell": {"rows": [{"cue": "c", "note": "n"}], "summary": "s"}, "url": "javascript:x", "transcript": "不可外流"},
                             {"fb": "", "ig": "assets/podnotes/yutinghao-20261124_IG.png"})
            P.merge_index(e)
            d = json.loads(data.read_text(encoding="utf-8"))
        self.assertEqual([x["id"] for x in d["items"]], ["yutinghao-20261124", "x-20260102"])
        it = d["items"][0]
        self.assertEqual((it["date"], it["url"], len(it["summary"])), ("2026.11.24", "", 5))
        self.assertNotIn("transcript", json.dumps(d, ensure_ascii=False))
        self.assertEqual(sorted(f.name for f in cards.iterdir()), ["yutinghao-20261124_IG.png"])


class AsrTest(unittest.TestCase):
    def test_plan_carries_show_asr_and_dicts_exist(self):
        show = dict(SHOW, asr="whisper")
        with mock.patch.object(P, "fetch", lambda url, timeout=60: RSS):
            ep, act = P.plan([show], {}, NOW)[0]
        self.assertEqual(ep["asr"], "whisper")
        reps = P.load_replace()
        self.assertIn(("趙懷古惑仔", "兆華與股惑仔"), reps)
        self.assertTrue((P.HERE / "dict" / "熱詞.txt").exists())


class RetryTest(unittest.TestCase):
    """後台「處理進度」的自動分析／人工分析：aurora_podnotes/retry → 重新排入失敗的集數"""

    def plan(self, reqs, states, inputs=None):
        with mock.patch.object(P, "fetch", lambda url, timeout=60: RSS):
            jobs, errs = P.plan_retries(reqs, states, FEEDS, inputs or {})
        return [(e["id"], act, e["audio_url"]) for e, act in jobs], errs, jobs

    def test_clean_and_pending(self):
        reqs = P.clean_retries({"items": [{"id": "yutinghao-20261123", "mode": "auto", "at": "T1"}, {"id": "yutinghao-20261123", "mode": "manual", "at": "T2"},
                                          {"id": "bad id", "mode": "auto", "at": "T"}, {"id": "a1-20261123", "mode": "evil", "at": "T"}, "x"]})
        self.assertEqual(reqs, [{"id": "yutinghao-20261123", "mode": "auto", "at": "T1"}])
        self.assertEqual(P.pending_retries(reqs, {"yutinghao-20261123": {"retryAt": "T1"}}), [])     # 已處理過這次請求
        self.assertEqual(len(P.pending_retries(reqs, {"yutinghao-20261123": {"retryAt": "T0"}})), 1)

    def test_auto_resolves_old_failure_without_audio_from_rss(self):
        st = {"yutinghao-20261123": {"stage": "failed", "attempts": 2, "title": "B yesterday", "show": "游庭皓的財經皓角"}}
        got, errs, jobs = self.plan([{"id": "yutinghao-20261123", "mode": "auto", "at": "T"}], st)
        self.assertEqual((got, errs), ([("yutinghao-20261123", "transcribe", "https://cdn/b.mp3")], {}))
        self.assertEqual(jobs[0][0]["retry_at"], "T")

    def test_auto_uses_recorded_audio_and_reuses_transcript(self):
        st = {"x-1-20261101": {"stage": "failed", "code": "x-1", "audioUrl": "https://cdn/z.mp3", "title": "Z", "transcript": "t"}}
        got, errs, _ = self.plan([{"id": "x-1-20261101", "mode": "auto", "at": "T"}], st)
        self.assertEqual(got, [("x-1-20261101", "note", "https://cdn/z.mp3")])          # 已有逐字稿：只重寫筆記

    def test_auto_not_in_rss_reports_error(self):
        got, errs, _ = self.plan([{"id": "yutinghao-20261101", "mode": "auto", "at": "T"}], {"yutinghao-20261101": {"stage": "failed"}})
        self.assertEqual(got, [])
        self.assertIn("人工分析", errs["yutinghao-20261101"])

    def test_manual_needs_text_and_skips_audio(self):
        req = [{"id": "norss-20261101", "mode": "manual", "at": "T"}]
        st = {"norss-20261101": {"stage": "failed", "title": "某集", "show": "沒有RSS"}}
        got, errs, _ = self.plan(req, st, {"norss-20261101": "太短"})
        self.assertEqual(got, [])
        self.assertIn("少於", errs["norss-20261101"])
        got, errs, jobs = self.plan(req, st, {"norss-20261101": "內容" * 150})
        self.assertEqual((got, errs), ([("norss-20261101", "manual", "")], {}))
        self.assertEqual((jobs[0][0]["title"], jobs[0][0]["show"], len(jobs[0][0]["manual_text"])), ("某集", "沒有RSS", 300))

    def test_failed_retries_recent_only(self):
        now = datetime.now(timezone.utc)
        st = {"a1-20261201": {"stage": "failed", "syncedAt": now.isoformat()}, "a2-20261201": {"stage": "noted", "syncedAt": now.isoformat()},
              "a3-20261101": {"stage": "failed", "syncedAt": (now - timedelta(days=30)).isoformat()}}
        self.assertEqual([r["id"] for r in P.failed_retries(st, "N")], ["a1-20261201"])


class ChunkTest(unittest.TestCase):
    def test_offset_segs_shifts_time_and_drops_speaker(self):
        out = P.offset_segs([{"start": 1.5, "end": 3, "text": "a", "spk": 0}], 600)
        self.assertEqual(out, [{"start": 601.5, "end": 603.0, "text": "a", "spk": None}])

    def test_sh_reports_oom_kill(self):
        with self.assertRaises(RuntimeError) as cm:
            P.sh([sys.executable, "-c", "import os,signal; os.kill(os.getpid(), signal.SIGKILL)"])
        self.assertIn("記憶體不足", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
