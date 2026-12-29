# 電子報訂閱者管理 — 設定、上線與維運 SOP

> 對應功能：前台訂閱表單、Double Opt-in 確認、偏好中心／退訂、後台「訂閱用戶」與「寄送紀錄」、
> 排程寄信 worker（`scripts/mail/`）、個資告知頁 `privacy.html`。
> 設計前提與全站一致：**純前端靜態站，沒有自有後端；GitHub Actions 是唯一的伺服器端。**
> Firestore collection 總覽見 `firebase/SETUP_SOP.md`。

---

## 一、整體流程

```
訪客填 Email ─▶ aurora_subscribers/{token}  status=pending, mailState=need_confirm
                     │
   social-publish.yml 常駐輪詢（每 2 分鐘；subscriber-mail.yml 的 cron 為保險）掃佇列 ─▶ 寄確認信
                     │
   讀者點 confirm.html?t={token} ─▶ status=confirmed, mailState=need_welcome ─▶ 下一輪寄歡迎信
                     │
   每封信底部「管理訂閱」─▶ manage.html?t={token}  調整節奏／退訂／復訂
                     │
   newsletter-send.yml（手動）─▶ 把後台已發布的某一期寄給訂閱該節奏者，記入 aurora_campaigns
```

**token 就是身分。** 文件 ID 是 32 字元亂數，同時作為讀者的自助憑證（capability URL）：
讀者不需註冊帳號、不需密碼；規則只開放單筆 `get`、不開放 `list`，名單無法被列舉。

### 與舊版（2026-08 PR #69／#76）的差異，以及為什麼要改

| 舊版 | 問題 | 新版 |
|---|---|---|
| doc id ＝ email，未登入即可 `update` 任何 email 的文件 | **任何人輸入別人的 Email 就能把他退訂或改節奏**；而且 update 成功／失敗的差異讓人能**探測某 Email 是否在名單上** | doc id ＝ 私密 token，只能改自己那一筆 |
| 送出即 `active`，無確認信 | **任何人可替任何 Email「訂閱」**（訂閱炸彈）；收件人沒同意卻收到信 → 投訴率拉高、Gmail 直接丟垃圾桶；個資法上也拿不出「本人同意」的證據 | Double Opt-in，點確認信才生效 |
| 沒有寄信程式 | 名單收了、信寄不出去 | 確認信／歡迎信自動，本期電子報手動 |

舊格式資料**不需要手動處理**：worker 第一次執行時會自動把它們搬成 token 文件，
`active` 視為 `confirmed`（讀者當時已在表單勾選同意）、`unsubscribed` 維持退訂，
來源標為 `web-legacy`。搬遷結果寫在 `aurora_subscribers_meta/runner`，後台「寄送紀錄」頁可看到。

---

## 二、一次性設定（上線前必做）

### 0. 權限與機密

| 需要 | 用途 | 怎麼確認 |
|---|---|---|
| Firebase 專案 `alleni3aurora` Owner／Editor | 規則、服務帳戶 | Firebase Console → 專案設定 → 使用者和權限 |
| GitHub repo Admin | Secrets | 你是擁有者 |
| Google 帳號已開兩步驟驗證（路線 A） | 才看得到 App Password | myaccount.google.com → 安全性 |
| 網域 DNS 編輯權（路線 B） | SPF／DKIM／DMARC | 註冊商後台 |

全部都在你自己的帳號底下，**不需要向第三方申請**；唯一例外是網域登記在他人名下。

會產生的機密：**服務帳戶金鑰 JSON**（持有者可讀寫整個 Firestore，含所有 Email）、**SMTP 密碼**。
兩者只能存在 GitHub Secrets，**絕不 commit**，即使是 private repo、即使馬上刪——git 歷史會留著。

### 1. Firestore 規則

`firebase/firestore.rules` 合併進 `main` 時由 `firestore-rules-deploy.yml` 自動部署（需 `FIREBASE_SERVICE_ACCOUNT`，已設）。
部署後**務必**到 Firebase Console → Firestore → 規則 → **Rules Playground** 跑這六個案例——
規則寫錯分兩種：太嚴 → 訂閱壞掉，你馬上發現；**太鬆 → 名單外洩，沒有任何錯誤訊息會提醒你**。

| # | 模擬 | 預期 |
|---|---|---|
| 1 | `create` `/aurora_subscribers/abcdefghij0123456789abcdefghij12`，未驗證，資料如下 ① | ✅ 允許 |
| 2 | 同上但 `status` 改 `"confirmed"` | ❌ 拒絕（不能略過確認信直接進名單） |
| 3 | 同 1 但文件 ID 改成 `abc` | ❌ 拒絕（token 太短可被猜） |
| 4 | `get` 同一路徑，未驗證 | ✅ 允許（憑 token 自助管理） |
| 5 | `list` `/aurora_subscribers`，未驗證 | ❌ 拒絕（**最重要**：名單不可列舉） |
| 6 | 同 5，已驗證且 email = `allenchen1113.official@gmail.com` | ✅ 允許 |

① 案例 1 資料：
```json
{ "email": "test@example.com", "status": "pending", "cadence": { "day": true, "week": true, "month": true },
  "daily": { "prebrief": true, "heatmap": false, "radar": false, "aurora": true, "pick": true },
  "mailState": "need_confirm", "consent": true, "source": "web", "locale": "zh-Hant",
  "createdAt": "2026-10-23T00:00:00.000Z", "updatedAt": "2026-10-23T00:00:00.000Z" }
```

### 1-b. 規則自動部署目前是壞的（6/6 失敗），先手動貼

`firestore-rules-deploy.yml` 自 8 月建立以來每次都失敗在「部署規則」這一步（Secret 檢查有過）。
`subscriber-mail.yml` 用同一把 `FIREBASE_SERVICE_ACCOUNT` 卻能正常讀 Firestore，所以金鑰本身沒問題——
是這個服務帳戶**缺「Firebase Rules Admin」角色**（部署規則需要，讀寫資料不需要）。

- **立刻**：Firebase Console → Firestore → 規則 → 貼上 `firebase/firestore.rules` 全文 → 發布 → 跑下方六案例。
- **治本**：Google Cloud Console → IAM → 找到該服務帳戶 → 新增角色 **Firebase Rules Admin**（`roles/firebaserules.admin`）
  → Actions → 「部署 Firestore 安全規則」→ Run workflow 確認轉綠。之後規則改動就會自動部署。

### 2. 服務帳戶角色

既有的 `FIREBASE_SERVICE_ACCOUNT`（規則部署用）需**加上「Cloud Datastore 使用者」角色**才能讀寫訂閱者，
與社群發文 worker 相同（見 `docs/SOCIAL_SOP.md`）。若已為社群發文加過，此步可略。

### 3. 寄信路線與 Secrets

| | 路線 A：個人 Gmail | 路線 B：自有網域 + ESP（Brevo） |
|---|---|---|
| 需要碰 DNS | 否 | 是 |
| 每日上限 | ~500 收件人（**無法申請調高**） | 免費 300/日（9,000/月）起 |
| 累積的是誰的信譽 | Google 的 | **你自己的** |
| 適合 | 先把流程跑通 | 對外公開招募前 |

> App Password 僅個人 Gmail（已開 2SV）可用；Workspace 帳號須走 OAuth。`allenchen1113.official@gmail.com` 是個人帳號，可走 A。

**路線 A**：myaccount.google.com → 安全性 → 兩步驟驗證 → 應用程式密碼 → 建立 → 16 碼（輸入時去空格）。

Repo → Settings → Secrets and variables → Actions：

| Secret | 值 | 必要 |
|---|---|---|
| `SMTP_HOST` | `smtp.gmail.com`（B：`smtp-relay.brevo.com`） | ✅ |
| `SMTP_PORT` | `587` | 只能是 `587`（STARTTLS）或 `465`（SSL）；填錯會連線逾時 |
| `SMTP_USER` | `allenchen1113.official@gmail.com`（B：Brevo 登入帳號） | ✅ |
| `SMTP_PASS` | 16 碼 App Password（B：Brevo SMTP key） | ✅ |
| `MAIL_FROM` | `艾倫報報 <allenchen1113.official@gmail.com>` | ✅ |
| `MAIL_REPLY_TO` | 收讀者回信的地址，留空同上 | |

**路線 A 的坑**：`MAIL_FROM` 必須是 `SMTP_USER` 本人或 Gmail 已驗證別名，否則 Gmail 會改寫 From，品牌名就不見了。

### 4. 網域驗證

- **路線 A**：不需要、也無法設定 DNS（gmail.com 的 SPF/DKIM 由 Google 維護）。只要寄一封給自己 → Gmail「顯示原始郵件」→ SPF／DKIM／DMARC 三個 PASS 即可。
- **路線 B**：ESP 後台新增網域 → 依它給的值到 DNS 加三筆 TXT（SPF `include:`、DKIM selector、DMARC）。
  **DMARC 先 `p=none`** 觀察 2～4 週，確認所有合法寄件來源都通過，再升 `quarantine` → `reject`；
  直接上 `reject` 的典型災難是某個你忘了的服務（聯絡表單、行事曆）被整批拒收而且沒人通知你。
  建議一併開 Google Postmaster Tools 看投訴率（Google 要求 <0.1%、絕不碰 0.3%）。

### 5. 驗證

1. Actions →「寄送訂閱信件」→ Run workflow，勾 **dry run** → log 應出現 `完成：寄出 N、略過 …（dry-run）`，
   第一次還會有 `搬遷舊格式：…`。
2. 前台「訂閱管理」用自己的 Email 送出 → 後台「訂閱用戶」出現「待確認」。
3. 等排程（或手動 Run，不勾 dry run）→ 收確認信 → 點擊 → 「訂閱已啟用」→ 後台轉「訂閱中」→ 收歡迎信。
4. 歡迎信底部「管理訂閱」→ 改節奏、退訂、復訂 → 後台同步。
5. 收到的信「顯示原始郵件」SPF／DKIM／DMARC 皆 PASS。

| log 訊息 | 原因 | 處理 |
|---|---|---|
| `::warning::未設定 FIREBASE_SERVICE_ACCOUNT` | Secret 缺 | 補上 |
| `::warning::未設定寄信 Secrets（…）` | 該項缺 | 補上 |
| `535-5.7.8 Username and Password not accepted` | 用了一般密碼或 16 碼含空格 | 重建 App Password，去空格 |
| `534-5.7.9` | 2SV 沒開 | 先開 |
| `PERMISSION_DENIED` / `7 PERMISSION_DENIED` | 服務帳戶缺 Datastore 角色 | 見第 2 步 |
| `Daily sending quota exceeded` | 超過 Gmail 每日上限 | 等 24h，考慮路線 B |

### 6. 個資告知頁（`privacy.html`）需你確認的預設值

| 位置 | 目前寫法 | 你要決定 |
|---|---|---|
| 第四節 期間 | 退訂後保留 **2 年** | 年限 |
| 第四節 對象 | 「電子郵件寄送服務」 | 選定 ESP 後改成實際名稱 |
| 第五節 回覆時限 | **15 日內** | 寫了就要做到 |
| 第一節 性質 | 註明與任職機關無涉 | 符合服務機關規定 |

個資法部分條文已於 114/11/11 修正公布（新增非公務機關個資事故通知義務），**施行日期由行政院另定、尚未指定**；
第六節已預寫事故通知承諾，待公告後再檢視。此頁是依法條結構寫的實務文件，不是法律意見。

---

## 三、日常維運

- **後台 → 訂閱用戶**：統計（含待確認／各節奏收件人數）、搜尋、篩選、調整節奏、退訂／復訂、
  **重寄確認信**（pending 者）、**複製管理連結**（讀者弄丟信時給他）、手動新增（視為已確認）、匯出 CSV。
- **日報主題**：有訂日報的讀者，列上多一排「日報主題」（盤前速報／熱力圖／產業資金動能／均線多頭突破／選股雷達／極光日報／極光午報／每日來一股），
  可代為增減；CSV 有 `day_prebrief`…`day_pick` 八欄。舊訂閱沒有 `daily` 欄位，一律視為全收；
  已有 `daily` 但沒有某個 key（例如 2026-12-29 新增的 `flow`／`noon`／`breakout`）視為未勾選，不會自動加收。
- **退訂 vs 刪除**：預設用「退訂」。刪除會抹掉同意／撤回軌跡；只有當事人要求刪除資料時才刪。
- **寄送失敗**：列上顯示 `寄送失敗 N 次：錯誤`，連續 3 次後停手；修好設定再按「重寄確認信」。
- **讀者弄丟所有信**：請他在首頁重新訂閱一次，worker 會偵測到同 Email 已確認、改寄「已在名單」通知附管理連結。

---

### 寄不出去時（Connection timeout／登入被拒，2026-12-02）

實例：12/2 設好 Secrets 後所有確認信都「Connection timeout」，原因是 `SMTP_PORT` 填了 Gmail 沒開的埠。

1. Actions →「寄送訂閱信件（確認信／歡迎信）」→ Run workflow → 勾 **diagnose**：只做連線診斷（`scripts/mail/smtp-check.mjs`），不寄信。日誌依序列出 Secrets 格式、DNS、各埠能否連線、登入是否成功。
2. 對照處理：

| 診斷結果 | 處理 |
|---|---|
| 「目前設定」的埠逾時、STARTTLS／SSL 可連線 | `SMTP_PORT` 改 `587`（或 `465`）。程式會自動改用可連上的埠先寄，但每次要多等一次逾時 |
| 登入驗證失敗（EAUTH） | Gmail 重新產生應用程式密碼（16 碼）；`SMTP_USER` 填完整 Email |
| 主機名稱解析失敗 | `SMTP_HOST` 打錯（Gmail：`smtp.gmail.com`） |

- 寄信主機層級的失敗（連不上、逾時、登入被拒）**不算收件人的失敗**：信留在佇列、不累計重試次數，該次執行顯示紅燈（排程監控會開 Issue）。修好後下一輪自動寄出；先前因此被標「寄送失敗」的紀錄也會自動重新排入。
- 收件人層級的失敗（信箱不存在等）仍是累計 3 次後標「寄送失敗」。

### 同 Email 防呆（一個 Email 只有一筆生效，2026-12-02）

前台不能查名單（規則禁止 list，否則任何人都能探測某個 Email 有沒有訂閱），所以畫面上一律回「確認信已寄出」，去重在背後做：

| 情境 | 處理 | 讀者看到 |
|---|---|---|
| 同一台裝置、同 Email、已訂閱 | 前台不寫入 | 「你已經訂閱了」＋管理連結 |
| 同一台裝置、同 Email、還沒確認 | 更新原本那筆的勾選、重排確認信（10 分鐘冷卻） | 「確認信已寄出」＋未重複建立的說明 |
| 別台裝置、同 Email 已訂閱 | worker 改寄「已在名單」通知，新的一筆標「重複訂閱」 | 信箱收到管理連結 |
| 別台裝置、同 Email 還沒確認 | worker 併入較早那筆（沿用最新勾選），確認連結只有一個；冷卻期內不重寄 | 一封確認信 |
| 兩個確認連結都被點／舊信連結復訂 | 後確認者標「重複訂閱」；每日一次全名單去重（`aurora_subscribers_meta/runner.dedupeAt`） | 「已在名單」通知 |
| 曾退訂又重新訂閱 | 照常寄確認信（重新同意），舊的退訂紀錄保留 | 一封確認信 |
| 後台「＋ 手動新增」同 Email | 訂閱中／待確認 → 擋下並篩出該筆；只有已退訂 → 恢復原本那筆 | — |

- 寄送名單另有最後一道：同一封信同一個 Email 只寄一次（`core.mjs` 的 `uniqueByEmail`，以最早確認那筆的偏好為準）。
- 「重複訂閱」的紀錄不會再收信，可在後台刪除。
- 測試：`node --test scripts/mail/mail.test.mjs`（「同 Email 防呆」一節）。

## 四、寄送一期電子報

確認信／歡迎信是**自動**的；本期內容是**手動**的——寄信不可逆，應由人按下送出。

1. 後台 → 電子報，編好內文並**發布**（草稿不寄；排程者要到時間才寄）。
2. 後台 → 訂閱用戶，看「日報／週報／月報」人數確認這期會寄給幾個人。
3. Actions → **寄送本期電子報** → Run workflow：

| 欄位 | 說明 |
|---|---|
| `kind` | 日報→訂日報者、週報→訂週報者、月報→訂月報者、**特刊→全體已確認者** |
| `no` | 留空＝該期別最新一期「已發布」者 |
| `test_to` | 填了就**只寄這一封**給你，不動寄送紀錄。**正式前務必先試寄**，並在實際會用的信箱（含 Outlook）看版面 |
| `dry_run` | 只列收件人（Email 遮蔽成 `a***@example.com`，repo 公開、日誌任何人可看），完全不寄。要看完整名單請到後台 → 訂閱用戶 |

順序：`dry_run` → `test_to` → 正式。每期對應 `aurora_campaigns/{期別}-{期號}` 記已寄 Email：
**中途失敗直接重跑**不會有人收到兩份；超過 200 人時每輪 200 封，log 提示尚餘人數，再跑一次續寄。
後台「寄送紀錄」頁可看進度條與失敗明細。

### 週報＝艾倫極光週報（2026-12-02）

週報各期一律是透過 PilotOne 發布的艾倫極光週報（`data/weekly.json`），不在後台「電子報」的 `aurora_issues`，
所以 `kind`＝週報時改讀 `data/weekly.json`（`core.mjs` 的 `runWeekly`、版型 `template.mjs` 的 `weeklyMail`）：
3 則重點新聞（附來源）、艾倫啟發、本週行動、連回 `weekly.html?wk=<期別日期>`。

- `no` 留空＝最新一期；或填期別日期（如 `20261128`）／第幾週（如 `1`）。
- 寄送紀錄 `aurora_campaigns/週報-weekly-<期別日期>`，重跑不重複。
- **自動寄送（2026-12-02）**：`social-publish.yml` 常駐輪詢每 2 分鐘跑 `scripts/mail/weekly-auto.mjs`，以下全部成立才寄：
  1. 台北 08:00–22:00；
  2. `data/weekly.json` 最新一期出刊 3 天內（週日出刊 → 最晚週三）——更舊的期別不會被自動補寄；
  3. PilotOne 那筆週報貼文（`aurora_social_posts/cs_weekly_<送審資料夾>`）FB／IG／Threads 至少一個平台**已發布**。
     `data/weekly.json` 在送審包匯入時就更新、早於人工核准，所以以「你在 PilotOne 核准並發布」作為可以寄信的依據。
- 每期只寄一次；寄信主機失敗最多試 3 次，狀態在 `aurora_subscribers_meta/runner.weeklyAuto`（`runDate／done／tries／note`）。
- 停用：Repo Variable `WEEKLY_AUTO=off`。超過 3 天才核准、或要補寄舊期別：用上面的手動流程（`dry_run` → `test_to` → 正式），不會重複寄。

### 日報 · 今日關注動態（讀者自選主題）

訂閱頁與偏好中心開啟「日報」時，讀者可勾選要收的主題，存在 `aurora_subscribers.daily`：

| key | 主題 | 對應頁面 |
|---|---|---|
| `prebrief` | 台股盤前速報 | `prebrief.html` |
| `heatmap` | 台股熱力圖 · 上市／上櫃 | `heatmap.html` |
| `flow` | 極光日報・產業資金動能 | `industryflow.html` |
| `breakout` | 台股均線多頭突破 | `mabreakout.html` |
| `radar` | 台股選股雷達 | `stockradar.html` |
| `aurora` | 艾倫極光日報 | `daily.html` |
| `noon` | 艾倫極光午報 | `noon.html` |
| `pick` | 每日來一股 | `dailypick.html` |

**自動寄送（2026-12-01 起，一天兩輪，台北時間）**：`social-publish.yml` 常駐輪詢每 2 分鐘呼叫 `scripts/mail/digest-auto.mjs`
（不放 GitHub cron——本 repo 的 cron 實測會延遲數小時）。時程在 `core.mjs` 的 `DIGEST_SLOTS`：

| 輪次 | 開始 | 等待 | 補寄期限 | 通常帶到的主題 |
|---|---|---|---|---|
| 早上 `am` | 08:20 | 平日等**當天的台股盤前速報**上線，最晚等到 08:50，逾時先寄其他主題 | 11:00 | 當天盤前速報＋前一交易日的熱力圖、選股雷達、每日來一股＋前一天的極光日報 |
| 晚上 `pm` | 21:15 | 不等 | 23:30 | 當天的熱力圖、產業資金動能、均線多頭突破、每日來一股、極光日報、極光午報 |

- 內容取自 main 上最新的 `data/focus.json`（與首頁「今日關注動態」同一份），每位讀者只收到自己勾選的主題；沒勾到本輪任何主題的人不寄。
- 每輪結果記在 `aurora_subscribers_meta/runner.digestAuto.{am,pm}`（`date`／`done`／`tries`／`note`）：寄完不再寄；有寄送失敗時最多試 3 次；
  常駐輪詢中斷後恢復，仍在補寄期限內會補寄，過了就併入下一輪。
- **停用**：Repo → Settings → Secrets and variables → Actions → Variables 新增 `DIGEST_AUTO` = `off`（下一次輪詢即生效）。
- 所有寄信程式（確認信、本期電子報、今日關注動態的手動與自動寄送）的日誌都會遮蔽讀者 Email（`core.mjs` 的 `maskedLog`）；失敗明細的完整地址只在後台「寄送紀錄」看得到。改時間只要改 `DIGEST_SLOTS`，並同步 `mail.test.mjs`。
- 程式改版後，要等常駐輪詢下一次自我接力（最久約 5.5 小時）才會載入新版。
- 熱力圖若晚於 21:15 才上線（實測 19:51～20:53），會併入隔天早上那封。

手動寄送：Actions → **寄送本期電子報** → `kind` 選 **今日關注動態**（`no` 不用填）→ `scripts/mail/send-digest.mjs`。
規則與自動寄送相同；先 `dry_run`（log 會列每個人會收到哪些主題）→ `test_to`（全部主題都帶）→ 正式。

- **只寄新的**：每個主題記「上次寄到哪一天」（`aurora_subscribers_meta/runner.digestLastSent`），只帶比它新的內容。
  選股雷達 23:00 才產出，隔天那封會帶到；週末沒有新盤後資料的主題自動略過；全部沒更新時整輪不寄。
- **不重複**：寄送紀錄 `aurora_campaigns/今日關注-<台北 YYYYMMDD>-am|-pm`（手動寄送沒有後綴）連同當輪內容一起記下，
  同一輪重跑只續寄沒寄到的人；早上寄過的內容晚上不會再帶。
- 後台手編的「日報」期別（`kind` 選日報）仍寄給所有訂日報的人，不看主題勾選。
- 新增／改名主題時，四處的 key 要一致：`subscriber-data.js`、`scripts/mail/template.mjs`、`admin/admin.jsx`（`SUB_DAILY_DEFS`）、
  `firebase/firestore.rules`（`dailyShape`）；`rules-shape.test.mjs` 會比對。

---

## 五、信件版型與客戶端相容性

版型在 `scripts/mail/template.mjs`。**Outlook 桌面版用 Word 排版引擎，不支援 CSS 漸層與 `rgba()`**：
只寫 `background: linear-gradient(...)` 會變成「沒有背景」，深色文字落在深色卡片上，「確認訂閱」按鈕直接消失。
因此一律 `background-color` 實色打底 ＋ `background-image` 疊漸層 ＋ `bgcolor` 屬性，`C.wash/C.hair` 為 rgba 的實色替代。
`mail.test.mjs` 有靜態相容性檢查（含反向驗證：舊寫法會失敗），改版型後跑 `node --test scripts/mail/mail.test.mjs`。

---

## 六、已知限制與後續

1. **無退信（bounce）自動處理**：SMTP 單向，硬退信不回寫。名單數百人以上換 SES／Brevo 接 webhook，`bounced` 狀態可再加。
2. **防灌注只有 honeypot ＋ 規則**：`apiKey` 本就公開，有心人可寫腳本灌 pending。下一步是 Firebase App Check（reCAPTCHA v3）——
   注意開啟「強制執行」前必須先讓所有觸及 Firestore 的頁面都帶權杖並觀察一週，否則連前台讀取都會被拒。
3. **無開信／點擊追蹤**：刻意不做，隱私權政策也明寫「不放追蹤像素」。
4. **確認信最長 10 分鐘延遲**：要即時只能上 Cloud Functions（Blaze）。
5. **本期寄送需手動觸發**：刻意設計（週報／月報／特刊／手編日報）。日報 · 今日關注動態自 2026-12-01 起自動寄送。

## 內部作業資訊不寄給讀者（2026-12-03）

排程任務報告文末的「交付連結與檔案」「寫入結果」「本機 PDF 與圖卡已成功寫入」、本機路徑、Drive 資料夾／Artifact 連結、檔案位元組數，只給管理者看，不可出現在電子報信件與前台摘要。

- `scripts/mail/reader-safe.mjs`：`cutInternalTail`（整份文字，從「交付…」段落標題起到文末捨去、其餘逐行濾）、`stripInternal`（已串成一段的摘要逐句濾）、關鍵字清單 `INTERNAL`。
- `scripts/update-focus.mjs` 擷取 `data/focus.json`／`data/prebrief.json` 的簡要、摘要、重點前先過濾；`scripts/mail/core.mjs` 的 `focusItems` 寄信前再過濾一次。
- 排程任務自己寄給管理者的報告信（Gmail）不經過本站，交付資訊要不要留在那封信裡，由排程 prompt 的「交付方式」決定。
- 測試：`node --test scripts/mail/mail.test.mjs`。
