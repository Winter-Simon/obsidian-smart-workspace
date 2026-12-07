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

export function calculateGuardStatus(facts: GuardDayFact[], today: string, frozen: readonly { date: string; confirmed: boolean }[] = []): GuardStatus {
  const states = new Map(facts.map(fact => [fact.date, guardDayCompletion(fact).confirmed]));
  for (const fact of frozen) states.set(fact.date, fact.confirmed);
  const ordered = [...states.keys()].sort();
  const success = new Set(ordered.filter(date => states.get(date)));
  let totalDays = success.size;
  let bestStreak = 0;
  let running = 0;
  let previous = "";
  for (const date of ordered) {
    if (!success.has(date)) { running = 0; previous = date; continue; }
    running = previous && addDateOnlyDays(previous, 1) === date ? running + 1 : 1;
    bestStreak = Math.max(bestStreak, running);
    previous = date;
  }
  const todayFact = facts.find((fact) => fact.date === today);
  const liveToday = todayFact ? guardDayCompletion(todayFact) : { completed: 0, required: 0, confirmed: false, pending: false };
  const frozenToday = frozen.find(fact => fact.date === today);
  // A frozen confirmation does not reconstruct the individual checks. Consumers
  // must not present these live component counts as a recovered historical detail.
  const todayState = frozenToday ? { ...liveToday, confirmed: frozenToday.confirmed, pending: false, detailsUnavailable: true } : liveToday;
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
