/** Conservative three-way merge for independent daily-state change records.
 * Ambiguous edits are rejected; caller must retain both original snapshots. */
export class DailySyncConflictError extends Error {
  readonly field: string;
  constructor(field: string, message = "两台设备对同一日数据作出了相互冲突的修改") {
    super(`${message}：${field}。原始设备记录均已保留。`);
    this.field = field;
    this.name = "DailySyncConflictError";
  }
}

const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const object = (x: unknown): x is Record<string, unknown> =>
  Boolean(x) && typeof x === "object" && !Array.isArray(x);
const keyOf = (item: unknown): string | null => {
  if (!object(item)) return null;
  // Project Todo references are identified by their full reference tuple,
  // not stableId alone (which could be reused across source files).
  if (typeof item.projectPath === "string" && typeof item.scheduleDate === "string"
    && typeof item.stableId === "string") {
    return `project-ref:${JSON.stringify([item.projectPath, item.scheduleDate, item.stableId])}`;
  }
  for (const field of ["id", "weekStart", "todoId", "stableId", "actionId", "projectId", "correctedAt"]) {
    const value = item[field];
    if (typeof value === "string" && value) return `${field}:${value}`;
  }
  return null;
};
function uniqueItems(items: unknown[]): boolean {
  const keys = items.map(keyOf);
  return keys.every(Boolean) && new Set(keys).size === keys.length;
}
export type ConflictChoice = (path: string, current: unknown, incoming: unknown) => unknown;
function mergeArray(b: unknown[], c: unknown[], n: unknown[], path: string, choose?: ConflictChoice): unknown[] {
  if (uniqueItems([...b, ...c, ...n].filter((x, i, a) => {
    const k = keyOf(x);
    return a.findIndex(v => keyOf(v) === k) === i;
  })) && [...b, ...c, ...n].every(x => keyOf(x))) {
    const left = new Map(b.map(item => [keyOf(item), item]));
    const ours = new Map(c.map(item => [keyOf(item), item]));
    const theirs = new Map(n.map(item => [keyOf(item), item]));
    const order = [...new Set([...b, ...c, ...n].map(keyOf))];
    return order.map(key => mergeDailyValue(left.get(key), ours.get(key), theirs.get(key), `${path}/${key}`, choose))
      .filter(v => v !== undefined);
  }
  // Ledger arrays are sets of IDs. A removal colliding with an addition is
  // not treated as a success; otherwise concurrent additions can be unioned.
  if ([...b, ...c, ...n].every(x => typeof x === "string")) {
    const base = new Set(b as string[]), current = new Set(c as string[]), next = new Set(n as string[]);
    const all = [...new Set([...b, ...c, ...n] as string[])];
    return all.filter(item => {
      if (base.has(item)) return current.has(item) && next.has(item);
      return current.has(item) || next.has(item);
    });
  }
  throw new DailySyncConflictError(path);
}

export function mergeDailyValue(base: unknown, current: unknown, next: unknown, path = "daily", choose?: ConflictChoice): unknown {
  if (equal(next, base)) return current;
  if (equal(current, base)) return next;
  if (equal(current, next)) return current;
  // Clock metadata does not determine authority over user changes.
  if (path.endsWith("/updatedAt") && typeof current === "string" && typeof next === "string")
    return current > next ? current : next;
  if (object(current) && object(next) && (base === undefined || object(base))) {
    const original = object(base) ? base : {};
    const keys = [...new Set([...Object.keys(original), ...Object.keys(current), ...Object.keys(next)])];
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const v = mergeDailyValue(original[k], current[k], next[k], `${path}/${k}`, choose);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(current) && Array.isArray(next) && (base === undefined || Array.isArray(base)))
    return mergeArray((base ?? []) as unknown[], current, next, path, choose);
  if (choose) return choose(path, current, next);
  throw new DailySyncConflictError(path);
}
