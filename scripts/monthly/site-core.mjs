/* =====================================================================
   艾倫極光月報 — 前台資料純邏輯（update-monthly.mjs 與測試共用）

   來源：content 分支 content/monthly/<YYYYMMDD>/manifest.json 的 `site` 區塊
   （scripts/monthly/make_monthly.py 產出；資料夾日期＝PilotOne 送審日）。
   輸出 data/monthly.json：{ latest, history[], archive[] }
     latest／history 每筆＝一期完整內容（依月份 month 新到舊）；
     archive＝「歷期彙整」月報分頁用的卡片（kind「月報」，點擊開 monthly.html?m=）。
   同一期（month）出現在多個資料夾時取資料夾日期最新者（重產）。
   ===================================================================== */
export const CONTENT_ROOT = "content/monthly";
export const SITE = "https://allenchen1113official.github.io/AllenI3Aurora/";
const WD = "日一二三四五六";
const str = (v, max = 400) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const isHttp = (u) => /^https?:\/\//i.test(String(u || ""));
const NAME = /^[A-Za-z0-9._-]+\.(png|jpe?g)$/i;
const int = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
const arr = (v) => (Array.isArray(v) ? v : []);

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

const newsOf = (n) => ({ title: str(n.title, 80), date: str(n.date, 10), sourceName: str(n.sourceName, 40), source: isHttp(n.source) ? String(n.source).trim() : "" });

/* 一份 manifest → 一期（格式不符回 null；欄位全部清洗、網址限 http(s)） */
export function issueFrom(manifest, folder, tree, repo) {
  const s = manifest && manifest.site;
  if (!s || !/^\d{6}$/.test(String(s.month || "")) || !/^\d{8}$/.test(String(s.runDate || "")) || !Number.isInteger(s.no) || s.no < 1) return null;
  const trends = arr(s.trends).slice(0, 5).map((t) => ({
    theme: str(t.theme, 12), trend: str(t.trend, 100), point: str(t.point, 160),
    news: arr(t.news).slice(0, 2).map(newsOf).filter((n) => n.title),
  })).filter((t) => t.theme && t.trend);
  const i = s.insight || {}, a = s.action || {};
  const insight = { title: str(i.title, 60), think: str(i.think, 220), opportunity: str(i.opportunity, 220), advice: str(i.advice, 220) };
  if (!trends.length || !insight.title || !str(a.title) || !str(s.headline)) return null;
  const y = String(s.runDate), m = String(s.month);
  const d = new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)));
  const st = s.stats || {};
  return {
    no: s.no, month: m, label: str(s.label, 20) || `${m.slice(0, 4)} 年 ${+m.slice(4)} 月號`, runDate: y,
    date: `${y.slice(0, 4)}.${y.slice(4, 6)}.${y.slice(6, 8)}`,
    dateLabel: `${y.slice(0, 4)}/${y.slice(4, 6)}/${y.slice(6, 8)}（${WD[d.getUTCDay()]}）`,
    range: str(s.range, 20), headline: str(s.headline, 80),
    stats: { dailyDays: int(st.dailyDays), noonDays: int(st.noonDays), noonFrom: str(st.noonFrom, 8), items: int(st.items), weeklies: int(st.weeklies) },
    trends,
    weeklies: arr(s.weeklies).slice(0, 6).map((w) => ({
      no: int(w.no), runDate: /^\d{8}$/.test(String(w.runDate || "")) ? String(w.runDate) : "", theme: str(w.theme, 12), headline: str(w.headline, 80),
      insights: arr(w.insights).slice(0, 2).map((x) => str(x, 60)).filter(Boolean), action: str(w.action, 60), when: str(w.when, 40), review: str(w.review, 160),
    })).filter((w) => w.runDate && w.headline),
    weeklyNote: str(s.weeklyNote, 120),
    insight,
    action: { title: str(a.title, 60), goal: str(a.goal, 120), steps: arr(a.steps).slice(0, 3).map((x) => str(x, 100)).filter(Boolean),
              owner: str(a.owner, 40), when: str(a.when, 40), metric: str(a.metric, 100), review: str(a.review, 160) },
    watch: arr(s.watch).slice(0, 3).map((w) => ({ when: str(w.when, 24), what: str(w.what, 80), sourceName: str(w.sourceName, 40), source: isHttp(w.source) ? String(w.source).trim() : "" })).filter((w) => w.what),
    hashtags: arr(s.hashtags).map((t) => str(t, 30)).filter((t) => /^#\S+$/.test(t)).slice(0, 12),
    cards: cardUrls(tree, folder, s.cards, repo), fbCard: cardUrls(tree, folder, [s.fbCard], repo)[0] || "", folder,
  };
}

export function archiveCard(it) {
  return {
    no: `monthly-${it.month}`, kind: "月報", date: it.date, tone: "intelligence",
    title: `艾倫極光月報 ${it.label}｜${it.headline}`, subtitle: `${it.range} 日報、午報與週報彙整・${it.trends.length} 個月度趨勢`,
    cover: it.fbCard || it.cards[0] || SITE + "assets/rabbit-mountain.jpeg", author: "Allen Chen 主編", readMinutes: 6, items: it.trends.length,
    summary: `${it.trends.map((t) => `${t.theme}：${t.trend}`).join("；")}。月度啟發：${it.insight.title}。下月行動：${it.action.title}`,
    link: `${SITE}monthly.html?m=${it.month}`,
  };
}

/* manifests：[{ folder:"YYYYMMDD", manifest }]；prev＝既有 data/monthly.json（content 分支讀不到某期時保留） */
export function buildMonthly({ manifests, tree, repo, prev }) {
  const byMonth = new Map();
  for (const it of (prev && Array.isArray(prev.history) ? prev.history : [])) if (it && it.month) byMonth.set(it.month, it);
  for (const { folder, manifest } of [...manifests].sort((a, b) => a.folder.localeCompare(b.folder))) {
    const it = issueFrom(manifest, folder, tree, repo);
    if (!it) continue;
    const old = byMonth.get(it.month);
    if (old && old.folder === it.folder && (old.cards || []).length && !it.cards.length) { it.cards = old.cards; it.fbCard = it.fbCard || old.fbCard || ""; }   // 圖卡暫時讀不到時保留
    byMonth.set(it.month, it);
  }
  const history = [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month));
  if (!history.length) return null;
  return { updatedAt: new Date().toISOString(), count: history.length, latest: history[0], history, archive: history.map(archiveCard) };
}
