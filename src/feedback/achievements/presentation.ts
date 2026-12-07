import type { AchievementFacts, AchievementProgress } from "./types";

export type AchievementVisualState = "complete" | "progress" | "idle";

export function achievementVisualState(item: AchievementProgress, activeStage = false): AchievementVisualState {
  if (item.unlocked) return "complete";
  if (item.current > 0 || activeStage) return "progress";
  return "idle";
}

export function achievementStateIcon(state: AchievementVisualState): "award" | "sparkles" | "diamond" {
  if (state === "complete") return "award";
  if (state === "progress") return "sparkles";
  return "diamond";
}

export function recentAchievementProgress(items: AchievementProgress[], limit = 3): AchievementProgress[] {
  return items.filter((item) => item.unlocked && item.unlockAt)
    .slice()
    .sort((left, right) => right.unlockAt.localeCompare(left.unlockAt) || left.definition.title.localeCompare(right.definition.title, "zh-Hans-CN"))
    .slice(0, Math.max(0, limit));
}

export function nextAchievementProgress(items: AchievementProgress[]): AchievementProgress | null {
  return items.filter((item) => !item.unlocked && !item.unavailableReason && item.target > 0)
    .slice()
    .sort((left, right) => {
      const leftRatio = Math.max(0, Math.min(1, left.current / left.target));
      const rightRatio = Math.max(0, Math.min(1, right.current / right.target));
      return rightRatio - leftRatio || left.target - left.current - (right.target - right.current)
        || left.definition.title.localeCompare(right.definition.title, "zh-Hans-CN");
    })[0] ?? null;
}

export interface AchievementRecord {
  label: string;
  value: number;
  unit: string;
}

export function achievementPersonalRecords(facts: AchievementFacts): AchievementRecord[] {
  const records: AchievementRecord[] = [
    { label: "最佳守成", value: facts.guardBest, unit: "日" },
    { label: "累计实录", value: facts.records, unit: "篇" },
    { label: "累计收卷", value: facts.closures, unit: "次" }
  ];
  const habit = facts.habits.slice().sort((left, right) => right.current - left.current)[0];
  if (habit) records.push({ label: `${habit.name}连续`, value: habit.current, unit: habit.streakUnit ?? "日" });
  return records.filter((record) => record.value > 0);
}
