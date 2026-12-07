import { DailySyncConflictError, mergeDailyValue } from "./daily-sidecar-merge";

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

/** Pure replay shared by the live reader and read-only migration; input order is filename order. */
export function replayDailyChanges<T extends { date: string }>(
  date: string, legacy: T | null, changes: readonly DailyChange<T>[], options: DailyJournalPreview = {}
): DailyJournalView<T> | null {
  if (!changes.length) return legacy ? { state: legacy, heads: [] } : null;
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
      const replay = replayDailyChanges(date, origin, changes, { preview: true });
      if (replay && !replay.conflicts?.length && equivalentWithoutGapTimestamp(replay.state, legacy))
        return { state: replay.state, heads: replay.heads, ...(options.preview ? { conflicts: [] } : {}) };
    }
  }
  if (conflicts.length && !options.preview)
    throw new DailySyncConflictError(conflicts[0]!.path, "未处理的多设备相互矛盾修改");
  return { state: current, heads: [...seen], ...(options.preview ? { conflicts } : {}) };
}
