/* 讓服務帳戶取得 Search Console 存取權（一次性，可重複執行）
   用法：node scripts/hive/gsc-setup.mjs
   驗證檔尚未上線時只印出檔名；上線後完成驗證並加入資源。不印出任何搜尋數字。 */
import { accessToken, createGoogle, SCOPES, SITE_URL } from "./google.mjs";

const sa = JSON.parse(process.env.GDRIVE_SERVICE_ACCOUNT || "{}");
if (!sa.private_key) throw new Error("未設定 GDRIVE_SERVICE_ACCOUNT");
const g = createGoogle(await accessToken(sa, [SCOPES.verify, SCOPES.manage]));
console.log("服務帳戶所在專案：", sa.project_id);
// 兩個 API 分開檢查，一次列出所有還沒啟用的
const [f, p0] = await Promise.allSettled([g.fileToken(), g.permission()]);
console.log("Site Verification API：", f.status === "fulfilled" ? "可用" : f.reason.message);
console.log("Search Console API：", p0.status === "fulfilled" ? `可用（目前權限：${p0.value || "尚未加入"}）` : p0.reason.message);
if (f.status === "rejected" || p0.status === "rejected") process.exit(1);
const file = f.value;
console.log("驗證檔：", file);
const live = await fetch(SITE_URL + file);
if (!live.ok) console.log(`::warning::驗證檔尚未上線（HTTP ${live.status}），請把 ${file} 放到網站根目錄後重跑`);
else {
  await g.verify();
  await g.addSite();
  const p = await g.permission();
  if (!p || p === "siteUnverifiedUser") throw new Error(`驗證後仍沒有讀取權限（${p}）`);
  console.log("完成，權限：", p);
}
