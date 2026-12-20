# PilotOne Reels 配樂授權說明

本資料夾的 `license: "original"` 曲目由 `scripts/social/reels_music.py` 以程式數學合成（正弦波、雜訊），
不含任何取樣、第三方音源或既有樂曲，著作權屬「艾倫報報 ALLEN I³ AURORA」所有，
可自由用於本站、Facebook／Instagram Reels 與其他社群平台。

新增第三方曲目時：
1. 只能放授權明確允許「商業用途、上傳社群影片、免署名或已署名」的曲目（例如自己購買的商用授權、CC0）。
2. 在 `tracks.json` 填 `license`（如 `cc0`、`commercial-purchased`）、`source`（取得網址或授權證明）與 `credit`。
3. `license` 必須在 `scripts/social/make_reel.py` 的 `ALLOWED_LICENSES` 內，否則產生器不會選用。
