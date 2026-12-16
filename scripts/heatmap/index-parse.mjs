/* =====================================================================
   熱力圖社群文案 → 指數數字（純邏輯）——2026-12-16
   update-focus.mjs 換日時用它從 Drive 的 SocialPost_Listed／OTC 文案取出
   加權指數／櫃買指數的收盤、漲跌點數與漲跌幅，寫進 data/heatmap.json。
   取不到就回 null（前台該卡自動隱藏），不沿用前一日或範例值。
   ===================================================================== */

const num = (s) => String(s || "").replace(/[,，\s]/g, "");
const fmt = (n, dp = 2) => Number(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });

/* 在 text 中找「<keyword>…收（盤）X 點」，再往後 80 字內找漲跌點數與 (%)。
   minInt：收盤值整數位下限（加權 ≥ 5000、櫃買 ≥ 50），用來排除「重挫逾1,200點」這類點數。 */
function parseIndex(text, keywords, { minInt, maxInt }) {
  const t = String(text || "").replace(/\r/g, "").replace(/−/g, "-");
  for (const kw of keywords) {
    let from = 0;
    for (;;) {
      const k = t.indexOf(kw, from);
      if (k < 0) break;
      from = k + kw.length;
      const win = t.slice(k, k + 160);
      const re = /(?:收(?:盤)?(?:在|於|至)?|報)\s*([\d,]+(?:\.\d+)?)\s*點?/g;
      let m;
      while ((m = re.exec(win))) {
        const v = Number(num(m[1]));
        if (!(v >= minInt && v <= maxInt)) continue;
        if (/^\s*元/.test(win.slice(m.index + m[0].length))) continue; // 「收2,370元」是個股股價
        const tail = win.slice(m.index + m[0].length, m.index + m[0].length + 40);
        const pre = win.slice(kw.length, m.index);
        const PCT = /(漲幅|跌幅|上漲|下跌|大漲|大跌|重挫|收漲|收跌|收挫|漲|跌|挫|[（(])\s*(?:約|近|達)?\s*([+-]?\d+(?:\.\d+)?)\s*%/;
        const pm = PCT.exec(tail) || PCT.exec(pre);
        const cm = /(上漲|下跌|大漲|大跌|重挫|收漲|收跌|漲|跌|挫)\s*([\d,]+(?:\.\d+)?)\s*點/.exec(tail);
        const neg = (w) => /[跌挫]/.test(w);
        let pct = null, up = null;
        if (pm) {
          const raw = pm[2];
          pct = Math.abs(Number(raw));
          up = /^-/.test(raw) ? false : /^\+/.test(raw) ? true : neg(pm[1]) ? false : cm ? !neg(cm[1]) : true;
          if (pct > 10.5) { pct = null; up = null; }          // 台股指數單日漲跌幅上限 10%：超過就是抓到個股
        }
        let chg = cm ? Number(num(cm[2])) : null;
        if (cm && up == null) up = !neg(cm[1]);
        if (cm && pct != null && up !== !neg(cm[1])) chg = null; // 點數與漲跌幅方向矛盾 → 不採點數
        if (chg != null && pct != null) {
          const implied = (chg / (v - (up ? chg : -chg))) * 100;
          if (Math.abs(implied - pct) > 0.3) chg = null;       // 點數與漲跌幅對不起來 → 不採點數
        }
        if (up == null) continue; // 沒有漲跌資訊不採用
        return {
          index: fmt(v, 2),
          change: chg != null ? (up ? "+" : "-") + fmt(chg, 2) : "",
          changePct: pct != null ? (up ? "+" : "-") + pct.toFixed(2) + "%" : "",
          up,
        };
      }
    }
  }
  return null;
}

export const parseTaiex = (text) => parseIndex(text, ["加權指數", "加權", "台股"], { minInt: 5000, maxInt: 200000 });
export const parseTpex = (text) => parseIndex(text, ["櫃買指數", "櫃買", "OTC指數"], { minInt: 50, maxInt: 5000 });

/** 前台 note：依當日數字重組（取不到的指數不寫）。 */
export function buildNote(ymd, taiex, tpex) {
  const d = /^\d{8}$/.test(ymd) ? `${ymd.slice(0, 4)}/${ymd.slice(4, 6)}/${ymd.slice(6, 8)}` : ymd;
  const parts = [];
  if (taiex) parts.push(`加權指數收 ${taiex.index}（${taiex.changePct || taiex.change}）`);
  if (tpex) parts.push(`櫃買指數收 ${tpex.index}（${tpex.changePct || tpex.change}）`);
  return "上市／上櫃市值熱力圖，方塊大小約略反映市值比例（經壓縮處理以利閱讀）。" +
    (parts.length ? `${d} 收盤：${parts.join("，")}。` : "") +
    `熱力圖與個股漲跌幅由艾倫報報雲端流程（finance/heatmap/${ymd}）當日產出，資料僅供參考，不構成投資建議。`;
}
