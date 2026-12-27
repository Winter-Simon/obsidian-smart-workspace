import type { Todo } from '../todo/model';

interface NoteTaskNavigation {
  project(projectId: string, todoId: string): Promise<boolean>;
  calendar(date: string, todoId: string): Promise<void>;
  inbox(todoId: string): void;
}

/** Resolve from the live task. A note marker only owns its stable ID. */
export async function revealNoteTask(todo: Pick<Todo, 'todoId' | 'projectId' | 'scheduledDate' | 'deleted'> | null,
  navigation: NoteTaskNavigation): Promise<void> {
  if (!todo || todo.deleted) return;
  const { todoId, projectId, scheduledDate } = todo;
  if (projectId && await navigation.project(projectId, todoId)) return;
  if (scheduledDate) await navigation.calendar(scheduledDate, todoId);
  else navigation.inbox(todoId);
}
