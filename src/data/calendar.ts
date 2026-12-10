import { uiDate, uiLanguage } from "../i18n/language";
import { t } from "../i18n/messages";
import { addDateOnlyDays, compareDateOnly, dateOnlyOrdinal, formatDateOnly, parseDateOnly, startOfDateOnlyWeek, todayDateOnly } from "../utils/date";
import { normalizeHeadingSubject } from "../utils/markdown";
import type { TodayTodo, TodoSource } from "./todo-types";
import { parseTodoLine, serializeTodoLine } from "./todo-line";
import { extractDiaryRecord } from "./diary-editor";

export type CalendarView = "month" | "week" | "list";
export type CalendarMonthPresentation = "overview" | "agenda";
export type CalendarPerspective = "review" | "natural" | "outlook";
export type CalendarFilter = "all" | "important" | "project" | "habit" | "ordinary" | "completed";
export type CalendarListSection = "inbox" | "overdue" | "today" | "tomorrow" | "next-seven" | "later" | "completed";

export interface CalendarDayCell {
  date: string;
  day: number;
  inMonth: boolean;
  today: boolean;
  selected: boolean;
  isoWeek: number;
}

export interface CalendarPerspectiveWindow {
  perspective: CalendarPerspective;
  coreStart: string;
  coreEnd: string;
  gridStart: string;
  gridEnd: string;
}

export function calendarPerspectiveWindow(
  perspective: CalendarPerspective,
  anchor: string,
  today = todayDateOnly()
): CalendarPerspectiveWindow {
  if (perspective === "natural") {
    const month = monthAnchor(anchor);
    const parts = parseDateOnly(month)!;
    const nextMonth = parts.month === 12
      ? formatDateOnly({ year: parts.year + 1, month: 1, day: 1 })
      : formatDateOnly({ year: parts.year, month: parts.month + 1, day: 1 });
    const coreEnd = addDateOnlyDays(nextMonth, -1)!;
    const cells = calendarVisibleMonthCells(month, today, today);
    return {
      perspective,
      coreStart: month,
      coreEnd,
      gridStart: cells[0]?.date ?? month,
      gridEnd: cells.at(-1)?.date ?? coreEnd
    };
  }
  const safeAnchor = parseDateOnly(anchor) ? anchor : today;
  const coreStart = perspective === "outlook" ? safeAnchor : addDateOnlyDays(safeAnchor, -29)!;
  const coreEnd = perspective === "outlook" ? addDateOnlyDays(safeAnchor, 29)! : safeAnchor;
  const gridStart = startOfDateOnlyWeek(coreStart) ?? coreStart;
  const endWeekStart = startOfDateOnlyWeek(coreEnd) ?? coreEnd;
  const gridEnd = addDateOnlyDays(endWeekStart, 6) ?? coreEnd;
  return { perspective, coreStart, coreEnd, gridStart, gridEnd };
}

export function calendarPerspectiveCells(
  perspective: CalendarPerspective,
  anchor: string,
  selectedDate: string,
  today = todayDateOnly()
): CalendarDayCell[] {
  if (perspective === "natural") return calendarVisibleMonthCells(anchor, selectedDate, today);
  const window = calendarPerspectiveWindow(perspective, anchor, today);
  const count = dateOnlyOrdinal(window.gridEnd) - dateOnlyOrdinal(window.gridStart) + 1;
  return Array.from({ length: Math.max(0, count) }, (_, index) => {
    const date = addDateOnlyDays(window.gridStart, index)!;
    const parts = parseDateOnly(date)!;
    return {
      date,
      day: parts.day,
      inMonth: date >= window.coreStart && date <= window.coreEnd,
      today: date === today,
      selected: date === selectedDate,
      isoWeek: isoWeekNumber(date)
    };
  });
}

/** Keep Inspector arrow navigation inside the visible period until its core date range ends. */
export function calendarInspectorAnchorForDate(perspective: CalendarPerspective, anchor: string, date: string): string {
  const window = calendarPerspectiveWindow(perspective, anchor);
  return date >= window.coreStart && date <= window.coreEnd ? anchor : date;
}

export function calendarPerspectiveDirection(from: CalendarPerspective, to: CalendarPerspective): "past" | "future" | "none" {
  const rank: Record<CalendarPerspective, number> = { review: 0, natural: 1, outlook: 2 };
  if (rank[to] === rank[from]) return "none";
  return rank[to] > rank[from] ? "future" : "past";
}

export function calendarPerspectivePeriodLabel(perspective: CalendarPerspective, anchor: string): string {
  if (perspective === "natural") return calendarPeriodLabel(anchor, "month");
  const { coreStart, coreEnd } = calendarPerspectiveWindow(perspective, anchor);
  const start = parseDateOnly(coreStart)!;
  const end = parseDateOnly(coreEnd)!;
  const range = start.year === end.year
    ? start.month + "/" + start.day + "—" + end.month + "/" + end.day
    : start.year + "/" + start.month + "/" + start.day + "—" + end.year + "/" + end.month + "/" + end.day;
  return (perspective === "outlook" ? "未来30天" : "过去30天") + " · " + range;
}


export interface CalendarDaySummary {
  date: string;
  hasDiary: boolean;
  openTodoCount: number;
  importantOpenTodoCount: number;
  completedTodoCount: number;
  hasLockedOutcome: boolean;
  topOpenTodos: CalendarPreviewTodo[];
}

export interface CalendarPreviewTodo {
  id: string;
  title: string;
  sourceType: TodoSource;
  important: boolean;
}

export interface CalendarDayPresentation {
  classes: string[];
  markers: Array<{ kind: "diary" | "task"; text: string; title: string }>;
}

export interface CalendarMovePolicy {
  movable: boolean;
  copyable: boolean;
  reason: string;
}

export type WeeklyNodeKind = "important" | "deadline" | "overdue-important";
export interface WeeklyNodeProjection { date: string; kind: WeeklyNodeKind; title: string; rank: number; }
export interface RhythmBucket { total: number; completed: number; open: number; }
export interface WeeklyRhythmDay {
  date: string;
  important: RhythmBucket;
  project: RhythmBucket;
  deadline: { total: number };
}

type WeeklyTodoFact = Pick<TodayTodo, "text" | "completed" | "important" | "source">;
type WeeklyDeadlineFact = { projectName: string };

export function weeklySelectedCommitmentCount(entries: ReadonlyArray<{ state: string }>): number {
  return entries.filter((entry) => entry.state !== "dropped").length;
}

export function projectWeeklyNodes(
  dates: readonly string[],
  todosByDate: ReadonlyMap<string, readonly WeeklyTodoFact[]>,
  deadlinesByDate: ReadonlyMap<string, readonly WeeklyDeadlineFact[]>,
  today = todayDateOnly()
): WeeklyNodeProjection[] {
  return dates.flatMap((date) => [
    ...(deadlinesByDate.get(date) ?? []).map((deadline) => ({ date, kind: "deadline" as const, title: deadline.projectName, rank: 1 })),
    ...(todosByDate.get(date) ?? [])
      .filter((todo) => !todo.completed && todo.important)
      .map((todo) => ({ date, kind: date < today ? "overdue-important" as const : "important" as const, title: todo.text, rank: date < today ? 0 : 2 }))
  ]).sort((left, right) => left.rank - right.rank || left.date.localeCompare(right.date) || left.title.localeCompare(right.title, "zh-Hans-CN"));
}

export function projectWeeklyRhythm(
  dates: readonly string[],
  todosByDate: ReadonlyMap<string, readonly WeeklyTodoFact[]>,
  deadlinesByDate: ReadonlyMap<string, readonly WeeklyDeadlineFact[]>
): WeeklyRhythmDay[] {
  return dates.map((date) => {
    const todos = todosByDate.get(date) ?? [];
    const bucket = (matching: readonly WeeklyTodoFact[]): RhythmBucket => ({
      total: matching.length,
      completed: matching.filter((todo) => todo.completed).length,
      open: matching.filter((todo) => !todo.completed).length
    });
    return {
      date,
      important: bucket(todos.filter((todo) => todo.important)),
      project: bucket(todos.filter((todo) => todo.source === "project")),
      deadline: { total: deadlinesByDate.get(date)?.length ?? 0 }
    };
  });
}

export function calendarWeekendSurfaceLevel(value: unknown): "off" | "default" | "strong" {
  const emphasis = Number(value);
  if (!Number.isFinite(emphasis) || emphasis <= 0) return "off";
  return emphasis >= 15 ? "strong" : "default";
}

export function monthAnchor(value: string): string {
  const parts = parseDateOnly(value) ?? parseDateOnly(todayDateOnly())!;
  return formatDateOnly({ year: parts.year, month: parts.month, day: 1 });
}

export function shiftCalendarMonth(value: string, delta: number): string {
  const parts = parseDateOnly(monthAnchor(value))!;
  const serial = parts.year * 12 + parts.month - 1 + delta;
  return formatDateOnly({ year: Math.floor(serial / 12), month: ((serial % 12) + 12) % 12 + 1, day: 1 });
}

/** Human-readable context for the shared Calendar period control. */
export function calendarPeriodLabel(anchor: string, view: CalendarView): string {
  const parts = parseDateOnly(anchor) ?? parseDateOnly(todayDateOnly())!;
  if (view === "month") return uiDate(new Date(parts.year, parts.month - 1, 1), { year: "numeric", month: "long" });
  if (view === "list") return t("calendar.list");
  const start = startOfDateOnlyWeek(anchor) ?? anchor;
  const end = addDateOnlyDays(start, 6) ?? start;
  const first = parseDateOnly(start)!;
  const last = parseDateOnly(end)!;
  if (uiLanguage() === "en") {
    return new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric" })
      .formatRange(new Date(first.year, first.month - 1, first.day), new Date(last.year, last.month - 1, last.day));
  }
  if (first.year !== last.year) return `${first.year}年${first.month}月${first.day}日—${last.year}年${last.month}月${last.day}日`;
  if (first.month !== last.month) return `${first.year}年${first.month}月${first.day}日—${last.month}月${last.day}日`;
  return `${first.year}年${first.month}月${first.day}日—${last.day}日`;
}

/** Content-level Week heading keeps both month labels for deliberate hierarchy. */
export function calendarWeekHeadingLabel(anchor: string): string {
  const start = startOfDateOnlyWeek(anchor) ?? anchor;
  const end = addDateOnlyDays(start, 6) ?? start;
  const first = parseDateOnly(start)!;
  const last = parseDateOnly(end)!;
  if (uiLanguage() === "en") {
    return new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric" })
      .formatRange(new Date(first.year, first.month - 1, first.day), new Date(last.year, last.month - 1, last.day));
  }
  if (first.year !== last.year) return `${first.year}年${first.month}月${first.day}日—${last.year}年${last.month}月${last.day}日`;
  return `${first.year}年${first.month}月${first.day}日—${last.month}月${last.day}日`;
}

/** Preserve the source day where possible; invalid dates clamp at the new month's end. */
export function calendarAnchorForMonth(value: string, year: number, month: number): string {
  const source = parseDateOnly(value) ?? parseDateOnly(todayDateOnly())!;
  const safeYear = Math.max(1, Math.min(9999, Math.round(year)));
  const safeMonth = Math.max(1, Math.min(12, Math.round(month)));
  const lastDay = new Date(Date.UTC(safeYear, safeMonth, 0)).getUTCDate();
  return formatDateOnly({ year: safeYear, month: safeMonth, day: Math.min(source.day, lastDay) });
}

export function calendarMonthCells(anchor: string, selectedDate: string, today = todayDateOnly()): CalendarDayCell[] {
  const month = monthAnchor(anchor);
  const first = parseDateOnly(month)!;
  const weekday = new Date(first.year, first.month - 1, 1).getDay();
  const offset = weekday === 0 ? 6 : weekday - 1;
  const gridStart = addDateOnlyDays(month, -offset)!;
  return Array.from({ length: 42 }, (_, index) => {
    const date = addDateOnlyDays(gridStart, index)!;
    const parts = parseDateOnly(date)!;
    return {
      date,
      day: parts.day,
      inMonth: parts.month === first.month && parts.year === first.year,
      today: date === today,
      selected: date === selectedDate,
      isoWeek: isoWeekNumber(date)
    };
  });
}

/**
 * Overview keeps a five-week month at five rows when the trailing week is
 * entirely outside the month, while retaining six rows for months that need
 * them. The underlying month-cell helper remains six-week compatible for the
 * month picker and existing date navigation contracts.
 */
export function calendarVisibleMonthCells(anchor: string, selectedDate: string, today = todayDateOnly()): CalendarDayCell[] {
  const cells = calendarMonthCells(anchor, selectedDate, today);
  while (cells.length > 35 && cells.slice(-7).every((cell) => !cell.inMonth)) cells.splice(-7, 7);
  return cells;
}

/** Backward-compatible name for callers that specifically render the overview surface. */
export function calendarOverviewCells(anchor: string, selectedDate: string, today = todayDateOnly()): CalendarDayCell[] {
  return calendarVisibleMonthCells(anchor, selectedDate, today);
}

/** Return the number of visible overview event rows for a measured day cell. */
export function calendarOverviewEventCapacity(cellHeight: number): number {
  if (!Number.isFinite(cellHeight) || cellHeight <= 0) return 4;
  // Keep four rows on normal desktop cells. Only genuinely compressed hosts
  // fall back to three; roomier cells gain one additional row.
  if (cellHeight < 92) return 3;
  const measured = Math.floor((cellHeight - 62) / 22);
  return Math.max(4, Math.min(5, measured));
}

/** A week shares one bounded reading height, based on its busiest day. */
export function calendarOverviewWeekCapacity(dayItemCounts: readonly number[]): number {
  const busiest = Math.max(0, ...dayItemCounts);
  return Math.max(4, Math.min(6, busiest));
}

/** The compact Month Overview schedule is one stable stream, not separate todo/deadline stacks. */
export type CalendarOverviewScheduleKind = "todo" | "deadline";

/** Keep the priority contract identical to the nested items passed by Month Overview. */
export type CalendarOverviewScheduleItem =
  | { kind: "todo"; todo: Pick<TodayTodo, "important" | "source" | "completed"> }
  | { kind: "deadline" };

/** Priority shared by the renderer and tests: important > deadline > project > daily-template > ordinary. */
export function calendarOverviewSchedulePriority(item: CalendarOverviewScheduleItem): number {
  if (item.kind === "todo" && item.todo.completed) return 5;
  if (item.kind === "todo" && item.todo.important) return 0;
  if (item.kind === "deadline") return 1;
  if (item.kind === "todo" && item.todo.source === "project") return 2;
  if (item.kind === "todo" && item.todo.source === "daily-template") return 3;
  return 4;
}

/** Stable sort for the compact Month schedule; equal-priority items retain source order. */
export function calendarOverviewScheduleOrder<T extends CalendarOverviewScheduleItem>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => calendarOverviewSchedulePriority(left.item) - calendarOverviewSchedulePriority(right.item) || left.index - right.index)
    .map(({ item }) => item);
}

/** Outlook scans dated work only. Daily template instances are maintenance, not future commitments. */
export function calendarOutlookScheduleOrder<T extends CalendarOverviewScheduleItem & (
  | { kind: "todo"; todo: { dailyTaskId?: string } }
  | { kind: "deadline" }
)>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.kind === "deadline" || (!item.todo.completed && calendarTodoVisibleInCalendar(item.todo)))
    .sort((left, right) => {
      const rank = (item: T): number => item.kind === "deadline" ? 0 : item.todo.important ? 1 : 2;
      return rank(left.item) - rank(right.item) || left.index - right.index;
    })
    .map(({ item }) => item);
}

/** Apply one capacity to the complete schedule stream and report all hidden items (including deadlines). */
export function calendarOverviewVisibleSchedule<T>(items: readonly T[], capacity: number): { visible: T[]; hidden: T[] } {
  const limit = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : 0;
  const visible = items.slice(0, limit);
  return { visible, hidden: items.slice(limit) };
}

/** Outlook reserves one row for +N after three scan items, or four when its week grows. */
export function calendarOutlookVisibleSchedule<T>(items: readonly T[], weekRows: number): { visible: T[]; hidden: T[] } {
  const itemLimit = Math.min(4, Math.max(3, Math.floor(weekRows) - 1));
  return calendarOverviewVisibleSchedule(items, itemLimit);
}

/**
 * Convert the cached diary record section into a quiet, human-readable Month preview.
 * This intentionally returns an untruncated string; the renderer/CSS owns the two-line clamp.
 */
export function calendarRecordPreview(content: string, headings: readonly string[]): string {
  if (!content || !Array.isArray(headings) || headings.length === 0) return "";
  const record = extractDiaryRecord(content, headings.filter((heading: unknown): heading is string => typeof heading === "string"));
  if (!record.trim()) return "";
  const withoutComments = record.replace(/<!--[\s\S]*?-->/g, " ");
  const withReadableLinks = withoutComments
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_match, target: string, label?: string) => {
      const readable = (label ?? target.split("/").pop() ?? target).trim();
      return readable;
    });
  const lines = withReadableLinks.replace(/```[\s\S]*?```/g, " ").split(/\r?\n/).map((line) => line
    .replace(/^\s{0,3}#{1,6}\s+(.+)$/, (_match, subject: string) => normalizeHeadingSubject(subject))
    .replace(/^\s{0,3}>\s?/, "")
    .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/^\s*[-*_]{3,}\s*$/, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/([*_])([^*_]+)\1/g, "$2")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim())
    .filter(Boolean);
  return lines.join(" ").trim();
}

/** Week cards show a larger, scan-first event stack; keep the range bounded so a sparse day never stretches the grid. */
export function calendarWeekEventCapacity(cellHeight: number): number {
  if (!Number.isFinite(cellHeight) || cellHeight <= 0) return 8;
  return Math.max(6, Math.min(10, Math.floor((cellHeight - 92) / 27)));
}

/** Week is a single natural seven-day execution window. Legacy callers' extra args are ignored. */
export function calendarWeekDates(anchor: string): string[] {
  const monday = startOfDateOnlyWeek(anchor) ?? startOfDateOnlyWeek(todayDateOnly())!;
  return Array.from({ length: 7 }, (_, index) => addDateOnlyDays(monday, index)!);
}

export function isoWeekNumber(value: string): number {
  const parts = parseDateOnly(value);
  if (!parts) return 0;
  const date = new Date(parts.year, parts.month - 1, parts.day);
  const weekday = date.getDay() || 7;
  date.setDate(date.getDate() + 4 - weekday);
  const yearStart = new Date(date.getFullYear(), 0, 1);
  return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

export function calendarListSection(date: string, completed: boolean, today = todayDateOnly()): CalendarListSection {
  if (completed) return "completed";
  if (compareDateOnly(date, today) < 0) return "overdue";
  if (date === today) return "today";
  const tomorrow = addDateOnlyDays(today, 1)!;
  if (date === tomorrow) return "tomorrow";
  return dateOnlyOrdinal(date) <= dateOnlyOrdinal(today) + 7 ? "next-seven" : "later";
}

/** Calendar is for dated signal, not repeated maintenance generated by the daily template. */
export function calendarTodoVisibleInCalendar(todo: { source: TodoSource; dailyTaskId?: string }): boolean {
  return todo.source !== "daily-template" && !todo.dailyTaskId;
}

export function todoMatchesCalendarFilter(todo: TodayTodo, filter: CalendarFilter): boolean {
  if (filter === "all") return !todo.completed;
  if (filter === "completed") return todo.completed;
  if (todo.completed) return false;
  if (filter === "important") return todo.important;
  if (filter === "project") return todo.source === "project";
  if (filter === "habit") return todo.source === "daily-template";
  return todo.source === "ordinary";
}

export function calendarTodoGroup(todo: TodayTodo): "important" | "project" | "habit" | "ordinary" | "completed" {
  if (todo.completed) return "completed";
  if (todo.important) return "important";
  if (todo.source === "daily-template") return "habit";
  if (todo.source === "project") return "project";
  return "ordinary";
}

export function calendarPreviewTodos(todos: Array<Pick<TodayTodo, "stableId" | "line" | "text" | "source" | "important" | "completed" | "dailyTaskId">>, limit = 3): CalendarPreviewTodo[] {
  const priority = (todo: Pick<TodayTodo, "source" | "important">): number => {
    if (todo.important) return 0;
    if (todo.source === "project") return 1;
    if (todo.source === "ordinary") return 2;
    return 3;
  };
  return todos
    .filter((todo) => !todo.completed && calendarTodoVisibleInCalendar(todo))
    .map((todo, order) => ({ todo, order }))
    .sort((left, right) => priority(left.todo) - priority(right.todo) || left.order - right.order)
    .slice(0, limit)
    .map(({ todo }) => ({
      id: todo.stableId ?? `line-${todo.line}`,
      title: todo.text,
      sourceType: todo.source,
      important: todo.important
    }));
}

export function calendarDayPresentation(
  cell: Pick<CalendarDayCell, "inMonth" | "today" | "selected">,
  column: number,
  summary?: Pick<CalendarDaySummary, "date" | "hasDiary" | "openTodoCount" | "importantOpenTodoCount" | "completedTodoCount">,
  options: { hidePastTaskMarkers?: boolean; today?: string } = {}
): CalendarDayPresentation {
  const classes = [
    "sws-calendar-day",
    cell.inMonth ? "" : "is-outside",
    cell.today ? "is-today" : "",
    cell.selected ? "is-selected" : "",
    column >= 5 ? "is-weekend" : ""
  ].filter(Boolean);
  const markers: CalendarDayPresentation["markers"] = [];
  if (summary?.hasDiary) markers.push({ kind: "diary", text: "●", title: "已有日记" });
  if (summary?.date) {
    const today = options.today ?? todayDateOnly();
    const open = summary.openTodoCount ?? 0;
    const completed = summary.completedTodoCount ?? 0;
    const important = summary.importantOpenTodoCount ?? 0;
    if (summary.date < today) {
      const hasTodos = open + completed > 0;
      if (hasTodos && !options.hidePastTaskMarkers) {
        markers.push({ kind: "task", text: open > 0 ? "◐" : "✦", title: open > 0 ? "当日仍有未完成待办" : "当日待办已全部完成" });
      }
    } else if (summary.date > today && open > 0) {
      markers.push({ kind: "task", text: important > 0 ? "⭐" : "📌", title: important > 0 ? "未来有重要待办" : "未来有待办" });
    }
  }
  return { classes, markers };
}

export function summarizeCalendarDay(
  date: string,
  todos: Parameters<typeof calendarPreviewTodos>[0],
  content: string
): CalendarDaySummary {
  const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "";
  const locked = /^(?:日终收卷\s*:\s*true|今日战果锁定时间\s*:\s*.+)$/m.test(frontmatter);
  const visibleTodos = todos.filter(calendarTodoVisibleInCalendar);
  return {
    date,
    hasDiary: true,
    openTodoCount: visibleTodos.filter((todo) => !todo.completed).length,
    importantOpenTodoCount: visibleTodos.filter((todo) => !todo.completed && todo.important).length,
    completedTodoCount: visibleTodos.filter((todo) => todo.completed).length,
    hasLockedOutcome: locked,
    topOpenTodos: calendarPreviewTodos(visibleTodos)
  };
}

export function calendarMovePolicy(source: TodoSource, sourceLocked: boolean, topLevel = true): CalendarMovePolicy {
  if (!topLevel) return { movable: false, copyable: false, reason: "子待办必须随主待办一起安排。" };
  if (sourceLocked) return { movable: false, copyable: true, reason: "来源日期已经收卷，只能复制为后续任务。" };
  if (source === "project") return { movable: false, copyable: false, reason: "该任务由项目安排生成，请前往项目调整计划。" };
  if (source === "daily-template") return { movable: false, copyable: false, reason: "该任务来自每日模板或习惯，请修改对应模板或习惯。" };
  return { movable: true, copyable: true, reason: "" };
}

export function extractTodoSubtree(content: string, todo: Pick<TodayTodo, "line" | "endLine">): string {
  return content.split(/\r?\n/).slice(todo.line, todo.endLine).join("\n").trimEnd();
}

export function copyTodoSubtree(block: string, idFactory: () => string): string {
  return block.split(/\r?\n/).map((line) => {
    const parsed = parseTodoLine(line);
    if (!parsed) return line;
    parsed.stableId = idFactory();
    parsed.completed = false;
    if (parsed.quantity) parsed.quantity = { ...parsed.quantity, current: 0 };
    if (parsed.finance) parsed.finance = { ...parsed.finance, postedTransactionId: "" };
    return serializeTodoLine(parsed);
  }).join("\n");
}

export function retargetTodoReminderDate(block: string, targetDate: string): string {
  return block.split(/\r?\n/).map((line) => line.replace(
    /^(\s+(?:-\s+)?提醒时间：\s*)\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(?::\d{2})?.*)$/,
    `$1${targetDate}$2`
  )).join("\n");
}

export function diaryDateFromPath(path: string, diaryFolder: string): string | null {
  const normalized = path.replace(/\\/g, "/");
  const prefix = `${diaryFolder.replace(/\\/g, "/").replace(/\/$/, "")}/`;
  if (!normalized.startsWith(prefix)) return null;
  const basename = normalized.slice(prefix.length).replace(/\.md$/i, "");
  return /^\d{4}-\d{2}-\d{2}$/.test(basename) && parseDateOnly(basename) ? basename : null;
}
