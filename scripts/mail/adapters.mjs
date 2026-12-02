/* Firestore / SMTP 介接（兩支 worker 共用）。純邏輯在 core.mjs。 */
import { randomBytes } from "node:crypto";

export const COLL = "aurora_subscribers";
export const META_DOC = "aurora_subscribers_meta/runner";

export function env(name) { return (process.env[name] || "").trim() || null; }

/* ---------------------------------------------------------------------
   SMTP 設定整理
   2026-12-02：Secrets 設好後所有信件都「Connection timeout」、每封空等 2 分鐘。
   - smtpPlan：清掉主機常見的貼錯格式（smtp://、結尾斜線、夾帶 :埠號、空白），
     並排出連線順序＝設定的埠 → 其他標準埠（GitHub 主機封鎖對外 25 埠；埠設錯時自動改用可連上的）。
   - 連線／招呼逾時 15 秒（nodemailer 預設 2 分鐘）。
   - 只有「連線階段」失敗才換埠；信件已送進 SMTP 對話後的錯誤不重送，避免同一封寄兩次。
   --------------------------------------------------------------------- */
const STD_PORTS = [587, 465, 2525];

export function smtpPlan(get = env) {
  let host = String(get("SMTP_HOST") || "").trim().replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "").replace(/\s+/g, "");
  let inline = null;
  const m = host.match(/^(.*):(\d+)$/);
  if (m) { host = m[1]; inline = Number(m[2]); }
  const raw = String(get("SMTP_PORT") || "").trim();
  const n = Number.parseInt(raw, 10);
  const port = Number.isInteger(n) && n > 0 && n < 65536 ? n : (inline || 587);
  return { host, ports: [port, ...STD_PORTS.filter((p) => p !== port)] };
}

/** Secrets 格式上的問題（給診斷與 worker 的警告用；不含任何機密值）。 */
export function smtpProblems(get = env) {
  const out = [];
  const host = String(get("SMTP_HOST") || ""), port = String(get("SMTP_PORT") || "").trim();
  if (/^[a-z]+:\/\//i.test(host.trim())) out.push("SMTP_HOST 夾帶通訊協定（如 smtp://），只需填主機名稱");
  if (/\s/.test(host.trim())) out.push("SMTP_HOST 中間有空白");
  if (/:\d+$/.test(host.trim())) out.push("SMTP_HOST 夾帶埠號，埠號請填在 SMTP_PORT");
  if (/@/.test(host)) out.push("SMTP_HOST 看起來是 Email 而不是主機名稱（Gmail 應為 smtp.gmail.com）");
  if (port && !/^\d+$/.test(port)) out.push("SMTP_PORT 不是純數字");
  if (port === "25") out.push("SMTP_PORT 為 25：GitHub Actions 主機封鎖對外 25 埠，請改 587（STARTTLS）或 465（SSL）");
  const pass = String(process.env.SMTP_PASS || "");
  if (get("SMTP_PASS") && /\s/.test(pass.trim())) out.push("SMTP_PASS 含空白（Gmail 應用程式密碼請去掉空白，共 16 碼）");
  const user = get("SMTP_USER");
  if (user && /gmail|google/i.test(host) && !/@/.test(user)) out.push("SMTP_USER 應為完整 Gmail 地址");
  return out;
}

/** 連線階段的失敗（還沒把信交給對方）：可以安全地換埠重試。 */
export const isConnectPhaseError = (e) => !!e && (e.command === "CONN"
  || ["ECONNREFUSED", "ECONNECTION", "EHOSTUNREACH", "ENETUNREACH"].includes(e.code)
  || (e.code === "ETIMEDOUT" && /Connection timeout|Greeting never received/i.test(String(e.message))));

export function createSmtpMailer({ loadNodemailer = () => import("nodemailer").then((m) => m.default), get = env, log = console.log } = {}) {
  // 延遲載入：dry-run 或未設定時不需要 nodemailer
  const FROM = get("MAIL_FROM") || "艾倫報報 <no-reply@example.com>";
  const REPLY = get("MAIL_REPLY_TO") || FROM;
  const plan = smtpPlan(get);
  const transports = new Map();
  let good = null;       // 已確認可用的埠
  let warned = false;
  const transportFor = async (port) => {
    if (!transports.has(port)) {
      const nm = await loadNodemailer();
      transports.set(port, nm.createTransport({
        host: plan.host, port, secure: port === 465,
        auth: { user: get("SMTP_USER"), pass: String(get("SMTP_PASS") || "").replace(/\s+/g, "") },
        connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 60000,
      }));
    }
    return transports.get(port);
  };
  const withPort = async (fn) => {
    const order = good ? [good] : plan.ports;
    let first = null;
    for (const port of order) {
      try {
        const r = await fn(await transportFor(port));
        if (port !== plan.ports[0] && !warned) {
          warned = true;
          log("::warning::設定的 SMTP 連接埠連不上，已自動改用其他標準埠寄出；請修正 Secret SMTP_PORT（587 或 465）。");
        }
        good = port;
        return { r, fallback: port !== plan.ports[0] };
      } catch (e) {
        if (!first) first = e;
        if (!isConnectPhaseError(e)) throw e;
      }
    }
    throw first;
  };
  return {
    async send({ to, subject, html, text, headers }) {
      await withPort((t) => t.sendMail({ from: FROM, to, replyTo: REPLY, subject, html, text, headers }));
    },
    /** 只連線＋登入、不寄信。回傳 { fallback }。 */
    async verify() { const { fallback } = await withPort((t) => t.verify()); return { fallback }; },
  };
}

export async function createFirestoreStore(sa) {
  const { initializeApp, cert, getApps } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(sa)) });
  const db = getFirestore();
  const col = db.collection(COLL);
  const row = (d) => ({ token: d.id, ...d.data() });
  return {
    db,
    newToken: () => randomBytes(16).toString("hex"),
    async listAll() { return (await col.get()).docs.map(row); },
    async listByField(f, v) { return (await col.where(f, "==", v).get()).docs.map(row); }, // 單欄位查詢，免複合索引
    async get(t) { const s = await col.doc(t).get(); return s.exists ? row(s) : null; },
    async set(t, d) { await col.doc(t).set(d); },
    async update(t, p) { await col.doc(t).update(p); },
    async delete(t) { await col.doc(t).delete(); },
    async listIssuesByKind(kind) { return (await db.collection("aurora_issues").where("kind", "==", kind).get()).docs.map((d) => ({ id: d.id, ...d.data() })); },
    async getCampaign(id) { const s = await db.collection("aurora_campaigns").doc(id).get(); return s.exists ? s.data() : null; },
    async setCampaign(id, d) { await db.collection("aurora_campaigns").doc(id).set(d, { merge: true }); },
    async getSocialPost(id) { const d = await db.collection("aurora_social_posts").doc(id).get(); return d.exists ? d.data() : null; },
    async getMeta() { const s = await db.doc(META_DOC).get(); return s.exists ? s.data() : {}; },
    async setMeta(p) { await db.doc(META_DOC).set(p, { merge: true }); },
  };
}

