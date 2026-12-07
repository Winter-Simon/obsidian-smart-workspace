import { canonical, validDate, validId, type Todo } from './model';

/** Each active root belongs to one date sequence or one unscheduled Project/Inbox sequence. */
export type TodoOrderScope = { date: string } | { date: null; projectId: string | null };
export type ProjectOrderScope = { project: string };
/** Independent full Project order spans all scheduled and unscheduled roots. */
export const projectOrderScope = (projectId: string): ProjectOrderScope => ({ project: projectId });
export type OrderChange = (TodoOrderScope | ProjectOrderScope) & { before: string[]; after: string[] };
export function validateOrderScope(scope: TodoOrderScope | ProjectOrderScope): void {
  if ('project' in scope) validId(scope.project);
  else if (scope.date === null) { if (scope.projectId !== null) validId(scope.projectId); }
  else validDate(scope.date);
}
/** Date keys remain literal dates; non-date keys use a canonical optional Project identity. */
export function orderKey(scope: TodoOrderScope | ProjectOrderScope): string {
  validateOrderScope(scope);
  return 'project' in scope ? `project:${canonical(scope.project)}` : scope.date === null ? `unscheduled:${canonical(scope.projectId)}` : scope.date;
}
export const orderScopeId = (scope: TodoOrderScope | ProjectOrderScope): string => 'project' in scope || scope.date === null ? orderKey(scope) : `date:${orderKey(scope)}`;
export function todoOrderScope(todo: Todo | null): TodoOrderScope | null {
  if (!todo || todo.deleted || todo.occurrence?.skippedAt) return null;
  return todo.scheduledDate === null ? { date: null, projectId: todo.projectId } : { date: todo.scheduledDate };
}
