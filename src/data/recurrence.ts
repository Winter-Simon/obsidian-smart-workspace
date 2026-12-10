import { uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { addDateOnlyDays, dateOnlyOrdinal, differenceInCalendarDays, parseDateOnly, startOfDateOnlyWeek } from "../utils/date";

export type DateOnly = string;
export interface RecurrenceRule {
  kind: "daily" | "interval-days" | "weekly" | "workdays";
  interval: number;
  weekdays: number[];
  anchorDate: DateOnly;
  activeFrom?: DateOnly;
  activeUntil?: DateOnly;
  carryover?: boolean;
}

/** Stored with the source definition, never in a Habit registry or renderer cache. */
export interface RecurrenceSchedule {
  version: 1;
  legacy: "daily" | "once";
  revisions: Array<{ effectiveFrom: DateOnly; rule: RecurrenceRule | null }>;
}

export interface RecurrenceSource { recurrence?: RecurrenceSchedule | null; }
const MARKER = /<!--\s*sws:recurrence:([^\r\n]*?)\s*-->/g;

function requireDate(value: string): string {
  if (!parseDateOnly(value) || value !== value.trim()) throw new Error(`周期日期无效：${value}`);
  return value;
}

/** Explicit anchor is required: opening a view can never shift a schedule. */
export function normalizeRecurrenceDraft(draft: Partial<RecurrenceRule>, effectiveDate: DateOnly): RecurrenceRule {
  requireDate(effectiveDate);
  const kind = draft.kind ?? "daily";
  if (!["daily", "interval-days", "weekly", "workdays"].includes(kind)) throw new Error("不支持的重复方式");
  const interval = kind === "daily" || kind === "workdays" ? 1 : draft.interval ?? 1;
  if (!Number.isSafeInteger(interval) || interval < 1 || interval > 3660) throw new Error("周期间隔须为 1–3660 的整数");
  const anchorDate = requireDate(draft.anchorDate || draft.activeFrom || effectiveDate);
  const activeFrom = draft.activeFrom ? requireDate(draft.activeFrom) : undefined;
  const activeUntil = draft.activeUntil ? requireDate(draft.activeUntil) : undefined;
  if (activeUntil && activeUntil < (activeFrom || anchorDate)) throw new Error("结束日不能早于开始日");
  const weekdays = kind === "weekly" ? [...new Set(draft.weekdays ?? [])].sort((a, b) => a - b) : [];
  if (kind === "weekly" && (!weekdays.length || weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7))) {
    throw new Error("请选择至少一个有效星期");
  }
  return { kind, interval, weekdays, anchorDate, ...(activeFrom ? { activeFrom } : {}), ...(activeUntil ? { activeUntil } : {}), carryover: Boolean(draft.carryover) };
}

export function isRecurrenceDueOn(rule: RecurrenceRule, date: DateOnly): boolean {
  if (!parseDateOnly(date) || date < rule.anchorDate || (rule.activeFrom && date < rule.activeFrom) || (rule.activeUntil && date > rule.activeUntil)) return false;
  if (rule.kind === "daily") return true;
  if (rule.kind === "interval-days") return differenceInCalendarDays(rule.anchorDate, date) % rule.interval === 0;
  const weekday = new Date(dateOnlyOrdinal(date) * 86400000).getUTCDay() || 7;
  if (rule.kind === "workdays") return weekday <= 5;
  const weeks = differenceInCalendarDays(startOfDateOnlyWeek(rule.anchorDate)!, startOfDateOnlyWeek(date)!) / 7;
  return weeks % rule.interval === 0 && rule.weekdays.includes(weekday);
}

/** Inclusive. Jumps by the interval; no arbitrary horizon that loses long schedules. */
export function nextRecurrenceDate(rule: RecurrenceRule, from: DateOnly): DateOnly | null {
  requireDate(from);
  let cursor = [from, rule.anchorDate, rule.activeFrom || rule.anchorDate].sort().at(-1)!;
  if (rule.activeUntil && cursor > rule.activeUntil) return null;
  if (rule.kind === "interval-days") {
    const remainder = differenceInCalendarDays(rule.anchorDate, cursor) % rule.interval;
    cursor = addDateOnlyDays(cursor, remainder ? rule.interval - remainder : 0)!;
  } else if (rule.kind === "weekly") {
    let monday = startOfDateOnlyWeek(cursor)!;
    const anchorWeek = startOfDateOnlyWeek(rule.anchorDate)!;
    const remainder = (differenceInCalendarDays(anchorWeek, monday) / 7) % rule.interval;
    if (remainder) monday = addDateOnlyDays(monday, (rule.interval - remainder) * 7)!;
    let candidate = rule.weekdays.map((day) => addDateOnlyDays(monday, day - 1)!).find((day) => day >= cursor);
    if (!candidate) candidate = addDateOnlyDays(monday, rule.interval * 7 + rule.weekdays[0] - 1)!;
    cursor = candidate;
  } else if (rule.kind === "workdays") {
    const weekday = new Date(dateOnlyOrdinal(cursor) * 86400000).getUTCDay() || 7;
    if (weekday > 5) cursor = addDateOnlyDays(cursor, 8 - weekday)!;
  }
  return parseDateOnly(cursor) && (!rule.activeUntil || cursor <= rule.activeUntil) ? cursor : null;
}

export function scheduledDatesBetween(rule: RecurrenceRule, from: DateOnly, to: DateOnly): DateOnly[] {
  requireDate(from); requireDate(to);
  const result: string[] = [];
  let cursor = nextRecurrenceDate(rule, from);
  while (cursor && cursor <= to) {
    result.push(cursor);
    const next = addDateOnlyDays(cursor, 1);
    cursor = next && parseDateOnly(next) ? nextRecurrenceDate(rule, next) : null;
  }
  return result;
}

export function recurrenceRuleOn(schedule: RecurrenceSchedule | null | undefined, date: DateOnly): RecurrenceRule | null | undefined {
  return schedule?.revisions.filter((revision) => revision.effectiveFrom <= date).at(-1)?.rule;
}

export function isScheduleDueOn(schedule: RecurrenceSchedule | null | undefined, date: DateOnly, legacy: "daily" | "once"): boolean {
  if (!parseDateOnly(date)) return false;
  const rule = recurrenceRuleOn(schedule, date);
  return rule === undefined ? (schedule?.legacy ?? legacy) === "daily" : rule !== null && isRecurrenceDueOn(rule, date);
}

/** Same-day edits replace that day's revision; older and explicitly scheduled future revisions survive. */
export function reviseRecurrence(schedule: RecurrenceSchedule | null | undefined, rule: RecurrenceRule | null, effectiveFrom: DateOnly, legacy: "daily" | "once"): RecurrenceSchedule {
  requireDate(effectiveFrom);
  const normalized = rule ? normalizeRecurrenceDraft(rule, effectiveFrom) : null;
  return {
    version: 1, legacy: schedule?.legacy ?? legacy,
    revisions: [...(schedule?.revisions ?? []).filter((revision) => revision.effectiveFrom !== effectiveFrom), { effectiveFrom, rule: normalized }]
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
  };
}

export function parseRecurrenceMetadata(text: string): RecurrenceSchedule | null {
  const matches = [...text.matchAll(MARKER)];
  if (!matches.length) return null;
  if (matches.length !== 1) throw new Error("同一任务存在多个周期定义");
  try {
    const value = JSON.parse(decodeURIComponent(matches[0][1])) as RecurrenceSchedule;
    if (value.version !== 1 || !["daily", "once"].includes(value.legacy) || !Array.isArray(value.revisions) || !value.revisions.length) throw new Error();
    let previous = "";
    const revisions = value.revisions.map((revision) => {
      requireDate(revision.effectiveFrom);
      if (revision.effectiveFrom <= previous || revision.rule === undefined) throw new Error();
      previous = revision.effectiveFrom;
      return { effectiveFrom: revision.effectiveFrom, rule: revision.rule === null ? null : normalizeRecurrenceDraft(revision.rule, revision.effectiveFrom) };
    });
    return { version: 1, legacy: value.legacy, revisions };
  } catch { throw new Error("周期元数据无效，请检查来源任务中的 sws:recurrence 标记"); }
}

export function serializeRecurrenceMetadata(schedule: RecurrenceSchedule): string {
  // Escaping also prevents titles/units or future fields from terminating an HTML comment.
  const encoded = encodeURIComponent(JSON.stringify(schedule)).replace(/-/g, "%2D");
  const marker = `<!-- sws:recurrence:${encoded} -->`;
  parseRecurrenceMetadata(marker);
  return marker;
}

export function stripRecurrenceMetadata(text: string): string { return text.replace(MARKER, "").trimEnd(); }

export function recurrenceSummary(rule: RecurrenceRule | null | undefined): string {
  if (!rule || rule.kind === "daily") return t('recurrence.daily');
  if (rule.kind === "interval-days") return t(rule.interval === 1 ? 'recurrence.everyDay' : 'recurrence.everyDays', { count: rule.interval });
  if (rule.kind === "workdays") return t('recurrence.workdays');
  const weekdayNames = uiLanguage() === 'en'
    ? ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    : ['', '一', '二', '三', '四', '五', '六', '日'];
  const days = rule.weekdays.map(day => weekdayNames[day]);
  return t(rule.interval === 1 ? 'recurrence.weeklyOn' : 'recurrence.everyWeeks', {
    count: rule.interval, days: new Intl.ListFormat(uiLanguage()).format(days),
  });
}

export type OccurrenceStatus = "pending" | "future" | "completed" | "skipped" | "missed" | "carried";
export function occurrenceIdentity(domain: "project" | "routine", taskId: string, date: DateOnly): string {
  requireDate(date);
  if (!taskId) throw new Error("执行记录缺少任务身份");
  return `${domain}:${taskId}@${date}`;
}

export function occurrenceStatus(scheduledDate: DateOnly, today: DateOnly, carryover: boolean, explicit?: "completed" | "skipped"): OccurrenceStatus {
  requireDate(scheduledDate); requireDate(today);
  if (explicit) return explicit;
  return scheduledDate > today ? "future" : scheduledDate === today ? "pending" : carryover ? "carried" : "missed";
}
