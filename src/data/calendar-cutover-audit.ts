import { isRendererRecord } from "../utils/desktop-runtime";
import type { WriteOutcome } from "../utils/write-lifecycle";

/** Read-only, pair-scoped diagnostic for *retired* Calendar Todo sources.
 * No discovery, retry, repair, migration or extra Todo owner is introduced.
 * The caller must provide known paths/bytes; this cannot certify a whole Vault.
 */
export type LegacyCalendarSource = {
  kind: "markdown" | "daily-sidecar";
  /** null means no file; an empty or damaged file must remain observable. */
  raw: string | null;
};
export type LegacyCalendarPairState =
  | "source-only" | "target-only" | "pending-review" | "external-conflict" | "corrupt" | "missing";

export interface LegacyCalendarPairVerdict {
  state: LegacyCalendarPairState;
  fenced: boolean;
  blocksLegacyCutover: boolean;
  /** Legacy Todo is never automatically modified in scheme A. */
  autoRepairAllowed: false;
}

/** Caller must synchronously stop old command admission before fencing,
 * then await fenceAndDrainLegacyTodoWrites. This checks the captured terminal
 * evidence; it is not a cold-start manifest or a whole-Vault certification. */
export function assertLegacyCalendarDrainSucceeded(outcomes: readonly WriteOutcome[]): void {
  const rejected = outcomes.filter((item): item is Extract<WriteOutcome, { status: "rejected" }> => item.status === "rejected");
  if (rejected.length) {
    throw new AggregateError(rejected.map(item => item.error),
      "Calendar retirement blocked: in-flight legacy writes failed; preserve original files and review before cutover.");
  }
}

interface Entry { title: string }
type Probe = { count: number; entry?: Entry; corrupt: boolean };

function isLegacyTodo(value: unknown): value is { id: string; title: string } {
  return isRendererRecord(value) && typeof value.id === "string" && typeof value.title === "string"
    && value.id.trim().length > 0 && value.title.trim().length > 0;
}

function inspectSource(source: LegacyCalendarSource, stableId: string): Probe {
  if (source.raw === null) return { count: 0, corrupt: false };
  if (source.kind === "daily-sidecar") {
    let parsed: unknown;
    try { parsed = JSON.parse(source.raw); }
    catch { return { count: 0, corrupt: true }; }
    if (!isRendererRecord(parsed) || !("dailyTodos" in parsed)) return { count: 0, corrupt: true };
    const header = parsed;
    if ((header.schemaVersion !== 1 && header.schemaVersion !== 2)
      || typeof header.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(header.date)) return { count: 0, corrupt: true };
    const todos = parsed.dailyTodos;
    if (!Array.isArray(todos) || !todos.every(isLegacyTodo))
      return { count: 0, corrupt: true };
    const found = todos.filter(item => item.id === stableId);
    return { count: found.length, entry: found.length === 1 ? { title: found[0].title.trim() } : undefined, corrupt: found.length > 1 };
  }
  // Inspect only explicit existing IDs. Never backfill an ID or reinterpret
  // untitled tasks based on text; old Markdown's original bytes are the owner.
  const matches: Entry[] = [];
  for (const line of source.raw.split(/\r?\n/)) {
    if (!line.includes("sws-todo:")) continue;
    const id = /<!--\s*sws-todo:([A-Za-z0-9-]+)\s*-->/.exec(line);
    if (!id) return { count: 0, corrupt: true };
    if (id[1] !== stableId) continue;
    const task = /^\s*-\s*\[[ xX]\]\s*(.*?)\s*<!--\s*sws-todo:[A-Za-z0-9-]+\s*-->/.exec(line);
    if (!task?.[1]?.trim()) return { count: 0, corrupt: true };
    matches.push({ title: task[1].trim() });
  }
  return { count: matches.length, entry: matches[0], corrupt: matches.length > 1 };
}

export function inspectLegacyCalendarPair(input: {
  stableId: string;
  source: LegacyCalendarSource;
  target: LegacyCalendarSource;
  fenced: boolean;
}): LegacyCalendarPairVerdict {
  const { stableId, source, target, fenced } = input;
  if (!/^[A-Za-z0-9-]+$/.test(stableId)) {
    return { state: "corrupt", fenced, blocksLegacyCutover: true, autoRepairAllowed: false };
  }
  const before = inspectSource(source, stableId);
  const after = inspectSource(target, stableId);
  let state: LegacyCalendarPairState;
  if (before.corrupt || after.corrupt) state = "corrupt";
  else if (before.count && after.count) state = before.entry?.title === after.entry?.title
    ? "pending-review" : "external-conflict";
  else if (before.count) state = "source-only";
  else if (after.count) state = "target-only";
  else state = "missing";

  return {
    state, fenced,
    blocksLegacyCutover: state === "pending-review" || state === "external-conflict" || state === "corrupt" || state === "missing",
    autoRepairAllowed: false
  };
}
