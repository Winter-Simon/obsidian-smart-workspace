import type { TodayTodo } from "./todo-types";
import { diaryDateFromPath } from "./calendar";
import { formatDate, formatTime, todayDateOnly } from "../utils/date";

export interface TodoReminderDraft {
  date: string;
  time: string;
}

export interface TodoReminderContext {
  diaryFolder: string;
  selectedDate?: string;
  selectedPath?: string;
  today?: string;
}

/** Alt+Q starts thirty minutes from now; ordinary Todo editing keeps its own default. */
export function defaultQuickCaptureTodoReminder(now: Date): TodoReminderDraft {
  const reminder = new Date(now.getTime() + 30 * 60 * 1000);
  return { date: formatDate(reminder), time: formatTime(reminder) };
}

/** The next local whole hour, including rollover to the following day. */
export function nextWholeHourReminder(now: Date): TodoReminderDraft {
  const reminder = new Date(now.getTime());
  reminder.setHours(now.getHours() + 1, 0, 0, 0);
  return { date: formatDate(reminder), time: formatTime(reminder) };
}

/** Preserve an explicit future reminder. Otherwise use the event day and the next local whole-hour time. */
export function initialTodoReminder(now: Date, scheduledDate: string | null, reminderAt = ""): TodoReminderDraft {
  const saved = reminderDraftFromValue(reminderAt);
  if (saved && isFutureTodoReminder(reminderAt, now)) return saved;

  const next = nextWholeHourReminder(now);
  if (!scheduledDate || scheduledDate <= next.date) return next;
  // Use local time so a skipped hour on the event day advances within that day.
  const event = new Date(scheduledDate + "T" + next.time + ":00");
  return formatDate(event) === scheduledDate ? { date: scheduledDate, time: formatTime(event) } : next;
}

/** Check the chosen minute against the live clock while keeping replay time-independent. */
export function isFutureTodoReminder(value: string, now: Date): boolean {
  const draft = reminderDraftFromValue(value);
  if (!draft || !serializeReminderDraft(draft)) return false;
  const instant = new Date(`${draft.date}T${draft.time}:00`);
  return instant.getTime() > now.getTime() && formatDate(instant) === draft.date && formatTime(instant) === draft.time;
}

export function reminderDraftFromValue(value: string): TodoReminderDraft | null {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(value.trim());
  return match ? { date: match[1], time: match[2] } : null;
}

/** New reminders belong to the canonical task day and intentionally start without a time. */
export function defaultReminderForTodo(
  todo: Pick<TodayTodo, "reminderAt" | "scheduleDate" | "file">,
  context: TodoReminderContext
): TodoReminderDraft {
  const existing = reminderDraftFromValue(todo.reminderAt);
  if (existing) return existing;
  const pathDate = diaryDateFromPath(todo.file.path, context.diaryFolder);
  const selected = context.selectedDate && context.selectedPath === todo.file.path ? context.selectedDate : "";
  return {
    date: todo.scheduleDate || pathDate || selected || context.today || todayDateOnly(),
    time: ""
  };
}

export function serializeReminderDraft(value: TodoReminderDraft): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.date) || !/^\d{2}:\d{2}$/.test(value.time)) return null;
  const date = new Date(`${value.date}T00:00:00`);
  if (!Number.isFinite(date.getTime()) || formatDate(date) !== value.date) return null;
  const [hours, minutes] = value.time.split(":").map(Number);
  if (hours > 23 || minutes > 59) return null;
  return `${value.date} ${value.time}`;
}
