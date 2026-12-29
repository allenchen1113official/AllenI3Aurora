/* Drive 日期資料夾（YYYYMMDD）的共用規則。
   同一天可能不只一個資料夾：Mac 同步放圖卡與社群文案、雲端連接器另建一個放完整報告。兩個撞名時
   Google Drive 桌面版會把其中一個改名成「20261229 2」（或「20261229 (1)」），要視為同一天、一起讀。 */

/** 資料夾名稱 → YYYYMMDD；不是日期資料夾回傳空字串。 */
export const dayOf = (name) => (String(name).match(/^(\d{8})(?: \d{1,2}| ?\(\d{1,2}\))?$/) || [])[1] || "";

/** 某一天的全部資料夾 id（原名在前、改名的在後）。 */
export const dayFolderIds = (folders, ymd) =>
  folders.filter((f) => dayOf(f.name) === ymd).sort((a, b) => a.name.length - b.name.length).map((f) => f.id);

/** 資料夾清單裡的日期（新到舊、不重複）。 */
export const folderDays = (folders) => [...new Set(folders.map((f) => dayOf(f.name)).filter(Boolean))].sort().reverse();

/** 要讀的那一天與其全部資料夾：today 有就用 today，否則最近一天；都沒有回傳 null。 */
export function mergeDayFolders(folders, today) {
  const days = folderDays(folders);
  const ymd = days.includes(today) ? today : days[0];
  return ymd ? { ymd, ids: dayFolderIds(folders, ymd) } : null;
}
