import { attachFocusStartProbe, type FocusStartProbe } from "./start-latency-probe";
import { noteWithReflection } from "./journal-rule";
import { FocusStore } from "./store";
import { captureTodoTimeBudget } from "./todo-time-budget";
import { effectiveSeconds, finishPhase, focusClock, newFocusPhase, nextBreak, phaseSeconds } from "./time";
import { normalizeFocusPlan, type ActiveFocusState, type FocusPlan, type FocusRecoveryChoice, type FocusSession, type FocusSource, type FocusJournalMode, type DiaryWriteRequest } from "./types";
import { assertFocusRuntimeInvariant, assertFocusRuntimeTransition, focusRuntimeKind, type FocusRuntimeKind } from "./runtime-state";
import { dueStopwatchReminder, type StopwatchReminderKind } from "./time-trace";
import { applySmartTransition, closeSmartPhase, phasePauseIntervals, smartPhasePaused } from "./smart-focus-clock";
import { enableSmartFocus, smartObserve, smartTick, disableSmartFocus, normalizeSmartGraceMs, type SmartObservation } from "./smart-focus-policy";
import { normalizeSmartFocusOverride, type SmartFocusOverride } from "./smart-focus-rules";
import type { ResolvedSmartFocusStrategy } from "./smart-focus-catalog";

export const FOCUS_SUSPICIOUS_GAP_MS = 120_000;
export const FOCUS_HEARTBEAT_PERSIST_MS = 5_000;
export type FocusPerformanceMetricName = "queue-wait" | "command-execution" | "persistence" | "notification" | "heartbeat-drift" | "recovery" | "ui-update" | "launcher-prepare" | "launcher-open" | "todo-budget";
export interface FocusPerformanceDistribution { count: number; p50: number; p95: number; p99: number; max: number; }
export interface FocusPerformanceDiagnostics {
  maxQueueDepth: number;
  heartbeatCount: number;
  persistenceCount: number;
  persistenceFailures: number;
  persistencePending: boolean;
  metrics: Partial<Record<FocusPerformanceMetricName, FocusPerformanceDistribution>>;
}
export interface FocusJournal {
  hasLegacyProjection?(id: string): Promise<boolean>;
  project(session: FocusSession): Promise<FocusSession["journal"]>;
  remove(session: FocusSession): Promise<void>;
}
export type FocusEvent = "changed" | "tick" | "focus-target" | "round-complete" | "break-target" | "recovery" | "history" | "journal-pending" | "persistence-pending" | "persistence-saved";

/** Plugin lifetime owner. Every mutation is serialized and durable before publication. */
export class FocusController {
  private current: ActiveFocusState | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pendingDiaryCount = 0;
  private uncertainDiaryCount = 0;
  get journalStatus() { return { pending: this.pendingDiaryCount, uncertain: this.uncertainDiaryCount }; }
  private readonly pendingTodoBudgetTasks = new Set<Promise<void>>();
  private listeners = new Set<(event: FocusEvent) => void>();
  private ready = false;
  readonly store: FocusStore;
  private journal: FocusJournal;
  private now: () => number;
  private defaultWallClock: () => number;
  private monotonicNow: () => number;
  private useMonotonicClock: boolean;
  private clockAnchor: { wall: number; monotonic: number } | null = null;
  private id: () => string;
  private lastPersistedHeartbeatAt = 0;
  private heartbeatTask: Promise<void> | null = null;
  private pendingActivePersist: ActiveFocusState | null | undefined;
  private pendingArchiveSession: FocusSession | undefined;
  private persistenceRetryDelayMs = 1_000;
  private nextPersistenceRetryAt = 0;
  private archiveRetryDelayMs = 1_000;
  private nextArchiveRetryAt = 0;
  private pendingCommands = 0;
  private maxQueueDepth = 0;
  private heartbeatCount = 0;
  private persistenceCount = 0;
  private persistenceFailures = 0;
  private performanceSamples = new Map<FocusPerformanceMetricName, number[]>();
  constructor(store: FocusStore, journal: FocusJournal, now?: () => number, id: () => string = () => crypto.randomUUID(), monotonicNow?: () => number,
    private readonly resolveTaskPolicy?: (todo: SmartFocusOverride) => ResolvedSmartFocusStrategy | undefined) {
    this.store = store; this.journal = journal; this.now = now ?? Date.now; this.defaultWallClock = this.now; this.id = id;
    this.monotonicNow = monotonicNow ?? (() => performance.now());
    this.useMonotonicClock = now === undefined || monotonicNow !== undefined;
  }
  get active(): ActiveFocusState | null { return this.current ? structuredClone(this.current) : null; }
  get lifecycle(): FocusRuntimeKind { return focusRuntimeKind(this.current); }
  get persistencePending(): boolean { return this.pendingActivePersist !== undefined || this.pendingArchiveSession !== undefined; }
  get seconds(): number { return this.current ? effectiveSeconds(this.current, this.runtimeNow()) : 0; }
  get clock(): string { return this.current ? focusClock(this.current, this.runtimeNow()) : ""; }
  get performanceDiagnostics(): FocusPerformanceDiagnostics {
    const metrics: FocusPerformanceDiagnostics["metrics"] = {};
    for (const [name, samples] of this.performanceSamples) {
      if (!samples.length) continue;
      const sorted = [...samples].sort((a, b) => a - b);
      const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;
      metrics[name] = { count: sorted.length, p50: at(.5), p95: at(.95), p99: at(.99), max: sorted.at(-1) ?? 0 };
    }
    return { maxQueueDepth: this.maxQueueDepth, heartbeatCount: this.heartbeatCount, persistenceCount: this.persistenceCount, persistenceFailures: this.persistenceFailures, persistencePending: this.persistencePending, metrics };
  }
  recordPerformance(name: FocusPerformanceMetricName, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const samples = this.performanceSamples.get(name) ?? [];
    samples.push(durationMs);
    if (samples.length > 512) samples.shift();
    this.performanceSamples.set(name, samples);
  }
  private runtimeNow(): number {
    if (!this.useMonotonicClock || this.now !== this.defaultWallClock || !this.clockAnchor) return this.now();
    return this.clockAnchor.wall + Math.max(0, this.monotonicNow() - this.clockAnchor.monotonic);
  }
  private anchorRuntimeClock(wall = this.now()): void {
    this.clockAnchor = this.useMonotonicClock ? { wall, monotonic: this.monotonicNow() } : null;
  }
  subscribe(listener: (event: FocusEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  async drain(): Promise<void> {
    for (;;) {
      const queue = this.queue;
      await queue;
      await Promise.all(this.pendingTodoBudgetTasks);
      if (queue === this.queue && this.pendingTodoBudgetTasks.size === 0) return;
    }
  }
  private emit(event: FocusEvent): void {
    const started = performance.now();
    for (const listener of this.listeners) { try { listener(event); } catch { /* A presentation failure cannot invalidate a committed session. */ } }
    this.recordPerformance("notification", performance.now() - started);
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const queuedAt = performance.now();
    this.pendingCommands++;
    this.maxQueueDepth = Math.max(this.maxQueueDepth, Math.max(0, this.pendingCommands - 1));
    const work = this.queue.then(async () => {
      this.recordPerformance("queue-wait", performance.now() - queuedAt);
      const started = performance.now();
      try { return await operation(); }
      finally {
        this.recordPerformance("command-execution", performance.now() - started);
        this.pendingCommands--;
      }
    });
    this.queue = work.catch(() => {});
    return work;
  }
  async initialize(options: { deferJournal?: boolean } = {}): Promise<void> {
    return this.serial(async () => {
      const loaded = await this.store.active();
      assertFocusRuntimeInvariant(loaded);
      this.current = loaded;
      this.clockAnchor = null;
      this.ready = true;
      if (this.current?.session.endedAt !== null && this.current) {
        // A process may have exited after the durable finish checkpoint but
        // before archive/active-marker cleanup. Keep startup available if the
        // archive adapter is still failing; heartbeat owns the bounded retry.
        try { await this.archiveAndClear(this.current.session); }
        catch { /* pendingArchiveSession retains the exact durable finish intent. */ }
      } else if (this.current) {
        // Reload/restart closes the stale native window, but the persisted Focus
        // remains recoverable. Require an explicit choice so the user can continue
        // from the previous timer, pause the offline gap, end at the last heartbeat,
        // or discard it instead of silently finalizing the session.
        const interrupted = structuredClone(this.current);
        interrupted.recoveryRequired = true;
        await this.commit(interrupted);
      }
      if (!options.deferJournal) await this.retryJournalInternal();
      this.emit("changed");
    });
  }
  private assertReady(): void { if (!this.ready) throw new Error("专注状态尚未加载。"); }
  private async commit(value: ActiveFocusState, probe?: FocusStartProbe): Promise<void> {
    assertFocusRuntimeInvariant(value);
    assertFocusRuntimeTransition(focusRuntimeKind(this.current), focusRuntimeKind(value));
    const started = performance.now();
    try {
      probe?.mark("active-write-start");
      await this.store.saveActive(value);
      probe?.mark("active-write-ok");
      this.persistenceCount++;
      this.pendingActivePersist = undefined;
      this.persistenceRetryDelayMs = 1_000;
      this.nextPersistenceRetryAt = 0;
      this.current = value;
      this.lastPersistedHeartbeatAt = value.lastHeartbeatAt;
    } catch (error) {
      this.persistenceFailures++;
      probe?.mark("active-write-error");
      this.pendingActivePersist = structuredClone(value);
      this.nextPersistenceRetryAt = performance.now() + this.persistenceRetryDelayMs;
      this.emit("persistence-pending");
      throw error;
    } finally { this.recordPerformance("persistence", performance.now() - started); }
    if (probe) attachFocusStartProbe(this, probe);
    this.emit("changed");
    probe?.mark("changed-end");
  }
  private publishTick(value: ActiveFocusState): void {
    assertFocusRuntimeInvariant(value);
    assertFocusRuntimeTransition(focusRuntimeKind(this.current), focusRuntimeKind(value));
    this.current = value;
    this.emit("tick");
  }
  private async clearCurrent(): Promise<void> {
    assertFocusRuntimeTransition(focusRuntimeKind(this.current), "idle");
    const started = performance.now();
    try {
      await this.store.saveActive(null);
      this.persistenceCount++;
      this.pendingActivePersist = undefined;
      this.persistenceRetryDelayMs = 1_000;
      this.nextPersistenceRetryAt = 0;
      this.current = null;
      this.clockAnchor = null;
    } catch {
      this.persistenceFailures++;
      this.pendingActivePersist = null;
      this.nextPersistenceRetryAt = performance.now() + this.persistenceRetryDelayMs;
      this.emit("persistence-pending");
    } finally { this.recordPerformance("persistence", performance.now() - started); }
  }
  private async retryPendingPersistence(): Promise<boolean> {
    if (this.pendingActivePersist === undefined) return true;
    if (performance.now() < this.nextPersistenceRetryAt) return false;
    const snapshot = this.pendingActivePersist ? structuredClone(this.pendingActivePersist) : null;
    const started = performance.now();
    try {
      await this.store.saveActive(snapshot);
      this.persistenceCount++;
      this.pendingActivePersist = undefined;
      this.persistenceRetryDelayMs = 1_000;
      this.nextPersistenceRetryAt = 0;
      this.lastPersistedHeartbeatAt = snapshot?.lastHeartbeatAt ?? 0;
      this.current = snapshot ? structuredClone(snapshot) : null;
      if (snapshot) this.anchorRuntimeClock(snapshot.lastHeartbeatAt);
      else this.clockAnchor = null;
      this.emit("changed");
      this.emit("persistence-saved");
      if (snapshot?.recoveryRequired && this.current?.session.id === snapshot.session.id && this.current.recoveryRequired)
        this.emit("recovery");
      return true;
    } catch {
      this.persistenceFailures++;
      this.nextPersistenceRetryAt = performance.now() + this.persistenceRetryDelayMs;
      this.persistenceRetryDelayMs = Math.min(30_000, this.persistenceRetryDelayMs * 2);
      return false;
    } finally { this.recordPerformance("persistence", performance.now() - started); }
  }
  private async checked(): Promise<ActiveFocusState | null> {
    this.assertReady();
    if (this.pendingActivePersist !== undefined && !await this.retryPendingPersistence())
      throw new Error("专注状态正在等待持久化重试，请稍后再操作。");
    if (this.pendingArchiveSession !== undefined || (this.current !== null && this.current.session.endedAt !== null))
      throw new Error("专注结束记录正在归档，请等待归档重试完成后再操作。");
    if (!this.current) return null;
    if (this.lifecycle === "recovering") throw new Error("请先确认中断期间的时间。");
    const wallNow = this.now();
    const runtimeNow = this.runtimeNow();
    const gap = wallNow - this.current.lastHeartbeatAt;
    // A deliberate pause already excludes the entire offline interval.
    // Do not force a recovery decision solely because the display was off.
    if ((gap > FOCUS_SUSPICIOUS_GAP_MS || gap < 0) && !(this.current.phase && this.current.phase.pausedAt !== null)) {
      const next = structuredClone(this.current);
      next.recoveryRequired = true;
      next.lastHeartbeatAt = Math.max(next.lastHeartbeatAt, runtimeNow);
      const started = performance.now();
      await this.commit(next);
      this.recordPerformance("recovery", performance.now() - started);
      this.emit("recovery");
      throw new Error("检测到计时中断，请确认恢复方式。");
    }
    return structuredClone(this.current);
  }
  /** Serialize the final catalog commit with session creation and persistence retries. */
  whileIdle<T>(operation: () => Promise<T>): Promise<T> {
    return this.serial(async () => {
      this.assertReady();
      if (this.current) throw new Error("请先结束当前专注，再删除资源。");
      if (this.pendingActivePersist !== undefined)
        throw new Error("专注状态正在等待保存，暂不能安全删除资源。");
      return operation();
    });
  }
  async start(subject: string, source: FocusSource, plan: FocusPlan, journalMode?: FocusJournalMode, probe?: FocusStartProbe): Promise<boolean> {
    probe?.mark("queue-enter");
    return this.serial(async () => {
      probe?.mark("queue-ready");
      this.assertReady();
      if (this.pendingActivePersist !== undefined && !await this.retryPendingPersistence())
        throw new Error("专注状态正在等待持久化重试，请稍后再启动新会话。");
      if (this.current) { this.emit("changed"); return false; }
      subject = subject.replace(/[\r\n]+/g, " ").trim();
      if (!subject) throw new Error("请输入本次专注事项。");
      // Persist an honest unknown snapshot immediately. The complete confirmed
      // history scan is non-critical to starting the timer and is attached later.
      const todoBudget = captureTodoTimeBudget(source, null);
      const now = this.now();
      this.anchorRuntimeClock(now);
      const normalized = normalizeFocusPlan(plan);
      const { smartFocus: todoOverride, ...archiveSource } = structuredClone(source);
      const todo = source.kind==="todo" && todoOverride ? normalizeSmartFocusOverride(todoOverride) : undefined;
      const resolved = todo?.strategy ? this.resolveTaskPolicy?.(todo) : undefined;
      const session: FocusSession = { schemaVersion: 1, id: this.id(), startedAt: now, endedAt: null, status: "active", subject, source: archiveSource, ...(todoBudget ? { todoBudget } : {}), plan: normalized, segments: [], effectiveFocusSeconds: 0, breakSeconds: 0, pausedSeconds: 0, pauseCount: 0, note: "", ...(journalMode ? { journalMode } : {}), journal: { startLogged: true, endLogged: false } };
      await this.commit({ schemaVersion: 1, session, phase: newFocusPhase(normalized, "focus", now), lastHeartbeatAt: now, recoveryRequired: false,
        ...(todo ? { smartFocus: { todo, ...(resolved?{resolved:structuredClone(resolved)}:{}) } } : {}) }, probe);
      if (todoBudget && source.kind === "todo" && source.todoId)
        this.scheduleTodoBudgetSnapshot(session.id, session.startedAt, source);
      return true;
    });
  }
  /** Session/phase scoped observations from the trusted local adapter only. */
  async setSmartFocusSessionOverride(sessionId: string, override: SmartFocusOverride): Promise<boolean> {
    return this.serial(async () => {
      if (this.current?.session.id !== sessionId || this.current.recoveryRequired || this.current.session.endedAt !== null) return false;
      const state = await this.checked();
      if (!state || state.session.id !== sessionId || state.session.endedAt !== null) return false;
      state.smartFocus = { ...state.smartFocus, session: normalizeSmartFocusOverride(override) };
      await this.commit(state);
      return true;
    });
  }
  async observeSmartFocus(sessionId:string,phaseStartedAt:number,observation:SmartObservation,graceMs?:number):Promise<boolean>{
    const received=this.runtimeNow();
    return this.serial(async()=>{
      if(!this.ready||this.current?.session.id!==sessionId||this.current.phase?.startedAt!==phaseStartedAt||this.current.phase.kind!=="focus"||this.current.recoveryRequired)return false;
      const state=await this.checked();const phase=state?.phase;if(!state||!phase||state.session.id!==sessionId||phase.startedAt!==phaseStartedAt)return false;
      const at=Math.max(phase.startedAt,received);const grace=normalizeSmartGraceMs(graceMs??phase.smart?.graceMs);
      const prior=phase.smart?.state;const next=prior&&prior.kind!=="disabled"?smartObserve(prior,observation,at,grace):enableSmartFocus(at,observation,grace);
      if(prior&&prior.kind==="allowed"&&next.state.kind==="allowed"&&phase.smart?.graceMs===grace)return true;
      if(prior&&next.effects.length===0&&prior.kind===next.state.kind&&prior.kind!=="disabled"&&next.state.kind!=="disabled"&&prior.kind!=="allowed"&&next.state.kind!=="allowed"&&prior.since===next.state.since&&prior.reason===next.state.reason&&phase.smart?.graceMs===grace)return true;
      applySmartTransition(state,next,grace);state.lastHeartbeatAt=Math.max(state.lastHeartbeatAt,this.runtimeNow());await this.commit(state);return true;
    });
  }
  async stopSmartFocus(sessionId:string,phaseStartedAt?:number):Promise<void>{
    return this.serial(async()=>{if(this.current?.session.id!==sessionId||!this.current.phase?.smart||this.current.recoveryRequired||(phaseStartedAt!==undefined&&this.current.phase.startedAt!==phaseStartedAt))return;const state=await this.checked();if(!state?.phase?.smart||state.session.id!==sessionId||(phaseStartedAt!==undefined&&state.phase.startedAt!==phaseStartedAt))return;const now=this.runtimeNow();const smart=state.phase.smart;applySmartTransition(state,smartTick(smart.state,now,smart.graceMs),smart.graceMs);applySmartTransition(state,disableSmartFocus(state.phase.smart.state,now),smart.graceMs);delete state.phase.smart;state.lastHeartbeatAt=now;await this.commit(state)});
  }
  async pauseResume(): Promise<void> {
    return this.serial(async () => {
      const state = await this.checked();
      if (!state?.phase) return;
      const now = this.runtimeNow();
      if (state.phase.pausedAt !== null) {
        state.phase.pauses.push({ start: state.phase.pausedAt, end: now }); state.phase.pausedAt = null;
      } else { state.phase.pausedAt = now; state.session.pauseCount++; }
      state.lastHeartbeatAt = now;
      await this.commit(state);
    });
  }
  /** OS display/session suspension pauses once; it never toggles a user pause. */
  async pauseForScreenOff(): Promise<string | null> {
    return this.serial(async () => {
      if (!this.ready || !["running","paused"].includes(this.lifecycle)) return null;
      const state = await this.checked();
      if (!state?.phase || state.phase.pausedAt !== null) return null;
      const now = this.runtimeNow();
      state.phase.pausedAt = now;
      state.session.pauseCount++;
      state.lastHeartbeatAt = now;
      await this.commit(state);
      return state.session.id;
    });
  }
  /** Resume only the exact session suspended by this display transition. */
  async resumeAfterScreenOn(sessionId: string): Promise<boolean> {
    return this.serial(async () => {
      if (!this.ready || this.lifecycle !== "paused" || this.current?.session.id !== sessionId) return false;
      const state = await this.checked();
      if (!state?.phase || state.phase.pausedAt === null) return false;
      const now = this.runtimeNow();
      state.phase.pauses.push({ start: state.phase.pausedAt, end: now });
      state.phase.pausedAt = null;
      state.lastHeartbeatAt = now;
      await this.commit(state);
      return true;
    });
  }
  /** Claim before displaying: a reloaded window cannot repeat the same reminder. */
  async claimStopwatchReminder(standMinutes: number, restMinutes: number): Promise<{ kind: StopwatchReminderKind; sessionId: string; seconds: number } | null> {
    return this.serial(async () => {
      if (this.lifecycle !== "running" || this.current?.session.plan.mode !== "stopwatch" || this.current.phase?.kind !== "focus") return null;
      const state = await this.checked();
      if (!state) return null;
      const seconds = effectiveSeconds(state, this.runtimeNow());
      const kind = dueStopwatchReminder(seconds, state.stopwatchReminders, standMinutes, restMinutes);
      if (!kind) return null;
      const reminders = state.stopwatchReminders ?? {};
      if (kind === "rest") {
        reminders.nextRestSeconds = seconds + restMinutes * 60;
        // One rest prompt replaces a simultaneously due stand prompt.
        if (standMinutes > 0 && seconds >= (reminders.nextStandSeconds ?? standMinutes * 60)) reminders.nextStandSeconds = seconds + standMinutes * 60;
      } else reminders.nextStandSeconds = seconds + standMinutes * 60;
      state.stopwatchReminders = reminders;
      state.lastHeartbeatAt = this.runtimeNow();
      await this.commit(state);
      return { kind, sessionId: state.session.id, seconds };
    });
  }

  /** Snooze in effective focus time, not wall clock: paused/sleep time is excluded. */
  async snoozeStopwatchReminder(sessionId: string, kind: StopwatchReminderKind, seconds = 600): Promise<boolean> {
    return this.serial(async () => {
      if (this.current?.session.id !== sessionId || this.current.session.plan.mode !== "stopwatch") return false;
      const state = await this.checked();
      if (!state) return false;
      const field = kind === "stand" ? "nextStandSeconds" : "nextRestSeconds";
      const next = effectiveSeconds(state, this.runtimeNow()) + Math.max(60, seconds);
      state.stopwatchReminders = { ...state.stopwatchReminders, [field]: next };
      state.lastHeartbeatAt = this.runtimeNow();
      await this.commit(state);
      return true;
    });
  }

  async nextPhase(): Promise<void> {
    return this.serial(async () => {
      const state = await this.checked(); if (!state) return;
      const now = this.runtimeNow();
      const leavingFocus = state.phase?.kind === "focus";
      finishPhase(state, now);
      state.phase = newFocusPhase(state.session.plan, leavingFocus ? nextBreak(state) : "focus", now);
      state.lastHeartbeatAt = now;
      await this.commit(state);
    });
  }
  /** Round actions are serialized with all other commands; stale surfaces cannot mutate a later round. */
  async checkpoint(sessionId: string, endedAt: number, action: "break" | "continue" | "note" | "end", note = "", sourcePatch: Partial<FocusSource> = {}): Promise<boolean> {
    return this.serial(async () => {
      const state = await this.checked();
      const rounds = state?.session.segments.filter(segment => segment.kind === "focus") ?? [];
      if (!state || state.session.id !== sessionId || rounds.at(-1)?.endedAt !== endedAt) return false;
      if (action === "break" && state.phase?.kind === "focus") return false;
      const output = note.replace(/[\r\n]+/g, " · ").trim();
      if (output) {
        const line = `第 ${rounds.length} 轮 · ${output}`;
        if (!state.session.note.split("\n").includes(line)) state.session.note = [state.session.note, line].filter(Boolean).join("\n");
      }
      const now = this.runtimeNow();
      if (action === "end") {
        state.session.source = { ...state.session.source, ...sourcePatch };
        await this.finish(state, now, true);
        return true;
      }
      if (action === "continue" && state.phase?.kind !== "focus") {
        finishPhase(state, now);
        state.phase = newFocusPhase(state.session.plan, "focus", now);
      } else if (action === "break" && !state.phase) {
        state.phase = newFocusPhase(state.session.plan, nextBreak(state), now);
      }
      state.lastHeartbeatAt = now;
      await this.commit(state);
      return true;
    });
  }
  /** Called at heartbeat cadence. Ticks only trigger timestamp-based transitions/checkpoints. */
  async heartbeat(expectedAt?: number): Promise<void> {
    if (expectedAt !== undefined) this.recordPerformance("heartbeat-drift", Math.max(0, performance.now() - expectedAt));
    if (this.heartbeatTask) return this.heartbeatTask;
    const task = this.serial(async () => {
      if (!this.ready) return;
      if (!await this.retryPendingPersistence()) return;
      // A finish checkpoint may have been durably retried after the original
      // command failed. Resume archive + active-marker cleanup without requiring
      // a process restart or asking the user to end the same session again.
      if (this.current?.session.endedAt !== null && this.current) {
        if (performance.now() < this.nextArchiveRetryAt) return;
        await this.archiveAndClear(this.current.session);
        return;
      }
      if (!this.current || this.lifecycle === "recovering") return;
      this.heartbeatCount++;
      let state: ActiveFocusState | null;
      try { state = await this.checked(); } catch { return; }
      if (!state) return;
      const now = this.runtimeNow();
      const events: FocusEvent[] = [];
      const smartBefore=state.phase?.smart?.state.kind;
      if(state.phase?.smart)applySmartTransition(state,smartTick(state.phase.smart.state,now,state.phase.smart.graceMs),state.phase.smart.graceMs);
      const smartChanged=smartBefore!==state.phase?.smart?.state.kind;
      const phaseBefore = state.phase ? `${state.phase.kind}:${state.phase.startedAt}:${state.phase.notified}` : "none";
      for (let guard = 0; state.phase && guard < 10; guard++) {
        const phase = state.phase;
        if (phase.pausedAt !== null || smartPhasePaused(phase) || phase.smart?.state.kind==="grace" || phase.plannedSeconds === null || phaseSeconds(phase, now) < phase.plannedSeconds) break;
        if (!phase.notified) {
          if (phase.kind !== "focus") events.push("break-target");
          else if (state.session.plan.mode !== "pomodoro") events.push("focus-target");
          phase.notified = true;
        }
        if (phase.kind === "focus" && state.session.plan.mode !== "pomodoro") break;
        const boundary = phase.startedAt + phase.plannedSeconds * 1000 + phasePauseIntervals(phase,now).reduce((sum, pause) => sum + pause.end - pause.start, 0);
        const wasFocus = phase.kind === "focus";
        finishPhase(state, boundary);
        if (wasFocus) {
          events.push("round-complete");
          if (state.session.plan.autoStartBreak) state.phase = newFocusPhase(state.session.plan, nextBreak(state), boundary);
          break;
        }
        else if (state.session.plan.autoStartNextFocus) state.phase = newFocusPhase(state.session.plan, "focus", boundary);
        else break;
      }
      state.lastHeartbeatAt = now;
      const phaseAfter = state.phase ? `${state.phase.kind}:${state.phase.startedAt}:${state.phase.notified}` : "none";
      const mustPersist = smartChanged || phaseBefore !== phaseAfter || events.length > 0 || now - this.lastPersistedHeartbeatAt >= FOCUS_HEARTBEAT_PERSIST_MS;
      if (mustPersist) await this.commit(state);
      else this.publishTick(state);
      events.forEach(event => this.emit(event));
    });
    this.heartbeatTask = task.finally(() => { this.heartbeatTask = null; });
    return this.heartbeatTask;
  }
  async end(save: boolean, note = "", sourcePatch: Partial<FocusSource> = {}): Promise<FocusSession | null> {
    return this.serial(async () => {
      const state = await this.checked();
      if (state) state.session.source = { ...state.session.source, ...sourcePatch };
      return state ? this.finish(state, this.runtimeNow(), save, note) : null;
    });
  }
  private async finish(state: ActiveFocusState, now: number, save: boolean, note = ""): Promise<FocusSession> {
    if (state.session.endedAt === null) {
      finishPhase(state, now);
      state.session.endedAt = now;
      state.recoveryRequired = false;
      // Sessions shorter than one minute are treated as accidental starts and
      // never enter Focus history/statistics or the diary projection.
      const keep = save && state.session.effectiveFocusSeconds >= 60;
      state.session.status = keep ? "completed" : "discarded";
      state.session.note = [state.session.note, note.trim()].filter(Boolean).join("\n");
      if (!keep) state.session.journal.cleanupPending = true;
      // A completed session alone is never an authorization to create a note.
      else state.session.journal = { startLogged: true, endLogged: true };
    }
    // A durable ending checkpoint makes archive/clear retries idempotent after a crash.
    await this.commit(state);
    return this.archiveAndClear(state.session);
  }
  private async archiveAndClear(session: FocusSession): Promise<FocusSession> {
    const retrying = this.pendingArchiveSession !== undefined;
    try {
      await this.archiveVerified(session);
      this.pendingArchiveSession = undefined;
      this.archiveRetryDelayMs = 1_000;
      this.nextArchiveRetryAt = 0;
      if (retrying) this.emit("persistence-saved");
    } catch (error) {
      this.persistenceFailures++;
      this.pendingArchiveSession = structuredClone(session);
      this.nextArchiveRetryAt = performance.now() + this.archiveRetryDelayMs;
      this.archiveRetryDelayMs = Math.min(30_000, this.archiveRetryDelayMs * 2);
      this.emit("persistence-pending");
      throw error;
    }
    await this.clearCurrent();
    this.emit("history"); this.emit("changed");
    if (session.status === "discarded") {
      try { await this.journal.remove(session); await this.store.remove(session); }
      catch { this.emit("journal-pending"); }
    }
    return session;
  }
  async recover(choice: FocusRecoveryChoice): Promise<void> {
    return this.serial(async () => {
      this.assertReady();
      if (this.lifecycle !== "recovering" || !this.current) return;
      const state = structuredClone(this.current);
      const now = Math.max(this.now(), state.lastHeartbeatAt);
      if (choice === "discard" || choice === "end-at-heartbeat") {
        await this.finish(state, state.lastHeartbeatAt, choice !== "discard"); return;
      }
      closeSmartPhase(state,state.lastHeartbeatAt);
      if (choice === "pause-gap" && state.phase && state.phase.pausedAt === null) state.phase.pauses.push({ start: state.lastHeartbeatAt, end: now });
      state.lastHeartbeatAt = now; state.recoveryRequired = false;
      this.anchorRuntimeClock(now);
      await this.commit(state);
    });
  }
  async deleteHistory(id: string): Promise<void> {
    return this.serial(async () => {
      const session = (await this.store.history()).find(item => item.id === id);
      if (!session) return;
      session.status = "discarded"; session.journal.cleanupPending = true;
      await this.store.archive(session);
      this.emit("history");
      try { await this.journal.remove(session); await this.store.remove(session); }
      catch { this.emit("journal-pending"); }
    });
  }

  /** Add final settlement facts to an already archived session idempotently. */
  async appendCompletedOutcome(sessionId: string | Pick<FocusSession, "id" | "startedAt">, done: string, nextStep: string): Promise<FocusSession | null> {
    return this.serial(async () => {
      const session = typeof sessionId === "string" ? (await this.store.history()).find(item => item.id === sessionId)
        : await this.store.readSession(sessionId);
      if (!session || session.status !== "completed") return null;
      const lines = [done.trim() ? `本次做到：${done.replace(/[\r\n]+/g, " ").trim()}` : "", nextStep.trim() ? `下一步：${nextStep.replace(/[\r\n]+/g, " ").trim()}` : ""].filter(Boolean);
      const next = [...new Set(lines)].filter(line => !session.note.split("\n").includes(line));
      if (!next.length) return session;
      session.note = [session.note, ...next].filter(Boolean).join("\n");
      await this.archiveVerified(session);
      this.emit("history");
      return session;
    });
  }

  /** Persist the single reflection collected by the final Focus surface. */
  async appendReflection(sessionId: string | Pick<FocusSession, "id" | "startedAt">, reflection: string): Promise<FocusSession | null> {
    return this.serial(async () => {
      const session = typeof sessionId === "string" ? (await this.store.history()).find(item => item.id === sessionId)
        : await this.store.readSession(sessionId);
      if (!session || session.status !== "completed") return null;
      const note = noteWithReflection(session.note, reflection);
      if (note === session.note) return session;
      session.note = note;
      await this.archiveVerified(session);
      this.emit("history");
      return session;
    });
  }
  private scheduleTodoBudgetSnapshot(sessionId: string, startedAt: number, source: FocusSource): void {
    const started = performance.now();
    const operation = this.store.history().then(history => {
      const budget = captureTodoTimeBudget(source, history);
      if (!budget) return;
      return this.serial(async () => {
        if (this.current?.session.id === sessionId && this.current.session.endedAt === null) {
          const state = await this.checked();
          if (!state || state.session.id !== sessionId || state.session.endedAt !== null) return;
          state.session.todoBudget = budget;
          await this.commit(state);
          return;
        }
        // A very short session may finish before the background history scan.
        // Update its exact archive entry rather than dropping the snapshot.
        const archived = await this.store.readSession({ id: sessionId, startedAt });
        if (!archived || archived.status !== "completed") return;
        archived.todoBudget = budget;
        await this.store.archive(archived);
      });
    }).catch(error => {
      console.warn("[Smart WorkSpace] Todo Focus budget history unavailable", error);
    }).finally(() => this.recordPerformance("todo-budget", performance.now() - started));
    this.pendingTodoBudgetTasks.add(operation);
    void operation.finally(() => this.pendingTodoBudgetTasks.delete(operation));
  }
  private async archiveVerified(session: FocusSession): Promise<void> {
    await this.store.archive(session);
    const saved = await this.store.readSession(session);
    if (!saved || saved.id !== session.id || saved.startedAt !== session.startedAt || saved.endedAt !== session.endedAt ||
        saved.status !== session.status || saved.note !== session.note || saved.effectiveFocusSeconds !== session.effectiveFocusSeconds ||
        JSON.stringify(saved.journal) !== JSON.stringify(session.journal))
      throw new Error("Focus history was not confirmed");
  }

  /** Serialize approval with deletion, reflection and recovery. A retry always uses the first durable request. */
  async requestJournal(identity: Pick<FocusSession, "id" | "startedAt">, request: DiaryWriteRequest): Promise<void> {
    return this.serial(async () => {
      const saved = await this.store.readSession(identity);
      if (!saved || saved.id !== identity.id || saved.startedAt !== identity.startedAt || saved.status !== "completed" ||
          saved.endedAt === null || saved.effectiveFocusSeconds < 60)
        throw new Error("No eligible Focus session");
      if (saved.journal.written) return;
      if (!saved.journal.request) {
        saved.journal = { startLogged: true, endLogged: true, request: structuredClone(request) };
        await this.archiveVerified(saved);
        this.pendingDiaryCount++;
      }
      try {
        await this.completeJournal(saved);
        this.pendingDiaryCount = Math.max(0, this.pendingDiaryCount - 1);
      } catch (error) {
        this.emit("journal-pending");
        throw error;
      }
    });
  }
  private async completeJournal(session: FocusSession): Promise<void> {
    await this.journal.project(session);
    session.journal = { startLogged: true, endLogged: true, written: true };
    await this.archiveVerified(session);
    this.emit("history");
  }
  async retryJournal(): Promise<void> { return this.serial(() => this.retryJournalInternal()); }
  private async retryJournalInternal(): Promise<void> {
    this.pendingDiaryCount = this.uncertainDiaryCount = 0;
    const sessions = await this.store.history(true);
    for (const session of sessions) {
      try {
        if (this.pendingArchiveSession?.id === session.id) continue;
        if (session.status === "discarded") { await this.journal.remove(session); await this.store.remove(session); continue; }
        if (session.status !== "completed" || session.endedAt === null || session.effectiveFocusSeconds < 60) continue;
        if (!session.journal.request) {
          if (session.journal.endLogged || session.journalMode === "off") continue;
          // An old "endLogged: false" could be an implicit default. Only an actual
          // projection with a saved target and text is safe to resume.
          if (!await this.journal.hasLegacyProjection?.(session.id)) { this.uncertainDiaryCount++; continue; }
        }
        await this.completeJournal(session);
      } catch { this.pendingDiaryCount++; }
    }
    if (this.pendingDiaryCount || this.uncertainDiaryCount) this.emit("journal-pending");
  }
}
