import { createHash } from 'node:crypto';
import { canonical, copy, newTodo, validateTodo, validDate, validId, type Todo, type TodoChild } from './model';
import { allNodes } from './domain';
import { isScheduleDueOn, recurrenceRuleOn, occurrenceStatus, serializeRecurrenceMetadata, parseRecurrenceMetadata, type RecurrenceSchedule } from '../data/recurrence';

/** The target and unit inherited by each occurrence, without any execution history. */
export interface SeriesQuantityTemplate {
  todoId: string;
  target: number;
  unitCode: string;
  workspaceTimeZone: string;
}

/** Definition facts live once in TodoStore. Occurrences pin an immutable definition revision. */
export interface TodoSeries {
  seriesId: string;
  domain: 'routine' | 'project';
  template: Todo | null;
  quantityTemplates?: SeriesQuantityTemplate[];
  firstTodoId?: string;
  schedule: RecurrenceSchedule | null;
  activePeriods: { from: string; to: string | null }[] | null;
  legacyDefinition?: { legacyId: string; ownerSnapshotId: string; retiredByDecision: string };
}
export type TodoSeriesPatch = Partial<Pick<TodoSeries, 'template' | 'schedule' | 'activePeriods'>>;
export const TODO_QUANTITY_RECURRENCE_VERSION = 12;
const digest = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex');
export const nativeSeriesId = (todoId: string): string => `sws-todo-repeat-${createHash('sha256').update(todoId).digest('hex')}`;
export const seriesVersion = (series: TodoSeries): string => digest(series);
export const occurrenceKey = (seriesId: string, date: string): string => { validId(seriesId); validDate(date); return canonical([seriesId, date]); };
export const occurrenceTodoId = (seriesId: string, date: string): string => `todo-${digest(['occurrence', occurrenceKey(seriesId, date)])}`;
export const occurrenceChildId = (rootId: string, templateId: string): string =>
  `todo-${digest(['occurrence-child', rootId, templateId])}`;

export function validateSeries(series: TodoSeries): void {
  if (!series || Object.keys(series).some(key => !['seriesId', 'domain', 'template', 'schedule', 'activePeriods', 'legacyDefinition', 'quantityTemplates', 'firstTodoId'].includes(key)) ||
      !['routine', 'project'].includes(series.domain)) throw Error('Invalid Todo series');
  validId(series.seriesId);
  if (series.firstTodoId !== undefined) {
    validId(series.firstTodoId);
    if (series.domain !== 'project' || nativeSeriesId(series.firstTodoId) !== series.seriesId)
      throw Error('Invalid first project Todo identity');
  }
  if (series.template === null) {
    const legacy = series.legacyDefinition;
    if (series.quantityTemplates !== undefined || series.domain !== 'routine' || series.schedule !== null || !Array.isArray(series.activePeriods) || series.activePeriods.length ||
        !legacy || Object.keys(legacy).some(key => !['legacyId', 'ownerSnapshotId', 'retiredByDecision'].includes(key)) ||
        typeof legacy.legacyId !== 'string' || !legacy.legacyId) throw Error('Missing definition requires an explicit retired routine declaration');
    validId(legacy.ownerSnapshotId); validId(legacy.retiredByDecision); canonical(series); return;
  }
  if (series.legacyDefinition) throw Error('Retired missing definition cannot be silently reactivated');
  validateTodo(series.template);
  if (series.template.todoId !== series.seriesId || series.template.scheduledDate !== null || series.template.deleted || series.template.occurrence ||
      series.domain === 'project' && series.template.projectId === null) throw Error('Invalid Todo series template relation');
  const visit = (node: TodoChild): void => {
    if (node.completed || node.completedAt !== null || node.completionUndo || node.quantity && node.quantity.current !== 0) throw Error('Series template cannot own execution facts');
    node.children.forEach(visit);
  };
  visit(series.template);
  if (series.quantityTemplates !== undefined) {
    if (!Array.isArray(series.quantityTemplates) || series.quantityTemplates.length === 0)
      throw Error('Invalid series quantity templates');
    const nodes = new Map(allNodes(series.template).map(node => [node.todoId, node]));
    const owners = new Set<string>();
    for (const spec of series.quantityTemplates) {
      if (!spec || Object.keys(spec).sort().join(',') !== 'target,todoId,unitCode,workspaceTimeZone')
        throw Error('Invalid series quantity template');
      const node = nodes.get(spec.todoId);
      if (!node || owners.has(spec.todoId) || node.quantity || node.children.length && node.quantityHidden !== true ||
          !Number.isFinite(spec.target) || spec.target <= 0 ||
          typeof spec.unitCode !== 'string' || !spec.unitCode.trim() || spec.unitCode !== spec.unitCode.trim() ||
          typeof spec.workspaceTimeZone !== 'string' || !spec.workspaceTimeZone)
        throw Error('Invalid series quantity template');
      new Intl.DateTimeFormat('en', { timeZone: spec.workspaceTimeZone });
      owners.add(spec.todoId);
    }
  }
  if (series.schedule !== null && canonical(parseRecurrenceMetadata(serializeRecurrenceMetadata(series.schedule))) !== canonical(series.schedule))
    throw Error('Series schedule must be normalized and lossless');
  if (series.activePeriods !== null) {
    if (!Array.isArray(series.activePeriods)) throw Error('Invalid Todo series periods');
    let previous: string | null | undefined;
    for (const period of series.activePeriods) {
      if (!period || Object.keys(period).some(key => !['from', 'to'].includes(key))) throw Error('Invalid Todo series period');
      validDate(period.from); if (period.to !== null) validDate(period.to);
      if (period.to !== null && period.to < period.from || previous === null || previous !== undefined && period.from <= previous) throw Error('Overlapping or unordered series periods');
      previous = period.to;
    }
  }
  canonical(series);
}
export function instantiateOccurrence(series: TodoSeries, date: string, today: string): Todo {
  validateSeries(series); validDate(date); validDate(today);
  if (!series.template) throw Error('Retired routine definition is unavailable; no new occurrence can be generated');
  if (series.domain === 'routine' && date < today) throw Error('Routine history cannot be generated from the current definition');
  if (series.activePeriods !== null && !series.activePeriods.some(period => date >= period.from && (period.to === null || date <= period.to)) ||
      !isScheduleDueOn(series.schedule, date, series.domain === 'routine' ? 'daily' : 'once')) throw Error('Series is not due on this date');
  const rootId = occurrenceTodoId(series.seriesId, date), root = copy(series.template);
  const visit = (node: TodoChild, isRoot = false): void => {
    node.todoId = isRoot ? rootId : occurrenceChildId(rootId, node.todoId);
    node.children.forEach(child => visit(child));
  };
  visit(root, true);
  return newTodo({ ...root, scheduledDate: date, occurrence: { seriesId: series.seriesId, originScheduledDate: date,
    definitionRevision: seriesVersion(series), carryover: Boolean(recurrenceRuleOn(series.schedule, date)?.carryover), skippedAt: null } });
}
export function todoOccurrenceStatus(todo: Todo, on: string): ReturnType<typeof occurrenceStatus> {
  if (!todo.occurrence) throw Error('Todo is not an occurrence');
  return occurrenceStatus(todo.occurrence.originScheduledDate, on, todo.occurrence.carryover,
    todo.occurrence.skippedAt !== null ? 'skipped' : todo.completed ? 'completed' : undefined);
}
