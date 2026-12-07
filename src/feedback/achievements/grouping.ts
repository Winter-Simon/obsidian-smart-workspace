import type { AchievementFacts, AchievementProgress } from "./types";
import { resolveProjectSource } from "../../data/project-identity";
import type { ProjectAchievementDisplayOverride } from "./markdown";

export interface ProjectAchievementGroup {
  projectId: string;
  projectPath: string;
  projectName: string;
  projectDescription: string;
  projectSummary: string;
  progress: number;
  completed: boolean;
  active: boolean;
  imagePath: string;
  cover?: AchievementFacts["projects"][number]["cover"];
  achievements: AchievementProgress[];
}

export function groupProjectAchievements(
  items: AchievementProgress[],
  facts: AchievementFacts,
  displayOverrides: Record<string, ProjectAchievementDisplayOverride> = {}
): { groups: ProjectAchievementGroup[]; standalone: AchievementProgress[] } {
  const groups = new Map<string, ProjectAchievementGroup>();
  const standalone: AchievementProgress[] = [];
  for (const item of items) {
    if (item.definition.category !== "project" || !item.definition.condition) { standalone.push(item); continue; }
    const projectId = item.definition.condition.sourceId.split("::")[0];
    const project = resolveProjectSource(facts.projects, projectId, item.definition.condition.sourcePath);
    if (!project) { standalone.push(item); continue; }
    const runtimeKey = project.runtimeKey ?? project.id;
    const override = displayOverrides[`project:${runtimeKey}`] ?? displayOverrides[`project:${project.id}`];
    const group = groups.get(runtimeKey) ?? {
      projectId: runtimeKey, projectPath: project.path, projectName: override?.title || project.name,
      projectDescription: override?.description ?? "", projectSummary: project.summary ?? (project.completed ? "已结项" : "进行中"), progress: project.progress,
      completed: project.completed, active: project.active, imagePath: override?.imagePath || item.definition.imagePath || (project.cover?.kind === "image" ? project.cover.path ?? "" : ""), cover: project.cover, achievements: []
    };
    if (!group.imagePath && item.definition.imagePath) group.imagePath = item.definition.imagePath;
    group.achievements.push(item);
    groups.set(runtimeKey, group);
  }
  // Legacy percentage/milestone definitions are filtered before grouping. Any
  // remaining compatibility entries are presentation-only and have no stage
  // rank; a project is represented by one semantic completion badge.
  groups.forEach((group) => group.achievements.sort((a, b) => a.definition.title.localeCompare(b.definition.title, "zh-Hans-CN")));
  return { groups: Array.from(groups.values()), standalone };
}
