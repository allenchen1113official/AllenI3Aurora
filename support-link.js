/* 贊助連結 Buy Me a Coffee — 獨立頁面頁尾（2026-12-02）
   daily／weekly／noon／prebrief／heatmap／stockradar／dailypick／podcast／vlog／ytnotes 等獨立頁面在 </body> 前載入本檔，
   於 .wrap 尾端（無 .wrap 則 body 尾端）加一段頁尾。一律 DOM API 建節點、不用 innerHTML。
   網址須與 ui_kits/aurora/kit.jsx 的 SUPPORT_URL、scripts/mail/template.mjs 的 SUPPORT_URL 一致
   （測試 scripts/support-link.test.mjs 會比對三處）。 */
(function () {
  var SUPPORT_URL = "https://buymeacoffee.com/allenchen1n";
  window.SUPPORT_URL = window.SUPPORT_URL || SUPPORT_URL;
  function mount() {
    if (document.getElementById("support-footer")) return;
    var host = document.querySelector(".wrap") || document.body;
    var f = document.createElement("footer");
    f.id = "support-footer";
    f.style.cssText = "margin-top:48px;padding-top:22px;border-top:1px solid var(--border, rgba(255,255,255,.12));display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 18px;font-size:13px;line-height:1.6;color:var(--text-3, #8FA0C4);";
    var note = document.createElement("span");
    note.textContent = "喜歡艾倫報報的內容嗎？請艾倫喝杯咖啡，支持持續更新。";
    var a = document.createElement("a");
    a.href = SUPPORT_URL; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.setAttribute("aria-label", "Buy Me a Coffee：請艾倫喝杯咖啡（另開新分頁）");
    a.style.cssText = "display:inline-flex;align-items:center;gap:9px;padding:7px 16px;border-radius:var(--radius-md, 14px);border:1px solid var(--border-aurora, rgba(45,212,191,.40));background:var(--aurora-gradient-soft, linear-gradient(115deg, rgba(61,220,151,.22) 0%, rgba(45,212,191,.18) 40%, rgba(124,58,237,.24) 100%));color:var(--text-1, #F4F6FB);text-decoration:none;font-family:var(--font-display, system-ui);font-weight:700;white-space:nowrap;";
    // 品牌咖啡杯 icon（2026-12-10，與首頁側欄 AuroraCoffeeIcon 同款）：assets/bmc-cup.svg
    var cup = document.createElement("img");
    cup.src = "/AllenI3Aurora/assets/bmc-cup.svg"; cup.alt = ""; cup.width = 26; cup.height = 26;
    cup.setAttribute("aria-hidden", "true");
    cup.style.cssText = "display:block;flex:none;transition:transform .25s;";
    var label = document.createElement("span");
    label.textContent = "Buy Me a Coffee";
    a.addEventListener("mouseenter", function () { cup.style.transform = "translateY(-1px) rotate(-6deg)"; });
    a.addEventListener("mouseleave", function () { cup.style.transform = "none"; });
    a.appendChild(cup); a.appendChild(label);
    f.appendChild(note); f.appendChild(a);
    host.appendChild(f);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
