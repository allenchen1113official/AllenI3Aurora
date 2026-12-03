/* 讀者看得到的文字（電子報信件、前台摘要）不可帶「交付／寫入結果」這類內部作業資訊。
   排程任務的報告文末常附「交付連結與檔案」「本機 PDF 與三張社群圖卡已成功寫入」、
   本機路徑、Drive 資料夾／Artifact 連結、檔案位元組數等，只給 Allen 自己看。
   update-focus.mjs（寫 data/focus.json、data/prebrief.json）與 core.mjs（寄信前）共用：
   - isInternalLine(line)：這一行是不是內部作業資訊
   - cutInternalTail(raw)：整份文字從「交付…」標題起到文末全部捨去，再逐行濾掉內部資訊
   - stripInternal(text)：已串成一段的摘要，逐句濾掉內部資訊 */

// 「交付連結與檔案」「交付連結與寫入結果」「交付方式」這類段落標題：其後到文末都是內部資訊
const TAIL_HEAD = /^[\s#>*\-・•＊【\[]*(?:\d+[.、)]\s*)?(?:交付(?:連結|結果|檔案|方式|清單|與)|寫入結果|檔案寫入|本機寫入)/;

const INTERNAL = new RegExp([
  "交付連結", "交付檔案", "交付結果", "寫入結果", "寫入成功", "成功寫入", "本機寫入",
  "(?:已|未)(?:成功)?寫入", "本機\\s*PDF", "本機同步", "同步資料夾",
  "Drive\\s*(?:資料夾|連接器)", "雲端工作區", "Google\\s*文件版", "PDF\\s*匯出",
  "網頁\\s*Artifact", "送審包", "manifest\\.json",
  "\\d[\\d,]*\\s*bytes",
  "/Users/", "CloudStorage", "GoogleDrive-", "\\$HOME/", "/mnt/",
  "claude\\.ai/", "drive\\.google\\.com/drive/folders", "docs\\.google\\.com/document",
  "(?:SocialPost|TSMPreBrief)_[A-Za-z]", "盤前速報_\\d{8}\\.",
].join("|"), "i");

export function isInternalLine(line) {
  return INTERNAL.test(String(line || ""));
}

export function cutInternalTail(raw) {
  const out = [];
  for (const ln of String(raw || "").split(/\r?\n/)) {
    if (TAIL_HEAD.test(ln)) break;
    if (!isInternalLine(ln)) out.push(ln);
  }
  return out.join("\n");
}

export function stripInternal(text) {
  const src = String(text || "");
  if (!isInternalLine(src)) return src;
  const kept = [];
  for (const line of src.split(/\r?\n/)) {
    if (TAIL_HEAD.test(line)) break;
    const parts = line.split(/(?<=[。！？；…])|，(?=[^，]*$)|(?<=，)/).filter(Boolean);
    const ok = [];
    let cut = false;
    for (const p of parts) {
      if (TAIL_HEAD.test(p)) { cut = true; break; }
      if (!isInternalLine(p)) ok.push(p);
    }
    const s = ok.join("").replace(/[，、：:\s]+$/, "");
    if (s) kept.push(s);
    if (cut) break;
  }
  return kept.join("\n");
}
