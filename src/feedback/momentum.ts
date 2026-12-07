import type { MomentumDimensionComparison, WeeklyMomentum } from "./types";

export const MOMENTUM_DEAD_ZONE = 7;

export function compareWeeklyMomentum(items: MomentumDimensionComparison[], deadZone = MOMENTUM_DEAD_ZONE): WeeklyMomentum {
  const comparable = items.filter((item) => item.current !== null && item.previous !== null);
  if (comparable.length === 0) return { state: "insufficient", label: "积累中", symbol: "·", reasons: ["同期数据仍在积累"] };
  const judged = comparable.map((item) => {
    const rawDelta = item.current! - item.previous!;
    const delta = item.lowerIsBetter ? -rawDelta : rawDelta;
    const state = delta >= deadZone ? "improved" : delta <= -deadZone ? "declined" : "flat";
    const reason = state === "improved"
      ? `${item.label}较上周同期改善`
      : state === "declined"
        ? `${item.label}较上周同期下降`
        : `${item.label}与上周同期基本持平`;
    return { ...item, state, reason };
  });
  const improved = judged.filter((item) => item.state === "improved");
  const declined = judged.filter((item) => item.state === "declined");
  const coreImproved = improved.some((item) => item.key === "keyTasks" || item.key === "projects");
  const coreDeclined = declined.some((item) => item.key === "keyTasks" || item.key === "projects");
  let state: WeeklyMomentum["state"] = "flat";
  if ((improved.length > declined.length && coreImproved) || (improved.length >= 2 && declined.length === 0)) state = "up";
  if ((declined.length > improved.length && coreDeclined) || (declined.length >= 2 && improved.length === 0)) state = "down";
  const prioritized = state === "up" ? [...improved, ...judged.filter((item) => item.state === "flat"), ...declined]
    : state === "down" ? [...declined, ...judged.filter((item) => item.state === "flat"), ...improved]
      : judged;
  const reasons = prioritized.slice(0, 4).map((item) => item.reason);
  if (reasons.length < 2) reasons.push("其余指标数据仍在积累");
  return {
    state,
    label: state === "up" ? "上行" : state === "down" ? "下行" : "平稳",
    symbol: state === "up" ? "↑" : state === "down" ? "↓" : "→",
    reasons
  };
}
