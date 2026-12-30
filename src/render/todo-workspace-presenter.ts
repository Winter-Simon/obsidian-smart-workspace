import { matchesTodo, type TodoFilter } from '../todo/query-index';
import { canonical, copy, newTodo, type Todo } from '../todo/model';
import { appendChild, cancelNodeCompletion, editChild, pathToNode, removeChild, reorderChildren, setNodeCompleted, setNodeQuantity } from '../todo/domain';
import type { TodoWorkspaceRuntime, TodoWorkspaceCommand } from '../todo/workspace-runtime';
import type { TodoCommandReceipt, TodoReceipt } from '../todo/store';
import type { OrderRequest, TodoRequest } from '../todo/transactions';
import type { TimeBlock } from '../todo/time-block';
import { orderScopeId, todoOrderScope, type TodoOrderScope } from '../todo/order';
import { isArrangementValidationError, planPlannerArrangement, type ArrangementRequest } from './planner-scheduling-guard';
import { newQuantityMetric } from '../todo/quantity-metric';
import { todayDateOnly } from '../utils/date';

export type TodoWorkspacePort = Pick<TodoWorkspaceRuntime, 'query' | 'revision' | 'dateRevision' | 'unscheduledRevision' | 'scheduleRevision' | 'submit' | 'refresh' | 'subscribe' | 'isolationNotice' | 'status'> & Partial<Pick<TodoWorkspaceRuntime, 'commandId' | 'projectPort' | 'read' | 'verifyCommandAbsent' | 'recordMetric' | 'createMetric' | 'reviseMetric' | 'metricEvaluation' | 'projectMetricEvaluation' | 'metricWritesDisabled' | 'verifyProjectClose' | 'recurrenceInfo' | 'saveRecurrence'>>;
interface Pending {
  command: TodoWorkspaceCommand; scope: string; state: 'pending' | 'error'; error: string;
  promise: Promise<TodoCommandReceipt>; predecessors: Map<string, Pending>; dispatched: boolean; discarded?: boolean;
  arrangeRejected?: boolean;
}
type ArrangementState = 'pending' | 'blocked' | 'resume' | 'retry' | 'review';
const orderRequest = (request: TodoRequest): request is OrderRequest => request.kind === 'reorder' || request.kind === 'reorder-unscheduled';
const orderScope = (request: OrderRequest): TodoOrderScope => request.kind === 'reorder'
  ? { date: request.date } : { date: null, projectId: request.projectId };
const todoOrderId = (todo: Todo | null): string | null => {
  const scope = todoOrderScope(todo); return scope && orderScopeId(scope);
};
/** Transient UI intents only. Confirmed entities always come from the injected
 * Query; preview functions never write a file, mutate that Query or become seed. */
export class TodoWorkspacePresenter {
  readonly runtime: TodoWorkspacePort;
  selectedId: string | null = null;
  selectedChildId: string | null = null;
  private selectionEpoch = 0;
  private pending = new Map<string, Pending>();
  readonly projectCaptures = new Map<string, { todo: Todo; failed: boolean; retry: () => void }>();
  private projectWrites = new Map<string, Promise<void>>();
  captureProject(projectId: string, todoId: string, title: string, write: () => Promise<unknown>): void {
    const entry = { todo: newTodo({ projectId, todoId, title, scheduledDate: null }), failed: false, retry: () => {
      if (!entry.failed) return;
      enqueue(true);
    } };
    const enqueue = (retry: boolean) => {
      entry.failed = false;
      const previous = this.projectWrites.get(projectId) ?? Promise.resolve();
      const next = previous.then(async () => {
        if (retry) await this.runtime.refresh();
        if (!this.runtime.query.get(todoId, true)) await write();
        this.projectCaptures.delete(todoId);
      }).catch(() => { entry.failed = true; }).finally(() => {
        if (this.projectWrites.get(projectId) === next) this.projectWrites.delete(projectId);
        this.notify();
      });
      this.projectWrites.set(projectId, next);
      this.notify();
    };
    this.projectCaptures.set(todoId, entry);
    enqueue(false);
  }
  private last = new Map<string, Pending>();
  private listeners = new Set<(change?: 'card-selection') => void>();
  private unsubscribe: () => void;
  private disposed = false;
  private options: { id: () => string; now: () => Date; retryDelays: number[] };
  private undoRecord: { id: string; before: Todo[]; timeBlock: TimeBlock | null; selected: boolean; epoch: number; deletion: Promise<TodoCommandReceipt>; restoration: Promise<void> | null } | null = null;
  constructor(runtime: TodoWorkspacePort, options: Partial<{ id: () => string; now: () => Date; retryDelays: number[] }> = {}) {
    this.runtime = runtime; this.options = { id: () => crypto.randomUUID(), now: () => new Date(), retryDelays: [250, 750], ...options };
    this.unsubscribe = runtime.subscribe(() => this.notify());
  }
  subscribe(listener: (change?: 'card-selection') => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private generation = 0;
  /** Selection alone never invalidates the visible calendar's data. */
  get projectionVersion(): number { return this.generation; }
  private notify(change?: 'card-selection', dataChanged = true): void {
    if (dataChanged) this.generation++;
    if (!this.disposed) for (const listener of this.listeners) {
      try { listener(change); } catch (error) { console.error('[Todo isolated UI] render failed', error); }
    }
  }
  select(id: string | null, childId: string | null = null, change?: 'card-selection'): void {
    this.selectedId = id;
    this.selectedChildId = childId;
    this.selectionEpoch++;
    this.notify(change, false);
  }
  get failures(): Array<{ command: TodoWorkspaceCommand; error: string }> { return [...this.pending.values()].filter(entry => entry.state === 'error').map(entry => ({ command: copy(entry.command), error: entry.error })); }
  get pendingCount(): number { return [...this.pending.values()].filter(entry => entry.state === 'pending').length; }
  get arrangements(): Array<{ commandId: string; request: ArrangementRequest; state: ArrangementState; error: string }> {
    return [...this.pending.values()].flatMap(entry => {
      const { commandId, request } = entry.command;
      return request.kind === 'arrange' ? [{ commandId, request: copy(request), state: this.arrangementState(entry), error: entry.error }] : [];
    });
  }
  private arrangementState(entry: Pending): ArrangementState {
    if (entry.state === 'pending') return 'pending';
    if (entry.dispatched) return entry.arrangeRejected ? 'review' : 'retry';
    const predecessors = [...entry.predecessors.values()];
    if (predecessors.some(previous => this.pending.get(previous.command.commandId) === previous)) return 'blocked';
    return predecessors.some(previous => previous.discarded) ? 'review' : 'resume';
  }
  isPending(id: string): boolean { return [...this.pending.values()].some(entry => {
    const request = entry.command.request;
    if (entry.state !== 'pending') return false;
    if ('todoId' in request) return request.todoId === id;
    if (request.kind === 'create') return request.input.todoId === id;
    if (request.kind === 'metric-create') return request.definition.metricId === id;
    return request.kind === 'metric-revise' || request.kind === 'metric-observe' ? request.metricId === id : false;
  }); }
  hasUndo(): boolean { return this.undoRecord !== null; }
  private scope(request: TodoRequest): string {
    if (orderRequest(request)) return orderScopeId(orderScope(request));
    if (request.kind === 'create') return `todo:${request.input.todoId}`;
    if (request.kind === 'metric-create') return `metric:${request.definition.metricId}`;
    if (request.kind === 'metric-revise' || request.kind === 'metric-observe') return `metric:${request.metricId}`;
    if ('todoId' in request) return `todo:${request.todoId}`;
    throw Error('Series definition editing uses the domain service, not this task surface');
  }
  private heads(request: TodoRequest): string[] | null {
    if (request.kind === 'create') return null;
    if (request.kind === 'metric-create') return null;
    if (request.kind === 'metric-revise' || request.kind === 'metric-observe') return this.runtime.query.store.metricRevision(request.metricId);
    if (request.kind === 'reorder') return this.runtime.dateRevision(request.date);
    if (request.kind === 'reorder-unscheduled') return this.runtime.unscheduledRevision(request.projectId);
    if ('todoId' in request) return this.runtime.revision(request.todoId);
    return null;
  }
  private membershipScopes(request: TodoRequest, before: Todo | null): TodoOrderScope[] | undefined {
    if (request.kind === 'create') {
      const scope = todoOrderScope(newTodo(request.input)); return scope ? [scope] : [];
    }
    if (request.kind !== 'delete' && request.kind !== 'restore' && request.kind !== 'skip' && request.kind !== 'schedule' && request.kind !== 'arrange' &&
        !(request.kind === 'patch' && ('scheduledDate' in request.patch || 'projectId' in request.patch))) return;
    const tombstone = request.kind === 'restore' ? this.runtime.query.get(request.todoId, true) : null;
    const after = tombstone ? { ...tombstone, deleted: false }
      : !before || request.kind === 'delete' || request.kind === 'skip' ? null
      : request.kind === 'schedule' || request.kind === 'arrange' ? { ...before, scheduledDate: request.date }
      : request.kind === 'patch' ? { ...before, ...request.patch } : before;
    if (todoOrderId(before) === todoOrderId(after)) return [];
    return [todoOrderScope(before), todoOrderScope(after)].filter((scope): scope is TodoOrderScope => scope !== null);
  }
  timeBlockFor(todoId: string): TimeBlock | null {
    let block = this.runtime.query.timeBlock(todoId);
    if (this.undoRecord?.id === todoId && !block) block = this.undoRecord.timeBlock ? copy(this.undoRecord.timeBlock) : null;
    for (const entry of this.pending.values()) {
      if (entry.state === 'error') continue;
      const request = entry.command.request;
      if (!('todoId' in request) || request.todoId !== todoId) continue;
      if (request.kind === 'arrange') block = request.block ? { todoId, ...copy(request.block) } : null;
      else if (request.kind === 'set-time-block') block = { todoId, ...copy(request.block) };
      else if (request.kind === 'clear-time-block' || request.kind === 'delete' || request.kind === 'skip') block = null;
      else if (request.kind === 'schedule' && request.date === null) block = null;
      else if (request.kind === 'patch' && request.patch.scheduledDate === null) block = null;
      else if (request.kind === 'restore' && this.undoRecord?.id === todoId && this.undoRecord.timeBlock)
        block = copy(this.undoRecord.timeBlock);
    }
    return block;
  }
  private scheduleDates(request: TodoRequest, before: Todo | null): string[] {
    if (!('todoId' in request)) return [];
    const todoId = request.todoId;
    // SW-009 v5 always expects BOTH old and target schedule-day heads, even
    // when the original/new TimeBlock is null, or the date is unchanged.
    if (request.kind === 'arrange') return [...new Set(
      [before?.scheduledDate, request.date].filter((date): date is string => typeof date === 'string')
    )];
    const block = this.timeBlockFor(todoId);
    if (request.kind === 'set-time-block') return before?.scheduledDate ? [before.scheduledDate] : [];
    if (request.kind === 'clear-time-block') return block && before?.scheduledDate ? [before.scheduledDate] : [];
    if (!block) return [];
    if (request.kind === 'delete' || request.kind === 'skip') return before?.scheduledDate ? [before.scheduledDate] : [];
    if (request.kind === 'restore') return before?.scheduledDate ? [before.scheduledDate] : [];
    if (request.kind === 'schedule' && before?.scheduledDate !== request.date)
      return [...new Set([before?.scheduledDate, request.date].filter((date): date is string => typeof date === 'string'))];
    if (request.kind === 'patch' && request.patch.scheduledDate !== undefined && before?.scheduledDate !== request.patch.scheduledDate)
      return [...new Set([before?.scheduledDate, request.patch.scheduledDate].filter((date): date is string => typeof date === 'string'))];
    return [];
  }
  send(request: TodoRequest, expectedHeads?: string[] | null): Promise<TodoCommandReceipt> {
    if (this.disposed) return Promise.reject(Error('Task surface is disposed'));
    const captured = copy(request), scope = this.scope(captured);
    const todoId = 'todoId' in captured ? captured.todoId : null;
    // A follow-up drop starts at the position currently on screen. Its
    // prerequisite receipts advance the corresponding guards before dispatch.
    const projected = todoId ? this.task(todoId) ?? null : null;
    const membership = this.membershipScopes(captured, projected);
    const nonce = this.options.id();
    const command: TodoWorkspaceCommand = { commandId: this.runtime.commandId?.(nonce) ?? nonce, request: captured,
      expectedHeads: copy(expectedHeads === undefined ? this.heads(captured) : expectedHeads) };
    if (membership) command.expectedOrderHeads = Object.fromEntries(membership.map(order => [
      orderScopeId(order), order.date === null ? this.runtime.unscheduledRevision(order.projectId) : this.runtime.dateRevision(order.date)
    ]));
    const beforeSchedule = projected ?? (todoId ? this.runtime.query.get(todoId, true) : null);
    command.expectedScheduleHeads = Object.fromEntries(this.scheduleDates(captured, beforeSchedule).map(date => [date, this.runtime.scheduleRevision(date)]));
    const predecessors = new Map<string, Pending>();
    const entry: Pending = { command, scope, predecessors, state: 'pending', error: '', dispatched: false, promise: Promise.resolve(null as unknown as TodoCommandReceipt) };
    this.pending.set(command.commandId, entry);
    for (const key of [scope, ...Object.keys(command.expectedOrderHeads ?? {}), ...Object.keys(command.expectedScheduleHeads ?? {}).map(date => `schedule-day:${date}`)]) {
      let previous = this.last.get(key);
      if (captured.kind === 'arrange') {
        // A new gesture can proceed past a definitively rejected or never
        // dispatched arrangement. Follow that scope back to any uncertain
        // write so that a new command cannot sidestep an unknown outcome.
        while (previous?.command.request.kind === 'arrange' && previous.state === 'error' &&
          (!previous.dispatched || previous.arrangeRejected)) previous = previous.predecessors.get(key);
      }
      if (previous && this.pending.get(previous.command.commandId) === previous) predecessors.set(key, previous);
      this.last.set(key, entry);
    }
    entry.promise = this.execute(entry); this.notify(); return entry.promise;
  }
  private unlink(entry: Pending): void {
    for (const key of [entry.scope, ...Object.keys(entry.command.expectedOrderHeads ?? {}), ...Object.keys(entry.command.expectedScheduleHeads ?? {}).map(date => `schedule-day:${date}`)]) {
      if (this.last.get(key) !== entry) continue;
      let previous = entry.predecessors.get(key);
      while (previous?.discarded) previous = previous.predecessors.get(key);
      if (previous && this.pending.has(previous.command.commandId)) this.last.set(key, previous);
      else this.last.delete(key);
    }
  }
  private async execute(entry: Pending): Promise<TodoCommandReceipt> {
    try {
      if (!entry.dispatched) {
        const { command } = entry;
        const receipts = await Promise.all([...entry.predecessors].map(async ([scope, previous]) => {
          try {
            if (previous.discarded) throw Error('Discarded operation');
            return [scope, (await previous.promise).eventId] as const;
          } catch { throw Error('A prior local operation is unconfirmed'); }
        }));
        for (const [scope, eventId] of receipts) {
          // Only the exact receipt of the queued local predecessor can advance
          // a guard. Other heads stay captured, and the Store verifies all of
          // them under its locks. A dispatched command never changes.
          const heads = [eventId];
          if (scope === entry.scope) {
            if (command.request.kind !== 'arrange' && canonical(this.heads(command.request)) !== canonical(heads))
              throw Error('Task revision changed outside the queued local intent');
            command.expectedHeads = heads;
          } else if (scope.startsWith('schedule-day:')) {
            const date = scope.slice('schedule-day:'.length);
            command.expectedScheduleHeads![date] = heads;
          } else {
            // Each membership write verifies its own scope heads under the Store lock.
            // Its receipt therefore proves the next head without adopting an external write.
            command.expectedOrderHeads![scope] = heads;
          }
        }
        if (orderRequest(command.request)) {
          const key = entry.scope;
          if (canonical(this.heads(command.request)) !== canonical(command.expectedHeads))
            throw Error('Todo order revision changed outside the queued local intent');
          const confirmed = this.runtime.query.read(orderScope(command.request)).filter(todo => todoOrderId(todo) === key).map(todo => todo.todoId);
          if (canonical([...command.request.ids].sort()) !== canonical(confirmed.sort()))
            throw Error('Todo order membership changed; saved order was not overwritten');
        }
      }
      entry.dispatched = true;
      for (let attempt = 0;; attempt++) {
        try {
          const receipt = await this.runtime.submit(copy(entry.command));
          this.pending.delete(entry.command.commandId); this.unlink(entry);
          this.notify(); return receipt;
        } catch (error) {
          const text = String(error);
          if (this.disposed || attempt >= this.options.retryDelays.length ||
              entry.command.request.kind === 'arrange' && isArrangementValidationError(error) ||
              /stale|conflict|checksum|unknown|pending|changed/i.test(text)) throw error;
          await new Promise(resolve => window.setTimeout(resolve, this.options.retryDelays[attempt]));
        }
      }
    } catch (error) {
      entry.arrangeRejected = false;
      if (entry.command.request.kind === 'arrange' && entry.dispatched && isArrangementValidationError(error)) {
        try { entry.arrangeRejected = await this.runtime.verifyCommandAbsent?.(entry.command.commandId) === true; }
        catch { /* An unverifiable outcome must still retry the original command. */ }
      }
      entry.state = 'error'; entry.error = String(error);
      this.notify(); throw error;
    }
  }
  retry(commandId: string): Promise<TodoCommandReceipt> {
    const entry = this.pending.get(commandId); if (!entry) return Promise.reject(Error('No retained failed command'));
    if (entry.state === 'pending') return entry.promise;
    entry.state = 'pending'; entry.error = ''; entry.promise = this.execute(entry); this.notify(); return entry.promise;
  }
  async confirmArrangement(commandId: string): Promise<TodoCommandReceipt | null> {
    const entry = this.pending.get(commandId);
    if (!entry || entry.command.request.kind !== 'arrange' || this.arrangementState(entry) !== 'review')
      throw Error('请先确认原排期的写入结果');
    const { todoId, date, block, placement } = entry.command.request;
    const todo = this.runtime.query.get(todoId);
    if (!todo) throw Error('原任务已不存在，不能重新安排');
    if (placement) {
      const anchor = this.runtime.query.get(placement.anchorId);
      if (!anchor || anchor.scheduledDate !== date || anchor.completed !== todo.completed)
        throw Error('目标位置已改变，请撤销此条失败记录后重新拖动');
    }
    const intent = planPlannerArrangement(todo, this.runtime.query.timeBlock(todoId), date, block,
      () => this.options.now().toISOString(), placement);
    if (intent.kind === 'blocked') throw Error(intent.reason);
    this.discard(commandId);
    return intent.kind === 'single' ? this.send(intent.request) : null;
  }
  discard(commandId: string): void {
    const entry = this.pending.get(commandId); if (!entry) return;
    if (entry.state !== 'error') throw Error('An in-flight write cannot be cancelled by discarding a UI intent');
    if (entry.command.request.kind === 'arrange' && entry.dispatched && !entry.arrangeRejected)
      throw Error('请先确认原排期的写入结果');
    entry.discarded = true; this.pending.delete(commandId); this.unlink(entry); this.notify();
  }
  async drain(): Promise<void> {
    const outcomes = await Promise.allSettled([...this.projectWrites.values(), ...[...this.pending.values()].map(entry => entry.promise)]);
    const errors = outcomes.flatMap((outcome): unknown[] => outcome.status === 'rejected' ? [outcome.reason] : []);
    if ([...this.projectCaptures.values()].some(entry => entry.failed)) errors.push(Error('项目待办尚未保存'));
    if (errors.length) throw new AggregateError(errors, 'Unconfirmed UI operations retained');
  }
  /** A date or project query must also include roots about to enter that scope.
   * Include them before sorting and projecting, then filter the pending result. */
  tasks(filter?: TodoFilter): Todo[] {
    const moving: string[] = [];
    if (filter) for (const { command: { request }, state } of this.pending.values()) {
      if (state !== 'error' && 'todoId' in request && (!filter.rootId || request.todoId === filter.rootId))
        moving.push(request.todoId);
    }
    let tasks = this.runtime.query.read(moving.length ? { ...filter, alsoRead:moving } : filter);
    for (const entry of this.pending.values()) {
      const request = entry.command.request;
      if (entry.state === 'error' && request.kind !== 'create') continue;
      if (request.kind === 'create') { if (!tasks.some(todo => todo.todoId === request.input.todoId)) { const todo = newTodo(request.input); tasks = request.insertAtFront ? [todo, ...tasks] : [...tasks, todo]; } continue; }
      if (request.kind === 'restore') {
        const previous = this.undoRecord?.before.find(todo => todo.todoId === request.todoId);
        if (previous && !tasks.some(todo => todo.todoId === request.todoId)) tasks = [...tasks, copy(previous)];
        continue;
      }
      if (orderRequest(request)) {
        const key = orderScopeId(orderScope(request));
        const ranks = new Map(request.ids.map((id, i) => [id, i]));
        const members = tasks.filter(todo => todoOrderId(todo) === key)
          .sort((a, b) => (ranks.get(a.todoId) ?? Infinity) - (ranks.get(b.todoId) ?? Infinity));
        let index = 0; tasks = tasks.map(todo => todoOrderId(todo) === key ? members[index++] : todo); continue;
      }
      if (!('todoId' in request)) continue;
      let entering: Todo | undefined;
      tasks = tasks.flatMap(todo => {
        if (todo.todoId !== request.todoId) return [todo];
        try {
          switch (request.kind) {
            case 'delete': return [];
            case 'skip': return [];
            case 'patch':
            case 'schedule':
            case 'arrange': {
              const next = { ...copy(todo), ...(request.kind === 'patch' ? copy(request.patch) : { scheduledDate: request.date }) };
              if (todoOrderId(next) === todoOrderId(todo)) return [next];
              entering = next; return [];
            }
            case 'complete': return [setNodeCompleted(todo, request.targetId, request.completed, request.at)];
            case 'cancel-completion': return [cancelNodeCompletion(todo, request.targetId, request.at)];
            case 'add-child': return pathToNode(todo, request.child.todoId).length ? [todo] : [appendChild(todo, request.parentId, request.child, request.at)];
            case 'edit-child': return [editChild(todo, request.targetId, request.patch)];
            case 'remove-child': return pathToNode(todo, request.targetId).length ? [removeChild(todo, request.targetId, request.at)] : [todo];
            case 'reorder-children': return [reorderChildren(todo, request.parentId, request.ids)];
            case 'quantity': return [setNodeQuantity(todo, request.targetId, request.current, request.at)];
            default: return [todo];
          }
        } catch { return [todo]; } // Preview is disposable; the domain still rejects the actual request.
      });
      if (entering) {
        const placement = request.kind === 'arrange' ? request.placement : undefined;
        const index = request.kind === 'arrange' && placement
          ? tasks.findIndex(todo => todo.todoId === placement.anchorId && todo.scheduledDate === request.date) : -1;
        if (index < 0) tasks.push(entering);
        else tasks.splice(index + (placement?.side === 'after' ? 1 : 0), 0, entering);
      }
    }
    return filter ? tasks.filter(todo => matchesTodo(todo, filter)) : tasks;
  }
  task(rootId: string): Todo | undefined { return this.tasks({ rootId })[0]; }
  timeBlocks(date?: string, projectedTodos?: readonly Todo[]): TimeBlock[] {
    const blocks = new Map(this.runtime.query.timeBlocks().map(block => [block.todoId, copy(block)]));
    for (const entry of this.pending.values()) {
      if (entry.state === 'error') continue;
      const request = entry.command.request;
      if (!('todoId' in request)) continue;
      if (request.kind === 'arrange') {
        if (request.block) blocks.set(request.todoId, { todoId: request.todoId, ...copy(request.block) });
        else blocks.delete(request.todoId);
      } else if (request.kind === 'set-time-block') blocks.set(request.todoId, { todoId: request.todoId, ...copy(request.block) });
      else if (request.kind === 'clear-time-block' || request.kind === 'delete' || request.kind === 'skip') blocks.delete(request.todoId);
      else if (request.kind === 'schedule' && request.date === null) blocks.delete(request.todoId);
      else if (request.kind === 'patch' && request.patch.scheduledDate === null) blocks.delete(request.todoId);
      else if (request.kind === 'restore' && this.undoRecord?.id === request.todoId && this.undoRecord.timeBlock)
        blocks.set(request.todoId, copy(this.undoRecord.timeBlock));
    }
    const tasks = new Map((projectedTodos ?? this.tasks()).map(todo => [todo.todoId, todo]));
    return [...blocks.values()].filter(block => {
      const todo = tasks.get(block.todoId);
      return Boolean(todo && todo.scheduledDate !== null && (date === undefined || todo.scheduledDate === date));
    }).sort((a, b) => {
      const aDate = tasks.get(a.todoId)?.scheduledDate ?? '', bDate = tasks.get(b.todoId)?.scheduledDate ?? '';
      return aDate.localeCompare(bDate) || a.startMinute - b.startMinute || a.todoId.localeCompare(b.todoId);
    });
  }
  createToday(title: string): Promise<TodoReceipt> {
    const now = this.options.now(), date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return this.send({ kind: 'create', input: { todoId: this.options.id(), title: title.trim(), scheduledDate: date, projectId: null }, insertAtFront: true }) as Promise<TodoReceipt>;
  }
  createUnscheduled(title: string): Promise<TodoReceipt> {
    // SW-009 v5: membershipScopes() captures unscheduled:null heads at admission;
    // send() freezes the single create intent, then retries its exact command.
    // Local consecutive creates wait for the prior scope receipt before dispatch.
    return this.send({ kind: 'create',
      input: { todoId: this.options.id(), title: title.trim(), scheduledDate: null, projectId: null },
      insertAtFront: true }) as Promise<TodoReceipt>;
  }
  /** Hand off to the same retained command queue used by quick capture.
   * A failed write is retried by command ID, never by resubmitting the form. */
  captureCalendar(title: string, date: string, reminderAt = ''): void {
    if (this.disposed) throw Error('Task surface is disposed');
    const save = this.send({ kind: 'create', insertAtFront: true, input: {
      todoId: this.options.id(), title: title.trim(), scheduledDate: date, projectId: null, reminderAt,
    } });
    void save.catch(() => { /* The shared failure panel owns retry and discard. */ });
  }
  get savingDatedTask(): { date: string; title: string } | undefined {
    let latest: { date: string; title: string } | undefined;
    for (const { state, command: { request } } of this.pending.values()) {
      if (state === 'pending' && request.kind === 'create' && request.input.scheduledDate)
        latest = { date: request.input.scheduledDate, title: request.input.title };
    }
    return latest;
  }
  createForDate(title: string, date: string, reminderAt = ''): Promise<TodoReceipt> {
    return this.send({ kind: 'create', input: {
      todoId: this.options.id(), title: title.trim(), scheduledDate: date, projectId: null, reminderAt,
    } }) as Promise<TodoReceipt>;
  }
  addChild(rootId: string, parentId: string, title: string, quantity?: { target: number; unit: string }): Promise<TodoCommandReceipt> {
    const todoId = this.options.id(), at = this.options.now().toISOString();
    const metric = quantity && newQuantityMetric({ todoId, name: title, target: quantity.target,
      unitCode: quantity.unit, workspaceTimeZone: this.runtime.query.workspaceTimeZone() ??
        Intl.DateTimeFormat().resolvedOptions().timeZone, at });
    return this.send({ kind: 'add-child', todoId: rootId, parentId,
      child: { todoId, title: title.trim() }, at,
      ...(metric ? { initialQuantityMetric: metric.definition,
        initialQuantityObservations: [metric.openingObservation] } : {}) });
  }
  toggle(rootId: string, targetId: string, manualActualMinutes?: number): Promise<TodoCommandReceipt> {
    const todo = this.task(rootId), target = todo && pathToNode(todo, targetId).at(-1); if (!target) return Promise.reject(Error('Task is missing'));
    const now = this.options.now(), at = now.toISOString();
    const origin = todo.occurrence?.originScheduledDate;
    const on = origin ? todayDateOnly(now) : undefined;
    if (origin && on && on < origin) return Promise.reject(Error('还未到本次重复日期'));
    const occurrenceDate = on ? { on } : {};
    return this.send(target.completed
      ? { kind: 'cancel-completion', todoId: rootId, targetId, at, ...occurrenceDate }
      : { kind: 'complete', todoId: rootId, targetId, completed: true, at, ...occurrenceDate,
          ...(manualActualMinutes === undefined ? {} : { manualActualMinutes }) });
  }
  remove(id: string): Promise<TodoCommandReceipt> {
    const before = this.tasks({rootId:id}), selected = this.selectedId === id;
    if (selected) { this.selectedId = null; this.selectedChildId = null; this.selectionEpoch++; }
    const timeBlock = this.runtime.query.timeBlock(id);
    const deletion = this.send({ kind: 'delete', todoId: id });
    this.undoRecord = { id, before, timeBlock, selected, epoch: this.selectionEpoch, deletion, restoration: null }; this.notify(); return deletion;
  }
  undo(): Promise<void> {
    const record = this.undoRecord; if (!record) return Promise.resolve(); if (record.restoration) return record.restoration;
    record.restoration = (async () => {
      const receipt = await record.deletion;
      await this.send({ kind: 'restore', todoId: record.id }, [receipt.eventId]);
      if (record.selected && this.selectedId === null && this.selectionEpoch === record.epoch) this.select(record.id);
    })(); return record.restoration;
  }
  dispose(): void { this.disposed = true; this.unsubscribe(); this.listeners.clear(); }
}
