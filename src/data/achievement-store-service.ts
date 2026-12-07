import { TFile, normalizePath, type App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { inheritSharedMachineOrigin, listMachineJournalPaths, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "./machine-sync-store";
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { readLegacyImportWitness, publishLegacyImportWitness } from './legacy-import-witness';
import { serializeOwnerWrite } from '../utils/serialized-write';
import {
  parseAchievementImageOverrides,
  parseCustomAchievements,
  parseProjectAchievementDisplayOverrides
} from "../feedback/achievements/markdown";
import {
  ACHIEVEMENT_BACKUP_FOLDER,
  ACHIEVEMENT_STORE_PATH,
  emptyAchievementMachineStore,
  parseAchievementMachineStore,
  serializeAchievementMachineStore,
  type AchievementMachineStore
} from "./achievement-store";

const migrationPromises = new WeakMap<App, Map<string, Promise<void>>>();
const importScope = { backupFolder: ACHIEVEMENT_BACKUP_FOLDER, storePath: ACHIEVEMENT_STORE_PATH, label: 'Achievement' };
function requirePreservedAchievementWriter(app: App): void {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter) && !sharedMachineJournalEnabled(app.vault.adapter))
    throw new Error('Preserved Achievement history requires shared Journal; original sources cannot be rewritten');
}

export function achievementMachineStoreAvailable(app: App): boolean {
  const adapter = app.vault.adapter as typeof app.vault.adapter | undefined;
  return Boolean(adapter && typeof adapter.exists === "function" && typeof adapter.read === "function" && typeof adapter.write === "function");
}

export async function readAchievementMachineStore(
  app: App,
  settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">
): Promise<AchievementMachineStore> {
  await ensureAchievementStore(app, settings);
  return readSyncedMachineStore(app.vault.adapter, ACHIEVEMENT_STORE_PATH, await readStoreWithoutMigration(app));
}

export type AchievementCatalog = Pick<AchievementMachineStore, 'definitions' | 'imageOverrides' | 'projectDisplayOverrides'> & {
  editBlocked: string | null;
};

/** Read the established owner and legacy fallback without bootstrapping either. */
async function readCatalogOrigin(app: App, settings: Pick<SmartHomepageSettings, 'achievementDefinitionPath'>) {
  const adapter = app.vault.adapter;
  const configuredPath = settings.achievementDefinitionPath.trim();
  const source = configuredPath ? normalizePath(configuredPath) : '';
  const legacyPath = source && source !== ACHIEVEMENT_STORE_PATH ? source : '';
  const imported = legacyPath ? await readLegacyImportWitness(adapter, legacyPath, importScope) : null;
  const store = await readSyncedMachineStore(adapter, ACHIEVEMENT_STORE_PATH, await readStoreWithoutMigration(app));
  const editBlocked = sharedMachineJournalEnabled(adapter) ? null : '成就存储尚未就绪，暂不能保存。';
  if (!legacyPath || imported || await adapter.exists(ACHIEVEMENT_STORE_PATH)
      || (await listMachineJournalPaths(adapter, ACHIEVEMENT_STORE_PATH)).length) return { store, editBlocked };
  const file = app.vault.getAbstractFileByPath(legacyPath);
  const content = file instanceof TFile ? await app.vault.cachedRead(file)
    : !file && await adapter.exists(legacyPath) ? await adapter.read(legacyPath) : '';
  const definitions = parseCustomAchievements(content);
  const imageOverrides = parseAchievementImageOverrides(content);
  const projectDisplayOverrides = parseProjectAchievementDisplayOverrides(content);
  const auditMessages = parseLegacyAchievementAuditMessages(content);
  if (!definitions.length && !Object.keys(imageOverrides).length && !Object.keys(projectDisplayOverrides).length && !auditMessages.length) return { store, editBlocked };
  return { store: { ...store, definitions, imageOverrides, projectDisplayOverrides, auditMessages },
    editBlocked: '成就仍来自旧版笔记；当前只读，不会自动导入或改写。' };
}

export async function readAchievementCatalog(app: App, settings: Pick<SmartHomepageSettings, 'achievementDefinitionPath'>): Promise<AchievementCatalog> {
  const { store, editBlocked } = await readCatalogOrigin(app, settings);
  const { definitions, imageOverrides, projectDisplayOverrides } = store;
  return { definitions, imageOverrides, projectDisplayOverrides, editBlocked };
}

export async function readAchievementDefinitionsReadOnly(app: App, settings: Pick<SmartHomepageSettings, 'achievementDefinitionPath'>) {
  return (await readAchievementCatalog(app, settings)).definitions;
}

/** Explicit catalog edits only. Never call the legacy migration or fallback writer. */
export async function editOwnedAchievementCatalog(app: App, settings: Pick<SmartHomepageSettings, 'achievementDefinitionPath'>,
  edit: (store: AchievementMachineStore) => void | Promise<void>): Promise<void> {
  const adapter = app.vault.adapter;
  await serializeOwnerWrite(adapter, ACHIEVEMENT_STORE_PATH, async () => {
    const { store, editBlocked } = await readCatalogOrigin(app, settings);
    if (editBlocked) throw new Error(editBlocked);
    const draft = inheritSharedMachineOrigin(store, structuredClone(store));
    await edit(draft);
    await writeSyncedMachineStore(adapter, ACHIEVEMENT_STORE_PATH, draft, () => readStoreWithoutMigration(app));
  });
}

export async function updateAchievementMachineStore(
  app: App,
  settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">,
  update: (store: AchievementMachineStore) => AchievementMachineStore | void
): Promise<AchievementMachineStore> {
  const current = await readAchievementMachineStore(app, settings);
  const draft: AchievementMachineStore = inheritSharedMachineOrigin(current, structuredClone(current));
  const next = inheritSharedMachineOrigin(current, update(draft) ?? draft);
  await writeAchievementStore(app, next);
  return next;
}

export async function migrateLegacyAchievementMarkdownToStore(
  app: App,
  settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">
): Promise<{ imported: number; removedLegacy: boolean; backupPath: string }> {
  requirePreservedAchievementWriter(app);
  if (!achievementMachineStoreAvailable(app)) return { imported: 0, removedLegacy: false, backupPath: "" };
  const source = normalizePath(settings.achievementDefinitionPath.trim());
  return serializeOwnerWrite(app.vault.adapter, `achievement-import:${source}`, () => migrateLegacyAchievementUnlocked(app, source));
}

async function migrateLegacyAchievementUnlocked(app: App, legacyPath: string): Promise<{ imported: number; removedLegacy: boolean; backupPath: string }> {
  requirePreservedAchievementWriter(app);
  if (!legacyPath || legacyPath === ACHIEVEMENT_STORE_PATH) return { imported: 0, removedLegacy: false, backupPath: "" };
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const imported = await readLegacyImportWitness(app.vault.adapter, legacyPath, importScope);
    if (imported) return { imported: 0, removedLegacy: false, backupPath: imported };
  }
  const legacyFile = app.vault.getAbstractFileByPath(legacyPath);
  const adapterHasLegacy = !legacyFile && await app.vault.adapter.exists(legacyPath);
  if (!(legacyFile instanceof TFile) && !adapterHasLegacy) return { imported: 0, removedLegacy: false, backupPath: "" };

  const source = legacyFile instanceof TFile ? await app.vault.cachedRead(legacyFile) : await app.vault.adapter.read(legacyPath);
  const imported: AchievementMachineStore = {
    schemaVersion: 1,
    definitions: parseCustomAchievements(source),
    imageOverrides: parseAchievementImageOverrides(source),
    projectDisplayOverrides: parseProjectAchievementDisplayOverrides(source),
    auditMessages: parseLegacyAchievementAuditMessages(source)
  };
  const existing = await readSyncedMachineStore(app.vault.adapter, ACHIEVEMENT_STORE_PATH, await readStoreWithoutMigration(app));
  const merged: AchievementMachineStore = {
    schemaVersion: 1,
    definitions: mergeDefinitions(existing.definitions, imported.definitions),
    imageOverrides: { ...imported.imageOverrides, ...existing.imageOverrides },
    projectDisplayOverrides: { ...imported.projectDisplayOverrides, ...existing.projectDisplayOverrides },
    auditMessages: [...new Set([...existing.auditMessages, ...imported.auditMessages])]
  };
  await writeAchievementStore(app, inheritSharedMachineOrigin(existing, merged));

  await ensureFolder(app, ACHIEVEMENT_BACKUP_FOLDER);
  const hash = hashText(source);
  const basename = legacyPath.split("/").pop()?.replace(/\.md$/i, "") || "achievements";
  const backupPath = normalizePath(`${ACHIEVEMENT_BACKUP_FOLDER}/${basename}-legacy-${hash}.md`);
  if (!await app.vault.adapter.exists(backupPath)) await app.vault.adapter.write(backupPath, source);
  if (await app.vault.adapter.read(backupPath) !== source) throw new Error("成就迁移备份校验失败，已停止清理正文文件。");

  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    await publishLegacyImportWitness(app.vault.adapter, legacyPath, source, backupPath, importScope);
    return { imported: imported.definitions.length, removedLegacy: false, backupPath };
  }
  if (legacyFile instanceof TFile) await app.fileManager.trashFile(legacyFile);
  else await app.vault.adapter.remove(legacyPath);
  return { imported: imported.definitions.length, removedLegacy: true, backupPath };
}

async function ensureAchievementStore(
  app: App,
  settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">
): Promise<void> {
  requirePreservedAchievementWriter(app);
  const sourcePath = normalizePath(settings.achievementDefinitionPath.trim());
  const source = { achievementDefinitionPath: sourcePath };
  const migrations = migrationPromises.get(app) ?? new Map<string, Promise<void>>();
  const existing = migrations.get(sourcePath);
  if (existing) {
    await existing;
    if (legacyDailyTodoFenceEnabled(app.vault.adapter) && !await readLegacyImportWitness(app.vault.adapter, sourcePath, importScope))
      await migrateLegacyAchievementMarkdownToStore(app, source);
    return;
  }
  const migration = (async () => {
    await ensureFolder(app, ".smart-workspace/achievements");
    await migrateLegacyAchievementMarkdownToStore(app, source);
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

async function readStoreWithoutMigration(app: App): Promise<AchievementMachineStore> {
  if (!await app.vault.adapter.exists(ACHIEVEMENT_STORE_PATH)) return emptyAchievementMachineStore();
  return parseAchievementMachineStore(await app.vault.adapter.read(ACHIEVEMENT_STORE_PATH));
}

async function writeAchievementStore(app: App, store: AchievementMachineStore): Promise<void> {
  requirePreservedAchievementWriter(app);
  await ensureFolder(app, ".smart-workspace/achievements");
  if (sharedMachineJournalEnabled(app.vault.adapter)) {
    await writeSyncedMachineStore(app.vault.adapter, ACHIEVEMENT_STORE_PATH, store, () => readStoreWithoutMigration(app));
    return;
  }
  const content = serializeAchievementMachineStore(store);
  const temp = `${ACHIEVEMENT_STORE_PATH}.tmp`;
  await app.vault.adapter.write(temp, content);
  const adapter = app.vault.adapter as typeof app.vault.adapter & { rename?: (from: string, to: string) => Promise<void> };
  if (adapter.rename) {
    try {
      if (await adapter.exists(ACHIEVEMENT_STORE_PATH)) await adapter.remove(ACHIEVEMENT_STORE_PATH);
      await adapter.rename(temp, ACHIEVEMENT_STORE_PATH);
      return;
    } catch { /* fallback below */ }
  }
  await app.vault.adapter.write(ACHIEVEMENT_STORE_PATH, content);
  if (await app.vault.adapter.exists(temp)) await app.vault.adapter.remove(temp);
}

async function ensureFolder(app: App, folder: string): Promise<void> {
  const parts = normalizePath(folder).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!await app.vault.adapter.exists(current)) await app.vault.adapter.mkdir(current);
  }
}

function mergeDefinitions(base: AchievementMachineStore["definitions"], incoming: AchievementMachineStore["definitions"]): AchievementMachineStore["definitions"] {
  const byId = new Map(base.map((item) => [item.id, item]));
  incoming.forEach((item) => { if (!byId.has(item.id)) byId.set(item.id, item); });
  return Array.from(byId.values());
}

function parseLegacyAchievementAuditMessages(content: string): string[] {
  const startMarker = "<!-- sws:project-identity-ambiguity -->";
  const endMarker = "<!-- /sws:project-identity-ambiguity -->";
  const start = content.indexOf(startMarker);
  const end = start >= 0 ? content.indexOf(endMarker, start + startMarker.length) : -1;
  if (start < 0 || end < 0) return [];
  return content.slice(start + startMarker.length, end).split(/\r?\n/)
    .map((line) => line.replace(/^\s*-\s*/, "").trim())
    .filter(Boolean);
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
