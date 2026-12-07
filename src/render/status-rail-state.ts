import type { DailyGapHistoryEntry } from "../data/daily-gap";
import { historicalRecordWritten } from "../data/daily-gap";
import type { DailyGapSnapshot } from "../data/daily-sidecar";

export type FlameStage = "out" | "spark" | "steady" | "bright" | "full";

export function flameStage(days: number): FlameStage {
  if (!Number.isFinite(days) || days <= 0) return "out";
  if (days < 3) return "spark";
  if (days < 7) return "steady";
  if (days < 14) return "bright";
  return "full";
}

export function pendingHistoricalResponseCount(snapshot: DailyGapSnapshot): number {
  if (snapshot.commitmentItems) {
    return snapshot.commitmentItems.filter((item) => item.state === "unresolved" && !item.response).length;
  }
  return Math.max(0, snapshot.commitments.unresolved);
}

/** Past project progress and its later acknowledgment are independent facts. */
export function pendingHistoricalProjectCount(snapshot: DailyGapSnapshot): number {
  return snapshot.projectItems
    ? snapshot.projectItems.filter((item) => item.state === "unadvanced" && !item.response).length
    : Math.max(0, snapshot.projects.unadvanced);
}

export interface HistoryAttention {
  count: number;
  affectedDays: number;
  signature: string;
  commitments: number;
  unadvancedProjects: number;
  missingRecords: number;
}

/** A reminder is not an archive: a date remains visible only while it has
 * an actionable outstanding gap. Keep the frozen snapshot untouched. */
export function pendingHistoricalGapCount(entry: DailyGapHistoryEntry): number {
  if (entry.excused) return 0;
  const snapshot = entry.snapshot;
  return pendingHistoricalResponseCount(snapshot) + pendingHistoricalProjectCount(snapshot) + (historicalRecordWritten(entry) ? 0 : 1);
}

export function pendingHistoricalGapEntries(entries: readonly DailyGapHistoryEntry[]): DailyGapHistoryEntry[] {
  return entries.filter((entry) => pendingHistoricalGapCount(entry) > 0);
}

/** Acknowledged project gaps are history, not pending reminders. */
export function acknowledgedHistoricalProjectEntries(entries: readonly DailyGapHistoryEntry[]): DailyGapHistoryEntry[] {
  return entries.filter((entry) => !entry.excused && (entry.snapshot.projectItems?.some(
    (item) => item.state === "unadvanced" && Boolean(item.response)
  ) ?? false));
}

/** Outstanding historical gaps include missing records and planned project work,
 * even on a day with no explicit commitments. Count one missing record per day;
 * snapshot facts remain unchanged and actionable through the existing history UI.
 */
export function historyAttention(entries: readonly DailyGapHistoryEntry[]): HistoryAttention {
  let count = 0;
  let affectedDays = 0;
  let commitments = 0;
  let unadvancedProjects = 0;
  let missingRecords = 0;
  const keys: string[] = [];
  for (const entry of entries) {
    if (entry.excused) continue;
    const snapshot = entry.snapshot;
    const pending = pendingHistoricalResponseCount(snapshot);
    const projects = pendingHistoricalProjectCount(snapshot);
    const missing = historicalRecordWritten(entry) ? 0 : 1;
    const outstanding = pendingHistoricalGapCount(entry);
    if (outstanding === 0) continue;
    commitments += pending;
    unadvancedProjects += projects;
    missingRecords += missing;
    count += outstanding;
    affectedDays++;
    const items = snapshot.commitmentItems;
    if (items) {
      for (const item of items) {
        if (item.state === "unresolved" && !item.response) keys.push(entry.date + ":" + item.id);
      }
    } else if (pending) keys.push(entry.date + ":legacy:" + pending);
    if (snapshot.projectItems) {
      for (const project of snapshot.projectItems) {
        if (project.state === "unadvanced" && !project.response) keys.push(entry.date + ":project:" + project.projectId);
      }
    } else if (projects) keys.push(entry.date + ":projects:" + projects);
    if (missing) keys.push(entry.date + ":record");
  }
  keys.sort();
  return { count, affectedDays, signature: keys.join("|"), commitments, unadvancedProjects, missingRecords };
}
