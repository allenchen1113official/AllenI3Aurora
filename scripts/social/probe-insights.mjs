/* 一次性唯讀核對：用與後台成效卡相同的查詢與 hubPerf 計算目前 Firestore 的數字（不寫入） */
const { initializeApp, cert } = await import("firebase-admin/app");
const { getFirestore } = await import("firebase-admin/firestore");
initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = getFirestore();
const src = await (await fetch("https://raw.githubusercontent.com/allenchen1113official/AllenI3Aurora/main/admin/content-hub.jsx")).text();
const body = src.split("/* hub-perf:start")[1].split("/* hub-perf:end */")[0].replace(/^[^\n]*\n/, "");
const { hubPerf, hubPerfNotes } = new Function(body + "; return { hubPerf, hubPerfNotes };")();
const CH = ["fb", "ig", "th", "yt", "pc"], DAY = 864e5;
const col = db.collection("aurora_social_posts");
const [a, b, m] = await Promise.all([col.where("updatedAt", ">=", new Date(Date.now() - 35 * DAY).toISOString()).get(), col.where("queueState", "==", "pending").get(), db.doc("aurora_social_meta/insights").get()]);
const map = new Map([...a.docs, ...b.docs].map((d) => [d.id, { id: d.id, ...d.data() }]));
const when = (r) => CH.map((ch) => r[ch] && r[ch].enabled && r[ch].publishedAt).filter(Boolean).sort()[0] || r.scheduledAt || "";
const rows = [...map.values()].filter((r) => !(r.hub && r.hub.archived) && r.stats && Date.parse(when(r)) >= Date.now() - 30 * DAY);
const ins = m.data() || {};
const line = (k, v) => console.log("VERIFY", k, JSON.stringify(v).replace(/[{}]/g, "|"));
line("docs", [map.size, rows.length]);
const p = hubPerf(rows, CH);
for (const x of p.per) line(x.ch, [x.posts, x.reachPosts, x.reach, x.eng]);
line("total", [p.reach, p.eng, rows.length]);
line("lastRunAt", [ins.lastRunAt, ins.updated, (ins.errors || []).length]);
line("notes", hubPerfNotes(ins.missing));
// 逐篇：id=觸及/互動，供同步前後比對
console.log("PERPOST " + rows.map((r) => { const c = r.stats.channels || {}; return r.id + "=" + ["fb", "ig", "th"].map((k) => (c[k] ? `${c[k].reach ?? "-"}/${c[k].engagement ?? "-"}` : "x")).join(","); }).join(";"));
