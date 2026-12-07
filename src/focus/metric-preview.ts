/** Focus interval owner remains FocusController; this is display-only math. */
export interface FocusMetricSnapshot {
  projectId: string;
  metricId: string;
  name: string;
  unit: string;
  secondsPerUnit: number;
  /** Archived and manual progress only; excludes the currently running session. */
  recordedValue: number;
  target: number | null;
}
function amount(value: number): string {
  return Number(Math.max(0, value).toFixed(2)).toString();
}
export function focusMetricLiveText(snapshot: FocusMetricSnapshot, effectiveSeconds: number): string {
  const eligible = effectiveSeconds >= 60;
  const current = snapshot.recordedValue + (eligible ? effectiveSeconds / snapshot.secondsPerUnit : 0);
  const goal = snapshot.target === null ? "" : " / " + amount(snapshot.target) + " " + snapshot.unit;
  if (!eligible) return snapshot.name + " · 预计 " + amount(current) + (goal || " " + snapshot.unit) + " · 满 1 分钟后计入";
  return snapshot.name + " · 预计 " + amount(current) + (goal || " " + snapshot.unit)
    + " · 本次 +" + amount(Math.max(0, effectiveSeconds) / snapshot.secondsPerUnit) + " " + snapshot.unit;
}
export function focusMetricReceiptText(snapshot: FocusMetricSnapshot, effectiveSeconds: number): string {
  const goal = snapshot.target === null ? "" : " / " + amount(snapshot.target) + " " + snapshot.unit;
  if (effectiveSeconds < 60) return snapshot.name + " · 未满 1 分钟，本次不计入 · 归档累计 " + amount(snapshot.recordedValue) + (goal || " " + snapshot.unit);
  return snapshot.name + " · 本次有效 " + amount(Math.max(0, effectiveSeconds) / snapshot.secondsPerUnit) + " " + snapshot.unit
    + " · 归档累计 " + amount(snapshot.recordedValue) + (goal || " " + snapshot.unit);
}
