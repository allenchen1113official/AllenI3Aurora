"""失敗原因分類與會員限定影片排除
執行：python3 -m unittest scripts/ytnotes/test_failures.py"""
import json, sys, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ytnotes as Y  # noqa: E402
from test_progress import Base, wjson  # noqa: E402

MEMBERS = ("yt-dlp 失敗（1）：ERROR: [youtube] Jv_EkLGVJos: This video is available to this channel's members on level: "
           "財經皓角新觀點🐸 (or any higher level). Join this channel to get access to members-only content and other exclusive perks.")
V = "https://www.youtube.com/watch?v="


class FailKindTests(unittest.TestCase):
    def test_kinds(self):
        cases = {
            MEMBERS: "members",
            "ERROR: [youtube] x: Private video. Sign in if you've been granted access to this video": "private",
            "ERROR: [youtube] x: Premieres in 3 hours": "upcoming",
            "ERROR: [youtube] x: Sign in to confirm you’re not a bot.": "bot",
            "ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.": "age",
            "ERROR: [youtube] x: The uploader has not made this video available in your country": "geo",
            "ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader": "removed",
            "ERROR: unable to download video data: HTTP Error 403: Forbidden": "outdated",
            "ffmpeg 失敗（183）：Invalid data found": "",
        }
        for msg, kind in cases.items():
            self.assertEqual(Y.fail_kind(msg)[0], kind, msg)
        self.assertIn("members", Y.FAIL_EXCLUDE)
        self.assertTrue(Y.FAIL_EXCLUDE <= Y.FAIL_PERMANENT)

    def test_fail_text_puts_reason_first_and_fits(self):
        t = Y.fail_text(RuntimeError(MEMBERS))
        self.assertTrue(t.startswith("會員限定影片"))
        self.assertIn("｜ERROR: [youtube] Jv_EkLGVJos", t)
        self.assertLessEqual(len(t), 300)
        self.assertEqual(Y.fail_kind(t)[0], "members")                 # 加上說明後仍分得出來
        self.assertEqual(Y.fail_text(RuntimeError(t)), t)              # 不重複加說明
        self.assertEqual(Y.fail_text(RuntimeError("不明錯誤")), "不明錯誤")
        self.assertNotIn("\t", Y.fail_text(RuntimeError(MEMBERS)))


class ExcludeTests(Base):
    def test_members_only_is_left_out_of_list_and_failed_txt(self):
        Y.write_queue([V + "MMMMMMMMMMM", V + "CCCCCCCCCCC"])

        def boom(url, force=False):
            raise RuntimeError(MEMBERS if "MMMMMMMMMMM" in url else "yt-dlp 失敗（1）：ERROR: HTTP Error 403: Forbidden")
        with mock.patch.object(Y, "draft", boom):
            Y.cmd_run()
        failed = (self.root / "_engine" / "failed.txt").read_text(encoding="utf-8")
        self.assertNotIn("MMMMMMMMMMM", failed)
        self.assertIn("CCCCCCCCCCC", failed)
        self.assertIn("可能是 yt-dlp 過舊", failed)
        self.assertIn("MMMMMMMMMMM", (self.root / "_engine" / "run.log").read_text(encoding="utf-8"))
        self.assertEqual(Y.read_queue(), [])

    def test_build_progress_moves_members_only_to_excluded(self):
        now = Y.now_tpe()
        inbox, eng = self.root / "_inbox", self.root / "_engine"
        wjson(inbox / "Jv_EkLGVJos" / "status.json", {"state": "failed", "error": MEMBERS, "at": now.isoformat(timespec="seconds")})   # 舊版引擎留下的紀錄
        wjson(inbox / "XXXXXXXXXXX" / "status.json", {"state": "failed", "error": "HTTP Error 403", "at": now.isoformat(timespec="seconds")})
        (eng / "failed.txt").write_text(f"{now:%Y-%m-%d %H:%M}\t{V}Jv_EkLGVJos\t{MEMBERS[:300]}\n"
                                        f"{now:%Y-%m-%d %H:%M}\t{V}XXXXXXXXXXX\tHTTP Error 403\n", encoding="utf-8")
        p = Y.build_progress()
        self.assertEqual([x["id"] for x in p["items"]], ["XXXXXXXXXXX"])
        self.assertEqual([f["id"] for f in p["failures"]], ["XXXXXXXXXXX"])
        self.assertEqual([(x["id"], x["kind"]) for x in p["excluded"]], [("Jv_EkLGVJos", "members")])
        json.dumps(p)

    def test_requeued_members_video_shows_again_while_queued(self):
        wjson(self.root / "_inbox" / "Jv_EkLGVJos" / "status.json", {"state": "failed", "error": MEMBERS})
        Y.write_queue([V + "Jv_EkLGVJos"])            # 例如設定 cookies 後手動重新加入
        p = Y.build_progress()
        self.assertEqual([(x["id"], x["state"]) for x in p["items"]], [("Jv_EkLGVJos", "queued")])
        self.assertEqual(p["excluded"], [])

    def test_draft_failure_records_kind_and_reason(self):
        def sh(cmd, timeout=None, check=True):
            raise RuntimeError(MEMBERS)
        with mock.patch.object(Y, "sh", sh), mock.patch.object(Y, "YTDLP", lambda: "yt-dlp"):
            with self.assertRaises(RuntimeError):
                Y.draft(V + "Jv_EkLGVJos")
        st = json.loads((self.root / "_inbox" / "Jv_EkLGVJos" / "status.json").read_text(encoding="utf-8"))
        self.assertEqual((st["state"], st["kind"]), ("failed", "members"))
        self.assertTrue(st["error"].startswith("會員限定影片"))


class ScanSkipTests(Base):
    def scan(self, cfg=None):
        ch = "https://www.youtube.com/@yutinghao/videos"
        Y._atomic_write(Y.SEEN(), json.dumps({ch: ["OLDOLDOLD00"]}))
        entries = [{"id": "OLDOLDOLD00"}, {"id": "MEMBERS0000", "title": "會員直播", "availability": "subscriber_only"},
                   {"id": "PUBLIC00000", "title": "公開", "availability": None}]
        r = mock.Mock(stdout=json.dumps({"entries": entries}))
        with mock.patch.object(Y, "read_channels", lambda: [{"url": ch, "name": "財經皓角"}]), mock.patch.object(Y, "sh", lambda *a, **k: r), \
             mock.patch.object(Y, "YTDLP", lambda: "yt-dlp"), mock.patch.dict(Y.CFG, cfg or {}):
            Y.cmd_scan()
        return Y.read_queue(), json.loads(Y.SEEN().read_text(encoding="utf-8"))[ch]

    def test_scan_skips_members_only(self):
        q, seen = self.scan({"cookies_from_browser": ""})
        self.assertEqual(q, [V + "PUBLIC00000"])
        self.assertIn("MEMBERS0000", seen)             # 記為看過，之後不會再排

    def test_scan_keeps_members_only_when_cookies_configured(self):
        q, _ = self.scan({"cookies_from_browser": "chrome"})
        self.assertEqual(q, [V + "MEMBERS0000", V + "PUBLIC00000"])


if __name__ == "__main__":
    unittest.main()
