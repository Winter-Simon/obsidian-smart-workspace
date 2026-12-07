import type { TodayTodo } from "./todo-types";

/** Date-bound Todo execution facts, excluding historical project-action projections. */
export function todayExecutionTodos(todos: readonly TodayTodo[]): TodayTodo[] {
  return todos.filter(todo => todo.source !== "project");
}
