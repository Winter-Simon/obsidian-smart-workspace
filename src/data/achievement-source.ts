import type { AchievementWorkspace } from "./achievement-service";
import type { JourneyEvent } from "../feedback/types";
import { resolveProjectSource } from "./project-identity";
import { resolveDecisionSource } from "./decision-identity";

export interface AchievementSourceResolution {
  path: string;
  via: "stable-identity" | "path";
}

/** Resolve durable event identity before falling back to legacy Vault-relative paths. */
export function resolveAchievementSource(
  event: JourneyEvent,
  data: Pick<AchievementWorkspace, "facts" | "progress">,
  exists: (path: string) => boolean
): AchievementSourceResolution | null {
  const progress = data.progress.find((item) => item.journeyEvent?.id === event.id
    || (event.sourceType === "achievement" && item.definition.id === event.sourceId));
  const condition = progress?.definition.condition;
  const identityCandidates: string[] = [];

  const projectCondition = condition && ["project-progress", "project-complete", "project-milestone"].includes(condition.type);
  if ((event.sourceType === "project" && event.type === "project") || projectCondition) {
    const projectId = projectCondition ? condition.sourceId.split("::")[0] : event.sourceId;
    const sourcePath = projectCondition ? condition.sourcePath : event.sourcePath;
    const project = resolveProjectSource(data.facts.projects, projectId, sourcePath);
    if (project) identityCandidates.push(project.path);
  }

  if (event.type === "decision" || condition?.type === "decision-formalized") {
    const decision = resolveDecisionSource(
      data.facts.decisions,
      condition?.type === "decision-formalized" ? condition.sourceId : event.sourceId,
      condition?.type === "decision-formalized" ? condition.sourcePath : event.sourcePath
    );
    if (decision) identityCandidates.push(decision.path);
  }

  for (const candidate of uniqueVaultCandidates(identityCandidates)) {
    if (exists(candidate)) return { path: candidate, via: "stable-identity" };
  }

  const pathCandidates = [
    condition?.sourcePath ?? "",
    progress?.definition.sourcePath ?? "",
    event.sourcePath
  ];
  for (const candidate of uniqueVaultCandidates(pathCandidates)) {
    if (exists(candidate)) return { path: candidate, via: "path" };
  }
  return null;
}

export function normalizeAchievementSourcePath(value: string): string {
  let path = value.trim().replace(/^\[\[|\]\]$/g, "").replace(/\\/g, "/");
  path = path.split("|", 1)[0].split("#", 1)[0].trim();
  if (/^[A-Za-z]:\//.test(path)) return "";
  path = path.replace(/^\/+/, "").replace(/\/{2,}/g, "/").replace(/^\.\//, "");
  return path;
}

function uniqueVaultCandidates(values: string[]): string[] {
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalizeAchievementSourcePath(value);
    if (!normalized) continue;
    for (const candidate of [normalized, /\.[^/]+$/.test(normalized) ? "" : `${normalized}.md`]) {
      if (candidate && !result.includes(candidate)) result.push(candidate);
    }
  }
  return result;
}
