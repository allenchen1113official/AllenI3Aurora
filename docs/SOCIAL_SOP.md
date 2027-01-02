# PilotOne · 社群自動發文 SOP（Facebook 粉專／Instagram／Threads／YouTube）

**產品名：PilotOne（社群發文中控）** — 一次製作 · 一鍵起飛。品牌隸屬「艾倫報報 ALLEN I³ AURORA」，視覺沿用 Aurora tokens（夜空底＋極光漸層），標誌為 `assets/pilotone/pilotone-mark.svg`（極光航線環＋「1」）。

| 入口 | 網址 | 內容 |
|------|------|------|
| PilotOne 獨立管理頁 | https://allenchen1113official.github.io/AllenI3Aurora/admin/pilotone/ | 中控台（`#hub`）＋發文審核（`#review`）兩個面板，PilotOne 品牌殼 |
| 後台管理 | https://allenchen1113official.github.io/AllenI3Aurora/admin/ | 左側導覽「PilotOne 中控台」「PilotOne 審核」，與獨立頁共用同一份元件與 `aurora_social_posts` 佇列 |

兩個入口都用後台的管理者帳號登入（Firebase Auth，Email 需為 `OWNER_EMAIL`）；`admin/pilotone/index.html` 只是設定 `window.PILOTONE=true` 後載入同一份 `admin/admin.jsx`＋`admin/content-hub.jsx`，沒有另一套程式。文件中「後台『社群發文』」即 PilotOne 審核、「內容中控台」即 PilotOne 中控台。

後台審核 → GitHub Actions 排程器 → Meta Graph API。後台只負責內容與決策，Token 只存在 GitHub Secrets，前端完全碰不到。

```
電子報「Facebook / IG 貼文」分頁 ─┐
後台「社群發文 → 新增貼文」 ───────┴→ aurora_social_posts（draft，待審核）
                                        │ 你在後台編修、預覽、核准並設定時間
                                        ▼ queueState = pending
social-publish.yml（常駐輪詢：每 2 分鐘發文、每 6 分鐘完整匯入、新送審包約 20 秒起跑快速收件）── scripts/social/publish-social-posts.mjs
   ├─ 預定時間在 20 分鐘～29 天內 → 交給 Meta 原生排程（準時到分鐘）
   ├─ 已到期／20 分鐘內 → 立即發布
   ├─ 原生排程到期 → 對帳，標記已發布並取回貼文連結
   ├─ 取消請求 → 刪除 Meta 端排程貼文，退回待審核
   └─ Instagram／Threads（無原生排程）→ 到期前 5 分鐘內：建立容器 → 確認 FINISHED → 發布
```

後台「內容中控台 → 建立內容」可一次勾選 FB／IG／Threads 並逐平台微調文字；三個平台各自獨立，某平台失敗或 Token 失效不影響其他平台。IG、Threads 都是選用：沒設定對應 Secrets 時，該平台的貼文會標記失敗並說明缺什麼，FB 照常運作。

## 一、事前授權清單

| # | 項目 | 誰可以做 | 狀態 |
|---|------|----------|------|
| 1 | 擁有「艾倫報報」Facebook 粉專的完整管理權 | 自己 | ☐ |
| 2 | 建立 Meta Business 帳號，並把粉專加入 | 自己 | ☐ |
| 3 | 在 developers.facebook.com 建立 App（類型：Business） | 自己 | ☐ |
| 4 | GCP 專案 `alleni3aurora` 的 IAM 權限（加授服務帳戶角色） | 自己 | ☐ |
| 5 | GitHub repo 的 Secrets 設定權 | 自己 | ☐ |

## 二、Meta 設定

1. **建立 App**：developers.facebook.com → 我的應用程式 → 建立 → 類型選「Business」，連結到你的 Business 帳號。
2. **建立系統使用者**：business.facebook.com → 設定 → 使用者 → 系統使用者 → 新增（角色：管理員）。
3. **指派資產**：在該系統使用者頁面 →「指派資產」→ 選粉專「艾倫報報」→ 開啟「管理粉絲專頁」的完整權限；同一頁也把第 1 步的 App 指派給它。
4. **產生 Token**：系統使用者 →「產生新權杖」→ 選第 1 步的 App，到期時間選「永不」，勾選權限：
   - `pages_manage_posts`
   - `pages_read_engagement`
   - `pages_show_list`
   - `read_insights`、`pages_read_user_content`、`instagram_manage_insights`（選用；成效同步讀 FB 一般貼文的觸及、心情與留言，以及 IG 觸及，見第九之一節）
5. **換成粉專 Token**：系統使用者 Token 不能直接代表粉專發文，要再換一次（在本機終端機執行，`<SYSTEM_USER_TOKEN>` 換成上一步的值）：
   ```bash
   curl -s "https://graph.facebook.com/v25.0/me/accounts?access_token=<SYSTEM_USER_TOKEN>"
   ```
   回傳的 `data[]` 中找到「艾倫報報」，記下它的 `id`（＝ **META_PAGE_ID**）與 `access_token`（＝ **META_PAGE_TOKEN**，由不會過期的系統使用者 Token 換得，同樣不會過期）。
6. **驗證**（不會發文）：
   ```bash
   curl -s "https://graph.facebook.com/v25.0/<META_PAGE_ID>?fields=id,name&access_token=<META_PAGE_TOKEN>"
   ```
   回傳粉專名稱即正確。

> 只發自己的粉專、且操作者是 App 的管理員時，App 維持「開發模式」即可，不需送審。

## 二之一、Instagram 設定（選用）

前提：IG 帳號已轉為**商業帳號**（或創作者帳號），並在 IG App「帳號中心」連結到「艾倫報報」粉專。

1. 第二節第 4 步產生 Token 時，額外勾選：`instagram_basic`、`instagram_content_publish`（成效同步要讀 IG 觸及再加 `instagram_manage_insights`），並在「指派資產」把 IG 帳號也指派給系統使用者。重新產生後照第 5 步換出新的粉專 Token，更新 `META_PAGE_TOKEN`。
2. 取得 IG 商業帳號 ID（＝ **META_IG_USER_ID**）：
   ```bash
   curl -s "https://graph.facebook.com/v25.0/<META_PAGE_ID>?fields=instagram_business_account&access_token=<META_PAGE_TOKEN>"
   ```
3. 驗證（不會發文）：
   ```bash
   curl -s "https://graph.facebook.com/v25.0/<META_IG_USER_ID>?fields=id,username&access_token=<META_PAGE_TOKEN>"
   ```

限制：IG 貼文**必須有圖片**（公開 https 網址），文字上限 2,200 字、hashtag 最多 30 個。Meta 官方只保證支援 JPEG；PNG 若被拒，錯誤會顯示在內容庫。

## 二之二、Threads 設定（選用）

Threads 用的是獨立的 API 與 Token（不能沿用 Meta 粉專 Token）。

1. developers.facebook.com → 建立 App → 使用案例選「存取 Threads API」，權限勾 `threads_basic`、`threads_content_publish`。
2. 在 App 的「Threads 測試人員」加入自己的 Threads 帳號，並到 Threads App → 設定 → 帳號 → 網站權限 接受邀請。
3. 用 App 的「使用者權杖產生器」產生短效 Token，換成 60 天長效 Token：
   ```bash
   curl -s "https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=<APP_SECRET>&access_token=<SHORT_TOKEN>"
   ```
   回傳的 `access_token` ＝ **THREADS_TOKEN**。
4. 取得使用者 ID（＝ **THREADS_USER_ID**）：
   ```bash
   curl -s "https://graph.threads.net/v1.0/me?fields=id,username&access_token=<THREADS_TOKEN>"
   ```

**自動續期**：長效 Token 60 天到期。排程器每天自動續期一次，新 Token 存在 Firestore `aurora_social_secrets/threads`（安全規則禁止前端讀寫，只有排程器能存取），所以 Secret 不需要每 60 天手動更新。後台「平台連線」會顯示到期日，剩不到 7 天會警示（2026-12-17 起 FB／IG 的 Meta Token 也顯示有效期限與資料存取到期日，由排程器以 debug_token 查詢）。若手動更新了 `THREADS_TOKEN` Secret，排程器會自動改用新的那一把。

限制：文字上限 500 字；可附一張圖片。

## 二之三、YouTube 設定（選用）

YouTube 走 Google OAuth（不是 Meta）。排程器用 **refresh token** 換 access token 後呼叫 YouTube Data API v3 上傳影片。

> 2026-11-24 實作修訂：依 Mac mini 實際操作補上新版 Console 介面名稱、Node 安裝、`redirect_uri_mismatch` 與密鑰外洩處理。

1. Google Cloud Console（https://console.cloud.google.com/）→ 建立（或沿用）專案 → **API 和服務 → 程式庫** 搜尋「YouTube Data API v3」→ 啟用。
2. **OAuth 同意畫面**（新版介面已移到「**Google Auth Platform**」，直達 https://console.cloud.google.com/auth/audience ）：
   - 使用者類型「**外部**」（選「內部」需 Workspace 帳號，且不會出現新增測試使用者），App 名稱自訂。
   - 範圍（新版在「資料存取」頁）加入 `…/auth/youtube.upload` 與 `…/auth/youtube.readonly`。
   - **測試使用者**：新版在左側「**目標對象**」（Audience）→ 往下捲到「測試使用者」→「＋ Add users」→ 輸入**擁有頻道的 Google 帳號** Email → 儲存。舊版在「編輯應用程式」第 3 步。頻道若是品牌帳號，填個人 Google 帳號，授權時再選品牌頻道。
   - 同一頁最上方「發布狀態」→「**發布應用程式**」→ 確認，狀態變「**正式版**」（In production）。僅自用不需送審，授權時會出現「Google 尚未驗證這個應用程式」，按「進階 → 前往〇〇（不安全）」繼續。停在「測試」狀態的 refresh token **7 天就失效**。
3. **建立用戶端**：新版「Google Auth Platform → **用戶端** →＋ 建立用戶端」（直達 https://console.cloud.google.com/auth/clients ；舊版「憑證 → 建立憑證 → OAuth 用戶端 ID」）。
   - 應用程式類型選「**電腦版應用程式**」（繁中介面對 Desktop app 的譯名；不是「網頁應用程式」），不必填重新導向 URI，記下用戶端 ID 與密鑰。
   - ⚠️ 選成「網頁應用程式」會在授權時出現「已封鎖存取權：這個應用程式的要求無效／錯誤 400：redirect_uri_mismatch」。改法：重建一個「電腦版應用程式」用戶端並刪掉舊的（建議）；或在網頁應用程式的「已授權的重新導向 URI」加入 `http://127.0.0.1:8765/`（含結尾斜線、用 127.0.0.1 不用 localhost，儲存後等 1～5 分鐘）。
4. 在本機（Mac mini 的 macOS「終端機」；Claude 的雲端／device_bash 環境不行，需要本機瀏覽器回呼）取得 refresh token：
   - 需要 Node 18 以上。`node -v` 出現 `command not found: node` → `brew install node`；沒有 brew 先試 `eval "$(/opt/homebrew/bin/brew shellenv)"`，仍沒有就到 https://nodejs.org/ 下載 LTS 的 macOS .pkg 安裝，裝完重開終端機。
   ```bash
   git clone --depth 1 https://github.com/allenchen1113official/AllenI3Aurora.git ~/aurora_tmp
   cd ~/aurora_tmp
   YT_CLIENT_ID='<用戶端ID>' YT_CLIENT_SECRET='<密鑰>' node scripts/social/youtube-auth.mjs
   ```
   打開終端機印出的授權網址（換過用戶端 ID 就要用**新印出**的網址；舊腳本先 `Ctrl+C` 停掉），登入**擁有頻道的 Google 帳號**並同意 → 瀏覽器顯示「授權完成，頻道：〇〇」→ 終端機印出 `YT_REFRESH_TOKEN`（若顯示沒有頻道，表示登入錯帳號；若報「沒有 refresh_token」，到 https://myaccount.google.com/permissions 移除此 App 後重跑）。
5. 把三個值存入 GitHub Secrets（第四節）：網頁 https://github.com/allenchen1113official/AllenI3Aurora/settings/secrets/actions →「New repository secret」；或在 `~/aurora_tmp` 執行 `gh secret set YT_CLIENT_ID`／`gh secret set YT_CLIENT_SECRET`／`gh secret set YT_REFRESH_TOKEN`（逐一貼值，不顯示在畫面）。完成後 `rm -rf ~/aurora_tmp`。
6. 驗證：Actions → 社群自動發文 → Run workflow（dry_run）→ log 應顯示「YouTube: ● 正常 <頻道名稱>」；排程器下一輪後 PilotOne「平台連線」的 YouTube 卡片由「尚未設定」轉「已連線」。

**密鑰安全**：用戶端密鑰與 refresh token 只存 GitHub Secrets，不要貼進對話、截圖、排程 prompt 或 repo。若密鑰曾外露（例如終端機截圖），到「用戶端」頁點該用戶端 →「新增密鑰」→ 停用並刪除舊密鑰，再更新 `YT_CLIENT_SECRET`（`YT_CLIENT_ID` 不變；refresh token 綁用戶端，換密鑰不需重新授權，但重建用戶端就要重跑第 4 步）。

**影片來源**：內容中控台 YouTube 分頁的「影片網址」必須是**可直接下載的 https 網址**（回應 `Content-Type: video/*`）。排程器會先把整支影片下載到 runner 暫存區再上傳（可續傳；runner 磁碟約 14 GB、本輪上限 30 分鐘，太大的檔案請先壓縮或分段）。
- Google Drive：檔案設「知道連結的使用者可檢視」，網址用 `https://drive.usercontent.google.com/download?id=<檔案ID>&export=download&confirm=t`（一般分享連結回傳的是網頁，會被拒）。
- Firebase Storage：用主控台的「下載網址」（含 `alt=media&token=`）。

**排程方式**：可見度「公開」的影片在核准後即上傳（先為私人）並帶 `publishAt`，由 YouTube 到時自動公開（分鐘級準時，`yt.state` 為「平台端已排程」）；「不公開」「私人」無法定時公開，到預定時間才由排程器上傳。取消排程會**刪除**已上傳的私人影片。

**配額**：YouTube Data API 每日 10,000 單位（太平洋時間午夜重置＝台北 15:00／16:00），上傳一支影片約 1,600 單位，一天最多約 6 支；超過配額的上傳會自動延到下一輪重試。標題上限 100 字（不可含 `<` `>`），說明 5,000 字，標籤取自主稿 Hashtag。

**未通過 YouTube API 稽核的限制**：未經 YouTube「API 服務稽核」的 Cloud 專案，用 API 上傳的影片會被鎖為**私人**（上傳成功、有影片 ID，但別人看不到，`publishAt` 也不會生效）。上線前先用一支短片測試；若被鎖，短期到 YouTube Studio 手動公開，長期向 Google 申請 YouTube API Services Audit（用途：個人頻道排程上傳）。配額單位成本以 Cloud Console「配額」頁為準。

**同一組 OAuth 也供頻道同步使用**：`youtube-sync.yml`（影片清單、訂閱統計、首頁統計卡）會沿用這三個 Secrets（scope 中的 `youtube.readonly`），見 `docs/YOUTUBE_SOP.md`。

## 三、服務帳戶加授 Firestore 權限

排程器沿用既有的 `FIREBASE_SERVICE_ACCOUNT`（原本用來部署 Firestore 規則，角色見 firebase/SETUP_SOP.md 方式 C）。需要再加一個角色才能讀寫貼文佇列：

GCP Console → IAM 與管理 → IAM → 找到該服務帳戶 → 編輯 → 新增角色 **Cloud Datastore 使用者**（`roles/datastore.user`）→ 儲存。

## 四、GitHub Secrets

Repo → Settings → Secrets and variables → Actions：

| 名稱 | 類型 | 內容 |
|------|------|------|
| `FIREBASE_SERVICE_ACCOUNT` | Secret | 既有，不用動（但要完成第三節） |
| `META_PAGE_TOKEN` | Secret | 第二節第 5 步的粉專 `access_token` |
| `META_PAGE_ID` | Secret | 第二節第 5 步的粉專 `id` |
| `META_IG_USER_ID` | Secret（選用） | 第二之一節的 IG 商業帳號 ID |
| `THREADS_USER_ID` | Secret（選用） | 第二之二節的 Threads 使用者 ID |
| `THREADS_TOKEN` | Secret（選用） | 第二之二節的 Threads 長效 Token |
| `YT_CLIENT_ID` | Secret（選用） | 第二之三節的 OAuth 用戶端 ID |
| `YT_CLIENT_SECRET` | Secret（選用） | 第二之三節的 OAuth 用戶端密鑰 |
| `YT_REFRESH_TOKEN` | Secret（選用） | 第二之三節 `youtube-auth.mjs` 印出的 refresh token |
| `META_GRAPH_VERSION` | Variable（選用） | 預設 `v25.0`；Meta 淘汰舊版前改成新版即可 |
| `IG_TOKEN` | Secret（選用） | Instagram 登入長效 Token（粉專未連結 IG 時用，第九之三節） |
| `GDRIVE_SERVICE_ACCOUNT` | Secret | Drive 橋接讀送審包（與今日關注動態共用，見 GDRIVE_SETUP_SOP.md） |
| `SMTP_*`／`MAIL_FROM` | Secret | 審核通知 Email（沿用電子報） |
| `PILOTONE_NOTIFY_EMAIL` | Secret（選用） | 審核通知收件人，預設 allenchen1113.official@gmail.com |
| `LINE_CHANNEL_TOKEN`／`LINE_USER_ID` | Secret（選用） | 審核通知 LINE（Messaging API，第九之三節） |
| `META_PAGE_EXPECT_NAME` | Variable（選用） | 粉專預期名稱，預設「艾倫報報」，不符即暫停 FB；`*` 關閉 |
| `SOCIAL_AUTO_TOPICS` | Variable（選用） | 免審主題，預設不設＝全部人工審核 |

所有平台都未設定時，排程器只印警告並略過，不會讓 workflow 失敗。某平台 Token 失效時，只暫停該平台（貼文保持排程中），workflow 會失敗讓 GitHub 寄信通知。

## 五、首次上線驗證

1. Actions →「社群自動發文（Facebook）」→ Run workflow → 勾選 **dry_run** → 執行。log 應顯示 Token 正常與「本輪處理 0 筆」。
2. 後台「社群發文」頂端的排程器狀態會顯示最後執行時間與粉專名稱（dry_run 不寫入，所以要等下一輪正式執行，約 10 分鐘）。
3. 建一則測試貼文，排程到 30 分鐘後 → 核准。約 10 分鐘內狀態應變成「Meta 已排程」，粉專後台的「發佈工具 → 排定的貼文」也看得到。
4. 按「取消 Meta 排程」，確認粉專排程被刪除、後台退回待審核。
5. 最後用「立即發布」發一則正式貼文確認完整流程。

## 六、狀態對照

| fb.state | 後台顯示 | 誰改的 | 下一步 |
|----------|----------|--------|--------|
| `draft` | 待審核 | 後台 | 編修 → 核准 |
| `approved` | 已核准・待送出 | 後台 | 排程器下一輪送出；送出前可「撤回核准」 |
| `publishing` | 送出中 | 排程器 | 呼叫 Graph API 期間（帶鎖） |
| `scheduled` | Meta 已排程 | 排程器 | 到時 Meta 發出、排程器對帳；可「取消 Meta 排程」 |
| `cancel_requested` | 取消中 | 後台 | 排程器刪除 Meta 端貼文 → `draft` |
| `published` | 已發布 | 排程器 | 完成，附貼文連結 |
| `failed` | 失敗 | 排程器 | 看錯誤訊息，修正後重新核准 |

IG／Threads（`ig.state`、`th.state`）：

| 狀態 | 後台顯示 | 說明 |
|------|----------|------|
| `draft` | 草稿 | 編修中 |
| `approved` | 已核准・待送出 | 到期前 5 分鐘內由排程器建立容器 |
| `processing` | 媒體處理中 | 容器已建立，平台還在處理圖片；下一輪再確認。Threads 發布時若回「The media with id … cannot be found」（媒體尚未同步完成），排程器會等 30 秒重送一次，仍失敗則留在此狀態、下一輪再發（最多 3 次） |
| `publishing` | 送出中 | 發布請求進行中（帶鎖）。若中斷，下一輪會查容器狀態：已發出就標記完成，未發出才重送，不會重複發文 |
| `cancel_requested` | 取消中 | 排程器退回草稿（未發布的容器 24 小時後自動失效） |
| `published` | 已發布 | 附貼文連結 |
| `failed` | 失敗 | 看錯誤訊息，修正後重新核准 |

YouTube（`yt.state`）與 FB 相同集合：`approved` → 上傳中 `publishing` → 公開影片 `scheduled`（已上傳、等 YouTube 定時公開，到期後對帳）或直接 `published`；上傳中斷時保留 `yt.uploadUri` 回到 `approved`，下一輪從中斷點續傳；`cancel_requested` 會刪除已上傳影片退回草稿。

`queueState` 是排程器唯一查詢的欄位（單欄位查詢，不需複合索引）：`pending` 表示需要排程器處理；`draft`／`rejected`／`done` 都不處理。

## 七、安全設計

- **重複發文防護**：每筆先以 transaction 取得 15 分鐘的鎖才呼叫 API。若上一輪送出後沒有回寫結果（例如 runner 中途被終止），下一輪會標記為「結果不明」的失敗，**不會自動重送**，請先到粉專確認。
- **過時內容防護**：預定時間已逾期超過 24 小時（例如排程器停擺）不自動發布。
- **重試**：頻率限制、5xx、網路錯誤最多重試 3 次；Token 失效（190）或權限不足（10、200–299）不重試，workflow 會失敗，GitHub 會寄信通知。
- **權限**：`aurora_social_posts` 僅管理者帳號可讀寫，不公開；`aurora_social_meta` 僅排程器可寫。後台若登入的不是管理者帳號，會顯示警示並停用按鈕。

## 八、錯誤代碼速查

| 代碼 | 意義 | 處理 |
|------|------|------|
| 190 | Token 失效／被撤銷 | 重做第二節第 4–5 步，更新 `META_PAGE_TOKEN` |
| 10、200 | 權限不足 | 確認系統使用者對粉專有完整權限、Token 勾了 `pages_manage_posts` |
| 100 | 參數錯誤（常見：圖片網址抓不到） | 確認圖片為公開 https 網址、可直接在瀏覽器開啟 |
| 4、17、32、613 | 頻率限制 | 自動重試；持續發生就拉長發文間隔 |
| 368 | 被判定為垃圾內容 | 調整內文（減少重複連結、hashtag） |
| YouTube `invalid_grant` | refresh token 失效（同意畫面停在測試狀態 7 天到期、或使用者撤銷） | 重跑 `youtube-auth.mjs`，更新 `YT_REFRESH_TOKEN` |
| YouTube 授權頁「錯誤 400：redirect_uri_mismatch」 | OAuth 用戶端類型是「網頁應用程式」 | 改建「電腦版應用程式」用戶端（二之三第 3 步） |
| YouTube `quotaExceeded` | 當日配額用完 | 自動重試；隔日（台北 15:00／16:00）配額重置 |
| YouTube `uploadLimitExceeded` | 頻道上傳數量上限（新頻道較嚴） | 到 YouTube 工作室完成頻道驗證，或減少當日上傳 |

## 九、已知限制

- GitHub Actions 的 cron 尖峰時段可能延遲 10–30 分鐘。20 分鐘以後的排程交給 Meta，不受影響；「立即發布」則會等到下一輪。
- 公開 repo 若 60 天沒有任何 commit，GitHub 會自動停用排程 workflow。本 repo 每天都有自動更新，目前不會發生；後台若顯示「超過 45 分鐘未執行」請到 Actions 檢查。
- 站內圖卡（熱力圖、選股雷達等）是固定檔名、每日覆寫。交給 Meta 排程時，圖片在排程當下就上傳定格；立即發布則用送出當下的版本。

## 八之一、內容庫批次操作

後台「內容中控台 → 內容庫」勾選多筆後可批次處理，每筆各自檢查，不符合的略過並列出原因：

| 操作 | 規則 |
|------|------|
| 核准排程 | 可統一指定排程時間（台北），留空沿用各篇原時間；檢查同「建立內容」（IG 必須有圖、字數上限等）。失敗的貼文也可用這個重新核准，只會重送失敗的平台 |
| 取消排程 | 還沒送出的退回草稿；FB 已交給 Meta 排程、IG／Threads 處理中的改為取消請求，由排程器下一輪收尾；正在送出中的無法取消 |
| 複製為新草稿 | 複製標題、圖片、各平台文字，狀態全部回到草稿，不帶成效數字 |
| 封存／取消封存 | 封存後只在「已封存」篩選出現，儀表板與日曆不顯示；排程中的要先取消 |
| 刪除 | 只能刪除未發布的內容；已發布的保留紀錄與成效，請改用封存 |

## 九之一、成效同步

`social-insights.yml` 每日台北 08:47 執行 `scripts/social/sync-insights.mjs`，抓近 30 天已發布貼文的觸及與互動，寫入各貼文的 `stats`（總計與各平台明細），後台「內容中控台」儀表板的「近 30 天成效」、最近發布與內容庫表格會顯示，CSV 匯出也包含這兩欄。

| 平台 | 觸及 | 互動 | 需要的權限 |
|------|------|------|------------|
| Facebook 貼文 | `post_total_media_view_unique`（取不到改用 `post_media_view`） | 心情＋留言＋分享（無 `pages_read_user_content` 時心情改取 insights `post_reactions_by_type_total`） | 觸及 `read_insights`；心情／留言 `pages_read_user_content`；分享數不需額外權限 |
| Facebook Reels | 影片節點 `views`（觀看次數） | 按讚＋留言 | `pages_read_engagement`（發文 Token 已有） |
| Instagram | `reach` | 讚＋留言＋分享＋收藏 | 沿用粉專 Token（現行）：讚／留言 `instagram_basic`；觸及／分享／收藏 `instagram_manage_insights`。改用 `IG_TOKEN` 時：`instagram_business_basic`；`instagram_business_manage_insights` |
| Threads | `views` | 讚＋回覆＋轉發＋引用 | `threads_manage_insights`（App 加權限後須重新產生 Token、更新 `THREADS_TOKEN`） |

- Meta 不時汰換指標名稱，所以每個指標個別請求，取不到的就略過，不會中斷整批。
- 使用與發文排程器相同的 Secrets，不需另外設定；Threads 沿用排程器續期後的 Token。
- 讀不到的數字記為 `null`，後台顯示「—」，不當成 0；FB 貼文與 Reels 分開處理，一般貼文被拒不影響 Reels。
- 每輪先以 `debug_token` 查粉專 Token 的權限，缺少的寫入 `aurora_social_meta/insights.missing`，「近 30 天成效」卡下方會說明缺哪一項。缺 `read_insights` 時 Meta 只回空陣列、不會報錯。
- **成效權限**：`read_insights`、`pages_read_user_content`（FB）與 `instagram_manage_insights`（IG）都在同一把粉專 Token 上，已於 2027-01-01 補齊；日後重產 Token 時照下方「補成效權限」勾齊 11 項。
- Meta 文件註明 Page Insights 只提供給 100 個讚以上的粉專，但 2027-01-01 補齊權限後實測（粉專約 30 讚）291 篇一般貼文都讀得到觸及，此門檻目前沒有擋下。
- 某平台權限不足時，該平台本輪只試一次就停用、發 workflow 警告並寫入 `aurora_social_meta/insights.denied`，其他平台照常寫入；所有平台都讀不到才讓 workflow 失敗。
- IG 已連結粉專、未設 `IG_TOKEN`（2026-12-28 由執行紀錄確認），所以 IG 發文與成效都用粉專 Token，缺的權限是 `instagram_manage_insights`，不是 `instagram_business_manage_insights`。
- 手動執行：Actions →「社群成效同步」→ Run workflow（可勾 dry_run 只看數字不寫入）；log 的「粉專 Token 權限」一行列出現用 Token 的權限與到期資訊。

### 補成效權限（更新 `META_PAGE_TOKEN`，不中斷發文）

只操作自己的粉專與 IG，且 Facebook 帳號在 App 有角色時，標準存取權即可，不需送審。舊 Token 不要撤銷，也不要移除 App 授權或原有權限；新 Token 驗證無誤才更新 Secret。

1. developers.facebook.com → 我的應用程式 →「AI3A艾倫極光報報」→ 使用案例（畫面若是英文為 Use cases）：
   - 「管理粉絲專頁的所有內容」（Manage everything on your Page）→ 自訂 → 新增 `read_insights`、`pages_read_user_content`。
   - Instagram API 卡片 → 自訂 → 左欄「含有 Facebook 登入的 API 設定」（不是「含有 Instagram 登入」那項）→ 若有「Add required content permissions」先按，變成「Go to permissions and features」即已加入 → 左欄「權限和功能」→ 找 `instagram_manage_insights` 按「新增」，狀態變「可供測試」。
   - 跳出「發生錯誤」時重新整理頁面再看狀態。沒先做這一步，圖形 API 測試工具的權限選單就選不到它。清單裡名稱相近的 `instagram_business_manage_insights` 是 Instagram 登入用的，加了也沒有用。
2. 開 https://developers.facebook.com/tools/explorer/ ，Meta App 選「AI3A艾倫極光報報」，「用戶或粉絲專頁」（User or Page）要切回用戶權杖，不可停在「艾倫報報」；App 剛加過權限時先重新整理頁面。權限勾齊下列 **11 項**再按產生（少勾任何一項舊權限，發文就可能失敗）：
   - 原有：`pages_show_list`、`business_management`、`pages_read_engagement`、`pages_manage_posts`、`instagram_basic`、`instagram_content_publish`、`instagram_manage_comments`、`instagram_manage_messages`
   - 新增：`read_insights`、`pages_read_user_content`、`instagram_manage_insights`
   - 授權視窗要同時勾選「艾倫報報」粉專與 @allenchen1113.official。
3. 把權杖貼到 https://developers.facebook.com/tools/debug/accesstoken/ → 偵錯 → 最下方「延伸存取權杖」（Extend Access Token），複製新的長效使用者權杖。
4. 回到測試工具，貼上長效權杖，GET `me/accounts?fields=id,name,access_token`，複製「艾倫報報」那筆的 `access_token`。
5. 再貼回偵錯工具確認：類型 Page、到期「永不」（Never）、上列 11 項權限都在。任何一項不符就不要更新 Secret。
6. GitHub → Settings → Secrets and variables → Actions → 編輯 **`META_PAGE_TOKEN`**（`FB_PAGE_TOKEN` 是備用別名，程式優先讀前者，可不動）。
7. Actions →「社群成效同步」→ Run workflow 勾 dry_run，確認 FB／IG 有數字，再不勾 dry_run 跑一次寫入。

發文影響：常駐發文每輪約 5.5 小時，執行中與已排隊的輪次繼續用舊 Token（GitHub 在排入時讀取 Secret），之後才排入的輪次自動換新的，所以舊 Token 至少一天內不要撤銷。發文異常時把 Secret 換回舊 Token 即可（GitHub 不顯示已存的值，換之前若手邊沒有舊 Token，就以重新產生代替）。Token 不貼進對話、文件或 repo。

## 九之二、Claude 排程素材匯入（AllenI3Aurora 產出 → PilotOne）

Claude 排程任務（台指期快訊、盤前速報、極光日報／午報、熱力圖、選股雷達）不再用 Mac mini 的 Chrome 發文：成品推到本 repo 的 **`content` 分支**，`social-publish.yml` 常駐輪詢每 6 分鐘先跑 `scripts/social/ingest-content.mjs` 匯入，再由同一個排程器發文。

```
Claude 排程任務 ── git push ──→ content 分支 content/<topic>/<YYYYMMDD>/
                                   manifest.json＋fb.txt／ig.txt／threads.txt＋圖卡 PNG
social-publish.yml（常駐輪詢：每 2 分鐘發文、每 6 分鐘完整匯入、新送審包約 20 秒起跑快速收件）
   ├─ ingest-content.mjs：驗證 → PNG 轉 JPEG 推回 _publish/ → aurora_social_posts/cs_<topic>_<YYYYMMDD>
   │     一般主題：草稿 → 後台「PilotOne 審核」核准
   │     SOCIAL_AUTO_TOPICS（預設 txf-flash）且 autoPublish＋verified：直接核准、本輪發布
   │     狀態摘要寫 content 分支 ops/ingest_log/<YYYYMMDD>.json（巡檢 Agent 讀）
   └─ publish-social-posts.mjs：FB 多圖貼文、IG 輪播、Threads 輪播
```

**觸發時機**：content 分支自帶 `.github/workflows/content-dispatch.yml`，素材一推上去就以 workflow_dispatch 觸發 main 的 `social-publish.yml`（GitHub 的 `*/10` cron 實際一天只跑約 4–8 次，不能依賴）。匯入步驟寫回 content 的提交帶 `[skip ci]`，不會迴圈。後台人工核准的貼文仍要等下一次排程或補跑。

**服務帳戶權限**：匯入與發文都要讀寫 Firestore，`FIREBASE_SERVICE_ACCOUNT` 必須有「Cloud Datastore 使用者」角色（第三節）；缺少時 Actions 摘要會出現 `PERMISSION_DENIED`。

**manifest.json**（每個產出排程推送前寫一份；`platforms` 的 key 為 `fb`、`ig`、`threads`，不發的平台拿掉）：

```json
{
  "version": 1, "topic": "txf-flash", "date": "2026-11-16",
  "title": "今日關注動態｜台股台指期快訊 2026/11/16",
  "autoPublish": true, "verified": true,
  "platforms": {
    "fb": { "caption": "fb.txt", "images": ["TXFFlash_Chips_2026-11-16.png", "TXFFlash_Flash_2026-11-16.png"] },
    "ig": { "caption": "ig.txt", "images": ["TXFFlash_Chips_2026-11-16.png", "TXFFlash_Flash_2026-11-16.png"] },
    "threads": { "caption": "threads.txt", "images": ["TXFFlash_Chips_2026-11-16.png"] }
  },
  "producedBy": "trig_01MnVUo9LzneqZBPwQGR1yaC", "producedAt": "2026-11-16T16:42:00+08:00"
}
```

| 項目 | 規則 |
|------|------|
| 主題代碼 | `txf-flash`、`tsm-prebrief`、`daily`、`noon`、`heatmap`、`stockradar`、`tw-whale-weekly`、`dailypick`、`ma-breakout`、`weekly`；主題家族 `stock-<代號>`（個股交易診斷，同日多檔各一筆，見下方說明）、`fin-<子代碼>`（理財專題，見下方說明）、`book-<子代碼>`（讀書筆記，見下方說明） |
| 驗證 | 資料夾日期＝`date`；每份文案含當日 `YYYY/MM/DD`；IG ≤ 2,200 字元、hashtag ≤ 30、必須有圖；Threads ≤ 500 字元；圖片 PNG／JPEG 且存在；IG／FB ≤ 10 張、Threads ≤ 20 張。不合格不建立貼文，原因寫進 workflow log 與 `ops/ingest_log` |
| 文件 id | `cs_<topic>_<YYYYMMDD>`，同一天同主題只有一筆 |
| 重產 | `producedAt` 變更且三平台都還是草稿／失敗 → 更新內容；已核准、發布中或已發布 → 不覆蓋 |
| 自動發布 | 主題在 Repo Variable `SOCIAL_AUTO_TOPICS`（2026-11-18 起預設不設＝全部人工審核）且 manifest `autoPublish`、`verified` 都是 `true`；或在中控台「發布設定」設為直接發布（第九之七節） |
| 圖卡網址 | 轉 JPEG 後存 `content/<topic>/<YYYYMMDD>/_publish/`，網址為 `https://raw.githubusercontent.com/<repo>/<commit SHA>/…`（以 SHA 固定，平台不會抓到舊圖）|
| 多圖 | 頻道欄位 `imageUrls`（陣列）優先於貼文 `imageUrl`；FB 以 `attached_media` 組多圖貼文，IG／Threads 為輪播容器 |
| 編修 | 後台「PilotOne 審核」可改文字與核准；各平台圖卡列在圖片欄下方，圖片網址欄只作縮圖 |

**Instagram 兩種登入方式**：沿用粉專 Token（`META_IG_USER_ID`，IG 必須連結粉專），或設定 `IG_TOKEN`（Instagram 登入的長效 Token，不需連結粉專；排程器每日續期，存 `aurora_social_secrets/instagram`）。有 `IG_TOKEN` 時優先使用，成效同步也依同樣順序選 Token。

**Secrets 別名**：`FB_PAGE_TOKEN`／`FB_PAGE_ID`／`IG_USER_ID` 等同 `META_PAGE_TOKEN`／`META_PAGE_ID`／`META_IG_USER_ID`，兩組擇一設定即可。

**首次上線**：
1. Actions →「社群自動發文」→ Run workflow 勾 dry_run，log 應出現「素材匯入：今天／昨天共 N 份 manifest（DRY-RUN）」。
2. 先讓台指期快訊以 `autoPublish: false` 送審兩天，在後台確認文案、圖卡順序無誤後手動核准。
3. 停用 Mac 上「台指期快訊發文」Claude 排程，再改回 `autoPublish: true`。其他主題逐一切換，一次只切一個，避免與 Mac 發文排程重複發文。

測試：`node --test scripts/social/ingest.test.mjs`（10 項匯入規則）；多圖用戶端測試在 `publish.test.mjs`。

## 九之四、Podcast（RSS 託管，2026-11-24 起）

PilotOne 第五個頻道 `pc`：核准後到期前 5 分鐘內，音檔上傳本 repo 的 GitHub Releases、集數寫入 `aurora_podcast_feed`，並重建 `podcast.xml`（訂閱網址 https://allenchen1113official.github.io/AllenI3Aurora/podcast.xml）。不需新增 Secret。Drive 送審包以 `platforms.podcast`（`podcast.txt`＋`audio`）提供，單集主題家族 `pc-<子代碼>`。完整流程、送 Apple／Spotify 的一次性步驟與排錯見 **`docs/PODCAST_RSS_SOP.md`**。

## 九之三、Drive 送審包＋人工審核通知（2026-11-18 起，全部排程改走官方 API）

> 2026-11-23 新增主題家族：Drive 橋接 `DRIVE_FAMILIES` 支援「同一天多份送審包」，放在 `<家族資料夾>/<YYYYMMDD>/pilotone/<子代碼>/`。目前只有 `yt`（常看 YouTube 重點筆記，`notes/youtube`，子代碼＝影片 ID → topic `yt-<影片ID>`），見 `docs/YTNOTES_SOP.md`。

Allen 決定：**所有 Claude 發文排程（盤前速報、極光日報、極光午報、台指期快訊、熱力圖、選股雷達）一律改由官方 API 發文，且全部經 PilotOne 人工審核**；未核准的貼文不會發出、也不會過期（隔天核准照樣發，核准即以當下時間立即發布）。Mac mini 上的 Chrome 不再用於發文。

```
Mac mini 產出排程 ── 寫 Drive ──→ AllenI3Aurora/<主題>/<YYYYMMDD>/（原有成品）
Mac mini 發文排程（原時間）── 整理三平台文案＋圖卡 ──→ <YYYYMMDD>/pilotone/ 送審包
                         └─ Claude 推播「待審核」＋ PilotOne 連結
social-publish.yml（常駐輪詢：每 2 分鐘發文、每 6 分鐘完整匯入、新送審包約 20 秒起跑快速收件）
   ├─ drive-bridge.mjs：GDRIVE_SERVICE_ACCOUNT 讀送審包 → content 分支 content/<topic>/<YYYYMMDD>/
   ├─ ingest-content.mjs：驗證、轉 JPEG → aurora_social_posts/cs_<topic>_<YYYYMMDD>（草稿）
   ├─ notify-review.mjs：所有來源新的待審貼文 → Email＋LINE 通知「PilotOne 待審核」
   └─ publish-social-posts.mjs：已核准者以 Graph API／Instagram API／Threads API 發布
PilotOne 審核（admin/pilotone/#review）── 核准 ──→ aurora_ops_requests 請監控代理立即觸發 social-publish.yml
```

**送審包格式**（Drive `<主題資料夾>/<YYYYMMDD>/pilotone/`，與 content 分支相同，見第九之二節 manifest）：`manifest.json`＋`fb.txt`／`ig.txt`／`threads.txt`＋manifest 列出的圖卡（PNG／JPEG，檔名不可含 `/`）。`autoPublish` 一律寫 `false`。manifest 必須**最後寫入**；`producedAt` 變更才會重新同步，已核准或已發布的貼文不會被覆蓋。

| 主題代碼 | Drive 資料夾 | 發文排程（Claude） |
|---|---|---|
| `tsm-prebrief` | `finance/TSMPreBrief` | trig_01Dz4wx74V1MnnHGaheaXrj4（交易日 06:30） |
| `daily` | `newsletter/day` | trig_01AhPQ5phpLMW8vyKVMnVhuj（每日 08:08） |
| `noon` | `newsletter/noon` | trig_01WcXdPLybB5fwsYrYZ6wh5V（每日 12:56） |
| `txf-flash` | `finance/twex` | trig_01AX9chVhyFpy13mDpmyLYQJ（交易日 16:56） |
| `heatmap` | `finance/heatmap` | trig_01KeuuacckZZsdd8UgCpd3dk（交易日 19:56） |
| `stockradar` | `finance/stockradar` | trig_018cCAAwpSA8wce1uVfd3PH2（交易日 23:00） |
| `ma-breakout` | `finance/mabreakout` | trig_016ocRoGkEaM7AcXoJ1icNKE（交易日 16:08；今日關注動態・台股均線多頭突破，入選 0 檔時送「今日無符合」版） |
| `weekly` | `newsletter/week` | trig_01DiRv3Jj3J2Zamjj8PnnkeU（每週日 07:49；艾倫極光週報，見 `docs/WEEKLY_SOP.md`） |
| `industryflow` | `finance/industryflow` | Mac mini launchd `official.allen.icmm-daily`（每日 20:00，非交易日自動略過；StockAdvisor `industry_flow/pilotone.py` 產出，成品同步推 StockAdvisor `industry_flow/YYYYMMDD/`） |
| `revenue3up` | `finance/revenue3up` | Mac mini launchd `official.allen.revenue3up-monthly`（每月 20 日 21:00；StockAdvisor `revenue_screen/pilotone.py` 產出，成品同步推 StockAdvisor `revenue_screen/YYYYMMDD/`；Reels 影片在同日資料夾 `reels/`，PilotOne 不發影片，需手動上傳） |
| `tw-whale-weekly` | `finance/whale` | trig_01Vx1WStLSsuR8TN7b57ksZS（每週六 09:00；成品同步推 StockAdvisor `whale/YYYYMMDD/`） |

**個股交易診斷（主題家族 `stock-<代號>`，2026-11-20 起）**：不定時 Claude 排程 `trig_014UpfHCuU1p27Fg6aEE1LbE`「個股交易診斷｜PilotOne 送審（不定時）」，無 cron，需要時在 Claude 排程任務頁按「Run now」並附上股票代號（如 `6274`、`6274 2330`）。任務在 Mac 的 Chrome 抓官方資料 → StockAdvisor `tw-stock-diagnosis-card` skill 驗證與出圖（成品存 StockAdvisor `reports/<代號>/<YYYYMMDD>/`）→ 直接推 content 分支 `content/stock-<代號>/<YYYYMMDD>/`（不走 Drive 橋接，故不在 `DRIVE_PATHS`）。貼文 id `cs_stock-<代號>_<YYYYMMDD>`，`autoPublish` 恆為 false，一律在「PilotOne 審核」核准。代號規則 `^stock-\d{4,6}[A-Z]?$`（`ingest-core.mjs` 的 `TOPIC_FAMILIES`／`topicInfo()`）。

**理財專題（主題家族 `fin-<子代碼>`，2026-12-12 起）**：不定時、一次性的理財主題文（例如多檔防禦股評估 `fin-defensive`），由 Claude 對話直接推 content 分支 `content/fin-<子代碼>/<YYYYMMDD>/`（不走 Drive 橋接）。貼文 id `cs_fin-<子代碼>_<YYYYMMDD>`，`autoPublish` 恆為 false，一律在「PilotOne 審核」核准。子代碼規則 `^fin-[a-z0-9][a-z0-9-]{1,40}$`。

**讀書筆記（主題家族 `book-<子代碼>`，2026-12-19 起）**：前台「啟發之光・待讀清單」成品頁（如 `atomic-habits.html`）的社群宣傳文，由 Claude 對話直接推 content 分支 `content/book-<子代碼>/<YYYYMMDD>/`（不走 Drive 橋接）。貼文 id `cs_book-<子代碼>_<YYYYMMDD>`，分類「生活」，`autoPublish` 恆為 false，一律在「PilotOne 審核」核准。子代碼規則 `^book-[a-z0-9][a-z0-9-]{1,40}$`。Reels 影片目前排程器不支援，需手動上傳。

**所有送審一律通知（2026-12-03 起）**：`notify-review.mjs` 不再只看「本輪素材匯入結果」，改讀 Firestore `aurora_social_posts`——最近 48 小時有異動、`queueState`＝`draft`（待審核）、還沒通知過的貼文，每 6 分鐘彙整成一封「PilotOne 待審核」信（版型同原本的匯入通知）＋LINE。

| 來源（`source.type`） | 信中標示 | 何時通知 |
|---|---|---|
| `claude-schedule`：Claude 排程／Drive 送審包／GitHub Actions 管線（今日關注動態各主題、週報、個股交易診斷、常看 YouTube／常聽 Podcast 重點筆記、Podcast 單集…） | 主題名稱 | 匯入後的同一輪；素材重產（`producedAt` 改變）再通知一次並標「素材已重產」 |
| `hub`／`copy`：中控台「建立內容」 | 中控台建立內容 | 按「送交審核」後（`hub.stage`＝`review`）；只「儲存草稿」不通知 |
| `issue`：電子報一鍵送審 | 電子報送審 | 建立後 |
| `vlog`：Vlog 影片系列（FB 貼文草稿、YouTube 上傳排程） | Vlog 影片系列 | 建立後 |
| `manual`：後台「PilotOne 審核」手動新增 | 手動新增貼文 | 建立後 |

- 後台人工建立的貼文在最後一次儲存滿 3 分鐘後才通知（避免還在編修），加上輪詢間隔，最慢約 10 分鐘收到。
- 每筆貼文每版素材只通知一次：帳本 `aurora_social_meta/review_notify`（`sent.<貼文id>`＝`{key, email, line, at}`，Email／LINE 分開記，14 天後清除）。撤回核准、退回後再編修都不重寄。
- **寄送失敗不記帳，下一輪自動重試**（先前 SMTP 逾時那一輪的通知就直接漏掉）。
- 已核准、已退回、已封存、沒有啟用平台或空白的貼文不通知。
- 首次啟用（帳本不存在）會把當時的待審貼文記為已通知，不補寄。
- 邏輯在 `notify-core.mjs`（`reviewItemOf`／`pendingNotices`／`markSent`／`seedLedger`）；新增貼文來源時在 `SOURCE_LABEL` 補標示名稱（沒補也會通知，標「PilotOne 貼文」）。

**審核通知三管道**：
1. **Claude 推播**：發文排程寫完送審包後推播（手機）。
2. **Email**：沿用電子報 SMTP Secrets（`SMTP_HOST`／`SMTP_PORT`／`SMTP_USER`／`SMTP_PASS`／`MAIL_FROM`），收件人 `PILOTONE_NOTIFY_EMAIL`（選用，預設 allenchen1113.official@gmail.com）。
3. **LINE**：LINE Notify 已於 2025 年停止服務，改用 **LINE Messaging API**：
   1. https://developers.line.biz/console/ → 建立 Provider → 建立 **Messaging API channel**（會同時建立一個 LINE 官方帳號）。
   2. channel →「Messaging API」分頁 → **Channel access token (long-lived)** → Issue，存成 Secret `LINE_CHANNEL_TOKEN`。
   3. 「Basic settings」分頁最下方 **Your user ID**（U 開頭 33 字元）存成 Secret `LINE_USER_ID`。
   4. 用手機 LINE 掃該 channel 的 QR code 加入好友（沒加好友收不到 push）。
   5. 免費方案每月訊息數有上限（以 LINE 官方帳號後台「用量」為準）；每輪匯入只送一則彙整訊息，每天約 6 則。
   未設定的管道自動略過，寄送失敗只發警告、不影響發文。

**手動發布模式（2026-12-05）**：官方 API 無法使用時（Token 異常、Meta App 受限、平台故障）不必等排程器。「PilotOne 審核」打開貼文，右欄「手動發布模式」每個啟用的平台（FB／IG／Threads）一列：

1. 「複製文案」：FB 會把連結接在內文最後（與排程器的照片貼文一致），IG／Threads 用各自文案。
2. 「下載圖卡」：依排程器的取圖順序逐張下載，檔名 `<貼文代號>_<平台>_<序號>`；抓不到的圖改開新分頁，自行另存。
3. 到平台自行發布（FB／IG 可用 Meta Business Suite 內建排程，Threads 用 App 內建排程）。
4. 回到審核頁，貼上貼文連結（選填，限 https）→「✓ 標記已手動發布」。

標記後該平台寫成 `published`（`<平台>.manual = true`、`publishedAt`、`permalink`，`review.manualBy／manualAt`），排程器看到 `published` 就不再處理；三個平台都結案後整筆 `queueState = done`，不會停在「排程中」或「失敗」。待審核、已核准、失敗的平台都可以標記（待審核直接標記＝略過核准）；送出中、取消中不可，已交給 Meta 排程者要先「取消 Meta 排程」，以免重複貼文。標錯了按「取消手動標記」退回待審核（只對手動標記的平台有效）。手動發布的貼文沒有 `postId／mediaId`，成效同步不會有數字；週報／月報信件的「任一平台已發布才寄」照常成立。純函式在 `admin/admin.jsx` 的 `soc-manual` 區塊（`socQueueState` 須與 `core.mjs` 的 `nextQueueState` 一致），測試 `node --test scripts/social/manual.test.mjs`。

**各平台自動發布開關（2026-12-16）**：「PilotOne 審核」列表頁（與審核頁右欄）的「自動發布設定」可分別把 Facebook 粉專／Instagram／Threads 切成「自動」或「手動」，存在 Firestore `aurora_social_meta/publish_settings`（`auto.fb／ig／th` 布林值；文件不存在＝全部自動）。排程器每輪讀取，下一輪（約 2 分鐘）起生效：
- 關成「手動」的平台當成暫停：核准照常（該平台寫成「已核准」），但排程器不送出、不重試，也不因該平台 Token 異常讓 workflow 亮紅燈；整筆貼文會維持「排程中」直到你在審核頁「手動發布模式」按「標記已手動發布」。
- 已交給 Meta 原生排程的 FB 貼文（「Meta 已排程」）由 Meta 照時間發出，關掉開關不會撤回；要撤回請先「取消 Meta 排程」。
- 重新打開後，還停在「已核准」的貼文會在下一輪送出；若已逾時太久（排程器規則）會標成失敗，請改用手動發布或重試。
- 用途：IG Token 暫時拿不到時把 IG 切成手動，FB／Threads 維持自動。純函式 `core.mjs` 的 `autoOffChannels` 與 `admin.jsx` 的 `socAutoOff` 判讀須一致，測試 `node --test scripts/social/manual.test.mjs`。

**粉專名稱防呆**：排程器會比對 `META_PAGE_ID` 的名稱，不是「艾倫報報」就暫停 FB（貼文保留、IG／Threads 照常），Actions 摘要顯示原因。2026-11-18 的檢查結果為「陳艾倫」：若「陳艾倫」不是要發文的粉專，請照第二節第 5 步重新取得「艾倫報報」的 `id` 與 `access_token`，更新 `META_PAGE_ID`／`META_PAGE_TOKEN`；若確定就是它，把 Repo Variable `META_PAGE_EXPECT_NAME` 設為「陳艾倫」。

**Instagram**：2026-12-28 確認 IG 已連結粉專，現行沿用粉專 Token（Secret `IG_USER_ID`，未設 `IG_TOKEN`）。若日後取消連結，改用 `IG_TOKEN`（Instagram 登入，`graph.instagram.com`；IG 須為專業帳號，已確認）＋`META_IG_USER_ID`。取得方式：developers.facebook.com → App「AI3A艾倫極光報報」→ 使用案例「Instagram API（使用 Instagram 登入）」→ 權限 `instagram_business_basic`、`instagram_business_content_publish` → 「產生存取權杖」加入 @allenchen1113.official → 複製長效 Token（60 天，排程器每日自動續期，存 `aurora_social_secrets/instagram`）。

**自動發布**：預設全部人工審核。若日後想讓某主題免審，設 Repo Variable `SOCIAL_AUTO_TOPICS`（例如 `txf-flash`），且該主題送審包的 manifest 要寫 `autoPublish: true`、`verified: true`。

**上線檢查**：
1. Actions → 社群自動發文 → Run workflow（dry_run）→ log 應出現「Drive 橋接完成：檢查 N 份送審包」「Facebook 粉專／Instagram／Threads: ● 正常」與「審核通知 DRY-RUN」。
2. 第一天各排程送審後，PilotOne 審核頁應出現待審草稿，Email／LINE 各收到通知；核准後約 5～15 分鐘內三平台出現貼文，PilotOne 顯示貼文網址。
3. AllenI3Aurora Agent 巡檢改讀 PilotOne 狀態（content 分支 `ops/ingest_log/<YYYYMMDD>.json`），不再用 Chrome 讀貼文。

測試：`node --test scripts/social/bridge.test.mjs`（Drive 橋接、審核通知、粉專名稱防呆）。

## 九之五、新增社群貼文（三平台編輯器，2026-12-16 起）

入口：後台左側「新增社群貼文」（`admin/#compose`）或 PilotOne「新增貼文」（`admin/pilotone/#compose`），程式在 `admin/social-composer.jsx`。

- **一份文案發 FB／IG／Threads**：可勾「逐平台微調文案」改寫單一平台；每張圖可個別指定要發哪些平台；即時預覽三平台樣貌（字數、IG 30 個 Hashtag、IG 圖片比例 4:5～1.91:1 都會檢查，比例不符可按「IG 補邊」自動補白邊另存一張給 IG）。
- **發布方式**：直接發布（核准＋請監控代理立即觸發排程器，約 2～5 分鐘送出）、排程發布（台北時間）、送交審核（寄 PilotOne 待審核通知）。寫入 `aurora_social_posts`，`source.type = "composer"`，之後可在內容庫／審核頁編修。
- **自動發布開關**：在「PilotOne 審核 → 自動發布設定」關掉的平台（例如 IG Token 修好前），照樣核准但排程器不送；送出後畫面提供「手動發布套件」（複製文案、下載圖、開啟平台），貼完到審核頁「標記已手動發布」。
- **手機**：寬度 < 1000px 改「編輯／預覽」切換；< 640px 底部固定操作列、可直接拍照。手機上「本機／相簿」也能從「檔案」App 的 Google Drive、OneDrive 選圖（不需下方設定）。
- **圖片怎麼變成公開網址**：瀏覽器端縮圖（最長邊 1600）轉 JPEG → base64 存 `aurora_social_uploads`（規則 r23：管理者只能新增 pending、讀、刪）→ 貼文先放 `p1up:<id>` 佔位 → `social-publish.yml` 每輪發文前跑 `scripts/social/stage-uploads.mjs`，推上 `content` 分支 `content/_uploads/<台北YYYYMMDD>/<id>.jpg`，換成 raw.githubusercontent.com 固定網址並刪掉 base64。佔位沒換掉前 `core.mjs` 讓該平台等待，不會把佔位送給 Meta。測試 `node --test scripts/social/uploads.test.mjs`。注意：常駐輪詢在 job 啟動時就固定程式，合併後要等目前那輪結束、下一輪啟動才會託管。

### 一次性設定：Google Drive 挑圖

1. Google Cloud Console 選 Firebase 專案 **alleni3aurora** → 「API 和服務 → 程式庫」啟用 **Google Picker API** 與 **Google Drive API**。
2. 「憑證」→ 建立 **OAuth 2.0 用戶端 ID**（網頁應用程式），「已授權的 JavaScript 來源」填 `https://allenchen1113official.github.io`。OAuth 同意畫面若是「測試中」，把自己的 Gmail 加進測試使用者。
3. 「憑證」裡 Firebase 自動建立的 Browser key（firebase-config.js 那把）若有「API 限制」，把 Google Picker API 加進允許清單；或另建一把只允許 Picker API 的金鑰填進 `apiKey`。
4. 把用戶端 ID 填進 `admin/pickers-config.js` 的 `google.clientId`（公開值，可提交）。權限範圍只用 `drive.file`：只讀得到你在挑選器裡選的檔案。

### 一次性設定：OneDrive 挑圖

1. https://entra.microsoft.com →「應用程式註冊 → 新增註冊」，支援的帳戶類型選「任何組織目錄中的帳戶及個人 Microsoft 帳戶」（或只選個人帳戶）。
2. 「驗證 → 新增平台 → 單一頁面應用程式（SPA）」，重新導向 URI 填 `https://allenchen1113official.github.io/AllenI3Aurora/admin/blank.html`。
3. 「API 權限」不必另外設定：個人 OneDrive 挑選器以 `OneDrive.ReadWrite` 範圍登入，第一次使用會跳 Microsoft 同意畫面，按接受即可。
4. 把「應用程式（用戶端）識別碼」填進 `admin/pickers-config.js` 的 `onedrive.clientId`。不需要任何用戶端密碼。

## 九之六、Reels 直接發布（2026-12-29 起不再送審）

- FB 貼文**核准後**（含自動發布主題），排程器約 6 分鐘內自動產生 Reels 並直接發布到 FB，不進待審、不寄審核通知。貼文排在未來時，Reels 同一時間發。
- 文章未核准、被退回、取消或發布失敗時，不會產生 Reels；Reels 文案沿用該則 FB 文案。
- Meta 限制粉專每 24 小時最多以 API 發 30 支 Reels；達 28 支時，後面的會自動順延到有空位再發。
- 手動新增的 Reels（中控台表單、`content/_manual_reels/`）沒有來源文章可審，仍需在 PilotOne 核准。
- 想暫停：PilotOne 中控台「Reels」分頁關閉自動產生。

## 九之七、排程貼文直接發布（免人工核准，2026-12-31 起）

位置：PilotOne 中控台 →「發布設定」（`admin/pilotone/#publish`）。上線時總開關是關閉的，全部類別維持人工核准。

1. 開啟「排程貼文直接發布」總開關，逐類別（或整組）選「直接發布」，按「儲存設定」。
2. 發布時機：立即，或緩衝 10／30 分鐘。緩衝期內三個平台都不會送出，可到「發文審核 → 排程中」撤回。
3. 之後匯入的新素材先過品質檢查，全過就直接發布；沒過會改送人工審核，原因寫在審核列表、審核頁與通知信。已在待審核的貼文不受影響。

| 品質檢查 | 沒過的情況 |
|---|---|
| 來源 | manifest `verified` 不是 `true`；沒有 `producedAt`，或產出超過 6 小時；同一則先前被退回或封存 |
| 文案 | 含 `NaN`、`undefined`、`{{ }}`、TODO 等未完成字樣或隱形字元；股市類任一平台缺投資免責聲明 |
| 圖卡 | 讀不到、短邊小於 320、IG 比例超出 4:5～1.91:1、發布用 JPEG 殘留 C2PA 等 AI 標記 |

- 檢查的是格式與完整性，不查證數字與觀點。
- 平台層級的「自動發布設定」（審核頁）優先：關閉的平台不會送，仍需手動發布。
- 到期後 6 小時內送不出去（例如 Token 失效）就標為失敗，不再自動補發。
- 艾倫極光週報、月報、台股大戶籌碼週報、營收三升選股發布後，會照既有機制寄信給訂閱讀者。
- 臨時全部停用：關閉總開關並儲存；已核准、還沒送出的貼文請另外撤回。

## 十、測試

直接發布（類別、品質檢查、緩衝、通知）：`node --test scripts/social/direct.test.mjs`。

YouTube 客戶端（token 換發、可續傳上傳、錯誤分類）：`node --test scripts/social/youtube.test.mjs`。


```bash
node --test scripts/social/publish.test.mjs   # 39 項行為測試（FB 22＋IG／Threads 17），不連外部服務
node --test scripts/social/insights.test.mjs  # 成效同步與後台成效卡測試
```

workflow 每次執行前也會先跑這組測試；push 到 main 時以 dry_run 模式執行。

## 下一階段

- ~~**第二階段**：Instagram、Threads~~（已完成：容器兩段式發布、冪等使用 `creation_id`、Threads Token 自動續期）。~~輪播~~（已完成：FB 多圖、IG／Threads 輪播，第九之二節）。待做：Reels。
- **第三階段**：Claude API 自動產生 FB／IG 文案草稿、「要求重寫」回饋、失敗通知信。

## 附錄：常駐輪詢（2026-11-21）

GitHub cron 對本 repo 嚴重節流，`*/10` 實測 2～8 小時才觸發一次，造成核准／排程到期的貼文延遲超過 1 小時。`social-publish.yml` 改為：

- 任一次喚醒（cron `7,37 * * * *`、監控代理補跑、PilotOne 核准觸發、手動 dispatch）都在同一個 job 內常駐約 5.5 小時。
- 每 2 分鐘跑 `publish-social-posts.mjs`（到期即發，目標 ≤ 10 分鐘，實際約 2～3 分鐘）；每 6 分鐘跑 Drive 橋接＋素材匯入＋審核通知；另有快速收件（2027-01-03）：兩輪之間每 20 秒以 `git ls-remote` 看 content 分支，有新 `manifest.json` 立刻匯入＋通知，Drive 橋接每輪都跑。
- 結束前以 `gh workflow run social-publish.yml`（GITHUB_TOKEN，需 `actions: write`）自我接力；concurrency 讓下一輪排隊到本輪結束立即接手。期間 cron 觸發的執行會排隊或被取消（屬正常）。
- push 觸發與 `dry_run` 只跑單輪；手動 dispatch 可取消勾選 `loop` 改為單輪。
- 公開 repo 的 Actions 分鐘數不計費；Token 續期仍有每日一次的門檻，不會因輪詢重複續期。
