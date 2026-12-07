/** Fractional thresholds remain authoritative. Explain integer-only interpretation without changing validation. */
export function discreteQuotaIntegerHint(quota: number, unit?: string): number | null {
  const discreteUnits = new Set(["题", "次", "个", "项", "篇", "本", "组"]);
  if (!Number.isFinite(quota) || quota <= 0 || Number.isInteger(quota) || !discreteUnits.has((unit ?? "").trim())) return null;
  return Math.ceil(quota);
}
