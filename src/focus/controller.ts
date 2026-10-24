import { FocusStore } from "./store";
import { effectiveSeconds, finishPhase, focusClock, newFocusPhase, nextBreak, phaseSeconds } from "./time";
import { normalizeFocusPlan, type ActiveFocusState, type FocusPlan, type FocusRecoveryChoice, type FocusSession, type FocusSource } from "./types";
import { assertFocusRuntimeInvariant, assertFocusRuntimeTransition, focusRuntimeKind, type FocusRuntimeKind } from "./runtime-state";
import { dueStopwatchReminder, type StopwatchReminderKind } from "./time-trace";

export const FOCUS_SUSPICIOUS_GAP_MS = 120_000;
export const FOCUS_HEARTBEAT_PERSIST_MS = 5_000;
export interface FocusJournal {
  project(session: FocusSession): Promise<FocusSession["journal"]>;
  remove(session: FocusSession): Promise<void>;
}
export type FocusEvent = "changed" | "focus-target" | "round-complete" | "break-target" | "recovery" | "history" | "journal-pending";

/** Plugin lifetime owner. Every mutation is serialized and durable before publication. */
export class FocusController {
  private current: ActiveFocusState | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(event: FocusEvent) => void>();
  private ready = false;
  readonly store: FocusStore;
  private journal: FocusJournal;
  private now: () => number;
  private id: () => string;
  private lastPersistedHeartbeatAt = 0;
  constructor(store: FocusStore, journal: FocusJournal, now: () => number = Date.now, id: () => string = () => crypto.randomUUID()) {
    this.store = store; this.journal = journal; this.now = now; this.id = id;
  }
  get active(): ActiveFocusState | null { return this.current ? structuredClone(this.current) : null; }
  get lifecycle(): FocusRuntimeKind { return focusRuntimeKind(this.current); }
  get seconds(): number { return this.current ? effectiveSeconds(this.current, this.now()) : 0; }
  get clock(): string { return this.current ? focusClock(this.current, this.now()) : ""; }
  subscribe(listener: (event: FocusEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit(event: FocusEvent): void { for (const listener of this.listeners) { try { listener(event); } catch { /* A presentation failure cannot invalidate a committed session. */ } } }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const work = this.queue.then(operation);
    this.queue = work.catch(() => {});
    return work;
  }
  async initialize(): Promise<void> {
    return this.serial(async () => {
      const loaded = await this.store.active();
      assertFocusRuntimeInvariant(loaded);
      this.current = loaded;
      this.ready = true;
      if (this.current?.session.endedAt !== null && this.current) {
        await this.store.archive(this.current.session);
        await this.clearCurrent();
      } else if (this.current) {
        // Reload/restart closes the stale native window, but the persisted Focus
        // remains recoverable. Require an explicit choice so the user can continue
        // from the previous timer, pause the offline gap, end at the last heartbeat,
        // or discard it instead of silently finalizing the session.
        const interrupted = structuredClone(this.current);
        interrupted.recoveryRequired = true;
        await this.commit(interrupted);
      }
      await this.retryJournalInternal();
      this.emit("changed");
    });
  }
  private assertReady(): void { if (!this.ready) throw new Error("专注状态尚未加载。"); }
  private async commit(value: ActiveFocusState): Promise<void> {
    assertFocusRuntimeInvariant(value);
    assertFocusRuntimeTransition(focusRuntimeKind(this.current), focusRuntimeKind(value));
    await this.store.saveActive(value);
    this.current = value;
    this.lastPersistedHeartbeatAt = value.lastHeartbeatAt;
    this.emit("changed");
  }
  private publishTick(value: ActiveFocusState): void {
    assertFocusRuntimeInvariant(value);
    assertFocusRuntimeTransition(focusRuntimeKind(this.current), focusRuntimeKind(value));
    this.current = value;
    this.emit("changed");
  }
  private async clearCurrent(): Promise<void> {
    assertFocusRuntimeTransition(focusRuntimeKind(this.current), "idle");
    await this.store.saveActive(null);
    this.current = null;
  }
  private async checked(): Promise<ActiveFocusState | null> {
    this.assertReady();
    if (!this.current) return null;
    if (this.lifecycle === "recovering") throw new Error("请先确认中断期间的时间。");
    const gap = this.now() - this.current.lastHeartbeatAt;
    // A deliberate pause already excludes the entire offline interval.
    // Do not force a recovery decision solely because the display was off.
    if ((gap > FOCUS_SUSPICIOUS_GAP_MS || gap < 0) && !(this.current.phase && this.current.phase.pausedAt !== null)) {
      const next = structuredClone(this.current);
      next.recoveryRequired = true;
      await this.commit(next);
      this.emit("recovery");
      throw new Error("检测到计时中断，请确认恢复方式。");
    }
    return structuredClone(this.current);
  }
  async start(subject: string, source: FocusSource, plan: FocusPlan): Promise<boolean> {
    return this.serial(async () => {
      this.assertReady();
      if (this.current) { this.emit("changed"); return false; }
      subject = subject.replace(/[\r\n]+/g, " ").trim();
      if (!subject) throw new Error("请输入本次专注事项。");
      const now = this.now();
      const normalized = normalizeFocusPlan(plan);
      const session: FocusSession = { schemaVersion: 1, id: this.id(), startedAt: now, endedAt: null, status: "active", subject, source: structuredClone(source), plan: normalized, segments: [], effectiveFocusSeconds: 0, breakSeconds: 0, pausedSeconds: 0, pauseCount: 0, note: "", journal: { startLogged: false, endLogged: false } };
      await this.commit({ schemaVersion: 1, session, phase: newFocusPhase(normalized, "focus", now), lastHeartbeatAt: now, recoveryRequired: false });
      await this.retryJournalInternal();
      return true;
    });
  }
  async pauseResume(): Promise<void> {
    return this.serial(async () => {
      const state = await this.checked();
      if (!state?.phase) return;
      const now = this.now();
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
      if (!this.ready || this.lifecycle !== "running") return null;
      const state = await this.checked();
      if (!state?.phase || state.phase.pausedAt !== null) return null;
      const now = this.now();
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
      const now = this.now();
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
      const seconds = effectiveSeconds(state, this.now());
      const kind = dueStopwatchReminder(seconds, state.stopwatchReminders, standMinutes, restMinutes);
      if (!kind) return null;
      const reminders = state.stopwatchReminders ?? {};
      if (kind === "rest") {
        reminders.nextRestSeconds = seconds + restMinutes * 60;
        // One rest prompt replaces a simultaneously due stand prompt.
        if (standMinutes > 0 && seconds >= (reminders.nextStandSeconds ?? standMinutes * 60)) reminders.nextStandSeconds = seconds + standMinutes * 60;
      } else reminders.nextStandSeconds = seconds + standMinutes * 60;
      state.stopwatchReminders = reminders;
      state.lastHeartbeatAt = this.now();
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
      const next = effectiveSeconds(state, this.now()) + Math.max(60, seconds);
      state.stopwatchReminders = { ...state.stopwatchReminders, [field]: next };
      state.lastHeartbeatAt = this.now();
      await this.commit(state);
      return true;
    });
  }

  async nextPhase(): Promise<void> {
    return this.serial(async () => {
      const state = await this.checked(); if (!state) return;
      const now = this.now();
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
      const now = this.now();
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
  async heartbeat(): Promise<void> {
    return this.serial(async () => {
      if (!this.ready || !this.current || this.lifecycle === "recovering") return;
      let state: ActiveFocusState | null;
      try { state = await this.checked(); } catch { return; }
      if (!state) return;
      const now = this.now();
      const events: FocusEvent[] = [];
      const phaseBefore = state.phase ? `${state.phase.kind}:${state.phase.startedAt}:${state.phase.notified}` : "none";
      for (let guard = 0; state.phase && guard < 10; guard++) {
        const phase = state.phase;
        if (phase.pausedAt !== null || phase.plannedSeconds === null || phaseSeconds(phase, now) < phase.plannedSeconds) break;
        if (!phase.notified) {
          if (phase.kind !== "focus") events.push("break-target");
          else if (state.session.plan.mode !== "pomodoro") events.push("focus-target");
          phase.notified = true;
        }
        if (phase.kind === "focus" && state.session.plan.mode !== "pomodoro") break;
        const boundary = phase.startedAt + phase.plannedSeconds * 1000 + phase.pauses.reduce((sum, pause) => sum + pause.end - pause.start, 0);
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
      const mustPersist = phaseBefore !== phaseAfter || events.length > 0 || now - this.lastPersistedHeartbeatAt >= FOCUS_HEARTBEAT_PERSIST_MS;
      if (mustPersist) await this.commit(state);
      else this.publishTick(state);
      events.forEach(event => this.emit(event));
    });
  }
  async end(save: boolean, note = "", sourcePatch: Partial<FocusSource> = {}): Promise<FocusSession | null> {
    return this.serial(async () => {
      const state = await this.checked();
      if (state) state.session.source = { ...state.session.source, ...sourcePatch };
      return state ? this.finish(state, this.now(), save, note) : null;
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
    }
    // A durable ending checkpoint makes archive/clear retries idempotent after a crash.
    await this.commit(state);
    await this.store.archive(state.session);
    await this.clearCurrent();
    this.emit("history"); this.emit("changed");
    await this.retryJournalInternal();
    return state.session;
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
      if (choice === "pause-gap" && state.phase && state.phase.pausedAt === null) state.phase.pauses.push({ start: state.lastHeartbeatAt, end: now });
      state.lastHeartbeatAt = now; state.recoveryRequired = false;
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
      await this.retryJournalInternal();
    });
  }

  /** Add final settlement facts to an already archived session idempotently. */
  async appendCompletedOutcome(sessionId: string, done: string, nextStep: string): Promise<FocusSession | null> {
    return this.serial(async () => {
      const session = (await this.store.history(true)).find(item => item.id === sessionId && item.status === "completed");
      if (!session) return null;
      const lines = [done.trim() ? `本次做到：${done.replace(/[\r\n]+/g, " ").trim()}` : "", nextStep.trim() ? `下一步：${nextStep.replace(/[\r\n]+/g, " ").trim()}` : ""].filter(Boolean);
      const next = [...new Set(lines)].filter(line => !session.note.split("\n").includes(line));
      if (!next.length) return session;
      session.note = [session.note, ...next].filter(Boolean).join("\n");
      session.journal = await this.journal.project(session);
      await this.store.archive(session);
      this.emit("history");
      return session;
    });
  }
  async retryJournal(): Promise<void> { return this.serial(() => this.retryJournalInternal()); }
  private async retryJournalInternal(): Promise<void> {
    const sessions = await this.store.history(true);
    if (this.current) sessions.push(structuredClone(this.current.session));
    for (const session of sessions) {
      try {
        if (session.status === "discarded") { await this.journal.remove(session); await this.store.remove(session); continue; }
        if (session.journal.startLogged && (session.endedAt === null || session.journal.endLogged)) continue;
        session.journal = await this.journal.project(session);
        if (this.current?.session.id === session.id) {
          const next = structuredClone(this.current); next.session.journal = session.journal;
          await this.commit(next);
        } else await this.store.archive(session);
      } catch { this.emit("journal-pending"); }
    }
  }
}
