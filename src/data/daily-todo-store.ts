import type { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { dailySidecarPath, readDailySidecar, updateDailySidecar, type DailyTodo, type DailyTodoChild } from "./daily-sidecar";
import type { TodoDetailsValue, TodaySubTodo, TodayTodo } from "./todo-types";
import { deriveNestedCompletion, groupCompletionState } from "./todo-completion";

export function diaryPathForDailyTodo(settings: Pick<SmartHomepageSettings, "diaryFolder">, date: string): string {
  return `${settings.diaryFolder.replace(/\/$/, "")}/${date}.md`;
}

export async function readDailyTodoInstances(app: App, settings: Pick<SmartHomepageSettings, "diaryFolder">, date: string): Promise<TodayTodo[]> {
  const sidecar = await readDailySidecar(app, date);
  return (sidecar?.dailyTodos ?? []).map((todo, index) => projectDailyTodo(todo, date, diaryPathForDailyTodo(settings, date), index));
}

export async function addDailyTodoInstance(app: App, settings: Pick<SmartHomepageSettings, "diaryFolder">, date: string, todo: DailyTodo): Promise<TodayTodo> {
  const saved = await updateDailySidecar(app, date, diaryPathForDailyTodo(settings, date), (sidecar) => {
    if (sidecar.dailyTodos.some((item) => item.id === todo.id)) throw new Error(`Daily Todo ID already exists: ${todo.id}`);
    sidecar.dailyTodos.push(todo);
  });
  const index = saved.dailyTodos.findIndex(item => item.id === todo.id);
  if (index < 0) throw new Error(`Daily Todo verification failed: ${todo.id}`);
  return projectDailyTodo(saved.dailyTodos[index], date, diaryPathForDailyTodo(settings, date), index);
}

export async function mutateDailyTodoInstance(
  app: App, settings: Pick<SmartHomepageSettings, "diaryFolder">, date: string, id: string,
  mutate: (todo: DailyTodo, list: DailyTodo[]) => void
): Promise<void> {
  await updateDailySidecar(app, date, diaryPathForDailyTodo(settings, date), (sidecar) => {
    const todo = sidecar.dailyTodos.find((item) => item.id === id);
    if (!todo) throw new Error(`Daily Todo not found: ${id}`);
    mutate(todo, sidecar.dailyTodos);
  });
}

export async function removeDailyTodoInstance(app: App, settings: Pick<SmartHomepageSettings, "diaryFolder">, date: string, id: string): Promise<void> {
  await mutateDailyTodoInstance(app, settings, date, id, (_todo, list) => {
    const index = list.findIndex((item) => item.id === id);
    if (index < 0) throw new Error(`Daily Todo not found: ${id}`);
    list.splice(index, 1);
  });
}

export function dailyTodoFromDetails(id: string, value: TodoDetailsValue): DailyTodo {
  return {
    id,
    title: value.title.trim(),
    completed: false,
    important: value.important,
    description: value.description.trim(),
    reminderAt: value.reminderAt.trim(),
    quantity: value.quantity ? { ...value.quantity } : null,
    children: (value.children ?? []).map((child, index) => ({
      id: child.stableId || `${id}-child-${index + 1}`,
      title: child.title.trim(), completed: child.completed,
      quantity: child.quantity ? { ...child.quantity } : null,
      depth: Math.max(1, Math.trunc(child.depth || 1))
    })),
    dailyTaskId: "",
    linkedProjectId: value.linkedProjectId?.trim() ?? "",
    estimatedMinutes: value.estimatedMinutes && value.estimatedMinutes > 0 ? Math.trunc(value.estimatedMinutes) : null,
    finance: null,
    source: "ordinary"
  };
}

export function dateFromDailyTodoFile(file: Pick<TFile, "path" | "basename">, settings: Pick<SmartHomepageSettings, "diaryFolder">): string | null {
  const date = file.basename;
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && file.path === diaryPathForDailyTodo(settings, date) ? date : null;
}

export function sidecarPathForTodo(todo: TodayTodo): string | null {
  return todo.storage === "daily-sidecar" ? dailySidecarPath(todo.file.basename) : null;
}

function projectDailyTodo(todo: DailyTodo, date: string, path: string, line: number): TodayTodo {
  // TodayTodo's file is a compatibility locator for UI/focus identity. No Vault
  // operation may use it when storage === "daily-sidecar".
  const file = { path, basename: date, name: `${date}.md`, extension: "md" } as TFile;
  const children: TodaySubTodo[] = todo.children.map((child, index) => ({
    stableId: child.id, weight: child.weight, line: index, parentLine: line, depth: child.depth,
    text: child.title, completed: child.completed, quantity: child.quantity
  }));
  const progressChildren = nestedChildren(children);
  return {
    storage: "daily-sidecar",
    stableId: todo.id,
    weight: todo.weight,
    file,
    line,
    text: todo.title,
    completed: todo.children.length ? groupCompletionState(todo.children) === "complete" : todo.completed,
    bulkCompletionUndo: todo.bulkCompletionUndo,
    important: todo.important,
    quantity: todo.quantity,
    description: todo.description,
    reminderAt: todo.reminderAt,
    reminderLine: null,
    finance: todo.finance,
    children,
    progressChildren,
    endLine: line + 1,
    sourcePath: "",
    scheduleDate: date,
    draftPath: "",
    draftInvestigationId: "",
    dailyTaskId: todo.dailyTaskId,
    linkedProjectId: todo.linkedProjectId,
    estimatedMinutes: todo.estimatedMinutes,
    source: todo.source
  };
}

function nestedChildren(flat: TodaySubTodo[]): TodaySubTodo[] {
  const roots: TodaySubTodo[] = [];
  const stack: Array<{ depth: number; node: TodaySubTodo }> = [];
  for (const child of flat) {
    child.children = [];
    while (stack.length && stack[stack.length - 1].depth >= child.depth) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children!.push(child);
    else roots.push(child);
    stack.push({ depth: child.depth, node: child });
  }
  deriveNestedCompletion(roots);
  return roots;
}

export function updateDailyTodoDetails(todo: DailyTodo, value: TodoDetailsValue): void {
  todo.title = value.title.trim();
  todo.description = value.description.trim();
  todo.quantity = value.quantity ? { ...value.quantity } : null;
  todo.reminderAt = value.reminderAt.trim();
  todo.important = value.important;
  todo.linkedProjectId = value.linkedProjectId?.trim() ?? "";
  todo.estimatedMinutes = value.estimatedMinutes && value.estimatedMinutes > 0 ? Math.trunc(value.estimatedMinutes) : null;
  if (value.children) { delete todo.bulkCompletionUndo;
    const previousWeights = new Map(todo.children.map(child => [child.id, child.weight] as const));
    todo.children = value.children.map((child, index) => ({
    id: child.stableId || `${todo.id}-child-${index + 1}`,
    ...(previousWeights.get(child.stableId ?? "") !== undefined ? { weight: previousWeights.get(child.stableId ?? "") } : {}),
    title: child.title.trim(), completed: child.completed,
    quantity: child.quantity ? { ...child.quantity } : null,
    depth: Math.max(1, Math.trunc(child.depth || 1))
  } satisfies DailyTodoChild)); }
  if (todo.children.length) todo.completed = groupCompletionState(todo.children) === "complete";
}
