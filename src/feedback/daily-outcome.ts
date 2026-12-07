import type { CompletionFact, DailyFeedbackFacts, DailyOutcome, DailyOutcomeGrade, FeedbackDimensionKey, OutcomeDimension } from "./types";
import { TODAY_PROGRESS_SCORING_VERSION, type TodayProgressResult } from "./today-progress";

export const OUTCOME_WEIGHTS: Record<FeedbackDimensionKey, number> = {
  keyTasks: 35,
  projects: 30,
  todos: 15,
  habits: 10,
  discipline: 10
};

const LABELS: Record<FeedbackDimensionKey, string> = {
  keyTasks: "今日要事",
  projects: "项目计划",
  todos: "普通奏办",
  habits: "习惯",
  discipline: "制度"
};

export function calculateDailyOutcome(facts: DailyFeedbackFacts, locked = false, lockedAt = ""): DailyOutcome {
  const keys: FeedbackDimensionKey[] = locked
    ? ["keyTasks", "projects", "todos", "habits", "discipline"]
    : ["keyTasks", "projects", "todos", "habits"];
  const dimensions: Partial<Record<FeedbackDimensionKey, OutcomeDimension>> = {};
  for (const key of keys) {
    const fact = facts[key] as CompletionFact | undefined;
    if (!fact || fact.total <= 0) continue;
    const completed = Math.max(0, Math.min(fact.completed, fact.total));
    dimensions[key] = {
      key,
      label: LABELS[key],
      weight: OUTCOME_WEIGHTS[key],
      completed,
      total: fact.total,
      ratio: completed / fact.total
    };
  }
  const available = Object.values(dimensions);
  const denominator = available.reduce((sum, item) => sum + item.weight, 0);
  const score = denominator > 0
    ? Math.round(available.reduce((sum, item) => sum + item.ratio * item.weight, 0) / denominator * 1000) / 10
    : 0;
  const grade = gradeForScore(score);
  return {
    date: facts.date,
    state: locked ? "locked" : "live",
    grade,
    label: labelForGrade(grade),
    score,
    dimensions,
    ...(lockedAt ? { lockedAt } : {})
  };
}

export function gradeForScore(score: number): DailyOutcomeGrade {
  if (score >= 95) return "S";
  if (score >= 90) return "A+";
  if (score >= 85) return "A";
  if (score >= 80) return "A-";
  if (score >= 75) return "B+";
  if (score >= 70) return "B";
  if (score >= 65) return "B-";
  if (score >= 60) return "C+";
  if (score >= 50) return "C";
  if (score >= 40) return "C-";
  return "D";
}

export function labelForGrade(grade: DailyOutcomeGrade): string {
  if (grade === "S") return "推进卓著";
  if (grade.startsWith("A")) return grade === "A-" ? "稳健推进" : "推进显著";
  if (grade.startsWith("B")) return "平稳推进";
  if (grade.startsWith("C")) return "尚待推进";
  return "尚未起势";
}

export function dailyOutcomeFromProgress(date: string, progress: TodayProgressResult, locked = false, lockedAt = ""): DailyOutcome {
  const grade = gradeForScore(progress.value);
  const dimensions: DailyOutcome["dimensions"] = {};
  const labels = { keyTasks: "今日要事", projectPlans: "项目计划", normalTodos: "待办库存", habits: "习惯" } as const;
  (Object.keys(labels) as Array<keyof typeof labels>).forEach((key) => {
    const category = progress.categories[key];
    if (!category.available) return;
    const dimensionKey = key === "projectPlans" ? "projects" : key === "normalTodos" ? "todos" : key;
    dimensions[dimensionKey] = { key: dimensionKey, label: labels[key], weight: progress.weights[key], completed: category.progress * category.workUnitCount, total: category.workUnitCount, ratio: category.progress };
  });
  return { date, state: locked ? "locked" : "live", grade, label: labelForGrade(grade), score: progress.value, progress: progress.value, scoringVersion: TODAY_PROGRESS_SCORING_VERSION, weights: progress.weights, dimensions, ...(lockedAt ? { lockedAt } : {}) };
}
