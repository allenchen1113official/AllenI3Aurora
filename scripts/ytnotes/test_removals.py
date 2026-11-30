"""PilotOne「YouTube 轉錄 → 影片清單」刪除：文件解析、佇列與收件匣移除、只套用一次、離線不動作
執行：python3 -m unittest scripts/ytnotes/test_removals.py"""
import json, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ytnotes as Y  # noqa: E402
from test_channels import fs_doc  # noqa: E402
from test_videos import R, W  # noqa: E402

A, B, C, JUNK = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "_tmp_incoming_run3"


def mk(root, rel, state):
    d = root / rel
    d.mkdir(parents=True)
    (d / "status.json").write_text(json.dumps({"state": state}))
    return d


class RemovalTests(unittest.TestCase):
    def env(self, root):
        return [mock.patch.object(Y, "ENGINE", root / "_engine"), mock.patch.object(Y, "INBOX", root / "_inbox"),
                mock.patch.object(Y, "HOME", root / "home"),
                mock.patch.object(Y, "podinbox", lambda: root / "pod" / "_inbox"), mock.patch.object(Y, "log")]

    def test_parse(self):
        doc = fs_doc([{"id": A, "at": "t1"}, {"id": "../x", "at": "t"}, {"id": "_done", "at": "t"}, {"id": "a.b", "at": "t"},
                      {"id": JUNK, "at": "t2"}, {"id": A, "at": "t3"}, "壞資料", {"at": "t"}])
        self.assertEqual(Y.parse_remote_removals(doc), [{"id": A, "at": "t3"}, {"id": JUNK, "at": "t2"}])
        self.assertEqual(Y.parse_remote_removals({}), [])

    def test_apply(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); (root / "_engine").mkdir()
            ps = self.env(root); [p.start() for p in ps]
            try:
                mk(root, f"_inbox/{JUNK}", "failed"); mk(root, f"_inbox/_done/{B}", "done"); mk(root, f"_inbox/{C}", "drafted")
                mk(root, "pod/_inbox/gooaye-20261128", "drafted")
                Y.write_queue([W(A), f"https://youtu.be/{A}", W(C)])
                remote = [{"id": JUNK, "at": "t1"}, {"id": B, "at": "t1"}, {"id": A, "at": "t1"}, {"id": "gooaye-20261128", "at": "t1"}]
                st, done = Y.apply_removals(remote, {})
                self.assertEqual(sorted(done), sorted([JUNK, B, A, "gooaye-20261128"]))
                self.assertEqual(Y.read_queue(), [W(C)])                                 # A 的兩個網址都拿掉，C 不動
                self.assertFalse((root / "_inbox" / JUNK).exists())
                self.assertTrue((root / "_inbox" / "_removed" / JUNK / "status.json").exists())   # 搬走而非刪除
                self.assertTrue((root / "_inbox" / "_removed" / B).is_dir())
                self.assertTrue((root / "pod" / "_inbox" / "_removed" / "gooaye-20261128").is_dir())
                self.assertTrue((root / "_inbox" / C).is_dir())
                ids = [x["id"] for x in Y.build_progress()["items"]]
                self.assertEqual(ids, [C])                                               # 面板不再列出、_removed 不會被當成影片
                (root / "_inbox" / "_done" / "_tmp_incoming_run2").mkdir(parents=True)   # 已送審區的暫存資料夾不是影片
                self.assertEqual([x["id"] for x in Y.build_progress()["items"]], [C])
                # 同一次刪除不重複套用：後台重新加入 A 之後不會又被拿掉
                Y.write_queue([W(A)]); mk(root, f"_inbox/{A}", "drafted")
                st2, done2 = Y.apply_removals(remote, st)
                self.assertEqual((done2, st2, Y.read_queue()), ([], st, [W(A)]))
                # 再刪一次（新的 at）才套用；_removed 已有同名資料夾時不覆蓋
                mk(root, f"_inbox/{B}", "failed")
                st3, done3 = Y.apply_removals([{"id": B, "at": "t9"}], st2)
                self.assertEqual((done3, st3), ([B], {B: "t9"}))                         # 後台已清掉的舊紀錄一併丟棄
                self.assertTrue((root / "_inbox" / "_removed" / f"{B}.2").is_dir())
                # 正在處理中的那一支本輪不動
                st4, done4 = Y.apply_removals([{"id": A, "at": "t9"}], {}, busy_id=A)
                self.assertEqual((done4, st4, Y.read_queue()), ([], {}, [W(A)]))
            finally:
                [p.stop() for p in ps]

    def test_sync(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); (root / "_engine").mkdir()
            ps = self.env(root); [p.start() for p in ps]
            try:
                mk(root, f"_inbox/{JUNK}", "failed")
                body = json.dumps(fs_doc([{"id": JUNK, "at": "2026-11-30T01:40:00.000Z"}])).encode()
                with mock.patch.object(Y.urllib.request, "urlopen", side_effect=OSError("offline")):
                    Y.sync_remote_removals()
                self.assertTrue((root / "_inbox" / JUNK).is_dir())                       # 離線：不動作
                self.assertEqual(Y.build_progress()["removalsAt"], "")
                with mock.patch.object(Y.urllib.request, "urlopen", return_value=R(body)):
                    Y.sync_remote_removals()
                self.assertFalse((root / "_inbox" / JUNK).exists())
                self.assertEqual(Y.build_progress()["removalsAt"], "2026-11-30T01:40:00.000Z")
                err = Y.urllib.error.HTTPError("u", 404, "nf", {}, None)
                with mock.patch.object(Y.urllib.request, "urlopen", side_effect=err):
                    Y.sync_remote_removals()                                             # 清單不存在：不出錯
                with mock.patch.dict(Y.CFG, {"removals_url": ""}), mock.patch.object(Y.urllib.request, "urlopen") as u:
                    Y.sync_remote_removals(); u.assert_not_called()
            finally:
                [p.stop() for p in ps]


if __name__ == "__main__":
    unittest.main()
