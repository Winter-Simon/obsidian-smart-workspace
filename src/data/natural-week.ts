import { currentNaturalWeek } from "./habits";
import { formatDate } from "../utils/date";

export interface NaturalWeekAxisDay {
  date: string;
  weekday: string;
  dayOfMonth: string;
  today: boolean;
}

export function buildNaturalWeekAxis(today = new Date()): NaturalWeekAxisDay[] {
  const todayText = formatDate(today);
  const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
  return currentNaturalWeek(today).map((date, index) => ({
    date,
    weekday: weekdays[index],
    dayOfMonth: String(Number(date.slice(-2))),
    today: date === todayText
  }));
}
