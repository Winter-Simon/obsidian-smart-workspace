import type { App } from "obsidian";
import { assertLegacyCalendarDrainSucceeded } from "./calendar-cutover-audit";
import { enableLegacyDailyTodoFence, markLegacyTodoRetiredForActiveView } from "./daily-todo-fence";
import { fenceAndDrainLegacyTodoWrites } from "./daily-sidecar";
import { TodoFileLog, TODO_DATA_ROOT } from "../todo/file-log";
import type { WriteOutcome } from "../utils/write-lifecycle";
import { assertLegacyExternalSafety, type LegacyExternalWriterSafety } from "./legacy-external-writer-audit";

/** Explicit cutover artifact, not a Todo fact, transaction manifest, or migration. */
import { TODO_CUTOVER_MARKER as LEGACY_TODO_CUTOVER_MARKER, OLD_CUTOVER_MARKER } from '../todo/storage-paths';
export { LEGACY_TODO_CUTOVER_MARKER };
interface Marker { version: 1; kind: "legacy-todo-retired"; generationId: string }
const generationPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
function markerFor(id: string): string {
  return JSON.stringify({ version: 1, kind: "legacy-todo-retired", generationId: id } satisfies Marker) + "\n";
}
function decodeMarker(raw: string): Marker {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new Error("Invalid legacy Todo cutover marker; startup blocked"); }
  const record = data as Marker | null;
  if (!record || record.version !== 1 || record.kind !== "legacy-todo-retired"
    || typeof record.generationId !== "string" || !generationPattern.test(record.generationId)
    || raw !== markerFor(record.generationId))
    throw new Error("Invalid legacy Todo cutover marker; startup blocked");
  return record;
}

/** Must run before any old Todo startup activity. Missing marker means no
 * authorization to cut over. Corrupt markers block startup, never auto-repair. */
export async function restoreLegacyTodoCutoverFence(app: App, expectedGenerationId?: string): Promise<boolean> {
  const adapter = app.vault.adapter;
  const path = await adapter.exists(LEGACY_TODO_CUTOVER_MARKER) ? LEGACY_TODO_CUTOVER_MARKER : OLD_CUTOVER_MARKER;
  if (!await adapter.exists(path)) return false;
  const marker = decodeMarker(await adapter.read(path));
  if (expectedGenerationId !== undefined && marker.generationId !== expectedGenerationId)
    throw new Error("Legacy Todo cutover marker does not match the prepared generation");
  enableLegacyDailyTodoFence(adapter);
  markLegacyTodoRetiredForActiveView(adapter);
  return true;
}

/** Require a verified complete empty *fresh* generation, not a seed created
 * from the legacy source. This doesn't activate its runtime command consumer. */
async function assertFreshGenerationEmpty(app: App, id: string): Promise<void> {
  if (!generationPattern.test(id)) throw new Error("Invalid cutover generation ID");
  const adapter = app.vault.adapter;
  const log = new TodoFileLog(adapter, id, { localEvidenceOnly: true });
  if ((await log.readAll()).length !== 0) throw new Error("Legacy Todo cutover blocked: nonempty new generation");
  const folder = TODO_DATA_ROOT + "/generations/" + id;
  const entries = await adapter.list(folder);
  const completes = entries.files.filter(path => path.startsWith(folder + "/complete-") && path.endsWith(".json"));
  if (completes.length !== 1) throw new Error("Legacy Todo cutover blocked: no unique committed generation");
  const manifest = JSON.parse(await adapter.read(completes[0])) as { mappingVersion?: string };
  if (manifest.mappingVersion !== "fresh-empty-v1")
    throw new Error("Legacy Todo cutover blocked: generation is not a fresh empty Store");
}

export interface LegacyTodoCutoverHooks {
  generationId: string;
  /** Synchronous admission close, before fence. Must reject new old UI work. */
  /** External coordination; old processes that ignore this protocol are not fenced. */
  externalSafety: LegacyExternalWriterSafety;
  stopBackgroundAdmission(): void;
  stopReminders(): Promise<WriteOutcome[]>;
  drainBackground(): Promise<WriteOutcome[]>;
}
function rejected(path: string, error: unknown): WriteOutcome[] { return [{ path, status: "rejected", error }]; }
function observe(path: string, task: () => Promise<WriteOutcome[]>): Promise<WriteOutcome[]> {
  try { return Promise.resolve(task()).catch(error => rejected(path, error)); }
  catch (error) { return Promise.resolve(rejected(path, error)); }
}

/** Dormant, explicit gate invoked only after the host has fully validated the
 * proposed new generation. No command/UI calls this automatically.
 *
 * Admission closes synchronously after the validation awaits. The fence then
 * arms before waiting for I/O. Failed in-flight work blocks durable publication.
 * Already-running processes with independent adapters are NOT covered: their
 * exclusion still requires a distinct P2-G multi-process/independent-Vault gate.
 */
export async function prepareLegacyTodoCutover(app: App, hooks: LegacyTodoCutoverHooks): Promise<void> {
  const adapter = app.vault.adapter;
  await assertFreshGenerationEmpty(app, hooks.generationId);
  await assertLegacyExternalSafety(adapter, hooks.externalSafety);
  if (await adapter.exists(LEGACY_TODO_CUTOVER_MARKER)) {
    const existing = decodeMarker(await adapter.read(LEGACY_TODO_CUTOVER_MARKER));
    if (existing.generationId !== hooks.generationId) throw new Error("Conflicting legacy Todo cutover marker");
    enableLegacyDailyTodoFence(adapter);
    markLegacyTodoRetiredForActiveView(adapter);
    return;
  }
  hooks.stopBackgroundAdmission();
  const reminders = observe("reminder-stop", () => hooks.stopReminders());
  // Synchronous fence+snapshot: all previously admitted adapter operations
  // are captured, and any late old Todo command sees the new guard.
  const writes = fenceAndDrainLegacyTodoWrites(app);
  const background = observe("background-drain", () => hooks.drainBackground());
  const outcomes = (await Promise.all([writes, reminders, background])).flat();
  assertLegacyCalendarDrainSucceeded(outcomes);
  // Detect external changes throughout the drain window before publication.
  // Failure keeps the adapter fenced and never announces a unique writer.
  await assertLegacyExternalSafety(adapter, hooks.externalSafety);
  await assertFreshGenerationEmpty(app, hooks.generationId);
  const folder = LEGACY_TODO_CUTOVER_MARKER.slice(0, LEGACY_TODO_CUTOVER_MARKER.lastIndexOf("/"));
  let current = "";
  for (const part of folder.split("/")) {
    current = current ? current + "/" + part : part;
    if (!await adapter.exists(current)) await adapter.mkdir(current);
  }
  const raw = markerFor(hooks.generationId);
  if (await adapter.exists(LEGACY_TODO_CUTOVER_MARKER))
    throw new Error("Legacy Todo cutover marker appeared concurrently; manual review required");
  await adapter.write(LEGACY_TODO_CUTOVER_MARKER, raw);
  if (await adapter.read(LEGACY_TODO_CUTOVER_MARKER) !== raw)
    throw new Error("Legacy Todo cutover marker readback failed; manual review required");
  markLegacyTodoRetiredForActiveView(adapter);
}
