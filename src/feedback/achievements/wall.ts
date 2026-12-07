import { groupProjectAchievements, type ProjectAchievementGroup } from "./grouping";
import { isHonorAchievement } from "./honor";
import type { AchievementVisualState } from "./presentation";
import type { AchievementCategory, AchievementFacts, AchievementProgress } from "./types";
import type { ProjectAchievementDisplayOverride } from "./markdown";

export type AchievementStatusFilter = "all" | "unlocked" | "progress" | "locked";
export type AchievementBrowseStatus = Exclude<AchievementStatusFilter, "all">;
export type AchievementBrowseCategory = AchievementCategory | "honor";

export type AchievementWallEntry =
  | { kind: "project"; group: ProjectAchievementGroup; status: AchievementBrowseStatus; category: "project"; latestUnlockAt: string }
  | { kind: "achievement"; item: AchievementProgress; status: AchievementBrowseStatus; category: AchievementBrowseCategory; latestUnlockAt: string };

export function achievementBrowseCategory(item: AchievementProgress): AchievementBrowseCategory {
  return isHonorAchievement(item.definition) ? "honor" : item.definition.category;
}

/**
 * Builds one live-or-unlocked badge per project before applying browse filters.
 */
export function achievementWallEntries(
  items: AchievementProgress[],
  facts: AchievementFacts,
  status: AchievementStatusFilter,
  category: AchievementBrowseCategory | "all",
  showLocked: boolean,
  displayOverrides: Record<string, ProjectAchievementDisplayOverride> = {}
): AchievementWallEntry[] {
  const grouped = groupProjectAchievements(items, facts, displayOverrides);
  const entries: AchievementWallEntry[] = [
    ...grouped.groups.map((group): AchievementWallEntry => {
      const browseStatus = projectAchievementBrowseStatus(group);
      return {
        kind: "project",
        group,
        status: browseStatus,
        category: "project",
        latestUnlockAt: browseStatus === "unlocked" ? latestProjectUnlockAt(group) : ""
      };
    }),
    ...grouped.standalone.map((item): AchievementWallEntry => {
      const browseStatus = achievementProgressBrowseStatus(item);
      return {
        kind: "achievement",
        item,
        status: browseStatus,
        category: achievementBrowseCategory(item),
        latestUnlockAt: browseStatus === "unlocked" ? item.unlockAt : ""
      };
    })
  ];
  const filtered = entries.filter((entry) => {
    if (category !== "all" && entry.category !== category) return false;
    if (status === "all" && !showLocked && entry.status === "locked") return false;
    return achievementEntryMatchesStatus(entry, status);
  });
  if (status === "unlocked") {
    filtered.sort((left, right) => right.latestUnlockAt.localeCompare(left.latestUnlockAt)
      || entryTitle(left).localeCompare(entryTitle(right), "zh-Hans-CN"));
  }
  return filtered;
}

export function achievementEntryMatchesStatus(entry: AchievementWallEntry, status: AchievementStatusFilter): boolean {
  if (status === "all") return true;
  return entry.status === status;
}

export function achievementProgressBrowseStatus(item: AchievementProgress): AchievementBrowseStatus {
  if (item.unlocked) return "unlocked";
  return item.current > 0 ? "progress" : "locked";
}

export function projectAchievementBrowseStatus(group: ProjectAchievementGroup): AchievementBrowseStatus {
  const terminal = projectCompletionStage(group);
  const aggregateUnlocked = terminal ? terminal.unlocked : group.completed;
  if (aggregateUnlocked) return "unlocked";
  return group.active ? "progress" : "locked";
}

export function achievementBrowseVisualState(status: AchievementBrowseStatus): AchievementVisualState {
  if (status === "unlocked") return "complete";
  return status === "progress" ? "progress" : "idle";
}

export function journeyDisplayTitle(title: string): string {
  const raw = title.trim();
  const withoutAchievementPrefix = raw.replace(/^(?:成就达成[：:]\s*)+/, "");
  const display = withoutAchievementPrefix
    .replace(/^\d{4}[-/.]\d{2}[-/.]\d{2}(?:\s*[-—–_·]\s*|\s+)/, "")
    .trim();
  return display || withoutAchievementPrefix.trim() || raw;
}

function projectCompletionStage(group: ProjectAchievementGroup): AchievementProgress | undefined {
  return group.achievements.find((item) => item.definition.condition?.type === "project-complete");
}

function latestProjectUnlockAt(group: ProjectAchievementGroup): string {
  const terminal = projectCompletionStage(group);
  return terminal?.unlocked ? terminal.unlockAt : "";
}

function entryTitle(entry: AchievementWallEntry): string {
  return entry.kind === "project" ? entry.group.projectName : entry.item.definition.title;
}
