import { trimCache } from "../utils/bounded-cache";
import type { TodoQuantity } from '../data/todo-types';
import { childProgress } from '../data/todo-completion';
import { taskWeight } from '../data/r1-task-progress';
import { normalizeSmartFocusOverride, type SmartFocusOverride } from '../focus/smart-focus-rules';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface TodoCompletionFact {
  todoId: string;
  parentId: string | null;
  completed: boolean;
  completedAt: string | null;
  quantity: TodoQuantity | null;
  undo: TodoCompletionUndo | null;
}
export interface TodoCompletionUndo { before: TodoCompletionFact[]; after: TodoCompletionFact[]; }
export interface TodoOccurrence {
  seriesId: string;
  originScheduledDate: string;
  definitionRevision: string;
  carryover: boolean;
  skippedAt: string | null;
}
export interface TodoChild {
  todoId: string;
  title: string;
  completed: boolean;
  completedAt: string | null;
  weight: number;
  quantity: TodoQuantity | null;
  /** Display/interaction type only. The metric ledger or legacy quantity stays intact.
   * Omitted means old data keeps its existing quantity-type projection. */
  quantityHidden?: boolean;
  children: TodoChild[];
  completionUndo?: TodoCompletionUndo;
}
/** Root aggregate. Descendants inherit date/project; no second membership fact. */
export interface Todo extends TodoChild {
  occurrence?: TodoOccurrence;
  projectId: string | null;
  scheduledDate: string | null;
  description: string;
  important: boolean;
  estimatedMinutes: number | null;
  /** Root-only execution preference; absent on legacy Todos means inherit. */
  smartFocus?: SmartFocusOverride;
  /** Optional user-entered root completion fact. Focus history remains externally owned. */
  manualActualMinutes?: number;
  reminderAt: string;
  deleted: boolean;
  /** Lossless legacy fields; active recurrence/finance adapters are a later slice. */
  compatibility: { [key: string]: JsonValue };
}
export type NewTodo = Pick<Todo, 'todoId' | 'title'> & Partial<Omit<Todo, 'todoId' | 'title' | 'deleted' | 'manualActualMinutes'>>;
export type NewTodoChild = Pick<TodoChild, 'todoId' | 'title'> & Partial<Omit<TodoChild, 'todoId' | 'title' | 'children' | 'completionUndo'>> & { children?: NewTodoChild[] };
export type TodoChildPatch = Partial<Pick<TodoChild, 'title' | 'weight' | 'quantityHidden'>>;
export type TodoPatch = Partial<Omit<Todo, 'todoId' | 'deleted' | 'completionUndo' | 'occurrence' | 'manualActualMinutes'>>;

export function canonical(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  throw new Error('Todo value must be finite JSON');
}
export function copy<T>(value: T): T { return JSON.parse(canonical(value)) as T; }
export function validId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,200}$/.test(value)) throw new Error('Invalid Todo identity');
}
// Pure UTC validation of immutable strings only; bounded, disposable memoization.
// Invalid dates and caller-owned objects never enter this cache.
const validatedDates = new Set<string>();
export function validDate(value: unknown): asserts value is string {
  if (typeof value === 'string' && validatedDates.has(value)) return;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)
    throw new Error('Invalid Todo date');
  validatedDates.add(value);
  // A sequential replay visits every active date. Keep a multi-year working
  // set so crossing 256 dates does not evict the whole cache on every edit.
  trimCache(validatedDates, 4096);
}
export const TODO_FIELDS = ['todoId', 'title', 'completed', 'completedAt', 'weight', 'quantity', 'quantityHidden', 'children',
  'projectId', 'scheduledDate', 'description', 'important', 'estimatedMinutes', 'smartFocus', 'manualActualMinutes', 'reminderAt', 'deleted', 'compatibility', 'completionUndo', 'occurrence'] as const;
const CHILD_FIELDS = ['todoId', 'title', 'completed', 'completedAt', 'weight', 'quantity', 'quantityHidden', 'children', 'completionUndo'];
function validateQuantity(quantity: TodoQuantity | null): void {
  if (quantity !== null && (!quantity || !Number.isFinite(quantity.current) || quantity.current < 0 ||
      !Number.isFinite(quantity.total) || quantity.total <= 0 || typeof quantity.unit !== 'string')) throw new Error('Invalid Todo quantity');
}
function validateUndo(undo: TodoCompletionUndo, depth = 0): void {
  if (depth > 64 || !undo || !Array.isArray(undo.before) || !Array.isArray(undo.after) || !undo.before.length || undo.before.length !== undo.after.length)
    throw new Error('Invalid Todo completion undo');
  for (const facts of [undo.before, undo.after]) {
    const seen = new Set<string>();
    facts.forEach((fact, index) => {
      validId(fact.todoId);
      if (seen.has(fact.todoId) || (index === 0 ? fact.parentId !== null : !seen.has(fact.parentId ?? '')) ||
          typeof fact.completed !== 'boolean' || !(fact.completedAt === null || typeof fact.completedAt === 'string')) throw new Error('Invalid Todo undo identity/tree');
      seen.add(fact.todoId); validateQuantity(fact.quantity);
      if (fact.undo !== null) validateUndo(fact.undo, depth + 1);
    });
  }
  if (undo.before.some((fact, i) => fact.todoId !== undo.after[i].todoId || fact.parentId !== undo.after[i].parentId) ||
      undo.after.some(fact => !fact.completed)) throw new Error('Invalid Todo undo completion snapshot');
}
export function nodeProgress(node: TodoChild): number {
  if (!node.children.length) return childProgress(node);
  const total = node.children.reduce((sum, child) => sum + taskWeight(child.weight), 0);
  return node.children.reduce((sum, child) => sum + taskWeight(child.weight) * nodeProgress(child), 0) / total;
}
export function derivedCompletion(node: TodoChild): boolean {
  if (node.children.length) return node.children.every(derivedCompletion);
  return node.quantity && node.quantityHidden !== true ? node.quantity.current >= node.quantity.total : node.completed;
}
export function normalizeCompletion(todo: Todo): Todo {
  const result = copy(todo);
  const visit = (node: TodoChild): void => { node.children.forEach(visit); node.completed = derivedCompletion(node); };
  visit(result);
  if (!result.completed) delete result.manualActualMinutes;
  return result;
}
export function validateTodo(value: Todo): void {
  if (!value || typeof value !== 'object' || Object.keys(value).some(key => !(TODO_FIELDS as readonly string[]).includes(key)))
    throw new Error('Invalid Todo fields');
  const seen = new Set<string>();
  const visit = (child: TodoChild, root = false): void => {
    if (!child || typeof child !== 'object' || (!root && Object.keys(child).some(key => !CHILD_FIELDS.includes(key))))
      throw new Error('Invalid Todo child fields');
    validId(child.todoId);
    if (seen.has(child.todoId)) throw new Error('Duplicate Todo child identity');
    seen.add(child.todoId);
    if (typeof child.title !== 'string' || !child.title.trim() || typeof child.completed !== 'boolean' ||
        !Number.isInteger(child.weight) || child.weight < 1 || child.weight > 10 || !Array.isArray(child.children) ||
        !(child.completedAt === null || typeof child.completedAt === 'string')) throw new Error('Invalid Todo child');
    validateQuantity(child.quantity);
    if (child.quantityHidden !== undefined && typeof child.quantityHidden !== 'boolean')
      throw new Error('Invalid Todo quantity visibility');
    if (child.completionUndo !== undefined) validateUndo(child.completionUndo);
    child.children.forEach(item => visit(item));
    if (child.completed !== derivedCompletion(child)) throw new Error('Todo completion must derive from quantity/children');
  };
  visit(value, true);
  if (value.projectId !== null) validId(value.projectId);
  if (value.scheduledDate !== null) validDate(value.scheduledDate);
  if (value.smartFocus !== undefined && canonical(value.smartFocus) !== canonical(normalizeSmartFocusOverride(value.smartFocus)))
    throw new Error('Invalid Todo Smart Focus override');
  if (value.occurrence !== undefined) {
    const occurrence = value.occurrence;
    if (!occurrence || Object.keys(occurrence).some(key => !['seriesId', 'originScheduledDate', 'definitionRevision', 'carryover', 'skippedAt'].includes(key)) ||
        typeof occurrence.definitionRevision !== 'string' || !/^[a-f0-9]{64}$/.test(occurrence.definitionRevision) ||
        typeof occurrence.carryover !== 'boolean' || value.scheduledDate === null) throw Error('Invalid Todo occurrence');
    validId(occurrence.seriesId); validDate(occurrence.originScheduledDate);
    if (occurrence.skippedAt !== null) { validDate(occurrence.skippedAt); if (occurrence.skippedAt < occurrence.originScheduledDate) throw Error('Invalid Todo skip date'); }
  }
  if (typeof value.description !== 'string' || typeof value.reminderAt !== 'string' || typeof value.important !== 'boolean' ||
      typeof value.deleted !== 'boolean' || !(value.estimatedMinutes === null || (Number.isSafeInteger(value.estimatedMinutes) && value.estimatedMinutes > 0)) ||
      !(value.manualActualMinutes === undefined || (Number.isSafeInteger(value.manualActualMinutes) && value.manualActualMinutes > 0)) ||
      !value.compatibility || Array.isArray(value.compatibility) || typeof value.compatibility !== 'object') throw new Error('Invalid Todo metadata');
  canonical(value);
}
export function newTodo(input: NewTodo): Todo {
  if ('manualActualMinutes' in input) throw new Error('Manual actual minutes require a completion transaction');
  const result: Todo = { completed: false, completedAt: null, weight: 1, quantity: null, children: [],
    projectId: null, scheduledDate: null, description: '', important: false, estimatedMinutes: null,
    reminderAt: '', compatibility: {}, ...copy(input), deleted: false };
  // Parent/quantity completion is a deterministic projection, never an independent switch.
  const normalized = normalizeCompletion(result);
  validateTodo(normalized);
  return normalized;
}
