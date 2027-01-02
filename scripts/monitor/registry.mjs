/* =====================================================================
   排程監控 · 註冊表（瀏覽器與 Node 共用，純資料、無相依）

   - WORKFLOWS：各 GitHub Actions workflow 的顯示名稱與「可否自後台重跑／自動重試」政策。
     cron 本身不寫在這裡——監控代理每輪直接解析 .github/workflows/*.yml（含行尾的
     「# 台北…」註解），新增 workflow 不必改本檔也會被監控（套用 DEFAULT_POLICY）。
   - DATA_CHECKS：以「產出結果」判斷排程是否真的有做事（data/*.json 的日期／時間戳）。
   - CLAUDE_TASKS：Claude 排程任務（雲端 routine）。GitHub Actions 無法查詢其執行紀錄，
     改以對應產出的新鮮度判斷；重新執行需到 Claude 的排程頁操作。

   政策欄位：
     dispatch   後台可否觸發 workflow_dispatch（false＝只能到 GitHub Actions 頁操作）
     autoRetry  排程執行失敗時，監控代理自動「重跑失敗的工作」一次（只用於冪等的資料同步）
     catchUp    GitHub 延遲／丟棄排程時，監控代理以 workflow_dispatch 補跑（只用於冪等、可重複執行的工作）
     inputs     後台可帶入的 workflow_dispatch 參數白名單（其他參數一律丟棄）
     confirm    "strong"＝後台需輸入 workflow 名稱才可送出（影響正式環境的動作）
     coveredBy  工作已由另一支常駐 workflow 代為執行；該 workflow 運作中時不計漏跑、不補跑
   ===================================================================== */

export const REPO = { owner: "allenchen1113official", repo: "AllenI3Aurora", branch: "main" };

const DRY_RUN = { dry_run: { type: "boolean", label: "只列出動作（dry run）", default: false } };

export const DEFAULT_POLICY = { label: "", category: "其他", dispatch: false, autoRetry: false, catchUp: false, inputs: {}, confirm: "" };

export const WORKFLOWS = {
  "taiex-update.yml":           { label: "加權指數 TAIEX",        category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "focus-update.yml":           { label: "今日關注動態",          category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "daily-update.yml":           { label: "艾倫極光日報（Drive）", category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "daily-rollover.yml":         { label: "日報每日換日",          category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "annuli-update.yml":          { label: "個人年輪同步",          category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "exercise-update.yml":        { label: "運動資料 Garmin",       category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "day-archive.yml":            { label: "2026 年前日報彙整",     category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  "social-publish.yml":         { label: "PilotOne 社群發文",     category: "社群",     dispatch: true,  autoRetry: false, catchUp: true, inputs: DRY_RUN },
  "social-insights.yml":        { label: "社群成效同步",          category: "社群",     dispatch: true,  autoRetry: true, catchUp: true,  inputs: DRY_RUN },
  // 每週一封成效信（只讀不寫）；每輪先查本週是否已寄，補跑與遲到的 cron 不會重寄
  "hive-weekly.yml":            { label: "回饋蜂每週成效",        category: "維運",     dispatch: true,  autoRetry: true, catchUp: true },
  "hive-check.yml":             { label: "回饋蜂檢查（不寄信）",  category: "維運",     dispatch: true,  autoRetry: false },
  // 由 social-publish.yml 常駐輪詢準時觸發；每兩小時累積 Google 搜尋趨勢、每天 05:00 寄一封；寄送日期記在 Actions 快取，補跑不會重寄
  "scout.yml":                  { label: "偵察蜂每日熱門議題",    category: "維運",     dispatch: true,  autoRetry: true, catchUp: true, coveredBy: "social-publish.yml" },
  "youtube-sync.yml":           { label: "YouTube 頻道同步",      category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true,  inputs: DRY_RUN },
  "podnotes.yml":               { label: "常聽 Podcast 重點筆記", category: "社群",     dispatch: true,  autoRetry: false },   // 後台「手動新增」儲存後請代理立即觸發
  "ytnotes.yml":                { label: "常看 YouTube 重點筆記", category: "社群",     dispatch: true,  autoRetry: false },   // 2026-12-07 起取代 Claude 排程 trig_01FQDvHmuqhvUm1MbFNNq2D9
  "dailypick-queue.yml":        { label: "每日來一股 分析順序",   category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  // 2026-12-18 新增：盤前速報的官方日 K 資料橋（market-data/），冪等、缺口自動回補
  "market-daily.yml":           { label: "台股全市場日 K 更新",   category: "資料同步", dispatch: true,  autoRetry: true, catchUp: true },
  // 2026-12-02 起 social-publish.yml 常駐輪詢每 2 分鐘處理同一佇列；本 workflow 的 */10 cron 只是保險，常駐輪詢在跑時不計漏跑
  "subscriber-mail.yml":        { label: "訂閱確認／歡迎信",      category: "電子報",   dispatch: true,  autoRetry: false, catchUp: true, inputs: DRY_RUN,
                                  coveredBy: "social-publish.yml" },
  "newsletter-send.yml":        { label: "寄送本期電子報",        category: "電子報",   dispatch: false, autoRetry: false,
                                  reason: "寄信不可逆，請到 GitHub Actions 頁依 dry_run → test_to → 正式 的順序手動執行。" },
  "firestore-rules-deploy.yml": { label: "Firestore 規則部署",    category: "維運",     dispatch: true,  autoRetry: false, confirm: "strong" },
  "pages-build-deployment":     { label: "GitHub Pages 部署",     category: "維運",     dispatch: false, autoRetry: false,
                                  reason: "由 GitHub 在 main 更新時自動部署；需要重新部署時推送任一 commit 即可。" },
  "schedule-monitor.yml":       { label: "排程監控代理",          category: "維運",     dispatch: true,  autoRetry: false },
};

export function policyFor(file) {
  const p = WORKFLOWS[file] || {};
  return { ...DEFAULT_POLICY, ...p, inputs: { ...(p.inputs || {}) } };
}

/* 產出新鮮度檢查（日期一律台北時間）
   type "date"：field 為 YYYY.MM.DD；cadence daily＝每天、weekday＝週一至週五（休市日會落後一天，只記警告）；
                readyAt＝當日產出最晚應就緒的台北時間（之前只要求前一期）。
   type "age" ：field 為 ISO 時間戳；超過 warnHours／failHours 即警告／異常；空值視為「尚未設定」。 */
export const DATA_CHECKS = [
  { key: "prebrief",   label: "台股盤前速報",       file: "data/prebrief.json",           type: "date", field: "date",     cadence: "weekday", readyAt: "09:30",
    source: "Claude 排程 06:00 → focus-update 帶入" },
  { key: "daily",      label: "艾倫極光日報（內容）", file: "data/newsletter-current.json", type: "date", field: "day.date", cadence: "daily",   readyAt: "11:30",
    source: "Claude 排程 07:00 → focus-update 讀 Drive" },
  { key: "daily-date", label: "日報換日",           file: "data/daily.json",              type: "date", field: "date",     cadence: "daily",   readyAt: "09:30",
    source: "daily-rollover／daily-update 08:00" },
  { key: "noon",       label: "艾倫極光午報",       file: "data/noon.json",               type: "date", field: "date",     cadence: "daily",   readyAt: "18:00",
    source: "Claude 排程 11:30 前後寫 Drive → focus-update 讀 Drive" },
  { key: "heatmap",    label: "台股熱力圖",         file: "data/heatmap.json",            type: "date", field: "date",     cadence: "weekday", readyAt: "23:45",
    source: "Claude 排程 18:00 → focus-update 帶入" },
  { key: "stockradar", label: "台股選股雷達",       file: "data/stockradar.json",         type: "date", field: "date",     cadence: "weekday", readyAt: "23:59",
    source: "Claude 排程 21:30 → focus-update 23:30 帶入", lagGraceDays: 1 },
  { key: "industryflow", label: "產業資金動能",     file: "data/industryflow.json",       type: "date", field: "latest.date", cadence: "weekday", readyAt: "23:59",
    source: "Mac mini 20:00 → PilotOne 送審包（content 分支）→ focus-update 帶入", lagGraceDays: 1 },
  { key: "mabreakout", label: "台股均線多頭突破",   file: "data/mabreakout.json",         type: "date", field: "latest.date", cadence: "weekday", readyAt: "23:59",
    source: "Claude 排程 16:08 → PilotOne 送審包（content 分支）→ focus-update 帶入", lagGraceDays: 1 },
  { key: "marketdaily", label: "台股全市場日 K",    file: "market-data/daily/status.json", type: "date", field: "date",   cadence: "weekday", readyAt: "23:59",
    source: "market-daily 17:25／20:25／23:25／03:13（盤前速報選股用）", lagGraceDays: 1 },
  { key: "taiex",      label: "加權指數快照",       file: "data/taiex.json",              type: "age",  field: "updatedAt", warnHours: 26, failHours: 74,
    source: "taiex-update" },
  { key: "annuli",     label: "個人年輪快照",       file: "data/annuli.json",             type: "age",  field: "updatedAt", warnHours: 26, failHours: 50,
    source: "annuli-update 01:00" },
  { key: "exercise",   label: "運動資料",           file: "data/exercise.json",           type: "age",  field: "updatedAt", warnHours: 8,  failHours: 30,
    source: "exercise-update（需 GARMIN_* Secrets）" },
  { key: "dailypick",  label: "每日來一股 分析順序", file: "data/dailypick/queue.json",  type: "age",  field: "updatedAt", warnHours: 30, failHours: 80,
    source: "dailypick-queue 16:47（週一至週五）" },
  // sync-channel.mjs 內容無變動時最多 20 小時才刷新 updatedAt（避免每輪都提交），每日兩輪 → 正常最舊約 24 小時（2026-12-15 放寬）
  { key: "youtube",    label: "YouTube 頻道快照",   file: "data/youtube.json",            type: "age",  field: "updatedAt", warnHours: 30, failHours: 54,
    source: "youtube-sync 06:23／18:23（需 YT_* Secrets）" },
];

/* Claude 排程任務（2026-11-11 盤點；cron 為台北時間）。
   check＝對應的 DATA_CHECKS key（AllenI3Aurora Agent 巡檢報告缺席時的退回判斷）。
   kind：produce＝產出素材、post＝社群發文（需 Allen 每次確認才會按發布）、mail＝信件摘要、agent＝巡檢代理本身。
   AllenI3Aurora Agent（Claude 排程）每個巡檢點把各任務的實際產出／圖卡文案／發文結果寫成
   Drive `AllenI3Aurora/ops/agent/status_latest.json`，監控代理讀入後以它為主要判斷依據。 */
export const CLAUDE_TASKS = [
  { id: "trig_015t1mPpSXjxpW9UvpexfaLs", name: "台股盤前速報",                 cron: "CRON_TZ=Asia/Taipei 0 6 * * 1-5",   check: "prebrief",   kind: "produce" },
  { id: "trig_01Dz4wx74V1MnnHGaheaXrj4", name: "盤前速報｜FB＋IG＋Threads 發文", cron: "CRON_TZ=Asia/Taipei 30 6 * * 1-5",  check: "",           kind: "post", manual: true },
  { id: "trig_01X7LmRceXNfnvqQ8kDzRdEK", name: "艾倫極光日報",                 cron: "CRON_TZ=Asia/Taipei 0 7 * * *",     check: "daily",      kind: "produce" },
  { id: "trig_01FA6QPzcKigbrH5zhzuGqJP", name: "Gmail 每日摘要",               cron: "CRON_TZ=Asia/Taipei 0 7 * * *",     check: "",           kind: "mail" },
  { id: "trig_01AhPQ5phpLMW8vyKVMnVhuj", name: "極光日報｜FB＋IG＋Threads 發文", cron: "CRON_TZ=Asia/Taipei 8 8 * * *",     check: "",           kind: "post", manual: true },
  { id: "trig_0134Mk14zpeYqRZmF81d3hCS", name: "台股熱力圖（上市／上櫃）",      cron: "CRON_TZ=Asia/Taipei 0 18 * * 1-5",  check: "heatmap",    kind: "produce" },
  { id: "trig_01KeuuacckZZsdd8UgCpd3dk", name: "熱力圖｜FB＋IG＋Threads 發文",   cron: "CRON_TZ=Asia/Taipei 56 19 * * 1-5", check: "",           kind: "post", manual: true },
  { id: "trig_015VuRq61T3jNPWYmmg64RCZ", name: "台股選股雷達 TOP 10",           cron: "CRON_TZ=Asia/Taipei 30 21 * * 1-5", check: "stockradar", kind: "produce" },
  { id: "trig_018cCAAwpSA8wce1uVfd3PH2", name: "選股雷達｜FB＋IG＋Threads 發文", cron: "CRON_TZ=Asia/Taipei 0 23 * * 1-5",  check: "",           kind: "post", manual: true },
  // 不定時（cron 空字串）：Allen 帶股票代號手動觸發；產出推 content 分支 content/stock-<代號>/<YYYYMMDD>/ → PilotOne 審核
  { id: "trig_014UpfHCuU1p27Fg6aEE1LbE", name: "個股交易診斷｜PilotOne 送審",   cron: "",                                  check: "",           kind: "produce", onDemand: true },
  // 常看 YouTube 重點筆記：2026-12-07 筆記與送審改由 GitHub Actions ytnotes.yml 處理（下載轉錄仍在 Mac mini），原 Claude 排程 trig_01FQDvHmuqhvUm1MbFNNq2D9 已停用
  // 常聽 Podcast 重點筆記：2026-11-24 改由 GitHub Actions podnotes.yml 處理（排程監控自動解析其 cron），原 Claude 排程 trig_01BHPcUndhA9rdPUWyxAELGW 已停用
  // 2026-11-24：極光日報・每日來一股（依 data/dailypick/queue.json 順序取下一檔 → StockAdvisor 12 面向評分＋莫蘭迪金圖卡＋三平台文案；分析完追加 data/dailypick/history.json）
  //   2026-11-25：改為綁定 Mac mini 的 Claude 排程 trig_015VCDQcyY63P2AixT6a4St8（台北交易日 17:41，排在 16:47／17:23 清單更新之後；
  //   執行時需 Mac mini 開機、Claude 桌面版與 Chrome 開著，才能用 Claude in Chrome 抓公開資訊觀測站等官方資料）。
  //   舊 trigger（trig_01AvzcAubP2YPje9PTMJ7JEA／trig_01VC1abuTATbeq5ZtLdr8i9y／trig_014g7ZgDMTzq5LY75tV9V7KG）一律停用、不可補跑。
  //   2026-12-09：排程移入 Claude 專案後換新 ID（舊 trig_015VCDQcyY63P2AixT6a4St8、trig_01P1b5rjdgbrTVauwgcGTAnn 顯示 moved_to_project、已停用），
  //   改為每天 17:41 分析（不限交易日）＋18:49 PilotOne 送審包，兩者都綁定 Mac mini；推送由 Mac mini launchd official.allen.dailypick-sync 處理。
  { id: "trig_01JMUAXono7JQPPdog2D9byy", name: "極光日報・每日來一股",              cron: "CRON_TZ=Asia/Taipei 41 17 * * *",   check: "",           kind: "produce" },
  { id: "trig_01Ry179YweYhjcFnzmriGQao", name: "每日來一股｜PilotOne 送審",         cron: "CRON_TZ=Asia/Taipei 49 18 * * *",   check: "",           kind: "post", manual: true },
  // 艾倫極光週報（2026-12-02；2026-12-05 起改週日，排程移入 Claude 專案後換新 ID，舊 trig_01Fc8rbze7tsazyhjvcGASYq 已停用）：每週日 07:49 彙整上週日～週六日報 → Drive newsletter/week/<YYYYMMDD>/pilotone/（主題 weekly），綁定 Mac mini；SOP docs/WEEKLY_SOP.md
  { id: "trig_01DiRv3Jj3J2Zamjj8PnnkeU", name: "艾倫極光週報｜PilotOne 送審",   cron: "CRON_TZ=Asia/Taipei 49 7 * * 0",   check: "",           kind: "post", manual: true },
  // 艾倫極光月報（2026-12-04）：每月 1 日 06:43 彙整上個月日報／午報／週報 → Drive newsletter/month/<YYYYMMDD>/pilotone/（主題 monthly），綁定 Mac mini；SOP docs/MONTHLY_SOP.md
  { id: "trig_012qZZqVetoHf1VkfnkiWmdR", name: "艾倫極光月報｜PilotOne 送審",   cron: "CRON_TZ=Asia/Taipei 43 6 1 * *",   check: "",           kind: "post", manual: true },
  { id: "aurora-agent", tid: "trig_014J2SYkJeqeJ8S2QvSM4WAH", name: "AllenI3Aurora Agent 巡檢",      cron: "CRON_TZ=Asia/Taipei 41 7,9,19,21,23 * * *", check: "", kind: "agent", agent: true },
];

/* Mac mini → Google Drive 同步（2026-12-29）：ytnotes.py 由 launchd 每 15 分鐘執行一次，每次都覆寫 progress.json，
   所以雲端看到的 updatedAt 停住＝Google Drive 電腦版停止上傳、Mac mini 離線／睡眠，或 launchd 沒在跑。
   2026-12-25 14:23 起停擺 4 天沒有告警：ytnotes.yml 讀到「0 支草稿」仍算成功。此檢查只在監控代理讀得到 Drive 時出現。 */
export const MACMINI = {
  key: "macmini", label: "Mac mini 雲端硬碟同步", drivePath: ["notes", "youtube", "_engine", "progress.json"],
  warnHours: 2, failHours: 6, file: "Drive notes/youtube/_engine/progress.json",
  source: "Mac mini 每 15 分鐘回報（常看 YouTube 筆記、日報、午報、熱力圖等都靠這台上傳）",
  steps: ["在 Mac mini 看選單列的 Google Drive 圖示：沒開就打開，暫停就按繼續，要求登入就登入",
    "確認 Mac mini 沒有睡眠、已登入使用者帳號",
    "Drive 正常 20 分鐘後仍沒回報，在終端機執行 launchctl kickstart -k gui/$(id -u)/official.allen.ytnotes"],
};

/* AllenI3Aurora Agent 巡檢報告（Drive 檔案；監控代理以 GDRIVE_SERVICE_ACCOUNT 唯讀讀取）
   報告超過 warnHours 未更新 → 注意；超過 failHours → 異常（代理本身可能停擺）。 */
export const AGENT_REPORT = { driveName: "status_latest.json", driveFolder: "AllenI3Aurora/ops/agent", warnHours: 11, failHours: 26 };
