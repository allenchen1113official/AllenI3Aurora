/* =====================================================================
   aurora_social_posts 的本機快取與增量同步（後台三個面板共用：電子報、PilotOne 中控台、PilotOne 審核）
   為什麼：近 35 天約 400 筆、5.8 MB（2026-12-25 實測），原本每次開頁、切分頁、儲存、核准都整包重讀。
   做法：
     1. 貼文存在瀏覽器 IndexedDB，開頁先畫快取，再向 Firestore 只抓「上次同步後有異動」的幾筆。
     2. 第一次（或快取被清掉）才整窗讀取，且先回最新 60 筆讓畫面先出來，其餘接著補。
     3. 自己的寫入直接套用到快取（patch／put／remove），不必重讀。
   前提：任何寫 aurora_social_posts 且要讓後台看到的程式都要更新 updatedAt（ISO 字串）；
        例外是成效（stats），另以 stats.updatedAt 增量抓。
   快取可能落後於伺服器：核准等寫入一律經 guardedUpdate（transaction 內比對 updatedAt），不可直接 update。
   測試：node --test scripts/social/social-store.test.mjs
   ===================================================================== */
(function (root) {
  const OVERLAP_MS = 15 * 60000;          // 往前重疊，涵蓋時鐘誤差與「先取時間、後寫入」
  const RECONCILE_MS = 3 * 86400000;      // 每 3 天整窗核對一次，清掉在別台裝置刪除的貼文
  const STATS_RUN_MS = 3600000;           // 同一輪成效同步寫入的時間範圍
  const FIRST_PAGE = 60;
  const iso = (t) => new Date(t).toISOString();

  /* Firestore update 的欄位路徑（"fb.state"）套到一般物件，不改動原物件 */
  function applyPatch(row, upd) {
    const out = Object.assign({}, row);
    for (const [k, v] of Object.entries(upd)) {
      const path = k.split(".");
      let o = out;
      for (let i = 0; i < path.length - 1; i++) {
        const cur = o[path[i]];
        o[path[i]] = cur && typeof cur === "object" && !Array.isArray(cur) ? Object.assign({}, cur) : {};
        o = o[path[i]];
      }
      o[path[path.length - 1]] = v;
    }
    return out;
  }

  /* IndexedDB：posts（id → 貼文）、meta（同步進度）；任何錯誤都當作沒有快取，不影響後台使用 */
  function idbCache(name) {
    let opening = null;
    const open = () => opening || (opening = new Promise((res, rej) => {
      const q = root.indexedDB.open(name, 1);
      q.onupgradeneeded = () => { q.result.createObjectStore("posts", { keyPath: "id" }); q.result.createObjectStore("meta"); };
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
      q.onblocked = () => rej(new Error("IndexedDB blocked"));
    }));
    const tx = async (mode, fn) => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction(["posts", "meta"], mode);
        const out = fn(t.objectStore("posts"), t.objectStore("meta"));
        t.oncomplete = () => res(out);
        t.onerror = t.onabort = () => rej(t.error);
      });
    };
    return {
      async load() {
        const r = await tx("readonly", (p, m) => ({ rows: p.getAll(), meta: m.get("sync") }));
        return { rows: r.rows.result || [], meta: r.meta.result || null };
      },
      save({ puts, dels, meta }) {
        return tx("readwrite", (p, m) => { for (const r of puts) p.put(r); for (const id of dels) p.delete(id); if (meta) m.put(meta, "sync"); });
      },
      clear() { return tx("readwrite", (p, m) => { p.clear(); m.clear(); }); },
    };
  }

  function createSocialStore({ getCollection, runTransaction, cache, now = () => Date.now(), timeoutMs = 45000 }) {
    const rows = new Map();
    let meta = null;            // { uid, since（""＝全部）, cursor, fullAt, statsCursor, statsDone }
    let hydrated = null, uid = null, epoch = 0;
    const inflight = new Map(); // since 範圍 → 進行中的同步
    const touched = new Map();  // id → 本機寫入的序號；較早開始的查詢結果不可蓋回去
    let seq = 0;
    const subs = new Set();
    const emit = () => { for (const f of [...subs]) f(); };
    const persist = (puts, dels) => { if (cache) Promise.resolve(cache.save({ puts, dels, meta })).catch(() => {}); };
    const later = (p) => {
      let t;
      return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error("連線逾時，請確認網路後按「重新整理」"), { code: "timeout" })), timeoutMs); })]).finally(() => clearTimeout(t));
    };
    const fetchQ = (q) => later(q.get({ source: "server" })); // 離線時要明確失敗，不可把 SDK 的空結果當成「沒有貼文」

    async function hydrate(user) {
      if (uid !== user) { rows.clear(); touched.clear(); inflight.clear(); meta = null; hydrated = null; uid = user; epoch++; }
      if (!hydrated) hydrated = (async () => {
        if (!cache) return;
        const e = epoch;
        try {
          const c = await cache.load();
          if (e !== epoch) return;
          if (c.meta && c.meta.uid === user) { meta = c.meta; for (const r of c.rows) if (!rows.has(r.id)) rows.set(r.id, r); }
          else if (c.rows.length) await cache.clear();
        } catch (ex) { /* 沒有快取就整窗讀 */ }
      })();
      return hydrated;
    }

    /* 合併伺服器文件；startSeq 之後本機寫過的那幾筆保留本機版本 */
    function merge(docs, startSeq) {
      const puts = [];
      for (const d of docs) {
        if ((touched.get(d.id) || 0) > startSeq) continue;
        const r = Object.assign({ id: d.id }, d.data());
        rows.set(d.id, r); puts.push(r);
      }
      return puts;
    }
    const drop = (ids) => { for (const id of ids) rows.delete(id); return ids; };
    const maxOf = (docs, pick, base) => docs.reduce((m, d) => { const v = String(pick(d.data()) || ""); return v > m ? v : m; }, base || "");
    const updatedOf = (x) => x.updatedAt;
    const statsOf = (x) => x.stats && x.stats.updatedAt;

    async function fullSync(since, e) {
      const col = getCollection(), start = seq, t0 = now();
      const pendingP = fetchQ(col.where("queueState", "==", "pending"));
      pendingP.catch(() => {}); // 錯誤在下方 await 時處理
      const scoped = since ? col.where("updatedAt", ">=", since) : col;
      const seen = new Set(), all = [];
      const take = (docs) => { for (const d of docs) { seen.add(d.id); all.push(d); } return merge(docs, start); };
      let first = null, rest;
      if (since) {
        const q = scoped.orderBy("updatedAt", "desc");
        [first] = await Promise.all([fetchQ(q.limit(FIRST_PAGE)), pendingP]);
        if (e !== epoch) return;
        if (!meta && first.docs.length === FIRST_PAGE) { take(first.docs); emit(); }
        rest = first.docs.length === FIRST_PAGE ? (await fetchQ(q.startAfter(first.docs[FIRST_PAGE - 1]))).docs : [];
      } else rest = (await fetchQ(scoped)).docs; // 不用 orderBy：缺 updatedAt 的舊文件也要讀到
      const pending = (await pendingP).docs;
      if (e !== epoch) return;
      const puts = take([...(first ? first.docs : []), ...rest, ...pending]);
      const dels = drop([...rows.values()].filter((r) => !seen.has(r.id) && (touched.get(r.id) || 0) <= start
        && (!since || r.queueState === "pending" || String(r.updatedAt || "") >= since)).map((r) => r.id));
      const cap = iso(t0);
      const top = maxOf(all, updatedOf, "");
      const keepSince = meta && meta.since <= since ? meta.since : since; // 只核對近窗時，保留原本更廣的涵蓋範圍
      meta = { uid, since: keepSince, cursor: top && top < cap ? top : cap, fullAt: t0, statsCursor: maxOf(all, statsOf, meta && meta.statsCursor), statsDone: (meta && meta.statsDone) || "" };
      persist(puts, dels);
    }

    async function deltaSync(e) {
      const col = getCollection(), start = seq, cap = iso(now());
      const from = iso(Date.parse(meta.cursor) - OVERLAP_MS);
      const [changed, pending] = await Promise.all([fetchQ(col.where("updatedAt", ">=", from)), fetchQ(col.where("queueState", "==", "pending"))]);
      if (e !== epoch) return;
      const seen = new Set([...changed.docs, ...pending.docs].map((d) => d.id));
      const puts = merge([...changed.docs, ...pending.docs], start);
      // 快取是排程中、伺服器兩個查詢都沒有 → 已在別處刪除；重疊區間內消失的同理
      const dels = drop([...rows.values()].filter((r) => !seen.has(r.id) && (touched.get(r.id) || 0) <= start
        && (r.queueState === "pending" || String(r.updatedAt || "") >= from)).map((r) => r.id));
      const top = maxOf(changed.docs, updatedOf, meta.cursor);
      meta = Object.assign({}, meta, { cursor: top < cap ? top : cap });
      persist(puts, dels);
    }


    const wantSince = ({ days, all }) => (all ? "" : iso(now() - days * 86400000));
    const covers = (since) => !!meta && meta.since <= since;

    return {
      applyPatch,
      subscribe(f) { subs.add(f); return () => subs.delete(f); },
      /* 目前快取裡符合範圍的貼文；還沒有任何資料時回傳 null */
      peek({ days, all = false }) {
        if (!meta && !rows.size) return null;
        const since = wantSince({ days, all });
        return [...rows.values()].filter((r) => !since || r.queueState === "pending" || String(r.updatedAt || "") >= since);
      },
      get: (id) => rows.get(id) || null,
      covers: (opt) => covers(wantSince(opt)),
      hydrate,
      /* 同步到最新；同範圍進行中的同步會共用。失敗時丟出錯誤，快取內容不變 */
      async sync({ user, days, all = false }) {
        await hydrate(user);
        const key = all ? "all" : "d" + days;
        if (inflight.has(key)) return inflight.get(key);
        const e = epoch;
        const p = (async () => {
          const since = wantSince({ days, all });
          const due = meta && now() - meta.fullAt > RECONCILE_MS;
          if (!covers(since)) await fullSync(since, e);
          else if (due) { await deltaSync(e); emit(); await fullSync(since || iso(now() - 35 * 86400000), e); }
          else await deltaSync(e);
          if (e === epoch) emit();
        })().finally(() => { if (inflight.get(key) === p) inflight.delete(key); });
        inflight.set(key, p);
        return p;
      },
      /* 成效：sync-insights.mjs 每日寫 stats 但不動 updatedAt，完成後把時間寫在 aurora_social_meta/insights。
         doneAt＝該時間；每一輪只抓一次（約 300 筆，請在背景呼叫，不要擋畫面）。 */
      async syncStats(doneAt) {
        if (!meta || !doneAt || (meta.statsDone || "") >= doneAt) return;
        const e = epoch, start = seq, cur = meta.statsCursor || iso(Date.parse(doneAt) - 86400000);
        let docs = [];
        if (iso(meta.fullAt) <= doneAt) { // 整窗讀取晚於這一輪的話，成效已經是新的
          const sameRun = Date.parse(doneAt) - Date.parse(cur) < STATS_RUN_MS; // 上次讀在同步途中：同一時間戳的其餘幾筆也要抓
          docs = (await fetchQ(getCollection().where("stats.updatedAt", sameRun ? ">=" : ">", cur))).docs;
          if (e !== epoch || !meta) return;
        }
        const puts = merge(docs, start);
        meta = Object.assign({}, meta, { statsCursor: maxOf(docs, statsOf, cur), statsDone: doneAt });
        persist(puts, []);
        if (puts.length) emit();
      },
      /* 自己寫入成功後套用到快取 */
      put(id, doc) { const r = Object.assign({}, doc, { id }); touched.set(id, ++seq); rows.set(id, r); persist([r], []); emit(); },
      patch(id, upd) { const old = rows.get(id); if (old) this.put(id, applyPatch(old, upd)); },
      remove(id) { touched.set(id, ++seq); rows.delete(id); persist([], [id]); emit(); },
      /* 重讀一筆（1 讀）；已刪除回傳 null */
      async refreshOne(id) {
        const start = seq, e = epoch;
        const d = await later(getCollection().doc(id).get({ source: "server" }));
        if (e !== epoch) return null;
        if (!d.exists) { if ((touched.get(id) || 0) <= start) this.remove(id); return null; }
        const puts = merge([d], start);
        if (puts.length) { persist(puts, []); emit(); }
        return rows.get(id) || null;
      },
      /* 寫入前在 transaction 內確認伺服器版本仍是畫面上那一版（updatedAt 相同），避免用舊快取重複核准或蓋掉新內容。
         make 可為 update 內容或 (最新文件) => update 內容／略過原因字串。回傳略過原因或空字串。 */
      async guardedUpdate(id, base, make) {
        const ref = getCollection().doc(id);
        const res = await runTransaction(async (tx) => {
          const s = await tx.get(ref);
          if (!s.exists) return { gone: true };
          const d = Object.assign({ id }, s.data());
          if (String(d.updatedAt || "") !== String(base || "")) return { stale: true };
          const upd = typeof make === "function" ? make(d) : make;
          if (typeof upd === "string") return { why: upd };
          if (upd === null) tx.delete(ref); else tx.update(ref, upd);
          return { upd, d };
        });
        if (res.gone) { this.remove(id); throw Object.assign(new Error("這則貼文已在別處刪除。"), { code: "stale" }); }
        if (res.stale) { await this.refreshOne(id).catch(() => {}); throw Object.assign(new Error("這則貼文剛剛在別處更新過，為避免覆蓋或重複發布，這次沒有寫入；請重新開啟這則貼文確認後再操作。"), { code: "stale" }); }
        if (res.why) return res.why;
        if (res.upd === null) this.remove(id); else this.put(id, applyPatch(res.d, res.upd));
        return "";
      },
      async clear() { rows.clear(); touched.clear(); inflight.clear(); meta = null; hydrated = null; uid = null; epoch++; if (cache) await Promise.resolve(cache.clear()).catch(() => {}); },
    };
  }

  root.AuroraSocialStore = { createSocialStore, idbCache, applyPatch, OVERLAP_MS, RECONCILE_MS };
})(typeof window !== "undefined" ? window : globalThis);
