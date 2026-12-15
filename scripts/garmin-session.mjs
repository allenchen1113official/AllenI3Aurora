/* =====================================================================
   Garmin 登入狀態（2026-12-15）

   問題：update-exercise.mjs 每輪都用帳密走 SSO 登入，再加上監控代理的補跑，
   Garmin 從 12/10 起對 OAuth 交換一律回 429 Too Many Requests，運動資料停在 12/10。
   對策：
     1. 登入成功後把 OAuth1／OAuth2 Token 存 Firestore `aurora_social_secrets/garmin`
        （前端規則一律拒絕，只有 Admin SDK 能讀寫），之後每輪直接載入 Token，
        OAuth2 過期由套件以 OAuth1 換新，不再走 SSO 登入。
     2. 遇到 429 進入冷卻（6 → 12 → 24 → 48 小時），冷卻期間不碰 Garmin，讓限流解除。
   未設定 FIREBASE_SERVICE_ACCOUNT 時退回舊行為（每輪帳密登入）。
   ===================================================================== */

export const GARMIN_DOC = "aurora_social_secrets/garmin";
const HOUR = 3600 * 1000;

export const isRateLimited = (err) => /\b429\b|too many requests|rate limit/i.test(String((err && err.message) || err || ""));
export const isAuthError = (err) => /\b40[13]\b|unauthori[sz]ed|forbidden|invalid.?token|token.*expired/i.test(String((err && err.message) || err || ""));

/* 冷卻中？回傳剩餘到期時間（ms）或 0 */
export function cooldownLeft(state, now = Date.now()) {
  const until = Date.parse((state && state.cooldownUntil) || "");
  return Number.isFinite(until) && until > now ? until - now : 0;
}

/* 遇到 429 後的新狀態：連續次數 +1，冷卻 6、12、24、48 小時（上限 48） */
export function afterRateLimit(state, now = Date.now(), message = "") {
  const strikes = Math.min(8, ((state && state.strikes) || 0) + 1);
  const hours = Math.min(48, 6 * 2 ** (strikes - 1));
  return { strikes, cooldownUntil: new Date(now + hours * HOUR).toISOString(), lastError: String(message).slice(0, 200), lastErrorAt: new Date(now).toISOString(), cooldownHours: hours };
}

/* 成功後的新狀態：存 Token、清除冷卻 */
export function afterSuccess(token, now = Date.now()) {
  return { oauth1: token.oauth1, oauth2: token.oauth2, strikes: 0, cooldownUntil: "", lastError: "", tokenSavedAt: new Date(now).toISOString() };
}

export const hasToken = (state) => !!(state && state.oauth1 && state.oauth2 && state.oauth1.oauth_token && state.oauth2.access_token);

/* Firestore 存取（無服務帳戶時回傳 null＝停用） */
export async function openStore(saJson) {
  if (!saJson) return null;
  const { initializeApp, cert, getApps } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(saJson)) });
  const ref = getFirestore().doc(GARMIN_DOC);
  return {
    async load() { const s = await ref.get(); return s.exists ? s.data() : {}; },
    async save(patch) { await ref.set({ ...patch, updatedAt: new Date().toISOString() }, { merge: true }); },
  };
}
