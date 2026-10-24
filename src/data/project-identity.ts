import { TFile, normalizePath, type App } from "obsidian";
import type { SmartHomepageSettings } from "../settings/model";
import { parseAchievementImageOverrides, parseCustomAchievements, parseProjectAchievementDisplayOverrides, upsertAchievementImageOverride, upsertCustomAchievement, upsertProjectAchievementDisplayOverride } from "../feedback/achievements/markdown";
import type { JourneyEvent } from "../feedback/types";
import { readJourneyEvents, replaceJourneyEventsInVault } from "./journey-service";
import { achievementMachineStoreAvailable, readAchievementMachineStore, updateAchievementMachineStore } from "./achievement-store-service";

export interface ProjectIdentityLike {
  stableId: string;
  hasPersistentId?: boolean;
  file: { path: string };
}

export interface DuplicateProjectIdentityGroup {
  stableId: string;
  paths: string[];
}

export interface ProjectIdentityRekey {
  oldId: string;
  newId: string;
  sourcePath: string;
  collisionPaths?: string[];
}

export function createProjectStableId(randomUuid?: () => string): string {
  const uuid = randomUuid?.() ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `project-${uuid.toLocaleLowerCase()}`;
}

export function normalizeProjectSourcePath(value: string): string {
  const normalized = normalizePath(value.trim().replace(/\\/g, "/"));
  return normalized && !normalized.toLocaleLowerCase().endsWith(".md") ? `${normalized}.md` : normalized;
}

export function duplicateProjectIdentityGroups(projects: ProjectIdentityLike[]): DuplicateProjectIdentityGroup[] {
  const pathsById = new Map<string, string[]>();
  projects.forEach((project) => {
    if (!project.hasPersistentId || !project.stableId.trim()) return;
    const paths = pathsById.get(project.stableId) ?? [];
    paths.push(normalizeProjectSourcePath(project.file.path));
    pathsById.set(project.stableId, paths);
  });
  return Array.from(pathsById, ([stableId, paths]) => ({ stableId, paths: paths.sort((a, b) => a.localeCompare(b, "zh-Hans-CN")) }))
    .filter((group) => group.paths.length > 1)
    .sort((a, b) => a.stableId.localeCompare(b.stableId));
}

export function projectRuntimeIdentityKey(project: ProjectIdentityLike, projects: ProjectIdentityLike[]): string {
  const collisions = projects.filter((candidate) => candidate.stableId === project.stableId);
  if (collisions.length <= 1) return project.stableId;
  return `${project.stableId}::path:${encodeURIComponent(normalizeProjectSourcePath(project.file.path))}`;
}

export function resolveProjectSource<T extends { id: string; path: string }>(
  projects: T[],
  sourceId: string,
  sourcePath: string,
  explicitRepairMapping: Readonly<Record<string, string>> = {}
): T | null {
  const normalizedPath = normalizeProjectSourcePath(sourcePath);
  if (normalizedPath) {
    const exact = projects.find((project) => normalizeProjectSourcePath(project.path) === normalizedPath);
    if (exact) return exact;
  }
  if (sourceId) {
    const matches = projects.filter((project) => project.id === sourceId);
    if (matches.length === 1) return matches[0];
    if (normalizedPath && matches.length > 1) {
      const aliases = matches.filter((project) => conservativeProjectBasenameAlias(normalizedPath, project.path));
      if (aliases.length === 1) return aliases[0];
    }
  }
  const mappedPath = Object.entries(explicitRepairMapping)
    .find(([legacyPath]) => normalizeProjectSourcePath(legacyPath) === normalizedPath)?.[1];
  if (mappedPath) {
    const mapped = projects.filter((project) => normalizeProjectSourcePath(project.path) === normalizeProjectSourcePath(mappedPath));
    if (mapped.length === 1) return mapped[0];
  }
  return null;
}

export function buildProjectIdentityRepairPlan(
  projects: ProjectIdentityLike[],
  createId: () => string
): ProjectIdentityRekey[] {
  const used = new Set(projects.map((project) => project.stableId).filter(Boolean));
  const result: ProjectIdentityRekey[] = [];
  for (const group of duplicateProjectIdentityGroups(projects)) {
    for (const sourcePath of group.paths.slice(1)) {
      let newId = "";
      do newId = createId(); while (!newId || used.has(newId));
      used.add(newId);
      result.push({ oldId: group.stableId, newId, sourcePath, collisionPaths: [...group.paths] });
    }
  }
  return result;
}

export function rekeyProjectJourneyContent(content: string, rekeys: ProjectIdentityRekey[]): { content: string; migrated: number; ambiguous: string[] } {
  const lines = content.split(/\r?\n/);
  let migrated = 0;
  for (let start = 0; start < lines.length; start++) {
    if (!/^\s*-\s+\*\*\d{2}-\d{2}｜/.test(lines[start])) continue;
    let end = start + 1;
    while (end < lines.length && !/^\s*-\s+\*\*\d{2}-\d{2}｜/.test(lines[end]) && !/^#{1,3}\s+/.test(lines[end])) end++;
    const sourceLine = lines.slice(start, end).findIndex((line) => /^\s+-\s+来源：/.test(line));
    if (sourceLine < 0) { start = end - 1; continue; }
    const absoluteSourceLine = start + sourceLine;
    const rawPath = /\[\[([^|\]]+)/.exec(lines[absoluteSourceLine])?.[1] ?? "";
    const block = lines.slice(start, end).join("\n");
    const rekey = rekeys.find((item) => normalizeProjectSourcePath(item.sourcePath) === normalizeProjectSourcePath(rawPath))
      ?? legacyAliasRekey(rawPath, block, rekeys);
    if (!rekey) { start = end - 1; continue; }
    for (let index = start; index < end; index++) {
      const sourceId = /^(\s+-\s+来源ID：\s*)(.*)$/.exec(lines[index]);
      if (sourceId) {
        const current = sourceId[2].trim();
        if (current === rekey.oldId) lines[index] = `${sourceId[1]}${rekey.newId}`;
        else if (current.startsWith(`builtin:project:${rekey.oldId}:`)) lines[index] = `${sourceId[1]}${current.replace(`builtin:project:${rekey.oldId}:`, `builtin:project:${rekey.newId}:`)}`;
      }
      const marker = /<!--\s*(sws:journey:event:[^>]+)\s*-->/.exec(lines[index]);
      if (!marker) continue;
      let id = marker[1].trim();
      if (id.startsWith("sws:journey:event:project:")) {
        const suffix = /(:custom:[^:]+|:completed|:\d+(?:\.\d+)?)$/.exec(id)?.[1];
        if (suffix) id = `sws:journey:event:project:${rekey.newId}${suffix}`;
      } else {
        id = id.replace(`builtin:project:${rekey.oldId}:`, `builtin:project:${rekey.newId}:`);
      }
      lines[index] = lines[index].replace(marker[1], id);
    }
    migrated++;
    start = end - 1;
  }
  const ambiguous = rekeys.flatMap((rekey) => {
    const pattern = new RegExp(`来源ID：\\s*(?:builtin:project:)?${escapeRegExp(rekey.oldId)}(?:[:\\s]|$)`, "g");
    return Array.from(content.matchAll(pattern)).filter((match) => {
      const before = content.slice(0, match.index ?? 0);
      const blockStart = Math.max(before.lastIndexOf("\n- **"), 0);
      const blockEnd = content.indexOf("\n- **", match.index ?? 0);
      const block = content.slice(blockStart, blockEnd < 0 ? content.length : blockEnd);
      return !/来源：\s*\[\[/.test(block);
    }).map(() => `历程中仅有重复 ID ${rekey.oldId}、没有来源路径的引用未迁移。`);
  });
  return { content: lines.join("\n"), migrated, ambiguous: [...new Set(ambiguous)] };
}

export function rekeyProjectJourneyEvents(events: JourneyEvent[], rekeys: ProjectIdentityRekey[]): { events: JourneyEvent[]; migrated: number; ambiguous: string[] } {
  let migrated = 0;
  const ambiguous: string[] = [];
  const next = events.map((event) => {
    const sourcePath = normalizeProjectSourcePath(event.sourcePath);
    const blockLike = `来源ID：${event.sourceId}\n来源：[[${event.sourcePath}]]`;
    const rekey = rekeys.find((item) => normalizeProjectSourcePath(item.sourcePath) === sourcePath)
      ?? legacyAliasRekey(event.sourcePath, blockLike, rekeys);
    if (!rekey) {
      if (rekeys.some((item) => event.sourceId === item.oldId || event.sourceId.startsWith(`builtin:project:${item.oldId}:`))) {
        ambiguous.push(`机器事件中仅有重复 ID ${event.sourceId}、没有可确认的来源路径，未迁移。`);
      }
      return event;
    }
    let sourceId = event.sourceId;
    if (sourceId === rekey.oldId) sourceId = rekey.newId;
    else if (sourceId.startsWith(`builtin:project:${rekey.oldId}:`)) {
      sourceId = sourceId.replace(`builtin:project:${rekey.oldId}:`, `builtin:project:${rekey.newId}:`);
    }
    let id = event.id;
    if (id.startsWith("sws:journey:event:project:")) {
      const suffix = /(:custom:[^:]+|:completed|:\d+(?:\.\d+)?)$/.exec(id)?.[1];
      if (suffix) id = `sws:journey:event:project:${rekey.newId}${suffix}`;
    } else {
      id = id.replace(`builtin:project:${rekey.oldId}:`, `builtin:project:${rekey.newId}:`);
    }
    if (id === event.id && sourceId === event.sourceId) return event;
    migrated++;
    return { ...event, id, sourceId };
  });
  return { events: next, migrated, ambiguous: [...new Set(ambiguous)] };
}

/** Conservative rename evidence: only an old basename followed by a clear suffix delimiter is accepted. */
export function conservativeProjectBasenameAlias(oldPath: string, currentPath: string): boolean {
  const oldName = projectBasename(oldPath);
  const currentName = projectBasename(currentPath);
  if (!oldName || !currentName) return false;
  if (oldName === currentName) return true;
  if (!currentName.startsWith(oldName)) return false;
  return /^[（(【\[〈《·—\-]/.test(currentName.slice(oldName.length));
}

function legacyAliasRekey(rawPath: string, block: string, rekeys: ProjectIdentityRekey[]): ProjectIdentityRekey | undefined {
  for (const oldId of new Set(rekeys.map((item) => item.oldId))) {
    if (!new RegExp(`来源ID：\\s*(?:builtin:project:)?${escapeRegExp(oldId)}(?:[:\\s]|$)`).test(block)) continue;
    const groupRekeys = rekeys.filter((item) => item.oldId === oldId);
    const collisionPaths = [...new Set(groupRekeys.flatMap((item) => item.collisionPaths ?? [item.sourcePath]))];
    const candidates = collisionPaths.filter((path) => conservativeProjectBasenameAlias(rawPath, path));
    if (candidates.length !== 1) continue;
    return groupRekeys.find((item) => normalizeProjectSourcePath(item.sourcePath) === normalizeProjectSourcePath(candidates[0]));
  }
  return undefined;
}

function projectBasename(value: string): string {
  return normalizeProjectSourcePath(value).split("/").pop()?.replace(/\.md$/i, "").trim() ?? "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface ProjectIdentityRepairResult {
  rekeys: ProjectIdentityRekey[];
  migratedJourneyEvents: number;
  migratedCustomAchievements: number;
  copiedImageOverrides: number;
  copiedDisplayOverrides: number;
  ambiguous: string[];
}

const AUDIT_START = "<!-- sws:project-identity-ambiguity -->";
const AUDIT_END = "<!-- /sws:project-identity-ambiguity -->";

export function projectIdentityAuditMessages(content: string): string[] {
  const start = content.indexOf(AUDIT_START);
  const end = start >= 0 ? content.indexOf(AUDIT_END, start + AUDIT_START.length) : -1;
  if (start < 0 || end < 0) return [];
  return content.slice(start + AUDIT_START.length, end).split(/\r?\n/)
    .map((line) => line.replace(/^\s*-\s*/, "").trim()).filter(Boolean);
}

export async function repairDuplicateProjectIdentities(
  app: App,
  settings: Pick<SmartHomepageSettings, "journeyFilePath" | "achievementDefinitionPath">,
  projects: ProjectIdentityLike[],
  createId: () => string
): Promise<ProjectIdentityRepairResult> {
  const rekeys = buildProjectIdentityRepairPlan(projects, createId);
  if (!rekeys.length) return { rekeys: [], migratedJourneyEvents: 0, migratedCustomAchievements: 0, copiedImageOverrides: 0, copiedDisplayOverrides: 0, ambiguous: [] };
  for (const rekey of rekeys) {
    const project = projects.find((item) => normalizeProjectSourcePath(item.file.path) === rekey.sourcePath);
    if (!project || !(project.file instanceof TFile)) continue;
    await app.fileManager.processFrontMatter(project.file, (frontmatter) => { frontmatter["项目ID"] = rekey.newId; delete frontmatter.id; });
  }

  let migratedJourneyEvents = 0;
  const ambiguous: string[] = [];
  if (achievementMachineStoreAvailable(app)) {
    const result = rekeyProjectJourneyEvents(await readJourneyEvents(app, settings), rekeys);
    migratedJourneyEvents = result.migrated;
    ambiguous.push(...result.ambiguous);
    if (result.migrated) await replaceJourneyEventsInVault(app, result.events);
  } else {
    const journeyFile = app.vault.getAbstractFileByPath(normalizePath(settings.journeyFilePath));
    if (journeyFile instanceof TFile) await app.vault.process(journeyFile, (content) => {
      const result = rekeyProjectJourneyContent(content, rekeys);
      migratedJourneyEvents = result.migrated;
      ambiguous.push(...result.ambiguous);
      return result.content;
    });
  }

  let migratedCustomAchievements = 0;
  let copiedImageOverrides = 0;
  let copiedDisplayOverrides = 0;
  if (achievementMachineStoreAvailable(app)) {
    const sourceStore = await readAchievementMachineStore(app, settings);
    await updateAchievementMachineStore(app, settings, (store) => {
      store.definitions = store.definitions.map((definition) => {
        if (definition.kind === "honor" || !definition.condition || !definition.condition.type.startsWith("project-")) return definition;
        const condition = definition.condition;
        const rekey = rekeys.find((item) => normalizeProjectSourcePath(item.sourcePath) === normalizeProjectSourcePath(condition.sourcePath));
        if (rekey && (condition.sourceId === rekey.oldId || condition.sourceId.startsWith(`${rekey.oldId}::`))) {
          const sourceId = condition.sourceId === rekey.oldId
            ? rekey.newId
            : `${rekey.newId}${condition.sourceId.slice(rekey.oldId.length)}`;
          migratedCustomAchievements++;
          return { ...definition, condition: { ...condition, sourceId } };
        }
        if (rekeys.some((item) => condition.sourceId === item.oldId || condition.sourceId.startsWith(`${item.oldId}::`))) {
          ambiguous.push(`自定义成就“${definition.title}”只有重复项目 ID、没有可确认的来源路径，未迁移。`);
        }
        return definition;
      });
      for (const rekey of rekeys) {
        const oldRuntimeKey = `${rekey.oldId}::path:${encodeURIComponent(normalizeProjectSourcePath(rekey.sourcePath))}`;
        const image = sourceStore.imageOverrides[`project:${oldRuntimeKey}`] || sourceStore.imageOverrides[`project:${rekey.oldId}`];
        if (image) { store.imageOverrides[`project:${rekey.newId}`] = image; copiedImageOverrides++; }
        const display = sourceStore.projectDisplayOverrides[`project:${oldRuntimeKey}`] || sourceStore.projectDisplayOverrides[`project:${rekey.oldId}`];
        if (display) { store.projectDisplayOverrides[`project:${rekey.newId}`] = display; copiedDisplayOverrides++; }
        Object.entries(sourceStore.imageOverrides).filter(([id]) => id.startsWith(`builtin:project:${rekey.oldId}:`)).forEach(([id, imagePath]) => {
          store.imageOverrides[id.replace(`builtin:project:${rekey.oldId}:`, `builtin:project:${rekey.newId}:`)] = imagePath;
          copiedImageOverrides++;
        });
      }
      store.auditMessages = [...new Set([...store.auditMessages, ...ambiguous])];
    });
  } else {
    const achievementFile = app.vault.getAbstractFileByPath(normalizePath(settings.achievementDefinitionPath));
    if (achievementFile instanceof TFile) await app.vault.process(achievementFile, (source) => {
      let content = source;
      const definitions = parseCustomAchievements(source);
      for (const definition of definitions) {
        if (definition.kind === "honor" || !definition.condition) continue;
        const condition = definition.condition;
        if (!condition.type.startsWith("project-")) continue;
        const rekey = rekeys.find((item) => normalizeProjectSourcePath(item.sourcePath) === normalizeProjectSourcePath(condition.sourcePath));
        if (rekey && (condition.sourceId === rekey.oldId || condition.sourceId.startsWith(`${rekey.oldId}::`))) {
          const sourceId = condition.sourceId === rekey.oldId ? rekey.newId : `${rekey.newId}${condition.sourceId.slice(rekey.oldId.length)}`;
          content = upsertCustomAchievement(content, { ...definition, condition: { ...condition, sourceId } });
          migratedCustomAchievements++;
        } else if (rekeys.some((item) => condition.sourceId === item.oldId || condition.sourceId.startsWith(`${item.oldId}::`))) {
          ambiguous.push(`自定义成就“${definition.title}”只有重复项目 ID、没有可确认的来源路径，未迁移。`);
        }
      }
      const overrides = parseAchievementImageOverrides(source);
      const displayOverrides = parseProjectAchievementDisplayOverrides(source);
      for (const rekey of rekeys) {
        const oldRuntimeKey = `${rekey.oldId}::path:${encodeURIComponent(normalizeProjectSourcePath(rekey.sourcePath))}`;
        const image = overrides[`project:${oldRuntimeKey}`] || overrides[`project:${rekey.oldId}`];
        if (image) { content = upsertAchievementImageOverride(content, `project:${rekey.newId}`, image); copiedImageOverrides++; }
        const display = displayOverrides[`project:${oldRuntimeKey}`] || displayOverrides[`project:${rekey.oldId}`];
        if (display) { content = upsertProjectAchievementDisplayOverride(content, `project:${rekey.newId}`, display); copiedDisplayOverrides++; }
        Object.entries(overrides).filter(([id]) => id.startsWith(`builtin:project:${rekey.oldId}:`)).forEach(([id, imagePath]) => {
          content = upsertAchievementImageOverride(content, id.replace(`builtin:project:${rekey.oldId}:`, `builtin:project:${rekey.newId}:`), imagePath);
          copiedImageOverrides++;
        });
      }
      if (ambiguous.length) {
        const previous = projectIdentityAuditMessages(content);
        const messages = [...new Set([...previous, ...ambiguous])];
        const existingStart = content.indexOf(AUDIT_START);
        const existingEnd = existingStart >= 0 ? content.indexOf(AUDIT_END, existingStart + AUDIT_START.length) : -1;
        if (existingStart >= 0 && existingEnd >= 0) content = `${content.slice(0, existingStart)}${content.slice(existingEnd + AUDIT_END.length)}`.replace(/\n{3,}/g, "\n\n");
        content = `${content.trimEnd()}\n\n${AUDIT_START}\n${messages.map((message) => `- ${message}`).join("\n")}\n${AUDIT_END}\n`;
      }
      return content;
    });
  }
  return { rekeys, migratedJourneyEvents, migratedCustomAchievements, copiedImageOverrides, copiedDisplayOverrides, ambiguous: [...new Set(ambiguous)] };
}
