import type { Todo } from '../todo/model';
import type { TimeBlock } from '../todo/time-block';
import type { TodoArrangementPlacement, TodoRequest } from '../todo/transactions';

/** Planner emits one SW-009 v5 canonical event for any changed arrangement.
 * There is no UI compensation, second writer or multi-command fallback. */
export type ArrangementRequest = Extract<TodoRequest, { kind: 'arrange' }>;

/** These errors may result from a rejection before append. The caller still
 * verifies the command ID against the log, since replay can also report them. */
export function isArrangementValidationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message === 'Stale Todo revision' || message === 'Stale Todo order scope revision' ||
    message === 'Todo is missing or deleted' ||
    message === 'Planner drop anchor changed' || message === 'Invalid Planner drop placement' ||
    message === 'TimeBlock local time does not exist because of a DST gap' ||
    message === 'TimeBlock end must follow its start in the selected time zone' ||
    ['Stale Planner schedule revision: ', 'Planner schedule scopes changed; ',
      'TimeBlock overlaps with Todo ', 'Todo date is locked: '].some(prefix => message.startsWith(prefix));
}
export type PlannerArrangement =
  | { kind: 'noop' }
  | { kind: 'single'; request: ArrangementRequest }
  | { kind: 'blocked'; reason: string };

type Slot = Pick<TimeBlock, 'startMinute' | 'endMinute' | 'timeZone'>;

const sameSlot = (a: Slot, b: Slot): boolean =>
  a.startMinute === b.startMinute && a.endMinute === b.endMinute && a.timeZone === b.timeZone;

/** Pure intent builder; the Store validates date/time/conflicts and persists. */
export function planPlannerArrangement(
  todo: Pick<Todo, 'todoId' | 'scheduledDate'>,
  original: TimeBlock | null,
  date: string | null,
  slot: Slot | null,
  now: () => string,
  placement?: TodoArrangementPlacement,
): PlannerArrangement {
  if (date === null && slot !== null)
    return { kind: 'blocked', reason: '未安排日期的任务不能设置具体时段' };
  if (date === todo.scheduledDate && ((!slot && !original) ||
      (slot && original && sameSlot(slot, original)))) return { kind: 'noop' };
  return { kind: 'single', request: {
    kind: 'arrange', todoId: todo.todoId, date,
    block: slot ? { ...slot, updatedAt: now() } : null,
    ...(placement ? { placement } : {}),
  } };
}
