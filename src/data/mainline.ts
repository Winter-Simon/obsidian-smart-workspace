import { normalizePath } from "obsidian";
import type { DailyMainlineTarget } from "./daily-sidecar";
import type { TodayProjectAction } from "./project-review";
import type { ProjectItem } from "./projects";
import type { TodayTodo } from "./todo-types";
import type { WeeklyPlan } from "./weekly-focus";

export interface TodayMainlineProjection {
  ref: DailyMainlineTarget;
  title: string;
  completed: boolean;
  projectId?: string;
  projectName?: string;
  weeklyOutcome?: string;
}

export function mainlineTargetForTodo(todo: TodayTodo, selectedAt = new Date().toISOString()): DailyMainlineTarget | null {
  if (!todo.stableId) return null;
  return { kind: "todo", todoId: todo.stableId, filePath: normalizePath(todo.file.path), selectedAt };
}

export function mainlineTargetForProjectAction(action: TodayProjectAction, selectedAt = new Date().toISOString()): DailyMainlineTarget {
  return { kind: "project-action", actionId: action.id, selectedAt };
}

export function matchesMainlineTodo(ref: DailyMainlineTarget | undefined, todo: TodayTodo): boolean {
  return Boolean(ref?.kind === "todo" && todo.stableId && ref.todoId === todo.stableId && normalizePath(ref.filePath) === normalizePath(todo.file.path));
}

export function matchesMainlineProjectAction(ref: DailyMainlineTarget | undefined, action: TodayProjectAction): boolean {
  return ref?.kind === "project-action" && ref.actionId === action.id;
}

export function resolveTodayMainline(
  ref: DailyMainlineTarget | undefined,
  todos: TodayTodo[],
  actions: TodayProjectAction[],
  projects: ProjectItem[],
  weeklyPlan: WeeklyPlan
): TodayMainlineProjection | null {
  if (!ref) return null;
  let title = "";
  let completed = false;
  let projectId = "";
  if (ref.kind === "todo") {
    const todo = todos.find((item) => matchesMainlineTodo(ref, item));
    if (!todo) return null;
    title = todo.text;
    completed = todo.completed;
    projectId = todo.linkedProjectId;
  } else {
    const action = actions.find((item) => matchesMainlineProjectAction(ref, item));
    if (!action) return null;
    title = action.metricName ?? action.title;
    completed = action.status === "completed";
    projectId = action.projectId;
  }
  const project = projectId ? projects.find((item) => item.stableId === projectId) : undefined;
  const weekly = projectId ? weeklyPlan.entries.find((entry) => entry.projectId === projectId && entry.state === "active") : undefined;
  return {
    ref,
    title,
    completed,
    ...(projectId ? { projectId } : {}),
    ...(project ? { projectName: project.name } : {}),
    ...(weekly?.outcome ? { weeklyOutcome: weekly.outcome } : {})
  };
}
