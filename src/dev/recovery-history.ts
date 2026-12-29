import type { DataAdapter } from 'obsidian';
import { enableSharedMachineJournal } from '../data/machine-sync-store';
import { FocusStore, type FocusAdapter } from '../focus/store';
import { HabitFilePersistence } from '../habits/file-persistence';

/** Use a separate read-only lease so recovery cannot start a timer, promote
 * a migration, modify a journal or steal another runtime's conflict handler. */
export async function readRecoveryHistory(root: string, source: Pick<DataAdapter, 'read' | 'list' | 'exists'>) {
  const refuse = async (): Promise<never> => { throw Error('Read-only recovery'); };
  const adapter: FocusAdapter = {
    read: path => source.read(path), list: path => source.list(path),
    exists: path => source.exists(path), mkdir: refuse, write: refuse,
  };
  const release = enableSharedMachineJournal(adapter as DataAdapter);
  try {
    const [habits, focus] = await Promise.allSettled([
      new HabitFilePersistence(root).inspect(),
      new FocusStore(adapter).history(),
    ]);
    return { habits, focus };
  } finally { release(); }
}

export type RecoveryHistory = Awaited<ReturnType<typeof readRecoveryHistory>>;
