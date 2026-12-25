/* 後台貼文快取與增量同步（admin/social-store.js）：以記憶體版 Firestore 計算讀取筆數。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const g = {};
new Function("window", read("admin/social-store.js"))(g);
const { createSocialStore, applyPatch } = g.AuroraSocialStore;

const DAY = 86400000, T0 = Date.parse("2026-12-25T02:00:00Z");
const iso = (t) => new Date(t).toISOString();
const at = (o, path) => path.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);

function fakeDb(docs) {
  const data = new Map(docs.map((d) => [d.id, structuredClone(d)]));
  const st = { reads: 0, data, hold: null, fail: null };
  const snap = (id) => ({ id, exists: data.has(id), data: () => { const { id: _, ...r } = structuredClone(data.get(id)); return r; } });
  const query = (f) => ({
    where: (k, op, v) => query({ ...f, w: [...f.w, [k, op, v]] }),
    orderBy: (k) => query({ ...f, desc: k }),
    limit: (n) => query({ ...f, n }),
    startAfter: (d) => query({ ...f, after: d.id }),
    async get(opt) {
      assert.deepEqual(opt, { source: "server" });
      if (st.fail) throw st.fail;
      let r = [...data.values()].filter((d) => f.w.every(([k, op, v]) => { const x = at(d, k); return x !== undefined && (op === "==" ? x === v : op === ">" ? x > v : x >= v); }));
      if (f.desc) r.sort((a, b) => b[f.desc].localeCompare(a[f.desc]) || b.id.localeCompare(a.id));
      if (f.after) r = r.slice(r.findIndex((d) => d.id === f.after) + 1);
      if (f.n) r = r.slice(0, f.n);
      const out = r.map((d) => snap(d.id)).map((s) => { const v = s.data(); return { id: s.id, data: () => v }; });
      st.reads += Math.max(1, out.length);
      if (st.hold) await st.hold;
      return { docs: out };
    },
  });
  const ref = (id) => ({ id, async get() { st.reads++; return snap(id); } });
  st.col = { ...query({ w: [] }), doc: ref };
  st.tx = async (fn) => fn({ get: (r) => r.get(), update: (r, u) => data.set(r.id, applyPatch(data.get(r.id), u)), delete: (r) => data.delete(r.id) });
  return st;
}
function memCache() {
  const rows = new Map(); let meta = null;
  return { rows, load: async () => ({ rows: [...rows.values()], meta }), save: async ({ puts, dels, meta: m }) => { puts.forEach((r) => rows.set(r.id, r)); dels.forEach((d) => rows.delete(d)); if (m) meta = m; }, clear: async () => { rows.clear(); meta = null; } };
}
const post = (i, ageH, o = {}) => ({ id: "p" + i, title: "t" + i, queueState: "done", updatedAt: iso(T0 - ageH * 3600000), fb: { state: "published" }, ...o });
const seed = () => Array.from({ length: 400 }, (_, i) => post(i, 1 + i * 2));   // 400 筆、約 33 天
const make = (f, cache, clock) => createSocialStore({ getCollection: () => f.col, runTransaction: f.tx, cache, now: () => clock.t });
const opt = { user: "u1", days: 35 };

test("第一次整窗讀取，再開頁只讀異動；自己的寫入不必重讀", async () => {
  const f = fakeDb(seed()), cache = memCache(), clock = { t: T0 };
  const a = make(f, cache, clock);
  assert.equal(a.peek({ days: 35 }), null);
  await a.sync(opt);
  assert.equal(a.peek({ days: 35 }).length, 400);
  assert.ok(f.reads <= 402, String(f.reads));

  f.reads = 0; clock.t += 2 * 3600000;
  f.data.set("new", post("x", 0, { id: "new", updatedAt: iso(clock.t - 60000), queueState: "draft" }));
  const b = make(f, cache, clock);           // 重新開頁：同一份 IndexedDB
  await b.hydrate("u1");
  assert.equal(b.peek({ days: 35 }).length, 400, "同步前先有快取可畫");
  assert.equal(f.reads, 0);
  await b.sync(opt);
  assert.equal(b.peek({ days: 35 }).length, 401);
  assert.ok(f.reads <= 5, String(f.reads));

  f.reads = 0;
  assert.equal(await b.guardedUpdate("new", b.get("new").updatedAt, { "fb.state": "approved", queueState: "pending", updatedAt: iso(clock.t) }), "");
  assert.equal(b.get("new").fb.state, "approved");
  assert.equal(f.reads, 1, "核准只有 transaction 內的 1 讀");
});

test("首次載入先回最新 60 筆", async () => {
  const f = fakeDb(seed()), s = make(f, null, { t: T0 }), sizes = [];
  s.subscribe(() => sizes.push(s.peek({ days: 35 }).length));
  await s.sync(opt);
  assert.deepEqual(sizes, [60, 400]);
});

test("版本不符時不寫入：舊快取不可造成重複核准，並換成最新內容", async () => {
  const f = fakeDb([post(1, 5, { queueState: "draft", fb: { state: "draft" } })]), s = make(f, null, { t: T0 });
  await s.sync(opt);
  const base = s.get("p1").updatedAt;
  f.data.set("p1", post(1, 0, { updatedAt: iso(T0 + 1000) }));   // 別台裝置已核准並發布
  await assert.rejects(s.guardedUpdate("p1", base, { "fb.state": "approved", updatedAt: iso(T0 + 2000) }), /別處更新過/);
  assert.equal(f.data.get("p1").fb.state, "published");
  assert.equal(s.get("p1").fb.state, "published");
  f.data.delete("p1");
  await assert.rejects(s.guardedUpdate("p1", iso(T0 + 1000), null), /刪除/);
  assert.equal(s.get("p1"), null);
});

test("同步進行中寫入的貼文，不會被較早送出的查詢蓋回舊版", async () => {
  const f = fakeDb([post(1, 0.1, { queueState: "pending", fb: { state: "approved" } })]), clock = { t: T0 }, s = make(f, null, clock);
  await s.sync(opt);
  let go; f.hold = new Promise((r) => { go = r; });
  const p = s.sync(opt);
  await new Promise((r) => setImmediate(r));
  s.patch("p1", { queueState: "draft", "fb.state": "draft", updatedAt: iso(T0 + 5) });
  s.remove("p9"); go(); await p;
  assert.equal(s.get("p1").fb.state, "draft");
});

test("別處刪除：排程中的立即消失；較舊的於整窗核對（3 天）後消失", async () => {
  const f = fakeDb([post(1, 200, { queueState: "pending" }), post(2, 200), post(3, 1)]), clock = { t: T0 }, s = make(f, null, clock);
  await s.sync(opt);
  f.data.delete("p1"); f.data.delete("p2"); clock.t += 3600000;
  await s.sync(opt);
  assert.equal(s.get("p1"), null);
  assert.ok(s.get("p2"));
  clock.t += 3.1 * DAY; await s.sync(opt);
  assert.equal(s.get("p2"), null); assert.ok(s.get("p3"));
});

test("載入全部只整包讀一次；近窗核對不會丟掉更早的貼文", async () => {
  const old = post("old", 24 * 90), f = fakeDb([...seed(), old, { id: "legacy", title: "沒有 updatedAt" }]), clock = { t: T0 }, s = make(f, memCache(), clock);
  await s.sync(opt);
  assert.equal(s.covers({ all: true }), false);
  await s.sync({ user: "u1", all: true });
  assert.equal(s.peek({ all: true }).length, 402);
  f.reads = 0; await s.sync({ user: "u1", all: true });
  assert.ok(f.reads <= 5, String(f.reads));
  clock.t += 4 * DAY; await s.sync(opt);
  assert.ok(s.get("pold") && s.get("legacy"));
  assert.equal(s.covers({ all: true }), true);
});

test("成效：每一輪只抓一次，且不動 updatedAt 也會更新", async () => {
  const run1 = iso(T0 - DAY), run2 = iso(T0 + 3600000);
  const f = fakeDb(seed().map((p) => ({ ...p, stats: { reach: 1, updatedAt: run1 } }))), clock = { t: T0 }, s = make(f, null, clock);
  await s.sync(opt); f.reads = 0;
  await s.syncStats(iso(T0 - DAY + 60000));
  assert.equal(f.reads, 0, "整窗讀取已含這一輪");
  for (let i = 0; i < 300; i++) f.data.get("p" + i).stats = { reach: 9, updatedAt: run2 };
  clock.t = T0 + 2 * 3600000;
  await s.syncStats(iso(T0 + 3660000));
  assert.equal(f.reads, 300); assert.equal(s.get("p5").stats.reach, 9);
  await s.syncStats(iso(T0 + 3660000)); assert.equal(f.reads, 300);
});

test("離線／配額用完：丟出錯誤、保留快取；換帳號或登出清空", async () => {
  const f = fakeDb(seed()), cache = memCache(), s = make(f, cache, { t: T0 });
  await s.sync(opt);
  f.fail = Object.assign(new Error("quota exceeded"), { code: "resource-exhausted" });
  await assert.rejects(s.sync(opt), /quota/);
  assert.equal(s.peek({ days: 35 }).length, 400);
  await s.clear();
  assert.equal(cache.rows.size, 0); assert.equal(s.peek({ days: 35 }), null);
});

test("後台不再整包讀、不繞過版本檢查", () => {
  const adm = read("admin/admin.jsx"), hub = read("admin/content-hub.jsx");
  for (const src of [adm, hub]) {
    assert.doesNotMatch(src, /collection\((SOC_COLL|"aurora_social_posts")\)\.get\(\)/);
    assert.doesNotMatch(src, /collection\(SOC_COLL\)\.doc\([^)]*\)\.(update|delete)\(/);
  }
  for (const p of ["admin/index.html", "admin/pilotone/index.html", "admin/monitor/index.html"]) {
    const jsx = /boot\.js" data-jsx="([^"]+)"/.exec(read(p))[1].split(" ");
    assert.match(jsx[0], /social-store\.js$/); assert.match(jsx[1], /admin\.jsx$/);
  }
});
