/* 「新增社群貼文」上傳圖託管：node --test scripts/social/uploads.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeUpload, uploadPath, rawUrl, refsOf, resolvePatch, taipeiYmd, failPatch } from "./uploads-core.mjs";
import { planPost, hasPendingUpload } from "./core.mjs";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");

test("decodeUpload：接受 JPEG／PNG，拒絕其他與壞 id", () => {
  assert.equal(decodeUpload("abcdef123", { data: JPEG }).ext, "jpg");
  assert.equal(decodeUpload("abcdef123", { data: "data:image/jpeg;base64," + JPEG }).ext, "jpg");
  assert.match(decodeUpload("abcdef123", { data: Buffer.from("GIF89a").toString("base64") }).error, /JPEG/);
  assert.match(decodeUpload("../x", { data: JPEG }).error, /id/);
  assert.match(decodeUpload("abcdef123", {}).error, /沒有/);
});

test("uploadPath 以台北日期分資料夾（UTC 前一天 20:00＝台北隔天 04:00）", () => {
  assert.equal(taipeiYmd(Date.parse("2026-12-15T20:00:00Z")), "20261216");
  assert.equal(uploadPath("abcdef123", "2026-12-15T20:00:00Z", 0), "content/_uploads/20261216/abcdef123.jpg");
  assert.equal(rawUrl("o/r", "sha1", "content/_uploads/20261216/a b.jpg"), "https://raw.githubusercontent.com/o/r/sha1/content/_uploads/20261216/a%20b.jpg");
});

test("refsOf／resolvePatch：只換佔位，其餘網址保留", () => {
  const post = { imageUrl: "p1up:aaaaaa1", fb: { imageUrls: ["p1up:aaaaaa1", "https://x/y.jpg"] }, ig: { imageUrls: ["p1up:bbbbbb2"] }, th: { imageUrls: [] } };
  assert.deepEqual(refsOf(post).sort(), ["aaaaaa1", "bbbbbb2"]);
  const patch = resolvePatch(post, { aaaaaa1: "https://h/a.jpg" });
  assert.deepEqual(patch, { imageUrl: "https://h/a.jpg", "fb.imageUrls": ["https://h/a.jpg", "https://x/y.jpg"] });
  assert.equal(resolvePatch({ fb: { imageUrls: ["https://x"] } }, { a: "b" }), null);
});

test("core：佔位未換掉的頻道等待，其他頻道照常", () => {
  const now = Date.parse("2026-12-16T01:00:00Z");
  const post = { queueState: "pending", scheduledAt: "2026-12-16T00:59:00Z",
    fb: { enabled: true, state: "approved", caption: "hi", imageUrls: ["https://x/a.jpg"] },
    ig: { enabled: true, state: "approved", caption: "hi", imageUrls: ["p1up:abcdef1"] } };
  assert.equal(hasPendingUpload(post, "ig"), true);
  const plan = planPost(post, now, { graphs: { fb: {}, ig: {} } });
  assert.equal(plan.ig, "wait");
  assert.notEqual(plan.fb, "wait");
});

test("core：佔位未換掉時仍可取消（cancel 不被擋）", () => {
  const now = Date.parse("2026-12-16T01:00:00Z");
  const post = { queueState: "pending", scheduledAt: "2026-12-16T03:00:00Z",
    ig: { enabled: true, state: "cancel_requested", caption: "hi", imageUrls: ["p1up:abcdef1"] } };
  assert.equal(planPost(post, now, { graphs: { ig: {} } }).ig, "cancel");
});

test("failPatch：託管失敗 → 引用它的 approved 頻道改 failed，其他不動", () => {
  const post = { fb: { enabled: true, state: "approved", imageUrls: ["https://x"] }, ig: { enabled: true, state: "approved", imageUrls: ["p1up:bad0001"] }, th: { enabled: true, state: "published", imageUrls: ["p1up:bad0001"] } };
  const p = failPatch(post, { bad0001: "轉檔失敗" });
  assert.deepEqual(Object.keys(p).sort(), ["ig.error", "ig.state"]);
  assert.equal(p["ig.state"], "failed");
  assert.equal(failPatch(post, {}), null);
});
