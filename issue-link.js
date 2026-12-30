/* 單期網址：daily.html?d=20261230 → issues/daily/20261230.html（靜態頁，由 scripts/seo/build-issues.mjs 產生）。
   放在各欄目頁內嵌程式之前。帶期別的舊網址：靜態頁已產生就轉過去；還沒產生（剛出刊）就留在原頁即時顯示。
   AuroraIssue.best(舊網址)：分享用，靜態頁確定存在才回傳新網址，否則回傳原網址。 */
(function () {
  "use strict";
  var BASE = "/AllenI3Aurora/", known = {};
  function staticPath(url) {
    var m = String(url || "").match(/([a-z0-9]+)\.html\?(?:d|wk|m|id)=(\d{6,8}(?:-[0-9A-Z]{4,6})?)$/);
    return m ? BASE + "issues/" + m[1] + "/" + m[2] + ".html" : "";
  }
  function check(p) {
    if (!known[p]) known[p] = fetch(p, { method: "HEAD" }).then(function (r) { return (known[p + "#ok"] = r.ok); }).catch(function () { return false; });
    return known[p];
  }
  window.AuroraIssue = {
    path: staticPath,
    best: function (url) {
      var p = staticPath(url);
      if (!p) return url;
      check(p);
      return known[p + "#ok"] ? location.origin + p : url;
    }
  };
  var here = staticPath(location.pathname + location.search);
  if (here) check(here).then(function (ok) { if (ok) location.replace(here + location.hash); });
})();
