import { test } from "node:test";
import assert from "node:assert/strict";
import { cooldownLeft, afterRateLimit, afterSuccess, hasToken, isRateLimited, isAuthError } from "./garmin-session.mjs";

const T = Date.parse("2026-12-15T00:00:00Z");

test("429 判斷：套件錯誤訊息與一般 401 區分", () => {
  assert.ok(isRateLimited(new Error('ERROR: (429), Too Many Requests, "Rate limited"')));
  assert.ok(!isRateLimited(new Error("ERROR: (401), Unauthorized")));
  assert.ok(isAuthError(new Error("ERROR: (401), Unauthorized")));
  assert.ok(!isAuthError(new Error('ERROR: (429), Too Many Requests')));
});

test("冷卻：6→12→24→48 小時封頂，期間 cooldownLeft > 0，過期歸零", () => {
  let s = {};
  const hours = [];
  for (let i = 0; i < 6; i++) { s = { ...s, ...afterRateLimit(s, T, "429") }; hours.push(s.cooldownHours); }
  assert.deepEqual(hours, [6, 12, 24, 48, 48, 48]);
  const one = afterRateLimit({}, T, "429");
  assert.equal(cooldownLeft(one, T + 3600e3), 5 * 3600e3);
  assert.equal(cooldownLeft(one, T + 7 * 3600e3), 0);
  assert.equal(cooldownLeft({}, T), 0);
});

test("成功：存 Token、清除冷卻與連續次數", () => {
  const tok = { oauth1: { oauth_token: "a", oauth_token_secret: "b" }, oauth2: { access_token: "c" } };
  const s = afterSuccess(tok, T);
  assert.ok(hasToken(s));
  assert.equal(s.strikes, 0);
  assert.equal(cooldownLeft(s, T), 0);
  assert.ok(!hasToken({ oauth1: {}, oauth2: {} }));
});
