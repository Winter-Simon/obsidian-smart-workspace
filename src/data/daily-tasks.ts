import { trackVaultOperation, processLegacyTodoFile } from "./vault-write-lifecycle";
import type { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { formatDate } from "../utils/date";
import { appendUnderHeading, findHeadingSection } from "../utils/markdown";
import { isScheduleDueOn, parseRecurrenceMetadata, serializeRecurrenceMetadata, stripRecurrenceMetadata, type RecurrenceSchedule } from "./recurrence";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from './daily-todo-fence';

export interface DailyTemplateTask {
  important?: boolean;
  quantity?: DailyTemplateQuantity | null;
  preservedMetadata?: string[];
  recurrence?: RecurrenceSchedule | null;
  id: string;
  text: string;
  description: string;
  subtasks: DailyTemplateSubtask[];
  completed: boolean;
  preservedLines: string[];
  startLine: number;
  endLine: number;
  raw: string;
}

export interface DailyTemplateQuantity {
  current: number;
  total: number;
  unit: string;
}

export interface DailyTemplateSubtask {
  text: string;
  completed: boolean;
  quantity: DailyTemplateQuantity | null;
  indent: string;
  metadata: string;
}

export interface DailyTemplateTaskDraft {
  important?: boolean;
  quantity?: DailyTemplateQuantity | null;
  preservedMetadata?: string[];
  recurrence?: RecurrenceSchedule | null;
  text: string;
  description: string;
  subtasks: DailyTemplateSubtask[];
}

const ID_PATTERN = /<!--\s*sws-daily-task:([A-Za-z0-9-]+)\s*-->/;
const TOP_TASK = /^-\s+\[[ xX]\]\s*(.*)$/;
const SUB_TASK = /^(\s+)-\s+\[([ xX])\]\s*(.*)$/;
const DESCRIPTION = /^\s+(?:-\s+)?(?:<small>)?任务描述：\s*(.*?)(?:<\/small>)?\s*$/;

export class DailyTaskTemplateMissingError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`每日任务模板不存在：${path}`);
    this.name = "DailyTaskTemplateMissingError";
    this.path = path;
  }
}

export interface DailyTaskReconcileResult {
  content: string;
  addedIds: string[];
  changed: boolean;
}

export function dailyTaskIdFromText(value: string): string {
  return ID_PATTERN.exec(value)?.[1] ?? "";
}

export function stripDailyTaskId(value: string): string {
  return stripRecurrenceMetadata(value.replace(ID_PATTERN, "")).trimEnd();
}

export function parseDailyTemplateTasks(content: string): DailyTemplateTask[] {
  const lines = content.split(/\r?\n/);
  const starts: number[] = [];
  lines.forEach((line, index) => { if (TOP_TASK.test(line)) starts.push(index); });
  return starts.map((startLine, index) => {
    const nextStart = starts[index + 1] ?? lines.length;
    let endLine = nextStart;
    while (endLine > startLine + 1 && !lines[endLine - 1].trim()) endLine--;
    const first = TOP_TASK.exec(lines[startLine])?.[1] ?? "";
    const subtasks: DailyTemplateSubtask[] = [];
    const preservedLines: string[] = [];
    let description = "";
    lines.slice(startLine + 1, endLine).forEach((line) => {
      const descriptionMatch = DESCRIPTION.exec(line);
      if (descriptionMatch) {
        description = descriptionMatch[1].trim();
        return;
      }
      const subtaskMatch = SUB_TASK.exec(line);
      if (subtaskMatch) {
        const parsed = parseDailyTemplateSubtask(subtaskMatch[3]);
        subtasks.push({
          ...parsed,
          completed: subtaskMatch[2].toLowerCase() === "x",
          indent: subtaskMatch[1]
        });
        return;
      }
      if (line.trim()) preservedLines.push(line);
    });
    const root = parseDailyTemplateSubtask(stripDailyTaskId(first).replace(/<!--[\s\S]*?-->/g, "").trim());
    return {
      id: dailyTaskIdFromText(first),
      important: /<!--\s*sws-important\s*-->/.test(first),
      recurrence: parseRecurrenceMetadata(first),
      text: root.text,
      quantity: root.quantity,
      preservedMetadata: (first.match(/<!--[\s\S]*?-->/g) ?? []).filter((marker) => !ID_PATTERN.test(marker) && !/sws:recurrence:/.test(marker) && !/sws-important/.test(marker)),
      description,
      subtasks,
      completed: /^-\s+\[[xX]\]/.test(lines[startLine]),
      preservedLines,
      startLine,
      endLine,
      raw: lines.slice(startLine, endLine).join("\n")
    };
  }).filter((task) => task.text);
}

export function createDailyTaskId(existing: Iterable<string>, seed = ""): string {
  const used = new Set(existing);
  const base = (seed || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`).replace(/[^a-z0-9]/gi, "").toUpperCase();
  let index = 0;
  while (true) {
    const suffix = index ? String(index + 1).padStart(2, "0") : "";
    const candidate = `TASK-${base.slice(0, 12)}${suffix}`;
    if (!used.has(candidate)) return candidate;
    index++;
  }
}

export function ensureDailyTaskIds(content: string, idFactory?: (used: ReadonlySet<string>, index: number) => string): { content: string; tasks: DailyTemplateTask[]; changed: boolean } {
  const lines = content.split(/\r?\n/);
  const tasks = parseDailyTemplateTasks(content);
  const used = new Set(tasks.map((task) => task.id).filter(Boolean));
  let changed = false;
  tasks.forEach((task, index) => {
    if (task.id) return;
    const generated = idFactory?.(used, index) ?? createDailyTaskId(used);
    used.add(generated);
    lines[task.startLine] = `${lines[task.startLine].trimEnd()} <!-- sws-daily-task:${generated} -->`;
    changed = true;
  });
  const next = lines.join("\n");
  return { content: next, tasks: parseDailyTemplateTasks(next), changed };
}

export function renameDailyTemplateTask(content: string, taskId: string, text: string): string {
  const task = parseDailyTemplateTasks(content).find((item) => item.id === taskId);
  if (!task) return content;
  return updateDailyTemplateTask(content, taskId, { ...task, text });
}

export function deleteDailyTemplateTask(content: string, taskId: string): string {
  const task = parseDailyTemplateTasks(content).find((item) => item.id === taskId);
  if (!task) return content;
  const lines = content.split(/\r?\n/);
  let removeEnd = task.endLine;
  while (removeEnd < lines.length && !lines[removeEnd].trim()) removeEnd++;
  lines.splice(task.startLine, removeEnd - task.startLine);
  return lines.join("\n").replace(/^\n+|\n+$/g, "");
}

export function filterDailyTemplateTasks(content: string, excludedTaskIds: ReadonlySet<string>): string {
  if (!excludedTaskIds.size) return content;
  return parseDailyTemplateTasks(content)
    .filter((task) => task.id && excludedTaskIds.has(task.id))
    .reduce((current, task) => deleteDailyTemplateTask(current, task.id), content);
}

export function appendDailyTemplateTask(content: string, value: string | DailyTemplateTaskDraft, id: string): string {
  const draft = normalizeDailyTaskDraft(value);
  if (!draft.text) return content;
  const addition = renderDailyTemplateTask({
    id,
    completed: false,
    preservedLines: [],
    ...draft
  });
  return content.trim() ? `${content.trimEnd()}\n\n${addition}\n` : `${addition}\n`;
}

export function updateDailyTemplateTask(content: string, taskId: string, value: DailyTemplateTaskDraft): string {
  const task = parseDailyTemplateTasks(content).find((item) => item.id === taskId);
  const draft = normalizeDailyTaskDraft(value);
  if (!task || !draft.text) return content;
  const lines = content.split(/\r?\n/);
  const replacement = renderDailyTemplateTask({
    id: task.id,
    completed: task.completed,
    preservedLines: task.preservedLines,
    important: value.important === undefined ? task.important : draft.important,
    ...draft,
    recurrence: value.recurrence === undefined ? task.recurrence : draft.recurrence,
    quantity: value.quantity === undefined ? task.quantity : draft.quantity,
    preservedMetadata: value.preservedMetadata === undefined ? task.preservedMetadata : draft.preservedMetadata
  }).split("\n");
  lines.splice(task.startLine, task.endLine - task.startLine, ...replacement);
  return lines.join("\n");
}

function renderDailyTemplateTask(value: DailyTemplateTaskDraft & Pick<DailyTemplateTask, "id" | "completed" | "preservedLines" | "preservedMetadata">): string {
  const quantity = value.quantity ? `:${formatQuantity(value.quantity.current)}/${formatQuantity(value.quantity.total)}${value.quantity.unit}` : "";
  const lines = [`- [${value.completed ? "x" : " "}] ${value.text}${quantity} <!-- sws-daily-task:${value.id} -->`];
  if (value.important) lines[0] += " <!-- sws-important -->";
  if (value.recurrence) lines[0] += ` ${serializeRecurrenceMetadata(value.recurrence)}`;
  if (value.preservedMetadata?.length) lines[0] += ` ${value.preservedMetadata.join(" ")}`;
  if (value.description) lines.push(`    任务描述：${singleLine(value.description)}`);
  value.subtasks.forEach((subtask) => {
    const indent = subtask.indent || "    ";
    const quantity = subtask.quantity
      ? `:${formatQuantity(subtask.quantity.current)}/${formatQuantity(subtask.quantity.total)}${subtask.quantity.unit}`
      : "";
    const metadata = subtask.metadata ? ` ${subtask.metadata.trim()}` : "";
    lines.push(`${indent}- [${subtask.completed ? "x" : " "}] ${singleLine(subtask.text)}${quantity}${metadata}`);
  });
  lines.push(...value.preservedLines);
  return lines.join("\n");
}

function normalizeDailyTaskDraft(value: string | DailyTemplateTaskDraft): DailyTemplateTaskDraft {
  if (typeof value === "string") return { text: singleLine(value), description: "", subtasks: [] };
  return {
    text: singleLine(value.text),
    ...(value.important === undefined ? {} : { important: Boolean(value.important) }),
    description: singleLine(value.description),
    recurrence: value.recurrence,
    quantity: value.quantity ? { current: finiteNonNegative(value.quantity.current), total: finiteNonNegative(value.quantity.total), unit: singleLine(value.quantity.unit) } : value.quantity,
    ...(value.preservedMetadata ? { preservedMetadata: [...value.preservedMetadata] } : {}),
    subtasks: value.subtasks
      .map((subtask) => ({
        text: singleLine(subtask.text),
        completed: Boolean(subtask.completed),
        quantity: subtask.quantity ? {
          current: finiteNonNegative(subtask.quantity.current),
          total: finiteNonNegative(subtask.quantity.total),
          unit: singleLine(subtask.quantity.unit)
        } : null,
        indent: subtask.indent || "    ",
        metadata: singleLine(subtask.metadata)
      }))
      .filter((subtask) => subtask.text)
  };
}

function parseDailyTemplateSubtask(value: string): Pick<DailyTemplateSubtask, "text" | "quantity" | "metadata"> {
  const metadataParts: string[] = [];
  let body = value.trim();
  while (true) {
    const match = /\s+(<!--[\s\S]*?-->|\^[A-Za-z0-9-]+)\s*$/.exec(body);
    if (!match) break;
    metadataParts.unshift(match[1]);
    body = body.slice(0, match.index).trimEnd();
  }
  const quantityMatch = /^(.*?):\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*([^\s]*)\s*$/.exec(body);
  if (!quantityMatch) return { text: body, quantity: null, metadata: metadataParts.join(" ") };
  return {
    text: quantityMatch[1].trimEnd(),
    quantity: {
      current: Number(quantityMatch[2]),
      total: Number(quantityMatch[3]),
      unit: quantityMatch[4] ?? ""
    },
    metadata: metadataParts.join(" ")
  };
}

function singleLine(value: string): string {
  return value.replace(/\r?\n/g, " ").trim();
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function formatQuantity(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

export function mergeLegacyDailyTasks(current: string, legacy: string): string {
  const existing = new Set(parseDailyTemplateTasks(current).map((task) => task.text));
  const missing = parseDailyTemplateTasks(legacy).filter((task) => !existing.has(task.text));
  if (!missing.length) return current;
  return `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${missing.map((task) => task.raw).join("\n\n")}\n`;
}

export function backfillGeneratedDailyTaskIds(content: string, tasks: Array<Pick<DailyTemplateTask, "id" | "text">>): string {
  const lines = content.split(/\r?\n/);
  const byName = new Map(tasks.map((task) => [task.text, task.id]));
  for (let index = 0; index < lines.length; index++) {
    const match = TOP_TASK.exec(lines[index]);
    if (!match || dailyTaskIdFromText(match[1])) continue;
    const text = stripDailyTaskId(match[1]).trim();
    const id = byName.get(text);
    if (!id) continue;
    let end = index + 1;
    while (end < lines.length && !TOP_TASK.test(lines[end])) end++;
    if (lines.slice(index + 1, end).some((line) => /任务来源：/.test(line))) continue;
    lines[index] = `${lines[index].trimEnd()} <!-- sws-daily-task:${id} -->`;
  }
  return lines.join("\n");
}

/** Append only missing marker-owned daily task blocks. Existing and manual todos are never rewritten. */
export function reconcileDailyTaskContent(
  diaryContent: string,
  todoHeading: string,
  expectedTasks: Array<Pick<DailyTemplateTask, "id" | "raw">>
): DailyTaskReconcileResult {
  const section = findHeadingSection(diaryContent, todoHeading);
  const lines = diaryContent.split(/\r?\n/);
  const scoped = section ? lines.slice(section.startLine + 1, section.endLine).join("\n") : "";
  const actualIds = new Set(Array.from(scoped.matchAll(/<!--\s*sws-daily-task:([A-Za-z0-9-]+)\s*-->/g), (match) => match[1]));
  const missing = expectedTasks.filter((task) => task.id && !actualIds.has(task.id));
  if (!missing.length) return { content: diaryContent, addedIds: [], changed: false };
  const addition = missing.map((task) => task.raw.trim()).filter(Boolean).join("\n\n");
  const content = appendUnderHeading(diaryContent, todoHeading, addition);
  return { content, addedIds: missing.map((task) => task.id), changed: content !== diaryContent };
}

/** Historical reads never materialize missing routine facts from today's definition. */
export function expectedDailyTasksForDate(tasks: DailyTemplateTask[], date: string, inactiveIds: ReadonlySet<string>, today = formatDate(new Date())): DailyTemplateTask[] {
  if (date < today) return [];
  return tasks.filter((task) => task.id && !inactiveIds.has(task.id) && isScheduleDueOn(task.recurrence, date, "daily"))
    .map((task) => ({ ...task, raw: renderDailyTaskOccurrence(task) }));
}

/** Only fresh occurrences reset execution state. Reconcile never calls this on diary tasks. */
export function renderDailyTaskOccurrence(task: DailyTemplateTask): string {
  return renderDailyTemplateTask({
    ...task, recurrence: null, completed: false, quantity: task.quantity ? { ...task.quantity, current: 0 } : null,
    subtasks: task.subtasks.map((subtask) => ({ ...subtask, completed: false, quantity: subtask.quantity ? { ...subtask.quantity, current: 0 } : null }))
  });
}

/** Ordinary reads never create a template. */
export const readDailyTaskTemplate = trackVaultOperation('daily-tasks:readDailyTaskTemplate', async function readDailyTaskTemplate(app: App, settings: SmartHomepageSettings, ensureIds: boolean = false): Promise<{ file: TFile; content: string; tasks: DailyTemplateTask[] } | null> {
  const normalizedPath = settings.dailyTaskTemplatePath.replace(/\\/g, "/");
  const existing = app.vault.getAbstractFileByPath(normalizedPath);
  if (!existing || !("extension" in existing)) return null;
  const file = existing as TFile;
  let content = await app.vault.cachedRead(file);
  if (ensureIds && !legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    if (ensureDailyTaskIds(content).changed) await processDailyTaskTemplate(app, file, (current) => { content = ensureDailyTaskIds(current).content; return content; });
  }
  return { file, content, tasks: parseDailyTemplateTasks(content) };
});

/** Explicit initialization path used only by user-authored creation/migration actions. */
export const ensureDailyTaskTemplate = trackVaultOperation('daily-tasks:ensureDailyTaskTemplate', async function ensureDailyTaskTemplate(app: App, settings: SmartHomepageSettings): Promise<{ file: TFile; content: string; tasks: DailyTemplateTask[] }> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const file = await ensureTextFile(app, settings.dailyTaskTemplatePath, "");
  const content = await app.vault.cachedRead(file);
  return { file, content, tasks: parseDailyTemplateTasks(content) };
});

export const loadDailyTaskTemplate = trackVaultOperation('daily-tasks:loadDailyTaskTemplate', async function loadDailyTaskTemplate(app: App, settings: SmartHomepageSettings, ensureIds: boolean = false): Promise<{ file: TFile; content: string; tasks: DailyTemplateTask[] }> {
  const template = await readDailyTaskTemplate(app, settings, ensureIds);
  if (!template) throw new DailyTaskTemplateMissingError(settings.dailyTaskTemplatePath);
  return template;
});

export const migrateLegacyDailyTaskSettings = trackVaultOperation('daily-tasks:migrateLegacyDailyTaskSettings', async function migrateLegacyDailyTaskSettings(app: App, settings: SmartHomepageSettings): Promise<boolean> {
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return false;
  const scope = { ...settings };
  const assertScope = () => {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    if (settings.dailyTodoTemplate !== scope.dailyTodoTemplate || settings.dailyTaskTemplatePath !== scope.dailyTaskTemplatePath || settings.diaryFolder !== scope.diaryFolder)
      throw new Error("Settings changed during daily task migration");
  };
  const legacy = String(scope.dailyTodoTemplate ?? "").trim();
  let template = await readDailyTaskTemplate(app, scope, false);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return false;
  assertScope();
  if (!template && legacy) template = await ensureDailyTaskTemplate(app, scope);
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) return false;
  if (!template) return false;
  assertScope();
  const merged = legacy ? mergeLegacyDailyTasks(template.content, legacy) : template.content;
  const normalized = ensureDailyTaskIds(merged);
  if (normalized.content !== template.content) await processDailyTaskTemplate(app, template.file, current => {
    assertScope();
    if (current !== template.content) throw new Error("Template changed during daily task migration");
    return normalized.content;
  });
  const todayPath = `${scope.diaryFolder.replace(/\/$/, "")}/${formatDate(new Date())}.md`;
  const todayFile = app.vault.getAbstractFileByPath(todayPath);
  if (todayFile && "extension" in todayFile) {
    const current = await app.vault.cachedRead(todayFile as TFile);
    const backfilled = backfillGeneratedDailyTaskIds(current, normalized.tasks);
    if (backfilled !== current) await processDailyTaskTemplate(app, todayFile as TFile, latest => {
      assertScope();
      return backfillGeneratedDailyTaskIds(latest, normalized.tasks);
    });
  }
  assertScope();
  if (!legacy) return false;
  settings.dailyTodoTemplate = "";
  return true;
});

export const updateDailyTaskName = trackVaultOperation('daily-tasks:updateDailyTaskName', async function updateDailyTaskName(app: App, settings: SmartHomepageSettings, taskId: string, text: string): Promise<DailyTemplateTask[]> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const template = await loadDailyTaskTemplate(app, settings, true);
  let next = template.content;
  await processDailyTaskTemplate(app, template.file, (current) => {
    next = renameDailyTemplateTask(current, taskId, text);
    return next;
  });
  return parseDailyTemplateTasks(next);
});

export const updateDailyTask = trackVaultOperation('daily-tasks:updateDailyTask', async function updateDailyTask(app: App, settings: SmartHomepageSettings, taskId: string, value: DailyTemplateTaskDraft, expectedRaw?: string): Promise<DailyTemplateTask[]> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const template = await loadDailyTaskTemplate(app, settings);
  let next = template.content;
  await processDailyTaskTemplate(app, template.file, (current) => {
    const matches = parseDailyTemplateTasks(current).filter((task) => task.id === taskId);
    if (matches.length !== 1 || (expectedRaw !== undefined && matches[0].raw !== expectedRaw)) throw new Error("每日任务已被其他编辑修改，请重新打开后保存。");
    next = updateDailyTemplateTask(current, taskId, value);
    return next;
  });
  return parseDailyTemplateTasks(next);
});

export const removeDailyTask = trackVaultOperation('daily-tasks:removeDailyTask', async function removeDailyTask(app: App, settings: SmartHomepageSettings, taskId: string, expectedRaw?: string): Promise<DailyTemplateTask[]> {
  return (await removeDailyTaskWithSnapshot(app, settings, taskId, expectedRaw)).tasks;
});

export interface RemovedDailyTaskSnapshot {
  file: TFile;
  before: string;
  after: string;
  tasks: DailyTemplateTask[];
}

/** Remove a definition while retaining an exact CAS snapshot for a later multi-file rollback. */
export const removeDailyTaskWithSnapshot = trackVaultOperation('daily-tasks:removeDailyTaskWithSnapshot', async function removeDailyTaskWithSnapshot(app: App, settings: SmartHomepageSettings, taskId: string, expectedRaw?: string): Promise<RemovedDailyTaskSnapshot> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const template = await loadDailyTaskTemplate(app, settings, true);
  let next = template.content;
  let before = template.content;
  await processDailyTaskTemplate(app, template.file, (current) => {
    const matches = parseDailyTemplateTasks(current).filter((task) => task.id === taskId);
    if (matches.length !== 1 || (expectedRaw !== undefined && matches[0].raw !== expectedRaw)) throw new Error("每日任务已被其他编辑修改，请重新打开后删除。");
    before = current;
    next = deleteDailyTemplateTask(current, taskId);
    return next;
  });
  return { file: template.file, before, after: next, tasks: parseDailyTemplateTasks(next) };
});

/** Restore only when the removed content is still the current file, preserving concurrent edits. */
export const restoreDailyTaskSnapshot = trackVaultOperation('daily-tasks:restoreDailyTaskSnapshot', async function restoreDailyTaskSnapshot(app: App, snapshot: RemovedDailyTaskSnapshot): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  await processDailyTaskTemplate(app, snapshot.file, (current) => {
    if (current !== snapshot.after) throw new Error("每日任务删除后内容已被其他编辑修改，无法自动回退。");
    return snapshot.before;
  });
});

export const createDailyTask = trackVaultOperation('daily-tasks:createDailyTask', async function createDailyTask(app: App, settings: SmartHomepageSettings, value: string | DailyTemplateTaskDraft): Promise<DailyTemplateTask[]> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const initialized = await ensureDailyTaskTemplate(app, settings);
  let next = initialized.content;
  await processDailyTaskTemplate(app, initialized.file, (current) => {
    const normalized = ensureDailyTaskIds(current);
    const id = createDailyTaskId(normalized.tasks.map((task) => task.id));
    next = appendDailyTemplateTask(normalized.content, value, id);
    return next;
  });
  return parseDailyTemplateTasks(next);
});

async function processDailyTaskTemplate(app: App, file: TFile, change: (content: string) => string): Promise<void> {
  await processLegacyTodoFile(app, file, change);
}

async function ensureTextFile(app: App, path: string, initial: string): Promise<TFile> {
  const normalized = path.replace(/\\/g, "/");
  const existing = app.vault.getAbstractFileByPath(normalized);
  if (existing && "extension" in existing) return existing as TFile;
  const parts = normalized.split("/").filter(Boolean);
  const filename = parts.pop();
  if (!filename) throw new Error("每日任务模板路径无效");
  let folder = "";
  for (const part of parts) {
    folder = folder ? `${folder}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(folder)) {
      assertLegacyTodoWriteAllowed(app.vault.adapter);
      await app.vault.createFolder(folder);
    }
  }
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  return app.vault.create(normalized, initial);
}
