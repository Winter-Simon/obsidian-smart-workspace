import type { TodoQuantity } from "./todo-types";

export interface CompletionChild {
  id: string;
  completed: boolean;
  completedAt?: string;
  quantity: TodoQuantity | null;
  depth?: number;
}

export interface CompletionUndoSnapshot {
  children: CompletionChild[];
}

export function childProgress(child: Pick<CompletionChild, "completed" | "quantity">): number {
  const q = child.quantity;
  if (q && Number.isFinite(q.current) && Number.isFinite(q.total) && q.total > 0)
    return Math.min(1, Math.max(0, q.current / q.total));
  return child.completed ? 1 : 0;
}
/** S1 view projection: every internal node derives completion from descendants.
 * This intentionally does not modify the persisted children or their audit timestamps. */
export function deriveNestedCompletion<T extends Pick<CompletionChild, "completed" | "quantity"> & { children?: T[] }>(roots: T[]): void {
  const visit = (node: T): boolean => {
    if (!node.children?.length) return childProgress(node) >= 1;
    const done = node.children.map(visit).every(Boolean);
    node.completed = done;
    return done;
  };
  roots.forEach(visit);
}


export function groupCompletionState(children: readonly Pick<CompletionChild, "completed" | "quantity">[]): "empty" | "partial" | "complete" {
  if (!children.length) return "empty";
  // DailySidecar stores a preorder flat tree; only final leaves contribute to
  // the same parent progress that today-progress.ts computes.
  const flat = children as readonly CompletionChild[];
  const leaves = flat.filter((child, index) => index + 1 === flat.length || (flat[index + 1].depth ?? 1) <= (child.depth ?? 1));
  const progress = leaves.map(childProgress);
  if (progress.every(value => value >= 1)) return "complete";
  return progress.some(value => value > 0) ? "partial" : "empty";
}

export function hasQuantityTargets(children: readonly Pick<CompletionChild, "quantity">[]): boolean {
  return children.some(child => Boolean(child.quantity && child.quantity.total > 0));
}

export function snapshotCompletion(children: readonly CompletionChild[]): CompletionUndoSnapshot {
  return { children: children.map(({ id, completed, completedAt, quantity }) => ({
    id, completed, ...(completedAt ? { completedAt } : {}),
    quantity: quantity ? { ...quantity } : null
  })) };
}

export function finishCompletionGroup<T extends CompletionChild>(children: T[], when: string): CompletionUndoSnapshot {
  const snapshot = snapshotCompletion(children);
  for (const child of children) {
    if (child.quantity && child.quantity.total > 0) child.quantity.current = child.quantity.total;
    child.completed = true;
    child.completedAt = when;
  }
  return snapshot;
}

/** Undo only if all original child identities still match; fail closed on later edits. */
export function restoreCompletionGroup<T extends CompletionChild>(children: T[], snapshot: CompletionUndoSnapshot): void {
  if (children.length !== snapshot.children.length || children.some((child, index) => child.id !== snapshot.children[index].id))
    throw new Error("子任务已变化，无法安全撤销整组完成，请逐项调整。");
  for (const [index, child] of children.entries()) {
    const previous = snapshot.children[index];
    child.completed = previous.completed;
    child.completedAt = previous.completedAt;
    if (!previous.completedAt) delete child.completedAt;
    child.quantity = previous.quantity ? { ...previous.quantity } : null;
  }
}
