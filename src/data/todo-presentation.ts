import type { TodaySubTodo, TodayTodo } from "./todo-types";
import { deriveExecutionSummary, type ExecutionSummary } from "./workspace-logic";

export interface ActiveQueueEntry<T> {
  item: T;
  ordinal: number;
}

export interface ActiveQueuePresentation<T> {
  importantOpen: T[];
  ordinaryOpen: T[];
  visibleOpenOrder: T[];
  entries: ActiveQueueEntry<T>[];
  ordinalByItem: Map<T, number>;
}

export interface ProjectQuantityPresentation extends ExecutionSummary {
  leaves: TodaySubTodo[];
  amounts: string[];
  parentQuantityEditable: boolean;
  parentCompletionEditable: boolean;
}

/** Ordinals are derived only after the visible active queue has its effective important-first order. */
export function deriveActiveQueuePresentation<T extends { completed: boolean; important: boolean }>(items: readonly T[]): ActiveQueuePresentation<T> {
  const open = items.filter((item) => !item.completed);
  const importantOpen = open.filter((item) => item.important);
  const ordinaryOpen = open.filter((item) => !item.important);
  const visibleOpenOrder = [...importantOpen, ...ordinaryOpen];
  const entries = visibleOpenOrder.map((item, index) => ({ item, ordinal: index + 1 }));
  return {
    importantOpen,
    ordinaryOpen,
    visibleOpenOrder,
    entries,
    ordinalByItem: new Map(entries.map(({ item, ordinal }) => [item, ordinal]))
  };
}

export function deriveActiveQueueEntries<T extends { completed: boolean; important: boolean }>(items: readonly T[]): ActiveQueueEntry<T>[] {
  return deriveActiveQueuePresentation(items).entries;
}

export function todoExpansionKey(todo: Pick<TodayTodo, "file" | "stableId" | "line" | "text">): string {
  const identity = todo.stableId || `legacy:${todo.line}:${todo.text}`;
  return `todo:${todo.file.path}:${identity}`;
}

export function activeTodoExpansionTargets<T extends { completed: boolean; children: readonly unknown[] }>(items: readonly T[]): T[] {
  return items.filter((item) => !item.completed && item.children.length > 0);
}

export function nextBulkTodoExpansionState(expandedStates: readonly boolean[]): boolean | null {
  if (!expandedStates.length) return null;
  return expandedStates.some((expanded) => !expanded);
}

export function projectQuantityLeaves(todo: Pick<TodayTodo, "source" | "children">): TodaySubTodo[] {
  if (todo.source !== "project") return [];
  return todo.children.filter((child) => Boolean(child.quantity) && (child.children?.length ?? 0) === 0);
}

export function projectExecutionMetricLeaves(todo: Pick<TodayTodo, "source" | "children">): TodaySubTodo[] {
  return projectQuantityLeaves(todo).filter((child) => /^(输入|输出)\s*·\s*/.test(child.text));
}

export function projectQuantityPresentation(todo: Pick<TodayTodo, "source" | "children" | "quantity">): ProjectQuantityPresentation {
  const leaves = projectQuantityLeaves(todo);
  const summary = deriveExecutionSummary(leaves.flatMap((leaf) => leaf.quantity ? [leaf.quantity] : []));
  return {
    ...summary,
    leaves,
    amounts: leaves.flatMap((leaf) => leaf.quantity ? [
      `${leaf.text.replace(/^(输入|输出)\s*·\s*/, "")} ${formatNumber(leaf.quantity.current)} / ${formatNumber(leaf.quantity.total)}${leaf.quantity.unit}`
    ] : []),
    parentQuantityEditable: Boolean(todo.quantity) && leaves.length === 0,
    parentCompletionEditable: leaves.length === 0
  };
}

export function quantityEditorOwnedBy(todo: TodayTodo, child?: TodaySubTodo): boolean {
  if (child) return Boolean(child.quantity) && (todo.source !== "project" || isProjectQuantityLeaf(todo, child));
  if (!todo.quantity) return false;
  return projectQuantityPresentation(todo).parentQuantityEditable;
}

export function isProjectQuantityLeaf(todo: TodayTodo, child: TodaySubTodo): boolean {
  return projectQuantityLeaves(todo).includes(child);
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}
