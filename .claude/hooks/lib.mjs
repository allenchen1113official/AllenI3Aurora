// Claude Code hooks 共用工具。hook 由 .claude/settings.json 註冊，stdin 是事件 JSON。
import { execFileSync } from "node:child_process";
import { relative, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();

export async function readInput() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  try { return JSON.parse(raw || "{}"); } catch { return {}; }
}

/** 事件中的檔案路徑 → 相對 repo 根目錄、正斜線；不在 repo 內回傳 ""。 */
export function relPath(input) {
  const p = input?.tool_input?.file_path;
  if (!p) return "";
  const rel = relative(ROOT, resolve(ROOT, p)).replace(/\\/g, "/");
  return rel.startsWith("..") ? "" : rel;
}

/** 這次工具呼叫寫入的文字（Write 的 content、Edit 的 new_string）。 */
export function writtenText(input) {
  const t = input?.tool_input || {};
  const parts = [t.content, t.new_string];
  if (Array.isArray(t.edits)) for (const e of t.edits) parts.push(e?.new_string);
  return parts.filter((s) => typeof s === "string").join("\n");
}

export function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch { return null; }
}

/** 這個模組是否被直接執行（而非被測試 import）。路徑含空白、中文或符號連結時也成立。 */
export function isMain(metaUrl) {
  try { return realpathSync(fileURLToPath(metaUrl)) === realpathSync(process.argv[1]); } catch { return false; }
}
