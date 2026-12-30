/* =====================================================================
   回饋蜂 · Google 搜尋資料（Search Console／Site Verification API）
   服務帳戶（GDRIVE_SERVICE_ACCOUNT）無法從 Search Console 介面加為使用者
   （會回「email not found」），改由服務帳戶自行以 HTML 檔驗證網站擁有權。
   零相依；fetch 可注入供測試。
   ===================================================================== */
import { createSign } from "node:crypto";

export const SITE_URL = "https://allenchen1113official.github.io/AllenI3Aurora/";
export const SCOPES = {
  verify: "https://www.googleapis.com/auth/siteverification.verify_only",
  manage: "https://www.googleapis.com/auth/webmasters",
  read: "https://www.googleapis.com/auth/webmasters.readonly",
};
const VERIFY = "https://www.googleapis.com/siteVerification/v1";
const GSC = "https://www.googleapis.com/webmasters/v3";

/** 服務帳戶金鑰 → access token（JWT bearer 流程） */
export async function accessToken(sa, scopes, { fetchImpl = fetch, now = Date.now() } = {}) {
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(now / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: scopes.join(" "), aud, iat, exp: iat + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(body).sign(sa.private_key).toString("base64url");
  const res = await fetchImpl(aud, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${body}.${sig}` }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`取得 access token 失敗（HTTP ${res.status}）：${data.error_description || data.error || ""}`);
  return data.access_token;
}

export function createGoogle(token, { fetchImpl = fetch, site = SITE_URL } = {}) {
  async function call(step, method, url, body) {
    const res = await fetchImpl(url, {
      method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { /* 非 JSON 回應 */ }
    if (!res.ok) {
      const e = new Error(`${step}失敗（HTTP ${res.status}）：${(data.error && data.error.message) || "無錯誤說明"}`);
      e.status = res.status;
      throw e;
    }
    return data;
  }
  const id = encodeURIComponent(site);
  const target = { type: "SITE", identifier: site };
  return {
    /** 驗證檔名稱，如 google123.html（公開檔案，不是機密） */
    fileToken: async () => (await call("取得驗證檔", "POST", `${VERIFY}/token`, { site: target, verificationMethod: "FILE" })).token,
    verify: () => call("驗證網站", "POST", `${VERIFY}/webResource?verificationMethod=FILE`, { site: target }),
    addSite: () => call("加入資源", "PUT", `${GSC}/sites/${id}`),
    permission: async () => ((await call("列出資源", "GET", `${GSC}/sites`)).siteEntry || []).find((s) => s.siteUrl === site)?.permissionLevel || null,
    query: async (body) => (await call("讀取搜尋成效", "POST", `${GSC}/sites/${id}/searchAnalytics/query`, body)).rows || [],
  };
}
