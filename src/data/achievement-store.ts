import type { AchievementDefinition } from "../feedback/achievements/types";
import type { ProjectAchievementDisplayOverride } from "../feedback/achievements/markdown";

export const ACHIEVEMENT_STORE_PATH = ".smart-workspace/achievements/store.json";
export const ACHIEVEMENT_BACKUP_FOLDER = ".smart-workspace/backups/achievements";
export const ACHIEVEMENT_STORE_SCHEMA_VERSION = 1;

export interface AchievementMachineStore {
  schemaVersion: 1;
  definitions: AchievementDefinition[];
  imageOverrides: Record<string, string>;
  projectDisplayOverrides: Record<string, ProjectAchievementDisplayOverride>;
  auditMessages: string[];
}

export function emptyAchievementMachineStore(): AchievementMachineStore {
  return { schemaVersion: 1, definitions: [], imageOverrides: {}, projectDisplayOverrides: {}, auditMessages: [] };
}

export function parseAchievementMachineStore(source: string): AchievementMachineStore {
  if (!source.trim()) return emptyAchievementMachineStore();
  let parsed: unknown;
  try { parsed = JSON.parse(source); }
  catch { throw new Error("Achievement store 不是有效 JSON。"); }
  if (!parsed || typeof parsed !== "object") throw new Error("Achievement store 格式无效。");
  const value = parsed as Partial<AchievementMachineStore>;
  if (value.schemaVersion !== ACHIEVEMENT_STORE_SCHEMA_VERSION) throw new Error("Achievement store schema 不受支持。");
  return normalizeAchievementMachineStore(value);
}

export function serializeAchievementMachineStore(store: AchievementMachineStore): string {
  return JSON.stringify(normalizeAchievementMachineStore(store), null, 2) + "\n";
}

export function normalizeAchievementMachineStore(value: Partial<AchievementMachineStore>): AchievementMachineStore {
  const definitions = Array.isArray(value.definitions)
    ? value.definitions.filter((item): item is AchievementDefinition => Boolean(item && typeof item === "object" && typeof item.id === "string"))
    : [];
  return {
    schemaVersion: 1,
    definitions: uniqueById(definitions),
    imageOverrides: stringRecord(value.imageOverrides),
    projectDisplayOverrides: displayRecord(value.projectDisplayOverrides),
    auditMessages: Array.isArray(value.auditMessages) ? [...new Set(value.auditMessages.map(String).map((item) => item.trim()).filter(Boolean))] : []
  };
}

function uniqueById(values: AchievementDefinition[]): AchievementDefinition[] {
  const byId = new Map<string, AchievementDefinition>();
  values.forEach((value) => byId.set(value.id, value));
  return Array.from(byId.values());
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "string" && item.trim()));
}

function displayRecord(value: unknown): Record<string, ProjectAchievementDisplayOverride> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, ProjectAchievementDisplayOverride> = {};
  for (const [id, item] of Object.entries(value)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Partial<ProjectAchievementDisplayOverride>;
    result[id] = {
      title: typeof entry.title === "string" ? entry.title : "",
      description: typeof entry.description === "string" ? entry.description : "",
      imagePath: typeof entry.imagePath === "string" ? entry.imagePath : ""
    };
  }
  return result;
}
