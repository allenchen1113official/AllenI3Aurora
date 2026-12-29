/* 選股雷達當日 HTML 報表 → TOP10 明細（純函式，供 update-focus.mjs 與測試共用）。 */

/** 表頭 → 欄位索引；五項訊號與名稱、漲跌幅都找得到且不重複才採用，否則回 null（交回舊版型判斷）。 */
function headerColumns(heads) {
  const at = (re) => heads.findIndex((h) => re.test(h));
  const col = { name: at(/股票名稱|^名稱/), pct: at(/漲跌幅/), gc: at(/黃金交叉|^KD/), ma: at(/均線/), om: at(/營益率/), rev: at(/營收年增/), eps: at(/EPS\s*年增/i) };
  const idx = Object.values(col);
  return idx.every((i) => i >= 0) && new Set(idx).size === idx.length ? { ...col, count: heads.length } : null;
}

/** 報表訊號與當日文案互相核對：同一批十檔、文案列出的訊號較多時補上（報表改版漏欄的保險）。 */
export function reconcileSignals(rows, captionRows) {
  const total = (l) => l.reduce((a, r) => a + r.signals.length, 0);
  if (captionRows.length !== 10 || rows.length !== 10 || total(captionRows) <= total(rows)) return rows;
  const by = new Map(captionRows.map((r) => [r.code, r]));
  if (!rows.every((r) => by.has(r.code))) return rows;
  return rows.map((r) => ({ ...r, signals: by.get(r.code).signals }));
}

/* 自選股雷達當日完整 HTML 報表（StockRadar_TOP_YYYY-MM-DD.html）解析 TOP10 明細，
   供 data/stockradar.json 前台頁面條列顯示個股與五項訊號（gc/ma/om/rev/eps）。
   報表版型會隨產出批次不同而變動，故同時支援兩種版型並自動判別，解析不出足夠
   列數時回傳空陣列（呼叫端會保留原有 top10 不覆蓋）：
   (A) 分欄版：每列約 18+ 個 <td>，五項訊號各自獨立成欄（儲存格內容以「是／否」開頭）。
   (B) 標籤版：每列約 10~12 個 <td>，KD／均線／營益率等訊號以「標籤：是／否」形式
       集中於少數儲存格（如「營益率>10%：4/4 是」「黃金交叉：否」）。 */
export function parseStockradarTop10(html) {
  const stripTags = (s) => String(s)
    .replace(/<[^>]*>/g, " ")
    .replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim();
  const startsYes = (s) => String(s).trim().charAt(0) === "是";
  const shortName = (cell) => {
    // 先去除市場別標記（上市／上櫃／上市櫃／興櫃），避免併入股名（如「聯茂 上市」）。
    const s = String(cell).replace(/[\s（(]*(上市櫃|上市|上櫃|興櫃)[\s）)]*/g, " ").trim();
    const paren = s.match(/[（(]([^）)]{1,12})[）)]\s*$/) || s.match(/[（(]([^）)]{1,12})[）)]/);
    if (paren) return paren[1];
    return s.replace(/(股份有限公司|股份|有限公司|控股).*$/, "").trim();
  };
  const changeOf = (cell) => {
    const pv = String(cell).match(/([-+]?\d+(?:\.\d+)?)\s*%/);
    const neg = /▼/.test(cell) || (pv && pv[1].startsWith("-"));
    return { changePct: pv ? (neg ? "-" : "+") + pv[1].replace(/^[-+]/, "") + "%" : "", up: !neg };
  };
  const rows = [];
  let col = null; // 版型 C：由表頭取得各訊號欄位索引
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(html))) {
    const heads = [...m[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((h) => stripTags(h[1]));
    if (heads.length) { col = headerColumns(heads); continue; }
    const cells = [];
    const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let c;
    while ((c = cellRe.exec(m[1]))) cells.push(stripTags(c[1]));
    if (cells.length < 6) continue;                     // 表頭（<th>）或不完整列
    // 代碼與其欄位索引：含 TPE/TWSE 等前綴或純數字代碼的儲存格。
    const codeIdx = cells.findIndex((x) => /(?:TPE|TWSE|TWO|TPO|OTC)[：:]?\s*\d{4,6}/.test(x) || /^\s*\d{4,6}\s*$/.test(x));
    const codeCell = codeIdx >= 0 ? cells[codeIdx] : (cells[2] || cells[1] || "");
    const codeMatch = String(codeCell).match(/(\d{4,6})/);
    if (!codeMatch) continue;
    let name, changePct, up, signals = [];
    // 單一訊號儲存格是否「達標」：以「是」開頭為真；「否／資料不足／無資料／N/A」為否；
    // 否則看 x/4 達標季數（≥3 為達標）。
    const cellMet = (s) => {
      s = String(s).trim();
      if (s.charAt(0) === "是") return true;
      if (s.charAt(0) === "否" || /資料不足|無資料|N\/?A/i.test(s)) return false;
      const cnt = s.match(/([0-4])\s*\/\s*4/);
      return cnt ? Number(cnt[1]) >= 3 : false;
    };
    if (col && cells.length === col.count) {
      // 版型 C（2026-12-28 起）：訊號各自成欄、黃金交叉併在 KD 欄；依表頭名稱對欄位，不猜位置。
      name = shortName(cells[col.name]);
      ({ changePct, up } = changeOf(cells[col.pct]));
      if (/黃金交叉[：:]\s*是/.test(cells[col.gc]) || /^\s*是/.test(cells[col.gc])) signals.push("gc");
      for (const k of ["ma", "om", "rev", "eps"]) if (cellMet(cells[col[k]])) signals.push(k);
    } else if (cells.length >= 15) {
      // 版型 A：分欄（每項訊號各自成欄）。前段欄數會因是否含「日期」欄而不同，故一律
      // 以「自右往左」定位訊號欄：倒數 1=短評、2=EPS年增、3=營收年增、4=營益率、
      // 5=均線多頭、6=散戶、7=大戶、8=KD黃金交叉。名稱取代碼欄的下一欄。
      const L = cells.length;
      name = shortName(cells[codeIdx >= 0 ? codeIdx + 1 : 3]);
      const pctCell = cells.find((x) => /[▲▼]/.test(x)) || cells[codeIdx >= 0 ? codeIdx + 4 : 6] || "";
      ({ changePct, up } = changeOf(pctCell));
      if (cellMet(cells[L - 8])) signals.push("gc");
      if (cellMet(cells[L - 5])) signals.push("ma");
      if (cellMet(cells[L - 4])) signals.push("om");
      if (cellMet(cells[L - 3])) signals.push("rev");
      if (cellMet(cells[L - 2])) signals.push("eps");
    } else {
      // 版型 B：標籤（少數儲存格集中呈現，以「標籤：是/否」或「x/4」表示）。
      const nameCell = cells.find((x) => /[（(][^）)]{1,12}[）)]/.test(x) && /[一-鿿]/.test(x) && !/[：:]/.test(x)) || cells[2] || "";
      name = shortName(nameCell);
      const pctCell = cells.find((x) => /[▲▼]/.test(x)) || cells.find((x) => /[-+]?\d+(?:\.\d+)?\s*%[）)]/.test(x)) || "";
      ({ changePct, up } = changeOf(pctCell));
      const rowText = cells.join(" ");
      const met = (label) => {
        const seg = (rowText.match(new RegExp(label + "[^\\n]{0,26}")) || [""])[0];
        const tail = seg.replace(new RegExp("^.*?" + label), "");
        const yn = tail.match(/(是|否)/);
        if (yn) return yn[1] === "是";
        const cnt = tail.match(/([0-4])\s*\/\s*4/);
        return cnt ? Number(cnt[1]) >= 3 : false;
      };
      const gseg = (rowText.match(/黃金交叉[^\n]{0,8}/) || [""])[0];
      if (/是/.test(gseg) && !/否/.test(gseg)) signals.push("gc");
      const maCell = cells.find((x) => /(半年線|半年|四線|多頭排列|均線)/.test(x));
      if ((maCell && (startsYes(maCell) || /多頭[^否]{0,8}是/.test(maCell) || /是[^否]{0,8}(月|季|均)/.test(maCell))) || met("均線多頭") || met("均線")) signals.push("ma");
      if (met("營益率")) signals.push("om");
      if (met("營收年增")) signals.push("rev");
      if (met("EPS年增") || met("EPS")) signals.push("eps");
    }
    rows.push({ code: codeMatch[1], name, changePct, up: !!up, signals });
    if (rows.length >= 10) break;
  }
  return rows;
}
