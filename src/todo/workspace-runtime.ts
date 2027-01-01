import { TodoFileLog } from './file-log';
import { PortableTodoLog } from '../portable/workspace';
import { randomUUID } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { copy, validDate, type Todo } from './model';
import { TodoStore, TodoCommandService, TodoQuery, type TodoCommandReceipt, type TodoOrderExpectations } from './store';
import { smartFocusCleanupScope, type SmartFocusResourceCleanupRequest, type TodoRequest } from './transactions';
import type { RecurrenceRule } from '../data/recurrence';
import { TodoRecurrence, type TodoRecurrenceInfo } from './workspace-recurrence';
import { projectCanonicalPort } from './project-canonical-port';
import type { ProjectCanonicalPort } from './project-workspace';
import { todoWeekDates } from './week-dates';
import type { MetricDefinition, MetricObservation } from './metric-evaluator';
import type { MetricReceipt } from './store';
import type { MetricEvaluation } from './metric-evaluator';
import type { FocusSession } from '../focus/types';
import { evaluateMetric } from './metric-evaluator';
import { focusMetricObservations } from './project-focus-metric';
import {
  smartFocusOverrideReferencesResource,
  smartFocusTodoReferencesResource,
} from '../focus/smart-focus-references';
import type { SmartFocusOverride } from '../focus/smart-focus-rules';
export { todoWeekDates } from './week-dates';

export type TodoWorkspaceRoute = { kind: 'today' | 'calendar'; date: string }
  | { kind: 'planner'; anchor: string } | { kind: 'project'; projectId: string | null };
export interface TodoWorkspaceCommand {
  commandId: string; request: TodoRequest; expectedHeads: string[] | null;
  expectedOrderHeads?: TodoOrderExpectations;
  expectedScheduleHeads?: Record<string, string[]>;
}
export const TODO_ISOLATION_NOTICE = '仅隔离开发 · 测试确认协议不证明跨介质持久安全';


/** One lifecycle owner, one Store, one CommandService. No Vault discovery,
 * legacy reader, settings switch or independently persisted UI task list. */
export class TodoWorkspaceRuntime {
  readonly query: TodoQuery;
  readonly isolationNotice: string;
  private readonly store: TodoStore;
  private readonly commands: TodoCommandService;
  private readonly recurrence: TodoRecurrence;
  private tail: Promise<void> = Promise.resolve();
  private recurrenceTail: Promise<void> = Promise.resolve();
  private closing: Promise<void> | null = null;
  private stopped = false;
  private maintenanceTimer?: ReturnType<typeof setTimeout>;
  allowMaintenance: () => boolean = () => true;
  private maintenanceVersion = 0;
  cancelMaintenance(): void {
    this.maintenanceVersion++;
    if (this.maintenanceTimer !== undefined) clearTimeout(this.maintenanceTimer);
    this.maintenanceTimer = undefined;
  }
  private pendingWrite() {
    return this.store.log instanceof PortableTodoLog ? this.store.log.pendingMaintenance : undefined;
  }
  private deferMaintenance(): void {
    this.cancelMaintenance();
    const expected = this.pendingWrite();
    if (!expected || this.stopped) return;
    // Never resume an old writer merely because Windows fired a delayed
    // timeout after sleep. Losing focus invalidates even an already queued cut.
    const version = this.maintenanceVersion;
    const scheduled = Date.now();
    this.maintenanceTimer = setTimeout(() => {
      if (version !== this.maintenanceVersion) return;
      this.maintenanceTimer = undefined;
      if (expected === this.pendingWrite())
        void this.maintainHistory(scheduled).catch(error => console.error('[Todo] Idle archive deferred', error));
    }, 5000);
    this.maintenanceTimer.unref?.();
  }
  // This owner alone serializes the verified prefix, the cut and its adoption.
  // Opening or receiving a vault never grants permission for an idle write.
  maintainHistory(scheduled = Date.now()): Promise<boolean> {
    const version = this.maintenanceVersion;
    const expected = this.pendingWrite();
    if (!expected || this.stopped || this.status !== 'verified') return Promise.resolve(false);
    return this.enqueue(async () => {
      const log = this.store.log;
      const elapsed = Date.now() - scheduled;
      if (this.stopped || version !== this.maintenanceVersion || elapsed < 0 || elapsed > 15000 ||
          this.status !== 'verified' || !this.allowMaintenance() ||
          !(log instanceof PortableTodoLog) || expected !== log.pendingMaintenance || !this.store.historyDue(log.largeSuffix)) return false;
      if (!log.maintain(expected, () => this.store.portableCheckpoint())) return false;
      await this.store.refresh();
      return true;
    }, false, false);
  }
  private listeners = new Set<() => void>();
  private currentStatus: 'verified' | 'error' = 'verified';
  private readonly deletedSmartFocusResourceIds = new Set<string>();
  private constructor(log: TodoFileLog | PortableTodoLog, deviceId: string, readonly metricWritesDisabled = false, recurrenceToday?: () => string) {
    this.isolationNotice = log instanceof PortableTodoLog || log.confirmationPolicy() === 'single-machine' ? '' : TODO_ISOLATION_NOTICE;
    this.store = new TodoStore(log, { isDateLocked: () => false, allowAtomicV5: true, metricWritesDisabled,
      compactProjectObservations: log instanceof PortableTodoLog });
    this.query = new TodoQuery(this.store); this.commands = new TodoCommandService(this.store, deviceId);
    this.recurrence = new TodoRecurrence(this.query, this.commands, recurrenceToday);
  }
  static async open(options: { mode: 'isolated-development-only' | 'single-machine'; log: TodoFileLog; deviceId: string; metricWritesDisabled?: boolean; recurrenceToday?: () => string }): Promise<TodoWorkspaceRuntime> {
    const confirmation = options.log.confirmationPolicy();
    if (options.mode === 'single-machine') {
      if (confirmation !== 'single-machine') throw Error('The single-machine runtime requires local confirmation');
    } else {
      if (options.mode !== 'isolated-development-only') throw Error('Explicit single-machine or isolated development mode required');
      if (confirmation !== 'independent-authority') throw Error('Independent confirmation protocol required even in isolation');
    }
    const runtime = new TodoWorkspaceRuntime(options.log, options.deviceId, options.metricWritesDisabled, options.recurrenceToday); await runtime.refresh(); return runtime;
  }
  get status(): 'verified' | 'error' { return this.currentStatus; }
  pauseWrites(): void {
    this.cancelMaintenance();
    this.currentStatus = 'error';
    this.publish();
  }
  static async openPortable(log: PortableTodoLog, deviceId: string, recurrenceToday?: () => string): Promise<TodoWorkspaceRuntime> {
    if (!(log instanceof PortableTodoLog)) throw Error('Verified portable storage required');
    const runtime = new TodoWorkspaceRuntime(log,deviceId,false,recurrenceToday);
    await runtime.refresh();
    return runtime;
  }
  uncertainProjectOrders(): string[] { return this.store.uncertainProjectOrders(); }
  read(route: TodoWorkspaceRoute): Todo[] {
    if (route.kind === 'project') {
      if (route.projectId === null) return this.query.read({ projectId: null });
      const ids = this.store.projectOrder(route.projectId), byId = new Map(this.query.read({ projectId: route.projectId }).map(todo => [todo.todoId, todo]));
      const seen = new Set(ids);
      return [...ids.map(id => byId.get(id)).filter((todo): todo is Todo => Boolean(todo)),
        ...[...byId.values()].filter(todo => !seen.has(todo.todoId))];
    }
    if (route.kind === 'planner') { return todoWeekDates(route.anchor).flatMap(date => this.query.read({ date })); }
    validDate(route.date); return this.query.read({ date: route.date });
  }
  revision(todoId: string): string[] { return this.store.revision(todoId); }
  dateRevision(date: string): string[] { return this.store.dateRevision(date); }
  scheduleRevision(date: string): string[] { return this.store.scheduleRevision(date); }
  unscheduledRevision(projectId: string | null): string[] { return this.store.unscheduledRevision(projectId); }
  recurrenceInfo(todoId: string): TodoRecurrenceInfo | null { return this.recurrence.info(todoId); }
  saveRecurrence(todoId: string, rule: Partial<RecurrenceRule> | null, expectedRevision: string[]): Promise<void> {
    const captured = rule === null ? null : copy(rule), revision = [...expectedRevision];
    return this.enqueue(() => this.recurrence.setRule(todoId, captured, revision));
  }
  materializeTodayRecurrences(): Promise<Todo[]> {
    if (this.stopped) return Promise.reject(Error('Todo workspace is closed'));
    // Serialize day checks separately. Admit one occurrence at a time to the
    // existing writer, so a foreground save can run after the in-flight slot
    // instead of waiting for a whole day-start batch of durable writes.
    const batch = this.recurrenceTail.then(async () => {
      if (this.stopped) return [];
      await this.enqueue(() => this.store.refresh(), false);
      if (this.stopped) return [];
      const log = this.store.log;
      const generated = await this.recurrence.materializeToday(
        write => this.stopped ? Promise.resolve(null) : this.enqueue(write, false),
        !this.metricWritesDisabled,
        id => !(log instanceof PortableTodoLog) || log.canMaterialize(id),
      );
      if (!this.stopped) this.publish(); // Keep the normal single redraw for a day check.
      return generated;
    }).catch(error => {
      // An error from a queued operation is published by enqueue. Report a
      // planning error too, e.g. if we cannot obtain a valid current date.
      if (!this.stopped && this.currentStatus !== 'error') {
        this.currentStatus = 'error'; this.publish();
      }
      throw error;
    });
    this.recurrenceTail = batch.then(() => {}, () => {});
    return batch;
  }
  /** Project uses this exact existing Store/CommandService owner.
   * Project writes share this runtime's queue, lifecycle and subscribers. */
  projectPort(): ProjectCanonicalPort {
    const port = projectCanonicalPort(this.store, this.commands);
    return { ...port, commit: (commandId, operation) => this.enqueue(() => port.commit(commandId, operation)) };
  }
  createMetric(commandId: string, definition: MetricDefinition, initial: MetricObservation[] = []): Promise<MetricReceipt> {
    return this.enqueue(() => this.commands.createMetric(commandId, definition, initial));
  }
  recordMetric(commandId: string, metricId: string, observation: MetricObservation,
    expectedHeads = this.store.metricRevision(metricId)): Promise<MetricReceipt> {
    const captured = copy(observation);
    const heads = [...expectedHeads];
    return this.enqueue(() => this.commands.recordMetricObservation(commandId, metricId, captured, heads));
  }
  reviseMetric(commandId: string, metricId: string, definition: MetricDefinition, expectedRevision: number): Promise<MetricReceipt> {
    return this.enqueue(() => this.commands.reviseMetric(commandId, metricId, definition, expectedRevision,
      this.store.metricRevision(metricId)));
  }
  metricEvaluation(metricId: string, options: { asOf: string }): MetricEvaluation | null {
    const state = this.query.metric(metricId);
    return state ? evaluateMetric(state.definition, state.observations,
      { ...options, timeZone: state.definition.workspaceTimeZone }) : null;
  }
  projectMetricEvaluation(metricId: string, sessions: readonly FocusSession[], options: { asOf: string }): MetricEvaluation | null {
    const state = this.query.metric(metricId);
    if (!state) return null;
    const derived = state.definition.sourceMode === 'focus' || state.definition.sourceMode === 'mixed'
      ? focusMetricObservations(state.definition, sessions) : [];
    return evaluateMetric(state.definition, [...state.observations, ...derived],
      { ...options, timeZone: state.definition.workspaceTimeZone });
  }
  verifyProjectClose<T>(close: () => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.store.refresh();
      return close();
    });
  }
  removeSmartFocusResourceReferences(
    resourceId: string, assertAllowed: () => void, persistCatalog: () => Promise<void>,
  ): Promise<number> {
    return this.enqueue(async () => {
      assertAllowed();
      await this.store.refresh();

      const todos = this.store.snapshot().filter(todo => smartFocusTodoReferencesResource(todo, resourceId));
      const series = this.store.seriesSnapshot().filter(item =>
        item.template && smartFocusTodoReferencesResource(item.template, resourceId));
      const targets: SmartFocusResourceCleanupRequest['targets'] = [
        ...todos.map(todo => ({ kind: 'todo' as const, id: todo.todoId, expectedHeads: this.store.revision(todo.todoId) })),
        ...series.map(item => ({ kind: 'series' as const, id: item.seriesId, expectedHeads: this.store.seriesHeads(item.seriesId) })),
      ];
      targets.sort((a, b) => smartFocusCleanupScope(a) < smartFocusCleanupScope(b) ? -1 : 1);
      const total = targets.length;
      if (total) {
        try {
          await this.store.executeSmartFocusResourceCleanup(this.commands.deviceId, `sf-clean-${randomUUID()}`,
            { kind: 'smart-focus-resource-cleanup', resourceId, targets }, assertAllowed);
        } catch (error) {
          throw new Error(`无法确认待办与循环系列引用清理；资源仍保留，可在核查后重试。${error instanceof Error ? ` ${error.message}` : ""}`);
        }
      }

      // Recheck the whole confirmed projection: even a reference outside the batch
      // (e.g. a newly received Todo) must keep the catalog resource from being deleted.
      if (total) {
        const remainingTodos = this.store.snapshot().filter(todo => smartFocusTodoReferencesResource(todo, resourceId)).length;
        const remainingSeries = this.store.seriesSnapshot().filter(item =>
          item.template && smartFocusTodoReferencesResource(item.template, resourceId)).length;
        const remaining = remainingTodos + remainingSeries;
        if (remaining) throw new Error(`引用复核失败（仍有 ${remaining} 条待办/循环系列引用）；资源仍保留。`);
      }

      // Focus can start while Todo cleanup is in progress; fail closed immediately before catalog persistence.
      assertAllowed();
      try {
        await persistCatalog();
      } catch (error) {
        throw new Error(`已清理 ${total} 条待办/循环系列引用，但资源目录保存失败；资源仍保留，可再次点击删除重试。${error instanceof Error ? ` ${error.message}` : ""}`);
      }

      // The runtime queue serializes this fence with all later Todo writes from stale UI instances.
      this.deletedSmartFocusResourceIds.add(resourceId);
      return total;
    });
  }

  subscribe(listener: () => void): () => void {
    if (this.stopped) throw Error('Todo workspace is closed');
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
  private publish(): void {
    for (const listener of [...this.listeners]) {
      try { listener(); } catch (error) { console.error('[Todo isolated view] subscriber failed', error); }
    }
  }
  private enqueue<T>(work: () => Promise<T>, publishSuccess = true, reverify = true): Promise<T> {
    if (this.stopped) return Promise.reject(Error('Todo workspace is closed'));
    const pending = this.tail.then(async () => {
      const before = this.pendingWrite();
      try {
        const value = await work();
        if (before !== this.pendingWrite()) this.deferMaintenance();
        if (reverify) this.currentStatus = 'verified';
        if (publishSuccess) this.publish();
        return value;
      }
      catch (error) { this.currentStatus = 'error'; this.publish(); throw error; }
    });
    this.tail = pending.then(() => {}, () => {}); return pending;
  }
  private assertNoDeletedSmartFocusResourceReferences(request: TodoRequest): void {
    if (!this.deletedSmartFocusResourceIds.size) return;
    const overrides: Array<SmartFocusOverride | undefined> = [];
    if (request.kind === 'create' || request.kind === 'project-create') overrides.push(request.input.smartFocus);
    else if (request.kind === 'patch') overrides.push(request.patch.smartFocus);
    else if (request.kind === 'create-series') overrides.push(request.input.template?.smartFocus);
    else if (request.kind === 'revise-series') overrides.push(request.patch.template?.smartFocus);
    else if (request.kind === 'restore') overrides.push(this.store.lookup(request.todoId)?.smartFocus);
    for (const resourceId of this.deletedSmartFocusResourceIds) {
      if (overrides.some(override => smartFocusOverrideReferencesResource(override, resourceId)))
        throw new Error(`Smart Focus resource "${resourceId}" was deleted; refresh this Todo before saving.`);
    }
  }
  onCommandCommitted?: (kind: TodoWorkspaceCommand['request']['kind']) => void;

  submit(command: TodoWorkspaceCommand): Promise<TodoCommandReceipt> {
    // Freeze request/date/IDs/revision at admission, before another UI event or close.
    const captured = copy(command);
    return this.enqueue(() => {
      this.assertNoDeletedSmartFocusResourceReferences(captured.request);
      return this.commands.dispatch(captured.commandId, captured.request, captured.expectedHeads, captured.expectedOrderHeads, captured.expectedScheduleHeads).then(receipt => {
        this.onCommandCommitted?.(captured.request.kind);
        return receipt;
      });
    });
  }
  commandId(nonce: string): string { return this.store.commandId(nonce); }
  verifyCommandAbsent(commandId: string): Promise<boolean> {
    return this.enqueue(async () => {
      // Recovery needs a verified current projection and exact ID evidence.
      // A receipt can be superseded in every head, so heads alone cannot
      // establish absence. An unconfirmed reservation also makes readAll fail.
      await this.store.refresh();
      return this.store.canProveAbsent(this.commands.deviceId, commandId);
    });
  }
  refresh(): Promise<void> { return this.enqueue(() => this.store.refresh()); }
  /** Queue the handoff behind admitted writes. A later write must observe the
   * refreshed heads and cannot reuse an old selection's optimistic revision. */
  receiveVerified(proposal: PortableTodoLog, commit: () => void): Promise<void> {
    if (!(this.store.log instanceof PortableTodoLog) || !(proposal instanceof PortableTodoLog))
      throw new Error('Verified portable storage required');
    this.cancelMaintenance();
    return this.enqueue(() => this.store.receivePortable(proposal, commit));
  }
  close(): Promise<void> {
    this.stopped = true;
    this.cancelMaintenance();
    if (!this.closing) this.closing = Promise.all([this.tail, this.recurrenceTail]).then(() => { this.listeners.clear(); });
    return this.closing;
  }
}
