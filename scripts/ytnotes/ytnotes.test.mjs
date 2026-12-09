/* 常看 YouTube 重點筆記：首頁資料精簡邏輯測試  node --test scripts/ytnotes/ytnotes.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { slimIndex, MAX_ITEMS } from "./update-ytnotes.mjs";

test("slimIndex：過濾無效網址、新到舊、限制筆數與欄位", () => {
  const mk = (i, added) => ({ id: `vid${String(i).padStart(8, "0")}`, title: "t" + i, author: "A", url: `https://www.youtube.com/watch?v=${i}`,
    published: "2026-11-20", added, summary: ["a", "b", "c", "d", "e", "f"], cornell: { rows: [{ cue: "c", note: "n" }], summary: "s" },
    thumbnail: "javascript:alert(1)", transcript: "不應外流" });
  const idx = { updatedAt: "x", items: [mk(1, "20261121"), mk(2, "20261123"), { id: "bad", url: "javascript:1" }, ...Array.from({ length: 80 }, (_, i) => mk(i + 10, "20261101"))] };
  const out = slimIndex(idx);
  assert.equal(out.items.length, MAX_ITEMS);
  assert.equal(out.items[0].title, "t2");
  assert.ok(!out.items.some((x) => x.id === "bad"));
  assert.equal(out.items[0].summary.length, 5);
  assert.equal(out.items[0].thumbnail, "");
  assert.equal(out.items[0].transcript, undefined);
  assert.deepEqual(slimIndex(null).items, []);
});

/* ---------- 常看頻道：後台寫入 payload ↔ firestore.rules 白名單（本環境無法起模擬器，改靜態比對） ---------- */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("常看頻道：規則公開讀、僅管理者寫 channels、欄位白名單與上限和後台一致", () => {
  const rules = readFileSync(join(ROOT, "firebase/firestore.rules"), "utf8");
  const panel = readFileSync(join(ROOT, "admin/youtube.jsx"), "utf8");
  const block = rules.match(/match \/aurora_ytnotes\/\{doc\} \{([\s\S]*?)\n    \}/)[1];
  assert.match(block, /allow read: if true;/);
  assert.match(block, /isOwner\(\) && doc == 'channels'/);
  const allowed = [...block.match(/hasOnly\(\[([^\]]+)\]\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  const set = panel.match(/YTN_DOC\(\)\.set\(\{ items: [\s\S]*?\), updatedAt: at \}\)/);
  assert.ok(set, "後台以 set({ items, updatedAt }) 寫入");
  assert.deepEqual(allowed, ["items", "updatedAt"]);
  const max = Number(block.match(/items\.size\(\) <= (\d+)/)[1]);
  assert.equal(Number(panel.match(/const YTN_MAX = (\d+);/)[1]), max);
  assert.match(panel, /db\.collection\("aurora_ytnotes"\)\.doc\("channels"\)/);
  // Mac mini 引擎讀的就是這份文件
  const py = readFileSync(join(ROOT, "scripts/ytnotes/ytnotes.py"), "utf8");
  assert.match(py, /projects\/alleni3aurora\/databases\/\(default\)\/documents\/aurora_ytnotes\/channels/);
});

test("筆記影片：規則只多開 videos 一份文件（上限 100）、後台寫入欄位與引擎讀取網址一致", () => {
  const rules = readFileSync(join(ROOT, "firebase/firestore.rules"), "utf8");
  const panel = readFileSync(join(ROOT, "admin/youtube.jsx"), "utf8");
  const py = readFileSync(join(ROOT, "scripts/ytnotes/ytnotes.py"), "utf8");
  const block = rules.match(/match \/aurora_ytnotes\/\{doc\} \{([\s\S]*?)\n    \}/)[1];
  const writes = block.split("allow write:").slice(1);
  assert.equal(writes.length, 3, "只有 channels、videos、removals 三條寫入規則");
  const v = writes.find((w) => /doc == 'videos'/.test(w));
  assert.match(v, /isOwner\(\) && doc == 'videos'/);
  assert.deepEqual([...v.match(/hasOnly\(\[([^\]]+)\]\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), ["items", "updatedAt"]);
  assert.equal(Number(v.match(/items\.size\(\) <= (\d+)/)[1]), Number(panel.match(/const YTV_MAX = (\d+);/)[1]));
  assert.match(panel, /YTV_DOC\(\)\.set\(\{ items: out, updatedAt: at \}\)/);
  assert.match(panel, /db\.collection\("aurora_ytnotes"\)\.doc\("videos"\)/);
  assert.match(py, /"videos_url": "https:\/\/firestore\.googleapis\.com\/v1\/projects\/alleni3aurora\/databases\/\(default\)\/documents\/aurora_ytnotes\/videos"/);
  // 影片 ID 規則：後台 videoKey 與引擎 video_key 用同一組網址樣式
  assert.match(panel, /\(\?:v=\|youtu\\\.be\\\/\|shorts\\\/\|live\\\/\|embed\\\/\)\(\[A-Za-z0-9_-\]\{11\}\)/);
  assert.match(py, /\(\?:v=\|youtu\\\.be\/\|shorts\/\|live\/\|embed\/\)\(\[A-Za-z0-9_-\]\{11\}\)/);
  assert.match(py, /def _run_batch\(\):[\s\S]*?sync_remote_videos\(\)[\s\S]*?q = read_queue\(\)/);
});

test("影片清單刪除：規則只開 removals（上限 200）、面板寫入欄位與引擎讀取網址、ID 規則一致", () => {
  const rules = readFileSync(join(ROOT, "firebase/firestore.rules"), "utf8");
  const hub = readFileSync(join(ROOT, "admin/content-hub.jsx"), "utf8");
  const py = readFileSync(join(ROOT, "scripts/ytnotes/ytnotes.py"), "utf8");
  const sync = readFileSync(join(ROOT, "scripts/ytnotes/sync-progress.mjs"), "utf8");
  const block = rules.match(/match \/aurora_ytnotes\/\{doc\} \{([\s\S]*?)\n    \}/)[1];
  const r = block.split("allow write:").slice(1).find((w) => /doc == 'removals'/.test(w));
  assert.match(r, /isOwner\(\) && doc == 'removals'/);
  assert.deepEqual([...r.match(/hasOnly\(\[([^\]]+)\]\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), ["items", "updatedAt"]);
  assert.equal(Number(r.match(/items\.size\(\) <= (\d+)/)[1]), Number(hub.match(/YTP_RM_MAX = (\d+)/)[1]));
  assert.match(hub, /const YTP_RM_DOC = "aurora_ytnotes\/removals"/);
  assert.match(hub, /db\.doc\(YTP_RM_DOC\)\.set\(\{ items: ytpMergeRm\(prev, ids, at\), updatedAt: at \}\)/);
  assert.match(py, /"removals_url": "https:\/\/firestore\.googleapis\.com\/v1\/projects\/alleni3aurora\/databases\/\(default\)\/documents\/aurora_ytnotes\/removals"/);
  // ID 規則：面板、引擎、進度同步三處相同（不含 / 與 .，不可能指到收件匣以外）
  for (const src of [hub, py, sync]) assert.ok(src.includes("^[A-Za-z0-9_-]{5,40}$"));
  assert.match(py, /def _run_batch\(\):[\s\S]*?sync_remote_videos\(\)[\s\S]{0,40}?sync_remote_removals\(\)[\s\S]*?q = read_queue\(\)/);
  assert.match(sync, /removalsAt: when\(p\.removalsAt\)/);
});

/* ---------- 社群圖卡：送審包圖卡 → assets/ytnotes/ → cards 欄位 ---------- */
import { cardName, driveCardName, attachCards, staleCards, CARD_DIR } from "./update-ytnotes.mjs";

test("社群圖卡：檔名規則、只掛本機已有的圖卡、清掉不再引用的舊圖", () => {
  const v = { id: "en0GuyhieQk", added: "20261124" };
  assert.equal(cardName(v, "fb"), "en0GuyhieQk-20261124_FB.png");
  assert.equal(driveCardName(v, "ig"), "YTNotes_en0GuyhieQk_20261124_IG.png");
  assert.equal(cardName({ id: "../x", added: "20261124" }, "fb"), "");
  assert.equal(cardName({ id: "abc", added: "" }, "fb"), "");
  const have = new Set(["en0GuyhieQk-20261124_FB.png", "en0GuyhieQk-20261124_IG.png", "zzz-20261101_IG.png"]);
  const out = attachCards([v, { id: "zzz", added: "20261101" }, { id: "none", added: "20261120" }], have);
  assert.deepEqual(out[0].cards, { fb: `${CARD_DIR}/en0GuyhieQk-20261124_FB.png`, ig: `${CARD_DIR}/en0GuyhieQk-20261124_IG.png` });
  assert.deepEqual(out[1].cards, { ig: `${CARD_DIR}/zzz-20261101_IG.png` });
  assert.equal(out[2].cards, undefined);
  // 重做（送審日期變了）→ 舊日期的圖卡被清掉；非圖卡檔不碰
  assert.deepEqual(staleCards(["en0GuyhieQk-20261120_FB.png", "en0GuyhieQk-20261124_FB.png", "README.md"], [v]), ["en0GuyhieQk-20261120_FB.png"]);
});

test("社群圖卡：前台首頁與 ytnotes.html 都讀 cards 欄位、ytnotes.html 只接受 assets/ytnotes 路徑、workflow 會提交圖卡", () => {
  const dash = readFileSync(join(ROOT, "ui_kits/aurora/Dashboard.jsx"), "utf8");
  const yt = dash.slice(dash.indexOf("function YouTubeNoteCard"), dash.indexOf("function YouTubeNotes()"));
  assert.match(yt, /const cards = v\.cards \|\| \{\}/);
  assert.match(yt, /<SocialCardImages cards=\{cards\}/);
  assert.match(yt, /"社群圖卡"/);
  const page = readFileSync(join(ROOT, "ytnotes.html"), "utf8");
  assert.match(page, /cardUrl\(cards\.ig\)/);
  assert.match(page, /\^assets\\\/ytnotes\\\//);
  const wf = readFileSync(join(ROOT, ".github/workflows/focus-update.yml"), "utf8");
  assert.match(wf, /git add -A assets\/ytnotes/);
  assert.match(wf, /git status --porcelain[^\n]*assets\/ytnotes/);
});

import { mergeCloud } from "./update-ytnotes.mjs";
test("mergeCloud：Drive 索引重寫時保留雲端管線的筆（同 ID 以 Drive 為準、新到舊、上限）", () => {
  const slim = { updatedAt: "x", items: [{ id: "drive1", added: "20261201", date: "2026-12-01" }, { id: "both", added: "20261202", date: "2026-12-02" }] };
  const existing = { items: [
    { id: "cloud1", added: "20261207", date: "2026-12-06", source: "cloud" },
    { id: "both", added: "20261208", date: "2026-12-08", source: "cloud" },
    { id: "old", added: "20261101", date: "2026-11-01" },              // 不是雲端筆：以 Drive 為準，不保留
  ] };
  const out = mergeCloud(slim, existing);
  assert.deepEqual(out.items.map((x) => x.id), ["cloud1", "both", "drive1"]);
  assert.equal(out.items.find((x) => x.id === "both").source, undefined);
  assert.equal(mergeCloud(slim, null).items.length, 2);
  // focus-update 拿到的舊 ytnotes.json 還沒有新筆 → 由 ytnotes-cloud.json 正本補回
  assert.deepEqual(mergeCloud(slim, { items: [] }, { items: [{ id: "new1", added: "20261209", date: "2026-12-09", source: "cloud" }] }).items.map((x) => x.id),
    ["new1", "both", "drive1"]);
  const many = { items: Array.from({ length: MAX_ITEMS + 5 }, (_, i) => ({ id: `c${i}`, added: "20261207", date: "2026-12-07", source: "cloud" })) };
  assert.equal(mergeCloud(slim, many).items.length, MAX_ITEMS);
});

test("雲端筆記：規則開 aurora_ytnotes_notes 管理者唯讀、前端不可寫；noted 由服務帳戶寫、引擎讀同一份", () => {
  const rules = readFileSync(join(ROOT, "firebase/firestore.rules"), "utf8");
  assert.match(rules, /match \/aurora_ytnotes_notes\/\{doc\} \{ allow read: if isOwner\(\); allow write: if false; \}/);
  assert.doesNotMatch(rules, /doc == 'noted'/);                                         // 前端不可寫 noted
  const py = readFileSync(join(ROOT, "scripts/ytnotes/cloud_notes.py"), "utf8");
  assert.match(py, /COLL = "aurora_ytnotes_notes"/);
  assert.match(py, /NOTED_DOC = \("aurora_ytnotes", "noted"\)/);
  const eng = readFileSync(join(ROOT, "scripts/ytnotes/ytnotes.py"), "utf8");
  assert.match(eng, /documents\/aurora_ytnotes\/noted"/);
});

test("筆記影片：進度面板已淘汰的舊影片，從前台筆記索引認定已送審並補標題", () => {
  const panel = readFileSync(join(ROOT, "admin/youtube.jsx"), "utf8");
  const src = panel.match(/function ytvNotedMap\(j\) \{[\s\S]*?\n\}/)[0];
  const ytvNotedMap = new Function(src + "; return ytvNotedMap;")();
  const m = ytvNotedMap({ items: [{ id: "LokQyLFPUOA", title: "幫你的智慧家庭儀表板打分數", author: "Everything Smart Home" }, {}] });
  assert.deepEqual(m, { LokQyLFPUOA: { title: "幫你的智慧家庭儀表板打分數", author: "Everything Smart Home" } });
  assert.deepEqual(ytvNotedMap(null), {});
  assert.match(panel, /if \(noted\[k\]\) return "done";/, "無進度紀錄但已有筆記者標為已送審");
  assert.match(panel, /fetch\("\/AllenI3Aurora\/data\/ytnotes\.json"/);
});
