/* PilotOne 中控台 · 內容分類可複選＋依內容建議（admin/content-hub.jsx 的 hub-cats 區段，純函式）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KNOWN_TOPICS } from "./ingest-core.mjs";

const src = readFileSync(new URL("../../admin/content-hub.jsx", import.meta.url), "utf8");
const body = src.split("/* hub-cats:start")[1].split("/* hub-cats:end */")[0].replace(/^[^\n]*\n/, "");
const { HUB_CATS, HUB_CAT_KW, hubCatsOf, hubCatLabel, hubSuggestCats, hubCatFields, hubKwCount } =
  new Function(body + "; return { HUB_CATS, HUB_CAT_KW, hubCatsOf, hubCatLabel, hubSuggestCats, hubCatFields, hubKwCount };")();

test("每個分類都有關鍵字；排程素材的預設分類都在分類清單內", () => {
  assert.deepEqual(Object.keys(HUB_CAT_KW), HUB_CATS);
  for (const c of HUB_CATS) assert.ok(HUB_CAT_KW[c].length >= 5, c);
  for (const [k, t] of Object.entries(KNOWN_TOPICS)) assert.ok(HUB_CATS.includes(t.category), k);
});

test("讀取分類：新格式陣列、舊格式單一分類、沒有分類", () => {
  assert.deepEqual(hubCatsOf({ category: "理財" }), ["理財"]);
  assert.deepEqual(hubCatsOf({ category: "理財", categories: ["生活", "AI 應用", "不存在"] }), ["AI 應用", "生活"]); // 依清單順序、濾掉未知
  assert.deepEqual(hubCatsOf({ categories: [] , category: "理財" }), []);
  assert.deepEqual(hubCatsOf(null), []);
  assert.equal(hubCatLabel({ categories: ["理財", "AI 應用"] }), "AI 應用、理財");
  assert.equal(hubCatLabel({ categories: ["理財", "AI 應用"] }, "/"), "AI 應用/理財");
  assert.equal(hubCatLabel(undefined), "");
});

test("存檔欄位：categories 去重依清單順序，category 取第一個", () => {
  assert.deepEqual(hubCatFields(["理財", "ITS", "理財"]), { category: "ITS", categories: ["ITS", "理財"] });
  assert.deepEqual(hubCatFields([]), { category: "", categories: [] });
});

test("關鍵字比對：英數比對完整單字、= 開頭區分大小寫", () => {
  assert.equal(hubKwCount("AI 正在改變 AI Agent；AllenI3Aurora 與 MAIN 不算", "AI"), 2);
  assert.equal(hubKwCount("its own way, ITS 路側設備", "=ITS"), 1);
  assert.equal(hubKwCount("#UAV #uav", "UAV"), 2);
  assert.equal(hubKwCount("台股收盤、台股盤前", "台股"), 2);
});

test("依內容建議：單一主題", () => {
  assert.deepEqual(hubSuggestCats({ title: "Home Assistant 自動化 3 個新手最常踩的坑", body: "用 Zigbee 感測器搭配智慧插座。", hashtags: "#HomeAssistant" }), ["智慧家庭"]);
  assert.deepEqual(hubSuggestCats({ title: "台股盤前速報：外資回補台積電", body: "台指期夜盤上漲，費半收紅。", hashtags: "#台股" }), ["理財"]);
  assert.deepEqual(hubSuggestCats({ title: "PX4 飛控調參筆記", body: "無人機懸停抖動的原因。", hashtags: "#UAV" }), ["無人機"]);
});

test("依內容建議：跨主題可複選，分數高者在前；內文只順帶一提的不列", () => {
  const monthly = hubSuggestCats({
    title: "艾倫極光月報 11 月號：AI、理財、智慧交通、智慧水務、UAV 五大趨勢",
    body: "漏水偵測往兩頭延伸：天上用衛星找管網漏點。UAV 技術和標準都到位。台股 11 月收盤創高。自駕計程車擴大營運。生成式 AI 進入代理階段。",
    hashtags: "#AI #台股 #智慧交通 #智慧水務 #UAV",
  });
  assert.deepEqual([...monthly].sort(), ["AI 應用", "ITS", "無人機", "智慧水資源", "理財"].sort());
  const fin = hubSuggestCats({ title: "台股選股雷達：5 檔外資連買個股", body: "籌碼集中、營收成長、殖利率高。今天搭公車時想到的。", hashtags: "#台股 #選股" });
  assert.deepEqual(fin, ["理財"]);
});

test("沒有把握時不亂猜", () => {
  assert.deepEqual(hubSuggestCats({ title: "", body: "", hashtags: "" }), []);
  assert.deepEqual(hubSuggestCats({ title: "大家早安", body: "今天天氣很好。" }), []);
  assert.deepEqual(hubSuggestCats(null), []);
});
