---
paths:
  - "*.html"
  - "support-link.js"
  - "scripts/support-link.test.mjs"
  - "scripts/check-links*.mjs"
  - ".github/workflows/link-check.yml"
  - "ui_kits/aurora/kit.jsx"
  - "scripts/seo/**"
  - "sitemap.xml"
  - "web-analytics.js"
  - "issue-link.js"
  - "issue-page.js"
  - "feed.xml"
---

# 獨立內容頁共通事項：贊助連結、前台連結檢查

- 贊助連結 Buy Me a Coffee（2026-12-02，https://buymeacoffee.com/allenchen1n）：三處——①首頁側欄「本週報報」卡下方的 `SupportLink`（`ui_kits/aurora/kit.jsx`）；②獨立頁面頁尾：根目錄 `support-link.js`（DOM API 在 `.wrap` 尾端加頁尾），由 daily／weekly／noon／prebrief／heatmap／stockradar／dailypick／podcast／vlog／ytnotes 於 `</body>` 前載入，新增獨立內容頁時記得加這一行並補進測試的 `PAGES`（法務頁 privacy／terms／data-deletion 與 confirm／manage 不放）；③電子報信件：`scripts/mail/template.mjs` 的 `shell({support:true})` 頁尾一行＋純文字版 `supportText`，只用於歡迎信、各期電子報、今日關注動態（確認信與「已在名單」通知不放）。網址常數 `SUPPORT_URL` 在 kit.jsx、support-link.js、template.mjs 各一份，換帳號三處同改；測試 `node --test scripts/support-link.test.mjs` 會比對一致。一律新分頁＋`noopener noreferrer`。圖示（2026-12-10）三處統一為品牌咖啡杯（極光漸層笑臉杯）：首頁 `AuroraCoffeeIcon`（inline SVG）、頁尾 `assets/bmc-cup.svg`、信件 `assets/bmc-cup.png`（`SUPPORT_ICON`，96px 顯示 22px）；改圖要三處一起改並重產 PNG，測試會比對杯身路徑。
- 前台連結檢查（2026-12-03）：`link-check.yml`（只有手動觸發，唯讀）→ `scripts/check-links.mjs` 掃前台頁面（根目錄 `*.html`／`*.js`、`ui_kits/aurora/`、`styles.css`、`podcast.xml`）、`data/**/*.json` 與後台維護的 Firestore 公開集合（`FS_COLLECTIONS`：常用連結、常聽 Podcast 等，會覆蓋 `kit.jsx` 預設）：站內連結比對 repo 檔案（含 `<base href>`、路徑大小寫），站外連結實際連線（YouTube 問 oEmbed；Drive 轉到登入頁＝「未公開」）；擋機器人的網站（Meta、PTT、Yahoo、Cloudflare 403 等）列「無法自動確認」不算失效。有「失效／未公開」時紅燈，清單在執行摘要。本機 `node scripts/check-links.mjs --internal-only` 只查站內（雲端環境連不到外站）。新增 Firestore 前台集合時補進 `FS_COLLECTIONS`。測試 `node --test scripts/check-links.test.mjs`。
- 搜尋地基（2026-12-31）：`focus-update.yml` 在所有資料更新之後跑 `scripts/seo/build-seo.mjs`（純邏輯 `seo-core.mjs`），由 `data/*.json` 重產 `sitemap.xml`（首頁、欄目頁、各期靜態頁網址）與 `feed.xml`（最近 40 期 RSS），隨同一筆提交上線，不要手改。新增欄目或歷期資料檔時，同步補進 `collectIssues` 與 `load-data.mjs` 的 `data`；新增固定內容頁補進 `STATIC_PAGES`。期數驟減一半以上時不覆寫。帶 `?d=`／`?wk=`／`?m=`／`?id=` 的頁面不可在 HTML 寫死 canonical，否則各期會被當成同一頁。本站在子路徑，根網域的 `robots.txt` 屬於部落格 repo，網站地圖要在 Search Console 提交。測試 `node --test scripts/seo/seo.test.mjs`。
- `google32bddc50d9ed276e.html` 是 Google Search Console 的擁有權驗證檔（2026-12-31），檔名與內容不可更動，刪除會使驗證失效。
- 網站統計（2026-12-31）：`web-analytics.js` 載入 Cloudflare Web Analytics（Allen 選定，免費、不用 Cookie）。新增獨立頁時在 `</body>` 前引入；`confirm.html`、`manage.html` 與 `admin/` 不可引入（網址帶訂閱憑證）。Cloudflare 不記錄查詢字串，單期成效要看 `issues/**` 靜態頁的路徑。蒐集項目有變時先改 `privacy.html` 中英文。
- 單期靜態頁（2026-12-31）：`scripts/seo/build-issues.mjs` 用 jsdom 把 10 個欄目頁各跑一次，存成 `issues/<欄目>/<期別>.html`（標題、說明、分享圖、canonical、Article 結構化資料都是該期的），由 `focus-update.yml` 與 `daily-update.yml` 產生並提交，**不要手改**；改版面改欄目頁即可，push 後會重產。欄目頁帶期別的舊網址由 `issue-link.js` 轉到靜態頁，尚未產生時留在原頁；分享按鈕用 `AuroraIssue.best()`。欄目頁內的連結一律寫 `/AllenI3Aurora/` 開頭（相對連結在 `issues/` 下會壞）。來源移除的舊期別會保留原檔，要撤下某期須手動刪檔。新增欄目：`collectIssues` 補 `add(...)`、欄目頁引入 `issue-link.js`、`focus-update.yml` 的 push 路徑補上。本機測試先 `npm install --no-save jsdom@26`。
- 產品頁（2026-12-31；講座等 Allen 確認兼職規定後再加）：`products.html`，全部標示籌備中，不放價格與購買連結；台股工具只做試算，不提供個股建議。候補名單用 `subscribe-box.js`（訂閱極光週報，`source`＝`page:products/<項目>`），項目 key 在 `INTERESTS`、頁面 `data-interest` 與 `scripts/hive/report-core.mjs` 的 `INTEREST` 三處一致；累計人數寫在每週成效信。
