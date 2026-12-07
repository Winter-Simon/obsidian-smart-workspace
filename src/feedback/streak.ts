import { addDateOnlyDays } from "../utils/date";
import type { SmartStreakRuleState, SmartStreakRuleVersion } from "../settings/model";

/** Facts used to derive the current/best Streak. Raw progress and journal
 * completeness remain the source facts; the streak number is presentation. */
export interface StreakDayFact {
  date: string;
  progress: number | null | undefined;
  journalComplete: boolean;
  /** Whether this day has entered the product's final/close-day state. */
  finalized?: boolean;
  /** Frozen rule ownership for this date. Omitted facts retain grade-v2 compatibility. */
  ruleVersion?: SmartStreakRuleVersion;
  /** Stored legacy guard eligibility; only interpreted by legacy-guard dates. */
  legacyQualified?: boolean;
  /** Neutral day excluded from qualification and allowed to bridge a living streak. */
  excused?: boolean;
}

/** Canonical fact resolver shared by Today/Statistics callers. The optional
 * diagnostics are deliberately carried alongside the raw facts so a history
 * mismatch can be reported without inventing a second streak rule. */
export interface StreakFactInput extends StreakDayFact {
  closed?: boolean;
  missingRequiredProperties?: readonly string[];
  recordComplete?: boolean;
  progressSource?: string;
}

export interface ResolvedStreakFact extends StreakDayFact {
  closed?: boolean;
  missingRequiredProperties?: readonly string[];
  recordComplete?: boolean;
  progressSource?: string;
}

export function resolveStreakRuleState(
  state: SmartStreakRuleState | null | undefined,
  today: string,
  todayFinalized: boolean
): SmartStreakRuleState {
  if (state?.version === "grade-v2" && /^\d{4}-\d{2}-\d{2}$/.test(state.effectiveFrom)) {
    return { version: "grade-v2", effectiveFrom: state.effectiveFrom };
  }
  return {
    version: "grade-v2",
    effectiveFrom: todayFinalized ? (addDateOnlyDays(today, 1) ?? today) : today
  };
}

export function streakRuleVersionForDate(state: SmartStreakRuleState, date: string): SmartStreakRuleVersion {
  return date < state.effectiveFrom ? "legacy-guard" : "grade-v2";
}

export type StreakDayState = "qualified" | "pending" | "failed" | "excused";

export interface StreakStatus {
  current: number;
  best: number;
  total: number;
  start: string;
  todayQualified: boolean;
  todayState: StreakDayState;
}

/** The existing diary contract: required properties plus a qualified record.
 * Optional sections (including Thought) deliberately do not affect this. */
export function isJournalComplete(fact: {
  missingRequiredProperties?: readonly string[];
  recordComplete?: boolean;
  recordWritten?: boolean;
  requireRecord?: boolean;
  closed?: boolean;
  requireClose?: boolean;
}): boolean {
  const propertiesComplete = (fact.missingRequiredProperties?.length ?? 0) === 0;
  const recordComplete = fact.requireRecord === false ? true : (fact.recordComplete ?? fact.recordWritten ?? false);
  const closeComplete = !fact.requireClose || fact.closed === true;
  return propertiesComplete && recordComplete && closeComplete;
}

/** Streak qualification is intentionally independent from Grade labels. */
export function isStreakQualified(progress: number | null | undefined, journalComplete: boolean): boolean {
  return journalComplete && Number.isFinite(progress) && Number(progress) >= 65;
}

export function resolveStreakFact(input: StreakFactInput): ResolvedStreakFact {
  const progress = Number.isFinite(input.progress) ? Number(input.progress) : null;
  return {
    date: input.date,
    progress,
    journalComplete: input.journalComplete === true,
    finalized: input.finalized === true,
    ...(input.ruleVersion === undefined ? {} : { ruleVersion: input.ruleVersion }),
    ...(input.legacyQualified === undefined ? {} : { legacyQualified: input.legacyQualified === true }),
    ...(input.excused === undefined ? {} : { excused: input.excused === true }),
    ...(input.closed === undefined ? {} : { closed: input.closed }),
    ...(input.missingRequiredProperties === undefined ? {} : { missingRequiredProperties: input.missingRequiredProperties }),
    ...(input.recordComplete === undefined ? {} : { recordComplete: input.recordComplete }),
    ...(input.progressSource === undefined ? {} : { progressSource: input.progressSource })
  };
}

/**
 * A day that is still today and has not been finalized is pending, not failed.
 * This distinction keeps a morning's unfinished work from erasing yesterday's
 * living streak while preserving the same qualification rule for every day.
 */
export function getStreakDayState(fact: StreakDayFact, today: string): StreakDayState {
  if (fact.excused === true) return "excused";
  if (fact.ruleVersion === "legacy-guard") return fact.legacyQualified === true ? "qualified" : "failed";
  if (isStreakQualified(fact.progress, fact.journalComplete)) return "qualified";
  if (fact.date === today && fact.finalized !== true) return "pending";
  return "failed";
}

export function calculateStreakStatus(facts: StreakDayFact[], today: string): StreakStatus {
  // Keep one state per date. Diary index data is normally unique, but the map
  // makes a duplicate/legacy entry deterministic without creating double days.
  const stateByDate = streakStateTimeline(facts, today);
  const qualified = new Set([...stateByDate.entries()].filter(([, state]) => state === "qualified").map(([date]) => date));
  let best = 0;
  let running = 0;
  let previous = "";
  for (const [date, state] of stateByDate) {
    // Pending is only meaningful for today (the final entry), and must not be
    // treated as a historical failure while deriving best/current ranges.
    if (state === "pending" || state === "excused") continue;
    if (state !== "qualified") {
      running = 0;
      previous = "";
      continue;
    }
    running = previous && streakDatesConnected(previous, date, stateByDate) ? running + 1 : 1;
    best = Math.max(best, running);
    previous = date;
  }
  const todayState = stateByDate.get(today) ?? "pending";
  let current = 0;
  let start = "";
  // A qualified today is included; a pending today leaves the current streak
  // anchored on yesterday; a finalized failure deliberately yields zero.
  let cursor = todayState === "qualified" ? today : (todayState === "pending" || todayState === "excused") ? (addDateOnlyDays(today, -1) ?? "") : "";
  while (cursor) {
    const state = stateByDate.get(cursor);
    if (state === "excused") {
      cursor = addDateOnlyDays(cursor, -1) ?? "";
      continue;
    }
    if (state !== "qualified") break;
    current++;
    start = cursor;
    cursor = addDateOnlyDays(cursor, -1) ?? "";
  }
  return {
    current,
    best,
    total: qualified.size,
    start,
    todayQualified: todayState === "qualified",
    todayState
  };
}

function streakStateTimeline(facts: readonly StreakDayFact[], today: string): Map<string, StreakDayState> {
  return new Map([...facts].filter(fact => fact.date <= today).sort((a, b) => a.date.localeCompare(b.date)).map(fact => [fact.date, getStreakDayState(fact, today)]));
}

function streakDatesConnected(previousDate: string, currentDate: string, states: ReadonlyMap<string, StreakDayState>): boolean {
  let day = addDateOnlyDays(previousDate, 1) ?? '';
  while (day && day < currentDate) {
    if (states.get(day) !== 'excused') return false;
    day = addDateOnlyDays(day, 1) ?? '';
  }
  return day === currentDate;
}

/** Achievement dates share the exact dated rules and neutral-day traversal above. */
export function inferStreakUnlockDate(facts: readonly StreakDayFact[], target: number, today: string): string {
  if (!Number.isInteger(target) || target < 1) return '';
  const states = streakStateTimeline(facts, today); let running = 0, previous = '';
  for (const [date, state] of states) {
    if (state === 'pending' || state === 'excused') continue;
    if (state !== 'qualified') { running = 0; previous = ''; continue; }
    running = previous && streakDatesConnected(previous, date, states) ? running + 1 : 1;
    if (running >= target) return date;
    previous = date;
  }
  return '';
}
