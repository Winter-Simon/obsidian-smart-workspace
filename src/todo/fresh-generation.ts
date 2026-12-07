import { canonical } from './model';
import { publishTodoGeneration, type TodoFileAdapter } from './file-log';
import { TodoConflictError } from './store';

/** Explicit local publication only; does not select a runtime writer or inspect legacy sources. */
export async function publishFreshTodoGeneration(
  adapter: TodoFileAdapter,
  options: { generationId: string }
): Promise<void> {
  // Reject accidental legacy migration inputs before any filesystem access.
  if (!options || canonical(options) !== canonical({ generationId: options.generationId }))
    throw new TodoConflictError('Unsupported fresh generation option');
  await publishTodoGeneration(adapter, {
    generationId: options.generationId,
    mappingVersion: 'fresh-empty-v1',
    seed: [], aliases: {}, sources: []
  });
}
