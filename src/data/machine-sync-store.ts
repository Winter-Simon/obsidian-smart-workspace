import type { DataAdapter } from "obsidian";
import { mergeDailyValue, DailySyncConflictError } from "./daily-sidecar-merge";
import { localDeviceKey } from "./sync-device";

/** Append-only sync journal for Vault machine-state files that previously
 * rewrote one shared JSON. The legacy JSON becomes an immutable baseline.
 * Enabled only for a real plugin runtime, so old test fixtures remain valid. */
const enabled = new WeakSet<object>();
const conflictHandlers = new WeakMap<object, (error: DailySyncConflictError) => void>();
const origins = new WeakMap<object, { base: unknown; parents: string[]; path: string }>();
const baselines = new WeakMap<object, Map<string, object>>();
export interface MachineSyncConflict { key: string; field: string; current: unknown; incoming: unknown }
export interface MachineSyncCase { path: string; heads: string[]; conflicts: MachineSyncConflict[] }
interface MachinePreview<T> { state: T; heads: string[]; conflicts: MachineSyncConflict[] }
export function enableSharedMachineJournal(adapter: DataAdapter, onConflict?: (error: DailySyncConflictError) => void): void {
  enabled.add(adapter);
  if (onConflict) conflictHandlers.set(adapter, onConflict);
}
export function disableSharedMachineJournal(adapter: DataAdapter): void {
  enabled.delete(adapter);
  conflictHandlers.delete(adapter);
}
export function sharedMachineJournalEnabled(adapter: DataAdapter): boolean { return enabled.has(adapter); }
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const equals = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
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
const folder = (path: string) => `${root}/${filenameKey(path)}`;
interface Change<T> {
  schemaVersion: 1; id: string; source: string;
  parents: string[]; before: T; after: T;
  resolution?: true;
}

/** Observe filenames only. Nutstore copies hidden JSON files without always
 * triggering an Obsidian markdown or metadata event. */
export async function machineJournalRevisionToken(adapter: DataAdapter): Promise<string> {
  if (!await adapter.exists(root)) return "";
  const sources = await adapter.list(root);
  const directories = sources.folders.filter(p => p.startsWith(root + "/"));
  const rows = await Promise.all(directories.map(async dir => {
    const entries = await adapter.list(dir);
    return entries.files.filter(p => /\/[a-z0-9-]{12,100}\.json$/i.test(p));
  }));
  return rows.flat().sort().join("\n");
}
export async function listMachineJournalPaths(adapter: DataAdapter, path: string): Promise<string[]> {
  const dir = folder(path);
  if (!await adapter.exists(dir)) return [];
  const list = await adapter.list(dir);
  return list.files.filter(p => p.startsWith(dir + "/") && /\/[a-z0-9-]{12,100}\.json$/i.test(p)).sort();
}

export async function readSyncedMachineStore<T extends object>(
  adapter: DataAdapter, path: string, legacy: T
): Promise<T> {
  if (!enabled.has(adapter)) return legacy;
  const known = baselines.get(adapter) ?? new Map<string, object>();
  if (!known.has(path)) known.set(path, copy(legacy));
  baselines.set(adapter, known);
  let result: MachinePreview<T>;
  try { result = await replayMachineJournal(adapter, path, legacy); }
  catch (error) {
    if (error instanceof DailySyncConflictError) conflictHandlers.get(adapter)?.(error);
    throw error;
  }
  if (result.conflicts.length) {
    const error = new DailySyncConflictError(result.conflicts[0]!.field, "存在尚未复核的多设备修改");
    conflictHandlers.get(adapter)?.(error);
    throw error;
  }
  origins.set(result.state, { base: copy(result.state), parents: result.heads, path });
  return result.state;
}

async function replayMachineJournal<T extends object>(
  adapter: DataAdapter, path: string, legacy: T,
  options: { preview?: boolean; choices?: Record<string, "current" | "incoming"> } = {}
): Promise<MachinePreview<T>> {
  const paths = await listMachineJournalPaths(adapter, path);
  if (!paths.length) return { state: legacy, heads: [], conflicts: [] };
  const events: Change<T>[] = [];
  for (const name of paths) {
    let change: Change<T>;
    try { change = JSON.parse(await adapter.read(name)) as Change<T>; }
    catch { throw new DailySyncConflictError(name, "同步记录损坏或未完整到达"); }
    if (change.schemaVersion !== 1 || change.source !== path || !change.id
      || !Array.isArray(change.parents) || !change.before || !change.after)
      throw new DailySyncConflictError(name, "同步记录格式不完整");
    events.push(change);
  }
  const seen = new Set<string>(), waiting = [...events], conflicts: MachineSyncConflict[] = [];
  let state: T = legacy;
  while (waiting.length) {
    const ready = (item: Change<T>) => item.parents.every(p => seen.has(p));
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

export async function writeSyncedMachineStore<T extends object>(
  adapter: DataAdapter, path: string, value: T, readLegacy: () => Promise<T>
): Promise<T> {
  if (!enabled.has(adapter)) throw new Error("Shared journal not enabled");
  const origin = origins.get(value);
  const fresh = await readSyncedMachineStore(adapter, path, await readLegacy());
  if (!origin && !equals(fresh, value))
    throw new DailySyncConflictError(path, "数据未携带读取版本，禁止覆盖另一个设备的变更");
  const before = (origin?.base ?? fresh) as T;
  const merged = mergeDailyValue(before, fresh, value, path) as T;
  if (equals(fresh, merged)) return fresh;
  const dir = folder(path);
  for (const segment of [".smart-workspace", ".smart-workspace/sync", root, dir])
    if (!await adapter.exists(segment)) await adapter.mkdir(segment);
  const device = localDeviceKey(), id = `${device}-${crypto.randomUUID().replace(/-/g, "")}`;
  const filename = `${dir}/${id}.json`;
  const change: Change<T> = { schemaVersion: 1, id, source: path,
    parents: origin?.parents ?? (origins.get(fresh)?.parents ?? []),
    before, after: value };
  const payload = JSON.stringify(change, null, 2) + "\n";
  if (await adapter.exists(filename)) throw new DailySyncConflictError(filename, "事件 ID 重复");
  await adapter.write(filename, payload);
  if (await adapter.read(filename) !== payload) throw new DailySyncConflictError(filename, "事件写后验证失败");
  return await readSyncedMachineStore(adapter, path, await readLegacy());
}


/** All loaded shared JSON/JSONL sources whose branches require a decision. */
export async function listMachineSyncConflicts(adapter: DataAdapter): Promise<MachineSyncCase[]> {
  const known = baselines.get(adapter);
  if (!known) return [];
  const items: MachineSyncCase[] = [];
  for (const [path, legacy] of known) {
    const preview = await replayMachineJournal(adapter, path, legacy, { preview: true });
    if (preview.conflicts.length) items.push({ path, heads: preview.heads, conflicts: preview.conflicts });
  }
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

export async function resolveMachineSyncConflicts(
  adapter: DataAdapter, item: MachineSyncCase,
  choices: Record<string, "current" | "incoming">
): Promise<void> {
  const baseline = baselines.get(adapter)?.get(item.path);
  if (!baseline) throw new DailySyncConflictError(item.path, "未加载源文件，请重新进入相关模块后再复核");
  const current = await replayMachineJournal(adapter, item.path, baseline, { preview: true });
  if (!current.conflicts.length) throw new DailySyncConflictError(item.path, "此处已经没有未解决的分歧");
  if (JSON.stringify(item.heads) !== JSON.stringify(current.heads))
    throw new DailySyncConflictError(item.path, "同步版本在复核过程中已变化，请重新读取");
  if (current.conflicts.some(conflict => choices[conflict.key] !== "current" && choices[conflict.key] !== "incoming"))
    throw new DailySyncConflictError(item.path, "请先逐项选择裁决结果");
  const next = await replayMachineJournal(adapter, item.path, baseline, { preview: true, choices });
  if (JSON.stringify(item.heads) !== JSON.stringify(next.heads))
    throw new DailySyncConflictError(item.path, "同步来源已变化");
  const dir = folder(item.path);
  for (const segment of [".smart-workspace", ".smart-workspace/sync", root, dir])
    if (!await adapter.exists(segment)) await adapter.mkdir(segment);
  const id = `${localDeviceKey()}-${crypto.randomUUID().replace(/-/g, "")}`;
  const target = `${dir}/${id}.json`;
  const event: Change<object> = {
    schemaVersion: 1, id, source: item.path, parents: item.heads,
    before: current.state, after: next.state, resolution: true
  };
  const payload = JSON.stringify(event, null, 2) + "\n";
  if (await adapter.exists(target)) throw new DailySyncConflictError(target, "裁决事件 ID 已存在");
  await adapter.write(target, payload);
  if (await adapter.read(target) !== payload) throw new DailySyncConflictError(target, "裁决保存验证失败");
  await readSyncedMachineStore(adapter, item.path, baseline);
}
export function inheritSharedMachineOrigin<T extends object>(source: object, target: T): T {
  const old = origins.get(source);
  if (old) origins.set(target, old);
  return target;
}
