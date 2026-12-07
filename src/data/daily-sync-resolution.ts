import { assertLegacyDailyTodoResolutionAllowed } from "./daily-todo-fence";
import type { App } from "obsidian";
import { createDailySidecar, dailySidecarPath, normalizeDailySidecar, readDailySidecar, type DailySidecar } from "./daily-sidecar";
import { appendDailyJournal, listJournalDates, readDailyJournal, type DailyJournalConflict } from "./daily-sidecar-journal";
import { DailySyncConflictError } from "./daily-sidecar-merge";
import { trackWriteOperation } from "../utils/write-lifecycle";

export interface DailySyncConflictCase {
  date: string;
  heads: string[];
  conflicts: DailyJournalConflict[];
}
/** Inspect only. Never change the user's Vault or discard either branch. */
async function original(app: App, date: string): Promise<DailySidecar | null> {
  const path = dailySidecarPath(date);
  if (!await app.vault.adapter.exists(path)) return null;
  const raw = JSON.parse(await app.vault.adapter.read(path)) as DailySidecar;
  if (raw.date !== date || ![1, 2].includes(raw.schemaVersion))
    throw new DailySyncConflictError(date, "旧版每日文件格式无效");
  return normalizeDailySidecar(raw);
}
export async function listDailySyncConflicts(app: App): Promise<DailySyncConflictCase[]> {
  const dates = await listJournalDates(app.vault.adapter);
  const cases: DailySyncConflictCase[] = [];
  for (const date of dates) {
    const base = await original(app, date);
    const projected = await readDailyJournal(app.vault.adapter, date, base, { preview: true });
    if (projected?.conflicts?.length) cases.push({
      date, heads: projected.heads, conflicts: projected.conflicts
    });
  }
  return cases.sort((a, b) => b.date.localeCompare(a.date));
}

/** Safe user-approved resolution, as a new immutable event with a complete
 * causal parent set. Changes arriving after approval still replay separately. */
export async function resolveDailySyncConflicts(
  app: App,
  chosen: DailySyncConflictCase,
  choices: Record<string, "current" | "incoming">
): Promise<DailySidecar> {
  return trackWriteOperation(app.vault.adapter, `daily-resolution:${chosen.date}`, () =>
    resolveDailySyncConflictsUnlocked(app, JSON.parse(JSON.stringify(chosen)) as DailySyncConflictCase, { ...choices }));
}
async function resolveDailySyncConflictsUnlocked(
  app: App,
  chosen: DailySyncConflictCase,
  choices: Record<string, "current" | "incoming">
): Promise<DailySidecar> {
  const base = await original(app, chosen.date);
  const current = await readDailyJournal(app.vault.adapter, chosen.date, base, { preview: true });
  if (!current?.conflicts?.length) throw new DailySyncConflictError(chosen.date, "当前已没有待裁决的分歧");
  if (JSON.stringify(current.heads) !== JSON.stringify(chosen.heads))
    throw new DailySyncConflictError(chosen.date, "复核过程中同步文件已改变，请重新打开复核");
  assertLegacyDailyTodoResolutionAllowed(app.vault.adapter, current.conflicts.map(item => item.path));
  const unresolved = current.conflicts.filter(item => choices[item.key] !== "current" && choices[item.key] !== "incoming");
  if (unresolved.length) throw new DailySyncConflictError(unresolved[0]!.path, "请为每个分歧选择保留内容");
  const projection = await readDailyJournal(app.vault.adapter, chosen.date, base, { preview: true, choices });
  if (!projection || JSON.stringify(projection.heads) !== JSON.stringify(chosen.heads))
    throw new DailySyncConflictError(chosen.date, "分歧来源在复核期间已变化");
  await appendDailyJournal(app.vault.adapter, current.state, projection.state, chosen.heads, true, current.conflicts.map(item => item.path));
  const verified = await readDailySidecar(app, chosen.date);
  if (!verified) throw new DailySyncConflictError(chosen.date, "裁决已保存但未能读回，请勿删除原记录");
  return verified;
}
