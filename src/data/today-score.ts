import { createTodayScoreItem, type TodayProgressCategory, type TodayScoreItem, type TodayScoreSourceType } from "../feedback/today-progress";
import { isHabitDueOn, type HabitDefinition } from "./habits";
import type { TodayTodo } from "./todo-types";

export interface SupplementalHabitScore {
  taskId: string;
  name: string;
  progress: number;
}

export function resolveTodayScoreCategory(
  todo: Pick<TodayTodo, "dailyTaskId" | "important" | "sourcePath">,
  date: string,
  habits: HabitDefinition[]
): TodayProgressCategory | null {
  const habit = todo.dailyTaskId ? habits.find((definition) => definition.taskId === todo.dailyTaskId) : undefined;
  if (habit && !isHabitDueOn(habit, date)) return null;
  if (todo.important) return "keyTasks";
  if (todo.sourcePath) return "projectPlans";
  if (habit) return "habits";
  return "normalTodos";
}

export function buildTodayScoreItems(
  todos: TodayTodo[],
  habits: HabitDefinition[],
  date: string,
  supplementalHabits: SupplementalHabitScore[] = []
): TodayScoreItem[] {
  const items: TodayScoreItem[] = [];
  const representedHabits = new Set<string>();
  todos.forEach((todo) => {
    const category = resolveTodayScoreCategory(todo, date, habits);
    if (!category) return;
    const habit = todo.dailyTaskId ? habits.find((definition) => definition.taskId === todo.dailyTaskId) : undefined;
    if (habit) representedHabits.add(habit.taskId);
    const sourceType: TodayScoreSourceType = habit ? "habit" : todo.sourcePath ? "project" : "todo";
    const id = todo.stableId || legacyTopLevelId(todo.file.path, todo.line);
    const tree = { ...todo, children: todo.progressChildren ?? todo.children };
    items.push(createTodayScoreItem(tree, {
      id,
      name: todo.text,
      category,
      sourceType,
      sourceId: habit?.taskId || todo.sourcePath || id
    }, `${todo.file.path}|${id}`));
  });

  supplementalHabits.forEach((habit) => {
    const definition = habits.find((item) => item.taskId === habit.taskId);
    if (!definition || representedHabits.has(habit.taskId) || !isHabitDueOn(definition, date)) return;
    items.push(createTodayScoreItem({
      stableId: `habit-leaf-${habit.taskId}`,
      text: habit.name,
      completed: habit.progress >= 1,
      quantity: { current: habit.progress, total: 1, unit: "" }
    }, {
      id: `habit-${habit.taskId}`,
      name: habit.name,
      category: "habits",
      sourceType: "habit",
      sourceId: habit.taskId
    }));
  });
  return items;
}

function legacyTopLevelId(filePath: string, line: number): string {
  return `legacy-top-${stableHash(`${filePath}|${line}`)}`;
}

function stableHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase();
}
