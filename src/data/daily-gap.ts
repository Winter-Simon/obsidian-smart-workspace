import type { App } from "obsidian";
import type { TodayProjectAction } from "./project-review";
import { listDailySidecarDates, readDailySidecar, type DailyGapSnapshot, type DailyTodoDisposition } from "./daily-sidecar";
import type { TodayTodo } from "./todo-types";
import { addDateOnlyDays } from "../utils/date";
import { recordCharacterCount } from "./record-supervision";

export interface DailyGapInput {
  todos: readonly TodayTodo[];
  projectActions: readonly TodayProjectAction[];
  dispositions?: readonly DailyTodoDisposition[];
  recordWritten: boolean;
  focusSessionCount?: number;
  finalized?: boolean;
  updatedAt?: string;
}

export interface DailyGapHistoryEntry {
  date: string;
  /** The frozen snapshot is historical evidence and must not be rewritten. */
  snapshot: DailyGapSnapshot;
  /** Current diary content can have been filled in after the original close. */
  recordWrittenNow?: boolean;
  /** A leave day is excused, but its frozen gap snapshot remains auditable. */
  excused?: boolean;
}

export function historicalRecordWritten(entry: DailyGapHistoryEntry): boolean {
  return entry.snapshot.records.count > 0 || entry.recordWrittenNow === true;
}

export function historicalRecordLabel(entry: DailyGapHistoryEntry): "已写" | "已补写" | "未写" {
  if (entry.snapshot.records.count > 0) return "已写";
  return entry.recordWrittenNow ? "已补写" : "未写";
}

/** Only the diary's real frontmatter may excuse a historical gap. */
export function historicalGapDiaryIsLeave(content: string): boolean {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  return Boolean(yaml && /^日状态:\s*(?:请假|"请假"|'请假')\s*$/m.test(yaml));
}

export async function loadRecentDailyGapHistory(
  app: App,
  endExclusive: string,
  limit = 14,
  recordHeadings: string[] = ["# 1 实录"],
  diaryFolder = "Daily"
): Promise<DailyGapHistoryEntry[]> {
  // Yesterday always needs a record check, even when the plugin was never
  // opened that day and therefore has no observed gap snapshot or Sidecar.
  // Older dates remain snapshot-based, so we don't invent old obligations.
  const previous = addDateOnlyDays(endExclusive, -1);
  const observedDates = (await listDailySidecarDates(app)).filter((date) => date < endExclusive);
  const dates = [...new Set([...observedDates, ...(previous ? [previous] : [])])]
    .sort().slice(-Math.max(1, limit)).reverse();
  const sidecars = await Promise.all(dates.map((date) => readDailySidecar(app, date)));
  const entries = await Promise.all(sidecars.map(async (sidecar, index): Promise<DailyGapHistoryEntry | null> => {
    const date = dates[index]!;
    if (!sidecar?.gapSnapshot && date !== previous) return null;
    // A synthetic yesterday-only entry is a read-only projection, never a
    // persisted or fabricated historical closeout snapshot.
    const snapshot = sidecar?.gapSnapshot ?? buildDailyGapSnapshot({
      todos: [], projectActions: [], recordWritten: false
    });
    const diaryPath = sidecar?.diaryPath || `${diaryFolder.replace(/\/$/, "")}/${date}.md`;
    let recordWrittenNow: boolean | undefined;
    let excused = false;
    try {
      const content = await app.vault.adapter.read(diaryPath);
      recordWrittenNow = recordCharacterCount(content, recordHeadings) > 0;
      excused = historicalGapDiaryIsLeave(content);
    } catch { /* Missing diary: retain the snapshot's unwritten state. */ }
    return { date, snapshot, excused,
      ...(recordWrittenNow === undefined ? {} : { recordWrittenNow }) };
  }));
  return entries.filter((entry): entry is DailyGapHistoryEntry => entry !== null);
}

export function buildDailyGapSnapshot(input: DailyGapInput): DailyGapSnapshot {
  const dispositionById = new Map((input.dispositions ?? []).map((item) => [item.todoId, item]));
  const commitments = new Map<string, { title: string; state: "completed" | "unresolved" | "deferred" | "abandoned"; source?: "ordinary" | "daily-template"; storage?: "markdown" | "daily-sidecar"; filePath?: string }>();

  for (const todo of input.todos) {
    if (!todo.important) continue;
    const id = todo.stableId || `${todo.file.path}:${todo.line}`;
    const disposition = dispositionById.get(id);
    const locator = { source: todo.source === "daily-template" ? "daily-template" as const : "ordinary" as const, storage: todo.storage, filePath: todo.file.path };
    if (disposition?.kind === "deferred") commitments.set(id, { title: todo.text, state: "deferred", ...locator });
    else if (disposition?.kind === "abandoned") commitments.set(id, { title: todo.text, state: "abandoned", ...locator });
    else commitments.set(id, { title: todo.text, state: todo.completed ? "completed" : "unresolved", ...locator });
  }
  for (const disposition of input.dispositions ?? []) {
    if (!disposition.important || commitments.has(disposition.todoId)) continue;
    commitments.set(disposition.todoId, { title: disposition.title, state: disposition.kind });
  }

  const commitmentItems = [...commitments.entries()].map(([id, item]) => ({ id, title: item.title, state: item.state, ...(item.source ? { source: item.source } : {}), ...(item.storage ? { storage: item.storage } : {}), ...(item.filePath ? { filePath: item.filePath } : {}) }));
  const commitmentStates = commitmentItems.map((item) => item.state);
  const expectedProjects = new Set<string>();
  const advancedProjects = new Set<string>();
  const projectNames = new Map<string, string>();
  const projectActionTitles = new Map<string, string[]>();
  for (const action of input.projectActions) {
    if (action.derived || action.kind === "metric-record") continue;
    expectedProjects.add(action.projectId);
    projectNames.set(action.projectId, action.projectName);
    const titles = projectActionTitles.get(action.projectId) ?? [];
    if (!titles.includes(action.title)) titles.push(action.title);
    projectActionTitles.set(action.projectId, titles);
    if (action.status === "completed") advancedProjects.add(action.projectId);
  }

  const completed = commitmentStates.filter((state) => state === "completed").length;
  const deferred = commitmentStates.filter((state) => state === "deferred").length;
  const abandoned = commitmentStates.filter((state) => state === "abandoned").length;
  const unresolved = commitmentStates.filter((state) => state === "unresolved").length;
  const projectAdvanced = [...expectedProjects].filter((id) => advancedProjects.has(id)).length;
  const projectUnadvanced = expectedProjects.size - projectAdvanced;
  const projectItems = [...expectedProjects].map((projectId) => ({
    projectId,
    projectName: projectNames.get(projectId) ?? projectId,
    state: advancedProjects.has(projectId) ? "advanced" as const : "unadvanced" as const,
    actions: projectActionTitles.get(projectId) ?? []
  }));
  const recordCount = input.recordWritten ? 1 : 0;
  const hasExpectation = commitmentStates.length > 0 || expectedProjects.size > 0;
  const hasProgress = completed > 0 || projectAdvanced > 0 || (input.focusSessionCount ?? 0) > 0;
  const allExplicitlyResolved = hasExpectation && unresolved === 0 && projectUnadvanced === 0;
  const dayState: DailyGapSnapshot["dayState"] = !hasExpectation
    ? "no-commitment"
    : hasProgress
      ? (recordCount > 0 ? "progressed" : "progressed-no-record")
      : allExplicitlyResolved
        ? "resolved-no-progress"
        : "no-progress";

  return {
    version: 1,
    commitmentItems,
    projectItems,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
    finalized: input.finalized === true,
    dayState,
    commitments: {
      total: commitmentStates.length,
      completed,
      deferred,
      abandoned,
      unresolved
    },
    projects: {
      expected: expectedProjects.size,
      advanced: projectAdvanced,
      unadvanced: projectUnadvanced
    },
    records: { count: recordCount }
  };
}

export function finalizeDailyGapSnapshot(snapshot: DailyGapSnapshot, updatedAt = new Date().toISOString()): DailyGapSnapshot {
  return { ...snapshot, finalized: true, updatedAt };
}

export function dailyGapSnapshotEquivalent(left: DailyGapSnapshot | undefined, right: DailyGapSnapshot): boolean {
  if (!left?.commitments || !left.projects || !left.records) return false;
  return left.finalized === right.finalized
    && left.dayState === right.dayState
    && left.commitments.total === right.commitments.total
    && left.commitments.completed === right.commitments.completed
    && left.commitments.deferred === right.commitments.deferred
    && left.commitments.abandoned === right.commitments.abandoned
    && left.commitments.unresolved === right.commitments.unresolved
    && left.projects.expected === right.projects.expected
    && left.projects.advanced === right.projects.advanced
    && left.projects.unadvanced === right.projects.unadvanced
    && left.records.count === right.records.count
    && JSON.stringify(left.commitmentItems ?? []) === JSON.stringify(right.commitmentItems ?? [])
    && JSON.stringify(left.projectItems ?? []) === JSON.stringify(right.projectItems ?? []);
}
