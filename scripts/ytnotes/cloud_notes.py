#!/usr/bin/env python3
"""
常看 YouTube 重點筆記 · 雲端筆記管線（GitHub Actions ytnotes.yml；2026-12-07 起比照常聽 Podcast 重點筆記）
=====================================================================
分工：
  - 下載、轉錄仍在 Mac mini（ytnotes.py，launchd 每 15 分鐘；YouTube 擋雲端主機，GitHub Actions 下載不到影片）。
    每天台北 06:00 後掃「常看頻道」，草稿放 Drive notes/youtube/_inbox/<影片ID>/（meta.json、draft.md、status.json＝drafted）。
  - 本管線（雲端）：以 GDRIVE_SERVICE_ACCOUNT（唯讀）讀收件匣的 drafted 草稿 → Claude API 校正、寫重點筆記
    （英文影片另寫標題中文譯名與「分段中文重點」，逐字稿保留英文原文、不做全文翻譯）→ make_package.py 驗證並產
    莫蘭迪靛圖卡與三平台文案 → 送審包推 content 分支 content/yt-<影片ID>/<YYYYMMDD>/（PilotOne 匯入成草稿、寄審核信，
    Allen 核准才發）→ 前台 data/ytnotes.json＋assets/ytnotes/ 圖卡推 main。
  - 狀態與逐字稿寫 Firestore aurora_ytnotes_notes/<影片ID>（管理者唯讀、前端不可寫；公開 repo，逐字稿絕不進 repo、不印日誌）；
    完成的影片 ID 另寫公開文件 aurora_ytnotes/noted（兩者都在送審包與前台推送成功後才寫，推送失敗下一輪重做）（只有 ID、送審包路徑與時間），Mac mini 引擎讀到後把收件匣草稿標成 done、搬到 _done/。
  - 沒有 ANTHROPIC_API_KEY 時什麼都不做（草稿留在收件匣，加金鑰後下一輪補做）。

用法（ytnotes.yml 依序執行）：
  python scripts/ytnotes/cloud_notes.py run --content-dir _content [--video <影片ID>] [--force] [--max 8]
  python scripts/ytnotes/cloud_notes.py front          # 推 main 衝突時 reset 後重新併入前台索引
  python scripts/ytnotes/cloud_notes.py commit-state   # content 與 main 都推成功後才寫 Firestore 標記完成
測試：python3 -m unittest scripts/ytnotes/test_cloud_notes.py
"""
import argparse, json, os, re, shutil, sys, tempfile, time, urllib.error, urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
def _load_mp():
    """與 Claude 排程同一支打包程式（文案、驗證、圖卡）。用獨立模組名載入，避免和 podnotes/make_package.py 同名互相覆蓋。"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("ytnotes_make_package", HERE / "make_package.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


MP = _load_mp()

TPE = timezone(timedelta(hours=8))
COLL = "aurora_ytnotes_notes"                     # 狀態＋逐字稿（管理者唯讀）
NOTED_DOC = ("aurora_ytnotes", "noted")           # 公開：完成的影片 ID（Mac mini 引擎據此收尾收件匣）
NOTED_MAX = 200
DATA = REPO / "data" / "ytnotes.json"
CLOUD = REPO / "data" / "ytnotes-cloud.json"     # 雲端筆記正本：只有 ytnotes.yml 寫（focus-update 重寫 ytnotes.json 時據此補回，不會互相覆蓋）
CARDS = REPO / "assets" / "ytnotes"
MAX_ITEMS = 60                                    # 與 update-ytnotes.mjs 的 MAX_ITEMS 一致
MAX_TRANSCRIPT = 150000                           # Firestore 單一文件 1 MiB 以內（中文約 3 bytes／字，另留給 digest）
LLM_CHARS = 90000                                 # 交給模型的逐字稿上限
SECOND_CHARS = 30000                              # 第二意見（draft_whisper.md）上限
MAX_ATTEMPTS = 2
VID_RE = re.compile(r"^[A-Za-z0-9_-]{5,24}$")
DRIVE_ROOT = os.environ.get("GDRIVE_ROOT_ID") or "1dkY_552wJqQtzi-xXa5K_aNb6ka1iKO8"
FOLDER = "application/vnd.google-apps.folder"


def log(*a):
    print(*a, flush=True)


def now_tpe():
    return datetime.now(TPE)


# ───────────────────────── 選片（純邏輯） ─────────────────────────
def plan(drafts, states, only=None, force=False, limit=8):
    """drafts＝收件匣 drafted 的影片 [{id, drafted_at}]；states＝Firestore 狀態 {id: {...}}
    → 本輪要做的影片 ID（舊到新）。已 noted 不重做（--force 除外）；失敗達上限的等後台重試或 --force。"""
    out = []
    for d in sorted(drafts, key=lambda x: (str(x.get("drafted_at") or ""), x["id"])):
        vid, st = d["id"], states.get(d["id"]) or {}
        if only and vid != only:
            continue
        if not force:
            if st.get("stage") == "noted":
                continue
            if not only and st.get("stage") == "failed" and int(st.get("attempts") or 0) >= MAX_ATTEMPTS:
                continue                              # 失敗達上限：手動指定這支（--video）或 --force 才再試
        out.append(vid)
    return out[:limit]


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


STAMP_RE = re.compile(r"^\[?((?:\d+:)?\d{1,2}:\d{2})\]?$")


def digest_md(digest):
    """模型的 digest [{t, text}] → digest_zh.md（每行「[分:秒] 文字」）；時間格式不對的段落略過"""
    lines = []
    for d in digest or []:
        m = STAMP_RE.match(str((d or {}).get("t") or "").strip())
        text = re.sub(r"\s+", " ", str((d or {}).get("text") or "")).strip()
        if m and text:
            lines.append(f"[{m.group(1)}] {text}")
    return "\n".join(lines) + ("\n" if lines else "")


def user_message(meta, transcript, second=""):
    body = transcript if len(transcript) <= LLM_CHARS else transcript[:LLM_CHARS] + "\n\n【以下逐字稿過長已截斷】"
    parts = [
        f"頻道：{meta.get('author') or ''}", f"影片標題：{meta.get('title') or ''}", f"發布日期：{meta.get('published') or ''}",
        f"時長：{MP.dur_text(meta.get('duration_sec'))}", f"語言：{'英文' if MP.is_en(meta) else '中文'}",
        f"影片說明（僅供參考，可能含廣告）：{(meta.get('description') or '')[:1200]}",
        "", "<逐字稿>", body, "</逐字稿>"]
    if second and not MP.is_en(meta):
        parts += ["", "<第二個模型的辨識結果（僅供對照校正）>", second[:SECOND_CHARS], "</第二個模型的辨識結果>"]
    return "\n".join(parts)


def check_note(meta, transcript, note, work):
    """用 make_package.py 的同一套規則驗證；回傳 (錯誤清單, digest_zh.md 內容)"""
    copy, slash = MP.build_copy(meta, note, now_tpe().strftime("%Y%m%d"))
    errs = MP.validate(copy, slash, note, meta)
    dg = digest_md(note.get("digest")) if MP.is_en(meta) else ""
    if MP.is_en(meta):
        work.mkdir(parents=True, exist_ok=True)
        (work / "transcript.md").write_text(transcript, encoding="utf-8")
        p = work / "digest_zh.md"
        if dg:
            p.write_text(dg, encoding="utf-8")
        elif p.exists():
            p.unlink()
        zerrs, _ = MP.validate_zh(meta, note, work)
        errs += zerrs
    return errs, dg


def write_note(meta, transcript, second, key, model, work):
    system = (HERE / "prompt.md").read_text(encoding="utf-8")
    msg = user_message(meta, transcript, second)
    errs, usage_all, note, dg = [], [], None, ""
    for attempt in range(3):
        u = msg if not errs else msg + "\n\n上一版 JSON 沒通過檢查，請修正後重新輸出完整 JSON：\n- " + "\n- ".join(errs)
        text, usage = call_claude(system, u, key, model)
        usage_all.append(usage)
        try:
            note = parse_json(text)
        except ValueError as e:
            errs = [str(e)]; continue
        if not MP.is_en(meta):
            note["title_zh"] = ""
        errs, dg = check_note(meta, transcript, note, work / "check")
        if not errs:
            break
        log(f"  第 {attempt + 1} 版未通過：{'；'.join(errs)[:300]}")
    if errs:
        raise RuntimeError("筆記三次都沒通過驗證：" + "；".join(errs)[:500])
    tin = sum(int(u.get("input_tokens") or 0) for u in usage_all)
    tout = sum(int(u.get("output_tokens") or 0) for u in usage_all)
    log(f"  Claude {model}：{len(usage_all)} 次呼叫、輸入 {tin} tokens、輸出 {tout} tokens")
    return note, dg


# ───────────────────────── 前台索引（與 update-ytnotes.mjs 的 slimIndex 同欄位） ─────────────────────────
def _s(v, n):
    return str("" if v is None else v)[:n]


def slim_entry(entry, cards):
    c = entry.get("cornell") or {}
    https = lambda v, n: _s(v, n) if str(v or "").startswith("https://") else ""   # noqa: E731
    out = {"id": _s(entry["id"], 24), "title": _s(entry.get("title"), 160), "author": _s(entry.get("author"), 60),
           "channelUrl": https(entry.get("channel_url"), 200), "url": _s(entry.get("url"), 200), "date": _s(entry.get("published"), 10),
           "duration": _s(entry.get("duration"), 20), "category": _s(entry.get("category"), 20), "headline": _s(entry.get("headline"), 120),
           "thumbnail": https(entry.get("thumbnail"), 300),
           "summary": [_s(x, 160) for x in (entry.get("summary") or [])][:5],
           "cornell": {"rows": [{"cue": _s(r.get("cue"), 40), "note": _s(r.get("note"), 200)} for r in (c.get("rows") or [])][:6],
                       "summary": _s(c.get("summary"), 240)},
           "added": _s(entry.get("added"), 8), "source": "cloud"}
    if cards:
        out["cards"] = cards
    return out


def _merge(path, entry_list, max_items=MAX_ITEMS):
    d = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"items": []}
    ids = {e["id"] for e in entry_list}
    items = [x for x in d.get("items") or [] if x.get("id") not in ids] + list(entry_list)
    items.sort(key=lambda x: (str(x.get("added") or "") + str(x.get("date") or "")), reverse=True)
    items = items[:max_items]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "items": items},
                               ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return items


def merge_index(entries, data_path=None, cards_dir=None, cloud_path=None):
    """雲端筆併入 data/ytnotes-cloud.json（正本）與 data/ytnotes.json（前台），清掉前台不再引用的圖卡。可重複執行（冪等）。"""
    data_path, cards_dir, cloud_path = data_path or DATA, cards_dir or CARDS, cloud_path or CLOUD
    entries = entries if isinstance(entries, list) else [entries]
    _merge(cloud_path, entries)
    items = _merge(data_path, entries)
    keep = {p.split("/")[-1] for x in items for p in (x.get("cards") or {}).values() if p}
    if cards_dir.is_dir():
        for f in cards_dir.glob("*.png"):
            if re.match(r"^[A-Za-z0-9_-]+-\d{8}_(FB|IG)\.png$", f.name) and f.name not in keep:
                f.unlink()


def package(meta, transcript, note, dg, content_dir, work, stash=None):
    """make_package.py → content/yt-<ID>/<D>/、assets/ytnotes/<ID>-<D>_{FB,IG}.png、data/ytnotes.json"""
    import subprocess
    D = now_tpe().strftime("%Y%m%d")
    vid = meta["id"]
    inbox = work / "inbox" / vid; inbox.mkdir(parents=True, exist_ok=True)
    note_out = {k: v for k, v in note.items() if k not in ("corrections", "digest")}
    (inbox / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    (inbox / "note.json").write_text(json.dumps(note_out, ensure_ascii=False, indent=2), encoding="utf-8")
    (inbox / "transcript.md").write_text(transcript, encoding="utf-8")
    if dg:
        (inbox / "digest_zh.md").write_text(dg, encoding="utf-8")
    out = work / "out"
    r = subprocess.run([sys.executable, str(HERE / "make_package.py"), str(inbox), "--out", str(out), "--date", D,
                        "--produced-by", "ytnotes.yml（GitHub Actions）"], capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        raise RuntimeError(f"make_package.py 失敗：{(r.stdout + r.stderr)[-500:]}")
    pkg = out / D / "pilotone" / vid
    dest = Path(content_dir) / "content" / f"yt-{vid}" / D
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    for f in pkg.iterdir():
        if f.is_file():
            shutil.copy2(f, dest / f.name)
    CARDS.mkdir(parents=True, exist_ok=True)
    cards = {}
    for k in ("fb", "ig"):
        src = pkg / f"YTNotes_{vid}_{D}_{k.upper()}.png"
        site = f"assets/ytnotes/{vid}-{D}_{k.upper()}.png"          # 與 update-ytnotes.mjs 的 cardName 同規則
        shutil.copy2(src, REPO / site)
        if stash:
            shutil.copy2(src, Path(stash) / Path(site).name)     # 推 main 遇衝突重來時用（reset 會清掉工作區）
        cards[k] = site
    entry = slim_entry(json.loads((out / "index_entry.json").read_text(encoding="utf-8")), cards)
    merge_index([entry])
    return f"content/yt-{vid}/{D}", entry


def noted_items(prev, vid, rel, at, title_zh=""):
    """公開文件 aurora_ytnotes/noted 的 items：同 ID 取最新、最多 NOTED_MAX 筆（舊的先丟）。
    只放 ID、送審包路徑、時間與標題中文譯名（前台本來就公開），不放逐字稿與筆記內容。"""
    items = [x for x in (prev or []) if isinstance(x, dict) and x.get("id") != vid]
    items.append({"id": vid, "package": rel, "at": at, **({"titleZh": str(title_zh)[:160]} if title_zh else {})})
    return items[-NOTED_MAX:]


# ───────────────────────── Drive（唯讀） ─────────────────────────
class Drive:
    def __init__(self, sa_json):
        from google.oauth2 import service_account
        from google.auth.transport.requests import AuthorizedSession
        creds = service_account.Credentials.from_service_account_info(
            json.loads(sa_json), scopes=["https://www.googleapis.com/auth/drive.readonly"])
        self.s = AuthorizedSession(creds)

    def list(self, q, fields="files(id,name,mimeType,modifiedTime)"):
        out, token = [], None
        while True:
            params = {"q": q + " and trashed=false", "fields": "nextPageToken," + fields, "pageSize": 200,
                      "supportsAllDrives": "true", "includeItemsFromAllDrives": "true"}
            if token:
                params["pageToken"] = token
            r = self.s.get("https://www.googleapis.com/drive/v3/files", params=params, timeout=60)
            r.raise_for_status()
            d = r.json()
            out += d.get("files") or []
            token = d.get("nextPageToken")
            if not token:
                return out

    def child(self, parent, name, folder=True):
        esc = name.replace("\\", "\\\\").replace("'", "\\'")
        l = self.list(f"'{parent}' in parents and name='{esc}'" + (f" and mimeType='{FOLDER}'" if folder else ""))
        return sorted(l, key=lambda f: str(f.get("modifiedTime")), reverse=True)[0] if l else None

    def text(self, fid):
        r = self.s.get(f"https://www.googleapis.com/drive/v3/files/{fid}", params={"alt": "media", "supportsAllDrives": "true"}, timeout=120)
        r.raise_for_status()
        return r.content.decode("utf-8")


def inbox_drafts(drive):
    """收件匣裡 status.json＝drafted 的影片 → [{id, folder, files{name: id}, drafted_at}]"""
    node = DRIVE_ROOT
    for name in ("notes", "youtube", "_inbox"):
        f = drive.child(node, name)
        if not f:
            raise RuntimeError(f"Drive 找不到 notes/youtube/_inbox（停在 {name}）")
        node = f["id"]
    out = []
    for d in drive.list(f"'{node}' in parents and mimeType='{FOLDER}'"):
        if not VID_RE.match(d["name"]) or d["name"].startswith(("_", ".")):
            continue
        files = {f["name"]: f["id"] for f in drive.list(f"'{d['id']}' in parents")}
        if "status.json" not in files or "draft.md" not in files or "meta.json" not in files:
            continue
        try:
            st = json.loads(drive.text(files["status.json"]))
        except Exception as e:                      # noqa: BLE001  寫入中或格式壞掉：下一輪再看
            log(f"  {d['name']} 的 status.json 讀不到：{e}"); continue
        if st.get("state") != "drafted":
            continue
        out.append({"id": d["name"], "files": files, "drafted_at": str(st.get("at") or "")})
    return out


# ───────────────────────── Firestore ─────────────────────────
def firestore():
    from google.cloud import firestore as fs
    from google.oauth2 import service_account
    info = json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT"])
    creds = service_account.Credentials.from_service_account_info(info)
    return fs.Client(project=info["project_id"], credentials=creds)


def load_pending(path):
    p = Path(path)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []


def cmd_front(pending_path):
    """推 main 前（含衝突後 reset 重來）：把本輪圖卡放回 assets/ytnotes、筆記併入前台索引。冪等。"""
    pend = load_pending(pending_path)
    if not pend:
        log("本輪沒有新筆記"); return
    stash = Path(pending_path).parent / "cards"
    CARDS.mkdir(parents=True, exist_ok=True)
    for it in pend:
        for site in (it["entry"].get("cards") or {}).values():
            src = stash / Path(site).name
            if src.exists():
                shutil.copy2(src, REPO / site)
    merge_index([it["entry"] for it in pend])
    log(f"前台索引併入 {len(pend)} 筆")


def cmd_commit_state(pending_path):
    """content 與 main 都推成功之後才標 noted（推送失敗時下一輪會重做，不會無聲遺失）。"""
    pend = load_pending(pending_path)
    if not pend:
        return
    db = firestore()
    nref = db.collection(NOTED_DOC[0]).document(NOTED_DOC[1])
    prev = nref.get()
    items = (prev.to_dict() or {}).get("items") if prev.exists else []
    for it in pend:
        db.collection(COLL).document(it["id"]).set(it["state"])
        items = noted_items(items, it["id"], it["state"]["package"], it["state"]["notedAt"], it["state"].get("titleZh") or "")
    nref.set({"items": items, "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    log(f"已標記完成 {len(pend)} 支：{' '.join(it['id'] for it in pend)}")


def cmd_run(a):
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    model = os.environ.get("YTNOTES_MODEL", "").strip() or os.environ.get("PODNOTES_MODEL", "").strip() or "claude-sonnet-5-5"
    pending_path = Path(a.pending)
    pending_path.parent.mkdir(parents=True, exist_ok=True)
    stash = pending_path.parent / "cards"; stash.mkdir(exist_ok=True)
    pending_path.write_text("[]", encoding="utf-8")
    if not key:
        log("未設定 ANTHROPIC_API_KEY：草稿留在收件匣，設定後下一輪補做"); return
    if not os.environ.get("GDRIVE_SERVICE_ACCOUNT"):
        log("未設定 GDRIVE_SERVICE_ACCOUNT：讀不到 Mac mini 的轉錄草稿"); return
    drive = Drive(os.environ["GDRIVE_SERVICE_ACCOUNT"])
    db = firestore()
    drafts = inbox_drafts(drive)
    states = {d.id: d.to_dict() for d in db.collection(COLL).where("stage", "in", ["noted", "failed"]).limit(500).stream()}
    todo = plan(drafts, states, only=a.video.strip() or None, force=a.force, limit=a.max)
    log(f"收件匣草稿 {len(drafts)} 支、本輪處理 {len(todo)} 支｜筆記模型 {model}")
    by_id = {d["id"]: d for d in drafts}
    pend, failed = [], 0
    for vid in todo:
        d = by_id[vid]
        st = states.get(vid) or {}
        work = Path(tempfile.mkdtemp(prefix="yt-"))
        try:
            meta = json.loads(drive.text(d["files"]["meta.json"]))
            meta["id"] = vid
            draft = drive.text(d["files"]["draft.md"])
            second = drive.text(d["files"]["draft_whisper.md"]) if "draft_whisper.md" in d["files"] else ""
            log(f"▶ {vid}｜{meta.get('author')}｜{meta.get('title')}｜{meta.get('language')}｜{meta.get('duration_sec')}s")
            note, dg = write_note(meta, draft, second, key, model, work)
            fixed, n = apply_corrections(draft, note.get("corrections"))
            if MP.is_en(meta):                           # digest 驗證以校正後逐字稿為準
                errs, dg = check_note(meta, fixed, note, work / "check2")
                if errs:
                    raise RuntimeError("校正後驗證失敗：" + "；".join(errs)[:300])
            rel, entry = package(meta, fixed, note, dg, a.content_dir, work, stash)
            at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            pend.append({"id": vid, "entry": entry, "state": {
                "id": vid, "title": meta.get("title") or "", "titleZh": note.get("title_zh") or "", "author": meta.get("author") or "",
                "url": meta.get("url") or "", "published": meta.get("published") or "", "durationSec": int(meta.get("duration_sec") or 0),
                "language": meta.get("language") or "", "transcriber": f"{meta.get('transcriber') or ''}，Claude 校正 {n} 處",
                "transcript": fixed[:MAX_TRANSCRIPT], "truncated": len(fixed) > MAX_TRANSCRIPT, "digest": dg[:20000],
                "headline": note.get("headline") or "", "check": [str(x)[:200] for x in (note.get("check") or [])][:20],
                "package": rel, "stage": "noted", "attempts": 0, "error": "", "notedAt": at, "noteModel": model}})
            pending_path.write_text(json.dumps(pend, ensure_ascii=False), encoding="utf-8")
            log(f"  ✓ 筆記完成、校正 {n} 處、送審包 {rel}")
        except Exception as e:                      # noqa: BLE001  單支失敗不影響其他支
            failed += 1
            msg = str(e)[:500]
            log(f"  ✗ {vid} 失敗：{msg}")
            db.collection(COLL).document(vid).set({"id": vid, "stage": "failed", "attempts": int(st.get("attempts") or 0) + 1, "error": msg,
                                                    "failedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}, merge=True)
        finally:
            shutil.rmtree(work, ignore_errors=True)
    log(f"本輪：筆記 {len(pend)}、失敗 {failed}（推送成功後才標記完成）")
    gh = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh:
        with open(gh, "a", encoding="utf-8") as f:
            f.write(f"### 常看 YouTube 重點筆記\n- 收件匣草稿 {len(drafts)} 支、筆記 {len(pend)} 支、失敗 {failed} 支\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", nargs="?", default="run", choices=["run", "front", "commit-state"],
                    help="run＝讀草稿做筆記與送審包；front＝把本輪筆記併入前台索引（推 main 衝突後重來用）；commit-state＝推送成功後標記完成")
    ap.add_argument("--pending", default=str(Path(os.environ.get("RUNNER_TEMP") or tempfile.gettempdir()) / "ytnotes" / "pending.json"),
                    help="本輪成果暫存（不進 repo；含逐字稿，只在執行環境暫存）")
    ap.add_argument("--content-dir", default="", help="content 分支的工作目錄（run 需要）")
    ap.add_argument("--video", default="", help="只處理這支影片（收件匣須有它的草稿）")
    ap.add_argument("--force", action="store_true", help="已做過筆記也重做")
    ap.add_argument("--max", type=int, default=8, help="本輪最多處理幾支")
    a = ap.parse_args()
    if a.cmd == "front":
        return cmd_front(a.pending)
    if a.cmd == "commit-state":
        return cmd_commit_state(a.pending)
    if not a.content_dir:
        ap.error("run 需要 --content-dir")
    cmd_run(a)


if __name__ == "__main__":
    main()
