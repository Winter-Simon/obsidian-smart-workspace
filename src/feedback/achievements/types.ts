import type { JourneyEvent, JourneyImportance } from "../types";

export type AchievementCategory = "guard" | "project" | "record" | "finance" | "decision" | "custom";
export type AchievementKind = "tracked" | "honor";
export type AchievementConditionType =
  | "guard-days"
  | "habit-streak"
  | "project-progress"
  | "project-complete"
  | "project-milestone"
  | "record-count"
  | "closure-count"
  | "finance-reconcile-streak"
  | "finance-positive-months"
  | "finance-emergency-fund"
  | "decision-formalized"
  | "focus-session-count"
  | "focus-session-minutes"
  | "focus-streak-days"
  | "focus-week-minutes"
  | "focus-total-minutes";

export interface AchievementCondition {
  type: AchievementConditionType;
  target: number;
  sourceId: string;
  sourcePath: string;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  category: AchievementCategory;
  importance: JourneyImportance;
  kind: AchievementKind;
  condition?: AchievementCondition;
  achievedAt?: string;
  sourcePath?: string;
  builtIn: boolean;
  imagePath?: string;
  archived?: boolean;
}

export interface AchievementFacts {
  today: string;
  guardCurrent: number;
  guardBest: number;
  records: number;
  closures: number;
  habits: Array<{ id: string; name: string; current: number; streakUnit?: "日" | "次" }>;
  projects: Array<{ id: string; runtimeKey?: string; path: string; name: string; summary?: string; progress: number; completed: boolean; active: boolean; cover?: { kind: "preset" | "image"; icon?: string; tone?: string; path?: string }; milestones: Array<{ id: string; name: string; completed: boolean; threshold: number | null }> }>;
  decisions: Array<{ id: string; runtimeKey?: string; path: string; title: string; date: string }>;
  finance: {
    transactionCount: number;
    reconcileBest: number;
    positiveMonthCount: number;
    currentMonth: {
      savingsRate: number | null;
      budgetUsage: number | null;
      emergencyFundProgress: number | null;
      emergencyFundTargetCents: number;
    };
  };
  focus: { sessionCount: number; longestMinutes: number; streakDays: number; bestWeekMinutes: number; totalMinutes: number; };
}

export interface AchievementProgress {
  definition: AchievementDefinition;
  current: number;
  target: number;
  unlocked: boolean;
  unlockAt: string;
  unlockDateKnown: boolean;
  unavailableReason: string;
  journeyEvent: JourneyEvent | null;
  decisionDate: string;
}
