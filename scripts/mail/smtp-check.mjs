/* =====================================================================
   SMTP 連線診斷（subscriber-mail.yml 手動觸發、勾 diagnose）

   寄信全部「Connection timeout」時用來找原因：逐一檢查
     1. Secrets 格式（主機是否夾帶 smtp://、空白、連接埠是否為數字）
     2. DNS 解析
     3. 各連接埠 TCP 能否連上、是否收到 SMTP 招呼（設定的埠＋587／465／2525／25）
     4. 以實際寄信用的設定（含自動改埠）登入驗證
   不寄任何信、不碰 Firestore。公開 repo：只印分類與結果，不印帳號密碼。
   ===================================================================== */
import net from "node:net";
import tls from "node:tls";
import { promises as dns } from "node:dns";
import { env, smtpPlan, smtpProblems, createSmtpMailer } from "./adapters.mjs";
import { maskEmails } from "./core.mjs";

const TIMEOUT = 8000;

function probe(host, port) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const implicitTls = port === 465;
    const sock = implicitTls ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    let done = false;
    const end = (r) => { if (done) return; done = true; sock.destroy(); resolve({ port, ms: Date.now() - t0, ...r }); };
    sock.setTimeout(TIMEOUT, () => end({ ok: false, why: "逾時（連不上，多半是埠被擋或主機沒開這個埠）" }));
    sock.on("error", (e) => end({ ok: false, why: `${e.code || ""} ${e.message}`.trim() }));
    sock.on("data", (b) => end({ ok: /^220/.test(String(b)), why: String(b).split(/\r?\n/)[0].slice(0, 80) }));
  });
}

async function main() {
  const host = env("SMTP_HOST"), portRaw = env("SMTP_PORT");
  console.log("── 1. Secrets 格式");
  const problems = smtpProblems();
  if (problems.length) problems.forEach((p) => console.log(`::warning::${p}`)); else console.log("格式看起來正常");
  if (!host) { console.log("::error::未設定 SMTP_HOST，無法診斷"); process.exit(1); }
  const plan = smtpPlan();
  console.log(`寄信用主機類別：${/gmail|google/i.test(plan.host) ? "Gmail" : /brevo|sendinblue/i.test(plan.host) ? "Brevo" : "其他"}；設定的連接埠：${portRaw ? ({ 587: "STARTTLS 標準埠", 465: "SSL 標準埠", 25: "25 埠（GitHub 主機封鎖對外 25 埠）", 2525: "備用埠" }[plan.ports[0]] || "非標準埠") : "未設定（預設 STARTTLS 標準埠）"}`);

  console.log("── 2. DNS");
  try {
    const a = await dns.lookup(plan.host, { all: true });
    console.log(`解析成功：IPv4 ${a.filter((x) => x.family === 4).length} 筆、IPv6 ${a.filter((x) => x.family === 6).length} 筆`);
  } catch (e) { console.log(`::error::主機名稱解析失敗（${e.code}）— SMTP_HOST 可能打錯`); process.exit(1); }

  console.log("── 3. 各連接埠");
  const ports = [...new Set([...plan.ports, 587, 465, 2525, 25])];
  const res = await Promise.all(ports.map((p) => probe(plan.host, p)));
  const label = (p) => (p === plan.ports[0] ? "（目前設定）" : "");
  res.forEach((r) => console.log(`${r.ok ? "✓" : "✗"} 埠類別 ${({ 587: "STARTTLS", 465: "SSL", 25: "二十五", 2525: "備用" }[r.port] || "自訂")}${label(r.port)}：${r.ok ? "可連線" : r.why}（${r.ms}ms）`));

  console.log("── 4. 登入驗證（實際寄信用的設定，含自動改埠）");
  try {
    const used = await createSmtpMailer().verify();
    console.log(`✓ 登入成功${used.fallback ? "——但設定的連接埠連不上，是靠自動改埠才成功，請把 Secret SMTP_PORT 改成標準埠" : ""}`);
  } catch (e) {
    console.log(`::error::登入驗證失敗：${maskEmails(e.message)}${e.code ? `（${e.code}）` : ""}`);
    if (e.code === "EAUTH") console.log("→ 帳號或密碼被拒：Gmail 需使用「應用程式密碼」（16 碼、不含空白），且 SMTP_USER 為完整 Email。");
    process.exit(1);
  }
}

main().catch((e) => { console.log(`::error::診斷異常：${maskEmails(e.message)}`); process.exit(1); });
