/* 讓服務帳戶取得 Search Console 存取權（一次性，可重複執行）
   用法：node scripts/hive/gsc-setup.mjs
   驗證檔尚未上線時只印出檔名；上線後完成驗證並加入資源。不印出任何搜尋數字。 */
import { accessToken, createGoogle, SCOPES, SITE_URL } from "./google.mjs";

const sa = JSON.parse(process.env.GDRIVE_SERVICE_ACCOUNT || "{}");
if (!sa.private_key) throw new Error("未設定 GDRIVE_SERVICE_ACCOUNT");
const g = createGoogle(await accessToken(sa, [SCOPES.verify, SCOPES.manage]));
const file = await g.fileToken();
console.log("驗證檔：", file);
console.log("Search Console API 目前權限：", (await g.permission()) || "尚未加入");
const live = await fetch(SITE_URL + file);
if (!live.ok) console.log(`::warning::驗證檔尚未上線（HTTP ${live.status}），請把 ${file} 放到網站根目錄後重跑`);
else {
  await g.verify();
  await g.addSite();
  const p = await g.permission();
  if (!p || p === "siteUnverifiedUser") throw new Error(`驗證後仍沒有讀取權限（${p}）`);
  console.log("完成，權限：", p);
}
