import { mergeDailyValue, DailySyncConflictError } from "./daily-sidecar-merge";

export interface MachineSyncConflict { key: string; field: string; current: unknown; incoming: unknown }
export interface MachineSyncCase { path: string; heads: string[]; conflicts: MachineSyncConflict[] }
export interface MachinePreview<T> { state: T; heads: string[]; conflicts: MachineSyncConflict[] }
const root = ".smart-workspace/sync/state";
function filenameKey(path: string): string {
  // The source path is also verified inside each event, making accidental key
  // collisions detectable rather than silently merging unrelated files.
  let a = 2166136261, b = 0x9e3779b9;
  for (let i = 0; i < path.length; i++) {
    a = Math.imul(a ^ path.charCodeAt(i), 16777619);
    b = Math.imul(b ^ path.charCodeAt(i), 2246822519);
  }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, "0")).join("");
}
const folder = (path: string): string => `${root}/${filenameKey(path)}`;
export { root as MACHINE_JOURNAL_ROOT, folder as machineJournalFolder };
export interface MachineChange<T> {
  schemaVersion: 1; id: string; source: string;
  parents: string[]; before: T; after: T;
  resolution?: true;
}

/** Pure replay shared by the runtime reader and migration; events retain filename order. */
export function replayMachineChanges<T extends object>(
  path: string, legacy: T, events: readonly MachineChange<T>[],
  options: { preview?: boolean; choices?: Record<string, "current" | "incoming"> } = {}
): MachinePreview<T> {
  for (const change of events) {
    if (change.schemaVersion !== 1 || change.source !== path || !change.id
      || !Array.isArray(change.parents) || change.parents.some(id => typeof id !== "string") || !change.before || !change.after)
      throw new DailySyncConflictError(path, "同步记录格式不完整");
  }
  const seen = new Set<string>(), waiting = [...events], conflicts: MachineSyncConflict[] = [];
  let state: T = legacy;
  while (waiting.length) {
    const ready = (item: MachineChange<T>) => item.parents.every(p => seen.has(p));
    const waitingResolution = waiting.find(item => item.resolution && item.parents.some(id => !seen.has(id)));
    let index = waitingResolution ? waiting.findIndex(item => ready(item) && waitingResolution.parents.includes(item.id)) : -1;
    if (index < 0) index = waiting.findIndex(item => item.resolution && ready(item));
    if (index < 0) index = waiting.findIndex(ready);
    if (index < 0) throw new DailySyncConflictError(path, "等待尚未到达的前置同步记录");
    const [ev] = waiting.splice(index, 1);
    if (seen.has(ev!.id)) throw new DailySyncConflictError(path, "同步记录编号重复");
    if (ev!.resolution) {
      if (ev!.parents.length !== seen.size || !ev!.parents.every(id => seen.has(id)))
        throw new DailySyncConflictError(path, "裁决记录缺少某些变更来源");
      state = ev!.after;
      conflicts.length = 0;
    } else {
      state = mergeDailyValue(ev!.before, state, ev!.after, path, (field, current, incoming) => {
        const key = `${ev!.id}::${field}`;
        conflicts.push({ key, field, current, incoming });
        return options.choices?.[key] === "incoming" ? incoming : current;
      }) as T;
    }
    seen.add(ev!.id);
  }
  if (conflicts.length && !options.preview)
    throw new DailySyncConflictError(conflicts[0]!.field);
  return { state, heads: [...seen], conflicts };
}
