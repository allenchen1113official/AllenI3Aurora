/* =====================================================================
   PilotOne「新增社群貼文」外部挑圖設定（皆為公開值，可放前端；不要放任何密鑰）
   設定步驟見 docs/SOCIAL_SOP.md 第九之五節。留空＝該按鈕會提示尚未設定。
   ===================================================================== */
window.P1_PICKERS = {
  google: {
    clientId: "219821668201-c1s3fonftja5k02286m6r4mfr5u9r4t2.apps.googleusercontent.com",   // Google Cloud → API 和服務 → 憑證 → OAuth 2.0 用戶端 ID（網頁應用程式），xxx.apps.googleusercontent.com
    apiKey: "",     // 留空＝沿用 firebase-config.js 的 apiKey（該金鑰需允許 Google Picker API）
    appId: "",      // 留空＝沿用 Firebase messagingSenderId（＝Google Cloud 專案編號）
  },
  onedrive: {
    clientId: "",   // Microsoft Entra 應用程式註冊 → 應用程式（用戶端）識別碼；平台選 SPA、重新導向 URI 填 …/AllenI3Aurora/admin/blank.html
  },
};
