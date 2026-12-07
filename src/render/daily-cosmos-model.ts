/** Visual projection only: the orbit artwork now follows the canonical Streak day count. */
export function streakCosmosProgress(streakDays: number): number {
  if (!Number.isFinite(streakDays)) return 0;
  // One planet per qualified day 1–9; the existing comet appears on day 10.
  return Math.min(10, Math.max(0, Math.floor(streakDays))) * 10;
}
export function dailyCosmosPlanetCounts(progress: number): [number, number, number] {
  const safe = Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0;
  const planets = safe === 0 ? 0 : Math.min(9, Math.ceil(safe / 10));
  return [Math.min(3, planets), Math.min(3, Math.max(0, planets - 3)), Math.min(3, Math.max(0, planets - 6))];
}

export function dailyCosmosHasComet(progress: number): boolean {
  return Number.isFinite(progress) && progress >= 100;
}
