import type { App, TFile } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { addDays, formatDate, startOfDay } from "../utils/date";
import { loadDailyTaskTemplate, readDailyTaskTemplate } from "./daily-tasks";
import { diaryIndexFor } from "./diary-index";
import { isScheduleDueOn, recurrenceRuleOn, type RecurrenceSchedule } from "./recurrence";
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { readRetainedDailyHistory } from './retained-daily-history';

export type HabitStatus = "active" | "archived";
export type HabitDayStatus = "completed" | "missed" | "pending" | "future" | "inactive" | "not-due";

export interface HabitDefinition {
  /** Runtime reference from DailyTask; serializeHabitDefinitions deliberately never writes it. */
  recurrence?: RecurrenceSchedule | null;
  taskId: string;
  currentName: string;
  createdAt: string;
  effectiveFrom: string;
  status: HabitStatus;
  archivedAt: string;
  historicalNames: string[];
  /** Multiple active periods; omitted on legacy records that only have archivedAt. */
  activePeriods?: Array<{ from: string; to: string }>;
}

export interface HabitWeekDay {
  date: string;
  weekday: string;
  status: HabitDayStatus;
}

export interface HabitDashboardItem {
  definition: HabitDefinition;
  week: HabitWeekDay[];
  streak: number;
}

export interface HabitExecution {
  date: string;
  taskId: string;
  completed: boolean;
  text: string;
}

export function habitRegistryPath(settings: Pick<SmartHomepageSettings, "dailyTaskTemplatePath">): string {
  const parts = settings.dailyTaskTemplatePath.replace(/\\/g, "/").split("/");
  parts.pop();
  return [...parts, "习惯库.md"].filter(Boolean).join("/");
}

export function parseHabitDefinitions(content: string): HabitDefinition[] {
  const lines = content.split(/\r?\n/);
  const result: HabitDefinition[] = [];
  let current: HabitDefinition | null = null;
  for (const line of lines) {
    const start = /^\s*-\s+习惯[：:]\s*(.*)$/.exec(line);
    if (start) {
      current = { taskId: "", currentName: start[1].trim(), createdAt: "", effectiveFrom: "", status: "active", archivedAt: "", historicalNames: [] };
      result.push(current);
      continue;
    }
    if (!current) continue;
    const field = /^\s+-\s+([^：:]+)[：:]\s*(.*)$/.exec(line);
    if (!field) continue;
    const value = field[2].trim();
    if (field[1] === "任务ID") current.taskId = value;
    if (field[1] === "建立日期") current.createdAt = value;
    if (field[1] === "首次生效日期") current.effectiveFrom = value;
    if (field[1] === "状态") current.status = value === "已归档" ? "archived" : "active";
    if (field[1] === "归档日期") current.archivedAt = value;
    if (field[1] === "历史名称") current.historicalNames = value.split("｜").map((item) => item.trim()).filter(Boolean);
    if (field[1] === "生效区间") current.activePeriods = value.split("｜").map((item) => {
      const [from, to = ""] = item.split("~").map((part) => part.trim());
      return { from, to };
    }).filter((item) => item.from);
  }
  return result.filter((item) => item.taskId && item.currentName);
}

export function serializeHabitDefinitions(items: HabitDefinition[]): string {
  const body = items.map((item) => [
    `- 习惯：${item.currentName}`,
    `  - 任务ID：${item.taskId}`,
    `  - 建立日期：${item.createdAt}`,
    `  - 首次生效日期：${item.effectiveFrom}`,
    `  - 状态：${item.status === "archived" ? "已归档" : "进行中"}`,
    `  - 归档日期：${item.archivedAt}`,
    `  - 历史名称：${item.historicalNames.join("｜")}`,
    ...(item.activePeriods?.length ? [`  - 生效区间：${item.activePeriods.map((period) => `${period.from}~${period.to}`).join("｜")}`] : [])
  ].join("\n")).join("\n\n");
  return `---\n类型: 习惯库\n---\n# 习惯登记\n\n${body}${body ? "\n" : ""}`;
}

/** Keep user prose, unknown fields and untouched bytes when editing an archived registry. */
function preserveHabitRegistryEdit(content: string, next: HabitDefinition[]): string {
  const original = parseHabitDefinitions(content);
  const before = new Map(original.map(item => [item.taskId, item]));
  const after = new Map(next.map(item => [item.taskId, item]));
  if (before.size !== original.length || after.size !== next.length || original.some(item => !after.has(item.taskId)))
    throw new Error('Habit registry identity requires review; original content retained');
  const fields = (item: HabitDefinition): Record<string, string> => ({
    任务ID: item.taskId, 建立日期: item.createdAt, 首次生效日期: item.effectiveFrom,
    状态: item.status === 'archived' ? '已归档' : '进行中', 归档日期: item.archivedAt,
    历史名称: item.historicalNames.join('｜'), 生效区间: (item.activePeriods ?? []).map(period => `${period.from}~${period.to}`).join('｜')
  });
  const lines = (content.match(/[^\r\n]*(?:\r\n|\n|$)/g) ?? []).filter(Boolean);
  const starts = lines.flatMap((line, index) => /^\s*-\s+习惯[：:]/.test(line) ? [index] : []);
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  let result = lines.slice(0, starts[0] ?? lines.length).join('');
  for (let i = 0; i < starts.length; i++) {
    const block = lines.slice(starts[i], starts[i + 1] ?? lines.length);
    const item = parseHabitDefinitions(block.join(''))[0];
    const updated = item && after.get(item.taskId);
    if (!item || !updated) { result += block.join(''); continue; }
    if (item.currentName !== updated.currentName) block[0] = block[0].replace(/^([ \t]*-[ \t]+习惯[：:][ \t]*)[^\r\n]*/, (_all, prefix: string) => prefix + updated.currentName);
    const oldFields = fields(item), newFields = fields(updated);
    for (const [label, value] of Object.entries(newFields)) {
      if (oldFields[label] === value) continue;
      const pattern = new RegExp(`^([ \\t]+-[ \\t]+${label}[：:][ \\t]*)[^\\r\\n]*`);
      const matches = block.flatMap((line, index) => pattern.test(line) ? [index] : []);
      if (matches.length > 1) throw new Error('Habit registry field is ambiguous; original content retained');
      if (matches.length) block[matches[0]] = block[matches[0]].replace(pattern, (_all, prefix: string) => prefix + value);
      else {
        if (block.length && !/\r?\n$/.test(block[block.length - 1])) block[block.length - 1] += newline;
        block.push(`  - ${label}：${value}${newline}`);
      }
    }
    result += block.join('');
  }
  for (const item of next.filter(item => !before.has(item.taskId))) {
    const rendered = serializeHabitDefinitions([item]);
    if (result && !result.endsWith('\n')) result += newline;
    result += newline + rendered.slice(rendered.indexOf('- 习惯：')).replace(/\n/g, newline);
  }
  return result;
}

function editedHabitRegistry(app: App, current: string, definitions: HabitDefinition[]): string {
  return legacyDailyTodoFenceEnabled(app.vault.adapter) ? preserveHabitRegistryEdit(current, definitions) : serializeHabitDefinitions(definitions);
}

export function currentNaturalWeek(today = new Date()): string[] {
  const day = today.getDay();
  const monday = addDays(startOfDay(today), -(day === 0 ? 6 : day - 1));
  return Array.from({ length: 7 }, (_, index) => formatDate(addDays(monday, index)));
}

export function resolveHabitEffectiveFrom(definition: HabitDefinition, executions: HabitExecution[]): string {
  if (definition.effectiveFrom) return definition.effectiveFrom;
  return executions
    .filter((item) => item.taskId === definition.taskId && item.date >= definition.createdAt)
    .map((item) => item.date)
    .sort()[0] ?? "";
}

export function habitDayStatus(definition: HabitDefinition, date: string, executions: HabitExecution[], today = new Date()): HabitDayStatus {
  const todayText = formatDate(today);
  if (!isHabitActiveOn(definition, date)) return "inactive";
  if (!isHabitDueOn(definition, date)) return "not-due";
  if (date > todayText) return "future";
  const execution = executions.find((item) => item.taskId === definition.taskId && item.date === date);
  if (execution?.completed) return "completed";
  if (date === todayText) return "pending";
  return "missed";
}

export function calculateHabitStreak(definition: HabitDefinition, executions: HabitExecution[], today = new Date()): number {
  if (!definition.effectiveFrom || !isHabitActiveOn(definition, formatDate(today))) return 0;
  const todayText = formatDate(today);
  const todayDone = executions.some((item) => item.taskId === definition.taskId && item.date === todayText && item.completed);
  let cursor = todayDone ? startOfDay(today) : addDays(startOfDay(today), -1);
  let streak = 0;
  while (formatDate(cursor) >= definition.effectiveFrom && isHabitActiveOn(definition, formatDate(cursor))) {
    const date = formatDate(cursor);
    if (!isHabitDueOn(definition, date)) { cursor = addDays(cursor, -1); continue; }
    if (!executions.some((item) => item.taskId === definition.taskId && item.date === date && item.completed)) break;
    streak++;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function calculateBestHabitStreak(definition: HabitDefinition, executions: HabitExecution[]): number {
  return completedHabitStreaks(definition, executions).reduce((best, item) => Math.max(best, item.streak), 0);
}

/** Shared historical scheduled-slot traversal for best streak and achievement dates. */
function completedHabitStreaks(definition: HabitDefinition, executions: HabitExecution[]): Array<{ date: string; streak: number }> {
  const dates = new Set(
    executions
      .filter((item) => item.taskId === definition.taskId && item.completed && isHabitDueOn(definition, item.date))
      .map((item) => item.date)
  );
  const ordered = [...dates].sort();
  if (!ordered.length) return [];
  const result: Array<{ date: string; streak: number }> = [];
  let streak = 0;
  for (let cursor = new Date(`${ordered[0]}T12:00:00`); formatDate(cursor) <= ordered.at(-1)!; cursor = addDays(cursor, 1)) {
    const date = formatDate(cursor);
    if (!isHabitActiveOn(definition, date)) { streak = 0; continue; }
    if (!isHabitDueOn(definition, date)) continue;
    streak = dates.has(date) ? streak + 1 : 0;
    if (streak) result.push({ date, streak });
  }
  return result;
}

export function inferHabitStreakDate(definition: HabitDefinition, executions: HabitExecution[], target: number): string {
  if (!Number.isInteger(target) || target < 1) return "";
  return completedHabitStreaks(definition, executions).find((item) => item.streak >= target)?.date ?? "";
}

export function isHabitActiveOn(definition: HabitDefinition, date: string): boolean {
  const startsAt = definition.activePeriods?.[0]?.from || definition.effectiveFrom || definition.createdAt;
  if (!startsAt || date < startsAt) return false;
  if (definition.activePeriods?.length) return definition.activePeriods.some((period) => date >= period.from && (!period.to || date <= period.to));
  return !(definition.archivedAt && date >= definition.archivedAt);
}

/** Generation can begin at registration, before the first diary establishes effectiveFrom. */
export function isHabitScheduledOn(definition: HabitDefinition, date: string): boolean {
  return isHabitDueOn(definition, date);
}

export function isHabitDueOn(definition: HabitDefinition, date: string): boolean {
  return isHabitActiveOn(definition, date) && isScheduleDueOn(definition.recurrence, date, "daily");
}

export function habitStreakUnit(definition: HabitDefinition, date = formatDate(new Date())): "日" | "次" {
  const rule = recurrenceRuleOn(definition.recurrence, date);
  return rule && rule.kind !== "daily" ? "次" : "日";
}

export function habitObligationSatisfied(definition: HabitDefinition | undefined, date: string, completed: boolean): boolean {
  return completed || Boolean(definition && !isHabitDueOn(definition, date));
}

export function inactiveHabitTaskIds(definitions: HabitDefinition[], date: string): Set<string> {
  return new Set(definitions.filter((definition) => !isHabitScheduledOn(definition, date)).map((definition) => definition.taskId));
}

export function buildHabitDashboard(definitions: HabitDefinition[], executions: HabitExecution[], today = new Date()): HabitDashboardItem[] {
  const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
  return definitions.map((source) => {
    const definition = { ...source, effectiveFrom: resolveHabitEffectiveFrom(source, executions) };
    return {
      definition,
      week: currentNaturalWeek(today).map((date, index) => ({ date, weekday: weekdays[index], status: habitDayStatus(definition, date, executions, today) })),
      streak: calculateHabitStreak(definition, executions, today)
    };
  });
}

export function registerHabitDefinitions(definitions: HabitDefinition[], tasks: Array<{ id: string; text: string }>, taskIds: string[], executions: HabitExecution[], now = new Date()): HabitDefinition[] {
  const existing = new Set(definitions.map((item) => item.taskId));
  const today = formatDate(now);
  const additions = tasks.filter((task) => taskIds.includes(task.id) && !existing.has(task.id)).map((task): HabitDefinition => ({
    taskId: task.id,
    currentName: task.text,
    createdAt: today,
    effectiveFrom: executions.some((item) => item.taskId === task.id && item.date === today) ? today : "",
    status: "active",
    archivedAt: "",
    historicalNames: [],
    activePeriods: [{ from: today, to: "" }]
  }));
  return [...definitions.map((item) => ({ ...item, historicalNames: [...item.historicalNames] })), ...additions];
}

export function renameHabitInDefinitions(definitions: HabitDefinition[], taskId: string, newName: string): HabitDefinition[] {
  return definitions.map((source) => {
    const item = { ...source, historicalNames: [...source.historicalNames] };
    if (item.taskId !== taskId || item.currentName === newName.trim()) return item;
    if (item.currentName && !item.historicalNames.includes(item.currentName)) item.historicalNames.push(item.currentName);
    item.currentName = newName.trim();
    return item;
  });
}

export function archiveHabitInDefinitions(definitions: HabitDefinition[], taskId: string, now = new Date()): HabitDefinition[] {
  return definitions.map((source) => source.taskId === taskId && source.status !== "archived"
    ? (() => {
      const date = formatDate(now);
      const activePeriods = source.activePeriods?.map((period) => ({ ...period })) ?? [{ from: source.effectiveFrom || source.createdAt, to: "" }];
      const current = activePeriods[activePeriods.length - 1];
      if (current && !current.to) current.to = formatDate(addDays(startOfDay(now), -1));
      return { ...source, historicalNames: [...source.historicalNames], status: "archived", archivedAt: date, activePeriods };
    })()
    : { ...source, historicalNames: [...source.historicalNames] });
}

export function reactivateHabitInDefinitions(definitions: HabitDefinition[], taskId: string, now = new Date()): HabitDefinition[] {
  const date = formatDate(now);
  return definitions.map((source) => source.taskId === taskId && source.status === "archived"
    ? { ...source, status: "active", archivedAt: "", activePeriods: [...(source.activePeriods ?? [{ from: source.effectiveFrom || source.createdAt, to: source.archivedAt }]).map((period) => ({ ...period })), { from: date, to: "" }] }
    : { ...source, historicalNames: [...source.historicalNames], activePeriods: source.activePeriods?.map((period) => ({ ...period })) });
}

export async function loadHabitDefinitions(app: App, settings: SmartHomepageSettings): Promise<{ file: TFile | null; definitions: HabitDefinition[] }> {
  const path = habitRegistryPath(settings), existing = app.vault.getAbstractFileByPath(path);
  // SW-044: historical registry is an archive. A missing archive is not provisioned.
  const file = existing && 'extension' in existing ? existing as TFile : null;
  if (!file) return { file: null, definitions: [] };
  const [content, template] = await Promise.all([app.vault.cachedRead(file), readDailyTaskTemplate(app, settings)]);
  const schedules = new Map((template?.tasks ?? []).map((task) => [task.id, task.recurrence]));
  return { file, definitions: parseHabitDefinitions(content).map((definition) => ({ ...definition, recurrence: schedules.get(definition.taskId) })) };
}

export async function createHabits(app: App, settings: SmartHomepageSettings, taskIds: string[], now = new Date()): Promise<HabitDefinition[]> {
  throw new Error('旧习惯档案只读；请使用独立习惯系统');
}

export async function renameHabitDefinition(app: App, settings: SmartHomepageSettings, taskId: string, newName: string): Promise<void> {
  throw new Error('旧习惯档案只读；请使用独立习惯系统');
}

export async function archiveHabitDefinition(app: App, settings: SmartHomepageSettings, taskId: string, now = new Date()): Promise<void> {
  throw new Error('旧习惯档案只读；请使用独立习惯系统');
}

export async function reactivateHabitDefinition(app: App, settings: SmartHomepageSettings, taskId: string, now = new Date()): Promise<void> {
  throw new Error('旧习惯档案只读；请使用独立习惯系统');
}

export async function loadHabitDashboard(app: App, settings: SmartHomepageSettings, today = new Date()): Promise<HabitDashboardItem[]> {
  const [registry, executions] = await Promise.all([loadHabitDefinitions(app, settings), loadHabitExecutions(app, settings)]);
  return buildHabitDashboard(registry.definitions, executions, today);
}

export async function loadHabitExecutions(app: App, settings: SmartHomepageSettings): Promise<HabitExecution[]> {
  const result: HabitExecution[] = [];
  for (const { file, todos } of await diaryIndexFor(app).entries(settings)) {
    todos.filter((todo) => todo.dailyTaskId).forEach((todo) => result.push({ date: file.basename, taskId: todo.dailyTaskId, completed: todo.completed, text: todo.text }));
  }
  const retained = await readRetainedDailyHistory(app);
  if (!retained.length) return result;
  const merged = new Map<string, HabitExecution>();
  for (const execution of [...result, ...retained.flatMap(day => day.sidecar.dailyTodos.filter(todo => todo.dailyTaskId).map(todo => ({ date: day.date, taskId: todo.dailyTaskId, completed: todo.completed, text: todo.title })))]) {
    const key = `${execution.date}:${execution.taskId}`, previous = merged.get(key);
    // Habit completion is an existing any-completed predicate per dated definition.
    merged.set(key, previous ? { ...previous, completed: previous.completed || execution.completed } : execution);
  }
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date) || a.taskId.localeCompare(b.taskId));
}

async function ensureHabitFile(app: App, path: string): Promise<TFile> {
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing && "extension" in existing) return existing as TFile;
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  let folder = "";
  for (const part of parts) {
    folder = folder ? `${folder}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
  }
  return app.vault.create(path, serializeHabitDefinitions([]));
}
