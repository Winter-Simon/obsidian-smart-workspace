import { randomUUID } from "node:crypto";
import { normalizePath, type DataAdapter } from "obsidian";
import { assertLegacyDailyTodoUnchanged, assertLegacyDailyTodoResolutionAllowed, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { localDeviceKey } from "./sync-device";
import { trackWriteOperation } from "../utils/write-lifecycle";
import { DailySyncConflictError } from "./daily-sidecar-merge";
import { replayDailyChanges, type DailyChange, type DailyJournalView, type DailyJournalPreview } from "./daily-journal-replay";
export type { DailyChange, DailyJournalConflict, DailyJournalView, DailyJournalPreview } from "./daily-journal-replay";

export const DAILY_CHANGE_ROOT = ".smart-workspace/daily/changes";
const folder = (date: string) => normalizePath(`${DAILY_CHANGE_ROOT}/${date}`);
// A portable commit can fold this exact event into a verified day while
// publishing it. Only that adapter can provide the matching durable receipt.
const folded = new WeakMap<DataAdapter,(path:string,content:string)=>boolean>();
export function bindDailyReceipt(adapter:DataAdapter, confirmed:(path:string,content:string)=>boolean) {
  folded.set(adapter,confirmed);
}
// Minimal in-memory DataAdapter test fixtures have no directory listing.
// Production enumerates verified files through the storage adapter.
const mockWrittenPaths = new WeakMap<object, Set<string>>();
export async function listJournalDates(adapter: DataAdapter): Promise<string[]> {
  if (!await adapter.exists(DAILY_CHANGE_ROOT)) return [];
  if (typeof adapter.list !== "function") return [...new Set([...(mockWrittenPaths.get(adapter) ?? [])].map(p => p.split("/").at(-2) ?? ""))].filter(p => /^\d{4}-\d{2}-\d{2}$/.test(p));
  const children = await adapter.list(DAILY_CHANGE_ROOT);
  return children.folders.map(p => p.split("/").at(-1) ?? "")
    .filter(p => /^\d{4}-\d{2}-\d{2}$/.test(p));
}

/** Cheap sync watcher fingerprint: only immutable filenames, no user content.
 * Used for external Nutstore changes that may not emit Obsidian Vault events. */
export async function dailyJournalRevisionToken(adapter: DataAdapter, dates: string[]): Promise<string> {
  if (!await adapter.exists(DAILY_CHANGE_ROOT)) return "";
  const names: string[] = [];
  for (const date of dates) {
    const dir = folder(date);
    if (!await adapter.exists(dir)) continue;
    const paths = typeof adapter.list === "function" ? (await adapter.list(dir)).files : [...(mockWrittenPaths.get(adapter) ?? [])];
    for (const file of paths) if (file.startsWith(dir + "/") && /\/[a-z0-9-]{12,100}\.json$/i.test(file))
      names.push(file);
  }
  return names.sort().join("\n");
}

export async function readDailyJournal<T extends { date: string }>(
  adapter: DataAdapter, date: string, legacy: T | null, options: DailyJournalPreview = {}
): Promise<DailyJournalView<T> | null> {
  const dir = folder(date);
  if (!await adapter.exists(dir)) return legacy ? { state: legacy, heads: [] } : null;
  const files = (typeof adapter.list === "function" ? (await adapter.list(dir)).files : [...(mockWrittenPaths.get(adapter) ?? [])])
    .filter(p => p.startsWith(dir + "/") && /\/[a-z0-9-]{12,100}\.json$/i.test(p)).sort();
  if (typeof adapter.list !== "function" && !mockWrittenPaths.has(adapter))
    throw new DailySyncConflictError(dir, "不能枚举已存在的变更记录");
  if (!files.length) return legacy ? { state: legacy, heads: [] } : null;
  const changes: DailyChange<T>[] = [];
  for (const file of files) {
    let event: DailyChange<T>;
    try { event = JSON.parse(await adapter.read(file)) as DailyChange<T>; }
    catch { throw new DailySyncConflictError(file, "记录损坏或同步未完整"); }
    if (event.schemaVersion !== 1 || event.before?.date !== date || event.after?.date !== date
      || !event.id || !Array.isArray(event.parents) || !event.device)
      throw new DailySyncConflictError(file, "记录格式不完整");
    changes.push(event);
  }
  return replayDailyChanges(date, legacy, changes, options);
}
export async function appendDailyJournal<T extends { date: string }>(
  adapter: DataAdapter, before: T, after: T, parents: string[], resolution = false, resolutionPaths?: readonly string[]
): Promise<string> {
  return trackWriteOperation(adapter, `daily-journal:${after.date}`, () => appendDailyJournalUnlocked(adapter,
    JSON.parse(JSON.stringify(before)) as T, JSON.parse(JSON.stringify(after)) as T, [...parents], resolution,
    resolutionPaths ? [...resolutionPaths] : undefined));
}
async function appendDailyJournalUnlocked<T extends { date: string }>(
  adapter: DataAdapter, before: T, after: T, parents: string[], resolution: boolean, resolutionPaths?: readonly string[]
): Promise<string> {
  assertLegacyDailyTodoUnchanged(adapter, before, after);
  const assertResolution = () => {
    if (!resolution) return;
    if (legacyDailyTodoFenceEnabled(adapter) && !resolutionPaths)
      throw new Error("Legacy Todo conflict resolution blocked; conflict field evidence required");
    assertLegacyDailyTodoResolutionAllowed(adapter, resolutionPaths ?? []);
  };
  assertResolution();
  const date = after.date;
  if (date !== before.date) throw new DailySyncConflictError(date, "日期不一致");
  const dir = folder(date);
  for (const segment of [".smart-workspace", ".smart-workspace/daily", DAILY_CHANGE_ROOT, dir]) {
    if (!await adapter.exists(segment)) await adapter.mkdir(segment);
  }
  const device = localDeviceKey();
  const id = `${device}-${randomUUID().replace(/-/g, "")}`;
  const file = `${dir}/${id}.json`;
  const event: DailyChange<T> = { schemaVersion: 1, id, device, parents, before, after,
    ...(resolution ? { resolution: true as const } : {}) };
  const content = JSON.stringify(event, null, 2) + "\n";
  if (await adapter.exists(file)) throw new DailySyncConflictError(file, "唯一变更 ID 重复");
  assertLegacyDailyTodoUnchanged(adapter, before, after);
  assertResolution();
  await adapter.write(file, content);
  if (!folded.get(adapter)?.(file,content) && await adapter.read(file) !== content) throw new DailySyncConflictError(file, "写入后校验失败");
  if (typeof adapter.list !== "function") {
    const paths = mockWrittenPaths.get(adapter) ?? new Set<string>();
    paths.add(file);
    mockWrittenPaths.set(adapter, paths);
  }
  return id;
}
