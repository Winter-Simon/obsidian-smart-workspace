import type { TodaySubTodo, TodayTodo } from "./todo-types";
import { childProgress } from "./todo-completion";
import type { ProjectTodoItem } from "./project-progress";
import { projectTodoDisplayKey } from "./project-todo-order";

/** R1 weight contract: an integer 1–10, default 1 for untouched legacy facts. */
export function taskWeight(value: number | undefined): number {
  return Number.isInteger(value) && value! >= 1 && value! <= 10 ? value! : 1;
}
export function assertTaskWeight(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 10)
    throw new Error("任务权重必须是 1–10 的整数");
  return value;
}

type Node = Pick<TodaySubTodo, "completed" | "quantity" | "weight" | "children">;
function descendantProgress(node: Node): number {
  if (!node.children?.length) return childProgress(node);
  const weightSum = node.children.reduce((sum, child) => sum + taskWeight(child.weight), 0);
  return weightSum ? node.children.reduce(
    (sum, child) => sum + taskWeight(child.weight) * descendantProgress(child), 0
  ) / weightSum : 0;
}

function nestedLegacyChildren(flat: readonly TodaySubTodo[]): TodaySubTodo[] {
  const roots: TodaySubTodo[] = [];
  const stack: TodaySubTodo[] = [];
  for (const source of flat) {
    const child = { ...source, children: [] as TodaySubTodo[] };
    while (stack.length && stack[stack.length - 1].depth >= child.depth) stack.pop();
    if (stack.length) stack[stack.length - 1].children!.push(child);
    else roots.push(child);
    stack.push(child);
  }
  return roots;
}

export interface R1TaskProgress {
  /** A task contributes once at its parent level; child weights never enter the day denominator. */
  percentage: number;
  completedWeight: number;
  totalWeight: number;
  counted: number;
  duplicateIds: string[];
}

/** S1: root status comes from its children; children and parent must not double count. */
export function calculateR1TaskProgress(tasks: readonly TodayTodo[]): R1TaskProgress {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  let completedWeight = 0, totalWeight = 0, counted = 0;
  for (const task of tasks) {
    const key = task.stableId?.trim() || `legacy:${task.file.path}:${task.line}`;
    if (seen.has(key)) { duplicates.add(key); continue; }
    seen.add(key);
    const weight = taskWeight(task.weight);
    const children = task.progressChildren?.length ? task.progressChildren : nestedLegacyChildren(task.children);
    const progress = children.length
      ? children.reduce((sum, child) => sum + taskWeight(child.weight) * descendantProgress(child), 0)
        / children.reduce((sum, child) => sum + taskWeight(child.weight), 0)
      : childProgress(task);
    completedWeight += weight * progress;
    totalWeight += weight;
    counted++;
  }
  return {
    percentage: totalWeight ? Math.round(completedWeight / totalWeight * 10000) / 100 : 0,
    completedWeight, totalWeight, counted,
    duplicateIds: [...duplicates]
  };
}

/** Project Markdown task completion with weights in its existing Project Sidecar. */
export function calculateR1ProjectTaskProgress(
  tasks: readonly ProjectTodoItem[],
  weights: Readonly<Record<string, number>> = {}
): R1TaskProgress {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const keyOf = projectTodoDisplayKey;
  const score = (item: ProjectTodoItem, parentKey: string): number => {
    if (!item.children.length) return item.completed ? 1 : 0;
    const key = keyOf(item, parentKey);
    const total = item.children.reduce((sum, child) => sum + taskWeight(weights[keyOf(child, key)]), 0);
    return total ? item.children.reduce(
      (sum, child) => sum + taskWeight(weights[keyOf(child, key)]) * score(child, key), 0
    ) / total : 0;
  };
  let completedWeight = 0, totalWeight = 0, counted = 0;
  for (const task of tasks) {
    const key = keyOf(task, "root");
    if (seen.has(key)) { duplicates.add(key); continue; }
    seen.add(key);
    const weight = taskWeight(weights[key]);
    completedWeight += weight * score(task, "root");
    totalWeight += weight;
    counted++;
  }
  return { percentage: totalWeight ? Math.round(completedWeight / totalWeight * 10000) / 100 : 0,
    totalWeight, completedWeight, counted, duplicateIds: [...duplicates] };
}
