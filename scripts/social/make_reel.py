"""PilotOne Reels 產生器：圖卡 → 9:16 直式 24 秒 Reels（含原創／授權配樂）

用法：python3 scripts/social/make_reel.py spec.json
spec.json：
  {"hook": "開場大字（可含 \\n）", "sub": "副標", "cta": "結尾呼籲", "cards": ["a.jpg", ...],
   "out": "reel.mp4", "cover": "cover.jpg", "music_dir": "assets/reels/music", "seed": "貼文 id"}
結構（共 24 秒）：開場 3 秒大字鉤子 → 圖卡平分 18 秒（緩慢推近）→ 結尾 3 秒追蹤呼籲。
配樂：tracks.json 中 license 在 ALLOWED_LICENSES 的曲目，依 seed 固定挑一首，淡入淡出。
輸出最後一行印出 JSON：{"out", "cover", "seconds", "track": {...}}。
需要：ffmpeg、Pillow、CJK 字型（GitHub Actions 由 social-publish.yml 安裝 fonts-noto-cjk）。
"""
import hashlib, json, os, shutil, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1080, 1920, 30
TOTAL, HOOK, CTA = 24, 3, 3
BG = (16, 22, 36)
GOLD = (212, 178, 106)
WHITE = (240, 238, 232)
NO_START = set("，、。．：；！？）」』】〉》,.:;!?)%")
ALLOWED_LICENSES = {"original", "cc0", "commercial-purchased"}
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LOGO = os.path.join(ROOT, "assets", "brand_icon.png")
FONTS = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]

def font(sz):
    for f in FONTS:
        if os.path.exists(f): return ImageFont.truetype(f, sz)
    raise SystemExit("找不到中文字型（需 fonts-noto-cjk）")

def wrap(d, text, f, maxw):
    lines, cur = [], ""
    for ch in text:
        if ch == "\n":
            lines.append(cur); cur = ""; continue
        if d.textlength(cur + ch, font=f) > maxw:
            if ch in NO_START and cur:  # 避頭點：標點不放行首，連同前一字移到下一行
                lines.append(cur[:-1]); cur = cur[-1] + ch
            else:
                lines.append(cur); cur = ch
        else: cur += ch
    if cur: lines.append(cur)
    return lines[:5]

def brand(img):
    d = ImageDraw.Draw(img)
    if os.path.exists(LOGO):
        lg = Image.open(LOGO).convert("RGBA").resize((110, 110)); img.paste(lg, (60, H - 180), lg)
    d.text((190, H - 172), "艾倫報報", font=font(44), fill=GOLD)
    d.text((190, H - 112), "ALLEN I³ AURORA", font=font(30), fill=WHITE)

def text_slide(main, sub, path, size):
    img = Image.new("RGB", (W, H), BG); d = ImageDraw.Draw(img)
    f = font(size); lines = wrap(d, main, f, W - 160); lh = int(size * 1.3)
    y = H // 2 - len(lines) * lh // 2 - 60
    for ln in lines:
        d.text(((W - d.textlength(ln, font=f)) / 2, y), ln, font=f, fill=GOLD); y += lh
    if sub:
        fs = font(46)
        for ln in wrap(d, sub, fs, W - 200):
            d.text(((W - d.textlength(ln, font=fs)) / 2, y + 30), ln, font=fs, fill=WHITE); y += 64
    brand(img); img.save(path, quality=92)

def card_slide(card, path):
    img = Image.new("RGB", (W, H), BG)
    c = Image.open(card).convert("RGB")
    s = min(W / c.width, (H - 420) / c.height)
    c = c.resize((int(c.width * s), int(c.height * s)), Image.LANCZOS)
    img.paste(c, ((W - c.width) // 2, (H - 200 - c.height) // 2 + 40))
    brand(img); img.save(path, quality=92)

def run(*args):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)

def segment(still, secs, out, zoom):
    n = int(secs * FPS)
    vf = (f"scale=2160:-1,zoompan=z='min(1+0.0008*on,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={n}:s={W}x{H}:fps={FPS}"
          if zoom else f"fps={FPS}")
    run("-loop", "1", "-i", still, "-t", f"{secs:.3f}", "-vf", vf, "-c:v", "libx264", "-preset", "veryfast",
        "-pix_fmt", "yuv420p", "-r", str(FPS), out)

def pick_track(music_dir, seed):
    try:
        with open(os.path.join(music_dir, "tracks.json"), encoding="utf-8") as fh: tracks = json.load(fh)["tracks"]
    except (OSError, ValueError, KeyError): return None
    ok = [t for t in tracks if t.get("license") in ALLOWED_LICENSES and os.path.exists(os.path.join(music_dir, t["file"]))]
    if not ok: return None
    i = int(hashlib.sha1(str(seed).encode()).hexdigest(), 16) % len(ok)
    return dict(ok[i], path=os.path.join(music_dir, ok[i]["file"]))

def main(spec_path):
    tmp = tempfile.mkdtemp()
    try: build(spec_path, tmp)
    finally: shutil.rmtree(tmp, ignore_errors=True)

def build(spec_path, tmp):
    with open(spec_path, encoding="utf-8") as fh: sp = json.load(fh)
    cards = [c for c in sp.get("cards", []) if os.path.exists(c)][:6]
    segs = []
    text_slide(sp["hook"], sp.get("sub", ""), f"{tmp}/hook.jpg", 92)
    segment(f"{tmp}/hook.jpg", HOOK, f"{tmp}/s0.mp4", False); segs.append(f"{tmp}/s0.mp4")
    if cards:
        per = (TOTAL - HOOK - CTA) / len(cards)
        for i, c in enumerate(cards):
            card_slide(c, f"{tmp}/c{i}.jpg"); segment(f"{tmp}/c{i}.jpg", per, f"{tmp}/s{i+1}.mp4", True); segs.append(f"{tmp}/s{i+1}.mp4")
    else:  # 純文字貼文：鉤子畫面延長
        segment(f"{tmp}/hook.jpg", TOTAL - HOOK - CTA, f"{tmp}/s1.mp4", True); segs.append(f"{tmp}/s1.mp4")
    text_slide(sp.get("cta") or "追蹤艾倫報報\n每個交易日\n台股情報準時送達", "按讚・留言・分享給一起看盤的朋友", f"{tmp}/cta.jpg", 76)
    segment(f"{tmp}/cta.jpg", CTA, f"{tmp}/se.mp4", False); segs.append(f"{tmp}/se.mp4")
    with open(f"{tmp}/list.txt", "w") as fh: fh.writelines(f"file '{s}'\n" for s in segs)
    run("-f", "concat", "-safe", "0", "-i", f"{tmp}/list.txt", "-c", "copy", f"{tmp}/video.mp4")
    track = pick_track(sp.get("music_dir") or os.path.join(ROOT, "assets", "reels", "music"), sp.get("seed", sp["out"]))
    if track:
        run("-i", f"{tmp}/video.mp4", "-stream_loop", "-1", "-i", track["path"], "-t", str(TOTAL),
            "-filter_complex", f"[1:a]volume=0.7,afade=t=in:d=0.8,afade=t=out:st={TOTAL-2}:d=2[a]",
            "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-map_metadata", "-1", sp["out"])
    else:
        run("-i", f"{tmp}/video.mp4", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", str(TOTAL),
            "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-movflags", "+faststart", "-map_metadata", "-1", sp["out"])
    if sp.get("cover"):
        Image.open(f"{tmp}/hook.jpg").convert("RGB").save(sp["cover"], quality=88)
    info = {"out": sp["out"], "cover": sp.get("cover"), "seconds": TOTAL,
            "track": {k: track[k] for k in ("id", "title", "license", "credit") if k in track} if track else None}
    print(json.dumps(info, ensure_ascii=False))

if __name__ == "__main__":
    main(sys.argv[1])
