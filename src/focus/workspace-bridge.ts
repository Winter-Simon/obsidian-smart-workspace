import { focusTimeSegments } from "./history-time";
import type { FocusController, FocusEvent } from "./controller";
import { detachFocusStartProbe, type FocusStartProbe } from "./start-latency-probe";
import type { FocusCoordinator } from "./coordinator";
import type { ActiveFocusState, FocusPlan, FocusSession, FocusSource } from "./types";
import type { SmartFocusOverride } from "./smart-focus-rules";

/** The only Focus surface the new Todo Workspace needs. The engine is still owned by FocusCoordinator. */
export interface FocusWorkspaceEngine {
  readonly controller: Pick<FocusController, "active" | "lifecycle" | "seconds" | "clock" | "pauseResume" | "nextPhase"> & Partial<Pick<FocusController, "performanceDiagnostics" | "persistencePending">>;
  plan(): FocusPlan;
  start(subject: string, source: FocusSource, plan: FocusPlan, probe?: FocusStartProbe): Promise<boolean>;
  end(note?: string): Promise<void>;
  history(includeDiscarded?: boolean): Promise<FocusSession[]>;
  subscribe(listener: (event: FocusEvent) => void): () => void;
  openGlobalLauncher(preferredProjectId?: string): void;
  showWorkspaceSurface(): Promise<void>;
}

export interface FocusWorkspaceTodo {
  todoId: string;
  title: string;
  projectId?: string;
  todoPath?: string;
  metricId?: string;
  estimatedMinutes?: number;
  smartFocus?: SmartFocusOverride;
}

export interface FocusWorkspaceProject {
  projectId: string;
  name: string;
  metricId?: string;
}

export interface FocusWorkspaceSnapshot {
  lifecycle: FocusController["lifecycle"];
  active: ActiveFocusState | null;
  clock: string;
  effectiveSeconds: number;
  persistencePending: boolean;
}

export type ConfirmedTodoFocusState =
  | { status: "loading" }
  | { status: "ready"; seconds: number; sessionCount: number }
  | { status: "error"; message: string };

/** Inclusive local dates. A session is included when any focus segment overlaps. */
export type FocusHistoryWindow = { start: string; end: string };
export type ConfirmedFocusHistory = { status: 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; sessions: readonly FocusSession[] };

export type FocusWorkspaceEventKind = "tick" | "state" | "history";
export type FocusWorkspaceListener = (event: FocusWorkspaceEventKind, snapshot: FocusWorkspaceSnapshot) => void;

/** Minimal presentation port consumed by Todo Workspace; it exposes no store or legacy writer. */
export interface FocusWorkspacePort {
  getSnapshot(): FocusWorkspaceSnapshot;
  subscribe(listener: FocusWorkspaceListener): () => void;
  initialize(received?: boolean): Promise<void>;
  startGlobal(subject?: string, plan?: FocusPlan): Promise<boolean>;
  startForTodo(todo: FocusWorkspaceTodo, plan?: FocusPlan, probe?: FocusStartProbe): Promise<boolean>;
  startForProject(project: FocusWorkspaceProject, plan?: FocusPlan): Promise<boolean>;
  pauseResume(): Promise<void>;
  nextPhase(): Promise<void>;
  end(note?: string): Promise<void>;
  showActive(): Promise<void>;
  confirmedFocusSeconds(todoId: string): number | null;
  confirmedFocusMinutes(todoId: string): number | null;
  confirmedTodoFocus(todoId: string): ConfirmedTodoFocusState;
  confirmedFocusSessions(todoId: string): readonly FocusSession[] | null;
  confirmedHistory(window?: FocusHistoryWindow): ConfirmedFocusHistory;
  confirmedProjectFocusSeconds(projectId: string): number | null;
  confirmedProjectFocusMinutes(projectId: string): number | null;
  liveFocusSeconds(todoId: string): number | null;
  liveProjectFocusSeconds(projectId: string): number | null;
  openGlobalLauncher(preferredProjectId?: string): void;
}

/**
 * Adapts the single existing Focus engine to the new Todo Workspace.
 * It owns no timer, controller, store, or task writer. Confirmed history is
 * cached and refreshed only after archive/history events, never on heartbeats.
 */
export class FocusWorkspaceBridge implements FocusWorkspacePort {
  private readonly engine: FocusWorkspaceEngine;
  private readonly listeners = new Set<FocusWorkspaceListener>();
  private readonly unsubscribeEngine: () => void;
  private historyCache: FocusSession[] | null = null;
  private historyTask: Promise<FocusSession[]> | null = null;
  private historyRevision = 0;
  private historyError: string | null = null;
  private disposed = false;

  constructor(engine: FocusWorkspaceEngine) {
    this.engine = engine;
    this.unsubscribeEngine = engine.subscribe(event => {
      if (this.disposed) return;
      if (event === "history") {
        this.historyCache = null;
        this.historyError = null;
        this.historyRevision++;
        this.historyTask = null;
        void this.refreshHistory().then(() => this.emit("history")).catch(error => {
          console.error("[Smart WorkSpace] Focus Workspace history refresh failed", error);
          this.emit("history");
        });
        return;
      }
      this.emit(event === "tick" ? "tick" : "state");
    });
  }

  getSnapshot(): FocusWorkspaceSnapshot {
    const controller = this.engine.controller;
    return {
      lifecycle: controller.lifecycle,
      active: controller.active,
      clock: controller.clock,
      effectiveSeconds: controller.seconds,
      persistencePending: controller.persistencePending ?? false
    };
  }

  subscribe(listener: FocusWorkspaceListener): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async initialize(received = false): Promise<void> {
    if (received) {
      // A transferred history bypasses the controller's local archive events.
      // Retire any in-flight read without disturbing the active timer.
      this.historyCache = null;
      this.historyError = null;
      this.historyRevision++;
      this.historyTask = null;
    }
    if (this.historyCache) return;
    await this.refreshHistory();
    this.emit("history");
  }

  async startForTodo(todo: FocusWorkspaceTodo, plan = this.engine.plan(), probe?: FocusStartProbe): Promise<boolean> {
    const todoId = todo.todoId.trim();
    const title = todo.title.replace(/[\r\n]+/g, " ").trim();
    if (!todoId) throw new Error("新版待办缺少稳定 Todo ID，无法关联专注记录。");
    if (!title) throw new Error("待办名称为空，无法启动专注。");
    const source: FocusSource = {
      kind: "todo",
      owner: "workspace-v1",
      todoId,
      ...(todo.projectId ? { projectId: todo.projectId } : {}),
      ...(todo.todoPath ? { todoPath: todo.todoPath } : {}),
      ...(todo.metricId ? { metricId: todo.metricId } : {}),
      todoTitleSnapshot: title,
      ...(todo.smartFocus ? { smartFocus: structuredClone(todo.smartFocus) } : {}),
      ...(Number.isFinite(todo.estimatedMinutes) && todo.estimatedMinutes! > 0 ? { estimatedMinutes: todo.estimatedMinutes } : {})
    };
    return this.startAndPresent(title, source, plan, probe);
  }

  async startForProject(project: FocusWorkspaceProject, plan = this.engine.plan()): Promise<boolean> {
    const projectId = project.projectId.trim();
    const name = project.name.replace(/[\r\n]+/g, " ").trim();
    if (!projectId) throw new Error("项目缺少稳定 Project ID，无法关联专注记录。");
    if (!name) throw new Error("项目名称为空，无法启动专注。");
    const source: FocusSource = {
      kind: "project", owner: "workspace-v1", projectId, projectNameSnapshot: name,
      ...(project.metricId ? { metricId: project.metricId } : {})
    };
    return this.startAndPresent(name, source, plan);
  }

  async startGlobal(subject = "自由专注", plan = this.engine.plan()): Promise<boolean> {
    const title = subject.replace(/[\r\n]+/g, " ").trim() || "自由专注";
    return this.startAndPresent(title, { kind: "free", owner: "workspace-v1" }, plan);
  }

  private async startAndPresent(subject: string, source: FocusSource, plan: FocusPlan, probe?: FocusStartProbe): Promise<boolean> {
    probe?.mark("bridge-start");
    if (this.engine.controller.active) {
      await this.engine.showWorkspaceSurface();
      return false;
    }
    try {
      const started = await this.engine.start(subject, source, plan, probe);
      probe?.mark("start-return");
      if (started || this.engine.controller.active) {
        probe?.mark("workspace-show-start");
        await this.engine.showWorkspaceSurface();
        probe?.mark("workspace-show-end");
      }
      return started;
    } finally { if (probe) detachFocusStartProbe(this.engine.controller, probe); }
  }

  pauseResume(): Promise<void> {
    return this.engine.controller.pauseResume();
  }

  nextPhase(): Promise<void> {
    return this.engine.controller.nextPhase();
  }

  end(note = ""): Promise<void> {
    return this.engine.end(note);
  }

  openGlobalLauncher(preferredProjectId?: string): void {
    this.engine.openGlobalLauncher(preferredProjectId);
  }

  showActive(): Promise<void> {
    return this.engine.showWorkspaceSurface();
  }

  /** Confirmed archive facts only. Active-session time is intentionally separate. */
  confirmedFocusSeconds(todoId: string): number | null {
    if (!this.historyCache) return null;
    const seen = new Set<string>();
    let seconds = 0;
    for (const session of this.historyCache) {
      if (session.status !== "completed" || session.source.todoId !== todoId || seen.has(session.id)) continue;
      seen.add(session.id);
      seconds += Math.max(0, session.effectiveFocusSeconds);
    }
    return seen.size ? seconds : null;
  }

  confirmedFocusMinutes(todoId: string): number | null {
    const seconds = this.confirmedFocusSeconds(todoId);
    return seconds === null ? null : seconds / 60;
  }

  confirmedTodoFocus(todoId: string): ConfirmedTodoFocusState {
    if (!this.historyCache) return this.historyError === null
      ? { status: "loading" }
      : { status: "error", message: this.historyError };
    const sessions = this.confirmedFocusSessions(todoId)!;
    return {
      status: "ready",
      seconds: sessions.reduce((sum, session) => sum + Math.max(0, session.effectiveFocusSeconds), 0),
      sessionCount: sessions.length
    };
  }

  confirmedFocusSessions(todoId: string): readonly FocusSession[] | null {
    if (!this.historyCache) return null;
    const seen = new Set<string>();
    return this.historyCache
      .filter(session => session.status === "completed" && session.source.todoId === todoId && !seen.has(session.id) && Boolean(seen.add(session.id)))
      .map(session => structuredClone(session));
  }

  confirmedHistory(window?: FocusHistoryWindow): ConfirmedFocusHistory {
    if (!this.historyCache) return this.historyError === null ? { status: 'loading' }
      : { status: 'error', message: this.historyError };
    const seen = new Set<string>();
    const start = window ? new Date(window.start + 'T00:00:00').getTime() : NaN;
    const end = window ? new Date(window.end + 'T00:00:00') : undefined;
    const endExclusive = end ? end.setDate(end.getDate() + 1) : NaN;
    const sessions: FocusSession[] = [];
    for (const session of this.historyCache) {
      if (session.status !== 'completed' || seen.has(session.id)) continue;
      seen.add(session.id);
      if (window && !focusTimeSegments(session).some(segment => segment.kind === 'focus'
        && segment.endedAt > start && segment.startedAt < endExclusive)) continue;
      sessions.push(structuredClone(session));
    }
    return { status: 'ready', sessions };
  }

  confirmedProjectFocusSeconds(projectId: string): number | null {
    if (!this.historyCache) return null;
    const seen = new Set<string>();
    let seconds = 0;
    for (const session of this.historyCache) {
      if (session.status !== "completed" || session.source.projectId !== projectId || seen.has(session.id)) continue;
      seen.add(session.id);
      seconds += Math.max(0, session.effectiveFocusSeconds);
    }
    return seen.size ? seconds : null;
  }

  confirmedProjectFocusMinutes(projectId: string): number | null {
    const seconds = this.confirmedProjectFocusSeconds(projectId);
    return seconds === null ? null : seconds / 60;
  }

  /** Live, unconfirmed time is a separate projection and never enters archive totals. */
  liveFocusSeconds(todoId: string): number | null {
    const active = this.engine.controller.active;
    return active?.session.source.todoId === todoId && !active.recoveryRequired
      ? this.engine.controller.seconds : null;
  }

  liveProjectFocusSeconds(projectId: string): number | null {
    const active = this.engine.controller.active;
    return active?.session.source.projectId === projectId && !active.recoveryRequired
      ? this.engine.controller.seconds : null;
  }

  async readHistory(): Promise<FocusSession[]> {
    const sessions = this.historyCache ?? await this.refreshHistory();
    return sessions.map(session => structuredClone(session));
  }

  async refreshHistory(): Promise<FocusSession[]> {
    if (this.historyTask) return this.historyTask;
    const revision = ++this.historyRevision;
    const task = this.engine.history().then(sessions => {
      if (!this.disposed && revision === this.historyRevision) {
        this.historyCache = sessions.map(session => structuredClone(session));
        this.historyError = null;
      }
      return sessions;
    }).catch(error => {
      if (!this.disposed && revision === this.historyRevision) {
        this.historyCache = null;
        this.historyError = error instanceof Error ? error.message : String(error);
      }
      throw error;
    }).finally(() => {
      if (this.historyTask === task) this.historyTask = null;
    });
    this.historyTask = task;
    return task;
  }

  performanceDiagnostics() {
    return this.engine.controller.performanceDiagnostics ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeEngine();
    this.listeners.clear();
    this.historyCache = null;
    this.historyTask = null;
    this.historyError = null;
  }

  private emit(event: FocusWorkspaceEventKind): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      try { listener(event, snapshot); }
      catch (error) { console.error("[Smart WorkSpace] Focus Workspace subscriber failed", error); }
    }
  }
}

/** Production factory: compile-time checks that FocusCoordinator satisfies the bridge contract. */
export function createFocusWorkspaceBridge(coordinator: FocusCoordinator): FocusWorkspaceBridge {
  return new FocusWorkspaceBridge(coordinator);
}
