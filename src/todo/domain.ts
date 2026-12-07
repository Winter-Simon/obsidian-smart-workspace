import { finishCompletionGroup, restoreCompletionGroup } from '../data/todo-completion';
import { assertTaskWeight } from '../data/r1-task-progress';
import { canonical, copy, normalizeCompletion, validId, type NewTodoChild, type TodoChildPatch, type Todo, type TodoChild, type TodoCompletionFact } from './model';

export function pathToNode(root: TodoChild, todoId: string): TodoChild[] {
  if (root.todoId === todoId) return [root];
  for (const child of root.children) { const found = pathToNode(child, todoId); if (found.length) return [root, ...found]; }
  return [];
}
export function allNodes(root: TodoChild): TodoChild[] { return [root, ...root.children.flatMap(allNodes)]; }
export function clearCompletionUndo(root: TodoChild): void { allNodes(root).forEach(node => { delete node.completionUndo; }); }
export function completionFacts(root: TodoChild, ignoreRootUndo = false): TodoCompletionFact[] {
  const result: TodoCompletionFact[] = [];
  const visit = (node: TodoChild, parentId: string | null): void => {
    result.push({ todoId: node.todoId, parentId, completed: node.completed, completedAt: node.completedAt,
      quantity: node.quantity ? copy(node.quantity) : null, undo: (ignoreRootUndo && node === root) || !node.completionUndo ? null : copy(node.completionUndo) });
    node.children.forEach(child => visit(child, node.todoId));
  };
  visit(root, null); return result;
}
export function validateTimestamp(at: string): void {
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) throw new Error('Invalid Todo operation timestamp');
}
/** Stamp derived ancestors only on a completion transition; preserve unrelated audit dates. */
export function settleCompletion(before: Todo, after: Todo, at: string): Todo {
  const result = normalizeCompletion(after), old = new Map(allNodes(before).map(node => [node.todoId, node]));
  for (const node of allNodes(result)) {
    const previous = old.get(node.todoId);
    if (previous && previous.completed !== node.completed) node.completedAt = node.completed ? at : null;
  }
  return result;
}
export function setNodeCompleted(before: Todo, targetId: string, completed: boolean, at: string): Todo {
  validateTimestamp(at);
  if (typeof completed !== 'boolean') throw new Error('Invalid completion request');
  let result = copy(before);
  const path = pathToNode(result, targetId), target = path.at(-1);
  if (!target) throw new Error('Todo target is missing');
  if (target.completed === completed && (completed || (!target.children.length && !target.completionUndo))) return result;
  if (completed) {
    const previous = completionFacts(target);
    // Preserve the old S1 behavior: group targets complete descendants, not their own ignored quantity.
    const nodes = target.children.length ? target.children.flatMap(allNodes) : [target];
    const values = nodes.map(node => ({ id: node.todoId, completed: node.completed, completedAt: node.completedAt ?? undefined,
      quantity: node.quantity && node.quantityHidden !== true ? copy(node.quantity) : null }));
    finishCompletionGroup(values, at);
    nodes.forEach((node, i) => { node.completed = values[i].completed; node.completedAt = values[i].completedAt ?? null;
      if (node.quantityHidden !== true) node.quantity = values[i].quantity; });
    target.completed = true; target.completedAt = at;
    path.slice(0, -1).forEach(node => { delete node.completionUndo; }); clearCompletionUndo(target);
    result = settleCompletion(before, result, at);
    const current = pathToNode(result, targetId).at(-1)!;
    if (current.children.length || current.quantity) current.completionUndo = { before: previous, after: completionFacts(current, true) };
    return result;
  }
  const undo = target.completionUndo;
  if (undo) {
    if (canonical(completionFacts(target, true)) !== canonical(undo.after)) throw new Error('Todo completion undo is stale; adjust children individually');
    const nodes = allNodes(target);
    const values = nodes.map(node => ({ id: node.todoId, completed: node.completed, completedAt: node.completedAt ?? undefined,
      quantity: node.quantityHidden === true ? null : node.quantity }));
    restoreCompletionGroup(values, { children: undo.before.map(fact => ({ id: fact.todoId, completed: fact.completed,
      completedAt: fact.completedAt ?? undefined, quantity: fact.quantity })) });
    nodes.forEach((node, i) => {
      node.completed = values[i].completed; node.completedAt = values[i].completedAt ?? null;
      if (node.quantityHidden !== true) node.quantity = values[i].quantity;
      if (undo.before[i].undo) node.completionUndo = copy(undo.before[i].undo!); else delete node.completionUndo;
    });
  } else {
    if (allNodes(target).some(node => node.quantity && node.quantityHidden !== true))
      throw new Error('Quantity completion has no undo snapshot; adjust quantity explicitly');
    allNodes(target).forEach(node => { node.completed = false; node.completedAt = null; delete node.completionUndo; });
  }
  path.slice(0, -1).forEach(node => { delete node.completionUndo; });
  // The target subtree has exact historical timestamps restored; only ancestors are newly derived.
  const restored = new Set(allNodes(target).map(node => node.todoId));
  const normalized = settleCompletion(before, result, at);
  for (const node of allNodes(normalized)) if (restored.has(node.todoId)) node.completedAt = pathToNode(result, node.todoId).at(-1)!.completedAt;
  return normalized;
}

/** Ordinary "uncheck all" is not historical Undo: quantity progress is reset to zero. */
export function cancelNodeCompletion(before: Todo, targetId: string, at: string): Todo {
  validateTimestamp(at);
  const result = copy(before), path = pathToNode(result, targetId), target = path.at(-1);
  if (!target) throw new Error('Todo target is missing');
  for (const node of allNodes(target)) {
    if (node.quantity && node.quantityHidden !== true) node.quantity.current = 0;
    node.completed = false; node.completedAt = null; delete node.completionUndo;
  }
  path.slice(0, -1).forEach(node => { delete node.completionUndo; });
  return settleCompletion(before, result, at);
}

function requiredPath(root: Todo, targetId: string): TodoChild[] {
  validId(targetId);
  const path = pathToNode(root, targetId);
  if (!path.length) throw new Error('Todo target is missing');
  return path;
}
const invalidatePath = (path: TodoChild[]): void => path.forEach(node => { delete node.completionUndo; });
export function setNodeQuantity(before: Todo, targetId: string, current: number, at: string): Todo {
  validateTimestamp(at);
  if (!Number.isFinite(current) || current < 0) throw new Error('Invalid Todo quantity');
  const result = copy(before), path = requiredPath(result, targetId), target = path.at(-1)!;
  if (!target.quantity || target.children.length) throw new Error('Quantity requires a leaf with a quantity target');
  target.quantity.current = current;
  if (target.quantityHidden !== true) target.completed = current >= target.quantity.total;
  target.completedAt = target.completed ? target.completedAt ?? at : null;
  invalidatePath(path);
  return settleCompletion(before, result, at);
}
function draftChild(input: NewTodoChild, at: string): TodoChild {
  const node: TodoChild = { completed: false, completedAt: null, weight: 1, quantity: null, ...copy(input),
    children: (input.children ?? []).map(child => draftChild(child, at)) };
  // New interactive facts get a timestamp; imported historical records use create, not addChild.
  if (!node.children.length && node.quantity && node.quantityHidden !== true)
    node.completed = node.quantity.current >= node.quantity.total;
  if (node.children.length) node.completed = node.children.every(child => child.completed);
  if (node.completed && node.completedAt === null) node.completedAt = at;
  return node;
}
export function appendChild(before: Todo, parentId: string, input: NewTodoChild, at: string): Todo {
  validateTimestamp(at);
  const result = copy(before), path = requiredPath(result, parentId);
  path.at(-1)!.children.push(draftChild(input, at));
  return settleCompletion(before, result, at);
}
export function editChild(before: Todo, targetId: string, patch: TodoChildPatch): Todo {
  const result = copy(before), path = requiredPath(result, targetId), target = path.at(-1)!;
  if (path.length < 2 || !patch || Object.keys(patch).some(key => !['title', 'weight', 'quantityHidden'].includes(key)))
    throw new Error('Invalid child edit');
  if (patch.weight !== undefined) assertTaskWeight(patch.weight);
  if (patch.quantityHidden !== undefined && typeof patch.quantityHidden !== 'boolean')
    throw new Error('Invalid quantity visibility');
  Object.assign(target, copy(patch));
  if (patch.quantityHidden !== undefined) {
    // Switching display type invalidates any completion-undo snapshot that
    // assumed a different numeric/boolean completion mode.
    path.forEach(node => { delete node.completionUndo; });
    return normalizeCompletion(result);
  }
  return result;
}
export function removeChild(before: Todo, targetId: string, at: string): Todo {
  validateTimestamp(at);
  const result = copy(before), path = requiredPath(result, targetId);
  if (path.length < 2) throw new Error('Root deletion requires remove');
  const parent = path.at(-2)!;
  parent.children = parent.children.filter(child => child.todoId !== targetId);
  return settleCompletion(before, result, at);
}
/** Rebuildable deletion evidence from the canonical command stream, not a second writer. */
export interface RemovedChildEvidence {
  rootId: string;
  parentId: string;
  child: TodoChild;
  siblingsAfter: string[];
  index: number;
  removedBy: string;
  /** Once sibling membership/order changes, a later ABA equality cannot revive the old slot. */
  invalidated?: boolean;
}
/** Identity-preserving inverse of remove-child. The deleted subtree is never fabricated by UI. */
export function restoreRemovedChild(before: Todo, evidence: RemovedChildEvidence, at: string): Todo {
  validateTimestamp(at);
  const result = copy(before), path = requiredPath(result, evidence.parentId);
  const parent = path.at(-1)!;
  const siblings = parent.children.map(child => child.todoId);
  if (evidence.invalidated || canonical(siblings) !== canonical(evidence.siblingsAfter) ||
      evidence.index < 0 || evidence.index > siblings.length)
    throw new Error('Child restore sibling topology changed; original order cannot be proven');
  const present = new Set(allNodes(result).map(node => node.todoId));
  if (allNodes(evidence.child).some(child => present.has(child.todoId)))
    throw new Error('Child restore identity is already present');
  parent.children.splice(evidence.index, 0, copy(evidence.child));
  invalidatePath(path);
  return settleCompletion(before, result, at);
}
export function reorderChildren(before: Todo, parentId: string, ids: string[]): Todo {
  const result = copy(before), path = requiredPath(result, parentId), parent = path.at(-1)!;
  const previous = parent.children.map(child => child.todoId);
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length || canonical([...ids].sort()) !== canonical([...previous].sort()))
    throw new Error('Child reorder must preserve exact sibling membership');
  if (canonical(previous) === canonical(ids)) return result;
  const nodes = new Map(parent.children.map(child => [child.todoId, child]));
  // Keep a pre-existing group snapshot: its topology guard must reject stale undo.
  parent.children = ids.map(id => nodes.get(id)!);
  return result;
}
export function setNodeWeight(before: Todo, targetId: string, weight: number): Todo {
  assertTaskWeight(weight);
  const result = copy(before); requiredPath(result, targetId).at(-1)!.weight = weight;
  return result;
}
