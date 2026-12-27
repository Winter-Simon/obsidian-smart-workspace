export const STATISTICS_DEFAULTS = {
  statisticsLineWidth: 2.5,
  statisticsNodeDiameter: 11.4,
  statisticsRingWidth: 2.6,
};
export type StatisticsAppearance = typeof STATISTICS_DEFAULTS;

export function chartAppearance(raw?: Partial<StatisticsAppearance>): StatisticsAppearance {
  return { ...STATISTICS_DEFAULTS, ...statisticsPatch({ ...raw }) };
}

export const statisticsFields = [
  { key: 'statisticsLineWidth', label: 'prefs.trendWidth', min: 1, max: 4 },
  { key: 'statisticsNodeDiameter', label: 'prefs.trendDiameter', min: 6, max: 14 },
  { key: 'statisticsRingWidth', label: 'prefs.trendRing', min: .6, max: 3 },
] as const;

/** Keep absent fields absent on disk. Defaults are applied when reading the workspace. */
export function statisticsPatch(raw: Record<string, unknown>): Partial<StatisticsAppearance> {
  const result: Partial<StatisticsAppearance> = {};
  for (const { key, min, max } of statisticsFields) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value))
      result[key] = Math.max(min, Math.min(max, Math.round(value * 10) / 10));
  }
  return result;
}

export function nodeGeometry({ statisticsNodeDiameter: outer, statisticsRingWidth: stroke }: StatisticsAppearance) {
  // SVG centers the stroke on the circle. Diameter includes both outer half-strokes.
  return { radius: (outer - stroke) / 2, innerDiameter: Math.max(0, outer - 2 * stroke) };
}
