/* =====================================================================
   「新增社群貼文」上傳圖託管：純邏輯（I/O 在 stage-uploads.mjs）
   ---------------------------------------------------------------------
   後台編輯器（admin/social-composer.jsx）把本機／Google Drive／OneDrive 選到的圖
   在瀏覽器端縮圖轉 JPEG，base64 寫入 Firestore aurora_social_uploads/<id>（state: pending），
   貼文的 imageUrls 先放佔位 p1up:<id>。排程器每輪：
     1. 把 pending 上傳解碼、推上 content 分支 content/_uploads/<台北YYYYMMDD>/<id>.jpg，
        以 commit SHA 組成固定網址，寫回上傳文件（state: hosted、url），並刪除 base64。
     2. 把貼文（draft／pending）裡的 p1up:<id> 換成託管網址。
   佔位沒換掉之前，core.mjs 的 planPost 讓該頻道等待，不會把佔位送給 Meta。
   ===================================================================== */
export const UPLOAD_REF_PREFIX = "p1up:";
export const UPLOAD_COLL = "aurora_social_uploads";
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const IMG_CH = ["fb", "ig", "th"];

export const isUploadRef = (u) => typeof u === "string" && u.startsWith(UPLOAD_REF_PREFIX);
export const uploadIdOf = (u) => (isUploadRef(u) ? u.slice(UPLOAD_REF_PREFIX.length).trim() : "");
const validId = (id) => /^[A-Za-z0-9_-]{6,64}$/.test(id);

/* 台北日期 YYYYMMDD（資料夾名） */
export function taipeiYmd(ms) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
}

/* 上傳文件 → 要寫入的檔案；不合格回傳 { error } */
export function decodeUpload(id, doc) {
  if (!validId(id)) return { error: "上傳 id 格式不符" };
  const data = String((doc && doc.data) || "").replace(/^data:[^,]*,/, "");
  if (!data) return { error: "沒有圖檔內容" };
  if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) return { error: "圖檔內容不是 base64" };
  const buf = Buffer.from(data, "base64");
  if (!buf.length) return { error: "圖檔內容是空的" };
  if (buf.length > MAX_UPLOAD_BYTES) return { error: `圖檔超過 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB` };
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (!jpeg && !png) return { error: "只接受 JPEG／PNG" };
  return { buf, ext: jpeg ? "jpg" : "png" };
}

export function uploadPath(id, createdAtIso, nowMs) {
  const t = Date.parse(createdAtIso || "");
  return `content/_uploads/${taipeiYmd(Number.isFinite(t) ? t : nowMs)}/${id}.jpg`;
}
export function rawUrl(repo, sha, path) {
  return `https://raw.githubusercontent.com/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/* 貼文裡所有佔位的上傳 id */
export function refsOf(post) {
  const out = new Set();
  const scan = (arr) => { if (Array.isArray(arr)) for (const u of arr) { const id = uploadIdOf(u); if (id) out.add(id); } };
  if (!post) return [];
  scan(post.imageUrls);
  if (isUploadRef(post.imageUrl)) out.add(uploadIdOf(post.imageUrl));
  for (const ch of IMG_CH) scan(post[ch] && post[ch].imageUrls);
  return [...out];
}

/* 依 { id: url } 換掉佔位，回傳要 update 的欄位（沒有變動回傳 null） */
export function resolvePatch(post, urls) {
  const map = (u) => { const id = uploadIdOf(u); return id && urls[id] ? urls[id] : u; };
  const patch = {};
  const arr = (a) => (Array.isArray(a) ? a.map(map) : a);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (Array.isArray(post.imageUrls) && !same(arr(post.imageUrls), post.imageUrls)) patch.imageUrls = arr(post.imageUrls);
  if (isUploadRef(post.imageUrl) && map(post.imageUrl) !== post.imageUrl) patch.imageUrl = map(post.imageUrl);
  for (const ch of IMG_CH) {
    const a = post[ch] && post[ch].imageUrls;
    if (Array.isArray(a) && !same(arr(a), a)) patch[ch + ".imageUrls"] = arr(a);
  }
  return Object.keys(patch).length ? patch : null;
}

/* 託管失敗的上傳：引用它、且還在等待送出（approved）的頻道改成 failed，讓後台失敗清單與紅燈看得到。
   回傳要 update 的欄位（含重算後的 queueState 由呼叫端補），沒有受影響頻道回傳 null。 */
export function failPatch(post, failed) {
  const patch = {};
  for (const ch of IMG_CH) {
    const c = post && post[ch];
    if (!c || !c.enabled || c.state !== "approved" || !Array.isArray(c.imageUrls)) continue;
    const bad = c.imageUrls.map(uploadIdOf).find((id) => id && failed[id] !== undefined);
    if (!bad) continue;
    patch[ch + ".state"] = "failed";
    patch[ch + ".error"] = `上傳的圖片託管失敗（${failed[bad] || "原因不明"}），未發布。請到「建立內容」換圖後重新核准。`;
  }
  return Object.keys(patch).length ? patch : null;
}
