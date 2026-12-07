import type { ThoughtRecord } from "./registry";
export interface ThoughtLauncherRecord extends ThoughtRecord { createdAt: number; projectId?: string | null; projectName?: string }
export function thoughtDate(path: string): string { return path.match(/(?:^|\/)(\d{4}-\d{2}-\d{2}) 思论-/)?.[1] ?? ""; }
const recentOrder = (a: ThoughtLauncherRecord, b: ThoughtLauncherRecord) => Number(b.resident) - Number(a.resident)
  || b.lastOpenedAt - a.lastOpenedAt || a.path.localeCompare(b.path, "zh-Hans-CN");
export function thoughtLauncherGroups(records: ThoughtLauncherRecord[], today: string, query = "", limit = 8) {
  const search = query.trim().toLocaleLowerCase();
  if (search) return { today: [], recent: [], matches: records.filter(r => `${r.title} ${r.path} ${r.projectName ?? ""}`.toLocaleLowerCase().includes(search)).sort(recentOrder) };
  // Same ctime ASC / path tie-break as loadTemporaryDrafts -> ThoughtDraftPickerModal.
  const current = records.filter(r => thoughtDate(r.path) === today)
    .sort((a,b) => a.createdAt - b.createdAt || a.path.localeCompare(b.path, "zh-Hans-CN"));
  const history = records.filter(r => thoughtDate(r.path) < today && thoughtDate(r.path)).sort(recentOrder);
  const resident = history.filter(r => r.resident);
  const ordinary = history.filter(r => !r.resident).slice(0, Math.max(0, limit - resident.length));
  return { today: current, recent: [...resident, ...ordinary], matches: [] };
}
export function thoughtDateLabel(path: string, today: string): string {
  const date = thoughtDate(path);
  if (!date) return "";
  const previous = new Date(`${today}T12:00:00`); previous.setDate(previous.getDate() - 1);
  const yesterday = `${previous.getFullYear()}-${String(previous.getMonth()+1).padStart(2,"0")}-${String(previous.getDate()).padStart(2,"0")}`;
  return date === today ? "今天" : date === yesterday ? "昨天" : date.slice(5);
}
