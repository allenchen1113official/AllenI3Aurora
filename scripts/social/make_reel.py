"""PilotOne Reels 產生器：圖卡 → 9:16 直式 24 秒 Reels（含原創／授權配樂）

用法：python3 scripts/social/make_reel.py spec.json
spec.json：
  {"hook": "開場大字（可含 \\n）", "sub": "副標", "cta": "結尾呼籲", "cards": ["a.jpg", ...],
   "kicker": "主題名稱（如 台股台指期快訊）", "out": "reel.mp4", "cover": "cover.jpg", "music_dir": "assets/reels/music", "seed": "貼文 id"}
版面：莫蘭迪淡藍色調＋AllenI3Aurora 品牌（字標、主題膠囊、三 I 標語、艾倫頭像結尾、非投資建議）。
結構（共 24 秒）：開場 3 秒大字鉤子 → 圖卡平分 18 秒（緩慢推近）→ 結尾 3 秒追蹤呼籲。
配樂：tracks.json 中 license 在 ALLOWED_LICENSES 的曲目，依 seed 固定挑一首，淡入淡出。
輸出最後一行印出 JSON：{"out", "cover", "seconds", "track": {...}}。
需要：ffmpeg、Pillow、CJK 字型（GitHub Actions 由 social-publish.yml 安裝 fonts-noto-cjk）。
"""
import hashlib, json, os, shutil, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1080, 1920, 30
TOTAL, HOOK, CTA = 24, 3, 3
# 莫蘭迪淡藍色調（2026-12-21 Allen 指定）＋ AllenI3Aurora 個人品牌元素
BG_TOP = (222, 231, 238)      # 霧藍白
BG_BOT = (190, 207, 220)      # 莫蘭迪淡藍
INK = (44, 62, 80)            # 深石板藍（主文字）
BLUE = (110, 140, 165)        # 莫蘭迪藍（副標、強調）
MUTED = (120, 136, 150)       # 灰藍（輔助字）
GOLD = (176, 150, 104)        # 霧金（Illumination 點綴）
CARD = (250, 251, 252)
NO_START = set("，、。．：；！？）」』】〉》,.:;!?)%")
ALLOWED_LICENSES = {"original", "cc0", "commercial-purchased"}
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LOCKUP = os.path.join(ROOT, "assets", "brand_lockup.png")
AVATAR = os.path.join(ROOT, "assets", "avatar-large.jpeg")
TAGLINE = "洞察世界．累積智慧．點亮未來。"
KICKER = "INSIGHT · INTELLIGENCE · ILLUMINATION"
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

_BG = None
def background():
    """霧藍漸層＋淡淡的極光弧（低飽和青綠／紫／霧金），畫一次重複使用"""
    global _BG
    if _BG is None:
        # 只用 Pillow（GitHub runner 以 apt 裝 python3-pil，沒有 numpy；2026-12-28 修正 12/21 起產片全失敗）
        g = Image.linear_gradient("L").resize((W, H))
        bg = Image.composite(Image.new("RGB", (W, H), BG_BOT), Image.new("RGB", (W, H), BG_TOP), g)
        for cx, cy, r, col, a in [(200, 260, 620, (150, 200, 190), 0.22), (900, 520, 700, (170, 160, 205), 0.18), (540, 1700, 760, (215, 200, 165), 0.16)]:
            # radial_gradient：中心 0、半徑 128 處 255 → 換成 (1 - 距離/半徑)² × 透明度
            m = Image.radial_gradient("L").resize((2 * r, 2 * r)).point(lambda v, a=a: int(max(0.0, 1 - v / 255) ** 2 * a * 255))
            bg.paste(Image.new("RGB", (2 * r, 2 * r), col), (cx - r, cy - r), m)
        _BG = bg
    return _BG.copy()

def center(d, y, text, f, fill):
    d.text(((W - d.textlength(text, font=f)) / 2, y), text, font=f, fill=fill)

def header(img, kicker):
    """頂部：品牌字標＋主題膠囊"""
    d = ImageDraw.Draw(img)
    if os.path.exists(LOCKUP):
        lg = Image.open(LOCKUP).convert("RGBA"); lg = lg.resize((400, int(400 * lg.height / lg.width)))
        img.paste(lg, ((W - lg.width) // 2, 110), lg)
    if kicker:
        f = font(34); tw = d.textlength(kicker, font=f)
        x0 = (W - tw) / 2 - 30
        d.rounded_rectangle((x0, 270, x0 + tw + 60, 330), radius=30, fill=(255, 255, 255), outline=BLUE, width=2)
        center(d, 278, kicker, f, BLUE)

def footer(img):
    d = ImageDraw.Draw(img)
    d.line((120, H - 190, W - 120, H - 190), fill=(170, 186, 200), width=2)
    center(d, H - 168, KICKER, font(26), MUTED)
    center(d, H - 120, "艾倫報報 ALLEN I³ AURORA ・ 本內容非投資建議", font(28), INK)

def text_slide(main, sub, path, size, kicker=""):
    img = background(); d = ImageDraw.Draw(img); header(img, kicker)
    f = font(size); lines = wrap(d, main, f, W - 160); lh = int(size * 1.32)
    y = H // 2 - len(lines) * lh // 2 - 80
    for ln in lines:
        center(d, y, ln, f, INK); y += lh
    if sub:
        d.line((W / 2 - 60, y + 24, W / 2 + 60, y + 24), fill=GOLD, width=5); y += 56
        fs = font(46)
        for part in sub.split("｜"):  # 「副標｜日期」分行，避免日期被折斷
            for ln in wrap(d, part.strip(), fs, W - 200):
                center(d, y, ln, fs, BLUE); y += 64
    footer(img); img.save(path, quality=92)

def cta_slide(main, path):
    """結尾：艾倫頭像＋追蹤呼籲＋品牌標語"""
    img = background(); d = ImageDraw.Draw(img); header(img, "")
    if os.path.exists(AVATAR):
        av = Image.open(AVATAR).convert("RGB").resize((300, 300))
        mask = Image.new("L", (300, 300), 0); ImageDraw.Draw(mask).ellipse((0, 0, 300, 300), fill=255)
        d.ellipse(((W - 316) / 2, 452, (W + 316) / 2, 768), fill=(255, 255, 255))
        img.paste(av, ((W - 300) // 2, 460), mask)
    center(d, 810, "我是艾倫・陪你每天看懂台股", font(40), BLUE)
    f = font(78); y = 920
    for ln in wrap(d, main, f, W - 160):
        center(d, y, ln, f, INK); y += 104
    center(d, y + 40, TAGLINE, font(44), GOLD)
    center(d, y + 116, "按讚・留言・分享給一起看盤的朋友", font(36), MUTED)
    footer(img); img.save(path, quality=92)

def card_slide(card, path, kicker=""):
    img = background(); d = ImageDraw.Draw(img); header(img, kicker)
    c = Image.open(card).convert("RGB")
    top, bottom = 380, H - 230
    s = min((W - 140) / c.width, (bottom - top) / c.height)
    c = c.resize((int(c.width * s), int(c.height * s)), Image.LANCZOS)
    x, y = (W - c.width) // 2, top + (bottom - top - c.height) // 2
    shadow = Image.new("RGBA", (c.width + 40, c.height + 40), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle((20, 26, c.width + 20, c.height + 26), radius=24, fill=(60, 80, 100, 60))
    from PIL import ImageFilter
    shadow = shadow.filter(ImageFilter.GaussianBlur(12))
    img.paste(shadow, (x - 20, y - 20), shadow)
    d.rounded_rectangle((x - 12, y - 12, x + c.width + 12, y + c.height + 12), radius=24, fill=CARD)
    img.paste(c, (x, y))
    footer(img); img.save(path, quality=92)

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
    kicker = sp.get("kicker", "")
    text_slide(sp["hook"], sp.get("sub", ""), f"{tmp}/hook.jpg", 92, kicker)
    segment(f"{tmp}/hook.jpg", HOOK, f"{tmp}/s0.mp4", False); segs.append(f"{tmp}/s0.mp4")
    if cards:
        per = (TOTAL - HOOK - CTA) / len(cards)
        for i, c in enumerate(cards):
            card_slide(c, f"{tmp}/c{i}.jpg", kicker); segment(f"{tmp}/c{i}.jpg", per, f"{tmp}/s{i+1}.mp4", True); segs.append(f"{tmp}/s{i+1}.mp4")
    else:  # 純文字貼文：鉤子畫面延長
        segment(f"{tmp}/hook.jpg", TOTAL - HOOK - CTA, f"{tmp}/s1.mp4", True); segs.append(f"{tmp}/s1.mp4")
    cta_slide(sp.get("cta") or "追蹤艾倫報報\n每個交易日\n台股情報準時送達", f"{tmp}/cta.jpg")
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
