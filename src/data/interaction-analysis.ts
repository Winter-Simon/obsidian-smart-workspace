import type { InteractionTraceCategory, InteractionTraceEvent } from "./interaction-trace";

export interface InteractionSurfaceUsage {
  surface: string;
  opens: number;
  durationMs: number;
}

export interface InteractionTraceAnalysis {
  windowDays: number;
  eventCount: number;
  categories: Record<InteractionTraceCategory, number>;
  executionManagementRatio: number | null;
  surfaceUsage: InteractionSurfaceUsage[];
  friction: {
    quickExits: number;
    abandonedModals: number;
    repeatedTriggers: number;
  };
}

export function analyzeInteractionTrace(
  input: readonly InteractionTraceEvent[],
  now = Date.now(),
  windowDays = 14
): InteractionTraceAnalysis {
  const days = Math.max(1, Math.round(windowDays));
  const cutoff = now - days * 86_400_000;
  const events = input
    .filter((event) => {
      const at = Date.parse(event.timestamp);
      return Number.isFinite(at) && at >= cutoff && at <= now;
    })
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));

  const categories: Record<InteractionTraceCategory, number> = { navigation: 0, execution: 0, management: 0 };
  const surfaces = new Map<string, InteractionSurfaceUsage>();
  let quickExits = 0;
  let abandonedModals = 0;
  let repeatedTriggers = 0;
  let previous: InteractionTraceEvent | null = null;

  for (const event of events) {
    categories[event.category] += 1;
    const usage = surfaces.get(event.surface) ?? { surface: event.surface, opens: 0, durationMs: 0 };
    if (event.event === "surface-open") usage.opens += 1;
    if (event.event === "surface-close" && event.durationMs !== undefined) {
      usage.durationMs += event.durationMs;
      if (event.durationMs <= 5000) quickExits += 1;
    }
    surfaces.set(event.surface, usage);

    if (event.event === "modal-close" && event.result === "cancel") abandonedModals += 1;

    if (previous && repeatKey(previous) === repeatKey(event)) {
      const delta = Date.parse(event.timestamp) - Date.parse(previous.timestamp);
      if (delta >= 0 && delta <= 3000) repeatedTriggers += 1;
    }
    previous = event;
  }

  return {
    windowDays: days,
    eventCount: events.length,
    categories,
    executionManagementRatio: categories.management > 0 ? categories.execution / categories.management : null,
    surfaceUsage: [...surfaces.values()].sort((left, right) => right.durationMs - left.durationMs || right.opens - left.opens || left.surface.localeCompare(right.surface)),
    friction: { quickExits, abandonedModals, repeatedTriggers }
  };
}

function repeatKey(event: InteractionTraceEvent): string {
  return [event.event, event.surface, event.action ?? "", event.target ?? ""].join("|");
}
