import { addDays } from "../utils/date";

export function resolveWeekOverviewEndDate(days: number, offset: number, now = new Date()): Date {
  return addDays(now, offset * days);
}

export interface WeekOverviewState {
  days: 3 | 5 | 7;
  offset: number;
}

export type WeekOverviewAction =
  | { type: "set-days"; days: 3 | 5 | 7 }
  | { type: "move"; delta: number }
  | { type: "today" };

export function reduceWeekOverviewState(state: WeekOverviewState, action: WeekOverviewAction): WeekOverviewState {
  if (action.type === "set-days") return { days: action.days, offset: 0 };
  if (action.type === "today") return { ...state, offset: 0 };
  return { ...state, offset: Math.min(0, state.offset + action.delta) };
}
