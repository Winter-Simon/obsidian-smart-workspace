import type { CalendarPerspective } from './calendar';
import type { Todo } from '../todo/model';
import { todoCompletion } from '../todo/completion-date';

export type CalendarReviewLayer = "keyEvents" | "important" | "project" | "completed" | "routine" | "unfinished" | "dayState" | "record";
export type CalendarReviewPreset = "brief" | "standard" | "complete";
const ALL_LAYERS: readonly CalendarReviewLayer[] = ["keyEvents", "important", "project", "completed", "routine", "unfinished", "dayState", "record"];

const PRESETS: Record<CalendarReviewPreset, readonly CalendarReviewLayer[]> = {
  brief: ["keyEvents", "dayState"],
  standard: ["keyEvents", "important", "project", "dayState", "record"],
  complete: ["keyEvents", "important", "project", "completed", "routine", "dayState", "record"]
};

export function calendarReviewPresetLayers(preset: CalendarReviewPreset): Set<CalendarReviewLayer> {
  return new Set(PRESETS[preset]);
}

export function normalizeCalendarReviewLayers(value: unknown): CalendarReviewLayer[] {
  if (!Array.isArray(value)) return [...PRESETS.standard];
  return [...new Set(value.filter((item: unknown): item is CalendarReviewLayer => ALL_LAYERS.some(layer => layer === item)))];
}

export function calendarReviewMatchingPreset(layers: ReadonlySet<CalendarReviewLayer>): CalendarReviewPreset | null {
  return (Object.keys(PRESETS) as CalendarReviewPreset[]).find((preset) =>
    PRESETS[preset].length === layers.size && PRESETS[preset].every((layer) => layers.has(layer))) ?? null;
}

export function calendarReviewTodoVisible(todo: { completed: boolean; important: boolean; source: string }, layers: ReadonlySet<CalendarReviewLayer>): boolean {
  if (!todo.completed) return layers.has("unfinished");
  if (todo.source === "daily-template") return layers.has("routine");
  if (todo.important) return layers.has("important");
  if (todo.source === "project") return layers.has("project");
  return layers.has("completed");
}

export function calendarReviewTodoRank(todo: { completed: boolean; important: boolean; source: string }): number {
  if (todo.completed && todo.important) return 0;
  if (todo.completed && todo.source === "project") return 1;
  if (todo.completed && todo.source !== "daily-template") return 2;
  if (todo.completed) return 3;
  return 4;
}

// The current workbench offers layers backed by its own diary and task projections.
export type WorkspaceReviewLayer = "keyEvents" | "important" | "project" | "completed" | "unfinished";
export function workspaceReviewLayers(value: unknown): WorkspaceReviewLayer[] {
  return normalizeCalendarReviewLayers(value).filter((layer): layer is WorkspaceReviewLayer =>
    layer === "keyEvents" || layer === "important" || layer === "project" || layer === "completed" || layer === "unfinished");
}

/** Unfinished tasks have no completion date. Their optional review layer still
 * follows the plan. Invalid completed records never fall back to that layer. */
export function calendarTaskDate(todo: Todo, perspective: CalendarPerspective): string | null {
  if (todo.deleted) return null;
  if (perspective === 'review' && todo.completed) return todoCompletion(todo)?.date ?? null;
  return todo.scheduledDate;
}

export function calendarTaskIndex(roots: readonly Todo[], perspective: CalendarPerspective) {
  const days = new Map<string, Todo[]>();
  for (const todo of roots) {
    const date = calendarTaskDate(todo, perspective);
    if (!date) continue;
    const items = days.get(date);
    if (items) items.push(todo);
    else days.set(date, [todo]);
  }
  return days;
}

const reviewKind = (todo: Todo) => ({
  completed: todo.completed, important: todo.important, source: todo.projectId ? 'project' : 'ordinary',
});

export function calendarReviewTasks(day: readonly Todo[], layers: ReadonlySet<CalendarReviewLayer>) {
  return day.filter(todo => calendarReviewTodoVisible(reviewKind(todo), layers))
    .sort((a, b) => calendarReviewTodoRank(reviewKind(a)) - calendarReviewTodoRank(reviewKind(b)));
}
