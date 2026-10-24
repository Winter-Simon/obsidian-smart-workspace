import { randomUUID } from "node:crypto";
import { normalizePath, type DataAdapter } from "obsidian";
import { localDeviceKey } from "./sync-device";
import { DailySyncConflictError, mergeDailyValue } from "./daily-sidecar-merge";

export const DAILY_CHANGE_ROOT = ".smart-workspace/daily/changes";
export interface DailyChange<T> {
  schemaVersion: 1;
  id: string;
  device: string;
  parents: string[];
  before: T;
  after: T;
  resolution?: true;
}
export interface DailyJournalConflict { key: string; path: string; eventId: string; current: unknown; incoming: unknown }
export interface DailyJournalView<T> { state: T; heads: string[]; conflicts?: DailyJournalConflict[] }
export interface DailyJournalPreview { preview?: boolean; choices?: Record<string, "current" | "incoming"> }

const folder = (date: string) => normalizePath(`${DAILY_CHANGE_ROOT}/${date}`);
// Minimal in-memory DataAdapter test fixtures have no directory listing.
// Production Obsidian always enumerates durable files on disk.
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

/** A legacy JSON can be a later materialized projection of immutable changes.
 * It is NOT their causal base. Only accept a replay that agrees in every
 * business field: the gap snapshot's updatedAt is descriptive metadata. */
function equivalentWithoutGapTimestamp(left: unknown, right: unknown, path = ""): boolean {
  if (path === "gapSnapshot/updatedAt") return true;
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((item, index) => equivalentWithoutGapTimestamp(item, right[index], `${path}/${index}`));
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every(key => equivalentWithoutGapTimestamp(a[key], b[key], path ? `${path}/${key}` : key));
  }
  return false;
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
  const seen = new Set<string>(), waiting = [...changes];
  const conflicts: DailyJournalConflict[] = [];
  // Filenames are random UUIDs, not a causal ordering. In a journal-only day
  // (no legacy projection), the first lexicographic file may be a late edit.
  // Seed replay from the earliest causal root, never a random descendant.
  const roots = changes.filter(change => change.parents.length === 0);
  let current: T = legacy ?? roots[0]?.before ?? changes[0]!.before;
  while (waiting.length) {
    const ready = (change: DailyChange<T>) => change.parents.every(id => seen.has(id));
    // A resolution's causal ancestors must run first. Unrelated new changes
    // must be replayed *after* that resolution, never wiped by its snapshot.
    const resolution = waiting.find(e => e.resolution && e.parents.some(id => !seen.has(id)));
    let index = resolution ? waiting.findIndex(e => ready(e) && resolution.parents.includes(e.id)) : -1;
    if (index < 0) index = waiting.findIndex(e => e.resolution && ready(e));
    if (index < 0) index = waiting.findIndex(ready);
    if (index < 0) throw new DailySyncConflictError(date, "缺失前置变更，请等待设备同步完成");
    const [change] = waiting.splice(index, 1);
    if (seen.has(change!.id)) throw new DailySyncConflictError(date, "变更编号重复");
    if (change!.resolution) {
      if (change!.parents.length !== seen.size || !change!.parents.every(id => seen.has(id)))
        throw new DailySyncConflictError(date, "复核版本不包含全部已知修改");
      current = change!.after;
      conflicts.length = 0;
    } else {
      current = mergeDailyValue(change!.before, current, change!.after, date, (path, left, right) => {
        const key = `${change!.id}::${path}`;
        conflicts.push({ key, path, eventId: change!.id, current: left, incoming: right });
        return options.choices?.[key] === "incoming" ? right : left;
      }) as T;
    }
    seen.add(change!.id);
  }
  if (conflicts.length && legacy) {
    // The immutable journal may already contain the legacy JSON's final
    // snapshot. Replaying *earlier* unfinalized changes over that final state
    // creates a false conflict (e.g. finalized: true -> false). Retry from
    // the common immutable root, but accept it ONLY if all user/business
    // fields agree with the legacy projection. Keep genuine divergence blocked.
    const roots = changes.filter(change => change.parents.length === 0);
    const origin = roots[0]?.before;
    if (origin && roots.every(change => equivalentWithoutGapTimestamp(change.before, origin))
      && !equivalentWithoutGapTimestamp(origin, legacy)) {
      const replay = await readDailyJournal(adapter, date, origin, { preview: true });
      if (replay && !replay.conflicts?.length && equivalentWithoutGapTimestamp(replay.state, legacy))
        return { state: replay.state, heads: replay.heads, ...(options.preview ? { conflicts: [] } : {}) };
    }
  }
  if (conflicts.length && !options.preview)
    throw new DailySyncConflictError(conflicts[0]!.path, "未处理的多设备相互矛盾修改");
  return { state: current, heads: [...seen], ...(options.preview ? { conflicts } : {}) };
}
export async function appendDailyJournal<T extends { date: string }>(
  adapter: DataAdapter, before: T, after: T, parents: string[], resolution = false
): Promise<string> {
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
  await adapter.write(file, content);
  if (await adapter.read(file) !== content) throw new DailySyncConflictError(file, "写入后校验失败");
  if (typeof adapter.list !== "function") {
    const paths = mockWrittenPaths.get(adapter) ?? new Set<string>();
    paths.add(file);
    mockWrittenPaths.set(adapter, paths);
  }
  return id;
}
