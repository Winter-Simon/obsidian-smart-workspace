import { TFile, normalizePath, type App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { inheritSharedMachineOrigin, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "./machine-sync-store";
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

const migrationPromises = new WeakMap<App, Promise<void>>();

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
  if (!achievementMachineStoreAvailable(app)) return { imported: 0, removedLegacy: false, backupPath: "" };
  const legacyPath = normalizePath(settings.achievementDefinitionPath.trim());
  if (!legacyPath || legacyPath === ACHIEVEMENT_STORE_PATH) return { imported: 0, removedLegacy: false, backupPath: "" };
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

  if (legacyFile instanceof TFile) await app.vault.delete(legacyFile, true);
  else await app.vault.adapter.remove(legacyPath);
  return { imported: imported.definitions.length, removedLegacy: true, backupPath };
}

async function ensureAchievementStore(
  app: App,
  settings: Pick<SmartHomepageSettings, "achievementDefinitionPath">
): Promise<void> {
  const existing = migrationPromises.get(app);
  if (existing) return existing;
  const migration = (async () => {
    await ensureFolder(app, ".smart-workspace/achievements");
    await migrateLegacyAchievementMarkdownToStore(app, settings);
  })();
  migrationPromises.set(app, migration);
  try { await migration; }
  catch (error) { migrationPromises.delete(app); throw error; }
}

async function readStoreWithoutMigration(app: App): Promise<AchievementMachineStore> {
  if (!await app.vault.adapter.exists(ACHIEVEMENT_STORE_PATH)) return emptyAchievementMachineStore();
  return parseAchievementMachineStore(await app.vault.adapter.read(ACHIEVEMENT_STORE_PATH));
}

async function writeAchievementStore(app: App, store: AchievementMachineStore): Promise<void> {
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
