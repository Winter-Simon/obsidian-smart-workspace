import type { JourneyEvent } from "./types";
import type { AchievementDefinition } from "./achievements/types";

export function normalizeJourneySemanticPath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/\.md$/i, "");
}

export function achievementDefinitionSemanticKey(definition: AchievementDefinition): string {
  const condition = definition.condition;
  if (!condition) return `achievement:${definition.id}`;
  const path = normalizeJourneySemanticPath(condition.sourcePath);
  if (condition.type === "project-complete") return `achievement:project:${path || condition.sourceId}:completed`;
  if (condition.type === "project-progress") return `achievement:project:${path || condition.sourceId}:progress:${condition.target}`;
  if (condition.type === "project-milestone") {
    const milestoneId = condition.sourceId.split("::")[1] ?? condition.sourceId;
    return `achievement:project:${path || condition.sourceId.split("::")[0]}:milestone:${milestoneId}`;
  }
  if (condition.type === "decision-formalized") return `achievement:decision:${path || condition.sourceId}:formalized`;
  return `achievement:${definition.id}`;
}

export function journeyEventSemanticKey(event: JourneyEvent): string {
  const path = normalizeJourneySemanticPath(event.sourcePath);
  if (event.sourceType === "achievement") {
    if (event.sourceId.startsWith("builtin:project:")) {
      if (event.sourceId.endsWith(":completed")) return `achievement:project:${path || event.sourceId}:completed`;
      const milestone = /:milestone:([^:]+)$/.exec(event.sourceId)?.[1];
      if (milestone) return `achievement:project:${path || event.sourceId}:milestone:${milestone}`;
      const progress = /:(25|50|75)$/.exec(event.sourceId)?.[1];
      if (progress) return `achievement:project:${path || event.sourceId}:progress:${progress}`;
    }
    if (event.sourceId.startsWith("builtin:decision:") && event.sourceId.endsWith(":formalized")) {
      return `achievement:decision:${path || event.sourceId}:formalized`;
    }
    return `achievement:${event.sourceId || event.id}`;
  }
  if (event.type === "project" && event.sourceType === "project") {
    const identity = path || event.sourceId || event.id;
    const phaseOneAttempt = /:phase-one-(\d+):completed$/.exec(event.id)?.[1];
    if (phaseOneAttempt) return `project:${identity}:phase-one:${phaseOneAttempt}:completed`;
    if (event.id.endsWith(":completed") || /项目结项/.test(event.title)) return `project:${identity}:completed`;
    const milestone = /:custom:([^:]+)$/.exec(event.id)?.[1];
    if (milestone) return `project:${identity}:milestone:${milestone}`;
  }
  return `event:${event.id}`;
}

export function canonicalJourneyEvents(events: JourneyEvent[]): JourneyEvent[] {
  const canonical = new Map<string, JourneyEvent>();
  for (const event of events) {
    const key = journeyEventSemanticKey(event);
    const existing = canonical.get(key);
    if (!existing || compareJourneyEventPriority(event, existing) < 0) canonical.set(key, event);
  }
  return Array.from(canonical.values()).sort((a, b) =>
    b.date.localeCompare(a.date) || a.id.localeCompare(b.id)
  );
}

export function earliestSemanticJourneyEvent(events: readonly JourneyEvent[], semanticKey: string): JourneyEvent | null {
  return events
    .filter((event) => journeyEventSemanticKey(event) === semanticKey)
    .sort(compareJourneyEventPriority)[0] ?? null;
}

function compareJourneyEventPriority(a: JourneyEvent, b: JourneyEvent): number {
  return a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
}
