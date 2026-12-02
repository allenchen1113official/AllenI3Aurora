import test from "node:test";
import assert from "node:assert/strict";
import { extractLinks, internalCandidates, siteUrlToPath, scan, frontFiles } from "./check-links.mjs";

test("抽出站外與站內連結，略過樣板字串與非路徑文字", () => {
  const { external, internal } = extractLinks(`<a href="/AllenI3Aurora/privacy.html?lang=en">x</a> <img src="../../assets/avatar.jpg">
    const u = "https://example.com/a?b=1"; href="\${base}x.html" href: "PDF" href="mailto:a@b.c"`);
  assert.deepEqual(external, ["https://example.com/a?b=1"]);
  assert.ok(internal.includes("/AllenI3Aurora/privacy.html?lang=en"));
  assert.ok(internal.includes("../../assets/avatar.jpg"));
  assert.ok(!internal.some((x) => /PDF|mailto|\$/.test(x)));
});

test("站內路徑對應到 repo 檔案（含 base href 與網站根路徑）", () => {
  assert.ok(internalCandidates("daily.html", "/AllenI3Aurora/data/daily.json").includes("data/daily.json"));
  assert.ok(internalCandidates("ui_kits/aurora/kit.jsx", "../../assets/avatar.jpg").includes("assets/avatar.jpg"));
  assert.ok(internalCandidates("index.html", "kit.jsx").includes("ui_kits/aurora/kit.jsx"));
  assert.ok(internalCandidates("daily.html", "/AllenI3Aurora/").includes("index.html"));
});

test("本站絕對網址：大小寫不符視為失效，其他 Pages 網站不當成本站", () => {
  assert.deepEqual(siteUrlToPath("https://allenchen1113official.github.io/AllenI3Aurora/weekly.html?wk=1"), { rel: "weekly.html", caseError: false });
  assert.equal(siteUrlToPath("https://allenchen1113official.github.io/alleni3aurora/weekly.html").caseError, true);
  assert.equal(siteUrlToPath("https://allenchen1113official.github.io/allenannuli/"), null);
});

test("repo 現況：前台沒有失效的站內連結", () => {
  assert.ok(frontFiles().includes("index.html"));
  assert.deepEqual(scan().problems, []);
});
