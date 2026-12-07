import type { App, TFile } from "obsidian";
import { findHeadingSection, parseSemanticHeading, setTaskCompletion } from "../utils/markdown";
import { parseTodoLine, serializeTodoLine } from "./todo-line";
import { locateTodoTask, parseTodayTodosCore } from "./todo-parse";
import type { TodayTodo, TodoQuantity } from "./todo-types";
import { parseRecurrenceMetadata, recurrenceRuleOn, serializeRecurrenceMetadata, type RecurrenceSchedule } from "./recurrence";
import { formatDate } from "../utils/date";

/** Historical revisions do not make a task permanently recurring after switching to once. */
export function isRecurringProjectTask(task: Pick<ProjectTask, "recurrence">, date = formatDate(new Date())): boolean {
  return Boolean(recurrenceRuleOn(task.recurrence, date));
}

export type ProjectTaskSection = "task" | "checklist";
export type ProjectTaskKind = "ordinary" | "completion-checklist" | "metric-delta";

export interface ProjectTask {
  recurrence?: RecurrenceSchedule | null;
  subtasks?: ProjectTaskSubtask[];
  /** Present only on a projected execution; never serialized as a definition field. */
  occurrenceDate?: string;
  id: string;
  section: ProjectTaskSection;
  kind: ProjectTaskKind;
  title: string;
  completed: boolean;
  important: boolean;
  quantity: TodoQuantity | null;
  description: string;
  reminderAt: string;
  scheduleDate: string;
  metricId: string;
  metricCommittedQuantity: number | null;
  line: number;
  endLine: number;
}

export interface ProjectTaskSubtask {
  id: string;
  text: string;
  completed: boolean;
  quantity: TodoQuantity | null;
}

export interface ProjectTaskMigrationResult {
  migrated: boolean;
  projectTaskId: string;
  reason: string;
}

const TASK_MARKER = /<!--\s*sws:project-task:([A-Za-z0-9._-]+)\s*-->/;
const SCHEDULE_MARKER = /<!--\s*sws:project-task-schedule:(\d{4}-\d{2}-\d{2})\s*-->/;
const METRIC_DELTA_COMMITTED_MARKER = /<!--\s*sws:project-metric-delta:([A-Za-z0-9._-]+):committed:(-?(?:\d+(?:\.\d+)?|\.\d+))\s*-->/;
const LEGACY_METRIC_DELTA_MARKER = /<!--\s*sws:project-metric-delta:([A-Za-z0-9._-]+):(-?(?:\d+(?:\.\d+)?|\.\d+))\s*-->/;
const MACHINE_SECTION_SUBJECTS = new Set(["项目日志", "指标记录", "度量记录", "执行记录", "历史记录", "周期执行记录"]);

export function createProjectTaskStableId(randomUuid?: () => string): string {
  const uuid = randomUuid?.() ?? globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `PT-${uuid.toLocaleUpperCase()}`;
}

export function parseProjectTasks(content: string): ProjectTask[] {
  const lines = content.split(/\r?\n/);
  const tasks: ProjectTask[] = [];
  let section: ProjectTaskSection = "task";
  let checklistLevel = 0;
  let excludedLevel = 0;
  for (let index = 0; index < lines.length; index++) {
    const heading = parseSemanticHeading(lines[index]);
    if (heading) {
      if (excludedLevel && heading.level <= excludedLevel) excludedLevel = 0;
      if (MACHINE_SECTION_SUBJECTS.has(heading.subject)) excludedLevel = heading.level;
      if (checklistLevel && heading.level <= checklistLevel) checklistLevel = 0;
      if (heading.subject === "结项清单") checklistLevel = heading.level;
      section = checklistLevel ? "checklist" : "task";
      continue;
    }
    if (excludedLevel || !/^\s*-\s+\[[ xX]\]\s+/.test(lines[index])) continue;
    const indentation = /^\s*/.exec(lines[index])?.[0].replace(/\t/g, "    ").length ?? 0;
    if (indentation > 0) continue;
    const model = parseTodoLine(lines[index]);
    if (!model) continue;
    let endLine = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor++) {
      if (parseSemanticHeading(lines[cursor]) || (/^\s*-\s+\[[ xX]\]\s+/.test(lines[cursor]) && (/^\s*/.exec(lines[cursor])?.[0].replace(/\t/g, "    ").length ?? 0) === 0)) {
        endLine = cursor;
        break;
      }
    }
    const body = lines.slice(index + 1, endLine);
    const committedMetricMarker = METRIC_DELTA_COMMITTED_MARKER.exec(lines[index]);
    const legacyMetricMarker = committedMetricMarker ? null : LEGACY_METRIC_DELTA_MARKER.exec(lines[index]);
    const metricId = committedMetricMarker?.[1] ?? legacyMetricMarker?.[1] ?? "";
    tasks.push({
      id: TASK_MARKER.exec(lines[index])?.[1] ?? "",
      recurrence: parseRecurrenceMetadata(lines[index]),
      subtasks: body.flatMap((line) => {
        const child = parseTodoLine(line);
        return child && child.indent ? [{ id: child.stableId, text: child.text, completed: child.completed, quantity: child.quantity }] : [];
      }),
      section,
      kind: metricId ? "metric-delta" : section === "checklist" ? "completion-checklist" : "ordinary",
      title: model.text,
      completed: model.completed,
      important: model.important,
      quantity: model.quantity,
      description: unescapeHtml(body.map((line) => /^\s+(?:-\s+)?(?:<small>)?任务描述：\s*(.*?)(?:<\/small>)?\s*$/.exec(line)?.[1] ?? "").find(Boolean) ?? ""),
      reminderAt: body.map((line) => /^\s+(?:-\s+)?提醒时间：\s*(.*)$/.exec(line)?.[1]?.trim() ?? "").find(Boolean) ?? "",
      scheduleDate: SCHEDULE_MARKER.exec(lines[index])?.[1] ?? "",
      metricId,
      // 0.9.1 stored the metric base in the legacy slot. Its task quantity is the
      // amount already contributed, so use that once and migrate on the next write.
      metricCommittedQuantity: committedMetricMarker ? Number(committedMetricMarker[2]) : legacyMetricMarker ? model.quantity?.current ?? 0 : null,
      line: index,
      endLine
    });
    index = endLine - 1;
  }
  return tasks;
}

export function ensureProjectTaskStableIds(
  content: string,
  createId: () => string = () => createProjectTaskStableId()
): { content: string; changed: boolean; addedIds: string[] } {
  const tasks = parseProjectTasks(content);
  if (tasks.every((task) => task.id && (!task.recurrence || task.subtasks?.every((child) => child.id)))) return { content, changed: false, addedIds: [] };
  const lines = content.split(/\r?\n/);
  const used = new Set(tasks.map((task) => task.id).filter(Boolean));
  const addedIds: string[] = [];
  for (const task of tasks.filter((item) => !item.id)) {
    let id = "";
    for (let attempt = 0; attempt < 8 && (!id || used.has(id)); attempt++) id = createId();
    while (!id || used.has(id)) id = createProjectTaskStableId();
    used.add(id);
    addedIds.push(id);
    lines[task.line] = `${lines[task.line].trimEnd()} <!-- sws:project-task:${id} -->`;
  }
  let childrenChanged = false;
  for (const task of tasks.filter((item) => item.recurrence)) {
    for (let index = task.line + 1; index < task.endLine; index++) {
      const child = parseTodoLine(lines[index]);
      if (!child || !child.indent || child.stableId) continue;
      child.stableId = createProjectTaskStableId();
      lines[index] = serializeTodoLine(child);
      childrenChanged = true;
    }
  }
  return { content: lines.join("\n"), changed: addedIds.length > 0 || childrenChanged, addedIds };
}

export function setProjectTaskCompletion(content: string, taskId: string, completed: boolean): string {
  const task = uniqueProjectTask(content, taskId);
  if (task && isRecurringProjectTask(task)) throw new Error("周期任务必须按执行日期更新，不能完成整个定义");
  return task ? setTaskCompletion(content, task.line, completed) : content;
}

export function setProjectTaskSchedule(content: string, taskId: string, scheduleDate: string): string {
  const task = uniqueProjectTask(content, taskId);
  if (!task) return content;
  if (isRecurringProjectTask(task)) throw new Error("周期任务由重复规则安排，不能写入一次性计划日期");
  const lines = content.split(/\r?\n/);
  lines[task.line] = replaceScheduleMarker(lines[task.line], scheduleDate);
  return lines.join("\n");
}

export function setProjectTaskTitle(content: string, taskId: string, title: string): string {
  const task = uniqueProjectTask(content, taskId);
  const nextTitle = title.trim();
  if (!task || !nextTitle) return content;
  const lines = content.split(/\r?\n/);
  const model = parseTodoLine(lines[task.line]);
  if (!model) return content;
  model.text = nextTitle;
  lines[task.line] = serializeTodoLine(model);
  return lines.join("\n");
}

export function projectTasksScheduledForDate(tasks: ProjectTask[], date: string): ProjectTask[] {
  return tasks.filter((task) => !isRecurringProjectTask(task, date) && !task.completed && task.scheduleDate === date);
}

export function projectTasksScheduledBefore(tasks: ProjectTask[], date: string): ProjectTask[] {
  return tasks.filter((task) => !isRecurringProjectTask(task, date) && !task.completed && Boolean(task.scheduleDate) && task.scheduleDate < date);
}

export function appendProjectTaskContent(
  content: string,
  value: {
    id?: string;
    recurrence?: RecurrenceSchedule | null;
    section?: ProjectTaskSection;
    title: string;
    completed?: boolean;
    important?: boolean;
    quantity?: TodoQuantity | null;
    description?: string;
    reminderAt?: string;
    scheduleDate?: string;
    childLines?: string[];
    metricId?: string;
    metricCommittedQuantity?: number;
  }
): { content: string; taskId: string } {
  const taskId = value.id || createProjectTaskStableId();
  const sectionName = value.section === "checklist" ? "结项清单" : "项目任务";
  let next = ensureProjectSections(content);
  const line = serializeTodoLine({
    indent: "",
    completed: Boolean(value.completed),
    text: value.title.trim(),
    quantity: value.quantity ? { ...value.quantity } : null,
    stableId: "",
    dailyTaskId: "",
    linkedProjectId: "",
    estimatedMinutes: null,
    important: Boolean(value.important),
    finance: null,
    userComments: [],
    otherSwsMetadata: [
      `<!-- sws:project-task:${taskId} -->`,
      value.recurrence ? serializeRecurrenceMetadata(value.recurrence) : "",
      value.scheduleDate ? `<!-- sws:project-task-schedule:${value.scheduleDate} -->` : "",
      value.metricId ? `<!-- sws:project-metric-delta:${value.metricId}:committed:${Number.isFinite(value.metricCommittedQuantity) ? value.metricCommittedQuantity : 0} -->` : ""
    ].filter(Boolean),
    financeMetadata: []
  });
  const block = [
    line,
    value.description?.trim() ? `    <small>任务描述：${escapeHtml(value.description.trim())}</small>` : "",
    value.reminderAt ? `    - 提醒时间：${value.reminderAt}` : "",
    ...(value.childLines ?? [])
  ].filter(Boolean);
  next = appendLinesToSemanticSection(next, sectionName, block);
  return { content: next, taskId };
}

/**
 * Add a Focus follow-up to the canonical project Markdown Todo owner.
 * The session id is the stable idempotency key; retrying settlement therefore
 * never creates a second project action.
 */
export function appendFocusNextAction(content: string, title: string, sessionId: string): { content: string; created: boolean; taskId: string } {
  const safeSession = sessionId.replace(/[^A-Za-z0-9._-]/g, "-");
  const taskId = `PT-FOCUS-${safeSession}`;
  if (parseProjectTasks(content).some((task) => task.id === taskId)) return { content, created: false, taskId };
  const result = appendProjectTaskContent(content, { id: taskId, title: title.trim(), description: "Focus 结束时留下的下一行动。" });
  return { content: result.content, created: true, taskId: result.taskId };
}

export function ensureProjectMetricDeltaTask(
  content: string,
  value: { metricId: string; title: string; suggested: number; unit: string; scheduleDate: string }
): { content: string; created: boolean; taskId: string } {
  const existing = parseProjectTasks(content).find((task) => task.kind === "metric-delta" && task.metricId === value.metricId && task.scheduleDate === value.scheduleDate);
  if (existing) return { content, created: false, taskId: existing.id };
  const appended = appendProjectTaskContent(content, {
    section: "task",
    title: value.title,
    quantity: { current: 0, total: Math.abs(value.suggested), unit: value.unit },
    scheduleDate: value.scheduleDate,
    metricId: value.metricId,
    metricCommittedQuantity: 0
  });
  return { ...appended, created: true };
}

export function deleteProjectTaskContent(content: string, taskId: string): string {
  const task = uniqueProjectTask(content, taskId);
  if (!task) return content;
  const lines = content.split(/\r?\n/);
  lines.splice(task.line, Math.max(1, task.endLine - task.line));
  return lines.join("\n");
}

export function convertTodayTodoToProjectTaskBlock(
  content: string,
  todo: TodayTodo,
  scheduleDate: string,
  taskId = projectTaskIdFromTodo(todo)
): { block: string[]; taskId: string } {
  const lines = content.split(/\r?\n/);
  const current = locateTodoTask(parseTodayTodosCore(content, "# 待办", todo.file), {
    id: todo.stableId,
    filePath: todo.file.path,
    taskText: todo.text,
    depth: 0,
    lineHint: todo.line
  });
  const start = current && "endLine" in current ? current.line : todo.line;
  const end = current && "endLine" in current ? current.endLine : todo.endLine;
  const block = lines.slice(start, end);
  const model = parseTodoLine(block[0] ?? "");
  if (!model) throw new Error("无法读取一般待办 Markdown 块");
  model.stableId = "";
  model.dailyTaskId = "";
  model.otherSwsMetadata = model.otherSwsMetadata.filter((value) => !/sws:project-task(?:-schedule)?:/.test(value));
  model.otherSwsMetadata.push(`<!-- sws:project-task:${taskId} -->`, `<!-- sws:project-task-schedule:${scheduleDate} -->`);
  block[0] = serializeTodoLine(model);
  return { block, taskId };
}

export async function migrateTodayTodoToProjectTask(
  app: App,
  diaryFile: TFile,
  projectFile: TFile,
  todoHeading: string,
  todo: TodayTodo,
  scheduleDate: string
): Promise<ProjectTaskMigrationResult> {
  if (todo.source !== "ordinary") return { migrated: false, projectTaskId: "", reason: "只有一般待办可以转为项目任务。" };
  if (todo.finance) return { migrated: false, projectTaskId: "", reason: "财政待办包含专用入账语义，不能直接转为项目任务。" };
  const diaryContent = await app.vault.read(diaryFile);
  const parsed = parseTodayTodosCore(diaryContent, todoHeading, diaryFile);
  const current = locateTodoTask(parsed, { id: todo.stableId, filePath: diaryFile.path, taskText: todo.text, depth: 0, lineHint: todo.line });
  if (!current || !("endLine" in current)) return { migrated: false, projectTaskId: "", reason: "一般待办已变化，未执行迁移。" };
  const freshTodo = current as TodayTodo;
  const taskId = projectTaskIdFromTodo(freshTodo);
  const rawLines = diaryContent.split(/\r?\n/).slice(freshTodo.line, freshTodo.endLine);
  const model = parseTodoLine(rawLines[0]);
  if (!model) return { migrated: false, projectTaskId: "", reason: "无法读取一般待办。" };
  model.stableId = "";
  model.dailyTaskId = "";
  model.otherSwsMetadata = model.otherSwsMetadata.filter((value) => !/sws:project-task(?:-schedule)?:/.test(value));
  model.otherSwsMetadata.push(`<!-- sws:project-task:${taskId} -->`, `<!-- sws:project-task-schedule:${scheduleDate} -->`);
  rawLines[0] = serializeTodoLine(model);

  let appended = false;
  await app.vault.process(projectFile, (content) => {
    if (parseProjectTasks(content).some((task) => task.id === taskId)) return content;
    appended = true;
    return appendLinesToSemanticSection(ensureProjectSections(content), "项目任务", rawLines);
  });
  if (!appended) return { migrated: false, projectTaskId: taskId, reason: "目标项目已存在同一任务，未删除原待办。" };

  let deleted = false;
  try {
    await app.vault.process(diaryFile, (content) => {
      const latest = parseTodayTodosCore(content, todoHeading, diaryFile);
      const target = locateTodoTask(latest, { id: freshTodo.stableId, filePath: diaryFile.path, taskText: freshTodo.text, depth: 0, lineHint: freshTodo.line });
      if (!target || !("endLine" in target)) return content;
      const lines = content.split(/\r?\n/);
      lines.splice(target.line, Math.max(1, target.endLine - target.line));
      deleted = true;
      return lines.join("\n");
    });
  } catch (error) {
    await app.vault.process(projectFile, (content) => deleteProjectTaskContent(content, taskId));
    throw error;
  }
  if (!deleted) {
    await app.vault.process(projectFile, (content) => deleteProjectTaskContent(content, taskId));
    return { migrated: false, projectTaskId: "", reason: "原待办已变化，迁移已回滚。" };
  }
  return { migrated: true, projectTaskId: taskId, reason: "" };
}

export function ensureProjectSections(content: string): string {
  let next = content;
  const log = findHeadingSection(next, "# 项目日志");
  const missing = ["项目任务", "结项清单", "指标记录"].filter((subject) => !findHeadingSection(next, `## ${subject}`));
  if (!missing.length) return next;
  const lines = next.split(/\r?\n/);
  const insertion = log?.startLine ?? lines.length;
  const additions = missing.flatMap((subject) => [`## ${subject}`, ""]);
  lines.splice(insertion, 0, ...additions);
  return lines.join("\n");
}

export function setProjectTaskQuantity(content: string, taskId: string, current: number): string {
  const task = uniqueProjectTask(content, taskId);
  if (task && isRecurringProjectTask(task)) throw new Error("周期数量必须写入某次执行，不能修改定义当前值");
  if (!task?.quantity || !Number.isFinite(current)) return content;
  const lines = content.split(/\r?\n/);
  const model = parseTodoLine(lines[task.line]);
  if (!model?.quantity) return content;
  model.quantity.current = Math.max(0, current);
  lines[task.line] = serializeTodoLine(model);
  if (task.metricId) lines[task.line] = replaceMetricCommittedMarker(lines[task.line], task.metricId, model.quantity.current);
  return lines.join("\n");
}

function appendLinesToSemanticSection(content: string, subject: string, linesToAdd: string[]): string {
  const range = findHeadingSection(content, `## ${subject}`);
  if (!range) throw new Error(`缺少项目正文区块：${subject}`);
  const lines = content.split(/\r?\n/);
  const insertAt = range.endLine;
  const prefix = insertAt > range.startLine + 1 && lines[insertAt - 1].trim() ? [""] : [];
  lines.splice(insertAt, 0, ...prefix, ...linesToAdd, "");
  return lines.join("\n");
}

function uniqueProjectTask(content: string, taskId: string): ProjectTask | null {
  const matches = parseProjectTasks(content).filter((task) => task.id === taskId);
  return matches.length === 1 ? matches[0] : null;
}

function replaceScheduleMarker(line: string, scheduleDate: string): string {
  const without = line.replace(/\s*<!--\s*sws:project-task-schedule:\d{4}-\d{2}-\d{2}\s*-->/g, "").trimEnd();
  return scheduleDate ? `${without} <!-- sws:project-task-schedule:${scheduleDate} -->` : without;
}

function replaceMetricCommittedMarker(line: string, metricId: string, committed: number): string {
  const without = line
    .replace(/\s*<!--\s*sws:project-metric-delta:[A-Za-z0-9._-]+:committed:-?(?:\d+(?:\.\d+)?|\.\d+)\s*-->/g, "")
    .replace(/\s*<!--\s*sws:project-metric-delta:[A-Za-z0-9._-]+:-?(?:\d+(?:\.\d+)?|\.\d+)\s*-->/g, "")
    .trimEnd();
  return `${without} <!-- sws:project-metric-delta:${metricId}:committed:${committed} -->`;
}

function projectTaskIdFromTodo(todo: Pick<TodayTodo, "stableId">): string {
  const source = todo.stableId?.replace(/[^A-Za-z0-9._-]/g, "-");
  return source ? `PT-${source}` : createProjectTaskStableId();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function unescapeHtml(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
