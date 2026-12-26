import type { Todo } from './model';
import { formatDate } from '../utils/date';

/** Day and instant of the root completion. Never infer a day from the schedule. */
export function todoCompletion(todo: Pick<Todo, 'completed' | 'completedAt' | 'deleted'>) {
  if (!todo.completed || todo.deleted || !todo.completedAt) return null;
  const at = Date.parse(todo.completedAt);
  return Number.isFinite(at) ? { at, date: formatDate(new Date(at)) } : null;
}
