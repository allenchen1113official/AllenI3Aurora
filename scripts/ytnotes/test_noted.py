"""雲端筆記完成回收（ytnotes.py 的 parse_remote_noted／apply_noted）
執行：python3 -m unittest scripts/ytnotes/test_noted.py"""
import json, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ytnotes as Y  # noqa: E402
from test_channels import fs_doc  # noqa: E402

A, B, C, D = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"


def mk(root, rel, state):
    d = root / rel
    d.mkdir(parents=True)
    (d / "status.json").write_text(json.dumps({"state": state}))
    return d


class NotedTests(unittest.TestCase):
    def test_parse(self):
        doc = fs_doc([{"id": A, "package": "content/yt-a/20261207", "at": "t", "titleZh": "中文"}, {"id": "../x"}, {"id": "_done"},
                      "壞資料", {"id": B}])
        got = Y.parse_remote_noted(doc)
        self.assertEqual(sorted(got), [A, B])
        self.assertEqual(got[A], {"package": "content/yt-a/20261207", "at": "t", "titleZh": "中文"})
        self.assertEqual(Y.parse_remote_noted({}), {})

    def test_apply(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mk(root, f"_inbox/{A}", "drafted")
            mk(root, f"_inbox/{B}", "failed")            # 不是 drafted：不動
            mk(root, f"_inbox/{C}", "drafted")           # 正在處理：不動
            mk(root, f"_inbox/{D}", "drafted"); mk(root, f"_inbox/_done/{D}", "done")   # _done 已有同名：只改狀態
            noted = {k: {"package": f"content/yt-{k}/20261207", "at": "t", "titleZh": "中文標題" if k == A else ""} for k in (A, B, C, D, "eeeeeeeeeee")}
            with mock.patch.object(Y, "INBOX", root / "_inbox"), mock.patch.object(Y, "log"):
                done = Y.apply_noted(noted, busy_id=C)
            self.assertEqual(sorted(done), [A, D])
            st = json.loads((root / f"_inbox/_done/{A}/status.json").read_text())
            self.assertEqual((st["state"], st["package"], st["by"]), ("done", f"content/yt-{A}/20261207", "cloud"))
            self.assertEqual(json.loads((root / f"_inbox/_done/{A}/note.json").read_text())["title_zh"], "中文標題")
            self.assertFalse((root / f"_inbox/{A}").exists())
            self.assertEqual(json.loads((root / f"_inbox/{B}/status.json").read_text())["state"], "failed")
            self.assertEqual(json.loads((root / f"_inbox/{C}/status.json").read_text())["state"], "drafted")
            self.assertEqual(json.loads((root / f"_inbox/{D}/status.json").read_text())["state"], "done")
            self.assertFalse((root / f"_inbox/{D}/note.json").exists())

    def test_offline_keeps_state(self):
        with mock.patch.object(Y.urllib.request, "urlopen", side_effect=OSError("offline")), mock.patch.object(Y, "log"), \
             mock.patch.object(Y, "apply_noted") as ap:
            Y.sync_remote_noted()
        ap.assert_not_called()


if __name__ == "__main__":
    unittest.main()
