/* =====================================================================
   後台載入器：JSX 編譯一次後存在瀏覽器（Cache Storage），之後開頁不再載入 Babel、不再重新編譯。
   原本每次開後台都在瀏覽器裡編譯約 700 KB 的 JSX（桌機實測 1.7 秒，手機更久）。
   仍然沒有建置步驟：.jsx 改了內容雜湊就會變，下次開頁自動重編。
   用法：<script src="boot.js" data-jsx="admin.jsx content-hub.jsx"></script>（路徑相對於頁面，依序執行）
   ===================================================================== */
(function () {
  const BABEL_VER = "7.29.0";
  const BABEL_URL = "https://unpkg.com/@babel/standalone@" + BABEL_VER + "/babel.min.js";
  const STORE = "aurora-admin-jsx";
  const files = (document.currentScript.dataset.jsx || "").split(/\s+/).filter(Boolean);

  const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join("");
  let babel = null;
  const loadBabel = () => babel || (babel = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = BABEL_URL; s.crossOrigin = "anonymous";
    s.onload = () => res(window.Babel); s.onerror = () => rej(new Error("Babel 載入失敗"));
    document.head.appendChild(s);
  }));

  async function build(url, cache) {
    const r = await fetch(url, { cache: "no-cache" }); // 帶 ETag 確認：沒改就是 304，改版後立即生效
    if (!r.ok) throw new Error(url + " HTTP " + r.status);
    const src = await r.text();
    const name = new URL(url, location.href).pathname;
    let key = null;
    try { key = new URL("/__aurora_jsx/" + BABEL_VER + "/" + await sha(name + "\n" + src), location.origin).href; } catch (e) { /* 無 crypto.subtle：不快取 */ }
    if (cache && key) {
      const hit = await cache.match(key).catch(() => null);
      if (hit) return { url, key, code: await hit.text() };
    }
    const B = await loadBabel();
    const code = B.transform(src, { presets: ["react"], filename: name }).code + "\n//# sourceURL=" + name + ".js";
    if (cache && key) await cache.put(key, new Response(code, { headers: { "content-type": "text/javascript", "x-src": name } })).catch(() => {});
    return { url, key, name, code };
  }

  async function main() {
    const cache = window.caches ? await caches.open(STORE).catch(() => null) : null;
    const out = await Promise.all(files.map((f) => build(f, cache)));
    for (const o of out) { const s = document.createElement("script"); s.text = o.code; document.body.appendChild(s); }
    // 清掉舊版編譯結果（同一支檔案、不同雜湊）
    if (cache) try {
      const keep = new Set(out.map((o) => o.key)), names = new Set(files.map((f) => new URL(f, location.href).pathname));
      for (const q of await cache.keys()) { if (keep.has(q.url)) continue; const r = await cache.match(q); if (r && names.has(r.headers.get("x-src"))) await cache.delete(q); }
    } catch (e) { /* 清不掉不影響使用 */ }
  }
  main().catch((e) => {
    console.error("後台載入失敗", e);
    const el = document.getElementById("root");
    if (el && !el.childElementCount) { el.textContent = "後台載入失敗：" + (e.message || e) + "。請確認網路後重新整理。"; el.style.cssText = "padding:32px;color:#e8ecf5;font-family:sans-serif"; }
  });
})();
