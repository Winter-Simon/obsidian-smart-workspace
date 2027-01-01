import { randomUUID } from 'node:crypto';
import { isScheduleDueOn, nextRecurrenceDate, normalizeRecurrenceDraft, reviseRecurrence,
  type RecurrenceRule } from '../data/recurrence';
import { addDateOnlyDays, todayDateOnly } from '../utils/date';
import { allNodes } from './domain';
import { canonical, newTodo, validDate, type Todo, type TodoChild } from './model';
import { nativeSeriesId, occurrenceTodoId, type TodoSeries, type SeriesQuantityTemplate } from './series';
import type { TodoCommandService, TodoQuery } from './store';

// Only rules explicitly enabled from the current Todo workspace participate.
// Imported routine definitions and non-native Project series keep their existing owners.
const nativeSeries = /^sws-todo-repeat-[0-9a-f]{64}$/;
const seriesFor = nativeSeriesId;
const tomorrow = (day: string): string => {
  const next = addDateOnlyDays(day, 1);
  validDate(next); return next;
};
const due = (series: TodoSeries, date: string): boolean => Boolean(series.template && series.schedule &&
  (series.activePeriods === null || series.activePeriods.some(period => date >= period.from && (period.to === null || date <= period.to))) &&
  isScheduleDueOn(series.schedule, date, 'once'));

export interface TodoRecurrenceInfo {
  seriesId: string | null;
  rule: RecurrenceRule | null;
  nextDate: string | null;
  revision: string[];
}

/** Rule changes and daily generation run through the existing serialized workspace writer.
 * Queries are read-only; the host explicitly asks for today's slots, never a viewed date. */
export class TodoRecurrence {
  constructor(private readonly query: TodoQuery,
    private readonly commands: Pick<TodoCommandService, 'prepareSeries' | 'materializeOccurrence'>,
    private readonly today: () => string = todayDateOnly, private readonly commandId: () => string = randomUUID) {}

  private context(todoId: string) {
    const todo = this.query.get(todoId);
    if (!todo || todo.occurrence?.skippedAt) return null;
    const seriesId = todo.occurrence?.seriesId ?? seriesFor(todoId);
    if (!nativeSeries.test(seriesId)) return null;
    const series = this.query.series(seriesId);
    if (!series && todo.occurrence) return null;
    return { todo, seriesId, series, revision: this.query.store.seriesHeads(seriesId) };
  }

  info(todoId: string): TodoRecurrenceInfo | null {
    const context = this.context(todoId);
    if (!context) return null;
    const { series, revision } = context;
    const today = this.today(); validDate(today);
    const rule = series?.schedule?.revisions.at(-1)?.rule ?? null;
    let nextDate: string | null = null;
    if (series && rule) {
      const effectiveFrom = series.schedule!.revisions.at(-1)!.effectiveFrom;
      const from = today < effectiveFrom ? effectiveFrom : today;
      for (const period of series.activePeriods ?? [{ from, to: null }]) {
        let date = nextRecurrenceDate(rule, from < period.from ? period.from : from);
        while (date && (!period.to || date <= period.to)) {
          if (!this.query.occurrence(series.seriesId, date)) { nextDate = date; break; }
          date = nextRecurrenceDate(rule, tomorrow(date));
        }
        if (nextDate) break;
      }
    }
    return { seriesId: series?.seriesId ?? null, rule, nextDate, revision };
  }

  setRule(todoId: string, draft: Partial<RecurrenceRule> | null, expectedRevision: string[]): Promise<void> {
    const target = this.query.get(todoId)?.occurrence?.seriesId ?? seriesFor(todoId);
    const expected = canonical([...expectedRevision].sort());
    return this.commands.prepareSeries(this.commandId(), target, expectedRevision, () => {
      const context = this.context(todoId);
      if (!context) throw Error('此待办不支持设置重复');
      const { todo, series, seriesId, revision } = context;
      if (seriesId !== target || canonical([...revision].sort()) !== expected)
        throw Error('重复规则已变更，请重新打开后再保存');
      if (!series && draft === null) return null;
      const today = this.today(); validDate(today);
      if (series) {
        // Don't rewrite today's obligation or the pinned version of existing slots.
        const latest = series.schedule?.revisions.at(-1);
        if (draft === null && latest?.rule === null) return null;
        const effectiveFrom = tomorrow(today);
        const rule = draft && normalizeRecurrenceDraft({ ...draft, carryover: false }, effectiveFrom);
        // The admission refresh and revision check above still run. Confirming
        // the same rule must not write another revision or move a pending start.
        if (latest && canonical(latest.rule) === canonical(rule)) return null;
        // Supersede a not-yet-effective edit, including a rule starting after
        // a future-dated original task. Prior immutable command versions remain.
        const schedule = series.schedule && { ...series.schedule,
          revisions: series.schedule.revisions.filter(item => item.effectiveFrom <= today) };
        return { kind: 'revise-series', seriesId, patch: {
          schedule: reviseRecurrence(schedule, rule, effectiveFrom, 'once'),
        } };
      }
      const anchor = todo.scheduledDate ?? today;
      const firstTodoId = todo.projectId !== null && this.canUseOriginal(todo) ? todo.todoId : undefined;
      const from = firstTodoId ? today : tomorrow(anchor > today ? anchor : today);
      const rule = normalizeRecurrenceDraft({ anchorDate: anchor, ...draft, carryover: false }, from);
      return { kind: 'create-series', input: {
        seriesId, domain: todo.projectId === null ? 'routine' : 'project', ...this.template(todo, seriesId),
        ...(firstTodoId ? { firstTodoId } : {}),
        schedule: reviseRecurrence(null, rule, from, 'once'), activePeriods: [{ from, to: null }],
      } };
    });
  }

  async materializeToday(runSlot: (write: () => Promise<Todo | null>) => Promise<Todo | null> = write => write(),
    allowQuantityWrites = true, canMaterialize: (seriesId: string) => boolean = () => true): Promise<Todo[]> {
    const date = this.today(); validDate(date);
    const generated: Todo[] = [];
    const pending = (seriesId: string): boolean => {
      if (!canMaterialize(seriesId)) return false;
      const series = this.query.series(seriesId);
      return Boolean(series && (allowQuantityWrites || !series.quantityTemplates) && due(series, date) && !this.query.occurrence(seriesId, date));
    };
    for (const { seriesId } of this.query.store.seriesSnapshot()) {
      if (this.today() !== date) break;
      if (!nativeSeries.test(seriesId) || !pending(seriesId)) continue;
      const todo = await runSlot(async () => {
        // Waiting for another writer may cross midnight or change this series.
        if (this.today() !== date || !pending(seriesId)) return null;
        const series = this.query.series(seriesId)!;
        const original = series.firstTodoId ? this.query.get(series.firstTodoId) : null;
        const first = original && original.projectId === series.template?.projectId && this.canUseOriginal(original)
          ? { todoId: original.todoId, template: this.template(original, seriesId) } : undefined;
        const receipt = await this.commands.materializeOccurrence(`daily-${occurrenceTodoId(seriesId, date)}`, seriesId, date, date, first);
        return receipt.todo;
      });
      if (todo) generated.push(todo);
    }
    return generated;
  }

  private canUseOriginal(todo: Todo): boolean {
    return !todo.deleted && !todo.occurrence && !todo.scheduledDate && todo.manualActualMinutes === undefined &&
      allNodes(todo).every(node => !node.completed && !node.completionUndo && !node.quantity?.current &&
        this.query.metricsForOwner({ kind: 'todo', todoId: node.todoId }).every(metric => metric.observations.every(item =>
          item.observationId === node.todoId + '-quantity-opening' && item.quantityOperation?.value === 0)));
  }

  private template(todo: Todo, seriesId: string): Pick<TodoSeries, 'template' | 'quantityTemplates'> {
    const quantityTemplates: SeriesQuantityTemplate[] = [];
    const reset = (node: TodoChild): TodoChild => {
      const todoId = node.todoId === todo.todoId ? seriesId : node.todoId;
      const quantityMetric = this.query.metricsForOwner({ kind: 'todo', todoId: node.todoId })
        .find(metric => metric.definition.valueSemantics === 'quantity-ledger')?.definition;
      if (quantityMetric && typeof quantityMetric.target === 'number' && quantityMetric.unitCode) {
        quantityTemplates.push({ todoId, target: quantityMetric.target, unitCode: quantityMetric.unitCode,
          workspaceTimeZone: quantityMetric.workspaceTimeZone });
      }
      const { completionUndo: _undo, ...fields } = node;
      return { ...fields, todoId, completed: false, completedAt: null,
        quantity: node.quantity && !quantityMetric ? { ...node.quantity, current: 0 } : null, children: node.children.map(reset) };
    };
    const { completionUndo: _undo, manualActualMinutes: _actual, occurrence: _occurrence, ...fields } = todo;
    const template = newTodo({ ...fields, ...reset(todo), scheduledDate: null, reminderAt: '', compatibility: {} });
    return { template, ...(quantityTemplates.length ? { quantityTemplates } : {}) };
  }
}
