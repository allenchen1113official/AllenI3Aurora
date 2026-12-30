/* 單期靜態頁（issues/**）的分享按鈕。內容已寫在 HTML 裡，這裡不再讀資料。 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var meta = function (s) { var e = document.querySelector(s); return e ? e.getAttribute("content") || "" : ""; };
  var url = document.querySelector('link[rel="canonical"]').href, title = meta('meta[property="og:title"]');
  var tags = Array.prototype.map.call(document.querySelectorAll("#hashtags .ht"), function (e) { return e.textContent; }).join(" ");
  var body = [title, meta('meta[name="description"]')].filter(Boolean).join("\n\n");
  var post = [body, "🔗 " + url, tags].filter(Boolean).join("\n\n"), timer = null;
  function toast(msg) {
    var t = $("toast"); if (!t) return;
    t.textContent = msg; t.classList.add("show"); clearTimeout(timer);
    timer = setTimeout(function () { t.classList.remove("show"); }, 2600);
  }
  function copy(text) { return navigator.clipboard ? navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; }) : Promise.resolve(false); }
  function native() { if (!navigator.share) return false; navigator.share({ title: title, text: post, url: url }).catch(function () {}); return true; }
  function open(u) { window.open(u, "_blank", "noopener,noreferrer,width=640,height=720"); }
  function on(id, fn) { if ($(id)) $(id).addEventListener("click", fn); }
  on("share", function () { if (native()) return; copy(post).then(function (ok) { toast(ok ? "已複製摘要與連結 📋" : url); }); });
  on("fb", function () { if (native()) return; copy(post).then(function (ok) { if (ok) toast("已複製貼文內容，在 Facebook 貼上即可發表 📋"); }); open("https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(url)); });
  on("ig", function () { if (native()) return; copy(post).then(function (ok) { toast(ok ? "已複製貼文內容，在 Instagram 貼上即可 📋" : url); }); open("https://www.instagram.com/"); });
  on("th", function () { open("https://www.threads.net/intent/post?text=" + encodeURIComponent([body, tags].filter(Boolean).join("\n\n")) + "&url=" + encodeURIComponent(url)); });
})();
