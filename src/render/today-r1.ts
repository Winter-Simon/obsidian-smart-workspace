import { setIcon } from "obsidian";
import { createTodayLayout, createTodayCapture, createTodayInspectorPane } from "./today-workbench-elements";
import type SmartHomepagePlugin from "../main";
import type { TodayTodo } from "../data/todo-types";
import { loadProjectDispatchData, type ProjectDispatchData } from "../data/workspace";
import { renderFeedbackStrip, patchFeedbackStrip } from "./workspace";
import { readTodosForDate } from "../data/diary";
import { todayExecutionTodos } from "../data/todo-visibility";
import { clearTaskSelection, rememberTaskSelection, selectedTaskId, showActionError } from "./r1-task";
import { renderTodayTaskCard } from "./today-task-card";
import { renderTodayTaskInspector } from "./today-inspector";
import { todayDraftsFor } from "./today-drafts";
import { todayDateOnly } from "../utils/date";
import { calculateR1TaskProgress } from "../data/r1-task-progress";
import { attachQueueLiveDrag } from "./queue-live-drag";
import { patchHeaderContext } from "./header";
import { TodayQuickAddQueue } from "./today-quick-add";
import { readDailyTodoInstances } from "../data/daily-todo-store";
import { reconcileConfirmedTodayTasks, retireConfirmedTodayTask, type ConfirmedTodayTask } from "./today-commit-projection";

interface TodayShell {
  list: HTMLElement;
  inspector: HTMLElement;
  request: number;
  collapsed: boolean;
  todos: TodayTodo[];
  disposeDrags: Array<() => void>;
  committingReorder: boolean;
  writeRevision: number;
  confirmedTodos: Map<string, ConfirmedTodayTask<TodayTodo>>;
}
const shells = new WeakMap<HTMLElement, TodayShell>();
/** Weakly owned by the plugin; pruned when a new route replaces its old Today DOM. */
const rootsByPlugin = new WeakMap<SmartHomepagePlugin, Set<HTMLElement>>();
/** A verified deletion/transfer must retire any quick-add display protection. */
export function forgetRecentlyConfirmedTodayTodo(plugin: SmartHomepagePlugin, todo: TodayTodo): void {
  if (!todo.stableId) return;
  const roots = rootsByPlugin.get(plugin);
  if (!roots) return;
  for (const root of roots) {
    if (!root.isConnected) { roots.delete(root); continue; }
    const shell = shells.get(root);
    if (!shell) { roots.delete(root); continue; }
    const retired = retireConfirmedTodayTask(shell.todos, shell.confirmedTodos, { stableId: todo.stableId, file: todo.file });
    if (retired.changed) {
      shell.writeRevision++;
      shell.request++; // invalidate any async owner read already in flight
      shell.todos = retired.tasks;
      renderTodayTaskList(plugin, root, shell);
    }
  }
}

const delayedDragRefresh = new WeakMap<HTMLElement, number>();
const feedbackGenerations = new WeakMap<HTMLElement, number>();
const quickFeedbackTimers = new WeakMap<HTMLElement, number>();
function scheduleQuickFeedback(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  const win = root.ownerDocument.defaultView;
  if (!win) return;
  const previous = quickFeedbackTimers.get(root);
  if (previous !== undefined) win.clearTimeout(previous);
  const timer = win.setTimeout(() => {
    quickFeedbackTimers.delete(root);
    if (root.isConnected) refreshDerivedFeedback(plugin, root);
  }, 220);
  quickFeedbackTimers.set(root, timer);
}


function refreshDerivedFeedback(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  if (!plugin.settings.showTodayStatusRail) return;
  const generation = (feedbackGenerations.get(root) ?? 0) + 1;
  feedbackGenerations.set(root, generation);
  void loadProjectDispatchData(plugin.app, plugin.settings).then(dispatch => {
    if (!root.isConnected || plugin.workspaceLevel !== "dispatch" || feedbackGenerations.get(root) !== generation) return;
    plugin.cacheDispatchData(dispatch);
    const strip = root.querySelector<HTMLElement>("[data-smart-feedback-strip]");
    if (strip) renderFeedbackUpdate(plugin, strip, dispatch);
  }).catch(error => console.error("[SW R1] Derived Today feedback refresh failed", error));
}
function renderFeedbackUpdate(plugin: SmartHomepagePlugin, strip: HTMLElement, dispatch: ProjectDispatchData): void {
  patchFeedbackStrip(plugin, strip, dispatch.report, dispatch.gapHistory ?? []);
}

/** A1: Today and Planner read the very same date tasks. No independent queue. */
export async function renderR1TodayWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement, dispatch: ProjectDispatchData): Promise<void> {
  // An off-DOM refresh must not collapse an already open Inspector.
  const previous = plugin.app.workspace.getLeavesOfType("smart-workspace-view")[0]?.view.containerEl
    .querySelector<HTMLElement>(".sws-r1-today");
  const restoreInspector = Boolean(previous?.classList.contains("is-inspector-open") && selectedTaskId(plugin));
  const active = previous?.ownerDocument.activeElement;
  const restoreField = restoreInspector && active instanceof HTMLElement && previous?.contains(active)
    ? active.getAttribute("aria-label") : null;
  if (!restoreInspector) clearTaskSelection(plugin);
  const root = parent.createDiv("sws-r1-today");
  renderFeedbackStrip(plugin, root, dispatch.report, dispatch.gapHistory ?? []);
  const { layout, main } = createTodayLayout(root);
  const { form, input, errorFeedback, retry } = createTodayCapture(main);
  const failed: string[] = [];
  // Visual-only cards render synchronously on Enter. Only the V1 Sidecar owns facts.
  const pendingHost = main.createDiv("sws-r1-today-pending");
  const createPendingCard = (title: string) => {
    const row = pendingHost.createDiv("sws-r1-today-pending-card");
    row.setAttr("aria-label", title);
    row.createSpan({ cls: "sws-r1-today-pending-check", attr: { "aria-hidden": "true" } });
    row.createSpan({ cls: "sws-r1-today-pending-title", text: title });
    return row;
  };

  let composing = false;
  const pendingInteractionIds: number[] = [];
  const queue = new TodayQuickAddQueue<TodayTodo>(async title => {
    const interactionId = pendingInteractionIds.shift();
    if (interactionId) plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
    const created = await plugin.addTodayQuickTodo(todayDateOnly(), title, interactionId);
    if (!created?.stableId) throw new Error("任务未创建：日期可能已经收卷");
    return created;
  });
  const displayStatus = () => {
    retry.hidden = failed.length === 0;
    errorFeedback.setText(failed.length
      ? `${failed.length} 项未保存 · 可以重试（其他输入不受影响）`
      : "");
  };
  const enqueueTitle = (title: string) => {
    const pendingRow = createPendingCard(title);
    const interactionId = plugin.renderInstrumentation.beginInteraction("today", "quick-add");
    pendingInteractionIds.push(interactionId);
    plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
    const shell = shells.get(root);
    if (shell) shell.writeRevision++;
    let result: "success" | "error" = "success";
    const write = queue.enqueue(title);
    void write.then(created => {
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
      const currentShell = shells.get(root);
      if (currentShell && root.isConnected) {
        currentShell.writeRevision++;
        currentShell.confirmedTodos.set(created.stableId!, { task: created, confirmedAt: Date.now() });
        if (!currentShell.todos.some(task => task.stableId === created.stableId)) currentShell.todos.push(created);
      }
      pendingRow.addClass("is-committed");
    }).catch(error => {
      result = "error";
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
      pendingRow.addClass("is-failed");
      pendingRow.setAttr("aria-label", `待办创建失败：${title}`);
      failed.push(title);
      showActionError(error);
    }).finally(() => {
      const currentShell = shells.get(root);
      if (currentShell && root.isConnected && queue.pending === 0) {
        renderTodayTaskList(plugin, root, currentShell);
        pendingHost.querySelectorAll<HTMLElement>(".sws-r1-today-pending-card.is-committed").forEach(row => row.remove());
        scheduleQuickFeedback(plugin, root);
      }
      displayStatus();
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
      plugin.renderInstrumentation.finishInteraction(interactionId, result);
    });
  };
  retry.addEventListener("click", () => {
    const titles = failed.splice(0);
    pendingHost.querySelectorAll<HTMLElement>(".sws-r1-today-pending-card.is-failed").forEach(row => row.remove());
    retry.hidden = true;
    titles.forEach(enqueueTitle);
    input.focus({ preventScroll: true });
  });
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("input", () => {
    if (!queue.pending && !failed.length) errorFeedback.setText("");
  });
  input.addEventListener("keydown", event => {
    if ((event.isComposing || composing) && event.key === "Enter") event.preventDefault();
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      input.value = ""; errorFeedback.setText("");
      input.focus({ preventScroll: true });
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (composing || (event instanceof SubmitEvent && event.submitter && (event.submitter as HTMLButtonElement).disabled)) return;
    const title = input.value.trim();
    if (!title || title.length > 500) return;
    input.value = "";
    input.focus({ preventScroll: true });
    enqueueTitle(title);
  });
  const list = main.createDiv("sws-r1-today-list");
  const { split, inspector } = createTodayInspectorPane(layout);
  const shell: TodayShell = { list, inspector, request: 0, collapsed: !restoreInspector,
    todos: [], disposeDrags: [], committingReorder: false,
    writeRevision: 0, confirmedTodos: new Map() };
  shells.set(root, shell);
  let roots = rootsByPlugin.get(plugin);
  if (!roots) { roots = new Set(); rootsByPlugin.set(plugin, roots); }
  for (const previous of roots) if (!previous.isConnected) roots.delete(previous);
  roots.add(root);
  setTodayInspectorVisible(shell, root, restoreInspector);
  const resizeWidth = (width: number, persist = false) => {
    const value = Math.max(300, Math.min(530, Math.round(width)));
    layout.style.setProperty("--sws-r1-today-inspector-width", `${value}px`);
    split.setAttr("aria-valuenow", String(value));
    if (persist) {
      try { window.localStorage.setItem(`sws-today-inspector-width:${plugin.app.vault.getName()}`, String(value)); }
      catch { /* Optional UI preference only. */ }
    }
  };
  try {
    const saved = Number(window.localStorage.getItem(`sws-today-inspector-width:${plugin.app.vault.getName()}`));
    if (saved >= 300 && saved <= 530) resizeWidth(saved);
  } catch { /* Storage may be unavailable in isolated Obsidian windows. */ }
  split.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    const move = (step: PointerEvent) => { resizeWidth(layout.getBoundingClientRect().right - step.clientX); };
    const stop = () => {
      const width = Number.parseInt(layout.style.getPropertyValue("--sws-r1-today-inspector-width"), 10);
      if (Number.isFinite(width)) resizeWidth(width, true);
      split.removeEventListener("pointermove", move);
      split.removeEventListener("pointerup", stop);
      split.removeEventListener("pointercancel", stop);
    };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", stop);
    split.addEventListener("pointercancel", stop);
  });
  split.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const currentWidth = inspector.getBoundingClientRect().width;
    resizeWidth(currentWidth + (event.key === "ArrowLeft" ? 20 : -20), true);
  });
  const closeDetails = () => closeTodayInspector(plugin, shell, root);
  root.addEventListener("keydown", event => {
    const focused = event.target;
    const editable = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
      || (focused instanceof HTMLElement && focused.isContentEditable);
    if (event.key === "Escape" && !shell.collapsed) {
      event.preventDefault();
      closeDetails();
    } else if (!editable && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      const buttons = Array.from(shell.list.querySelectorAll<HTMLButtonElement>(".sws-r1-task-select"));
      if (!buttons.length) return;
      const current = buttons.indexOf(focused as HTMLButtonElement);
      if (current < 0 && !(focused instanceof HTMLElement && root.contains(focused))) return;
      event.preventDefault();
      buttons[current < 0 ? 0 : Math.max(0, Math.min(buttons.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)))].focus();
    }
  });
  // The homepage already resolved the current Dispatch snapshot. Avoid a second
  // Vault read and a duplicate score recomputation during initial route render.
  shell.todos = todayExecutionTodos(dispatch.todos);
  renderTodayTaskList(plugin, root, shell);
  if (restoreField) {
    Array.from(shell.inspector.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea"))
      .find(field => field.getAttribute("aria-label") === restoreField)?.focus({ preventScroll: true });
  }
}

function setTodayInspectorVisible(shell: TodayShell, root: HTMLElement, visible: boolean): void {
  root.toggleClass("is-inspector-open", visible);
  root.toggleClass("is-inspector-collapsed", !visible);
  shell.inspector.inert = !visible;
  shell.inspector.setAttr("aria-hidden", String(!visible));
  // The panel has no separate toggle control.
}
function closeTodayInspector(plugin: SmartHomepagePlugin, shell: TodayShell, root: HTMLElement): void {
  if (shell.collapsed) return;
  const pendingKey = shell.inspector.dataset.draftKey;
  if (pendingKey) void todayDraftsFor(plugin).flushKey(pendingKey).catch(showActionError);
  const selected = selectedTaskId(plugin);
  shell.collapsed = true;
  setTodayInspectorVisible(shell, root, false);
  clearTaskSelection(plugin);
  shell.list.querySelectorAll<HTMLElement>(".sws-r1-task-row.is-selected").forEach(row => row.removeClass("is-selected"));
  const row = Array.from(shell.list.querySelectorAll<HTMLElement>(".sws-r1-task-row"))
    .find(candidate => Boolean(selected && candidate.dataset.taskId === selected));
  row?.querySelector<HTMLButtonElement>(".sws-r1-task-select")?.focus({ preventScroll: true });
}

/** Filtering and selecting are local UI projections; neither triggers a Vault read. */
function renderTodayTaskList(plugin: SmartHomepagePlugin, root: HTMLElement, shell: TodayShell): void {
  const previousScroll = shell.list.scrollTop;
  const pageScroller = root.closest<HTMLElement>(".view-content") ?? root;
  const pageScrollTop = pageScroller.scrollTop;
  const focused = root.ownerDocument.activeElement as HTMLElement | null;
  const focusedId = focused?.closest<HTMLElement>(".sws-r1-task-row")?.dataset.taskId;
  const focusedAction = focused?.classList.contains("sws-r1-task-check") ? "sws-r1-task-check" : "sws-r1-task-select";
  const completedOpen = shell.list.querySelector<HTMLDetailsElement>(".sws-r1-today-finished")?.open ?? false;
  shell.disposeDrags.forEach(dispose => dispose());
  shell.disposeDrags = [];
  shell.list.empty();
  const todos = shell.todos;
  const all = todos;
  const open = all.filter(task => !task.completed);
  const done = all.filter(task => task.completed);
  const progress = calculateR1TaskProgress(todos);
  // The top masthead, directly after “工作台”, owns the compact Today summary.
  // The D grade strip is a different historical metric, so do not rewrite it.
  const masthead = root.closest<HTMLElement>(".smart-homepage-root");
  if (masthead) {
    patchHeaderContext(masthead, "今日", `${done.length}/${todos.length} · ${progress.percentage}%`);
    masthead.querySelector<HTMLElement>(".sws-page-context")?.addClass("is-today-summary");
  }
  if (progress.duplicateIds.length) shell.list.createDiv({
    cls: "sws-planning-conflict",
    text: `检测到 ${progress.duplicateIds.length} 个重复任务身份；为安全起见未重复计权。`
  });
  const visibleOpen = open;
  const visibleDone = done;
  if (!all.length) shell.list.createDiv({ cls: "sws-r1-today-empty", text: "还没有今日任务。从上方新建一项，开始今天的工作。" });


  const choose = (todo: TodayTodo) => {
    if (!shell.collapsed && todo.stableId && selectedTaskId(plugin) === todo.stableId) {
      closeTodayInspector(plugin, shell, root);
      return;
    }
    rememberTaskSelection(plugin, todo);
    shell.collapsed = false;
    setTodayInspectorVisible(shell, root, true);
    shell.list.querySelectorAll<HTMLElement>(".sws-r1-task-row").forEach(row =>
      row.toggleClass("is-selected", Boolean(todo.stableId && row.dataset.taskId === todo.stableId)));
    renderTodayTaskInspector(plugin, shell.inspector, todo, {
      close: () => closeTodayInspector(plugin, shell, root),
      changed: () => refreshR1TodayWorkspace(plugin, root),
      subtasksChanged: () => refreshR1TodaySidecarTask(plugin, root, todo)
    });
  };
  const callbacks = {
    onSelect: choose,
    afterChange: () => refreshR1TodayWorkspace(plugin, root),
    onImportanceChange: async (todo: TodayTodo, next: boolean, row: HTMLElement): Promise<void> => {
      // Importance is metadata, not a sort key. Keep the same card in the same slot.
      const committed = await plugin.setTodoImportant(todo, next, { skipTodaySurfaceRefresh: true });
      if (!committed || !row.isConnected) return;
      row.toggleClass("is-important", next);
      const star = row.querySelector<HTMLButtonElement>(".sws-r1-task-star");
      star?.toggleClass("is-important", next);
      star?.setAttr("aria-label", next ? "取消重要" : "设为重要");
      if (star) star.title = next ? "取消重要" : "设为重要";
      scheduleQuickFeedback(plugin, root);
    }
  };
  const group = (name: string, items: TodayTodo[]) => {
    if (!items.length) return;
    const heading = shell.list.createDiv("sws-r1-today-group-heading");
    heading.createSpan({ text: name });
    heading.createSpan({ text: String(items.length), cls: "sws-r1-today-group-count" });
    const container = shell.list.createDiv("sws-r1-today-group");
    items.forEach(todo => renderTodayTaskCard(plugin, container, todo, callbacks));
    const movable = items.filter(todo => todo.source === "ordinary" && Boolean(todo.stableId) && !todo.completed);
    if (movable.length >= 2) shell.disposeDrags.push(attachQueueLiveDrag(container, {
      entries: movable.map(todo => ({ key: `${todo.file.path}|${todo.stableId}`, item: todo })),
      rowSelector: ".sws-r1-task-row", keyAttribute: "data-sws-todo-key",
      handleSelector: ".sws-r1-card-body",
      dragActivationSelector: ".sws-r1-card-body",
      wholeRow: true,
      groupKey: todo => `${todo.file.path}|${todo.storage ?? "markdown"}`,
      optimisticDrop: true,
      liveDomReorder: true,
      onCommit: async (moving, target, placement) => {
        shell.committingReorder = true;
        try {
          const committed = await plugin.placeTodoInQueue(moving, target, placement,
            { motion: "none", skipTodaySurfaceRefresh: true });
          if (!committed) return false;
          // The Sidecar/Markdown owner has committed: update only this existing projection.
          const oldIndex = shell.todos.findIndex(todo => todo.stableId === moving.stableId && todo.file.path === moving.file.path);
          if (oldIndex >= 0) {
            const [entry] = shell.todos.splice(oldIndex, 1);
            const destination = shell.todos.findIndex(todo => todo.stableId === target.stableId && todo.file.path === target.file.path);
            if (destination < 0) return false;
            shell.todos.splice(destination + (placement === "after" ? 1 : 0), 0, entry!);
          }
          return true;
        } finally {
          shell.committingReorder = false;
        }
      },
      onError: showActionError
    }));
  };
  // A single, user-ordered sequence: the star never creates a separate sort lane.
  group("待办", visibleOpen);
  if (visibleDone.length) {
    const finished = shell.list.createEl("details", { cls: "sws-r1-today-finished" });
    finished.open = completedOpen || Boolean(focusedId && visibleDone.some(todo => todo.stableId === focusedId));
    finished.createEl("summary", { text: `已完成 · ${visibleDone.length}` });
    visibleDone.forEach(todo => renderTodayTaskCard(plugin, finished, todo, callbacks));
  }
  let current = all.find(todo => Boolean(todo.stableId && todo.stableId === selectedTaskId(plugin))) ?? null;

  if (!current && !shell.collapsed) {
    current = visibleOpen[0] ?? visibleDone[0] ?? null;
    if (current) rememberTaskSelection(plugin, current);
    else clearTaskSelection(plugin);
  }
  if (current?.completed) {
    const finished = shell.list.querySelector<HTMLDetailsElement>(".sws-r1-today-finished");
    if (finished) finished.open = true;
  }
  if (!shell.collapsed) {
    if (!current) closeTodayInspector(plugin, shell, root);
    else if (shell.inspector.dataset.draftKey !== todayDraftsFor(plugin).key(current)
      || !shell.inspector.firstElementChild) {
      renderTodayTaskInspector(plugin, shell.inspector, current, {
        close: () => closeTodayInspector(plugin, shell, root),
        changed: () => refreshR1TodayWorkspace(plugin, root),
        subtasksChanged: () => refreshR1TodaySidecarTask(plugin, root, current!)
      });
    }
    // Same selected identity retains its Inspector DOM, draft, focus and scroll.
  }
  shell.list.querySelectorAll<HTMLElement>(".sws-r1-task-row").forEach(row =>
    row.toggleClass("is-selected", Boolean(current?.stableId && row.dataset.taskId === current.stableId)));
  shell.list.scrollTop = previousScroll;
  pageScroller.scrollTop = pageScrollTop;
  if (focusedId) {
    const row = Array.from(shell.list.querySelectorAll<HTMLElement>(".sws-r1-task-row"))
      .find(candidate => candidate.dataset.taskId === focusedId);
    row?.querySelector<HTMLButtonElement>(`.${focusedAction}`)?.focus({ preventScroll: true });
  }
}

/**
 * Reconcile one verified DailySidecar task after an inline subtask mutation.
 * Avoid a full date projection plus all Project Task stores, and preserve the
 * live Today shell/quick-add input. Only this task's Inspector is rebuilt.
 */
async function refreshR1TodaySidecarTask(
  plugin: SmartHomepagePlugin, root: HTMLElement, owner: TodayTodo
): Promise<void> {
  const shell = shells.get(root);
  if (!shell || !root.isConnected || owner.storage !== "daily-sidecar" || !owner.stableId) {
    await refreshR1TodayWorkspace(plugin, root);
    return;
  }
  const generation = ++shell.request;
  const current = await readDailyTodoInstances(plugin.app, plugin.settings, owner.file.basename);
  if (!root.isConnected || generation !== shell.request || plugin.workspaceLevel !== "dispatch") return;
  const changed = current.find(todo => todo.stableId === owner.stableId);
  if (!changed) {
    await refreshR1TodayWorkspace(plugin, root);
    return;
  }
  shell.writeRevision++;
  const index = shell.todos.findIndex(todo => todo.stableId === changed.stableId && todo.file.path === changed.file.path);
  if (index < 0) return;
  shell.todos[index] = changed;
  renderTodayTaskList(plugin, root, shell);
  if (!shell.collapsed && selectedTaskId(plugin) === changed.stableId) {
    renderTodayTaskInspector(plugin, shell.inspector, changed, {
      close: () => closeTodayInspector(plugin, shell, root),
      changed: () => refreshR1TodayWorkspace(plugin, root),
      subtasksChanged: () => refreshR1TodaySidecarTask(plugin, root, changed)
    });
  }
}

export async function refreshR1TodayWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement): Promise<void> {
  const shell = shells.get(root);
  if (!shell || !root.isConnected) return;
  // External Vault updates may arrive during a live drag/owner commit. Do not
  // destroy its pointer-captured DOM or project uncommitted order over the UI.
  if (shell.committingReorder || root.querySelector(".is-queue-live-dragging")) {
    if (!delayedDragRefresh.has(root)) {
      const view = root.ownerDocument.defaultView;
      if (view) delayedDragRefresh.set(root, view.setTimeout(() => {
        delayedDragRefresh.delete(root);
        if (root.isConnected) void refreshR1TodayWorkspace(plugin, root).catch(showActionError);
      }, 180));
    }
    return;
  }
  const request = ++shell.request;
  const writeRevision = shell.writeRevision;
  const date = todayDateOnly();
  const daily = await readTodosForDate(plugin.app, plugin.settings, date);
  // A read started before a successful write must never replace its newer UI projection.
  if (request !== shell.request || writeRevision !== shell.writeRevision
    || plugin.workspaceLevel !== "dispatch") return;
  shell.todos = reconcileConfirmedTodayTasks(todayExecutionTodos(daily), shell.confirmedTodos, Date.now());
  renderTodayTaskList(plugin, root, shell);
  // Scoring/closeout remains a distinct projection, never the owner of task facts.
  if (root.isConnected) refreshDerivedFeedback(plugin, root);
}
