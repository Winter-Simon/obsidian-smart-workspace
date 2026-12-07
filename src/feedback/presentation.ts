import type { DailyOutcome, DailyOutcomeGrade, GuardStatus, MomentumState, WeeklyMomentum } from "./types";

export interface MomentumPresentation {
  className: string;
  emoji: "🙂" | "😐" | "🙁" | "";
}

export function gradeClass(grade: DailyOutcomeGrade): string {
  return `sws-feedback-grade--${grade.toLowerCase().replace("+", "plus").replace("-", "minus")}`;
}

/** Typography-only label; the persisted/internal grade remains ASCII-stable. */
export function gradeLabel(grade: DailyOutcomeGrade): string {
  return grade.replace("-", "−");
}

export function momentumPresentation(state: MomentumState): MomentumPresentation {
  if (state === "up") return { className: "sws-momentum--up", emoji: "🙂" };
  if (state === "flat") return { className: "sws-momentum--flat", emoji: "😐" };
  if (state === "down") return { className: "sws-momentum--down", emoji: "🙁" };
  return { className: "sws-momentum--insufficient", emoji: "" };
}

export function outcomeVisibleKey(outcome: DailyOutcome): string {
  return `${outcome.grade}|${outcome.label}|${outcome.state}`;
}

export function guardVisibleKey(guard: GuardStatus): string {
  return String(guard.currentStreak);
}

export function momentumVisibleKey(momentum: WeeklyMomentum): string {
  return `${momentum.state}|${momentum.symbol}|${momentum.label}`;
}

export function visibleStateChanged(previous: string | undefined, next: string): boolean {
  return previous !== next;
}
