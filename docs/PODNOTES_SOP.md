# 常聽 Podcast 重點筆記 SOP

**音檔 → 逐字稿 → 摘要，全程在 GitHub Actions**（2026-11-24 起；取代原本依賴 Mac mini 與 Claude 排程的路線）。
Allen 的決定：只做後台勾選的節目（先開 游庭皓的財經皓角、兆華與股惑仔、AI懶人報），每節目每天最新 1 集；逐字稿不公開；圖卡莫蘭迪藍；一律經 PilotOne 人工核准發布；摘要引擎用 Anthropic API。

## 流程（`.github/workflows/podnotes.yml` → `scripts/podnotes/pipeline.py`）

1. **選集**：讀 `scripts/podcast/feeds.json`（RSS、代碼、語言）＋後台「Podcast 重點筆記 → 啟用節目」（Firestore `aurora_podnotes/shows`；沒設定的節目看 feeds.json 的 `notes`；後台也可新增／修改／刪除節目，以後台為準）。每個啟用節目取 36 小時內、同一台北日期最新的一集；集數 ID＝`<代碼>-<YYYYMMDD>`。選集沿用 `scripts/ytnotes/ytnotes.py` 的 `parse_rss`／`pick_episodes`。
2. **轉錄**：下載 RSS 音檔（上限 600 MB）→ ffmpeg 16 kHz 單聲道 → 中文 FunASR（`scripts/ytnotes/funasr_run.py`：paraformer-zh＋fsmn-vad＋ct-punc 標點＋OpenCC 台灣繁體；≤20 分鐘整段並加 cam++ 說話者，更長切 10 分鐘一段、各段獨立程序、不做說話者並以 `sentence_timestamp` 取逐句時間——整段跑長音檔會記憶體不足被終止）；英文或 `feeds.json` 標 `"asr": "whisper"` 的中英夾雜節目（AI懶人報）用 faster-whisper（`PODNOTES_WHISPER`，預設 large-v3-turbo，中文再轉台灣繁體）→ 逐字稿（每段 `[分:秒]`）。熱詞與固定錯字替換：`scripts/podnotes/dict/熱詞.txt`、`替換規則.tsv`（節目名、主持人、常見公司名；實跑發現新的固定錯字就加）。2026-11-24 實測：53 分鐘中文約 7 分鐘、18 分鐘 Whisper 約 7 分鐘。
3. **保存逐字稿**：寫 Firestore `aurora_podcast_transcripts/<集數ID>`（`stage: transcribed`）。規則 r14：**管理者唯讀、前端不可寫**。repo 是公開的，逐字稿**不寫進 repo、不印在 Actions 日誌**。
4. **筆記**（需 Secret `ANTHROPIC_API_KEY`）：逐字稿（上限約 9 萬字）＋節目資訊交給 Claude（`vars.PODNOTES_MODEL`，預設 `claude-sonnet-5-5`；指令 `scripts/podnotes/prompt.md`），回傳 JSON：校正清單（只套用逐字稿裡真的有的 from→to）、headline（依 Allen 的下標準則）、3～5 行摘要、康乃爾 4～6 列＋一句話總結、FB／IG／Threads 三版各自撰寫的文案、hashtag、待核對清單。`make_package.py` 驗證（字數、三版不可相同、IG 不放網址…），不過就帶著錯誤請模型重寫，最多 3 次。
5. **產出**：莫蘭迪藍圖卡（FB 1200×630、IG 1080×1080）→ 送審包推 `content` 分支 `content/pn-<集數ID>/<YYYYMMDD>/`（topic `pn-<集數ID>`）→ `social-publish.yml` 匯入成 PilotOne 草稿 `cs_pn-<集數ID>_<YYYYMMDD>` 並通知審核；圖卡 `assets/podnotes/<集數ID>_FB|IG.png`、前台索引 `data/podnotes.json`（最多 60 集，不含逐字稿）推 main；Firestore 套用校正、`stage: noted`、記下待核對清單。
6. **沒有金鑰**：只做 1～3，`stage` 停在 `transcribed`；設定金鑰後下一輪自動補做筆記。

排程：台北每日 10:17／13:47／20:17／22:47（GitHub cron 可能延遲，排程監控會自動補跑）。手動：Actions →「常聽 Podcast 重點筆記」→ Run workflow，可填節目代碼（只做該節目最新一集、不看時間窗）與 `force`（已處理也重做）。

失敗：轉錄失敗記 `stage: failed`，下一輪自動重試，累計 2 次放棄；音檔主機暫時性錯誤（HTTP 5xx／429、連線中斷、逾時，如 SoundCloud `HTTP Error 500`）同一輪先等 5／20／60 秒重試 3 次，仍失敗不計入 2 次上限、下一輪一定再試（2026-11-30）；寫筆記失敗保留逐字稿、下一輪重試。後台「處理進度」看每集階段、錯誤與待核對處。

## 前台與後台

- 前台：`aurora-data.js` 讀 `data/podnotes.json` 成 `AURORA.podNotes`（source `notes`），同節目同日優先於後台／內建集數；**未轉錄成功的集數不發布**（只有 RSS 節目說明、還沒有逐字稿筆記者前台一律不顯示，該節目顯示上一集已完成的筆記）；首頁只放最新 1 則，`podcast.html` 列各節目最新一集＋歷期重點筆記；`podcast.html?pn=<集數ID>#pn-<集數ID>` 直接展開該集圖卡（社群文案用這個連結）。
- 後台 `admin/#podnotes`：筆記與逐字稿（可搜尋、複製）／手動新增／處理進度／啟用節目。

## 排程補位（2026-12-03）

`podnotes.yml` 的 GitHub cron 常延後數小時（2026-12-03 台北 10:17 那輪到 12:30 仍未觸發，當天早上的集數沒有筆記）。`social-publish.yml` 常駐輪詢的 `podnotes_sync` 約每 10 分鐘查一次：時點（台北 10:17／13:47／20:17／22:47）過了 8 分鐘、且 `podnotes.yml` 自該時點起沒有任何執行（排程、手動、push 皆算）就以 workflow_dispatch 觸發；超過 200 分鐘不補，留給下一個時點。判斷邏輯 `scripts/podnotes/slot.mjs`（`SLOTS` 須與 `podnotes.yml` 的 cron 一致），測試 `node --test scripts/podnotes/slot.test.mjs`。遲到的 cron 之後才觸發也無妨，已處理的集數會略過。

## 手動新增一集（後台 `admin/#podnotes` →「手動新增」，2026-11-29）

指定**單一集**做筆記：不受「啟用節目」與 36 小時時間窗限制，可補做舊集、同一天的第二集，或不在常聽清單的節目。三種方式：

| 方式 | 怎麼填 | 管線怎麼找 |
|---|---|---|
| 常聽節目挑一集 | 選節目 →「載入最近集數」點「加入」；瀏覽器讀不到該節目 RSS（跨網域）時改填發布日期（台北）／標題關鍵字 | 點選的集數直接帶音檔網址；日期／關鍵字由管線到該節目 RSS 找（同日多集取最新） |
| Apple Podcasts 連結 | 對該集「⋯ → 分享 → 拷貝連結」（網址含 `?i=`） | iTunes lookup 查節目名稱、標題、音檔（最近 200 集內）；RSS 與 feeds.json 相同就沿用該節目代碼與語言設定，否則代碼 `ap<節目ID>` |
| 音檔網址 | 節目（或自訂名稱＋代碼）、集數標題、發布日期、https 音檔直連**或單集網頁網址** | 音檔直連：直接下載。單集網頁（如 `open.firstory.fm/story/…`）：常聽節目先到 RSS 以網址（對不到再用標題）找出該集，改用 RSS 的音檔與**實際發布日期**；其他節目下載時從網頁原始碼找音檔（og:audio／`<audio>`／內嵌的 .mp3）。貼 Apple Podcasts 單集連結自動改走 iTunes lookup；Spotify／YouTube 只有常聽節目能靠標題對到 RSS |

- 資料：Firestore `aurora_podnotes/manual` `{items:[{rid, kind: rss|apple|audio, code, show, lang, date, keyword, link, audioUrl, title, published, addedAt, retry}], updatedAt}`（管理者寫、最多 30 筆，規則 r17）。管線每輪**優先**處理，解析結果回寫 `aurora_podnotes/manual_status`（`{items:{<rid>:{state: resolved|failed, episodeId, show, title, ep, error, attempts, retry}}}`，前端不可寫）；轉錄與筆記階段照舊記在 `aurora_podcast_transcripts/<集數ID>`。
- 集數 ID 仍是 `<代碼>-<YYYYMMDD>`；同節目同一天已有**另一集**時用 `<代碼>-2-<YYYYMMDD>`（-3…），同一個音檔視為同一集、不重做。
- 找不到集數自動再試到第 3 輪，之後等後台按「重試」；已完成的按「重做」會重新轉錄並重寫筆記（`retry` 時間戳改變即視為重試）。從清單移除只是不再追蹤，已做好的筆記不受影響。
- 「儲存並立即處理」另寫一筆 `aurora_ops_requests`（`podnotes.yml` dispatch），排程監控代理幾分鐘內啟動管線；「只儲存」則等下一輪排程。手動以節目代碼執行 workflow（`episode` 參數）時不處理手動新增清單。
- **2026-11-29 修正**：音檔網址欄貼成單集網頁時，管線把網頁當音檔下載 → `ffmpeg … Invalid data found when processing input`。現在下載後先看 Content-Type 與檔頭，是網頁就照上表找真正的音檔，找不到會在處理進度寫明原因；還沒轉錄成功的「音檔網址」請求每輪重新解析一次，集數ID 因發布日期更正而改變時，舊 ID 的失敗紀錄會自動清掉。
- 測試：`test_pipeline.py` 的 `ManualTest`、`DownloadTest`、`podnotes.test.mjs`「手動新增」。

## 設定

| 項目 | 位置 |
|---|---|
| `ANTHROPIC_API_KEY` | GitHub repo → Settings → Secrets and variables → Actions → Secrets |
| `PODNOTES_MODEL`（選用） | 同上 → Variables（不設＝claude-sonnet-5-5） |
| `FIREBASE_SERVICE_ACCOUNT` | 既有 Secret（寫逐字稿、讀啟用設定） |
| 新增／編輯／刪除常聽節目 | 後台「Podcast 重點筆記 → 啟用節目」：＋新增節目（名稱、代碼、RSS、語言、轉錄器…）、編輯、刪除（內建節目可還原）→「儲存變更」。存 Firestore `aurora_podnotes/shows`（`{code, enabled, removed?, show?, lang?, feed?, page?, tone?, asr?, maxLines?, term?}`，最多 30 個），優先於 `scripts/podcast/feeds.json` 的內建清單；雲端管線（`merge_feeds`）與首頁 RSS 同步（`update-feeds.mjs` 的 `mergeShows`）都會讀。也可照舊直接改 feeds.json |

## 舊路線（已停用）

Mac mini `ytnotes.py` 的 Podcast 掃描（`podcast_feeds_url` 預設空字串）與 Claude 排程 `trig_01BHPcUndhA9rdPUWyxAELGW` 已停用；程式保留作本機備用，不要兩條路線同時開。

## 測試

`python3 -m unittest scripts/podnotes/test_pipeline.py scripts/podnotes/test_package.py scripts/ytnotes/test_podcast.py`、`node --test scripts/podnotes/podnotes.test.mjs scripts/social/bridge.test.mjs`。workflow 每次執行前也會先跑 Python 測試。
