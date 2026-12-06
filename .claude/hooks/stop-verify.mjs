#!/usr/bin/env node
// Stop：收工前，只要有未合併進 origin/main 的程式變更，就跑測試；失敗則擋下並把結果回給 Claude。
// 沒有相關變更就不跑。AURORA_SKIP_STOP_TESTS=1 可暫時停用。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readInput, git, ROOT, isMain } from "./lib.mjs";

const CODE = /^(scripts|admin|ui_kits|components|firebase|\.github\/workflows|\.claude\/hooks)\/|^[^/]+\.(html|js|jsx|mjs)$/;

export function changedFiles() {
  const files = new Set();
  for (const line of (git(["status", "--porcelain"]) || "").split("\n")) {
    const f = line.slice(3).split(" -> ").pop().replace(/^"|"$/g, "");
    if (f) files.add(f);
  }
  const base = (git(["merge-base", "HEAD", "origin/main"]) || "").trim();
  if (base) for (const f of (git(["diff", "--name-only", base, "HEAD"]) || "").split("\n")) if (f) files.add(f);
  return [...files];
}

function walk(dir, pick, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__pycache__") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, pick, out); else if (pick(name)) out.push(p);
  }
  return out;
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", timeout: 240000 });
  if (r.error && r.error.code === "ENOENT") return { missing: true };
  return { ok: r.status === 0, out: `${r.stdout || ""}${r.stderr || ""}` };
}

const tail = (s, n = 40) => s.trim().split("\n").slice(-n).join("\n");

/** node --test（TAP）輸出只留失敗的測試與其錯誤訊息，加上統計。 */
export function failedTap(out) {
  const lines = out.split("\n"), keep = [];
  for (let i = 0; i < lines.length && keep.length < 80; i++) {
    if (/^\s*not ok /.test(lines[i])) keep.push(...lines.slice(i, i + 14), "");
  }
  const summary = lines.filter((l) => /^# (tests|pass|fail) /.test(l));
  return keep.length ? [...keep, ...summary].join("\n") : tail(out);
}

if (isMain(import.meta.url)) {
  const input = await readInput();
  // stop_hook_active：已經因為這個 hook 繼續過一次，放行以免無限迴圈。
  if (input.stop_hook_active || process.env.AURORA_SKIP_STOP_TESTS === "1") process.exit(0);
  const changed = changedFiles().filter((f) => CODE.test(f));
  if (!changed.length) process.exit(0);

  const fails = [];
  const nodeTests = [...walk(join(ROOT, "scripts"), (n) => n.endsWith(".test.mjs")), ...walk(join(ROOT, ".claude/hooks"), (n) => n.endsWith(".test.mjs"))];
  const node = run(process.execPath, ["--test", ...nodeTests]);
  if (!node.ok) fails.push(`Node 測試失敗（node --test scripts/*.test.mjs scripts/*/*.test.mjs）：\n${failedTap(node.out)}`);

  if (changed.some((f) => f.endsWith(".py"))) {
    const dirs = [...new Set(walk(join(ROOT, "scripts"), (n) => /^test_.*\.py$/.test(n)).map((p) => join(p, "..")))];
    for (const d of dirs) {
      let py = run("python3", ["-m", "unittest", "discover", "-s", d, "-p", "test_*.py", "-q"]);
      if (py.missing) py = run("python", ["-m", "unittest", "discover", "-s", d, "-p", "test_*.py", "-q"]);
      if (py.missing) break; // 這台機器沒有 Python，略過
      if (!py.ok) fails.push(`Python 測試失敗（${d.replace(ROOT + "/", "")}）：\n${tail(py.out)}`);
    }
  }

  const oxlint = join(ROOT, "node_modules/.bin/oxlint");
  if (existsSync(oxlint)) {
    const lint = run(oxlint, ["-c", "_adherence.oxlintrc.json", "."]);
    if (!lint.ok) fails.push(`oxlint 有錯誤（npm run lint）：\n${tail(lint.out)}`);
  }

  if (fails.length) {
    process.stderr.write(`收工前驗證未通過，請修正後再結束（不要跳過或停用測試）：\n\n${fails.join("\n\n")}\n`);
    process.exit(2);
  }
}
