import { propertyText } from "../utils/property-text";
import type { DailyOutcome, DailyOutcomeGrade, FeedbackDimensionKey } from "../feedback/types";

export interface LockedStatisticsSnapshot {
  todoCompleted: number;
  todoTotal: number;
  importantCompleted: number;
  importantTotal: number;
  projectCompleted: number;
  projectTotal: number;
  habitCompleted: number;
  habitTotal: number;
}

export function parseLockedStatisticsSnapshot(frontmatter: Record<string, unknown>): LockedStatisticsSnapshot | null {
  const fields = {
    todoCompleted: "今日统计待办完成",
    todoTotal: "今日统计待办总数",
    importantCompleted: "今日统计要事完成",
    importantTotal: "今日统计要事总数",
    projectCompleted: "今日统计项目完成",
    projectTotal: "今日统计项目总数",
    habitCompleted: "今日统计习惯完成",
    habitTotal: "今日统计习惯总数"
  } as const;
  const entries = Object.entries(fields).map(([key, field]) => {
    const raw = frontmatter[field];
    if (raw === null || raw === undefined || raw === "") return [key, Number.NaN] as const;
    return [key, Number(raw)] as const;
  });
  const values = Object.fromEntries(entries) as unknown as LockedStatisticsSnapshot;
  const valid = Object.values(values).every((value) => Number.isFinite(value) && value >= 0)
    && values.todoCompleted <= values.todoTotal
    && values.importantCompleted <= values.importantTotal
    && values.projectCompleted <= values.projectTotal
    && values.habitCompleted <= values.habitTotal;
  return valid ? values : null;
}

export function resolveHistoricalProgress(frontmatter: Record<string, unknown>, lockedOutcome: DailyOutcome | null, derived: number): number {
  // Prefer a verified close snapshot/locked value, then legacy frontmatter,
  // and finally derive from the canonical Todo facts. A legacy grade without
  // a stored numeric score must not silently become 0% and break Streak.
  const candidates = [
    lockedOutcome?.progress,
    frontmatter["今日总进度"],
    frontmatter["今日战果分数"],
    derived
  ];
  const value = candidates
    .map((candidate) => candidate === null || candidate === undefined || candidate === "" ? Number.NaN : Number(candidate))
    .find((candidate) => Number.isFinite(candidate));
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value as number)) : 0;
}

export function parseLockedOutcome(frontmatter: Record<string, unknown> | undefined, date: string): DailyOutcome | null {
  const rawGrade = propertyText(frontmatter?.["今日战果等级"] ?? "");
  // D+ was emitted by the pre-0.18.3 mapper. Read it as the new D endpoint
  // without rewriting historical Markdown on load.
  const grade = rawGrade === "D+" ? "D" : rawGrade;
  if (!isDailyGrade(grade)) return null;
  const dimensions: DailyOutcome["dimensions"] = {};
  const labels: Record<FeedbackDimensionKey, string> = {
    keyTasks: "今日要事", projects: "项目计划", todos: "普通奏办", habits: "习惯", discipline: "制度"
  };
  const legacyWeights: Record<FeedbackDimensionKey, number> = {
    keyTasks: 35, projects: 30, todos: 15, habits: 10, discipline: 10
  };
  (Object.keys(labels) as FeedbackDimensionKey[]).forEach((key) => {
    const completed = Number(frontmatter?.[`今日战果${key}完成`]);
    const total = Number(frontmatter?.[`今日战果${key}总数`]);
    if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0) return;
    dimensions[key] = { key, label: labels[key], weight: legacyWeights[key], completed, total, ratio: completed / total };
  });
  const rawScore = frontmatter?.["今日战果分数"] ?? frontmatter?.["今日总进度"];
  const parsedScore = Number(rawScore);
  const score = Number.isFinite(parsedScore) ? Math.max(0, Math.min(100, parsedScore)) : 0;
  const weights = {
    keyTasks: Number(frontmatter?.["今日进度权重今日要事"] ?? 40),
    projectPlans: Number(frontmatter?.["今日进度权重项目计划"] ?? 25),
    normalTodos: Number(frontmatter?.["今日进度权重普通奏办"] ?? 20),
    habits: Number(frontmatter?.["今日进度权重习惯"] ?? 15)
  };
  return {
    date, state: "locked", grade, label: propertyText(frontmatter?.["今日战果说明"] ?? ""), score,
    ...(Number.isFinite(parsedScore) ? { progress: score } : {}),
    scoringVersion: propertyText(frontmatter?.["今日进度计分版本"] ?? "category-bucket-v1"), weights, dimensions,
    lockedAt: propertyText(frontmatter?.["今日战果锁定时间"] ?? "")
  };
}

function isDailyGrade(value: string): value is DailyOutcomeGrade {
  return ["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D"].includes(value);
}
