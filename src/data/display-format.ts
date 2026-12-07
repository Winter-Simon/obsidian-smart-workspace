export function deviationText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "进度偏差未知";
  const rounded = Number((Math.abs(value) * 100).toFixed(1));
  if (rounded === 0) return "进度同步";
  return value > 0 ? `领先${rounded}%` : `落后${rounded}%`;
}

export function percentagePointsToRatio(value: number | null): number | null {
  return value === null || !Number.isFinite(value) ? null : value / 100;
}
