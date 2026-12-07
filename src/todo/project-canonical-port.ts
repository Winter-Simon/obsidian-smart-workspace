import { TodoQuery, type TodoStore, type TodoCommandService } from './store';
import type { ProjectCanonicalPort } from './project-workspace';

/** The actual Store/CommandService bridge lives in the Runtime boundary.
 * Renderers only import ProjectWorkspaceActions and never bundle Node storage.
 */
export function projectCanonicalPort(store: TodoStore, commands: TodoCommandService): ProjectCanonicalPort {
  return {
    query: new TodoQuery(store),
    readOrder: async projectId => ({ ids: store.projectOrder(projectId),
      revision: store.projectRevision(projectId), verified: true }),
    revision: todoId => store.revision(todoId),
    commit: async (commandId, operation) => {
      const receipt = await commands.dispatch(commandId, operation, null);
      return { eventId: receipt.eventId };
    },
  };
}
