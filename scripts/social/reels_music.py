"""PilotOne Reels 原創配樂產生器（艾倫報報自製，程式合成）

用法：python3 scripts/social/reels_music.py assets/reels/music
以固定的和弦進行與節奏「程式合成」出數首 28 秒的背景配樂（m4a），並寫出 tracks.json。
所有聲音都由本程式的正弦波／雜訊數學運算產生，不含任何取樣或第三方音源，
著作權屬艾倫報報所有，可自由用於本站與社群 Reels（授權說明見 assets/reels/music/LICENSE.md）。
相同參數每次產出相同內容（雜訊用固定種子）。
"""
import json, os, subprocess, sys, tempfile, wave
import numpy as np

SR = 44100
DUR = 28.0

NOTE = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}
def hz(name, octave):
    return 440.0 * 2 ** ((NOTE[name] + 12 * (octave + 1) - 69) / 12)

# 和弦：根音＋音程（半音）
QUAL = {"maj7": [0, 4, 7, 11], "m7": [0, 3, 7, 10], "6": [0, 4, 7, 9], "m9": [0, 3, 7, 10, 14], "13": [0, 4, 10, 14, 21],
        "maj9": [0, 4, 7, 11, 14], "7": [0, 4, 7, 10], "m": [0, 3, 7, 12], "": [0, 4, 7, 12], "sus2": [0, 2, 7, 12]}

TRACKS = [
    {"id": "aurora-dawn", "title": "極光晨曦", "bpm": 84, "mood": "平靜、專業", "chords": [("C", "maj7"), ("A", "m7"), ("F", "maj7"), ("G", "6")], "drums": "soft"},
    {"id": "after-close", "title": "盤後漫步", "bpm": 78, "mood": "Lo-fi、放鬆", "chords": [("D", "m9"), ("G", "13"), ("C", "maj9"), ("A", "7")], "drums": "lofi"},
    {"id": "data-pulse", "title": "數據脈動", "bpm": 100, "mood": "明快、積極", "chords": [("A", "m"), ("F", ""), ("C", ""), ("G", "")], "drums": "drive"},
    {"id": "night-session", "title": "夜盤星光", "bpm": 72, "mood": "沉穩、夜晚", "chords": [("F", "maj7"), ("E", "m7"), ("D", "m7"), ("C", "maj7")], "drums": "soft"},
]

def env_adsr(n, a, r):
    e = np.ones(n)
    na, nr = int(a * SR), int(r * SR)
    if na: e[:na] = np.linspace(0, 1, na)
    if nr: e[-nr:] *= np.linspace(1, 0, nr)
    return e

def tone(f, secs, harm=(1.0,), detune=0.0):
    t = np.arange(int(secs * SR)) / SR
    out = np.zeros_like(t)
    for k, amp in enumerate(harm, 1):
        out += amp * np.sin(2 * np.pi * f * k * t)
        if detune: out += amp * 0.6 * np.sin(2 * np.pi * f * k * (1 + detune) * t)
    return out

def lowpass(x, k=6):
    return np.convolve(x, np.ones(k) / k, mode="same")

def render(tr):
    n = int(DUR * SR)
    mix = np.zeros(n)
    beat = 60.0 / tr["bpm"]
    bar = beat * 4
    rng = np.random.default_rng(sum(map(ord, tr["id"])))
    t0, ci = 0.0, 0
    while t0 < DUR:
        root, q = tr["chords"][ci % len(tr["chords"])]
        ivs = QUAL[q]
        base = hz(root, 3)
        i0 = int(t0 * SR); seg = min(int(bar * SR), n - i0)
        if seg <= 0: break
        # 和聲墊底
        pad = sum(tone(base * 2 ** (iv / 12), bar, (1, 0.25, 0.08), detune=0.003) for iv in ivs) / len(ivs)
        pad *= env_adsr(len(pad), 0.6, 0.5) * 0.22
        mix[i0:i0 + seg] += pad[:seg]
        # 低音：每拍根音
        for b in range(4):
            j = i0 + int(b * beat * SR)
            if j >= n: break
            bs = tone(base / 2, beat * 0.9, (1, 0.3)) * env_adsr(int(beat * 0.9 * SR), 0.01, 0.3) * 0.28
            m = min(len(bs), n - j); mix[j:j + m] += bs[:m]
        # 撥弦琶音：八分音符
        arp = [ivs[k % len(ivs)] + 12 * (k // len(ivs)) for k in range(8)]
        for s, iv in enumerate(arp):
            j = i0 + int(s * beat / 2 * SR)
            if j >= n: break
            L = int(beat * 0.8 * SR)
            pl = tone(base * 2 * 2 ** (iv / 12), beat * 0.8, (1, 0.5, 0.2)) * np.exp(-np.arange(L) / SR * 5) * 0.12
            m = min(L, n - j); mix[j:j + m] += pl[:m]
        # 鼓組
        for b in range(8):
            j = i0 + int(b * beat / 2 * SR)
            if j >= n: break
            if b % 4 == 0 or (tr["drums"] == "drive" and b % 2 == 0):
                L = int(0.25 * SR); tt = np.arange(L) / SR
                kick = np.sin(2 * np.pi * (50 + 90 * np.exp(-tt * 30)) * tt) * np.exp(-tt * 12) * (0.5 if tr["drums"] != "soft" else 0.3)
                m = min(L, n - j); mix[j:j + m] += kick[:m]
            if b % 4 == 2 and tr["drums"] != "soft":
                L = int(0.18 * SR)
                sn = lowpass(rng.standard_normal(L), 3) * np.exp(-np.arange(L) / SR * 25) * 0.12
                m = min(L, n - j); mix[j:j + m] += sn[:m]
            L = int(0.05 * SR)
            hat = (rng.standard_normal(L) - lowpass(rng.standard_normal(L), 8)) * np.exp(-np.arange(L) / SR * 80) * (0.05 if tr["drums"] != "soft" else 0.025)
            m = min(L, n - j); mix[j:j + m] += hat[:m]
        t0 += bar; ci += 1
    if tr["drums"] == "lofi": mix = lowpass(mix, 10)
    mix *= env_adsr(n, 1.0, 2.0)
    mix = mix / (np.max(np.abs(mix)) + 1e-9) * 0.8
    return mix

def main(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    meta = []
    for tr in TRACKS:
        pcm = (render(tr) * 32767).astype(np.int16)
        stereo = np.stack([pcm, pcm], axis=1)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as fh: wav = fh.name
        with wave.open(wav, "wb") as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(stereo.tobytes())
        out = os.path.join(out_dir, tr["id"] + ".m4a")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-c:a", "aac", "-b:a", "96k", "-map_metadata", "-1", out], check=True)
        os.unlink(wav)
        meta.append({"id": tr["id"], "file": tr["id"] + ".m4a", "title": tr["title"], "bpm": tr["bpm"], "mood": tr["mood"],
                     "seconds": DUR, "license": "original", "credit": "艾倫報報原創配樂（程式合成）"})
    with open(os.path.join(out_dir, "tracks.json"), "w", encoding="utf-8") as fh:
        json.dump({"note": "由 scripts/social/reels_music.py 產生；license=original 表示艾倫報報自有著作，可用於 Reels。新增第三方曲目時須填 license 與 source，且 license 必須在 make_reel.py 的 ALLOWED_LICENSES 內。", "tracks": meta}, fh, ensure_ascii=False, indent=2)
    print(f"已產生 {len(meta)} 首配樂 → {out_dir}")

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "assets/reels/music")
