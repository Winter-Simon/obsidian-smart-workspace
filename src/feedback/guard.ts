import { addDateOnlyDays } from "../utils/date";
import type { GuardDayFact, GuardStatus } from "./types";

// Compatibility exports for callers that historically imported guard helpers;
// the v0.18.3 Streak rule itself lives in feedback/streak.ts.
export { calculateStreakStatus, getStreakDayState, isJournalComplete, isStreakQualified, type StreakDayState } from "./streak";

export function guardDayCompletion(fact: GuardDayFact): { completed: number; required: number; confirmed: boolean; pending: boolean } {
  const checks: boolean[] = [];
  if (fact.rule.requireRecord) checks.push(fact.recordComplete);
  if (fact.rule.requireClose) checks.push(fact.closed);
  if (fact.rule.requireCoreHabit && fact.rule.coreHabitId) checks.push(fact.coreHabitComplete);
  if (fact.rule.requireFinanceReconcile) checks.push(fact.financeReconciled === true);
  const completed = checks.filter(Boolean).length;
  const confirmed = checks.length > 0 && completed === checks.length;
  const pending = !confirmed && fact.rule.requireRecord && !fact.recordComplete && (!fact.rule.requireClose || fact.closed) && (!fact.rule.requireCoreHabit || !fact.rule.coreHabitId || fact.coreHabitComplete) && (!fact.rule.requireFinanceReconcile || fact.financeReconciled === true);
  return { completed, required: checks.length, confirmed, pending };
}

export function calculateGuardStatus(facts: GuardDayFact[], today: string): GuardStatus {
  const ordered = [...facts].sort((a, b) => a.date.localeCompare(b.date));
  const success = new Set(ordered.filter((fact) => guardDayCompletion(fact).confirmed).map((fact) => fact.date));
  let totalDays = success.size;
  let bestStreak = 0;
  let running = 0;
  let previous = "";
  for (const fact of ordered) {
    if (!success.has(fact.date)) { running = 0; previous = fact.date; continue; }
    running = previous && addDateOnlyDays(previous, 1) === fact.date ? running + 1 : 1;
    bestStreak = Math.max(bestStreak, running);
    previous = fact.date;
  }
  const todayFact = ordered.find((fact) => fact.date === today);
  const todayState = todayFact ? guardDayCompletion(todayFact) : { completed: 0, required: 0, confirmed: false, pending: false };
  let cursor = success.has(today) ? today : addDateOnlyDays(today, -1) ?? today;
  let currentStreak = 0;
  let streakStart = "";
  while (success.has(cursor)) {
    currentStreak++;
    streakStart = cursor;
    cursor = addDateOnlyDays(cursor, -1) ?? "";
  }
  return { currentStreak, bestStreak, totalDays, streakStart, today: todayState };
}
