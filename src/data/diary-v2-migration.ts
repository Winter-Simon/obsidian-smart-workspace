import { trackVaultOperation } from "./vault-write-lifecycle";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { replaceLegacyMigrationSource } from "./legacy-migration-source";
import { App, TFile, normalizePath } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { findHeadingSection } from "../utils/markdown";
import { DIARY_V2_BACKUP_FOLDER, readDailySidecar, updateDailySidecar, type DailyProjectTodoRef, type DailyTodo } from "./daily-sidecar";
import { ensureTodayTodoStableIds, parseTodayTodosCore } from "./todo-parse";
import type { TodayTodo } from "./todo-types";

export interface DiaryV2MigrationResult {
  migrated: boolean;
  cleaned: boolean;
  backupPath?: string;
  retainedReason?: string;
}

/** Migrate one legacy Diary on demand. No Markdown cleanup precedes a verified sidecar write. */
export const migrateDiaryTodosForDate = trackVaultOperation('diary-v2-migration:migrateDiaryTodosForDate', async function migrateDiaryTodosForDate(app: App, settings: Pick<SmartHomepageSettings, "todoHeading">, file: TFile, date: string = file.basename): Promise<DiaryV2MigrationResult> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter))
    return { migrated: false, cleaned: false, retainedReason: 'fresh-todo-cutover' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid Diary date: ${date}`);
  const original = await app.vault.read(file);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter))
    return { migrated: false, cleaned: false, retainedReason: 'fresh-todo-cutover' };
  const section = findHeadingSection(original, settings.todoHeading);
  if (!section) return { migrated: false, cleaned: false };

  const backupPath = await backupDiary(app, date, original);
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const normalized = ensureTodayTodoStableIds(original, settings.todoHeading, file).content;
  const parsed = parseTodayTodosCore(normalized, settings.todoHeading, file);
  const lines = normalized.split(/\r?\n/);
  const dailyTodos = parsed.filter((todo) => todo.source !== "project").map((todo) => dailyTodoFromParsed(todo, lines));
  const projectTodoRefs = parsed.filter((todo) => todo.source === "project").map((todo) => ({
    projectPath: todo.sourcePath,
    scheduleDate: todo.scheduleDate || date,
    stableId: todo.stableId || ""
  } satisfies DailyProjectTodoRef));
  const sourceHash = hashSource(original);
  const existingSidecar = await readDailySidecar(app, date);
  const alreadyMigrated = existingSidecar?.diaryV2Migration?.sourceHash === sourceHash
    && dailyTodos.every((todo) => existingSidecar.dailyTodos.some((item) => item.id === todo.id))
    && projectTodoRefs.every((ref) => existingSidecar.projectTodoRefs.some((item) => JSON.stringify(item) === JSON.stringify(ref)));
  const sectionLines = lines.slice(section.startLine + 1, section.endLine);
  const covered = new Set(parsed.flatMap((todo) => Array.from({ length: todo.endLine - todo.line }, (_, offset) => todo.line + offset)));
  const hasUnparsedContent = sectionLines.some((line, offset) => {
    if (!line.trim()) return false;
    if (!covered.has(section.startLine + 1 + offset)) return true;
    return !/^(?:\s*-\s+\[[ xX]\]|\s+(?:-\s+)?(?:<small>)?(?:任务描述|提醒时间|任务来源|调度日期|草案调查ID)[:：])/.test(line);
  });

  if (!alreadyMigrated) await updateDailySidecar(app, date, file.path, (sidecar) => {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    for (const todo of dailyTodos) {
      const current = sidecar.dailyTodos.find((item) => item.id === todo.id);
      if (current) {
        if (JSON.stringify(current) !== JSON.stringify(todo)) throw new Error(`Daily Todo identity conflict: ${todo.id}`);
      } else sidecar.dailyTodos.push(todo);
    }
    for (const ref of projectTodoRefs) {
      if (!sidecar.projectTodoRefs.some((item) => JSON.stringify(item) === JSON.stringify(ref))) sidecar.projectTodoRefs.push(ref);
    }
    sidecar.diaryV2Migration = { migratedAt: new Date().toISOString(), backupPath, sourceHash };
  });
  const verified = await readDailySidecar(app, date);
  if (!verified || dailyTodos.some((todo) => {
      const persisted = verified.dailyTodos.find((item) => item.id === todo.id);
      return !persisted || (!alreadyMigrated && JSON.stringify(persisted) !== JSON.stringify(todo));
    })
    || projectTodoRefs.some((ref) => !verified.projectTodoRefs.some((item) => JSON.stringify(item) === JSON.stringify(ref)))) {
    throw new Error(`Diary V2 sidecar read-back verification failed: ${date}`);
  }

  // A Project projection still needs its Project owner resolver. Preserve it until
  // that path is connected; the sidecar never becomes a second Project Todo owner.
  if (projectTodoRefs.length || hasUnparsedContent) return {
    migrated: !alreadyMigrated, cleaned: false, backupPath,
    retainedReason: projectTodoRefs.length ? "project-reference" : "unparsed-content"
  };

  const cleaned = removeLegacyTodoSection(original, settings.todoHeading);
  await replaceLegacyMigrationSource(app, file, original, cleaned);
  return { migrated: !alreadyMigrated, cleaned: cleaned !== original, backupPath };
});

export function removeLegacyTodoSection(content: string, heading: string): string {
  const section = findHeadingSection(content, heading);
  if (!section) return content;
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  lines.splice(section.startLine, section.endLine - section.startLine);
  return lines.join(newline).replace(/(?:\r?\n){3,}/g, `${newline}${newline}`);
}

export function dailyTodoFromParsed(todo: TodayTodo, lines: string[]): DailyTodo {
  if (!todo.stableId) throw new Error(`Missing stable ID for legacy Todo: ${todo.text}`);
  return {
    id: todo.stableId,
    title: todo.text,
    completed: todo.completed,
    important: todo.important,
    description: todo.description,
    reminderAt: todo.reminderAt,
    quantity: todo.quantity,
    children: todo.children.map((child) => ({
      id: child.stableId || "", title: child.text, completed: child.completed,
      quantity: child.quantity, depth: child.depth
    })),
    dailyTaskId: todo.dailyTaskId,
    linkedProjectId: todo.linkedProjectId,
    estimatedMinutes: todo.estimatedMinutes,
    finance: todo.finance ?? null,
    source: todo.source === "daily-template" ? "daily-template" : "ordinary",
    legacyMarkdown: lines.slice(todo.line, todo.endLine).join("\n")
  };
}

async function backupDiary(app: App, date: string, source: string): Promise<string> {
  const folder = normalizePath(DIARY_V2_BACKUP_FOLDER);
  const parts = folder.split("/");
  let parent = "";
  for (const part of parts) {
    parent = parent ? `${parent}/${part}` : part;
    if (!await app.vault.adapter.exists(parent)) {
      assertLegacyTodoWriteAllowed(app.vault.adapter);
      try {
        await app.vault.adapter.mkdir(parent);
      } catch (error) {
        if (!await app.vault.adapter.exists(parent)) throw error;
      }
    }
  }
  const path = normalizePath(`${folder}/${date}-${hashSource(source)}.md`);
  if (!await app.vault.adapter.exists(path)) {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    await app.vault.adapter.write(path, source);
  }
  if (await app.vault.adapter.read(path) !== source) throw new Error(`Diary V2 backup verification failed: ${date}`);
  return path;
}

function hashSource(source: string): string {
  let hash = 2166136261;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
