import type { JourneyEvent } from "../types";
import type { AchievementDefinition, AchievementProgress } from "./types";

const PERCENT_STAGE = /(?:^|:)(25|50|75)(?::unlocked)?$/;

export function isDeprecatedProjectPercentageDefinition(definition: AchievementDefinition): boolean {
  return definition.condition?.type === "project-progress"
    || (definition.category === "project" && PERCENT_STAGE.test(definition.id));
}

export function isDeprecatedProjectPercentageProgress(progress: AchievementProgress): boolean {
  return isDeprecatedProjectPercentageDefinition(progress.definition);
}

export function isDeprecatedProjectPercentageEvent(event: JourneyEvent): boolean {
  if (event.sourceType === "achievement" && /^builtin:project:/.test(event.sourceId) && PERCENT_STAGE.test(event.sourceId)) return true;
  if (event.type !== "project") return false;
  if (PERCENT_STAGE.test(event.id)) return true;
  return /(?:达到\s*(?:25|50|75)%|(?:25|75)%\s*节点|项目过半)/.test(event.title);
}
