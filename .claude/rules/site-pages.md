---
paths:
  - "*.html"
  - "support-link.js"
  - "scripts/support-link.test.mjs"
  - "scripts/check-links*.mjs"
  - ".github/workflows/link-check.yml"
  - "ui_kits/aurora/kit.jsx"
---

# 獨立內容頁共通事項：贊助連結、前台連結檢查

- 贊助連結 Buy Me a Coffee（2026-12-02，https://buymeacoffee.com/allenchen1n）：三處——①首頁側欄「本週報報」卡下方的 `SupportLink`（`ui_kits/aurora/kit.jsx`）；②獨立頁面頁尾：根目錄 `support-link.js`（DOM API 在 `.wrap` 尾端加頁尾），由 daily／weekly／noon／prebrief／heatmap／stockradar／dailypick／podcast／vlog／ytnotes 於 `</body>` 前載入，新增獨立內容頁時記得加這一行並補進測試的 `PAGES`（法務頁 privacy／terms／data-deletion 與 confirm／manage 不放）；③電子報信件：`scripts/mail/template.mjs` 的 `shell({support:true})` 頁尾一行＋純文字版 `supportText`，只用於歡迎信、各期電子報、今日關注動態（確認信與「已在名單」通知不放）。網址常數 `SUPPORT_URL` 在 kit.jsx、support-link.js、template.mjs 各一份，換帳號三處同改；測試 `node --test scripts/support-link.test.mjs` 會比對一致。一律新分頁＋`noopener noreferrer`。圖示（2026-12-10）三處統一為品牌咖啡杯（極光漸層笑臉杯）：首頁 `AuroraCoffeeIcon`（inline SVG）、頁尾 `assets/bmc-cup.svg`、信件 `assets/bmc-cup.png`（`SUPPORT_ICON`，96px 顯示 22px）；改圖要三處一起改並重產 PNG，測試會比對杯身路徑。
- 前台連結檢查（2026-12-03）：`link-check.yml`（只有手動觸發，唯讀）→ `scripts/check-links.mjs` 掃前台頁面（根目錄 `*.html`／`*.js`、`ui_kits/aurora/`、`styles.css`、`podcast.xml`）、`data/**/*.json` 與後台維護的 Firestore 公開集合（`FS_COLLECTIONS`：常用連結、常聽 Podcast 等，會覆蓋 `kit.jsx` 預設）：站內連結比對 repo 檔案（含 `<base href>`、路徑大小寫），站外連結實際連線（YouTube 問 oEmbed；Drive 轉到登入頁＝「未公開」）；擋機器人的網站（Meta、PTT、Yahoo、Cloudflare 403 等）列「無法自動確認」不算失效。有「失效／未公開」時紅燈，清單在執行摘要。本機 `node scripts/check-links.mjs --internal-only` 只查站內（雲端環境連不到外站）。新增 Firestore 前台集合時補進 `FS_COLLECTIONS`。測試 `node --test scripts/check-links.test.mjs`。
