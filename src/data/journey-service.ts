import { serializeOwnerWrite } from "../utils/serialized-write";
import { readJourneyImportWitness, publishJourneyImportWitness } from "./journey-import-witness";
import { legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { App, TFile, normalizePath } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { appendJourneyEvent, deleteJourneyEvent, parseJourneyEvents, upsertJourneyEvent } from "../feedback/journey";
import type { JourneyEvent } from "../feedback/types";
import { canonicalJourneyEvents } from "../feedback/journey-key";
import { inheritSharedMachineOrigin, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "./machine-sync-store";
import {
  JOURNEY_BACKUP_FOLDER,
  JOURNEY_LEDGER_PATH,
  deleteJourneyLedgerEvent,
  mergeJourneyEvent,
  parseJourneyLedger,
  serializeJourneyLedger
} from "./journey-ledger";

function requirePreservedHistoryWriter(app: App): void {
  const adapter = app.vault.adapter;
  if (adapter && legacyDailyTodoFenceEnabled(adapter) && !sharedMachineJournalEnabled(adapter))
    throw new Error('Preserved Journey history requires shared Journal; original sources cannot be rewritten');
}

const migrationPromises = new WeakMap<App, Map<string, Promise<void>>>();

export async function appendJourneyEventToVault(
  app: App,
  settings: Pick<SmartHomepageSettings, "writeJourney" | "journeyFilePath">,
  event: JourneyEvent
): Promise<boolean> {
  if (!settings.writeJourney) return false;
  if (!machineAdapterAvailable(app)) return legacyAppendJourneyEvent(app, settings, event);
  await ensureJourneyLedger(app, settings);
  const current = await readLedger(app);
  const next = mergeJourneyEvent(current, event, "append");
  if (serializeJourneyLedger(next) === serializeJourneyLedger(current)) return false;
  await writeLedger(app, inheritSharedMachineOrigin(current, next));
  return true;
}

export async function readJourneyEvents(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">
): Promise<JourneyEvent[]> {
  if (!machineAdapterAvailable(app)) return legacyReadJourneyEvents(app, settings);
  await ensureJourneyLedger(app, settings);
  return readLedger(app);
}

/** Reads both preserved history sources without initializing, migrating, or writing the ledger. */
export async function readJourneyEventsReadOnly(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">
): Promise<JourneyEvent[]> {
  if (!machineAdapterAvailable(app)) return legacyReadJourneyEvents(app, settings);
  const ledger = await readLedger(app);
  const sourcePath = normalizePath(settings.journeyFilePath.trim());
  if (!sourcePath || sourcePath === JOURNEY_LEDGER_PATH) return ledger;
  // Once import evidence exists, the ledger is authoritative. Re-reading the
  // preserved Markdown here would resurrect events intentionally deleted from
  // the ledger after migration.
  if (await readJourneyImportWitness(app.vault.adapter, sourcePath)) return ledger;
  const legacy = await legacyReadJourneyEvents(app, { journeyFilePath: sourcePath });
  return canonicalJourneyEvents([...ledger, ...legacy]);
}

/** Explicit user-authored history is stored in the machine ledger regardless of the automatic recording toggle. */
export async function upsertManualJourneyEventInVault(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">,
  event: JourneyEvent
): Promise<void> {
  if (!machineAdapterAvailable(app)) {
    await legacyUpsertJourneyEvent(app, settings, event);
    return;
  }
  await ensureJourneyLedger(app, settings);
  const current = await readLedger(app);
  await writeLedger(app, inheritSharedMachineOrigin(current, mergeJourneyEvent(current, event, "upsert")));
}

export async function deleteJourneyEventFromVault(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">,
  eventId: string
): Promise<void> {
  if (!machineAdapterAvailable(app)) {
    await legacyDeleteJourneyEvent(app, settings, eventId);
    return;
  }
  await ensureJourneyLedger(app, settings);
  const current = await readLedger(app);
  await writeLedger(app, inheritSharedMachineOrigin(current, deleteJourneyLedgerEvent(current, eventId)));
}

export async function replaceJourneyEventsInVault(app: App, events: JourneyEvent[]): Promise<void> {
  if (!machineAdapterAvailable(app)) throw new Error("当前宿主不支持机器事件账本。");
  await ensureMachineFolder(app, ".smart-workspace/events");
  if (sharedMachineJournalEnabled(app.vault.adapter)) {
    const existing = await readLedger(app);
    await writeLedger(app, inheritSharedMachineOrigin(existing, events));
  } else await writeLedger(app, events);
}

export async function migrateLegacyJourneyToLedger(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">
): Promise<{ imported: number; removedLegacy: boolean; backupPath: string }> {
  requirePreservedHistoryWriter(app);
  if (!machineAdapterAvailable(app)) return { imported: 0, removedLegacy: false, backupPath: "" };
  const source = { journeyFilePath: normalizePath(settings.journeyFilePath.trim()) };
  return serializeOwnerWrite(app.vault.adapter, `journey-import:${source.journeyFilePath}`, () => migrateLegacyJourneyUnlocked(app, source));
}
async function migrateLegacyJourneyUnlocked(app: App, settings: Pick<SmartHomepageSettings, 'journeyFilePath'>): Promise<{ imported: number; removedLegacy: boolean; backupPath: string }> {
  requirePreservedHistoryWriter(app);
  if (!machineAdapterAvailable(app)) return { imported: 0, removedLegacy: false, backupPath: "" };
  const legacyPath = normalizePath(settings.journeyFilePath.trim());
  if (!legacyPath || legacyPath === JOURNEY_LEDGER_PATH) return { imported: 0, removedLegacy: false, backupPath: "" };
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const imported = await readJourneyImportWitness(app.vault.adapter, legacyPath);
    if (imported) return { imported: 0, removedLegacy: false, backupPath: imported };
  }
  const legacyFile = app.vault.getAbstractFileByPath(legacyPath);
  const adapterHasLegacy = !legacyFile && await app.vault.adapter.exists(legacyPath);
  if (!(legacyFile instanceof TFile) && !adapterHasLegacy) return { imported: 0, removedLegacy: false, backupPath: "" };

  const source = legacyFile instanceof TFile ? await app.vault.cachedRead(legacyFile) : await app.vault.adapter.read(legacyPath);
  const importedEvents = parseJourneyEvents(source);
  const current = await readLedger(app);
  await writeLedger(app, inheritSharedMachineOrigin(current, [...current, ...importedEvents]));

  await ensureMachineFolder(app, JOURNEY_BACKUP_FOLDER);
  const hash = hashText(source);
  const basename = legacyPath.split("/").pop()?.replace(/\.md$/i, "") || "journey";
  const backupPath = normalizePath(`${JOURNEY_BACKUP_FOLDER}/${basename}-legacy-${hash}.md`);
  if (!await app.vault.adapter.exists(backupPath)) await app.vault.adapter.write(backupPath, source);
  if (await app.vault.adapter.read(backupPath) !== source) throw new Error("历程迁移备份校验失败，已停止清理正文文件。");

  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    await publishJourneyImportWitness(app.vault.adapter, legacyPath, source, backupPath);
    return { imported: importedEvents.length, removedLegacy: false, backupPath };
  }
  if (legacyFile instanceof TFile) await app.fileManager.trashFile(legacyFile);
  else await app.vault.adapter.remove(legacyPath);
  return { imported: importedEvents.length, removedLegacy: true, backupPath };
}

async function ensureJourneyLedger(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">
): Promise<void> {
  requirePreservedHistoryWriter(app);
  const sourcePath = normalizePath(settings.journeyFilePath.trim());
  const source = { journeyFilePath: sourcePath };
  const migrations = migrationPromises.get(app) ?? new Map<string, Promise<void>>();
  const existing = migrations.get(sourcePath);
  if (existing) {
    await existing;
    if (legacyDailyTodoFenceEnabled(app.vault.adapter) && !await readJourneyImportWitness(app.vault.adapter, sourcePath))
      await migrateLegacyJourneyToLedger(app, source);
    return;
  }
  const migration = (async () => {
    await ensureMachineFolder(app, ".smart-workspace/events");
    await migrateLegacyJourneyToLedger(app, source);
  })();
  migrations.set(sourcePath, migration);
  migrationPromises.set(app, migrations);
  try { await migration; }
  catch (error) {
    migrations.delete(sourcePath);
    if (!migrations.size) migrationPromises.delete(app);
    throw error;
  }
}

async function readLedger(app: App): Promise<JourneyEvent[]> {
  return readSyncedMachineStore(app.vault.adapter, JOURNEY_LEDGER_PATH, await readLedgerWithoutMigration(app));
}

async function readLedgerWithoutMigration(app: App): Promise<JourneyEvent[]> {
  if (!await app.vault.adapter.exists(JOURNEY_LEDGER_PATH)) return [];
  return parseJourneyLedger(await app.vault.adapter.read(JOURNEY_LEDGER_PATH));
}

async function writeLedger(app: App, events: JourneyEvent[]): Promise<void> {
  requirePreservedHistoryWriter(app);
  if (sharedMachineJournalEnabled(app.vault.adapter)) {
    await writeSyncedMachineStore(app.vault.adapter, JOURNEY_LEDGER_PATH, events, () => readLedgerWithoutMigration(app));
    return;
  }
  await ensureMachineFolder(app, ".smart-workspace/events");
  const content = serializeJourneyLedger(events);
  const temp = normalizePath(`${JOURNEY_LEDGER_PATH}.tmp`);
  await app.vault.adapter.write(temp, content);
  const adapter = app.vault.adapter as typeof app.vault.adapter & { rename?: (from: string, to: string) => Promise<void> };
  if (adapter.rename) {
    try {
      if (await adapter.exists(JOURNEY_LEDGER_PATH)) await adapter.remove(JOURNEY_LEDGER_PATH);
      await adapter.rename(temp, JOURNEY_LEDGER_PATH);
      return;
    } catch { /* fallback below */ }
  }
  await app.vault.adapter.write(JOURNEY_LEDGER_PATH, content);
  if (await app.vault.adapter.exists(temp)) await app.vault.adapter.remove(temp);
}

async function ensureMachineFolder(app: App, folder: string): Promise<void> {
  const parts = normalizePath(folder).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!await app.vault.adapter.exists(current)) await app.vault.adapter.mkdir(current);
  }
}

function machineAdapterAvailable(app: App): boolean {
  const adapter = app.vault.adapter as typeof app.vault.adapter | undefined;
  return Boolean(adapter && typeof adapter.exists === "function" && typeof adapter.read === "function" && typeof adapter.write === "function");
}

async function legacyReadJourneyEvents(app: App, settings: Pick<SmartHomepageSettings, "journeyFilePath">): Promise<JourneyEvent[]> {
  const file = app.vault.getAbstractFileByPath(normalizePath(settings.journeyFilePath.trim()));
  return file && typeof file === "object" && "path" in file
    ? parseJourneyEvents(await app.vault.cachedRead(file as TFile))
    : [];
}

async function legacyAppendJourneyEvent(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">,
  event: JourneyEvent
): Promise<boolean> {
  const file = await ensureLegacyJourneyFile(app, settings.journeyFilePath);
  let changed = false;
  await app.vault.process(file, (content) => {
    const next = appendJourneyEvent(content, event);
    changed = next !== content;
    return next;
  });
  return changed;
}

async function legacyUpsertJourneyEvent(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">,
  event: JourneyEvent
): Promise<void> {
  const file = await ensureLegacyJourneyFile(app, settings.journeyFilePath);
  await app.vault.process(file, (content) => upsertJourneyEvent(content, event));
}

async function legacyDeleteJourneyEvent(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath">,
  eventId: string
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(normalizePath(settings.journeyFilePath.trim()));
  if (file instanceof TFile) await app.vault.process(file, (content) => deleteJourneyEvent(content, eventId));
}

async function ensureLegacyJourneyFile(app: App, rawPath: string): Promise<TFile> {
  const path = normalizePath(rawPath.trim());
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  let folder = "";
  for (const part of parts) {
    folder = folder ? `${folder}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
  }
  return app.vault.create(path, "# 历程\n");
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
