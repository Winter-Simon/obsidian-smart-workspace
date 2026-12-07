import { DAILY_FILENAME, flashnoteEntry, flashnotePath } from "../settings/flashnote-rule";
import { trackVaultOperation, processLegacyTodoFile } from "./vault-write-lifecycle";
import { preserveLegacyTodoSections } from "./legacy-todo-sections";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled, legacyTodoRetiredForActiveView } from "./daily-todo-fence";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { addDays, diaryDatePath, formatDate, lastNDates, todayDateOnly, todayPath, parseDateOnly } from "../utils/date";
import { appendUnderHeading, countMeaningfulLines, extractSectionLines, findHeadingSection, parseTasks, type ParsedTask, setTaskCompletion } from "../utils/markdown";
import { ensureTodayTodoStableIds, parseTodayTodosCore, locateTodoTask } from "./todo-parse";
import { serializeTodoLine } from "./todo-line";
import type { SubTodoDetailsValue, TodoDetailsValue, TodoLocator, TodoQuantity, TodaySubTodo, TodayTodo } from "./todo-types";
import { expectedDailyTasksForDate, readDailyTaskTemplate, reconcileDailyTaskContent } from "./daily-tasks";
import { habitObligationSatisfied, loadHabitDefinitions, type HabitDefinition } from "./habits";
import { addTodoStableMarker, appendSubTodoAt, deleteTodoBlock, deleteTodoLine, replaceTodoBlockDetails, replaceTodoLineDetails, setTodoImportantMarker } from "./todo-edit";
import { insertUserCreatedTopLevelTodo, placeTopLevelTodo, reorderSiblingSubTodo, reorderTopLevelTodo, setTodoImportantAndReposition, type TodoMoveDirection, type TodoPlacement } from "./todo-reorder";
import { updateTodoLineQuantity } from "./todo-line";
import { ensureExistingOrCreate, replaceDiaryRecord, missingRequiredDiaryProperties } from "./diary-editor";
import { ensureVaultFolder } from "./ensure-vault-folder";
import { todoReminderIndexFor } from "./reminder-index";
import type { DailyOutcome, GuardRuleSnapshot } from "../feedback/types";
import { guardDayCompletion } from "../feedback/guard";
import { recordCharacterCount } from "./record-supervision";
import { calculateTodayProgress } from "../feedback/today-progress";
import { isJournalComplete } from "../feedback/streak";
import { buildTodayScoreItems } from "./today-score";
import { parseLockedOutcome, parseLockedStatisticsSnapshot, resolveHistoricalProgress } from "./statistics-history";
import { buildMinimalDiaryContent, isMinimalDiary, mergeMinimalDiaryRemainder } from "./calendar-note";
import { readDailySidecar, type DailyGapSnapshot } from "./daily-sidecar";
import { addDailyTodoInstance, dailyTodoFromDetails, dateFromDailyTodoFile, diaryPathForDailyTodo, mutateDailyTodoInstance, readDailyTodoInstances, removeDailyTodoInstance, updateDailyTodoDetails } from "./daily-todo-store";
import { dailyTodoFromParsed, migrateDiaryTodosForDate, removeLegacyTodoSection } from "./diary-v2-migration";
import { finishCompletionGroup, groupCompletionState, hasQuantityTargets, restoreCompletionGroup } from "./todo-completion";
import { keyEventDisplayTitle, parseKeyEvents, parseLegacyKeyEvents, writeKeyEvents, type KeyEventEdit, type KeyEvent } from "./key-events";
export { buildMinimalDiaryContent, isMinimalDiary, mergeMinimalDiaryRemainder } from "./calendar-note";
export type { TodoLocator, TodoQuantity, TodaySubTodo, TodayTodo };

export interface ProjectMetricUpdate {
  previous: number;
  current: number;
  total: number;
  unit: string;
}

export interface WeekStat {
  date: string;
  exists: boolean;
  flashnoteCount: number;
  reviewCount: number;
}

export interface ThoughtSection {
  title: string;
  preview: string[];
  content: string[];
  subtitles: string[];
  sourceHeading?: string;
}

export interface WeekDiaryDay {
  date: string;
  weekday: string;
  exists: boolean;
  /** A retained close snapshot can outlive its physical Diary source. */
  hasFrozenHistory?: boolean;
  file: TFile | null;
  record: string[];
  recordRaw: string;
  recordQualified: boolean;
  /** Derived from the current required-field/record/close policy. */
  journalComplete?: boolean;
  /** Frozen Streak facts may intentionally differ from later historical corrections. */
  streakProgress?: number;
  streakJournalComplete?: boolean;
  flashnotes: string[];
  thoughts: ThoughtSection[];
  thoughtRaw: string;
  keyEvents: KeyEvent[];
  todoCompletedCount: number;
  todoTotalCount: number;
  projectCompletedCount: number;
  projectTotalCount: number;
  closed: boolean;
  importantCompletedCount: number;
  importantTotalCount: number;
  lockedOutcome: DailyOutcome | null;
  lockedStatistics: boolean;
  guardRule: GuardRuleSnapshot | null;
  progress: number;
  grade: DailyOutcome["grade"] | null;
  habitCompletedCount: number;
  habitTotalCount: number;
  perfectClose: boolean;
  guardConfirmed: boolean;
  dayState?: "normal" | "leave";
  leaveNote?: string;
  gapSnapshot?: DailyGapSnapshot;
}

export interface TodoReminderTarget {
  key: string;
  file: TFile;
  line: number;
  text: string;
  reminderAt: string;
  description: string;
  reminderDate: Date;
}

export interface DailyTaskDateReconcileResult {
  file: TFile;
  addedIds: string[];
  missingTemplate: boolean;
}

export const ensureTodayDiary = trackVaultOperation('diary:ensureTodayDiary', async function ensureTodayDiary(app: App, settings: SmartHomepageSettings): Promise<TFile> {
  return ensureDailyNoteReady(app, settings, formatDate(new Date()));
});

export const ensureDiaryForDate = trackVaultOperation('diary:ensureDiaryForDate', async function ensureDiaryForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<TFile> {
  return ensureDailyNoteReady(app, settings, date);
});

/** Legacy compatibility only. New dated Todo creation writes DailySidecar. */
export const ensureMinimalDiaryForDate = trackVaultOperation('diary:ensureMinimalDiaryForDate', async function ensureMinimalDiaryForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<TFile> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const path = normalizePath(diaryDatePath(settings.diaryFolder, date));
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  const folder = path.split("/").slice(0, -1).join("/");
  await ensureVaultFolder(app, folder);
  return ensureExistingOrCreate(null, async () => {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    return app.vault.create(path, buildMinimalDiaryContent(date, settings.todoHeading));
  });
});

/**
 * Materialize the current diary template and routine tasks exactly once. A future
 * minimal note is upgraded without replacing its explicitly scheduled Todo tree.
 */
export const ensureDailyNoteReady = trackVaultOperation('diary:ensureDailyNoteReady', async function ensureDailyNoteReady(app: App, settings: SmartHomepageSettings, date: string): Promise<TFile> {
  const path = normalizePath(diaryDatePath(settings.diaryFolder, date));
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) {
    if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return existing;
    const migrated = await migrateDiaryTodosForDate(app, settings, existing, date);
    if (migrated.retainedReason) return existing;
    const current = await app.vault.read(existing);
    if (diarySealedForGeneration(current)) return existing;
    if (!isMinimalDiary(current)) {
      await reconcileDailyTasksInFile(app, settings, date, existing, current);
      return existing;
    }
    const full = await buildReadyDiaryContent(app, settings, date);
    if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return existing;
    await app.vault.process(existing, latest => {
      if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return latest;
      if (latest !== current) throw new Error(`Diary changed during minimal upgrade: ${existing.path}`);
      return mergeMinimalDiaryRemainder(full, latest, settings.todoHeading);
    });
    await reconcileDailyTasksInFile(app, settings, date, existing);
    return existing;
  }
  const folder = path.split("/").slice(0, -1).join("/");
  await ensureVaultFolder(app, folder);
  const created = await ensureExistingOrCreate(existing instanceof TFile ? existing : null, async () => {
    return app.vault.create(path, await buildReadyDiaryContent(app, settings, date));
  });
  await reconcileDailyTasksInFile(app, settings, date, created);
  return created;
});

async function buildReadyDiaryContent(app: App, settings: SmartHomepageSettings, date: string): Promise<string> {
  let template = "";
  const templateFile = settings.diaryTemplatePath ? app.vault.getAbstractFileByPath(normalizePath(settings.diaryTemplatePath)) : null;
  if (templateFile instanceof TFile) template = await app.vault.read(templateFile);
  if (!template.trim()) template = "";
  template = ensureDiaryDateMetadata(template, date);
  return removeLegacyTodoSection(template, settings.todoHeading);
}

/** Reconcile a date diary against active template IDs without mutating existing task blocks. */
export const reconcileDailyTasksForDate = trackVaultOperation('diary:reconcileDailyTasksForDate', async function reconcileDailyTasksForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<DailyTaskDateReconcileResult> {
  const path = normalizePath(diaryDatePath(settings.diaryFolder, date));
  const existing = app.vault.getAbstractFileByPath(path);
  const file = existing instanceof TFile ? existing : await ensureDailyNoteReady(app, settings, date);
  return reconcileDailyTasksInFile(app, settings, date, file);
});

export const reconcileTodayDailyTasks = trackVaultOperation('diary:reconcileTodayDailyTasks', async function reconcileTodayDailyTasks(app: App, settings: SmartHomepageSettings): Promise<DailyTaskDateReconcileResult> {
  return reconcileDailyTasksForDate(app, settings, formatDate(new Date()));
});

function diarySealedForGeneration(content: string): boolean {
  const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  if (!raw) return false;
  try { return String((parseYaml(raw) as Record<string, unknown>)?.["日终收卷"]).toLowerCase() === "true"; }
  catch { return true; } // Invalid frontmatter is a health-check issue, never a reason to inject new facts.
}

async function reconcileDailyTasksInFile(
  app: App,
  settings: SmartHomepageSettings,
  date: string,
  file: TFile,
  knownContent?: string
): Promise<DailyTaskDateReconcileResult> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter) || date < todayDateOnly()) return { file, addedIds: [], missingTemplate: false };
  const template = await readDailyTaskTemplate(app, settings, true);
  if (!template) return { file, addedIds: [], missingTemplate: true };
  const habits = await loadHabitDefinitions(app, settings);
  // Historical registrations are retired, irrespective of their former activation.
  const retiredIds = new Set(habits.definitions.map(habit => habit.taskId));
  const expected = expectedDailyTasksForDate(template.tasks, date, retiredIds);
  const addedIds: string[] = [];
  const initial = knownContent ?? await app.vault.read(file);
  if (diarySealedForGeneration(initial)) return { file, addedIds, missingTemplate: false };
  const existing = await readDailySidecar(app, date);
  const present = new Set(existing?.dailyTodos.map((todo) => todo.dailyTaskId).filter(Boolean) ?? []);
  for (const task of expected) {
    if (present.has(task.id)) continue;
    const path = diaryPathForDailyTodo(settings, date);
    const raw = `${settings.todoHeading}\n${task.raw}\n`;
    const normalized = ensureTodayTodoStableIds(raw, settings.todoHeading, { path }).content;
    const parsed = parseTodayTodosCore(normalized, settings.todoHeading, { path, basename: date });
    const todo = parsed[0];
    if (!todo) throw new Error(`Daily task occurrence could not be parsed: ${task.id}`);
    const item = dailyTodoFromParsed(todo, normalized.split(/\r?\n/));
    await addDailyTodoInstance(app, settings, date, item);
    present.add(task.id);
    addedIds.push(task.id);
  }
  return { file, addedIds, missingTemplate: false };
}

function ensureDiaryDateMetadata(content: string, date: string): string {
  if (!content.startsWith("---")) return `---\n日期: ${date}\n---\n\n${content}`;
  const end = content.indexOf("---", 3);
  if (end < 0) return content;
  const frontmatter = content.slice(3, end).replace(/^\s*\r?\n/, "");
  const cleaned = frontmatter
    .split(/\r?\n/)
    .filter((line) => !/^sws_daily_state\s*:/.test(line))
    .join("\n");
  const withDate = /^日期\s*:/m.test(cleaned) ? cleaned.replace(/^日期\s*:.*$/m, `日期: ${date}`) : `日期: ${date}\n${cleaned}`;
  return `---\n${withDate.replace(/\n+$/, "")}\n---${content.slice(end + 3)}`;
}

function extractTodoSectionBody(content: string, heading: string): string {
  const section = findHeadingSection(content, heading);
  if (!section) return "";
  return content.split(/\r?\n/).slice(section.startLine + 1, section.endLine).join("\n").trim();
}


export interface FlashnoteWriteResult {
  file: TFile;
  line: string;
  beforeCount: number;
  afterCount: number;
}

function readFlashnoteLines(content: string, headings: string[]): string[] {
  const indices = new Set<number>();
  for (const heading of headings) {
    const section = findHeadingSection(content, heading);
    if (section) for (let i = section.startLine + 1; i < section.endLine; i++) indices.add(i);
  }
  return content.split(/\r?\n/).filter((_, index) => indices.has(index));
}

export function countFlashnoteEntryInstances(content: string, heading: string, entry: string): number {
  const section = findHeadingSection(content, heading);
  if (!section || !entry) return 0;
  const body = content.split(/\r?\n/).slice(section.startLine + 1, section.endLine).join("\n");
  const normalizedEntry = entry.replace(/\r\n/g, "\n");
  let count = 0;
  let offset = 0;
  while (offset <= body.length - normalizedEntry.length) {
    const index = body.indexOf(normalizedEntry, offset);
    if (index < 0) break;
    const startsAtBoundary = index === 0 || body[index - 1] === "\n";
    const end = index + normalizedEntry.length;
    const endsAtBoundary = end === body.length || body[end] === "\n";
    if (startsAtBoundary && endsAtBoundary) count++;
    offset = index + Math.max(1, normalizedEntry.length);
  }
  return count;
}

/** Keep each new flashnote as one plain Markdown paragraph, separated by a blank line.
 * Existing diary entries are never rewritten or reordered. */
export function appendFlashnoteParagraph(content: string, heading: string, entry: string): string {
  const section = findHeadingSection(content, heading);
  if (!section) return appendUnderHeading(content, heading, `\n${entry}\n`);
  const lines = content.split(/\r?\n/);
  const before = lines[section.endLine - 1] ?? "";
  lines.splice(section.endLine, 0, ...(before.trim() ? [""] : []), entry, "");
  return lines.join("\n");
}


export const appendFlashnote = trackVaultOperation('diary:appendFlashnote', async function appendFlashnote(
  app: App,
  settings: SmartHomepageSettings,
  value: string,
  now: Date = new Date()
): Promise<FlashnoteWriteResult> {
  // Preserve the event's actual calendar date, including a queued external
  // capture replayed after midnight. Existing callers use the current time.
  const path = flashnotePath(settings, now);
  let file: TFile;
  if ((settings.flashnoteFilename ?? DAILY_FILENAME) === DAILY_FILENAME) {
    file = await ensureDiaryForDate(app, settings, formatDate(now));
  } else {
    const existing = app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) file = existing;
    else {
      await ensureVaultFolder(app, settings.diaryFolder);
      try { file = await app.vault.create(path, ""); }
      catch (error) {
        const concurrent = app.vault.getAbstractFileByPath(path);
        if (!(concurrent instanceof TFile)) throw error;
        file = concurrent;
      }
    }
  }
  const heading = settings.flashnoteHeadings[0] ?? "# 2 浮记";
  const line = flashnoteEntry(settings, value, now);
  let beforeCount = -1;
  await app.vault.process(file, (current) => {
    beforeCount = countFlashnoteEntryInstances(current, heading, line);
    return preserveLegacyTodoSections(app.vault.adapter, current, appendFlashnoteParagraph(current, heading, line), settings.todoHeading);
  });
  if (beforeCount < 0) throw new Error("浮记写入过程未执行");
  const persisted = await app.vault.read(file);
  const afterCount = countFlashnoteEntryInstances(persisted, heading, line);
  if (afterCount < beforeCount + 1) {
    throw new Error("浮记写后校验失败：目标日记中未确认本次新增");
  }
  return { file, line, beforeCount, afterCount };
});

export const appendTodo = trackVaultOperation('diary:appendTodo', async function appendTodo(app: App, settings: SmartHomepageSettings, value: string, stableId: string = createTodoStableId(), date: string = todayDateOnly()): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const title = value.trim();
  if (!title) return;
  await addDailyTodoInstance(app, settings, date, dailyTodoFromDetails(stableId, {
    title, description: "", quantity: null, reminderAt: "", important: false
  }));
});

/**
 * Create a fully-described one-time Todo without introducing a second store.
 * The Today quick field still uses appendTodo for a fast path; this helper is
 * used by the unified create modal when the user chooses additional fields.
 */
export const appendTodoDetails = trackVaultOperation('diary:appendTodoDetails', async function appendTodoDetails(
  app: App,
  settings: SmartHomepageSettings,
  value: TodoDetailsValue,
  date: string = todayDateOnly()
): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const title = value.title.trim();
  if (!title) throw new Error("标题不能为空。");
  await addDailyTodoInstance(app, settings, date, dailyTodoFromDetails(createTodoStableId(), value));
});

/** Append human text to today's canonical Record section. The caller owns closed-day policy. */
export const appendTodayRecord = trackVaultOperation('diary:appendTodayRecord', async function appendTodayRecord(app: App, settings: SmartHomepageSettings, value: string): Promise<void> {
  const captured = value.trim();
  if (!captured) throw new Error("实录内容为空，未写入");
  const file = await ensureTodayDiary(app, settings);
  await app.vault.process(file, (content) => {
    if (diarySealedForGeneration(content)) throw new Error("今日已收卷，实录暂不可写");
    return preserveLegacyTodoSections(app.vault.adapter, content, appendUnderHeading(content, settings.recordHeadings[0] ?? "# 1 实录", captured), settings.todoHeading);
  });
});

export interface ProjectTodoQuota {
  kind: "input" | "output";
  label: string;
  total: number;
  unit: string;
}

export const appendProjectTodo = trackVaultOperation('diary:appendProjectTodo', async function appendProjectTodo(
  app: App,
  settings: SmartHomepageSettings,
  project: TFile,
  date: string,
  quotas: ProjectTodoQuota[]
): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const file = await ensureTodayDiary(app, settings);
  await processLegacyTodoFile(app,file, (content) => {
    const section = findHeadingSection(content, settings.todoHeading);
    const scoped = section ? content.split(/\r?\n/).slice(section.startLine + 1, section.endLine).join("\n") : "";
    const sourceMarker = `任务来源：[[${project.path}`;
    if (scoped.includes(sourceMarker) && scoped.includes(`调度日期：${date}`)) return content;
    const lines = [
      `- [ ] ${project.basename}`,
      `    - 任务来源：[[${project.path}|${project.basename}]]`,
      `    - 调度日期：${date}`,
      ...quotas.map((quota) => `    - [ ] ${quota.kind === "input" ? "输入" : "输出"} · ${quota.label}:0/${formatQuantityNumber(quota.total)}${quota.unit}`)
    ];
    return appendUnderHeading(content, settings.todoHeading, lines.join("\n"));
  });
});

export const loadTodayTodos = trackVaultOperation('diary:loadTodayTodos', async function loadTodayTodos(app: App, settings: SmartHomepageSettings): Promise<TodayTodo[]> {
  if (legacyTodoRetiredForActiveView(app.vault.adapter)) return [];
  await ensureTodayDiary(app, settings);
  return loadTodosForDate(app, settings, formatDate(new Date()));
});

export const loadTodosForDate = trackVaultOperation('diary:loadTodosForDate', async function loadTodosForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<TodayTodo[]> {
  if (legacyTodoRetiredForActiveView(app.vault.adapter)) return [];
  const path = normalizePath(diaryDatePath(settings.diaryFolder, date));
  const file = app.vault.getAbstractFileByPath(path);
  if (file instanceof TFile) await migrateDiaryTodosForDate(app, settings, file, date);
  return readTodosForDate(app, settings, date);
});

/** Read a date's todos without repairing IDs or writing to the Vault. */
export async function readTodosForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<TodayTodo[]> {
  if (legacyTodoRetiredForActiveView(app.vault.adapter)) return [];
  const path = normalizePath(diaryDatePath(settings.diaryFolder, date));
  const file = app.vault.getAbstractFileByPath(path);
  const sidecarTodos = await readDailyTodoInstances(app, settings, date);
  if (!(file instanceof TFile)) return sidecarTodos;
  const content = await app.vault.read(file);
  if (!findHeadingSection(content, settings.todoHeading)) return sidecarTodos;
  const legacy = parseTodayTodos(content, settings.todoHeading, file);
  const sidecarIds = new Set(sidecarTodos.map((todo) => todo.stableId));
  return [...sidecarTodos, ...legacy.filter((todo) => todo.source === "project" || !sidecarIds.has(todo.stableId))];
}

export const setProjectTodoMetricActual = trackVaultOperation('diary:setProjectTodoMetricActual', async function setProjectTodoMetricActual(
  app: App,
  settings: SmartHomepageSettings,
  todo: Pick<TodayTodo, "file" | "sourcePath" | "scheduleDate">,
  kind: "input" | "output",
  requested: number
): Promise<ProjectMetricUpdate> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  let result: ProjectMetricUpdate | null = null;
  await processLegacyTodoFile(app,todo.file, (content) => {
    const parsedTodos = parseTodayTodos(content, settings.todoHeading, todo.file);
    const currentTodo = parsedTodos.find((item) => item.sourcePath === todo.sourcePath && item.scheduleDate === todo.scheduleDate);
    if (!currentTodo) return content;
    const prefix = kind === "input" ? "输入 ·" : "输出 ·";
    const metric = currentTodo.children.find((child) => child.text.startsWith(prefix) && child.quantity);
    if (!metric?.quantity) return content;
    const decimal = /^(h|hr|hour|小时|时|分钟|min|km|公里|千米|公斤|kg)$/i.test(metric.quantity.unit);
    const safeCurrent = Math.max(0, decimal ? Number(requested.toFixed(1)) : Math.round(requested));
    const lines = content.split(/\r?\n/);
    lines[metric.line] = updateTodoLineQuantity(
      lines[metric.line],
      safeCurrent,
      metric.quantity.total,
      metric.stableId || `auto-${Date.now().toString(36)}-${metric.line}`
    );
    syncAncestorTaskCompletion(lines, metric.line);
    result = {
      previous: metric.quantity.current,
      current: safeCurrent,
      total: metric.quantity.total,
      unit: metric.quantity.unit
    };
    return lines.join("\n");
  });
  if (!result) throw new Error("未找到对应的今日项目指标");
  return result;
});

export const setTodayTodoCompleted = trackVaultOperation('diary:setTodayTodoCompleted', async function setTodayTodoCompleted(app: App, settings: SmartHomepageSettings, todo: TodayTodo, completed: boolean): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") {
    await mutateDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!, (current) => {
      const now = new Date().toISOString();
      if (current.children.length) {
        if (completed) {
          if (groupCompletionState(current.children) === "complete") return;
          current.bulkCompletionUndo = finishCompletionGroup(current.children, now);
        } else if (current.bulkCompletionUndo) {
          restoreCompletionGroup(current.children, current.bulkCompletionUndo);
          delete current.bulkCompletionUndo;
        } else if (!hasQuantityTargets(current.children)) {
          for (const child of current.children) { child.completed = false; delete child.completedAt; }
        } else {
          throw new Error("数量记录没有可撤销的整组快照，请逐项调整，避免丢失已完成数量。");
        }
        current.completed = groupCompletionState(current.children) === "complete";
        current.completedAt = current.completed ? now : undefined;
        return;
      }
      current.completed = completed;
      current.completedAt = completed ? now : undefined;
    });
    return;
  }
  if (todo.children?.length && hasQuantityTargets(todo.children))
    throw new Error("旧版数量子任务需先迁移到每日待办，才能安全执行整组完成。");
  await processLegacyTodoFile(app,todo.file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, todo.file), { id: todo.stableId, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!target || !("endLine" in target)) throw new Error("待办已变化，完成状态未写入，请刷新后重试。");
    const lines = setTaskCompletion(content, target.line, completed).split(/\r?\n/);
    // Legacy Markdown tasks without quantities must not leave a checked parent
    // above unfinished children. Complete the group in the same Vault.process.
    for (const child of target.children) {
      if (child.line >= 0 && child.line < lines.length) lines[child.line] = setTaskLineCompletion(lines[child.line], completed);
    }
    lines[target.line] = addTodoStableMarker(lines[target.line], target.stableId || `auto-${Date.now().toString(36)}-${target.line}`);
    return lines.join("\n");
  });
});

export const setTodayTodoImportant = trackVaultOperation('diary:setTodayTodoImportant', async function setTodayTodoImportant(app: App, settings: SmartHomepageSettings, todo: TodayTodo, important: boolean): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") {
    await mutateDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!, (current, list) => {
      current.important = important; // Keep the original index and stable ID.
    });
    return;
  }
  const migrationId = todo.stableId || createTodoStableId();
  await processLegacyTodoFile(app,todo.file, (content) => {
    const currentTodos = parseTodayTodos(content, settings.todoHeading, todo.file);
    const target = locateTodoTask(currentTodos, {
      id: todo.stableId,
      filePath: todo.file.path,
      taskText: todo.text,
      depth: 0,
      lineHint: todo.line
    });
    if (!target || !("endLine" in target)) throw new Error("待办已变化，重要状态未保存，请刷新后重试。");
    const lines = content.split(/\r?\n/);
    lines[target.line] = addTodoStableMarker(lines[target.line], target.stableId || migrationId);
    return setTodoImportantAndReposition(lines.join("\n"), settings.todoHeading, target.stableId || migrationId, important);
  });
});

export const reorderTodayTodo = trackVaultOperation('diary:reorderTodayTodo', async function reorderTodayTodo(app: App, settings: SmartHomepageSettings, todo: TodayTodo, direction: TodoMoveDirection): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (!todo.stableId) throw new Error("缺少待办稳定 ID，无法排序。");
  if (todo.storage === "daily-sidecar") {
    await mutateDailyTodoInstance(app, settings, todo.file.basename, todo.stableId, (current, list) => {
      const index = list.indexOf(current);
      const target = index + (direction === "up" ? -1 : 1);
      if (target < 0 || target >= list.length) return;
      list.splice(index, 1);
      list.splice(target, 0, current);
    });
    return;
  }
  const stableId = todo.stableId;
  await processLegacyTodoFile(app,todo.file, (content) => reorderTopLevelTodo(content, settings.todoHeading, stableId, direction));
});

export const placeTodayTodo = trackVaultOperation('diary:placeTodayTodo', async function placeTodayTodo(app: App, settings: SmartHomepageSettings, moving: TodayTodo, target: TodayTodo, placement: TodoPlacement): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (!moving.stableId || !target.stableId) throw new Error("缺少待办稳定 ID，无法排序。");
  if (moving.file.path !== target.file.path) throw new Error("只能在同一日期内重排待办。");
  if (moving.storage === "daily-sidecar" || target.storage === "daily-sidecar") {
    if (moving.storage !== "daily-sidecar" || target.storage !== "daily-sidecar") throw new Error("不同存储来源的待办不能直接排序。");
    await mutateDailyTodoInstance(app, settings, moving.file.basename, moving.stableId, (current, list) => {
      const destination = list.find((item) => item.id === target.stableId);
      if (!destination) throw new Error("目标待办已不存在。");
      list.splice(list.indexOf(current), 1);
      const index = list.indexOf(destination);
      list.splice(index + (placement === "after" ? 1 : 0), 0, current);
    });
    return;
  }
  await processLegacyTodoFile(app,moving.file, (content) => placeTopLevelTodo(content, settings.todoHeading, moving.stableId!, target.stableId!, placement));
});

export const reorderTodaySubTodo = trackVaultOperation('diary:reorderTodaySubTodo', async function reorderTodaySubTodo(app: App, settings: SmartHomepageSettings, file: TFile, todo: TodaySubTodo, direction: TodoMoveDirection, ownerId?: string): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const sidecarOwner = ownerId && todo.stableId ? { date: file.basename, ownerId } :
    await findDailyTodoChildOwner(app, settings, file, todo.stableId);
  if (sidecarOwner) {
    await mutateDailyTodoInstance(app, settings, sidecarOwner.date, sidecarOwner.ownerId, (current) => {
      const index = current.children.findIndex((child) => child.id === todo.stableId);
      const next = index + (direction === "up" ? -1 : 1);
      if (next < 0 || next >= current.children.length || current.children[next].depth !== current.children[index].depth) return;
      const child = current.children.splice(index, 1)[0];
      current.children.splice(next, 0, child);
    });
    return;
  }
  await processLegacyTodoFile(app,file, (content) => reorderSiblingSubTodo(content, todo.line, direction));
});

export const deleteTodayTodo = trackVaultOperation('diary:deleteTodayTodo', async function deleteTodayTodo(app: App, settings: SmartHomepageSettings, todo: TodayTodo): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") return removeDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!);
  await processLegacyTodoFile(app,todo.file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, todo.file), { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!target || !("endLine" in target)) throw new Error("待办已变化，删除未执行，请刷新后重试。");
    return deleteTodoBlock(content, target.line, target.endLine);
  });
});

export const updateTodayTodoDetails = trackVaultOperation('diary:updateTodayTodoDetails', async function updateTodayTodoDetails(app: App, settings: SmartHomepageSettings, todo: TodayTodo, value: TodoDetailsValue): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") {
    await mutateDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!, (current) => updateDailyTodoDetails(current, value));
    return;
  }
  const migrationId = todo.stableId || createTodoStableId();
  const transactionValue: TodoDetailsValue = value.children ? {
    ...value,
    children: value.children.map((child) => ({ ...child, stableId: child.stableId || createTodoStableId(), quantity: child.quantity ? { ...child.quantity } : null }))
  } : value;
  await processLegacyTodoFile(app,todo.file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, todo.file), { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!target || !("endLine" in target)) throw new Error("待办已变化，编辑未保存，请刷新后重试。");
    const stableId = target.stableId || migrationId;
    const updated = replaceTodoBlockDetails(content, target.line, transactionValue, stableId);
    return todo.important === transactionValue.important
      ? updated
      : setTodoImportantAndReposition(updated, settings.todoHeading, stableId, transactionValue.important);
  });
});

export const updateTodaySubTodoDetails = trackVaultOperation('diary:updateTodaySubTodoDetails', async function updateTodaySubTodoDetails(app: App, settings: SmartHomepageSettings, file: TFile, parentText: string, todo: TodaySubTodo, value: SubTodoDetailsValue, ownerId?: string): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const sidecarOwner = ownerId && todo.stableId ? { date: file.basename, ownerId } :
    await findDailyTodoChildOwner(app, settings, file, todo.stableId);
  if (sidecarOwner) {
    await mutateDailyTodoInstance(app, settings, sidecarOwner.date, sidecarOwner.ownerId, (current) => {
      const child = current.children.find((item) => item.id === todo.stableId);
      if (!child) throw new Error("子待办已不存在。");
      child.title = value.title.trim();
      child.quantity = value.quantity ? { ...value.quantity } : null;
    });
    return;
  }
  const migrationId = todo.stableId || createTodoStableId();
  await processLegacyTodoFile(app,file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, file), { id: todo.stableId, filePath: file.path, taskText: todo.text, depth: todo.depth, parentText, lineHint: todo.line });
    if (!target) throw new Error("子待办已变化，修改未写入，请刷新后重试。");
    const lines = content.split(/\r?\n/);
    lines[target.line] = replaceTodoLineDetails(lines[target.line], value, target.stableId || migrationId);
    syncAncestorTaskCompletion(lines, target.line);
    return lines.join("\n");
  });
});

export const deleteTodaySubTodo = trackVaultOperation('diary:deleteTodaySubTodo', async function deleteTodaySubTodo(app: App, settings: SmartHomepageSettings, file: TFile, parentText: string, todo: TodaySubTodo): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const sidecarOwner = await findDailyTodoChildOwner(app, settings, file, todo.stableId);
  if (sidecarOwner) {
    await mutateDailyTodoInstance(app, settings, sidecarOwner.date, sidecarOwner.ownerId, (current) => {
      const index = current.children.findIndex((item) => item.id === todo.stableId);
      if (index < 0) throw new Error("子待办已不存在。");
      current.children.splice(index, 1);
    });
    return;
  }
  await processLegacyTodoFile(app,file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, file), { id: todo.stableId, filePath: file.path, taskText: todo.text, depth: todo.depth, parentText, lineHint: todo.line });
    if (!target) throw new Error("子待办已变化，删除未执行，请刷新后重试。");
    return deleteTodoLine(content, target.line);
  });
});

export const setTodayTodoReminder = trackVaultOperation('diary:setTodayTodoReminder', async function setTodayTodoReminder(app: App, settings: SmartHomepageSettings, todo: TodayTodo, reminderAt: string | null): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") {
    await mutateDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!, (current) => { current.reminderAt = reminderAt?.trim() ?? ""; });
    return;
  }
  const migrationId = todo.stableId || createTodoStableId();
  await processLegacyTodoFile(app,todo.file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, todo.file), { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!target || !("endLine" in target)) return content;
    const lines = content.split(/\r?\n/);
    lines[target.line] = addTodoStableMarker(lines[target.line], target.stableId || migrationId);
    const reminderLine = findTodoMetaLine(lines, target.line, "提醒时间");
    if (reminderLine !== null) {
      if (reminderAt) lines[reminderLine] = `    - 提醒时间：${reminderAt}`;
      else lines.splice(reminderLine, 1);
    } else if (reminderAt) {
      lines.splice(findTodoBlockEnd(lines, target.line), 0, `    - 提醒时间：${reminderAt}`);
    }
    return lines.join("\n");
  });
});

export const appendTodaySubTodo = trackVaultOperation('diary:appendTodaySubTodo', async function appendTodaySubTodo(app: App, settings: SmartHomepageSettings, todo: TodayTodo, value: SubTodoDetailsValue): Promise<TodaySubTodo | null> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  if (todo.storage === "daily-sidecar") {
    const id = createTodoStableId();
    await mutateDailyTodoInstance(app, settings, todo.file.basename, todo.stableId!, (current) => {
      current.children.push({ id, title: value.title.trim(), completed: false, quantity: value.quantity ? { ...value.quantity } : null, depth: 1 });
    });
    // Verified Sidecar write has completed; return the new child identity without a second Vault scan.
    return { stableId: id, text: value.title.trim(), completed: false,
      line: todo.children.length, parentLine: todo.line, depth: 1, quantity: value.quantity ?? null };
  }
  await processLegacyTodoFile(app,todo.file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, todo.file), { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, lineHint: todo.line });
    if (!target || !("endLine" in target)) throw new Error("父待办已变化，子待办未写入，请刷新后重试。");
    return appendSubTodoAt(content, target.endLine, value, createTodoStableId());
  });
  return null;
});

export function createTodoStableId(): string {
  return `todo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const setTodaySubTodoCompleted = trackVaultOperation('diary:setTodaySubTodoCompleted', async function setTodaySubTodoCompleted(app: App, settings: SmartHomepageSettings, todo: TodaySubTodo & { file: TFile }, completed: boolean, ownerId?: string): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const sidecarOwner = ownerId && todo.stableId ? { date: todo.file.basename, ownerId } :
    await findDailyTodoChildOwner(app, settings, todo.file, todo.stableId);
  if (sidecarOwner) {
    await mutateDailyTodoInstance(app, settings, sidecarOwner.date, sidecarOwner.ownerId, (current) => {
      const child = current.children.find((item) => item.id === todo.stableId);
      if (!child) throw new Error("子待办已不存在。");
      child.completed = completed;
      child.completedAt = completed ? new Date().toISOString() : undefined;
      delete current.bulkCompletionUndo;
      current.completed = groupCompletionState(current.children) === "complete";
      current.completedAt = current.completed ? new Date().toISOString() : undefined;
    });
    return;
  }
  await processLegacyTodoFile(app,todo.file, (content) => {
    const target = locateTodoTask(parseTodayTodos(content, settings.todoHeading, todo.file), { id: todo.stableId, taskText: todo.text, depth: todo.depth, parentText: undefined, lineHint: todo.line });
    if (!target || !("parentLine" in target)) throw new Error("子待办已变化，完成状态未写入，请刷新后重试。");
    const lines = setTaskCompletion(content, target.line, completed).split(/\r?\n/);
    syncAncestorTaskCompletion(lines, target.line);
    lines[target.line] = addTodoStableMarker(lines[target.line], target.stableId || `auto-${Date.now().toString(36)}-${target.line}`);
    return lines.join("\n");
  });
});

export const setTodayTodoQuantity = trackVaultOperation('diary:setTodayTodoQuantity', async function setTodayTodoQuantity(app: App, settings: SmartHomepageSettings, file: TFile, locator: TodoLocator, current: number, total: number): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const date = dateFromDailyTodoFile(file, settings);
  const sidecar = date ? await readDailySidecar(app, date) : null;
  const owner = sidecar?.dailyTodos.find((item) => item.id === locator.id || item.children.some((child) => child.id === locator.id));
  if (date && owner) {
    await mutateDailyTodoInstance(app, settings, date, owner.id, (latest) => {
      const target = latest.id === locator.id ? latest : latest.children.find((child) => child.id === locator.id);
      if (!target) throw new Error("数量待办已不存在。");
      target.quantity = { current: Math.max(0, current), total: Math.max(0, total), unit: target.quantity?.unit ?? "" };
      target.completed = total > 0 && current >= total;
      target.completedAt = target.completed ? new Date().toISOString() : undefined;
      if (target !== latest && latest.children.length) {
        delete latest.bulkCompletionUndo;
        latest.completed = groupCompletionState(latest.children) === "complete";
        latest.completedAt = latest.completed ? new Date().toISOString() : undefined;
      }
    });
    return;
  }
  await processLegacyTodoFile(app,file, (content) => {
    const parsed = parseTodayTodos(content, settings.todoHeading, file);
    const target = locateTodoTask(parsed, locator);
    if (!target) return content; // 找不到任务，绝不向任意行写入
    const lines = content.split(/\r?\n/);
    const safeCurrent = Math.max(0, current);
    const safeTotal = Math.max(0, total);
    lines[target.line] = updateTodoLineQuantity(
      lines[target.line],
      safeCurrent,
      safeTotal,
      target.stableId || `auto-${Date.now().toString(36)}-${target.line}`
    );
    syncAncestorTaskCompletion(lines, target.line);
    return lines.join("\n");
  });
});

async function findDailyTodoChildOwner(app: App, settings: SmartHomepageSettings, file: TFile, childId?: string): Promise<{ date: string; ownerId: string } | null> {
  const date = dateFromDailyTodoFile(file, settings);
  if (!date || !childId) return null;
  const sidecar = await readDailySidecar(app, date);
  const owner = sidecar?.dailyTodos.find((item) => item.children.some((child) => child.id === childId));
  return owner ? { date, ownerId: owner.id } : null;
}

/**
 * 在最新解析结果中按 locator 定位真正的任务行。
 * 行号只是 hint：文件变化后旧 line 可能已指向任务描述或其他行，必须按任务身份重找。
 */
export { locateTodoTask };

export async function loadWeekStats(app: App, settings: SmartHomepageSettings): Promise<WeekStat[]> {
  const dates = lastNDates(7);
  const reviewFiles = app.vault
    .getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${settings.reviewFolder}/`));

  return await Promise.all(dates.map(async (date) => {
    const dateText = formatDate(date);
    const diary = app.vault.getAbstractFileByPath(normalizePath(diaryDatePath(settings.diaryFolder, dateText)));
    let flashnoteCount = 0;

    if (diary instanceof TFile) {
      const content = await app.vault.cachedRead(diary);
      flashnoteCount = countMeaningfulLines(readFlashnoteLines(content, settings.flashnoteHeadings));
    }

    const reviewCount = reviewFiles.filter((file) => {
      const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
      if (!frontmatter || String(frontmatter["类型"] ?? "") !== "审议") return false;
      const raw = String(frontmatter["日期"] ?? "");
      return raw.startsWith(dateText);
    }).length;

    return {
      date: dateText,
      exists: diary instanceof TFile,
      flashnoteCount,
      reviewCount
    };
  }));
}

export async function loadWeekDiaryOverview(app: App, settings: SmartHomepageSettings): Promise<WeekDiaryDay[]> {
  return loadDiaryOverviewDates(app, settings, lastNDates(7));
}

/**
 * 加载任意长度的日记概览窗口。
 * 保持调度收卷数据的既有读取边界；周览翻页时按天数 + 结束日取窗口。
 */
export interface DiaryOverviewLoadOptions {
  recomputeClosedDate?: string;
}

export async function loadDiaryOverviewWindow(app: App, settings: SmartHomepageSettings, days: number, endDate = new Date(), habitDefinitions?: HabitDefinition[], options: DiaryOverviewLoadOptions = {}): Promise<WeekDiaryDay[]> {
  return loadDiaryOverviewDates(app, settings, lastNDates(days, endDate), habitDefinitions, options);
}

export async function loadMonthDiaryOverview(app: App, settings: SmartHomepageSettings, anchor = new Date(), habitDefinitions?: HabitDefinition[]): Promise<WeekDiaryDay[]> {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const count = monthDayCount(anchor);
  const dates = Array.from({ length: count }, (_, index) => new Date(year, month, index + 1));
  return loadDiaryOverviewDates(app, settings, dates, habitDefinitions);
}

export function monthDayCount(anchor: Date): number {
  return new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
}

export async function loadDiaryOverviewDate(app: App, settings: SmartHomepageSettings, date: Date): Promise<WeekDiaryDay> {
  return (await loadDiaryOverviewDates(app, settings, [date]))[0];
}

async function loadDiaryOverviewDates(app: App, settings: SmartHomepageSettings, dates: Date[], prefetchedHabitDefinitions?: HabitDefinition[], options: DiaryOverviewLoadOptions = {}): Promise<WeekDiaryDay[]> {
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const habitDefinitions = prefetchedHabitDefinitions ?? (await loadHabitDefinitions(app, settings)).definitions;

  return await Promise.all(dates.map(async (date) => {
    const dateText = formatDate(date);
    const activeDay = dateText >= todayDateOnly();
    const diary = app.vault.getAbstractFileByPath(normalizePath(diaryDatePath(settings.diaryFolder, dateText)));
    const sidecar = await readDailySidecar(app, dateText);
    const sidecarTodos = await readDailyTodoInstances(app, settings, dateText);
    const closeSnapshot = sidecar?.closeSnapshot;
    const recomputeClosedFacts = options.recomputeClosedDate === dateText;
    const lockedSnapshot = recomputeClosedFacts ? undefined : closeSnapshot;

    if (!(diary instanceof TFile)) {
      return {
        date: dateText,
        weekday: weekdays[date.getDay()],
        exists: false,
        hasFrozenHistory: Boolean(lockedSnapshot),
        file: null,
        record: [],
        recordRaw: "",
        recordQualified: false,
        journalComplete: sidecar?.streakCredit?.journalComplete ?? false,
        flashnotes: [],
        thoughts: [],
        thoughtRaw: "",
        keyEvents: [],
        todoCompletedCount: lockedSnapshot?.statistics.todoCompleted ?? countTodoTasks(sidecarTodos).completed,
        todoTotalCount: lockedSnapshot?.statistics.todoTotal ?? countTodoTasks(sidecarTodos).total,
        projectCompletedCount: lockedSnapshot?.statistics.projectCompleted ?? 0,
        projectTotalCount: lockedSnapshot?.statistics.projectTotal ?? 0,
        closed: Boolean(closeSnapshot),
        importantCompletedCount: lockedSnapshot?.statistics.importantCompleted ?? sidecarTodos.filter((todo) => todo.important && todo.completed).length,
        importantTotalCount: lockedSnapshot?.statistics.importantTotal ?? sidecarTodos.filter((todo) => todo.important).length,
        lockedOutcome: lockedSnapshot?.outcome ?? null,
        lockedStatistics: Boolean(lockedSnapshot?.statistics),
        guardRule: closeSnapshot?.guard.rule ?? null,
        progress: lockedSnapshot?.todayProgress.value ?? deriveHistoricalProgress(sidecarTodos, settings, dateText, habitDefinitions, activeDay && !closeSnapshot),
        streakProgress: sidecar?.streakCredit?.progress ?? lockedSnapshot?.todayProgress.value,
        streakJournalComplete: sidecar?.streakCredit?.journalComplete,
        grade: lockedSnapshot?.outcome.grade ?? null,
        habitCompletedCount: lockedSnapshot?.statistics.habitCompleted ?? (activeDay ? 0 : sidecarTodos.filter((todo) => todo.dailyTaskId && todo.completed).length),
        habitTotalCount: lockedSnapshot?.statistics.habitTotal ?? (activeDay ? 0 : sidecarTodos.filter((todo) => todo.dailyTaskId).length),
        perfectClose: lockedSnapshot?.perfectClose ?? false,
        guardConfirmed: lockedSnapshot?.guard.confirmed ?? false,
        dayState: "normal",
        leaveNote: ""
        ,gapSnapshot: sidecar?.gapSnapshot
      };
    }

    const content = await app.vault.read(diary);
    const legacyTodos = findHeadingSection(content, settings.todoHeading) ? parseTodayTodos(content, settings.todoHeading, diary) : [];
    const sidecarIds = new Set(sidecarTodos.map((todo) => todo.stableId));
    const todayTodos = [...sidecarTodos, ...legacyTodos.filter((todo) => todo.source === "project" || !sidecarIds.has(todo.stableId))];
    const todoTasks = countTodoTasks(todayTodos);
    const projectTodos = todayTodos.filter((todo) => todo.sourcePath && todo.scheduleDate === dateText);

    const recordLines = extractSectionLines(content, settings.recordHeadings);
    const thoughtLines = extractSectionLines(content, settings.thoughtHeadings);
    const keyEvents = parseKeyEvents(content);
    const rawFrontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
    let parsedFrontmatter: Record<string, unknown> = {};
    try { parsedFrontmatter = rawFrontmatter ? (parseYaml(rawFrontmatter) as Record<string, unknown>) ?? {} : {}; } catch { parsedFrontmatter = {}; }
    const frontmatter = { ...(app.metadataCache.getFileCache(diary)?.frontmatter as Record<string, unknown> | undefined), ...parsedFrontmatter };
    const dayState = String(frontmatter["日状态"] ?? "正常").trim() === "请假" ? "leave" : "normal";
    const leaveNote = String(frontmatter["请假说明"] ?? "").trim();
    const lockedOutcome = recomputeClosedFacts ? null : (lockedSnapshot?.outcome ?? parseLockedOutcome(frontmatter, dateText));
    const lockedStatistics = recomputeClosedFacts ? null : (lockedSnapshot?.statistics ?? parseLockedStatisticsSnapshot(frontmatter));
    const habitTodos = todayTodos.filter((todo) => Boolean(todo.dailyTaskId));
    const guardRule = closeSnapshot?.guard.rule ?? (activeDay ? null : parseGuardRule(frontmatter)) ?? {
      requireRecord: settings.guardRequireRecord,
      requireClose: settings.guardRequireClose,
      requireCoreHabit: false,
      requireFinanceReconcile: false,
      coreHabitId: ""
    };
    const selectedCoreHabit = guardRule.coreHabitId
      ? habitTodos.find((todo) => todo.dailyTaskId === guardRule.coreHabitId)
      : null;
    const guardConfirmed = guardDayCompletion({
      date: dateText,
      recordComplete: recordCharacterCount(content, settings.recordHeadings) >= 20,
      closed: Boolean(closeSnapshot) || isTruthy(frontmatter["日终收卷"]),
      coreHabitComplete: habitObligationSatisfied(habitDefinitions.find((habit) => habit.taskId === guardRule.coreHabitId), dateText, selectedCoreHabit?.completed === true),
      financeReconciled: true,
      rule: guardRule
    }).confirmed;
    const journalComplete = isJournalComplete({
      missingRequiredProperties: missingRequiredDiaryProperties(frontmatter),
      recordComplete: recordCharacterCount(content, settings.recordHeadings) >= 20,
      recordWritten: recordCharacterCount(content, settings.recordHeadings) > 0,
      requireRecord: guardRule.requireRecord,
      closed: Boolean(closeSnapshot) || isTruthy(frontmatter["日终收卷"]),
      requireClose: guardRule.requireClose
    });
    const derivedProgress = deriveHistoricalProgress(todayTodos, settings, dateText, habitDefinitions, activeDay && !closeSnapshot);
    const progress = recomputeClosedFacts
      ? derivedProgress
      : lockedSnapshot?.todayProgress.value ?? resolveHistoricalProgress(frontmatter, lockedOutcome, derivedProgress);
    const rawGrade = String(frontmatter["今日战果等级"] ?? "");
    const grade = recomputeClosedFacts
      ? null
      : lockedOutcome?.grade ?? (isDailyGrade(rawGrade === "D+" ? "D" : rawGrade) ? (rawGrade === "D+" ? "D" : rawGrade) as DailyOutcome["grade"] : null);
    return {
      date: dateText,
      weekday: weekdays[date.getDay()],
      exists: true,
      file: diary,
      record: cleanDisplayLines(recordLines),
      recordRaw: normalizeEditableSection(recordLines),
      recordQualified: recordCharacterCount(content, settings.recordHeadings) >= 20,
      journalComplete,
      streakProgress: sidecar?.streakCredit?.progress ?? progress,
      streakJournalComplete: sidecar?.streakCredit?.journalComplete ?? journalComplete,
      flashnotes: cleanLines(readFlashnoteLines(content, settings.flashnoteHeadings)),
      thoughts: parseThoughtSections(content, settings.thoughtHeadings),
      thoughtRaw: normalizeEditableSection(thoughtLines),
      keyEvents,
      todoCompletedCount: lockedStatistics?.todoCompleted ?? todoTasks.completed,
      todoTotalCount: lockedStatistics?.todoTotal ?? todoTasks.total,
      projectCompletedCount: lockedStatistics?.projectCompleted ?? projectTodos.filter(projectTodoComplete).length,
      projectTotalCount: lockedStatistics?.projectTotal ?? projectTodos.length,
      closed: Boolean(closeSnapshot) || frontmatter?.["日终收卷"] === true || String(frontmatter?.["日终收卷"]) === "true"
      ,importantCompletedCount: lockedStatistics?.importantCompleted ?? todayTodos.filter((todo) => todo.important && todo.completed).length,
      importantTotalCount: lockedStatistics?.importantTotal ?? todayTodos.filter((todo) => todo.important).length,
      lockedOutcome,
      lockedStatistics: lockedStatistics !== null,
      guardRule: closeSnapshot?.guard.rule ?? parseGuardRule(frontmatter),
      progress,
      grade,
      habitCompletedCount: lockedStatistics?.habitCompleted ?? (activeDay ? 0 : habitTodos.filter((todo) => todo.completed).length),
      habitTotalCount: lockedStatistics?.habitTotal ?? (activeDay ? 0 : habitTodos.length),
      perfectClose: recomputeClosedFacts ? false : (lockedSnapshot?.perfectClose ?? isTruthy(frontmatter["圆满收卷"] ?? frontmatter["收卷印章"]))
      ,guardConfirmed: recomputeClosedFacts ? guardConfirmed : (lockedSnapshot?.guard.confirmed ?? (isTruthy(frontmatter["守成达成"]) || guardConfirmed)),
      dayState,
      leaveNote,
      gapSnapshot: sidecar?.gapSnapshot
    };
  }));
}

function countTodoTasks(todos: TodayTodo[]): { completed: number; total: number } {
  const tasks = todos.flatMap((todo) => [todo, ...todo.children]);
  return { completed: tasks.filter((task) => task.completed).length, total: tasks.length };
}

function deriveHistoricalProgress(todos: TodayTodo[], settings: SmartHomepageSettings, date: string, habits: HabitDefinition[], activeDay = false): number {
  if (activeDay) {
    const retired = new Set(habits.map(habit => habit.taskId));
    return calculateTodayProgress(buildTodayScoreItems(todos.filter(todo => !retired.has(todo.dailyTaskId)), [], date), settings.todayProgressWeights).value;
  }
  const supplemental = habits.map((habit) => ({ taskId: habit.taskId, name: habit.currentName, progress: 0 }));
  const items = buildTodayScoreItems(todos, habits, date, supplemental);
  if (items.length) return calculateTodayProgress(items, settings.todayProgressWeights).value;
  return 0;
}

function isTruthy(value: unknown): boolean {
  return value === true || String(value).toLowerCase() === "true";
}

function isDailyGrade(value: unknown): boolean {
  return ["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D"].includes(String(value));
}

function parseGuardRule(frontmatter: Record<string, unknown> | undefined): GuardRuleSnapshot | null {
  if (frontmatter?.["守成要求实录"] === undefined) return null;
  return {
    requireRecord: isTruthy(frontmatter["守成要求实录"]),
    requireClose: isTruthy(frontmatter["守成要求收卷"]),
    requireCoreHabit: isTruthy(frontmatter["守成要求核心习惯"]),
    requireFinanceReconcile: isTruthy(frontmatter["守成要求财政核对"]),
    coreHabitId: String(frontmatter["守成核心习惯ID"] ?? "")
  };
}

function projectTodoComplete(todo: TodayTodo): boolean {
  const metrics = todo.children.filter((child) => child.quantity && (child.text.startsWith("输入 ·") || child.text.startsWith("输出 ·")));
  return metrics.length > 0 && metrics.every((child) => child.quantity!.total > 0 && child.quantity!.current >= child.quantity!.total);
}

export const updateDiarySection = trackVaultOperation('diary:updateDiarySection', async function updateDiarySection(app: App, file: TFile, headings: string[], fallbackHeading: string, value: string, todoHeading: string = "# 待办"): Promise<void> {
  await app.vault.process(file, (content) => {
    return preserveLegacyTodoSections(app.vault.adapter, content, replaceDiaryRecord(content, headings, fallbackHeading, value), todoHeading);
  });
});

export async function loadDueTodoReminders(app: App, settings: SmartHomepageSettings, now = new Date()): Promise<TodoReminderTarget[]> {
  return (await todoReminderIndexFor(app).due(settings, now)).flatMap((item) => {
    const file = app.vault.getAbstractFileByPath(item.filePath);
    const synthetic = { path: item.filePath, basename: item.filePath.split("/").at(-1)?.replace(/\.md$/, "") ?? "" } as TFile;
    return [{ ...item, file: file instanceof TFile ? file : synthetic }];
  });
}

function cleanLines(lines: string[]): string[] {
  return lines
    .map((line) => cleanMarkdownLine(line))
    .filter((line) => line.length > 0);
}

function cleanDisplayLines(lines: string[]): string[] {
  return lines.map((line) => cleanMarkdownLine(line));
}

function normalizeEditableSection(lines: string[]): string {
  return lines.join("\n").replace(/^\n/, "").replace(/\n$/, "");
}

export function cleanMarkdownLine(line: string): string {
  const trimmed = line.trim();
  if (/^```/.test(trimmed) || trimmed === "---") return "";
  return line
    .replace(/```.*$/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
    .replace(/\[\[([^|\]]+)\|?([^\]]*)]]/g, (_match, target, alias) => alias || target)
    .replace(/^\s*[-*+]\s+/g, "")
    .replace(/^\s*>\s?/g, "")
    .replace(/\|/g, " ")
    .replace(/[*_~=#>]/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseTodayTodos(content: string, heading: string, file: TFile): TodayTodo[] {
  return parseTodayTodosCore(content, heading, file);
}

function formatQuantityNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function syncAncestorTaskCompletion(lines: string[], changedLine: number): void {
  let childLine = changedLine;
  let childIndent = taskIndent(lines[childLine]);
  if (childIndent < 0) return;

  while (childIndent > 0) {
    const parentLine = findParentTaskLine(lines, childLine, childIndent);
    if (parentLine < 0) return;
    const parentIndent = taskIndent(lines[parentLine]);
    const children = directChildTaskLines(lines, parentLine, parentIndent);
    if (children.length > 0) {
      const allCompleted = children.every((line) => taskCompleted(lines[line]));
      lines[parentLine] = setTaskLineCompletion(lines[parentLine], allCompleted || taskQuantityComplete(lines[parentLine]));
    }
    childLine = parentLine;
    childIndent = parentIndent;
  }
}

function findParentTaskLine(lines: string[], childLine: number, childIndent: number): number {
  for (let index = childLine - 1; index >= 0; index--) {
    const indent = taskIndent(lines[index]);
    if (indent >= 0 && indent < childIndent) return index;
    if (/^#{1,6}\s+/.test(lines[index])) return -1;
  }
  return -1;
}

function directChildTaskLines(lines: string[], parentLine: number, parentIndent: number): number[] {
  const descendants: Array<{ line: number; indent: number }> = [];
  for (let index = parentLine + 1; index < lines.length; index++) {
    const indent = taskIndent(lines[index]);
    if (indent < 0) {
      if (/^#{1,6}\s+/.test(lines[index])) break;
      continue;
    }
    if (indent <= parentIndent) break;
    descendants.push({ line: index, indent });
  }
  if (descendants.length === 0) return [];
  const directIndent = Math.min(...descendants.map((item) => item.indent));
  return descendants.filter((item) => item.indent === directIndent).map((item) => item.line);
}

function taskIndent(line: string): number {
  const match = /^(\s*)-\s+\[[ xX]\]\s+/.exec(line);
  return match ? match[1].replace(/\t/g, "    ").length : -1;
}

function taskCompleted(line: string): boolean {
  return /^\s*-\s+\[[xX]\]/.test(line);
}

function taskQuantityComplete(line: string): boolean {
  const match = /:\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(line);
  if (!match) return false;
  const current = Number(match[1]);
  const total = Number(match[2]);
  return Number.isFinite(current) && Number.isFinite(total) && total > 0 && current >= total;
}

function setTaskLineCompletion(line: string, completed: boolean): string {
  return line.replace(/^(\s*-\s+)\[[ xX]\]/, `$1[${completed ? "x" : " "}]`);
}

function normalizeTodoMetaLines(lines: string[], todo: TodayTodo): void {
  for (let index = todo.endLine - 1; index > todo.line; index--) {
    if (lines[index].trim() === "") {
      lines.splice(index, 1);
    }
  }

  const end = Math.min(todo.endLine, lines.length);
  for (let index = todo.line + 1; index < end; index++) {
    lines[index] = lines[index]
      .replace(/^(\s+)-\s+任务描述：\s*(.*)$/, "$1<small>任务描述：$2</small>")
      .replace(/^(\s+)任务描述：\s*(.*)$/, "$1<small>任务描述：$2</small>")
      .replace(/^(\s+)提醒时间：/, "$1- 提醒时间：");
  }
}

function findTodoBlockEnd(lines: string[], startLine: number): number {
  for (let index = startLine + 1; index < lines.length; index++) {
    if (/^-\s+\[[ xX]\]\s+/.test(lines[index])) return index;
    if (/^#{1,6}\s+/.test(lines[index])) return index;
  }
  return lines.length;
}

function findTodoMetaLine(lines: string[], startLine: number, field: string): number | null {
  const end = findTodoBlockEnd(lines, startLine);
  const pattern = new RegExp(`^\\s+(?:-\\s+)?(?:<small>)?${field}：`);
  for (let index = startLine + 1; index < end; index++) {
    if (pattern.test(lines[index])) return index;
  }
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Original diary Owner's narrow non-Todo read port. Does not consult sidecars,
 * load habits, reconcile task identities, create a file or invoke any writer. */
export type DiaryHistory = Pick<WeekDiaryDay, "recordRaw" | "thoughts"> & { markdown?: string; keyEvents?: KeyEvent[] };
export interface DiaryCalendarKeyEvents {
  keyEvents: KeyEvent[];
  hasRecord: boolean;
}

/** Calendar's narrow month-cell projection. Reads only the Diary Owner's own Markdown;
 * never consults Todo sidecars, project task storage, or any writer. */
export async function loadDiaryKeyEventsForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<DiaryCalendarKeyEvents> {
  if (!parseDateOnly(date)) throw new Error("Invalid diary key-event date");
  const file = app.vault.getAbstractFileByPath(normalizePath(diaryDatePath(settings.diaryFolder, date)));
  if (!(file instanceof TFile)) return { keyEvents: [], hasRecord: false };
  const content = await app.vault.read(file);
  const hasRecord = extractSectionLines(content, settings.recordHeadings).some(line => line.trim().length > 0);
  return {
    keyEvents: parseKeyEvents(content),
    hasRecord
  };
}
/** Save at the diary owner and return the committed display order. */
export async function saveDiaryKeyEvent(app: App, settings: SmartHomepageSettings, date: string, input: string, edit?: KeyEventEdit): Promise<string[]> {
  const title = input.trim();
  if (!parseDateOnly(date) || !title || /[\r\n]/.test(title)) throw new Error("请输入有效日期和单行事件标题。");
  const path = normalizePath(diaryDatePath(settings.diaryFolder, date));
  let file = app.vault.getAbstractFileByPath(path);
  if (!file) {
    if (edit) throw new Error("日记已移除，请重新打开该日期。");
    await ensureVaultFolder(app, settings.diaryFolder);
    try {
      const content = writeKeyEvents("", [{ title, sources: [] }]) + "\n";
      await app.vault.create(path, content);
      return parseKeyEvents(content).map(event => event.title);
    } catch (error) {
      file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw error;
    }
  }
  if (!(file instanceof TFile)) throw new Error("日记路径已被文件夹占用。");
  const legacy = parseLegacyKeyEvents(await app.vault.read(file)).map(event => event.title);
  let saved: string[] = [];
  await app.fileManager.processFrontMatter(file, properties => {
    const existing: unknown = properties["关键事件"];
    const titles = existing === undefined ? legacy : existing === null ? []
      : typeof existing === "string" ? [existing] : existing;
    if (!Array.isArray(titles) || !titles.every(value => typeof value === "string")) {
      throw new Error("日记的关键事件属性格式异常，请在原文中检查。");
    }
    const next = [...titles];
    if (edit) {
      const visible = next.map((value, index) => ({ title: keyEventDisplayTitle(value), index })).filter(item => item.title);
      const original = visible[edit.index];
      if (!original || original.title !== edit.title) throw new Error("这条事件已更改，请重新打开该日期后再修改。");
      next[original.index] = title;
    } else if (!next.includes(title)) {
      next.push(title);
    }
    properties["关键事件"] = next;
    saved = next.map(keyEventDisplayTitle).filter(Boolean);
  });
  return saved;
}

export async function loadDiaryHistoryForDate(app: App, settings: SmartHomepageSettings, date: string): Promise<DiaryHistory> {
  if (!parseDateOnly(date)) throw new Error("Invalid diary history date");
  const file = app.vault.getAbstractFileByPath(normalizePath(diaryDatePath(settings.diaryFolder, date)));
  if (!(file instanceof TFile)) return { recordRaw: "", thoughts: [], markdown: "" };
  const content = await app.vault.read(file);
  const markdown = removeLegacyTodoSection(content, settings.todoHeading)
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  return {
    recordRaw: normalizeEditableSection(extractSectionLines(content, settings.recordHeadings)),
    thoughts: parseThoughtSections(content, settings.thoughtHeadings),
    markdown,
    keyEvents: parseKeyEvents(content)
  };
}

export function parseThoughtSections(content: string, headings: string[]): ThoughtSection[] {
  const thoughtSection = findFirstSection(content, headings);
  if (!thoughtSection) return [];

  const lines = content.split(/\r?\n/);
  const bodyStart = thoughtSection.startLine + 1;
  const bodyEnd = thoughtSection.endLine;
  const sections: ThoughtSection[] = [];
  let currentTitle = "思论";
  let currentLines: string[] = [];
  let currentSubtitles: string[] = [];
  let currentSourceHeading: string | undefined;

  const flush = () => {
    const cleaned = cleanLines(currentLines);
    if (cleaned.length === 0 && currentTitle === "思论" && currentSubtitles.length === 0) return;
    sections.push({
      title: currentTitle,
      preview: cleaned.filter((line) => !/^#{2,6}\s/.test(line)).slice(0, 2),
      content: cleaned,
      subtitles: currentSubtitles,
      ...(currentSourceHeading ? { sourceHeading: currentSourceHeading } : {})
    });
  };

  for (let index = bodyStart; index < bodyEnd; index++) {
    const line = lines[index];
    const match = /^(#{2,6})\s+(.*)$/.exec(line);
    if (match && match[1].length === 2) {
      flush();
      currentTitle = cleanMarkdownLine(match[2]) || match[2].trim();
      currentLines = [];
      currentSubtitles = [];
      currentSourceHeading = match[2].trim();
      continue;
    }
    if (match) currentSubtitles.push(cleanMarkdownLine(match[2]) || match[2].trim());
    currentLines.push(line);
  }

  flush();
  return sections;
}

function findFirstSection(content: string, headings: string[]) {
  for (const heading of headings) {
    const section = findHeadingSection(content, heading);
    if (section) return section;
  }
  return null;
}

function escapeTodoHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function tomorrow(): Date {
  return addDays(new Date(), 1);
}
