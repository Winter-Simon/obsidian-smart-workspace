import { calendarMovePolicy } from "./calendar";
import type { TodayTodo, TodoSource } from "./todo-types";

export type CalendarTodoMenuAction =
  | "toggle-important" | "reminder" | "move-today" | "move-tomorrow" | "move-date"
  | "copy-today" | "copy-tomorrow" | "copy-date" | "edit" | "delete" | "open-source" | "open-diary"
  | "deactivate-habit";

export interface CalendarTodoMenuPolicy {
  source: TodoSource;
  actions: CalendarTodoMenuAction[];
}

export function calendarTodoMenuPolicy(
  todo: Pick<TodayTodo, "source" | "completed" | "file" | "sourcePath" | "dailyTaskId">,
  sourceLocked: boolean,
  inboxPath: string
): CalendarTodoMenuPolicy {
  const move = calendarMovePolicy(todo.source, sourceLocked);
  const actions: CalendarTodoMenuAction[] = [];
  if (move.movable) {
    if (!todo.completed) actions.push("toggle-important", "reminder", "move-today", "move-tomorrow", "move-date");
    actions.push("copy-today", "copy-tomorrow", "copy-date");
    if (todo.file.path !== inboxPath) actions.push("edit");
    actions.push("delete");
  } else if (move.copyable) {
    actions.push("copy-today", "copy-date", "open-diary");
  } else {
    if (todo.sourcePath) actions.push("open-source");
    if (todo.source === "daily-template" && todo.dailyTaskId) actions.push("deactivate-habit");
    actions.push("reminder", "open-diary");
  }
  return { source: todo.source, actions };
}

export type CalendarDayMenuAction = "create" | "open-diary" | "move-today-open" | "copy-today-important";

export function calendarDayMenuActions(input: {
  date: string;
  today: string;
  movableTodayCount: number;
  copyableImportantCount: number;
}): CalendarDayMenuAction[] {
  const actions: CalendarDayMenuAction[] = ["create", "open-diary"];
  if (input.date !== input.today && input.movableTodayCount > 0) actions.push("move-today-open");
  if (input.date !== input.today && input.copyableImportantCount > 0) actions.push("copy-today-important");
  return actions;
}
