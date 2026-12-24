export const FOCUS_RAIL_THICKNESS = 48;

/** Only the temporary reminder surface grows. Keep the timer preferences intact. */
export function focusReminderBounds(timer: { width: number; height: number }, language: string, measured?: number) {
  const english = language === "en";
  const height = measured && Number.isFinite(measured) && measured > 0
    ? Math.ceil(measured) + 1 : english ? 132 : 120;
  return { width: Math.max(timer.width, english ? 312 : 252), height: timer.height + height };
}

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
