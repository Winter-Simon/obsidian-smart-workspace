import { Notice } from "obsidian";
import type { FocusStartProbe } from "./start-latency-probe";
import type { ConfirmedTodoFocusState, FocusWorkspacePort, FocusWorkspaceProject, FocusWorkspaceSnapshot, FocusWorkspaceTodo } from "./workspace-bridge";
import type { FocusSession } from "./types";
import type { SmartFocusOverride } from "./smart-focus-rules";

export type TodoWorkspaceFocusPort = Pick<FocusWorkspacePort,
  "initialize" | "subscribe" | "startForTodo" | "confirmedFocusMinutes" | "confirmedTodoFocus" | "confirmedFocusSessions" |
  "startForProject" | "confirmedProjectFocusMinutes" | "openGlobalLauncher"
> & Partial<Pick<FocusWorkspacePort, 'confirmedHistory' | 'getSnapshot' | 'showActive'>>;

export type TodoTimer = { todoId: string; paused: boolean } | null;

function timerFor(snapshot?: FocusWorkspaceSnapshot): TodoTimer {
  const active = snapshot?.active;
  const source = active?.session.source;
  if (!active || source?.kind !== 'todo' || !source.todoId) return null;
  return { todoId: source.todoId, paused: active.phase?.pausedAt != null || !!active.recoveryRequired };
}

export interface FocusTodoLookup {
  todoId: string;
  title: string;
  projectId?: string | null;
  estimatedMinutes?: number | null;
  smartFocus?: SmartFocusOverride;
  completed?: boolean;
}

export interface FocusProjectLookup {
  projectId: string;
  name: string;
  metricId?: string | null;
}

export interface TodoWorkspaceFocusBindings {
  initialize(received?: boolean): Promise<void>;
  onFocus(todoId: string, probe?: FocusStartProbe): void;
  onFocusProject(projectId: string, metricId?: string): void;
  openGlobalLauncher(preferredProjectId?: string): void;
  confirmedFocusMinutes(todoId: string): number | null;
  confirmedTodoFocus(todoId: string): ConfirmedTodoFocusState;
  confirmedFocusSessions(todoId: string): readonly FocusSession[] | null;
  confirmedHistory: FocusWorkspacePort['confirmedHistory'];
  confirmedProjectFocusMinutes(projectId: string): number | null;
  subscribeTimer(listener: (timer: TodoTimer) => void): () => void;
  subscribeHistory(listener: (snapshot: FocusWorkspaceSnapshot) => void): () => void;
}

export interface LegacyFocusPluginOwner {
  focusWorkspacePort?: FocusWorkspacePort;
  registerWorkspaceFocusContextHandler?: (handler: () => Promise<void>) => () => void;
  registerWorkspaceFocusTargetsProvider?: (provider: () => Promise<import("./launch-model").FocusTargetGroups>) => () => void;
}

/** Resolve the already-loaded Focus owner from Obsidian's plugin registry.
 * The V1 candidate never constructs or owns another Focus coordinator. */
export function resolveLegacyFocusPlugin(pluginManager: unknown): LegacyFocusPluginOwner | null {
  const registry = (pluginManager as { plugins?: Record<string, unknown> } | null)?.plugins;
  const owner = registry?.["smart-workspace"];
  return owner && (typeof owner === "object" || typeof owner === "function")
    ? owner
    : null;
}

export function resolveFocusWorkspacePortFromOwner(owner: LegacyFocusPluginOwner | null): FocusWorkspacePort {
  const port = owner?.focusWorkspacePort;
  if (!port || typeof port.getSnapshot !== "function" || typeof port.subscribe !== "function" ||
      typeof port.startForTodo !== "function" || typeof port.startForProject !== "function" ||
      typeof port.confirmedTodoFocus !== "function" || typeof port.confirmedFocusSessions !== "function" ||
      typeof port.openGlobalLauncher !== "function") {
    throw new Error("旧版 Smart WorkSpace 的 Focus 引擎未就绪；新版工作台不会自行创建第二个计时器。");
  }
  return port;
}

/** Resolve the single existing Focus owner; never constructs a second engine. */
export function resolveLegacyFocusWorkspacePort(pluginManager: unknown): FocusWorkspacePort {
  return resolveFocusWorkspacePortFromOwner(resolveLegacyFocusPlugin(pluginManager));
}

/**
 * Adapts current Todo/Project view callbacks to the same FocusWorkspacePort.
 * Resolvers must read the latest domain projection by stable ID; this adapter
 * never writes Todo or Project facts.
 */
export function createTodoWorkspaceFocusBindings(
  focus: TodoWorkspaceFocusPort,
  resolveTodo: (todoId: string) => FocusTodoLookup | null,
  onError: (error: unknown) => void = (error) => {
    console.error("[Smart WorkSpace] Workspace Focus action failed", error);
    new Notice(`专注操作失败：${error instanceof Error ? error.message : String(error)}`);
  },
  resolveProject: (projectId: string) => FocusProjectLookup | null = () => null
): TodoWorkspaceFocusBindings {
  let starting = false;
  return {
    initialize: (received) => focus.initialize(received),
    onFocus(todoId, probe) {
      const todo = resolveTodo(todoId);
      if (!todo || todo.todoId !== todoId) {
        probe?.finish("not-started");
        onError(new Error("待办已不存在或身份不匹配，无法启动专注。"));
        return;
      }
      if (todo.completed) {
        probe?.finish("not-started");
        onError(new Error("已完成的待办不能启动专注。"));
        return;
      }
      if (focus.getSnapshot?.().active && focus.showActive) {
        probe?.finish('not-started');
        void focus.showActive().catch(onError);
        return;
      }
      if (starting) { probe?.finish('not-started'); return; }
      const descriptor: FocusWorkspaceTodo = {
        todoId: todo.todoId,
        title: todo.title,
        ...(todo.projectId ? { projectId: todo.projectId } : {}),
        ...(todo.smartFocus ? { smartFocus: structuredClone(todo.smartFocus) } : {}),
        ...(typeof todo.estimatedMinutes === "number" && Number.isFinite(todo.estimatedMinutes)
          ? { estimatedMinutes: todo.estimatedMinutes } : {})
      };
      starting = true;
      probe?.mark("todo-resolved");
      void focus.startForTodo(descriptor, undefined, probe).then(
        started => probe?.finish(started ? "present-requested" : "not-started"),
        error => { probe?.finish("error"); onError(error); },
      ).finally(() => { starting = false; });
    },
    onFocusProject(projectId, metricId) {
      const project = resolveProject(projectId);
      if (!project || project.projectId !== projectId) {
        onError(new Error("项目已不存在或身份不匹配，无法启动专注。"));
        return;
      }
      const descriptor: FocusWorkspaceProject = {
        projectId: project.projectId,
        name: project.name,
        ...(metricId ? { metricId } : project.metricId ? { metricId: project.metricId } : {})
      };
      void focus.startForProject(descriptor).catch(onError);
    },
    openGlobalLauncher: (preferredProjectId) => focus.openGlobalLauncher(preferredProjectId),
    confirmedFocusMinutes: (todoId) => focus.confirmedFocusMinutes(todoId),
    confirmedTodoFocus: (todoId) => focus.confirmedTodoFocus(todoId),
    confirmedFocusSessions: (todoId) => focus.confirmedFocusSessions(todoId),
    confirmedHistory: window => focus.confirmedHistory?.(window) ?? { status: 'loading' },
    confirmedProjectFocusMinutes: (projectId) => focus.confirmedProjectFocusMinutes(projectId),
    subscribeTimer(listener) {
      let previous = timerFor(focus.getSnapshot?.());
      listener(previous);
      return focus.subscribe((event, snapshot) => {
        if (event === 'tick') return;
        const current = timerFor(snapshot);
        if (current?.todoId === previous?.todoId && current?.paused === previous?.paused) return;
        previous = current;
        listener(current);
      });
    },
    subscribeHistory(listener) {
      return focus.subscribe((event, snapshot) => {
        if (event === "history") listener(snapshot);
      });
    }
  };
}
