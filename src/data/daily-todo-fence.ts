/** Operation-level guard shared by the Daily owner and its Journal publisher.
 * No filesystem access and no activation on import. The adapter is the local scope,
 * so a second App using that adapter cannot fall back to rewriting the old JSON. */
const fencedAdapters = new WeakSet<object>();
export function enableLegacyDailyTodoFence(adapter: object): void { fencedAdapters.add(adapter); }
export function legacyDailyTodoFenceEnabled(adapter: object): boolean { return fencedAdapters.has(adapter); }
/** Confirmed retirement is distinct from an attempted (possibly failed) fence.
 * Histories never consult this flag and keep original material readable. */
const retiredActiveAdapters = new WeakSet<object>();
export function markLegacyTodoRetiredForActiveView(adapter: object): void {
  if (!legacyDailyTodoFenceEnabled(adapter)) throw new Error("Active retirement requires the legacy Todo fence");
  retiredActiveAdapters.add(adapter);
}
export function legacyTodoRetiredForActiveView(adapter: object): boolean { return retiredActiveAdapters.has(adapter); }


const dailyTodoFenceFields = ['dailyTodos', 'todoProjectionLedger', 'projectTodoRefs', 'todoDispositions', 'diaryV2Migration'] as const;
function dailyTodoFenceValue(value: object, key: typeof dailyTodoFenceFields[number]): unknown {
  return (value as Record<string, unknown>)[key] ?? (key === 'diaryV2Migration' ? null : []);
}
function dailyTodoFenceJson(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === 'object' && !Array.isArray(item))
      return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
    return item;
  });
}
export function assertLegacyDailyTodoUnchanged(adapter: object, before: object, after: object): void {
  if (!legacyDailyTodoFenceEnabled(adapter)) return;
  for (const key of dailyTodoFenceFields) if (dailyTodoFenceJson(dailyTodoFenceValue(before, key)) !== dailyTodoFenceJson(dailyTodoFenceValue(after, key)))
    throw new Error(`Legacy Todo write blocked: ${key}; use the new Todo command owner`);
}

/** Even keeping the displayed branch changes causal history and resolves a Todo conflict. */
export function assertLegacyDailyTodoResolutionAllowed(adapter: object, paths: readonly string[]): void {
  if (legacyDailyTodoFenceEnabled(adapter) && paths.some(path => dailyTodoFenceFields.some(key => path.split('/')[1] === key)))
    throw new Error('Legacy Todo conflict resolution blocked; preserve original branches as history');
}

/** Stops old Markdown Todo commands before they can normalize IDs, create files or copy facts. */
export function assertLegacyTodoWriteAllowed(adapter: object): void {
  if (legacyDailyTodoFenceEnabled(adapter))
    throw new Error('Legacy Todo write blocked; use the new Todo command owner');
}
