import type { App } from 'obsidian';
import { listDailySidecarDates, readDailySidecar, type DailySidecar } from './daily-sidecar';
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';

export interface RetainedDailyDay { date: string; sidecar: DailySidecar; }
const pending = new WeakMap<App, Promise<RetainedDailyDay[]>>();

/** Read-only legacy history; never an active Todo Query, alias map or persisted copy. */
export async function readRetainedDailyHistory(app: App): Promise<RetainedDailyDay[]> {
  if (!legacyDailyTodoFenceEnabled(app.vault.adapter)) return [];
  const running = pending.get(app); if (running) return running;
  const reading = (async () => {
    const dates = await listDailySidecarDates(app);
    const days = await Promise.all(dates.map(async date => {
      const sidecar = await readDailySidecar(app, date);
      if (!sidecar) return null;
      if (sidecar.date !== date) throw new Error('Retained Daily history identity mismatch; original sources retained');
      return { date, sidecar };
    }));
    return days.filter((day): day is RetainedDailyDay => day !== null);
  })();
  pending.set(app, reading);
  try { return await reading; } finally { if (pending.get(app) === reading) pending.delete(app); }
}

/** A confirmed frozen rule proves its required Record check; optional Record is unknown. */
export function retainedRecordWasQualified(day: RetainedDailyDay): boolean {
  const snapshot = day.sidecar.closeSnapshot;
  return Boolean(snapshot?.guard.rule.requireRecord && (snapshot.guard.confirmed || day.sidecar.streakCredit?.journalComplete === true));
}
