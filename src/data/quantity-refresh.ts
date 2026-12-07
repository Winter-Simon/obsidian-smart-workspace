import type { RenderInstrumentation } from "./render-instrumentation";

export function parseQuantityPreview(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function quantityCompletionChanged(previous: number, current: number, total: number): boolean {
  return total > 0 && (previous >= total) !== (current >= total);
}

export function nextProjectMetricCurrent(current: number | null, delta: number): number {
  return Math.max(0, (current ?? 0) + delta);
}

export function shouldApplyQuantityPreview(closed: boolean, progress: number | null, stableId: string | undefined): boolean {
  return !closed && progress !== null && Boolean(stableId);
}

export function quantityCommitRefreshPlan(
  previous: number,
  current: number,
  total: number,
  projectProgressBefore: number | null,
  projectProgressAfter: number | null
): { todo: boolean; project: boolean } {
  return {
    todo: quantityCompletionChanged(previous, current, total),
    project: projectProgressBefore !== projectProgressAfter
  };
}

export function recordQuantityPatch(counters: RenderInstrumentation, previous: number, current: number, total: number): boolean {
  const completionChanged = quantityCompletionChanged(previous, current, total);
  if (!completionChanged) counters.increment("todo");
  return completionChanged;
}
