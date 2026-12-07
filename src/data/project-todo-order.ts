import type { ProjectTodoItem } from "./project-progress";

export type ProjectTodoMoveDirection = "up" | "down";
export type ProjectTodoDisplayOrders = Map<string, string[]>;

/** Display identity only. Existing task IDs are read, never created or written. */
export function projectTodoDisplayKey(item: ProjectTodoItem, parentKey: string): string {
  return item.stableId || item.displayId
    ? `${parentKey}/id:${item.stableId ?? item.displayId}`
    : `${parentKey}/line:${item.line}`;
}

/**
 * All sibling tasks share one visual order regardless of completion-condition metadata.
 * Completion conditions still affect project completion eligibility, not drag grouping.
 */
export function orderProjectTodoDisplayItems(
  items: ProjectTodoItem[],
  parentKey: string,
  orders: ProjectTodoDisplayOrders,
  orderScopeKey = parentKey
): ProjectTodoItem[] {
  const storedOrder = orders.get(orderScopeKey) ?? [];
  const rankByKey = new Map(storedOrder.map((key, index) => [key, index]));
  return [...items].sort((left, right) => {
    const leftKey = projectTodoDisplayKey(left, parentKey);
    const rightKey = projectTodoDisplayKey(right, parentKey);
    const leftRank = rankByKey.get(leftKey);
    const rightRank = rankByKey.get(rightKey);
    if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
    if (leftRank !== undefined) return -1;
    if (rightRank !== undefined) return 1;
    return 0; // Stable sort retains canonical source order for unranked new items.
  });
}

/** Changes only sibling display order. The caller persists its sidecar projection. */
export function moveProjectTodoDisplayItem(
  items: ProjectTodoItem[],
  parentKey: string,
  item: ProjectTodoItem,
  direction: ProjectTodoMoveDirection,
  orders: ProjectTodoDisplayOrders,
  orderScopeKey = parentKey
): boolean {
  const displayed = orderProjectTodoDisplayItems(items, parentKey, orders, orderScopeKey);
  const key = projectTodoDisplayKey(item, parentKey);
  const index = displayed.findIndex((candidate) => projectTodoDisplayKey(candidate, parentKey) === key);
  const target = index + (direction === "up" ? -1 : 1);
  if (index < 0 || target < 0 || target >= displayed.length) return false;
  const next = [...displayed];
  [next[index], next[target]] = [next[target]!, next[index]!];
  orders.set(orderScopeKey, next.map((candidate) => projectTodoDisplayKey(candidate, parentKey)));
  return true;
}

/** Reorders one item relative to a sibling in the same parent list, regardless of completion condition. */
export function moveProjectTodoDisplayItemRelative(
  items: ProjectTodoItem[],
  parentKey: string,
  item: ProjectTodoItem,
  target: ProjectTodoItem,
  placement: "before" | "after",
  orders: ProjectTodoDisplayOrders,
  orderScopeKey = parentKey
): boolean {
  if (item === target) return false;
  const displayed = orderProjectTodoDisplayItems(items, parentKey, orders, orderScopeKey);
  const itemKey = projectTodoDisplayKey(item, parentKey);
  const targetKey = projectTodoDisplayKey(target, parentKey);
  if (!displayed.some((candidate) => projectTodoDisplayKey(candidate, parentKey) === itemKey)) return false;
  const next = displayed.filter((candidate) => projectTodoDisplayKey(candidate, parentKey) !== itemKey);
  const targetIndex = next.findIndex((candidate) => projectTodoDisplayKey(candidate, parentKey) === targetKey);
  if (targetIndex < 0) return false;
  next.splice(targetIndex + (placement === "after" ? 1 : 0), 0, item);
  orders.set(orderScopeKey, next.map((candidate) => projectTodoDisplayKey(candidate, parentKey)));
  return true;
}
