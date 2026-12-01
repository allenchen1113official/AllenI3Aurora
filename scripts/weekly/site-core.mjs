/* =====================================================================
   艾倫極光週報 — 前台資料純邏輯（update-weekly.mjs 與測試共用）

   來源：content 分支 content/weekly/<YYYYMMDD>/manifest.json 的 `site` 區塊
   （scripts/weekly/make_weekly.py 產出；資料夾日期＝PilotOne 送審日，補發時晚於期別日）。
   輸出 data/weekly.json：{ latest, history[], archive[] }
     latest／history 每筆＝一期完整內容（依期別 runDate 新到舊）；
     archive＝「歷期彙整」週報分頁用的卡片（kind「週報」，點擊開 weekly.html?wk=）。
   同一期（runDate）出現在多個資料夾時取資料夾日期最新者（重產／補發）。
   ===================================================================== */
export const CONTENT_ROOT = "content/weekly";
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
const WD = "日一二三四五六";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const isHttp = (u) => /^https?:\/\//i.test(String(u || ""));
const NAME = /^[A-Za-z0-9._-]+\.(png|jpe?g)$/i;

export function cardUrls(tree, folder, names, repo, ref = "content") {
  const dir = `${CONTENT_ROOT}/${folder}/`;
  const url = (rel) => `https://raw.githubusercontent.com/${repo}/${ref}/${dir}${rel.split("/").map(encodeURIComponent).join("/")}`;
  const out = [];
  for (const n of names || []) {
    if (!NAME.test(String(n))) continue;
    const jpg = "_publish/" + String(n).replace(/\.(png|jpe?g)$/i, ".jpg");   // ingest 轉好的 JPEG 優先（檔案較小）
    if (tree.includes(dir + jpg)) out.push(url(jpg));
    else if (tree.includes(dir + n)) out.push(url(n));
  }
  return out;
}

/* 一份 manifest → 一期（格式不符回 null；欄位全部清洗、網址限 http(s)） */
export function issueFrom(manifest, folder, tree, repo) {
  const s = manifest && manifest.site;
  if (!s || !/^\d{8}$/.test(String(s.runDate || "")) || !Number.isInteger(s.no) || s.no < 1) return null;
  const news = (Array.isArray(s.news) ? s.news : []).slice(0, 3).map((n) => ({
    title: str(n.title, 80), why: str(n.why, 200), cause: str(n.cause, 140), date: str(n.date, 10),
    sourceName: str(n.sourceName, 40), source: isHttp(n.source) ? String(n.source).trim() : "",
  })).filter((n) => n.title);
  const insights = (Array.isArray(s.insights) ? s.insights : []).slice(0, 2).map((i) => ({
    title: str(i.title, 60), think: str(i.think, 220), opportunity: str(i.opportunity, 220), advice: str(i.advice, 220),
  })).filter((i) => i.title);
  const a = s.action || {};
  if (news.length !== 3 || insights.length !== 2 || !str(a.title)) return null;
  const y = String(s.runDate);
  const d = new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)));
  const cards = cardUrls(tree, folder, s.cards, repo);
  const fbCard = cardUrls(tree, folder, [s.fbCard], repo)[0] || "";
  return {
    no: s.no, runDate: y, date: `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`,
    dateLabel: `${y.slice(0, 4)}/${y.slice(4, 6)}/${y.slice(6, 8)}（${WD[d.getUTCDay()]}）`,
    theme: str(s.theme, 12), headline: str(s.headline, 80), range: str(s.range, 40), rangeShort: str(s.rangeShort, 20),
    news, insights,
    action: { title: str(a.title, 60), goal: str(a.goal, 120), steps: (Array.isArray(a.steps) ? a.steps : []).slice(0, 3).map((x) => str(x, 100)).filter(Boolean),
              owner: str(a.owner, 40), when: str(a.when, 40), metric: str(a.metric, 100), review: str(a.review, 160) },
    hashtags: (Array.isArray(s.hashtags) ? s.hashtags : []).map((t) => str(t, 30)).filter((t) => /^#\S+$/.test(t)).slice(0, 12),
    cards, fbCard, folder,
  };
}

export function archiveCard(it) {
  return {
    no: `weekly-${it.runDate}`, kind: "週報", date: it.date, tone: "insight",
    title: `艾倫極光週報 第 ${it.no} 週｜${it.headline}`, subtitle: `本週主題：${it.theme}・${it.rangeShort} 日報精選`,
    cover: it.fbCard || it.cards[0] || SITE + "assets/rabbit-reading.jpeg", author: "Allen Chen 主編", readMinutes: 4, items: 3,
    summary: `看新聞 → 想問題 → 找機會 → 提建言 → 做行動：${it.news.map((n) => n.title).join("；")}。行動方案：${it.action.title}`,
    link: `${SITE}weekly.html?wk=${it.runDate}`,
  };
}

/* manifests：[{ folder:"YYYYMMDD", manifest }]；prev＝既有 data/weekly.json（content 分支讀不到某期時保留） */
export function buildWeekly({ manifests, tree, repo, prev }) {
  const byRun = new Map();
  for (const it of (prev && Array.isArray(prev.history) ? prev.history : [])) if (it && it.runDate) byRun.set(it.runDate, it);
  for (const { folder, manifest } of [...manifests].sort((a, b) => a.folder.localeCompare(b.folder))) {
    const it = issueFrom(manifest, folder, tree, repo);
    if (!it) continue;
    const old = byRun.get(it.runDate);
    if (old && old.folder === it.folder && (old.cards || []).length && !it.cards.length) it.cards = old.cards;   // 圖卡暫時讀不到時保留
    byRun.set(it.runDate, it);
  }
  const history = [...byRun.values()].sort((a, b) => b.runDate.localeCompare(a.runDate));
  if (!history.length) return null;
  return { updatedAt: new Date().toISOString(), count: history.length, latest: history[0], history, archive: history.map(archiveCard) };
}
