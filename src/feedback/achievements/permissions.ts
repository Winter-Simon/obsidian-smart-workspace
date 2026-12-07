import type { AchievementDefinition } from "./types";

export type AchievementRemovalAction = "delete" | "archive";

export function canEditAchievementCondition(definition: AchievementDefinition | null, unlocked: boolean): boolean {
  return Boolean(definition && definition.kind === "tracked" && !definition.builtIn && !unlocked);
}

export function achievementRemovalAction(definition: AchievementDefinition, unlocked: boolean): AchievementRemovalAction | null {
  if (definition.builtIn) return null;
  if (definition.kind === "honor") return "delete";
  return unlocked ? "archive" : "delete";
}
