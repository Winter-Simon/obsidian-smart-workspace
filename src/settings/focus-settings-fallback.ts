import { workspaceReviewLayers } from '../data/calendar-review';

const retiredCalendarKeys = [
  'calendarDefaultView', 'calendarShowIsoWeek', 'calendarInboxPath', 'calendarShowRoutinePreview',
  'calendarThoughtDefaultExpansion', 'calendarWeekendEmphasis', 'calendarSplitRatio', 'calendarMonthShowPastEvents',
  'calendarMonthShowCompletedPastEvents', 'calendarMonthRecordPreviewLines', 'calendarWeekPastMode',
  'calendarWeekCardWidth', 'calendarProjectDeadlineIds', 'calendarHidePastTaskMarkers',
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Preserve settings owned by other features, including their diary heading preferences.
export function cleanWorkspaceCalendarSettings(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const next = { ...raw };
  let changed = false;
  for (const key of retiredCalendarKeys) {
    if (Object.hasOwn(next, key)) { delete next[key]; changed = true; }
  }
  if (Array.isArray(raw.calendarReviewDisplayLayers)) {
    const layers = workspaceReviewLayers(raw.calendarReviewDisplayLayers);
    if (layers.length !== raw.calendarReviewDisplayLayers.length) {
      next.calendarReviewDisplayLayers = layers;
      changed = true;
    }
  }
  if (isObject(raw.calendarColors) && Object.hasOwn(raw.calendarColors, 'reviewRecord')) {
    const colors = { ...raw.calendarColors };
    delete colors.reviewRecord;
    next.calendarColors = colors;
    changed = true;
  }
  return changed ? next : raw;
}

export async function readFocusSettingsFallback(
  saved: Record<string, unknown>,
  adapter: { exists(path: string): Promise<boolean>; read(path: string): Promise<string> },
  configDir: string,
  persist: (fallback: unknown) => Promise<void>,
): Promise<unknown> {
  if (Object.hasOwn(saved, 'focusSettingsFallback')) {
    const fallback = saved.focusSettingsFallback;
    if (!isObject(fallback)) return fallback;
    const settings = cleanWorkspaceCalendarSettings(fallback.settings);
    if (settings === fallback.settings) return fallback;
    const cleaned = { ...fallback, settings };
    await persist(cleaned);
    return cleaned;
  }
  const path = `${configDir}/plugins/smart-workspace/data.json`;
  const legacy: unknown = await adapter.exists(path) ? JSON.parse(await adapter.read(path)) : null;
  const settings = legacy && typeof legacy === 'object' && !Array.isArray(legacy)
    ? (legacy as { settings?: unknown }).settings : undefined;
  const fallback = settings && typeof settings === 'object' && !Array.isArray(settings) ? { settings: cleanWorkspaceCalendarSettings(settings) } : null;
  if (fallback !== null) await persist(fallback);
  return fallback;
}
