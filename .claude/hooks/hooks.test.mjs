/* node --test .claude/hooks/hooks.test.mjs
   Claude Code hooks 的行為測試：純函式＋以子行程實跑（stdin 餵事件 JSON，檢查輸出與結束碼）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { findSecret } from "./guard-secrets.mjs";
import { checkEdit, cronWithoutTaipei, rulesVersion } from "./check-edit.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const runHook = (name, input) =>
  spawnSync(process.execPath, [join(HERE, name)], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT } });

test("settings.json：三個 hook 都指向存在的腳本", () => {
  const s = JSON.parse(readFileSync(join(ROOT, ".claude/settings.json"), "utf8"));
  const files = new Set(readdirSync(HERE));
  for (const ev of ["PreToolUse", "PostToolUse", "Stop"]) {
    const cmds = s.hooks[ev].flatMap((g) => g.hooks.map((h) => h.command));
    assert.ok(cmds.length, ev);
    for (const c of cmds) assert.ok(files.has(c.split("/").pop()), `${ev}: ${c}`);
  }
});

test("金鑰防護：擋私鑰、服務帳戶、各家 Token 與 .env", () => {
  const fake = "x".repeat(44);
  assert.match(findSecret("a.mjs", "-----BEGIN PRIVATE KEY-----\nabc"), /私鑰/);
  assert.match(findSecret("a.json", '{ "type": "service_account" }'), /服務帳戶/);
  assert.match(findSecret("a.mjs", `const t = "EAA${fake}"`), /Meta/);
  assert.match(findSecret("a.mjs", `sk-ant-${fake}`), /Anthropic/);
  assert.match(findSecret("a.mjs", `ghp_${fake}`), /GitHub/);
  assert.match(findSecret(".env", "A=1"), /檔名/);
  assert.match(findSecret("keys/my-service-account.json", "{}"), /檔名/);
});

test("金鑰防護：公開值與一般內容放行", () => {
  assert.equal(findSecret("firebase-config.js", 'apiKey: "AIzaSyCWMxPfxKUQQI4lV0rH8Iq_sEIB2Xim69k"'), "");
  assert.equal(findSecret(".env.example", "SMTP_HOST="), "");
  assert.equal(findSecret("scripts/x.mjs", "const token = process.env.META_PAGE_TOKEN;"), "");
});

test("金鑰防護（實跑）：命中時回 deny，未命中無輸出", () => {
  const hit = runHook("guard-secrets.mjs", { tool_name: "Write", tool_input: { file_path: join(ROOT, "x.mjs"), content: "-----BEGIN RSA PRIVATE KEY-----" } });
  assert.equal(hit.status, 0);
  assert.equal(JSON.parse(hit.stdout).hookSpecificOutput.permissionDecision, "deny");
  const ok = runHook("guard-secrets.mjs", { tool_name: "Edit", tool_input: { file_path: join(ROOT, "x.mjs"), old_string: "a", new_string: "b" } });
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, "");
});

test("cron 註解：缺台北時間註解的排程行會被列出", () => {
  const y = 'on:\n  schedule:\n    - cron: "0 0 * * *"   # 台北每日 08:00\n    - cron: "5 1 * * *"\n';
  assert.deepEqual(cronWithoutTaipei(y), ['第 4 行：- cron: "5 1 * * *"']);
  assert.deepEqual(cronWithoutTaipei('    - cron: "*/10 * * * *"\n    - cron: "0 */3 * * *"   # 每 3 小時\n'), [], "間隔排程與時區無關");
});

test("cron 註解：repo 內現有 workflow 全數通過", () => {
  const dir = join(ROOT, ".github/workflows");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
    assert.deepEqual(cronWithoutTaipei(readFileSync(join(dir, f), "utf8")), [], f);
  }
});

test("workflow：缺註解為錯誤；未登記 registry 為提醒", () => {
  const r = checkEdit({ file: ".github/workflows/new-job.yml", text: '    - cron: "5 1 * * *"\n', written: "", registry: '"taiex-update.yml": {}' });
  assert.equal(r.errors.length, 1);
  assert.match(r.notes.join(), /registry\.mjs/);
  const ok = checkEdit({ file: ".github/workflows/taiex-update.yml", text: '    - cron: "5 1 * * *"  # 台北 09:05\n', written: "", registry: '"taiex-update.yml": {}' });
  assert.deepEqual(ok, { errors: [], notes: [] });
});

test("firestore.rules：改了內容但版次未遞增為錯誤；遞增後通過", () => {
  const head = "rules_version = '2';\n// 規則版次：r20\n";
  assert.equal(rulesVersion(head), 20);
  const same = checkEdit({ file: "firebase/firestore.rules", text: head + "// 新規則\n", written: "", prevRules: head });
  assert.match(same.errors.join(), /未遞增/);
  const bumped = checkEdit({ file: "firebase/firestore.rules", text: head.replace("r20", "r21") + "// 新規則\n", written: "", prevRules: head });
  assert.deepEqual(bumped.errors, []);
  const untouched = checkEdit({ file: "firebase/firestore.rules", text: head, written: "", prevRules: head });
  assert.deepEqual(untouched.errors, []);
  const v3 = checkEdit({ file: "firebase/firestore.rules", text: head.replace("'2'", "'3'"), written: "", prevRules: head });
  assert.match(v3.errors.join(), /rules_version/);
});

test("時區：新寫入 UTC「今天」寫法會提醒；+8 小時寫法與測試檔不提醒", () => {
  const bad = checkEdit({ file: "scripts/x.mjs", text: "", written: "const d = new Date().toISOString().slice(0, 10);" });
  assert.match(bad.notes.join(), /UTC/);
  const good = checkEdit({ file: "scripts/x.mjs", text: "", written: "new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)" });
  assert.deepEqual(good.notes, []);
  const inTest = checkEdit({ file: "scripts/x.test.mjs", text: "", written: "new Date().toISOString().slice(0, 10)" });
  assert.deepEqual(inTest.notes, []);
});

test("規則檢查（實跑）：repo 內的 firestore.rules 與 workflow 不被擋", () => {
  for (const f of ["firebase/firestore.rules", ".github/workflows/social-publish.yml"]) {
    const r = runHook("check-edit.mjs", { tool_name: "Edit", tool_input: { file_path: join(ROOT, f), old_string: "", new_string: "" } });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test("Stop（實跑）：stop_hook_active 時直接放行", () => {
  const r = runHook("stop-verify.mjs", { hook_event_name: "Stop", stop_hook_active: true });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
});
