export const FOCUS_RAIL_THICKNESS = 48;

export const FOCUS_TIMER_DIMENSIONS = {
  focusCompactWidth: { min: 200, max: 300, initial: 260 },
  focusSidebarHeight: { min: 176, max: 300, initial: 240 },
} as const;

export type FocusTimerDimension = keyof typeof FOCUS_TIMER_DIMENSIONS;

export function normalizeFocusTimerDimension(key: FocusTimerDimension, value: unknown): number {
  const { min, max, initial } = FOCUS_TIMER_DIMENSIONS[key];
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(value, max)))
    : initial;
}
