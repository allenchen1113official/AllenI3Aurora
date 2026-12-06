#!/usr/bin/env node
// PreToolUse（Edit|Write）：這是公開 repo，擋下把金鑰／Token 寫進檔案。
// 金鑰只放 GitHub Secrets。Firebase Web 設定（AIza… apiKey）是公開值，不擋。
import { readInput, relPath, writtenText, isMain } from "./lib.mjs";

export const SECRET_PATTERNS = [
  ["私鑰（PEM）", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Google 服務帳戶金鑰 JSON", /"type"\s*:\s*"service_account"/],
  ["Meta／Facebook 存取權杖", /\bEAA[A-Za-z0-9]{40,}/],
  ["Anthropic API 金鑰", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["GitHub Token", /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/],
  ["Google OAuth refresh token", /\b1\/\/[A-Za-z0-9_-]{30,}/],
];
export const SECRET_FILES = /(^|\/)(\.env(\.(?!example$|sample$)[\w.-]+)?|[\w.-]*service[-_]?account[\w.-]*\.json)$/i;

export function findSecret(file, text) {
  if (file && SECRET_FILES.test(file)) return `檔名 ${file} 屬於金鑰／環境變數檔`;
  for (const [label, re] of SECRET_PATTERNS) if (re.test(text || "")) return `內容含${label}`;
  return "";
}

if (isMain(import.meta.url)) {
  const input = await readInput();
  const why = findSecret(relPath(input), writtenText(input));
  if (why) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `${why}。這是公開 repo，金鑰與 Token 只能放 GitHub Secrets（或本機、不進版控），程式以環境變數讀取。測試請用明顯的假值。`,
      },
    }));
  }
}
