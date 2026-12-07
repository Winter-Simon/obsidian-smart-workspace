import { addDateOnlyDays, formatDate, parseDateOnly } from "../utils/date";
import { findHeadingSection } from "../utils/markdown";
import { isScheduleDueOn, occurrenceIdentity, occurrenceStatus, recurrenceRuleOn, type OccurrenceStatus } from "./recurrence";
import type { ProjectTask } from "./project-tasks";
import type { ProjectLifecycleState } from "./project-lifecycle";
import type { TodoQuantity } from "./todo-types";

export interface ProjectOccurrenceChild {
  id: string;
  completed: boolean;
  quantity: TodoQuantity | null;
}

/** Execution facts only. Definition title/description/rule are owned by ProjectTask. */
export interface ProjectTaskOccurrence {
  version: 1;
  taskId: string;
  scheduledDate: string;
  status: "pending" | "completed" | "skipped";
  completedAt?: string;
  skippedAt?: string;
  carryover: boolean;
  quantity: TodoQuantity | null;
  subtaskState: ProjectOccurrenceChild[];
}

export interface ProjectRecurringWindow {
  lifecycleState: ProjectLifecycleState;
  startDate: Date | null;
  recurringActiveFrom?: string;
  completedAt?: string;
  abolishedAt?: string;
}

const HEADING = "## 周期执行记录";
const MARKER = /<!--\s*sws:project-occurrence:([^\r\n]*?)\s*-->/g;

export function projectOccurrenceKey(record: Pick<ProjectTaskOccurrence, "taskId" | "scheduledDate">): string {
  return occurrenceIdentity("project", record.taskId, record.scheduledDate);
}

function validateQuantity(value: unknown): asserts value is TodoQuantity | null {
  if (value === null) return;
  const quantity = value as TodoQuantity;
  if (!quantity || !Number.isFinite(quantity.current) || quantity.current < 0 || !Number.isFinite(quantity.total) || quantity.total <= 0 || typeof quantity.unit !== "string") throw new Error("执行数量无效");
}

function validateOccurrence(value: unknown): asserts value is ProjectTaskOccurrence {
  const record = value as ProjectTaskOccurrence;
  if (!record || record.version !== 1 || !/^[A-Za-z0-9._-]+$/.test(record.taskId) || !parseDateOnly(record.scheduledDate) || !["pending", "completed", "skipped"].includes(record.status) || typeof record.carryover !== "boolean" || !Array.isArray(record.subtaskState)) throw new Error("执行记录格式无效");
  if (record.status === "completed" && (!record.completedAt || !parseDateOnly(record.completedAt) || record.completedAt < record.scheduledDate)) throw new Error("完成日期无效");
  if (record.status === "skipped" && (!record.skippedAt || !parseDateOnly(record.skippedAt) || record.skippedAt < record.scheduledDate)) throw new Error("跳过日期无效");
  validateQuantity(record.quantity);
  const children = new Set<string>();
  for (const child of record.subtaskState) {
    if (!child || !/^[A-Za-z0-9._-]+$/.test(child.id) || children.has(child.id) || typeof child.completed !== "boolean") throw new Error("执行子待办身份无效或重复");
    children.add(child.id); validateQuantity(child.quantity);
  }
}

function occurrenceLines(content: string): { lines: string[]; start: number; end: number } | null {
  const section = findHeadingSection(content, HEADING);
  return section ? { lines: content.split(/\r?\n/), start: section.startLine + 1, end: section.endLine } : null;
}

export function parseProjectOccurrences(content: string): ProjectTaskOccurrence[] {
  const section = occurrenceLines(content);
  if (!section) return [];
  const result: ProjectTaskOccurrence[] = [];
  const keys = new Set<string>();
  for (const match of section.lines.slice(section.start, section.end).join("\n").matchAll(MARKER)) {
    try {
      const record: unknown = JSON.parse(decodeURIComponent(match[1]));
      validateOccurrence(record);
      const key = projectOccurrenceKey(record);
      if (keys.has(key)) throw new Error("执行记录重复");
      keys.add(key); result.push(record);
    } catch (error) { throw new Error(`周期执行记录不可读取：${error instanceof Error ? error.message : String(error)}`); }
  }
  return result;
}

function serializeOccurrence(record: ProjectTaskOccurrence): string {
  validateOccurrence(record);
  return `<!-- sws:project-occurrence:${encodeURIComponent(JSON.stringify(record)).replace(/-/g, "%2D")} -->`;
}

/** Patches only known markers. Preserves user annotations, unknown fields and other machine sections. */
export function upsertProjectOccurrence(content: string, record: ProjectTaskOccurrence): string {
  const marker = serializeOccurrence(record);
  const records = parseProjectOccurrences(content);
  const key = projectOccurrenceKey(record);
  const existing = records.find((item) => projectOccurrenceKey(item) === key);
  let next = content;
  if (!findHeadingSection(next, HEADING)) {
    if (!findHeadingSection(next, "# 项目日志")) next = `${next.trimEnd()}\n\n# 项目日志\n`;
    next = `${next.trimEnd()}\n\n${HEADING}\n`;
  }
  const section = occurrenceLines(next)!;
  if (existing) {
    for (let index = section.start; index < section.end; index++) {
      section.lines[index] = section.lines[index].replace(MARKER, (raw, encoded: string) => {
        const value = JSON.parse(decodeURIComponent(encoded)) as ProjectTaskOccurrence;
        return projectOccurrenceKey(value) === key ? marker : raw;
      });
    }
  } else section.lines.splice(section.end, 0, `- ${marker}`);
  return section.lines.join("\n");
}

/** Pending-close is the existing `pending` state. No new pause state is invented. */
export function projectRecurringEligibleOn(project: ProjectRecurringWindow, date: string): boolean {
  if (!parseDateOnly(date) || project.lifecycleState === "establishing") return false;
  const start = project.recurringActiveFrom || (project.startDate ? formatDate(project.startDate) : "");
  if (start && date < start) return false;
  if (project.lifecycleState === "completed") return Boolean(project.completedAt && date <= project.completedAt);
  if (project.lifecycleState === "abolished") return Boolean(project.abolishedAt && date <= project.abolishedAt);
  return project.lifecycleState === "running" || project.lifecycleState === "pending";
}

export function createProjectOccurrence(task: ProjectTask, date: string): ProjectTaskOccurrence {
  const rule = recurrenceRuleOn(task.recurrence, date);
  if (!task.id || !rule || !isScheduleDueOn(task.recurrence, date, "once")) throw new Error("该任务在所选日期没有周期执行义务");
  const quantity = task.quantity ? { ...task.quantity, current: 0 } : null;
  const subtaskState = (task.subtasks ?? []).map((child) => ({ id: child.id, completed: false, quantity: child.quantity ? { ...child.quantity, current: 0 } : null }));
  const record: ProjectTaskOccurrence = { version: 1, taskId: task.id, scheduledDate: date, status: "pending", carryover: Boolean(rule.carryover), quantity, subtaskState };
  validateOccurrence(record);
  return record;
}

/** Only appends missing slots. Recorded workload, carryover policy and results are immutable to reconciliation. */
export function reconcileProjectOccurrences(content: string, project: ProjectRecurringWindow, tasks: ProjectTask[], throughDate: string): { content: string; records: ProjectTaskOccurrence[]; added: number } {
  if (!parseDateOnly(throughDate)) throw new Error("周期执行截止日期无效");
  const records = parseProjectOccurrences(content);
  const keys = new Set(records.map(projectOccurrenceKey));
  const additions: ProjectTaskOccurrence[] = [];
  const identities = new Set<string>();
  for (const task of tasks.filter((item) => item.recurrence)) {
    if (!task.id || identities.has(task.id) || tasks.filter((candidate) => candidate.id === task.id).length !== 1) throw new Error("周期任务缺少唯一稳定身份");
    identities.add(task.id);
    const first = task.recurrence!.revisions[0]?.effectiveFrom;
    if (!first) continue;
    const start = [first, project.recurringActiveFrom || "", project.startDate ? formatDate(project.startDate) : ""].sort().at(-1)!;
    for (let date: string | null = start; date && date <= throughDate; date = addDateOnlyDays(date, 1)) {
      if (!projectRecurringEligibleOn(project, date) || !isScheduleDueOn(task.recurrence, date, "once")) continue;
      const key = occurrenceIdentity("project", task.id, date);
      if (keys.has(key)) continue;
      const record = createProjectOccurrence(task, date);
      records.push(record); additions.push(record); keys.add(key);
    }
  }
  if (!additions.length) return { content, records, added: 0 };
  let next = upsertProjectOccurrence(content, additions[0]);
  if (additions.length > 1) {
    const section = occurrenceLines(next)!;
    section.lines.splice(section.end, 0, ...additions.slice(1).map((record) => `- ${serializeOccurrence(record)}`));
    next = section.lines.join("\n");
  }
  return { content: next, records, added: additions.length };
}

export function projectOccurrenceStatus(record: ProjectTaskOccurrence, today: string): OccurrenceStatus {
  return occurrenceStatus(record.scheduledDate, today, record.carryover, record.status === "pending" ? undefined : record.status);
}

export function projectOccurrenceTask(task: ProjectTask, record: ProjectTaskOccurrence): ProjectTask {
  return {
    ...task, occurrenceDate: record.scheduledDate, scheduleDate: record.scheduledDate,
    completed: record.status === "completed", quantity: record.quantity ? { ...record.quantity } : null,
    subtasks: record.subtaskState.map((child) => ({ ...child, quantity: child.quantity ? { ...child.quantity } : null, text: task.subtasks?.find((definition) => definition.id === child.id)?.text || `子待办 ${child.id}` }))
  };
}

export function projectOccurrencesForDispatch(tasks: ProjectTask[], records: ProjectTaskOccurrence[], date: string): Array<{ task: ProjectTask; carryover: boolean }> {
  return records.flatMap((record) => {
    const status = projectOccurrenceStatus(record, date);
    if (status === "skipped" || (record.scheduledDate !== date && status !== "carried")) return [];
    const matches = tasks.filter((task) => task.id === record.taskId);
    if (matches.length !== 1) return [];
    return [{ task: projectOccurrenceTask(matches[0], record), carryover: status === "carried" }];
  });
}

export type ProjectOccurrenceMutation =
  | { kind: "completion"; completed: boolean }
  | { kind: "skip" }
  | { kind: "quantity"; current: number }
  | { kind: "child-completion"; childId: string; completed: boolean }
  | { kind: "child-quantity"; childId: string; current: number };

export function mutateProjectOccurrence(content: string, taskId: string, scheduledDate: string, action: ProjectOccurrenceMutation, date: string): string {
  if (!parseDateOnly(date) || date < scheduledDate) throw new Error("不能提前登记未来执行结果");
  const source = parseProjectOccurrences(content).find((record) => record.taskId === taskId && record.scheduledDate === scheduledDate);
  if (!source) throw new Error("未找到对应周期执行记录，请刷新后重试");
  if (source.status === "skipped" && action.kind === "skip") return content;
  if (source.status === "skipped" && action.kind !== "skip") throw new Error("已跳过的执行不能继续记入工作量");
  const record: ProjectTaskOccurrence = { ...source, quantity: source.quantity ? { ...source.quantity } : null, subtaskState: source.subtaskState.map((child) => ({ ...child, quantity: child.quantity ? { ...child.quantity } : null })) };
  if (action.kind === "skip") {
    record.status = "skipped"; record.skippedAt = date; delete record.completedAt;
  } else {
    if (action.kind === "completion") {
      if (record.quantity) record.quantity.current = action.completed ? record.quantity.total : 0;
      for (const child of record.subtaskState) {
        child.completed = action.completed;
        if (child.quantity) child.quantity.current = action.completed ? child.quantity.total : 0;
      }
      record.status = action.completed ? "completed" : "pending";
    } else {
      const setQuantity = (quantity: TodoQuantity | null, current: number) => {
        if (!quantity || !Number.isFinite(current) || current < 0) throw new Error("执行数量无效");
        quantity.current = Math.min(quantity.total, current);
      };
      if (action.kind === "quantity") {
        if (record.subtaskState.length) throw new Error("包含子待办的周期任务请在子待办中更新数量");
        setQuantity(record.quantity, action.current);
      }
      else {
        const child = record.subtaskState.find((item) => item.id === action.childId);
        if (!child) throw new Error("执行子待办已不存在");
        if (action.kind === "child-quantity") { setQuantity(child.quantity, action.current); child.completed = child.quantity!.current >= child.quantity!.total; }
        else { child.completed = action.completed; if (child.quantity) child.quantity.current = action.completed ? child.quantity.total : 0; }
      }
      const leaves = record.subtaskState.length ? record.subtaskState.map((child) => child.completed) : record.quantity ? [record.quantity.current >= record.quantity.total] : [];
      record.status = leaves.length && leaves.every(Boolean) ? "completed" : "pending";
    }
    if (record.status === "completed") record.completedAt = source.completedAt || date;
    else delete record.completedAt;
    delete record.skippedAt;
  }
  return upsertProjectOccurrence(content, record);
}

export function projectOccurrenceStatistics(records: ProjectTaskOccurrence[], today: string) {
  const result = { scheduled: 0, completed: 0, skipped: 0, missed: 0, carried: 0, completedLate: 0, completionRate: null as number | null };
  for (const record of records.filter((item) => item.scheduledDate <= today)) {
    result.scheduled++;
    const status = projectOccurrenceStatus(record, today);
    if (status === "completed" || status === "skipped" || status === "missed" || status === "carried") result[status]++;
    if (record.status === "completed" && record.completedAt! > record.scheduledDate) result.completedLate++;
  }
  const denominator = result.completed + result.missed;
  if (denominator) result.completionRate = result.completed / denominator;
  return result;
}

export function projectOccurrenceHistory(tasks: ProjectTask[], records: ProjectTaskOccurrence[], today: string) {
  const labels: Record<OccurrenceStatus, string> = { pending: "待完成", future: "尚未到期", completed: "完成", skipped: "跳过", missed: "未完成", carried: "结转中" };
  return records.filter((record) => record.scheduledDate <= today).map((record) => {
    const status = projectOccurrenceStatus(record, today);
    const late = record.status === "completed" && record.completedAt! > record.scheduledDate;
    return {
      key: projectOccurrenceKey(record), date: record.scheduledDate,
      title: tasks.find((task) => task.id === record.taskId)?.title || `已移除任务 ${record.taskId}`,
      status, summary: late ? `结转后完成 · ${record.completedAt}` : labels[status]
    };
  }).sort((left, right) => right.date.localeCompare(left.date) || left.key.localeCompare(right.key));
}
