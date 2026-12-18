/* =====================================================================
   PilotOne · 新增社群貼文（2026-12-16）
   一份文案同時發 Facebook／Instagram／Threads：逐平台微調、即時預覽三平台發布樣貌，
   可「送交審核」「排程發布」或「直接發布」（核准＋立即請排程器送出，約 2～5 分鐘）。
   手機優先 RWD：窄螢幕改「編輯／預覽」切換＋底部固定操作列。
   圖片來源：本機（含手機相簿／拍照）、Google Drive（Google Picker）、OneDrive（File Picker v8）、網址。
   ---------------------------------------------------------------------
   圖片流程：瀏覽器端縮圖（最長邊 1600）轉 JPEG → base64 寫 Firestore aurora_social_uploads（state: pending）
   → 貼文 imageUrls 先放佔位 p1up:<id> → 排程器 scripts/social/stage-uploads.mjs 推上 content 分支並換成
   固定 https 網址（佔位未換前 core.mjs 讓該平台等待，不會送出）。
   資料寫入 aurora_social_posts（與「建立內容」相同欄位，source.type = "composer"），之後可在內容庫／審核頁編修。
   自動發布開關（aurora_social_meta/publish_settings）關閉的平台：照常核准，排程器不送，
   完成後本頁提供「手動發布套件」（複製文案、下載圖、開啟平台），再到「PilotOne 審核」標記已手動發布。
   Google Drive／OneDrive 需在 admin/pickers-config.js 填用戶端 ID（設定見 docs/SOCIAL_SOP.md 第九之五節）。
   需於 admin.jsx 之後載入（共用 db、auth、OWNER_EMAIL、SocFbPreview、socAutoOff…）。
   ===================================================================== */
(function () {
const { useState, useEffect, useRef, useMemo } = React;

const SC_UPLOADS = "aurora_social_uploads";
const SC_REF = "p1up:";
const SC_DRAFT_KEY = "p1.composer.draft.v1";
const SC_CH = [
  { id: "fb", name: "Facebook", short: "FB", color: "#1877F2", limit: 63206, maxImg: 10 },
  { id: "ig", name: "Instagram", short: "IG", color: "#C13584", limit: 2200, maxImg: 10 },
  { id: "th", name: "Threads", short: "TH", color: "#B8B8B8", limit: 500, maxImg: 20 },
];
const SC_HANDLE = "allenchen1113.official";
const SC_AVATAR = (typeof SOC_SITE_BASE === "string" ? SOC_SITE_BASE : "/AllenI3Aurora/") + "assets/avatar.jpg";
const scLen = (t) => [...String(t || "")].length;
const scTags = (t) => (String(t || "").match(/#[^\s#]+/g) || []);
const scImgErr = typeof socImgErr === "function" ? socImgErr : undefined;
const SC_OPEN = typeof SOC_MANUAL_OPEN === "object" ? SOC_MANUAL_OPEN : {};
const scLocal = {}; // 上傳 id → 本機預覽網址（objectURL／dataURL），重新整理後由 Firestore 補回

/* ---------- 台北時間 ---------- */
const scP2 = (n) => String(n).padStart(2, "0");
function scTpInput(ms) { const d = new Date(ms + 8 * 3600000); return `${d.getUTCFullYear()}-${scP2(d.getUTCMonth() + 1)}-${scP2(d.getUTCDate())}T${scP2(d.getUTCHours())}:${scP2(d.getUTCMinutes())}`; }
function scTpToIso(v) { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || ""); if (!m) return ""; return new Date(Date.UTC(+m[1], m[2] - 1, +m[3], m[4] - 8, +m[5])).toISOString(); }
function scTpLabel(iso) { const t = Date.parse(iso || ""); return isFinite(t) ? scTpInput(t).replace("T", " ") : ""; }

/* ---------- 圖片：縮圖轉 JPEG、補邊成 IG 可接受比例 ---------- */
function scLoadImg(src) { return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("無法讀取此圖片格式")); i.src = src; }); }
async function scDecode(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: "from-image" }); }
  catch (e) {
    const u = URL.createObjectURL(blob);
    try { return await scLoadImg(u); }
    catch { throw new Error(/heic|heif/i.test(blob.type || "") ? "瀏覽器無法讀取 HEIC，請改選 JPEG／PNG（iPhone 從「照片」選取會自動轉檔）" : "無法讀取此圖片格式"); }
    finally { setTimeout(() => URL.revokeObjectURL(u), 5000); }
  }
}
const scToBlob = (c, q) => new Promise((ok) => c.toBlob((b) => ok(b), "image/jpeg", q));
/* ratio：null＝維持原比例；數字＝補白邊到該寬高比（IG 只接受 4:5～1.91:1） */
async function scProcess(blob, { ratio = null, maxEdge = 1600, maxBytes = 720000 } = {}) {
  const img = await scDecode(blob);
  const iw = img.width, ih = img.height;
  let cw = iw, ch = ih;
  if (ratio) { if (iw / ih < ratio) cw = Math.round(ih * ratio); else ch = Math.round(iw / ratio); }
  for (let edge = maxEdge; edge >= 640; edge = Math.round(edge * 0.8)) {
    const k = Math.min(1, edge / Math.max(cw, ch));
    const W = Math.round(cw * k), H = Math.round(ch * k);
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
    g.drawImage(img, Math.round((W - iw * k) / 2), Math.round((H - ih * k) / 2), Math.round(iw * k), Math.round(ih * k));
    for (const q of [0.9, 0.84, 0.78, 0.7, 0.62]) {
      const b = await scToBlob(c, q);
      if (b && b.size <= maxBytes) return { blob: b, w: W, h: H };
    }
  }
  throw new Error("圖片壓縮後仍過大");
}
const scB64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, "")); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function scUpload(blob, name, source, w = 0, h = 0) {
  const ref = db.collection(SC_UPLOADS).doc();
  const data = await scB64(blob);
  if (data.length > 1000000) throw new Error("圖片過大");
  await ref.set({ data, mime: "image/jpeg", w, h, bytes: blob.size, name: String(name || "image").slice(0, 120), source, state: "pending",
    createdAt: new Date().toISOString(), by: (auth.currentUser && auth.currentUser.email) || "" });
  return ref.id;
}
const scIgRatioOk = (w, h) => !w || !h || (w / h >= 0.8 - 0.005 && w / h <= 1.91 + 0.005);

/* ---------- 外部挑圖：Google Drive／OneDrive ---------- */
const scCfg = () => {
  const c = window.P1_PICKERS || {};
  const fb = window.FIREBASE_CONFIG || {};
  return {
    google: Object.assign({ clientId: "", apiKey: "", appId: "" }, c.google || {}, { apiKey: (c.google && c.google.apiKey) || fb.apiKey || "", appId: (c.google && c.google.appId) || fb.messagingSenderId || "" }),
    onedrive: Object.assign({ clientId: "" }, c.onedrive || {}),
  };
};
const scScripts = {};
function scScript(src) {
  if (!scScripts[src]) scScripts[src] = new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.async = true; s.onload = ok; s.onerror = () => { delete scScripts[src]; no(new Error("載入失敗：" + src)); }; document.head.appendChild(s); });
  return scScripts[src];
}
let scGTok = null; // { token, exp }
async function scGoogleToken(clientId) {
  if (scGTok && scGTok.exp > Date.now() + 60000) return scGTok.token;
  await scScript("https://accounts.google.com/gsi/client");
  return new Promise((ok, no) => {
    const tc = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: "https://www.googleapis.com/auth/drive.file",
      callback: (r) => { if (r.error) no(new Error("Google 授權失敗：" + r.error)); else { scGTok = { token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3000) * 1000 }; ok(r.access_token); } },
      error_callback: (e) => no(new Error(e && e.type === "popup_closed" ? "已取消 Google 授權" : "Google 授權失敗：" + ((e && (e.message || e.type)) || ""))),
    });
    tc.requestAccessToken({ prompt: "" });
  });
}
async function scPickGoogle() {
  const g = scCfg().google;
  if (!g.clientId) throw new Error("尚未設定 Google Drive：請在 admin/pickers-config.js 填入 Google OAuth 用戶端 ID（見 SOP 第九之五節）。");
  const token = await scGoogleToken(g.clientId);
  await scScript("https://apis.google.com/js/api.js");
  await new Promise((ok) => window.gapi.load("picker", ok));
  const P = window.google.picker;
  const docs = await new Promise((ok) => {
    const view = new P.DocsView(P.ViewId.DOCS_IMAGES).setIncludeFolders(true).setSelectFolderEnabled(false);
    const b = new P.PickerBuilder().addView(view).addView(new P.DocsView(P.ViewId.RECENTLY_PICKED))
      .enableFeature(P.Feature.MULTISELECT_ENABLED).setOAuthToken(token).setDeveloperKey(g.apiKey).setAppId(g.appId).setLocale("zh-TW")
      .setTitle("從 Google Drive 選擇圖片").setCallback((d) => { if (d.action === P.Action.PICKED) ok(d.docs || []); else if (d.action === P.Action.CANCEL) ok([]); });
    if (b.setMaxItems) b.setMaxItems(10);
    b.build().setVisible(true);
  });
  const out = [];
  for (const d of docs) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(d.id)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) throw new Error(`下載「${d.name}」失敗（HTTP ${r.status}）`);
    out.push({ blob: await r.blob(), name: d.name || d.id });
  }
  return out;
}
let scMsal = null;
async function scOneDriveToken(clientId) {
  await scScript("https://alcdn.msauth.net/browser/2.38.3/js/msal-browser.min.js");
  if (!scMsal) {
    scMsal = new window.msal.PublicClientApplication({ auth: { clientId, authority: "https://login.microsoftonline.com/consumers", redirectUri: location.origin + "/AllenI3Aurora/admin/blank.html" }, cache: { cacheLocation: "localStorage" } });
    if (scMsal.initialize) await scMsal.initialize();
  }
  const req = { scopes: ["OneDrive.ReadWrite"] };
  const acc = scMsal.getAllAccounts()[0];
  if (acc) { try { return (await scMsal.acquireTokenSilent({ ...req, account: acc })).accessToken; } catch { /* 改跳出視窗 */ } }
  const r = await scMsal.acquireTokenPopup(req);
  return r.accessToken;
}
async function scPickOneDrive() {
  const o = scCfg().onedrive;
  if (!o.clientId) throw new Error("尚未設定 OneDrive：請在 admin/pickers-config.js 填入 Microsoft 應用程式（用戶端）識別碼（見 SOP 第九之五節）。");
  const token = await scOneDriveToken(o.clientId);
  const channelId = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
  const options = { sdk: "8.0", entry: { oneDrive: { files: {} } }, authentication: {}, messaging: { origin: location.origin, channelId },
    selection: { mode: "multiple" }, typesAndSources: { mode: "files", filters: [".jpg", ".jpeg", ".png", ".webp", ".gif"], pivots: { oneDrive: true, recent: true } } };
  const win = window.open("", "P1OneDrivePicker", "width=1000,height=700");
  if (!win) throw new Error("瀏覽器擋下了 OneDrive 視窗，請允許此網站的彈出式視窗後再試。");
  const form = win.document.createElement("form");
  form.method = "POST";
  form.action = "https://onedrive.live.com/picker?" + new URLSearchParams({ filePicker: JSON.stringify(options), locale: "zh-tw" });
  const inp = win.document.createElement("input"); inp.type = "hidden"; inp.name = "access_token"; inp.value = token;
  form.appendChild(inp); win.document.body.appendChild(form); form.submit();
  const items = await new Promise((ok) => {
    let port = null;
    const done = (v) => { window.removeEventListener("message", onWin); clearInterval(poll); try { port && port.close(); } catch { /* 略過 */ } try { win.close(); } catch { /* 略過 */ } ok(v); };
    const onPort = async (ev) => {
      const m = ev.data || {};
      if (m.type !== "command") return;
      port.postMessage({ type: "acknowledge", id: m.id });
      const c = m.data || {};
      if (c.command === "authenticate") {
        try { port.postMessage({ type: "result", id: m.id, data: { result: "token", token: await scOneDriveToken(o.clientId) } }); }
        catch (e) { port.postMessage({ type: "result", id: m.id, data: { result: "error", error: { code: "tokenError", message: String(e.message || e) } } }); }
      } else if (c.command === "pick") { port.postMessage({ type: "result", id: m.id, data: { result: "success" } }); done(c.items || []); }
      else if (c.command === "close") done([]);
      else port.postMessage({ type: "result", id: m.id, data: { result: "error", error: { code: "unsupportedCommand", message: c.command } } });
    };
    const onWin = (ev) => {
      if (ev.source !== win) return;
      const m = ev.data || {};
      if (m.type === "initialize" && m.channelId === channelId && ev.ports && ev.ports[0]) {
        port = ev.ports[0]; port.addEventListener("message", onPort); port.start(); port.postMessage({ type: "activate" });
      }
    };
    window.addEventListener("message", onWin);
    const poll = setInterval(() => { if (win.closed) done([]); }, 800);
  });
  const out = [];
  for (const it of items) {
    const ep = it["@sharePoint.endpoint"] || "https://graph.microsoft.com/v1.0";
    const driveId = it.parentReference && it.parentReference.driveId;
    const meta = await fetch(`${ep}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(it.id)}`, { headers: { Authorization: "Bearer " + token } }).then((r) => r.ok ? r.json() : Promise.reject(new Error(`讀取 OneDrive 檔案資訊失敗（HTTP ${r.status}）`)));
    const dl = meta["@content.downloadUrl"] || meta["@microsoft.graph.downloadUrl"];
    if (!dl) throw new Error(`「${it.name || it.id}」沒有下載網址`);
    const r = await fetch(dl);
    if (!r.ok) throw new Error(`下載「${it.name || it.id}」失敗（HTTP ${r.status}）`);
    out.push({ blob: await r.blob(), name: meta.name || it.name || it.id });
  }
  return out;
}

/* ---------- 草稿 ---------- */
function scBlank() {
  return { title: "", text: "", link: "", platforms: { fb: true, ig: true, th: true }, vary: { fb: false, ig: false, th: false }, variants: { fb: "", ig: "", th: "" },
    images: [], mode: "now", when: scTpInput(Date.now() + 3600000) };
}
function scRestore() {
  try { const x = JSON.parse(localStorage.getItem(SC_DRAFT_KEY) || "null"); if (x && typeof x === "object") return Object.assign(scBlank(), x, { images: (x.images || []).filter((i) => i.ref || i.url).map((i) => ({ ...i, status: i.url ? "ready" : "pending" })) }); } catch { /* 略過 */ }
  return scBlank();
}
const scCaption = (s, ch) => (s.vary[ch] ? s.variants[ch] : s.text).trim();
const scImgsFor = (s, ch) => s.images.filter((i) => i.on[ch] && i.status !== "error");
const scSrc = (i) => i.url || scLocal[i.id] || "";
const scPublishRef = (i) => i.url || (i.id ? SC_REF + i.id : "");

/* ---------- 預覽 ---------- */
const PV = { font: "-apple-system, 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', system-ui, sans-serif" };
function ScIcon({ d, size = 22 }) { return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>; }
const IC = {
  heart: "M12 21s-7.5-4.6-9.5-9.3C1.2 8.4 3.4 5 6.9 5c2 0 3.4 1.1 5.1 3 1.7-1.9 3.1-3 5.1-3 3.5 0 5.7 3.4 4.4 6.7C19.5 16.4 12 21 12 21z",
  comment: "M20.5 12a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.1-4.2A8.5 8.5 0 1 1 20.5 12z",
  send: "M21.5 3.5 10.5 13.5M21.5 3.5l-7 17-4-7-7-4z",
  save: "M6 3.5h12v17l-6-4.5-6 4.5z",
  repost: "M17 2.5l3.5 3.5L17 9.5M20.5 6H8a4.5 4.5 0 0 0-4.5 4.5V12M7 21.5 3.5 18 7 14.5M3.5 18H16a4.5 4.5 0 0 0 4.5-4.5V12",
};
function ScRich({ text, tagColor }) {
  const parts = String(text || "").split(/(#[^\s#]+|https?:\/\/\S+)/g);
  return parts.map((p, i) => /^#/.test(p) || /^https?:/.test(p) ? <span key={i} style={{ color: tagColor }}>{p}</span> : <React.Fragment key={i}>{p}</React.Fragment>);
}
function ScCarousel({ srcs, ratio, dots }) {
  const [i, setI] = useState(0);
  useEffect(() => { if (i >= srcs.length) setI(0); }, [srcs.length]);
  if (!srcs.length) return null;
  const btn = (side) => ({ position: "absolute", top: "50%", [side]: 8, transform: "translateY(-50%)", width: 28, height: 28, borderRadius: 14, border: 0, background: "rgba(255,255,255,.85)", color: "#262626", cursor: "pointer", fontSize: 15, lineHeight: "28px", padding: 0 });
  return (
    <div>
      <div style={{ position: "relative", width: "100%", aspectRatio: String(ratio), background: "#efefef", overflow: "hidden" }}>
        {srcs[i] ? <img src={srcs[i]} alt={`圖 ${i + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} onError={scImgErr} />
          : <div style={{ display: "grid", placeItems: "center", height: "100%", color: "#8e8e8e", fontSize: 13 }}>圖片處理中…</div>}
        {srcs.length > 1 ? <span style={{ position: "absolute", top: 10, right: 10, padding: "2px 8px", borderRadius: 12, background: "rgba(0,0,0,.6)", color: "#fff", fontSize: 12 }}>{i + 1}/{srcs.length}</span> : null}
        {i > 0 ? <button type="button" aria-label="上一張" style={btn("left")} onClick={() => setI(i - 1)}>‹</button> : null}
        {i < srcs.length - 1 ? <button type="button" aria-label="下一張" style={btn("right")} onClick={() => setI(i + 1)}>›</button> : null}
      </div>
      {dots && srcs.length > 1 ? <div style={{ display: "flex", justifyContent: "center", gap: 4, padding: "8px 0 0" }}>{srcs.map((_, k) => <span key={k} style={{ width: 6, height: 6, borderRadius: 3, background: k === i ? "#0095f6" : "#c7c7c7" }} />)}</div> : null}
    </div>
  );
}
function ScIgPreview({ caption, imgs }) {
  const [more, setMore] = useState(false);
  const first = imgs[0];
  const r = first && first.w && first.h ? Math.min(1.91, Math.max(0.8, first.w / first.h)) : 1;
  const long = caption.split("\n").length > 2 || scLen(caption) > 90;
  return (
    <div style={{ background: "#fff", color: "#262626", fontFamily: PV.font, fontSize: 14, borderRadius: 12, overflow: "hidden", border: "1px solid #dbdbdb", maxWidth: 470, width: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px" }}>
        <span style={{ padding: 2, borderRadius: "50%", background: "linear-gradient(45deg,#feda75,#fa7e1e,#d62976,#962fbf,#4f5bd5)" }}><img src={SC_AVATAR} alt="" style={{ width: 30, height: 30, borderRadius: "50%", border: "2px solid #fff", display: "block", objectFit: "cover" }} /></span>
        <strong style={{ fontSize: 13.5 }}>{SC_HANDLE}</strong><span style={{ flex: 1 }} /><span style={{ fontSize: 18, letterSpacing: 1 }}>···</span>
      </div>
      {imgs.length ? <ScCarousel srcs={imgs.map(scSrc)} ratio={r} dots /> : <div style={{ aspectRatio: "1", display: "grid", placeItems: "center", background: "#fafafa", color: "#ed4956", fontSize: 13, padding: 20, textAlign: "center" }}>Instagram 貼文必須至少一張圖</div>}
      <div style={{ display: "flex", gap: 14, padding: "10px 12px 4px" }}><ScIcon d={IC.heart} /><ScIcon d={IC.comment} /><ScIcon d={IC.send} /><span style={{ flex: 1 }} /><ScIcon d={IC.save} /></div>
      <div style={{ padding: "4px 12px 14px", lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
        {caption ? <>
          <div style={!more && long ? { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } : null}><strong>{SC_HANDLE}</strong> <ScRich text={caption} tagColor="#00376b" /></div>
          {long ? <button type="button" onClick={() => setMore(!more)} style={{ border: 0, background: "none", color: "#737373", padding: 0, cursor: "pointer", font: "inherit" }}>{more ? "收合" : "更多"}</button> : null}
        </> : <span style={{ color: "#8e8e8e" }}>（尚無文案）</span>}
        <div style={{ color: "#737373", fontSize: 11, marginTop: 6, letterSpacing: ".02em" }}>剛剛</div>
      </div>
    </div>
  );
}
function ScThreadsPreview({ caption, imgs }) {
  return (
    <div style={{ background: "#fff", color: "#000", fontFamily: PV.font, fontSize: 15, borderRadius: 12, border: "1px solid #e5e5e5", maxWidth: 500, width: "100%", padding: "14px 14px 12px", boxSizing: "border-box" }}>
      <div style={{ display: "flex", gap: 10 }}>
        <img src={SC_AVATAR} alt="" style={{ width: 36, height: 36, borderRadius: "50%", objectFit: "cover", flex: "none" }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", gap: 6, alignItems: "baseline" }}><strong style={{ fontSize: 14.5 }}>{SC_HANDLE}</strong><span style={{ color: "#999", fontSize: 13.5 }}>剛剛</span><span style={{ flex: 1 }} /><span style={{ color: "#999" }}>···</span></div>
          <div style={{ marginTop: 2, lineHeight: 1.45, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{caption ? <ScRich text={caption} tagColor="#0064e0" /> : <span style={{ color: "#999" }}>（尚無文字）</span>}</div>
          {imgs.length ? (
            <div style={{ display: "flex", gap: 6, overflowX: "auto", marginTop: 10, paddingBottom: 2 }}>
              {imgs.map((im, k) => {
                const ar = im.w && im.h ? im.w / im.h : 1;
                const h = imgs.length === 1 ? undefined : 240;
                return scSrc(im)
                  ? <img key={im.key} src={scSrc(im)} alt={`圖 ${k + 1}`} style={imgs.length === 1 ? { width: "100%", maxHeight: 420, objectFit: "cover", borderRadius: 10, border: "1px solid #eee" } : { height: h, width: Math.round(h * ar), flex: "none", objectFit: "cover", borderRadius: 10, border: "1px solid #eee" }} onError={scImgErr} />
                  : <div key={im.key} style={{ height: 240, width: 180, flex: "none", borderRadius: 10, background: "#f2f2f2", display: "grid", placeItems: "center", color: "#999", fontSize: 12 }}>處理中…</div>;
              })}
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 18, marginTop: 10, color: "#424242" }}><ScIcon d={IC.heart} size={20} /><ScIcon d={IC.comment} size={20} /><ScIcon d={IC.repost} size={20} /><ScIcon d={IC.send} size={20} /></div>
        </div>
      </div>
    </div>
  );
}

/* ---------- 驗證 ---------- */
function scValidate(s, autoOff) {
  const errs = [], warns = [];
  const chans = SC_CH.filter((c) => s.platforms[c.id]);
  if (!chans.length) errs.push("請至少選一個平台。");
  if (s.images.some((i) => i.status === "uploading")) errs.push("圖片還在處理中，請稍候。");
  if (s.link.trim() && !/^https?:\/\/\S+$/i.test(s.link.trim())) errs.push("連結需為完整網址（https://…）。");
  for (const c of chans) {
    const cap = scCaption(s, c.id), imgs = scImgsFor(s, c.id);
    if (scLen(cap) > c.limit) errs.push(`${c.name} 文字 ${scLen(cap).toLocaleString()} 字，超過 ${c.limit.toLocaleString()} 字上限。`);
    if (imgs.length > c.maxImg) errs.push(`${c.name} 最多 ${c.maxImg} 張圖（目前 ${imgs.length} 張）。`);
    if (c.id === "fb" && !cap && !imgs.length) errs.push("Facebook 需要文字或圖片。");
    if (c.id === "th" && !cap && !imgs.length) errs.push("Threads 需要文字或圖片。");
    if (c.id === "ig") {
      if (!imgs.length) errs.push("Instagram 必須至少一張圖。");
      const bad = imgs.filter((i) => !scIgRatioOk(i.w, i.h));
      if (bad.length) errs.push(`Instagram 只接受 4:5～1.91:1 的圖，有 ${bad.length} 張比例不符：請在圖片上按「IG 補邊」。`);
      if (scTags(cap).length > 30) errs.push(`Instagram 最多 30 個 Hashtag（目前 ${scTags(cap).length} 個）。`);
    }
    if (c.id === "th" && scTags(cap).length > 1) warns.push("Threads 一則貼文只會把第一個 # 標籤當主題標籤，其餘是一般文字。");
    if (autoOff.includes(c.id)) warns.push(`${c.name} 目前設為「手動發布」：核准後排程器不會送出，請用完成畫面的手動發布套件自行貼文，再到 PilotOne 審核標記已手動發布。`);
  }
  if (s.platforms.ig && s.link.trim()) warns.push("Instagram 貼文裡的連結無法點擊，連結只會接在 Facebook 文案後面。");
  if (s.mode === "schedule") {
    const iso = scTpToIso(s.when);
    if (!iso) errs.push("請選擇發布時間。");
    else if (Date.parse(iso) < Date.now() + 60000) errs.push("排程時間已過，請改選未來時間或改用「直接發布」。");
  }
  return { errs, warns };
}

/* ---------- 主元件 ---------- */
function SocialComposerPanel({ onReview }) {
  const [s, setS] = useState(scRestore);
  const [pv, setPv] = useState("fb");
  const [pane, setPane] = useState("edit"); // 窄螢幕：edit／preview
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [settings, setSettings] = useState(null);
  const [done, setDone] = useState(null); // 送出結果（含手動發布套件）
  const [urlIn, setUrlIn] = useState("");
  const [picking, setPicking] = useState("");
  const fileRef = useRef(null), camRef = useRef(null);
  const who = (auth && auth.currentUser && auth.currentUser.email) || "";
  const isOwner = who === OWNER_EMAIL;
  const autoOff = settings ? socAutoOff(settings) : [];
  const cfg = scCfg();

  useEffect(() => { db.doc(SOC_SETTINGS_DOC).get().then((d) => setSettings(d.exists ? d.data() : {})).catch(() => setSettings({})); }, []);
  /* 草稿自動存在這台裝置（圖只存上傳 id／網址） */
  useEffect(() => {
    const t = setTimeout(() => { try { localStorage.setItem(SC_DRAFT_KEY, JSON.stringify({ ...s, images: s.images.filter((i) => i.status !== "error" && (i.id || i.url)).map(({ key, id, url, name, w, h, on, source }) => ({ key, id, url, name, w, h, on, source })) })); } catch { /* 略過 */ } }, 400);
    return () => clearTimeout(t);
  }, [s]);
  /* 追蹤上傳託管狀態：託管完成後改用正式網址；重新整理後補回本機預覽 */
  const watchKey = s.images.filter((i) => i.id && !i.url).map((i) => i.id).join(",");
  useEffect(() => {
    if (!watchKey) return;
    const offs = watchKey.split(",").map((id) => db.collection(SC_UPLOADS).doc(id).onSnapshot((d) => {
      if (!d.exists) { setImg(id, { status: "error", error: "上傳紀錄不存在，請移除後重新加入" }); return; }
      const x = d.data();
      if (!scLocal[id] && x.data) scLocal[id] = "data:image/jpeg;base64," + x.data;
      if (x.state === "hosted" && x.url) setImg(id, { url: x.url, status: "ready" });
      else if (x.state === "failed") setImg(id, { status: "error", error: x.error || "託管失敗" });
      else setImg(id, { status: "pending" });
    }, () => {}));
    return () => offs.forEach((f) => f());
  }, [watchKey]);

  const set = (k, v) => setS((x) => ({ ...x, [k]: v }));
  function setImg(id, patch) { setS((x) => ({ ...x, images: x.images.map((i) => (i.id === id || i.key === id ? { ...i, ...patch } : i)) })); }
  const fail = (e) => setMsg({ err: String((e && e.message) || e), ok: "" });

  /* 加入圖片：先放「處理中」卡，縮圖上傳後補上 id */
  async function addBlobs(list, source) {
    if (!list.length) return;
    const on = { fb: true, ig: true, th: true };
    const cards = list.map((f, k) => ({ key: "k" + Date.now() + "_" + k, name: f.name, source, status: "uploading", on: { ...on } }));
    setS((x) => ({ ...x, images: [...x.images, ...cards] }));
    for (let k = 0; k < list.length; k++) {
      const key = cards[k].key;
      try {
        const p = await scProcess(list[k].blob);
        const id = await scUpload(p.blob, list[k].name, source, p.w, p.h);
        scLocal[id] = URL.createObjectURL(p.blob);
        setImg(key, { id, w: p.w, h: p.h, status: "pending", blobSize: p.blob.size });
      } catch (e) { setImg(key, { status: "error", error: (e && e.message) || String(e) }); }
    }
  }
  const onFiles = (e) => { const fs = [...(e.target.files || [])].map((f) => ({ blob: f, name: f.name })); e.target.value = ""; addBlobs(fs, "local"); };
  async function pick(kind) {
    setPicking(kind); setMsg({ err: "", ok: "" });
    try {
      const got = kind === "gdrive" ? await scPickGoogle() : await scPickOneDrive();
      if (got.length) await addBlobs(got, kind);
    } catch (e) { fail(e); }
    setPicking("");
  }
  async function addUrl() {
    const u = urlIn.trim();
    if (!/^https:\/\/\S+$/i.test(u)) { fail("圖片網址需為 https:// 開頭、可公開下載。"); return; }
    const card = { key: "u" + Date.now(), url: u, name: u.split("/").pop(), source: "url", status: "ready", on: { fb: true, ig: true, th: true } };
    try { const im = await scLoadImg(u); card.w = im.naturalWidth; card.h = im.naturalHeight; } catch { /* 預覽載不到仍可加入，由平台下載 */ }
    setS((x) => ({ ...x, images: [...x.images, card] })); setUrlIn("");
  }
  /* IG 補邊：依原圖比例補白邊到 4:5 或 1.91:1，另存一張只給 IG 用，原圖改只給 FB／Threads */
  async function padForIg(im) {
    try {
      const src = scSrc(im); if (!src) throw new Error("圖片尚未載入");
      const blob = await (await fetch(src)).blob();
      const ratio = im.w / im.h < 0.8 ? 0.8 : 1.91;
      setImg(im.key, { on: { ...im.on, ig: false } });
      const key = "p" + Date.now();
      setS((x) => { const idx = x.images.findIndex((i) => i.key === im.key); const a = [...x.images]; a.splice(idx + 1, 0, { key, name: "IG_" + (im.name || "image"), source: im.source === "url" ? "local" : im.source, status: "uploading", on: { fb: false, ig: true, th: false } }); return { ...x, images: a }; });
      const p = await scProcess(blob, { ratio });
      const id = await scUpload(p.blob, "IG_" + (im.name || "image"), im.source === "url" ? "local" : im.source, p.w, p.h);
      scLocal[id] = URL.createObjectURL(p.blob);
      setImg(key, { id, w: p.w, h: p.h, status: "pending" });
    } catch (e) { fail("IG 補邊失敗：" + ((e && e.message) || e)); }
  }
  const move = (k, d) => setS((x) => { const a = [...x.images]; const j = k + d; if (j < 0 || j >= a.length) return x; [a[k], a[j]] = [a[j], a[k]]; return { ...x, images: a }; });
  const remove = (im) => { setS((x) => ({ ...x, images: x.images.filter((i) => i.key !== im.key) })); if (im.id && im.status !== "ready") db.collection(SC_UPLOADS).doc(im.id).delete().catch(() => {}); };
  const toggleOn = (im, ch) => setImg(im.key, { on: { ...im.on, [ch]: !im.on[ch] } });

  const v = useMemo(() => scValidate(s, autoOff), [s, settings]);
  const chosen = SC_CH.filter((c) => s.platforms[c.id]);

  async function submit() {
    setMsg({ err: "", ok: "" });
    if (!isOwner) { fail(`目前登入非管理者帳號（${OWNER_EMAIL}），無法送出。`); return; }
    if (v.errs.length) { fail(v.errs[0]); return; }
    const mode = s.mode;
    const iso = mode === "schedule" ? scTpToIso(s.when) : new Date().toISOString();
    const names = chosen.map((c) => c.name).join("、");
    if (mode === "now" && !window.confirm(`確認直接發布到 ${names}？排程器約 2～5 分鐘內送出，送出後即公開。`)) return;
    setBusy(true);
    const now = new Date().toISOString();
    const approve = mode !== "review";
    const ch = (id) => {
      const imgs = scImgsFor(s, id).map(scPublishRef).filter(Boolean);
      const base = { enabled: !!s.platforms[id], caption: scCaption(s, id), imageUrls: imgs, state: approve && s.platforms[id] ? "approved" : "draft", attempts: 0, error: null };
      return id === "fb" ? { ...base, link: s.link.trim(), postId: null } : { ...base, containerId: null };
    };
    const first = (s.title.trim() || s.text.trim().split("\n")[0] || "社群貼文").slice(0, 60);
    const thumbs = SC_CH.map((c) => scImgsFor(s, c.id)[0]).filter(Boolean);
    const doc = {
      title: first, imageUrl: thumbs.length ? scPublishRef(thumbs[0]) : "", note: "", scheduledAt: approve ? iso : "",
      queueState: approve ? "pending" : "draft", source: { type: "composer" },
      fb: ch("fb"), ig: ch("ig"), th: ch("th"),
      yt: { enabled: false, state: "draft", attempts: 0, error: null }, pc: { enabled: false, state: "draft", attempts: 0, error: null },
      lock: { by: null, at: null },
      hub: { stage: "review", body: s.text, hashtags: "", category: "", categories: [], platforms: { fb: !!s.platforms.fb, ig: !!s.platforms.ig, th: !!s.platforms.th, yt: false, pc: false },
        variants: { fb: s.vary.fb ? s.variants.fb : "", ig: s.vary.ig ? s.variants.ig : "", th: s.vary.th ? s.variants.th : "", yt: "", pc: "" } },
      createdAt: now, updatedAt: now,
    };
    if (approve) doc.review = { approvedAt: now, by: who };
    try {
      const ref = await db.collection(SOC_COLL).add(doc);
      if (approve && window.socRequestPublishRun) await window.socRequestPublishRun(who, { from: "新增社群貼文", titles: [first], channels: chosen.map((c) => c.id), at: iso });
      const manual = chosen.filter((c) => approve && autoOff.includes(c.id)).map((c) => ({ ch: c.id, name: c.name, caption: scCaption(s, c.id) + (c.id === "fb" && s.link.trim() ? "\n\n" + s.link.trim() : ""), imgs: scImgsFor(s, c.id) }));
      setDone({ id: ref.id, mode, iso, names, manual, pendingUploads: s.images.some((i) => !i.url && i.status !== "error") });
      setS(scBlank()); try { localStorage.removeItem(SC_DRAFT_KEY); } catch { /* 略過 */ }
    } catch (e) { fail("送出失敗：" + errText(e)); }
    setBusy(false);
  }

  /* ---------- 版面 ---------- */
  const card = { background: "var(--night-800)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg, 14px)", padding: 16, display: "flex", flexDirection: "column", gap: 12, minWidth: 0 };
  const h3 = { margin: 0, fontFamily: "var(--font-display)", fontSize: 15, color: "var(--text-1)" };
  const small = { fontSize: 12, color: "var(--text-3)", lineHeight: 1.6 };
  const chip = (on, color) => ({ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 12px", borderRadius: 999, cursor: "pointer", font: "inherit", fontSize: 13.5, fontWeight: 700,
    border: "1px solid " + (on ? color : "var(--border)"), background: on ? "color-mix(in srgb, " + color + " 22%, transparent)" : "var(--night-850)", color: on ? "var(--text-1)" : "var(--text-3)", minHeight: 40 });

  if (done) return <ScDone done={done} onReview={onReview} onNew={() => { setDone(null); setMsg({ err: "", ok: "" }); }} />;

  const previewCh = s.platforms[pv] ? pv : (chosen[0] && chosen[0].id) || "fb";
  const pvCap = scCaption(s, previewCh), pvImgs = scImgsFor(s, previewCh);
  const preview = (
    <div className="sc-pv" style={{ ...card, gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3 style={h3}>預覽</h3><span style={{ flex: 1 }} />
        <div role="tablist" aria-label="預覽平台" style={{ display: "flex", gap: 4, background: "var(--night-850)", padding: 3, borderRadius: 999, border: "1px solid var(--border)" }}>
          {SC_CH.map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={previewCh === c.id} disabled={!s.platforms[c.id]} onClick={() => setPv(c.id)}
              style={{ border: 0, borderRadius: 999, padding: "6px 12px", cursor: s.platforms[c.id] ? "pointer" : "not-allowed", font: "inherit", fontSize: 12.5, fontWeight: 700,
                background: previewCh === c.id ? "var(--aurora-gradient)" : "transparent", color: previewCh === c.id ? "var(--text-on-accent)" : s.platforms[c.id] ? "var(--text-2)" : "var(--text-4)" }}>{c.short}</button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "center" }}>
        {!chosen.length ? <div style={small}>請先選擇發布平台。</div>
          : previewCh === "fb" ? <SocFbPreview p={{ title: s.title, scheduledAt: s.mode === "schedule" ? scTpToIso(s.when) : "", fb: { caption: pvCap, link: s.link.trim(), imageUrls: pvImgs.map(scSrc).filter(Boolean) } }} />
          : previewCh === "ig" ? <ScIgPreview caption={pvCap} imgs={pvImgs} />
          : <ScThreadsPreview caption={pvCap} imgs={pvImgs} />}
      </div>
      <div style={{ ...small, textAlign: "center" }}>{SC_CH.find((c) => c.id === previewCh).name}・{scLen(pvCap).toLocaleString()} / {SC_CH.find((c) => c.id === previewCh).limit.toLocaleString()} 字・{pvImgs.length} 張圖{autoOff.includes(previewCh) ? "・目前手動發布" : ""}</div>
    </div>
  );

  return (
    <div className="sc-root">
      <style>{SC_CSS}</style>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ flex: "1 1 240px" }}>
          <h2 style={{ fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 22, margin: 0 }}>新增社群貼文</h2>
          <div style={small}>一份文案同時發 Facebook／Instagram／Threads，可逐平台微調並即時預覽。草稿自動存在這台裝置。</div>
        </div>
        <button type="button" className="ad-btn ghost" onClick={() => { if (window.confirm("清空目前的草稿？")) { setS(scBlank()); setMsg({ err: "", ok: "" }); } }}>清空</button>
      </div>

      <div className="sc-seg" role="tablist" aria-label="編輯或預覽">
        <button type="button" role="tab" aria-selected={pane === "edit"} onClick={() => setPane("edit")}>編輯</button>
        <button type="button" role="tab" aria-selected={pane === "preview"} onClick={() => setPane("preview")}>預覽 {chosen.map((c) => c.short).join("／")}</button>
      </div>

      <div className="sc-grid" data-pane={pane}>
        <div className="sc-edit" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
          <section style={card} aria-label="發布平台">
            <h3 style={h3}>發布到</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {SC_CH.map((c) => (
                <button key={c.id} type="button" aria-pressed={!!s.platforms[c.id]} style={chip(s.platforms[c.id], c.color)} onClick={() => set("platforms", { ...s.platforms, [c.id]: !s.platforms[c.id] })}>
                  <span aria-hidden="true">{s.platforms[c.id] ? "✓" : "＋"}</span>{c.name}
                  {autoOff.includes(c.id) ? <span style={{ fontSize: 10.5, color: "var(--warning)", fontWeight: 700 }}>手動</span> : null}
                </button>
              ))}
            </div>
            {autoOff.length ? <div style={{ ...small, color: "var(--warning)" }}>{autoOff.map((c) => SC_CH.find((x) => x.id === c).name).join("、")} 目前在「PilotOne 審核 → 自動發布設定」設為手動發布，核准後由你自行貼文。</div> : null}
          </section>

          <section style={card} aria-label="文案">
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}><h3 style={h3}>文案</h3><span style={{ flex: 1 }} /><span style={small}>{scLen(s.text).toLocaleString()} 字・{scTags(s.text).length} 個 #</span></div>
            <textarea className="ad-in sc-ta" aria-label="共用文案" value={s.text} onChange={(e) => set("text", e.target.value)} placeholder={"寫下要發布的內容…\n\n#艾倫報報 #AI"} />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {chosen.map((c) => {
                const n = scLen(scCaption(s, c.id)), over = n > c.limit;
                return <span key={c.id} style={{ fontSize: 11.5, padding: "3px 9px", borderRadius: 999, border: "1px solid " + (over ? "var(--danger)" : "var(--border)"), color: over ? "var(--danger)" : "var(--text-3)" }}>{c.short} {n.toLocaleString()}/{c.limit.toLocaleString()}</span>;
              })}
            </div>
            <div><label className="ad-lbl" htmlFor="sc-link">連結（選填，接在 Facebook 文案後面）</label>
              <input id="sc-link" className="ad-in" inputMode="url" value={s.link} onChange={(e) => set("link", e.target.value)} placeholder="https://…" /></div>
            <div><label className="ad-lbl" htmlFor="sc-title">內部標題（選填，只顯示在內容庫）</label>
              <input id="sc-title" className="ad-in" value={s.title} onChange={(e) => set("title", e.target.value)} placeholder="預設取文案第一行" /></div>
            <details className="sc-vary">
              <summary>逐平台微調文案 {SC_CH.filter((c) => s.vary[c.id]).length ? `（已微調 ${SC_CH.filter((c) => s.vary[c.id]).map((c) => c.short).join("、")}）` : ""}</summary>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
                {chosen.map((c) => (
                  <div key={c.id}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-2)", cursor: "pointer" }}>
                      <input type="checkbox" checked={!!s.vary[c.id]} onChange={(e) => setS((x) => ({ ...x, vary: { ...x.vary, [c.id]: e.target.checked }, variants: { ...x.variants, [c.id]: x.variants[c.id] || x.text } }))} />
                      {c.name} 使用專屬文案
                    </label>
                    {s.vary[c.id] ? <textarea className="ad-in sc-ta" style={{ minHeight: 110, marginTop: 6 }} aria-label={c.name + " 專屬文案"} value={s.variants[c.id]} onChange={(e) => set("variants", { ...s.variants, [c.id]: e.target.value })} /> : null}
                  </div>
                ))}
              </div>
            </details>
          </section>

          <section style={card} aria-label="圖片">
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}><h3 style={h3}>圖片</h3><span style={{ flex: 1 }} /><span style={small}>{s.images.length} 張・可複選、排序</span></div>
            <div className="sc-src">
              <button type="button" className="ad-btn" onClick={() => fileRef.current && fileRef.current.click()}>📁 本機／相簿</button>
              <button type="button" className="ad-btn sc-cam" onClick={() => camRef.current && camRef.current.click()}>📷 拍照</button>
              <button type="button" className="ad-btn" disabled={!!picking} onClick={() => pick("gdrive")} title={cfg.google.clientId ? "從 Google Drive 選圖" : "尚未設定 Google OAuth 用戶端 ID"}>{picking === "gdrive" ? "開啟中…" : "Google Drive"}</button>
              <button type="button" className="ad-btn" disabled={!!picking} onClick={() => pick("onedrive")} title={cfg.onedrive.clientId ? "從 OneDrive 選圖" : "尚未設定 Microsoft 應用程式識別碼"}>{picking === "onedrive" ? "開啟中…" : "OneDrive"}</button>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onFiles} />
              <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input className="ad-in" inputMode="url" aria-label="圖片網址" value={urlIn} onChange={(e) => setUrlIn(e.target.value)} placeholder="或貼上公開圖片網址 https://…" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addUrl(); } }} />
              <button type="button" className="ad-btn" onClick={addUrl} style={{ whiteSpace: "nowrap" }}>加入</button>
            </div>
            {(!cfg.google.clientId || !cfg.onedrive.clientId) ? <div style={small}>手機上按「本機／相簿」也能從「檔案」App 裡的 Google Drive、OneDrive 選圖。{!cfg.google.clientId || !cfg.onedrive.clientId ? "直接連 Google Drive／OneDrive 需先完成一次性設定（SOP 第九之五節）。" : ""}</div> : null}
            {s.images.length ? (
              <div className="sc-imgs">
                {s.images.map((im, k) => {
                  const src = scSrc(im);
                  const igBad = im.on.ig && s.platforms.ig && !scIgRatioOk(im.w, im.h);
                  return (
                    <div key={im.key} className="sc-img" style={{ borderColor: im.status === "error" || igBad ? "var(--danger)" : "var(--border)" }}>
                      <div style={{ position: "relative", aspectRatio: "1", background: "var(--night-700)", borderRadius: 8, overflow: "hidden" }}>
                        {src ? <img src={src} alt={im.name || ""} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} onError={scImgErr} /> : null}
                        <span style={{ position: "absolute", left: 6, top: 6, fontSize: 11, padding: "1px 7px", borderRadius: 999, background: "rgba(0,0,0,.65)", color: "#fff" }}>{k + 1}</span>
                        {im.status !== "ready" ? <span style={{ position: "absolute", left: 6, bottom: 6, right: 6, fontSize: 10.5, padding: "2px 6px", borderRadius: 6, background: im.status === "error" ? "rgba(160,20,20,.85)" : "rgba(0,0,0,.65)", color: "#fff" }}>
                          {im.status === "uploading" ? "處理中…" : im.status === "pending" ? "已上傳・待託管" : "失敗"}</span> : null}
                      </div>
                      {im.status === "error" ? <div style={{ fontSize: 11, color: "var(--danger)", lineHeight: 1.4 }}>{im.error}</div> : null}
                      <div style={{ display: "flex", gap: 4 }}>
                        {SC_CH.filter((c) => s.platforms[c.id]).map((c) => (
                          <button key={c.id} type="button" aria-pressed={!!im.on[c.id]} title={(im.on[c.id] ? "不要" : "要") + "發到 " + c.name} onClick={() => toggleOn(im, c.id)}
                            style={{ flex: 1, padding: "4px 0", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer", border: "1px solid " + (im.on[c.id] ? c.color : "var(--border)"), background: im.on[c.id] ? "color-mix(in srgb, " + c.color + " 25%, transparent)" : "transparent", color: im.on[c.id] ? "var(--text-1)" : "var(--text-4)" }}>{c.short}</button>
                        ))}
                      </div>
                      {igBad ? <button type="button" className="ad-btn" style={{ padding: "4px 6px", fontSize: 11.5 }} onClick={() => padForIg(im)}>IG 補邊</button> : null}
                      <div style={{ display: "flex", gap: 4 }}>
                        <button type="button" className="sc-mini" aria-label="往前" disabled={k === 0} onClick={() => move(k, -1)}>←</button>
                        <button type="button" className="sc-mini" aria-label="往後" disabled={k === s.images.length - 1} onClick={() => move(k, 1)}>→</button>
                        <button type="button" className="sc-mini" aria-label="移除" style={{ color: "var(--danger)" }} onClick={() => remove(im)}>✕</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : <div style={small}>Instagram 必須有圖；Facebook、Threads 可純文字。</div>}
          </section>

          <section style={card} aria-label="發布方式">
            <h3 style={h3}>發布方式</h3>
            <div className="sc-modes">
              {[["now", "直接發布", "核准並立即送出（約 2～5 分鐘）"], ["schedule", "排程發布", "指定台北時間自動發布"], ["review", "送交審核", "先存成待審，之後在 PilotOne 審核"]].map(([id, t, d]) => (
                <label key={id} className="sc-mode" data-on={s.mode === id ? "1" : "0"}>
                  <input type="radio" name="sc-mode" checked={s.mode === id} onChange={() => set("mode", id)} />
                  <span><strong>{t}</strong><span>{d}</span></span>
                </label>
              ))}
            </div>
            {s.mode === "schedule" ? <div><label className="ad-lbl" htmlFor="sc-when">發布時間（台北）</label><input id="sc-when" type="datetime-local" className="ad-in" value={s.when} onChange={(e) => set("when", e.target.value)} /></div> : null}
          </section>
          {v.warns.length ? <ul style={{ margin: 0, paddingLeft: 18, ...small, color: "var(--illumination)" }}>{v.warns.map((w) => <li key={w}>{w}</li>)}</ul> : null}
        </div>
        <div className="sc-side">{preview}</div>
      </div>

      <div className="sc-bar">
        <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: msg.err ? "var(--danger)" : msg.ok ? "var(--success)" : v.errs.length ? "var(--text-3)" : "var(--success)", overflow: "hidden", textOverflow: "ellipsis" }}>
          {msg.err || msg.ok || (v.errs.length ? "尚需：" + v.errs[0] : "✓ 可以送出")}
        </div>
        <button type="button" className="ad-btn primary" disabled={busy || !isOwner} onClick={submit} style={{ minHeight: 44, padding: "10px 18px" }}>
          {busy ? "送出中…" : s.mode === "now" ? "直接發布" : s.mode === "schedule" ? "排程發布" : "送交審核"}
        </button>
      </div>
    </div>
  );
}

/* 送出完成：結果＋手動發布套件（自動發布關閉的平台） */
function ScDone({ done, onNew, onReview }) {
  const [copied, setCopied] = useState("");
  const review = (window.PILOTONE ? "" : "/AllenI3Aurora/admin/pilotone/") + "#review";
  const copy = async (t, k) => { try { await navigator.clipboard.writeText(t); setCopied(k); setTimeout(() => setCopied(""), 2000); } catch (e) { window.prompt("請手動複製：", t); } };
  const dl = async (m) => {
    for (let i = 0; i < m.imgs.length; i++) {
      const src = scSrc(m.imgs[i]); if (!src) continue;
      try {
        const b = await (await fetch(src)).blob(); const href = URL.createObjectURL(b);
        const a = document.createElement("a"); a.href = href; a.download = `PilotOne_${m.ch.toUpperCase()}_${String(i + 1).padStart(2, "0")}.jpg`; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 30000); await new Promise((ok) => setTimeout(ok, 350));
      } catch (e) { window.open(src, "_blank", "noopener"); }
    }
  };
  const head = done.mode === "now" ? "已核准直接發布 ✓" : done.mode === "schedule" ? `已排程 ✓ 台北 ${scTpLabel(done.iso)} 發布` : "已送交審核 ✓";
  return (
    <div className="sc-root" style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 760 }}>
      <style>{SC_CSS}</style>
      <div style={{ background: "var(--night-800)", border: "1px solid var(--border-aurora, var(--border))", borderRadius: 14, padding: 18 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", color: "var(--text-1)", fontSize: 20 }}>{head}</h2>
        <div style={{ color: "var(--text-3)", fontSize: 13, lineHeight: 1.7, marginTop: 6 }}>
          {done.mode === "review" ? "已寄出 PilotOne 待審核通知，可在「PilotOne 審核」核准。" : `平台：${done.names}。`}
          {done.pendingUploads ? "上傳的圖片會在排程器下一輪（約 2 分鐘）託管成公開網址後才送出。" : ""}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          <button type="button" className="ad-btn primary" onClick={onNew}>＋ 再發一則</button>
          {onReview ? <button type="button" className="ad-btn ghost" onClick={onReview}>到 PilotOne 審核查看</button> : <a className="ad-btn ghost" href={review} style={{ textDecoration: "none" }}>到 PilotOne 審核查看</a>}
        </div>
      </div>
      {done.manual.map((m) => (
        <div key={m.ch} style={{ background: "var(--night-800)", border: "1px solid var(--warning)", borderRadius: 14, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
          <strong style={{ color: "var(--text-1)" }}>{m.name}：手動發布套件</strong>
          <div style={{ fontSize: 12.5, color: "var(--text-3)", lineHeight: 1.6 }}>此平台目前設為手動發布，排程器不會送出。複製文案、下載圖片後自行貼文，再到 PilotOne 審核按「標記已手動發布」。</div>
          <div style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.6, color: "var(--text-2)", background: "var(--night-850)", border: "1px solid var(--border)", borderRadius: 10, padding: 10, maxHeight: 220, overflow: "auto" }}>{m.caption || "（無文案）"}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="ad-btn" onClick={() => copy(m.caption, m.ch)}>{copied === m.ch ? "已複製 ✓" : "複製文案"}</button>
            {m.imgs.length ? <button type="button" className="ad-btn" onClick={() => dl(m)}>下載 {m.imgs.length} 張圖</button> : null}
            {SC_OPEN[m.ch] ? <a className="ad-btn ghost" href={SC_OPEN[m.ch].url} target="_blank" rel="noopener" style={{ textDecoration: "none" }}>{SC_OPEN[m.ch].label}</a> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/* RWD：≥1000px 左編輯右預覽（預覽黏在右側）；以下改「編輯／預覽」切換＋底部固定操作列 */
const SC_CSS = `
.sc-root { --sc-bar-h: 64px; padding-bottom: 8px; }
.sc-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(340px, 440px); gap: 16px; align-items: start; }
.sc-side { position: sticky; top: 86px; }
.sc-seg { display: none; }
.sc-ta { min-height: 180px; font-family: var(--font-body) !important; line-height: 1.65; font-size: 15px !important; }
.sc-src { display: flex; flex-wrap: wrap; gap: 8px; }
.sc-src .ad-btn { min-height: 42px; }
.sc-cam { display: none; }
.sc-imgs { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; }
.sc-img { display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 1px solid var(--border); border-radius: 10px; background: var(--night-850); min-width: 0; }
.sc-mini { flex: 1; padding: 5px 0; border-radius: 6px; border: 1px solid var(--border); background: transparent; color: var(--text-2); cursor: pointer; font: inherit; font-size: 12px; }
.sc-mini:disabled { opacity: .35; cursor: default; }
.sc-vary summary { cursor: pointer; color: var(--text-2); font-size: 13px; font-weight: 700; }
.sc-modes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.sc-mode { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--night-850); cursor: pointer; }
.sc-mode[data-on="1"] { border-color: var(--brand); background: var(--brand-soft); }
.sc-mode > span { display: flex; flex-direction: column; gap: 2px; }
.sc-mode strong { color: var(--text-1); font-size: 14px; }
.sc-mode > span > span { color: var(--text-3); font-size: 11.5px; line-height: 1.5; }
.sc-bar { position: sticky; bottom: 0; z-index: 15; display: flex; align-items: center; gap: 12px; margin-top: 14px; padding: 10px 14px;
  background: color-mix(in srgb, var(--night-900, #05070f) 88%, transparent); backdrop-filter: blur(8px); border: 1px solid var(--border); border-radius: 14px; }
@media (max-width: 999px) {
  .sc-grid { grid-template-columns: minmax(0, 1fr); }
  .sc-side { position: static; }
  .sc-seg { display: flex; gap: 4px; padding: 4px; margin-bottom: 12px; border-radius: 999px; background: var(--night-850); border: 1px solid var(--border); position: sticky; top: 66px; z-index: 16; }
  .sc-seg button { flex: 1; border: 0; border-radius: 999px; padding: 9px 10px; font: inherit; font-size: 14px; font-weight: 700; background: transparent; color: var(--text-3); cursor: pointer; }
  .sc-seg button[aria-selected="true"] { background: var(--aurora-gradient); color: var(--text-on-accent); }
  .sc-grid[data-pane="edit"] .sc-side { display: none; }
  .sc-grid[data-pane="preview"] .sc-edit { display: none !important; }
  .sc-cam { display: inline-flex; }
}
@media (max-width: 640px) {
  .sc-modes { grid-template-columns: minmax(0, 1fr); }
  .sc-imgs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sc-bar { position: fixed; left: 0; right: 0; bottom: 0; margin: 0; border-radius: 0; border-width: 1px 0 0; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); }
  .sc-root { padding-bottom: calc(var(--sc-bar-h) + 24px + env(safe-area-inset-bottom)); }
  .sc-pv { padding: 10px !important; }
}
`;

window.SocialComposerPanel = SocialComposerPanel;
})();
