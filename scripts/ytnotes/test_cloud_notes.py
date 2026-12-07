"""常看 YouTube 重點筆記 · 雲端筆記管線（cloud_notes.py）測試
執行：python3 -m unittest scripts/ytnotes/test_cloud_notes.py
（package 測試需要 Pillow；沒裝時略過）"""
import json, shutil, sys, tempfile, unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cloud_notes as C  # noqa: E402

EN_META = {"id": "abcDEF12345", "url": "https://www.youtube.com/watch?v=abcDEF12345", "title": "7 Smart Home Tips You Need",
           "author": "Test Channel", "channel_url": "https://www.youtube.com/channel/UCx", "published": "2026-12-06",
           "duration_sec": 900, "platform": "youtube", "language": "en", "transcriber": "mlx-whisper"}
ZH_META = {**EN_META, "id": "zhVID000001", "title": "七個智慧家庭技巧", "language": "zh"}
EN_TRANSCRIPT = "\n\n".join(f"[{m:02d}:00] " + ("This part explains how the automation works and why it matters for beginners. " * 6)
                            for m in range(0, 15))


def en_note():
    return {"corrections": [{"from": "automation works", "to": "automation works"}], "title_zh": "你需要知道的 7 個智慧家庭技巧",
            "headline": "7 個智慧家庭技巧：新手也能一次設定好自動化", "summary": ["重點一", "重點二", "重點三"],
            "cornell": {"rows": [{"cue": "自動化", "note": "先從燈光開始"}], "summary": "從小處開始自動化"},
            "digest": [{"t": f"{m:02d}:00", "text": f"第 {m} 分鐘：說明自動化的設定步驟與注意事項。"} for m in range(0, 15, 3)],
            "hashtags": ["#智慧家庭", "HomeAssistant"], "category": "智慧家庭", "check": []}


class PlanTest(unittest.TestCase):
    D = [{"id": "bbbbbbbbbbb", "drafted_at": "2026-12-07T06:20"}, {"id": "aaaaaaaaaaa", "drafted_at": "2026-12-07T06:10"},
         {"id": "ccccccccccc", "drafted_at": "2026-12-07T06:30"}]

    def test_old_to_new_and_skip_noted_or_failed_out(self):
        st = {"bbbbbbbbbbb": {"stage": "noted"}, "ccccccccccc": {"stage": "failed", "attempts": 2}}
        self.assertEqual(C.plan(self.D, st), ["aaaaaaaaaaa"])
        self.assertEqual(C.plan(self.D, {"ccccccccccc": {"stage": "failed", "attempts": 1}}), ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"])

    def test_only_and_force(self):
        st = {"bbbbbbbbbbb": {"stage": "noted"}, "ccccccccccc": {"stage": "failed", "attempts": 5}}
        self.assertEqual(C.plan(self.D, st, only="ccccccccccc"), ["ccccccccccc"])      # 手動指定：失敗上限也再試
        self.assertEqual(C.plan(self.D, st, only="bbbbbbbbbbb"), [])                 # 已做過：要 --force
        self.assertEqual(C.plan(self.D, st, only="bbbbbbbbbbb", force=True), ["bbbbbbbbbbb"])
        self.assertEqual(len(C.plan(self.D, st, force=True, limit=2)), 2)


class NoteTest(unittest.TestCase):
    def test_digest_md(self):
        md = C.digest_md([{"t": "00:00", "text": "開場"}, {"t": "[03:12]", "text": " 第二段\n說明 "}, {"t": "abc", "text": "略過"},
                          {"t": "1:02:03", "text": "長片"}, {"t": "05:00", "text": ""}])
        self.assertEqual(md, "[00:00] 開場\n[03:12] 第二段 說明\n[1:02:03] 長片\n")
        self.assertEqual(C.digest_md([]), "")

    def test_apply_corrections_only_existing(self):
        t, n = C.apply_corrections("[00:00] 台積店 與 輝達", [{"from": "台積店", "to": "台積電"}, {"from": "不存在", "to": "x"},
                                                               {"from": "輝", "to": "x"}, {"from": "輝達", "to": "a\nb"}])
        self.assertEqual((t, n), ("[00:00] 台積電 與 輝達", 1))

    def test_check_note_en_passes_and_catches_missing_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            errs, dg = C.check_note(EN_META, EN_TRANSCRIPT, en_note(), Path(tmp) / "a")
            self.assertEqual(errs, [])
            self.assertTrue(dg.startswith("[00:00] "))
            bad = {**en_note(), "digest": [], "title_zh": ""}
            errs, _ = C.check_note(EN_META, EN_TRANSCRIPT, bad, Path(tmp) / "b")
            self.assertTrue(any("title_zh" in e for e in errs))
            self.assertTrue(any("digest_zh.md" in e for e in errs))

    def test_check_note_zh_needs_no_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            note = {**en_note(), "title_zh": "", "digest": []}
            errs, dg = C.check_note(ZH_META, "[00:00] 中文逐字稿", note, Path(tmp))
            self.assertEqual((errs, dg), ([], ""))

    def test_user_message_second_opinion_only_for_zh(self):
        self.assertIn("第二個模型", C.user_message(ZH_META, "[00:00] 中文", "[00:00] 中文二"))
        self.assertNotIn("第二個模型", C.user_message(EN_META, "[00:00] en", "[00:00] en2"))

    def test_write_note_retries_with_errors(self):
        replies = iter([json.dumps({**en_note(), "summary": ["只有一行"]}), json.dumps(en_note())])
        calls = []
        def fake(system, user, key, model):
            calls.append(user); return next(replies), {"input_tokens": 1, "output_tokens": 1}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(C, "call_claude", fake):
            note, dg = C.write_note(EN_META, EN_TRANSCRIPT, "", "k", "m", Path(tmp))
        self.assertEqual(len(calls), 2)
        self.assertIn("上一版 JSON 沒通過檢查", calls[1])
        self.assertEqual(note["title_zh"], "你需要知道的 7 個智慧家庭技巧")
        self.assertIn("[03:00]", dg)


class IndexTest(unittest.TestCase):
    def test_slim_and_merge(self):
        e = C.slim_entry({"id": "abcDEF12345", "title": "T" * 300, "author": "A", "channel_url": "http://x", "url": EN_META["url"],
                          "published": "2026-12-06", "duration": "15 分 0 秒", "category": "智慧家庭", "headline": "H",
                          "thumbnail": "https://i.ytimg.com/vi/x/hq.jpg", "summary": ["a"] * 7,
                          "cornell": {"rows": [{"cue": "c", "note": "n"}] * 8, "summary": "s"}, "added": "20261207"},
                         {"fb": "assets/ytnotes/abcDEF12345-20261207_FB.png"})
        self.assertEqual((len(e["title"]), e["channelUrl"], len(e["summary"]), len(e["cornell"]["rows"]), e["source"]), (160, "", 5, 6, "cloud"))
        with tempfile.TemporaryDirectory() as tmp:
            data, cards, cloud = Path(tmp) / "ytnotes.json", Path(tmp) / "cards", Path(tmp) / "ytnotes-cloud.json"
            cards.mkdir()
            for n in ("old11111111-20261101_FB.png", "abcDEF12345-20261207_FB.png", "keep.txt"):
                (cards / n).write_text("x")
            data.write_text(json.dumps({"items": [{"id": "abcDEF12345", "added": "20261201", "date": "2026-12-01"},
                                                  {"id": "zzz", "added": "20261205", "date": "2026-12-05"}]}))
            C.merge_index([e], data, cards, cloud)
            C.merge_index([e], data, cards, cloud)                                   # 冪等
            self.assertEqual([x["id"] for x in json.loads(cloud.read_text())["items"]], ["abcDEF12345"])
            items = json.loads(data.read_text())["items"]
            self.assertEqual([x["id"] for x in items], ["abcDEF12345", "zzz"])
            self.assertEqual(items[0]["added"], "20261207")
            self.assertEqual(sorted(p.name for p in cards.iterdir()), ["abcDEF12345-20261207_FB.png", "keep.txt"])

    def test_noted_items(self):
        prev = [{"id": f"v{i:010d}", "package": "p", "at": "t"} for i in range(C.NOTED_MAX)]
        items = C.noted_items(prev + [{"id": "abcDEF12345", "package": "old"}], "abcDEF12345", "content/yt-abcDEF12345/20261207", "now")
        self.assertEqual(len(items), C.NOTED_MAX)
        self.assertEqual(items[-1], {"id": "abcDEF12345", "package": "content/yt-abcDEF12345/20261207", "at": "now"})
        self.assertEqual(sum(1 for x in items if x["id"] == "abcDEF12345"), 1)


try:
    import PIL  # noqa: F401
    HAS_PIL = True
except ImportError:
    HAS_PIL = False


@unittest.skipUnless(HAS_PIL, "需要 Pillow")
class PackageTest(unittest.TestCase):
    def test_package_writes_content_cards_and_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            repo_cards, data = tmp / "assets" / "ytnotes", tmp / "data" / "ytnotes.json"
            note = en_note()
            _, dg = C.check_note(EN_META, EN_TRANSCRIPT, note, tmp / "chk")
            stash = tmp / "pend" / "cards"; stash.mkdir(parents=True)
            with mock.patch.object(C, "REPO", tmp), mock.patch.object(C, "CARDS", repo_cards), mock.patch.object(C, "DATA", data), \
                 mock.patch.object(C, "CLOUD", tmp / "data" / "ytnotes-cloud.json"):
                rel, entry = C.package(EN_META, EN_TRANSCRIPT, note, dg, tmp / "content_dir", tmp / "work", stash)
                # 推 main 衝突 → reset 清掉工作區 → front 從暫存補回圖卡並重新併入索引
                (tmp / "pend" / "pending.json").write_text(json.dumps([{"id": "abcDEF12345", "entry": entry, "state": {}}]))
                shutil.rmtree(repo_cards); data.unlink()
                C.cmd_front(tmp / "pend" / "pending.json")
            D = rel.rsplit("/", 1)[1]
            pkg = tmp / "content_dir" / rel
            man = json.loads((pkg / "manifest.json").read_text())
            self.assertEqual(man["topic"], "yt-abcDEF12345")
            self.assertFalse(man["autoPublish"])
            self.assertEqual(sorted(p.name for p in pkg.iterdir()),
                             sorted(["fb.txt", "ig.txt", "threads.txt", "manifest.json", f"YTNotes_abcDEF12345_{D}_FB.png", f"YTNotes_abcDEF12345_{D}_IG.png"]))
            self.assertIn("你需要知道的 7 個智慧家庭技巧", (pkg / "fb.txt").read_text())
            self.assertNotIn("This part explains", (pkg / "fb.txt").read_text())       # 逐字稿不進文案
            items = json.loads(data.read_text())["items"]
            self.assertEqual(items[0]["cards"]["fb"], f"assets/ytnotes/abcDEF12345-{D}_FB.png")
            self.assertTrue((tmp / items[0]["cards"]["ig"]).exists())
            self.assertNotIn("transcript", json.dumps(items))


class CommitStateTest(unittest.TestCase):
    def test_marks_noted_only_from_pending(self):
        class Doc:
            def __init__(self, store, key): self.store, self.key = store, key
            def get(self):
                v = self.store.get(self.key)
                return type("S", (), {"exists": v is not None, "to_dict": lambda _s: v})()
            def set(self, v): self.store[self.key] = v
        store = {("aurora_ytnotes", "noted"): {"items": [{"id": "old00000000", "package": "p", "at": "t"}]}}
        db = type("DB", (), {"collection": lambda _s, c: type("Col", (), {"document": lambda _c, d: Doc(store, (c, d))})()})()
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "pending.json"
            p.write_text(json.dumps([{"id": "abcDEF12345", "entry": {}, "state": {"stage": "noted", "package": "content/yt-abcDEF12345/20261207",
                                                                                   "notedAt": "now", "titleZh": "中文"}}]))
            with mock.patch.object(C, "firestore", lambda: db), mock.patch.object(C, "log"):
                C.cmd_commit_state(p)
                C.cmd_commit_state(Path(tmp) / "none.json")                        # 沒有成果：不動
        self.assertEqual(store[("aurora_ytnotes_notes", "abcDEF12345")]["stage"], "noted")
        self.assertEqual([x["id"] for x in store[("aurora_ytnotes", "noted")]["items"]], ["old00000000", "abcDEF12345"])
        self.assertEqual(store[("aurora_ytnotes", "noted")]["items"][-1]["titleZh"], "中文")


if __name__ == "__main__":
    unittest.main()
