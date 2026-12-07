import type { ActualTimeDialogController } from './today-actual-time-dialog';
import type { ConfirmedTodoFocusState } from '../focus/workspace-bridge';
import { pathToNode, setNodeCompleted, setNodeQuantity } from '../todo/domain';
import type { Todo } from '../todo/model';

export type TodoCompletionDecision = 'complete' | 'manual-choice' | 'focus-pending' | 'focus-error';

export type TodoActualTimeProjection =
  | { kind: 'focus'; minutes: number; sessionCount: number }
  | { kind: 'manual'; minutes: number }
  | { kind: 'unrecorded' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string };

/** Decide only when this same command transitions the root to complete. */
export function completionDecision(todo: Todo, completesRoot: boolean, focus: ConfirmedTodoFocusState): TodoCompletionDecision {
  if (todo.completed || !completesRoot) return 'complete';
  if (focus.status === 'loading') return 'focus-pending';
  if (focus.status === 'error') return 'focus-error';
  if (focus.seconds > 0) return 'complete';
  return todo.estimatedMinutes === null ? 'complete' : 'manual-choice';
}

export function toggleCompletionDecision(todo: Todo, targetId: string, focus: ConfirmedTodoFocusState): TodoCompletionDecision {
  const target = pathToNode(todo, targetId).at(-1);
  if (!target || target.completed) return 'complete';
  const projected = setNodeCompleted(todo, targetId, true, '2026-01-01T00:00:00.000Z');
  return completionDecision(todo, projected.completed, focus);
}

export function quantityCompletionDecision(todo: Todo, targetId: string, current: number,
  focus: ConfirmedTodoFocusState): TodoCompletionDecision {
  const projected = setNodeQuantity(todo, targetId, current, '2026-01-01T00:00:00.000Z');
  return completionDecision(todo, projected.completed, focus);
}

export function actualTimeProjection(todo: Todo, focus: ConfirmedTodoFocusState): TodoActualTimeProjection {
  if (focus.status === 'loading') return { kind: 'loading' };
  if (focus.status === 'error') return { kind: 'error', message: focus.message };
  if (focus.seconds > 0) return { kind: 'focus', minutes: Math.round(focus.seconds / 60), sessionCount: focus.sessionCount };
  if (todo.manualActualMinutes !== undefined) return { kind: 'manual', minutes: todo.manualActualMinutes };
  return { kind: 'unrecorded' };
}

/** Run the same guarded Actual Time decision for any Todo surface. The caller
 * owns the write and can decline a task that has left its UI scope. */
export function createTodoCompletionResolver(options: {
  dialog: ActualTimeDialogController;
  read(id: string): Todo | undefined;
  focusState(id: string): ConfirmedTodoFocusState;
  retryFocusHistory?: () => Promise<void>;
  onUnavailable?: (message: string) => void;
}) {
  const completing = new Set<string>();
  return async (todo: Todo, decide: (focus: ConfirmedTodoFocusState) => TodoCompletionDecision,
    commit: (manualActualMinutes?: number) => Promise<unknown> | void, releaseOnDispatch = false): Promise<void> => {
    if (completing.has(todo.todoId)) return;
    completing.add(todo.todoId);
    let ownsDecision = true;
    const releaseDecision = () => {
      if (!ownsDecision) return;
      ownsDecision = false;
      completing.delete(todo.todoId);
    };
    const dispatch = (minutes?: number) => {
      // The Presenter serializes writes. Only the decision/dialog may need
      // exclusion, not the asynchronous receipt.
      if (releaseOnDispatch) releaseDecision();
      return commit(minutes);
    };
    const captured = JSON.stringify(todo);
    const current = () => JSON.stringify(options.read(todo.todoId)) === captured;
    try {
      let state = options.focusState(todo.todoId);
      let decision = decide(state);
      while (decision === 'focus-pending' || decision === 'focus-error') {
        const answer = await options.dialog.askFocusUnavailable(decision === 'focus-pending' ? 'loading' : 'error',
          state.status === 'error' ? state.message : undefined);
        if (answer === 'cancel' || !current()) return;
        if (answer === 'retry') {
          try { await options.retryFocusHistory?.(); }
          catch { /* the refreshed bridge state carries the durable error */ }
          if (!current()) return;
          state = options.focusState(todo.todoId); decision = decide(state);
        } else { if (current()) await dispatch(); return; }
      }
      if (decision === 'manual-choice') {
        const result = await options.dialog.askManual(todo.title, todo.estimatedMinutes!);
        if (result.kind === 'cancel' || !current()) return;
        const latest = options.focusState(todo.todoId);
        if (latest.status !== 'ready') { options.onUnavailable?.('专注记录状态已变化，请重新完成任务。'); return; }
        await dispatch(latest.seconds > 0 ? undefined : result.kind === 'manual' ? result.minutes : undefined);
        return;
      }
      if (current()) await dispatch();
    } finally { releaseDecision(); }
  };
}
