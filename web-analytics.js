/* 艾倫報報 · 網站統計（Cloudflare Web Analytics）
   不用 Cookie、不存 localStorage；Cloudflare 不記錄網址的查詢字串，所以同一頁的各期（?d=…）會合併計算。
   TOKEN 是網站代碼，本來就公開在網頁原始碼；留空時不載入任何東西。
   confirm.html、manage.html（網址帶訂閱憑證）與 admin/ 不可引入本檔。
   改用其他統計工具或增加蒐集項目前，先改 privacy.html 中英文第三、十一節。 */
(function () {
  "use strict";
  var TOKEN = "03167c3837c846f6ab97e7faf2bcb3cb";
  if (!TOKEN || location.hostname !== "allenchen1113official.github.io") return;
  var s = document.createElement("script");
  s.type = "module";
  s.src = "https://static.cloudflareinsights.com/beacon.min.js";
  s.setAttribute("data-cf-beacon", JSON.stringify({ token: TOKEN }));
  document.head.appendChild(s);
})();
