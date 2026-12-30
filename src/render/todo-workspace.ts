import { createDetachedEl } from "../ui/create-detached-el";
import { handleAsyncAction } from "../ui/async-action";
import { Menu, setIcon } from 'obsidian';
import { copy, type Todo, type TodoChild } from '../todo/model';
import { pathToNode } from '../todo/domain';
import type { TodoRequest } from '../todo/transactions';
import { localDateAt, type MetricDefinition, type MetricObservation } from '../todo/metric-evaluator';
import type { NewTodo } from '../todo/model';
import { TodoWorkspacePresenter, type TodoWorkspacePort } from './todo-workspace-presenter';
import { attachQueueLiveDrag } from './queue-live-drag';
import { mountTodoRoutePanels, type PlannerSources } from './todo-workspace-routes';
import { flushProjectDescriptionDrafts } from './project-canonical-panel';
import { createTodayTaskCardElements, bindTodayTaskCardBehavior } from './today-card-elements';
import { mountTaskDeleteConfirmation } from './today-delete-confirmation';
import { mountTaskEstimatePicker } from './today-estimate-picker';
import { createInspectorDescriptionDraftSession } from './today-inspector-drafts';
import { mountTodayProjectPicker } from './today-project-picker';
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { mountTodoReminderPanel, retryTodoReminderUpdate } from './todo-reminder-panel';
import { projectTodoDateLabel, projectTodoRows, projectTodoTargets, type ProjectTodoRow } from './project-todo-timeline';
import { mountTodoRecurrenceInspector } from './todo-recurrence-inspector';
import { createTodayInspectorChildRow, bindTodayInspectorChildRowBehavior, createTodayInspectorSection as section, fillInspectorHeading } from './today-inspector-elements';
import { createTodayLayout, createTodayCapture, createTodayInspectorPane } from './today-workbench-elements';
import { bindDeferredWidth } from './deferred-width';
import { calendarResizePreview, maxInspectorWidth, minInspectorWidth, todoInspectorLayout } from './todo-inspector-layout';
import { parseDateOnly } from '../utils/date';
import type { ConfirmedTodoFocusState, FocusWorkspacePort } from '../focus/workspace-bridge';
import type { FocusSession } from '../focus/types';
import type { TodoTimer } from '../focus/todo-workspace-adapter';
import type { JourneyReadSources } from '../data/journey-read-sources';
import { newQuantityMetric, quantityMetricOperation } from '../todo/quantity-metric';
import { actualTimeProjection, createTodoCompletionResolver, quantityCompletionDecision, toggleCompletionDecision } from './todo-actual-time';
import { mountActualTimeDialog } from './today-actual-time-dialog';
import { mountInspectorFocusTime } from './focus-time-component';
import { mountInspectorSmartFocus, type SmartFocusDefaults } from './smart-focus-rule-editor';
import { formatFocusDuration } from '../focus/time-projection';
import { mountTodoInlineQuantity, type TodoInlineQuantityState } from './todo-inline-quantity';
import type { SmartHomepageSettings } from '../settings/model';
import { t } from '../i18n/messages';
import { uiDate } from '../i18n/language';

function isReminderPatch(request: TodoRequest): request is Extract<TodoRequest, { kind: 'patch' }> & { patch: { reminderAt: string } } {
  return request.kind === 'patch' && typeof request.patch.reminderAt === 'string' && Object.keys(request.patch).length === 1;
}

/** UI transport contract only. SW-003 owns restore-child validation and persistence. */
export interface RestoreChildUiIntent {
  rootId: string;
  childId: string;
  parentId: string;
  index: number;
  subtree: TodoChild;
  deletionEventId: string;
}
/** SW-013: a Project execution page mounts this same workbench, scoped by the
 * Project identity. The Project surface supplies no renderer, card form, data
 * source or writer of its own - only the Project commands the scope needs. */
export interface TodoWorkspaceProjectScope {
  /** Only Todos carrying this canonical Project identity are projected. */
  projectId: string;
  /** Display name used by the scoped capture and empty copy. */
  name?: string;
  /**
   * Persist a complete canonical Project order (`projectPort` project-reorder),
   * spanning scheduled + unscheduled + completed roots. `base` is the order the
   * list showed; `next` is the order after the gesture. The scoped list never
   * falls back to a per-date reorder: a mixed-date list has no date scope.
   */
  reorder?: (base: readonly string[], next: readonly string[]) => Promise<void>;
  /**
   * Create a root through the atomic Project command, which also advances the
   * Project-order causal head. A plain `create` would append to the derived
   * project order without that head, so a cold reopen could replay the order
   * out of causal order.
   */
  create?: (title: string, todoId: string, commandId: string) => Promise<unknown>;
  createQuantity?: (input: NewTodo, definition: MetricDefinition, openingObservation: MetricObservation) => Promise<unknown>;
  /** Move a Todo to another Project (or clear it) through the Project port so
   * the atomic transfer token can be undone. */
  assignProject?: (todoId: string, targetProjectId: string | null) => Promise<void>;
  /** Explicit feedback for a rejected scoped gesture. Never a silent bounce. */
  report?: (message: string) => void;
}
export interface TodoWorkspaceViewOptions {
  noteActions?: import('../notes/actions').NoteActions;
  appearance?: Partial<SmartHomepageSettings>;
  onUnavailable?: (message: string) => void;
  now?: () => Date; retryDelays?: number[]; preferenceKey: string;
  projects?: readonly { id: string; name: string; icon?: string; tone?: string }[]; onFocus?: (todoId: string) => void;
  onOpenProject?: (projectId: string) => void;
  /** Inject only after SW-003 publishes a receipt-backed identity-preserving restore-child command. */
  onRestoreChild?: (intent: RestoreChildUiIntent) => Promise<{ eventId: string }>;
  /** Read-only projection of confirmed Focus facts, keyed by stable Todo ID. */
  confirmedFocusMinutes?: (todoId: string) => number | null;
  /** Tri-state Focus history avoids treating loading/error as a confirmed zero. */
  confirmedTodoFocus?: (todoId: string) => ConfirmedTodoFocusState;
  confirmedFocusSessions?: (todoId: string) => readonly FocusSession[] | null;
  smartFocusSettings?: () => SmartFocusDefaults;
  retryFocusHistory?: () => Promise<void>;
  journeySources?: JourneyReadSources;
  confirmedFocusHistory?: FocusWorkspacePort['confirmedHistory'];
  /** Project-level Focus uses the same engine and confirmed history cache. */
  onFocusProject?: (projectId: string) => void;
  confirmedProjectFocusMinutes?: (projectId: string) => number | null;
  /** History-only notification; must not be wired to the one-second tick stream. */
  subscribeFocusHistory?: (listener: () => void) => () => void;
  subscribeFocusTimer?: (listener: (timer: TodoTimer) => void) => () => void;
  planner?: PlannerSources;
  initialDrafts?: ReadonlyArray<readonly [string, { value: string; dirty: boolean; error: boolean; baseHeads: readonly string[] }]>;
  initialSelectedId?: string | null;
  /** The isolated session can keep unconfirmed intents across ItemView remounts. */
  presenter?: TodoWorkspacePresenter;
  /** The actual V1 Shell owns branding, navigation and page context. */
  inheritedShell?: boolean;
  statisticsHeader?: HTMLElement;
  writing?: import('../notes/writing-history').WritingPort;
  onProjection?: (todos: readonly Todo[]) => void;
  /** Present the same Today workbench as one Project's execution surface. The
   * Filter is the only Project-specific input; capture, cards, Inspector,
   * selection, undo and every command stay identical to Today. */
  projectScope?: TodoWorkspaceProjectScope;
}
/** Canonical Todo IDs are generated by the owner. The scoped capture uses the
 * same ID space as every other Today adapter; it never reuses a Project order key. */
function newTodoId(win: Window): string {
  const cryptoApi = win.crypto ?? crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
let nextSidebarId = 0;
/** P3 isolated product surface. Reuses the accepted compact UI vocabulary and
 * live-drag implementation; all entity writes go through the injected runtime. */
export function mountTodoWorkspace(parent: HTMLElement, runtime: TodoWorkspacePort, options: TodoWorkspaceViewOptions) {
  const doc = parent.ownerDocument, win = doc.defaultView!;
  const projectScopeId = options.projectScope?.projectId ?? null;
  const projectScoped = projectScopeId !== null;
  const projectLabel = options.projectScope?.name ?? t('focus.projectSource');
  const ui = options.presenter ?? new TodoWorkspacePresenter(runtime, { ...(options.now ? { now: options.now } : {}), ...(options.retryDelays ? { retryDelays: options.retryDelays } : {}) });
  // Only a runtime with the SW-003 canonical Project port can enable the
  // identity-preserving restore command by default. Never start a second writer.
  const restoreChild = options.onRestoreChild ?? (typeof runtime.projectPort === 'function'
    ? (intent: RestoreChildUiIntent) => ui.send({ kind: 'restore-child', todoId: intent.rootId,
        targetId: intent.childId, removedBy: intent.deletionEventId,
        at: (options.now ?? (() => new Date()))().toISOString() }, runtime.revision(intent.rootId))
    : undefined);
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, host: HTMLElement, cls = '', text = ''): HTMLElementTagNameMap[K] => {
    const node = createDetachedEl(doc, tag); node.className = cls; node.textContent = text; host.append(node); return node;
  };
  const button = (host: HTMLElement, label: string, action: () => void, icon?: string, text = '') => {
    const node = element('button', host, '', text); node.type = 'button'; node.setAttribute('aria-label', label); node.title = label;
    if (icon) setIcon(node, icon); node.addEventListener('click', () => { if (!closing) action(); }); return node;
  };
  const root = element('div', parent, 'sws-r1-today sws-p3-isolated sws-p3-product-layout');
  if (projectScoped) { root.dataset.route = 'project'; root.dataset.projectScope = projectScopeId; }
  const deletionConfirmation = mountTaskDeleteConfirmation(root);
  const actualTimeDialog = mountActualTimeDialog(root);
  const descendantCount = (node: TodoChild): number => node.children.reduce((sum, child) => sum + 1 + descendantCount(child), 0);
  if (!options.inheritedShell && !projectScoped) {
    element('div', root, 'sws-p3-brand', 'Smart WorkSpace');
    if (runtime.isolationNotice) element('div', root, 'sws-p3-notice', t('tasks.isolated'));
  } else { root.dataset.v1Shell = 'true'; root.setAttribute('aria-label', runtime.isolationNotice ? t('tasks.isolated') : t('tasks.heading')); }
  const { layout, main, header, pageTitle } = createTodayLayout(root);
  // The Project page owns its own dossier heading and the collapsible overview
  // bar, so the embedded workbench must not repeat a second page title.
  if (projectScoped) header.hidden = true;
  if (!options.inheritedShell && !projectScoped) button(header, t('tasks.reload'), () => { void runtime.refresh().catch(() => {}); }, 'refresh-cw');
  const { create: capture, form, input, errorFeedback: errors } = createTodayCapture(main);
  type QuantityIcon = SmartHomepageSettings['quantityTodoIcon'];
  const quantityIconNames: Record<QuantityIcon, string> = {
    growth: 'chart-no-axes-column-increasing', ruler: 'ruler', gauge: 'gauge',
  };
  let quantityIcon: QuantityIcon = options.appearance?.quantityTodoIcon ?? 'growth';
  const activeQuantityIcon = () => quantityIconNames[quantityIcon];
  const paintQuantityIcon = (host: HTMLElement, icon = activeQuantityIcon()) => {
    if (host.dataset.quantityIcon === icon) return;
    host.replaceChildren();
    setIcon(host, icon);
    host.dataset.quantityIcon = icon;
  };
  // Fast creation always starts as an ordinary Todo. Type, target and unit are
  // configured in the Inspector after creation, not in a second capture form.
  root.append(errors); // Shared Inspector failures stay reachable when a route hides capture.
  errors.removeAttribute('role'); errors.removeAttribute('aria-live');
  const failureGroup = createDetachedEl(doc, 'details'); failureGroup.className = 'sws-p3-failure-group';
  const failureSummary = element('summary', failureGroup);
  failureSummary.setAttribute('aria-live', 'polite');
  const failureList = element('ol', failureGroup, 'sws-p3-failure-list');
  let failureSignature = '', failureCount = 0;
  const undoHost = element('div', main, 'sws-p3-undo');
  let undoAction: (() => Promise<unknown>) | null = null;
  let undoValidity: (() => boolean) | null = null;
  let undoBusy = false, undoTimer: number | undefined;
  let groupHeading: HTMLElement | null = null, groupHasActiveTasks = false;
  const refreshUndoHost = () => {
    undoHost.hidden = undoAction === null;
    if (groupHeading) groupHeading.hidden = !groupHasActiveTasks && undoAction === null;
  };
  const dismissUndo = () => {
    if (undoTimer !== undefined) win.clearTimeout(undoTimer);
    undoTimer = undefined; undoAction = null; undoValidity = null; undoBusy = false;
    undoButton.disabled = false; undoButton.hidden = true; refreshUndoHost();
  };
  const undoButton = button(undoHost, t('tasks.undoRecent'), () => {
    if (!undoAction || undoBusy) return;
    undoBusy = true; undoButton.disabled = true; undoButton.title = t('tasks.undoing');
    void undoAction().then(dismissUndo).catch(() => {
      undoBusy = false; undoButton.disabled = false; undoButton.title = t('tasks.undoFailed');
    });
  }, 'undo-2');
  undoButton.classList.add('sws-p3-undo-button');
  undoButton.hidden = true; undoHost.hidden = true;
  const showUndo = (action: () => Promise<unknown>, isValid?: () => boolean) => {
    if (undoTimer !== undefined) win.clearTimeout(undoTimer);
    undoAction = action; undoValidity = isValid ?? null; undoBusy = false; undoButton.disabled = false;
    undoButton.hidden = false; undoButton.title = t('tasks.undoDelete'); refreshUndoHost();
    undoTimer = win.setTimeout(() => { if (!undoBusy) dismissUndo(); }, 8000);
  };
  const list = element('div', main, 'sws-r1-today-list sws-p3-today-list');
  const empty = element('div', list, 'sws-r1-today-empty', projectScoped
    ? t('tasks.emptyProject', { project: projectLabel })
    : t('tasks.noToday'));
  const groupHeadingElement = element('div', list, 'sws-r1-today-group-heading');
  groupHeading = groupHeadingElement;
  element('span', groupHeadingElement, '', t('tasks.heading'));
  const groupCount = element('span', groupHeadingElement, 'sws-r1-today-group-count');
  groupHeadingElement.append(undoHost);
  const activeList = element('div', list, 'sws-r1-today-group sws-p3-active');
  const projectGroups = new Map<string, { section: HTMLElement; heading: HTMLElement; list: HTMLElement }>();
  const projectRows = new Map<string, ProjectTodoRow>();
  let revealedProjectRoots: ReadonlySet<string> | undefined;
  let projectDate = '';
  const projectTimeline = projectScoped ? element('div', list, 'sws-p3-project-timeline') : null;
  if (projectScoped) {
    activeList.hidden = true;
    groupCount.hidden = true;
    groupHeadingElement.firstElementChild?.remove();
  }
  const complete = element('details', list, 'sws-r1-today-finished sws-p3-completed');
  if (projectScoped) complete.dataset.timeGroup = 'completed';
  const completeSummary = element('summary', complete);
  const completeChevron = element('span', completeSummary, 'sws-p3-completed-chevron');
  completeChevron.setAttribute('aria-hidden', 'true'); setIcon(completeChevron, 'chevron-right');
  const completeCaption = element('span', completeSummary, '', t('tasks.completed'));
  const completeLabel = element('span', completeSummary, 'sws-p3-completed-count', '0');
  const completeList = element('div', complete, 'sws-r1-today-group');
  const { split: splitter, inspector: aside } = createTodayInspectorPane(layout);
  aside.classList.add('sws-r1-today-inspector');
  aside.id = `sws-p3-sidebar-${++nextSidebarId}`;
  const rail = element('div', layout, 'sws-p3-sidebar-rail'); layout.insertBefore(rail, splitter); rail.append(splitter);
  const inspector = element('div', aside, 'sws-p3-task-inspector');
  const inspectorEmpty = element('p', aside, 'sws-p3-inspector-empty', t('tasks.selectForDetails')); inspectorEmpty.hidden = true;
  const calendarSidebar = element('div', aside, 'sws-p3-calendar-sidebar'); calendarSidebar.hidden = true;
  const cards = new Map<string, ReturnType<typeof makeCard>>();
  let activeTimer: TodoTimer = null;
  const timerLabel = (id: string) => activeTimer?.todoId === id
    ? t(activeTimer.paused ? 'focus.revealPaused' : 'focus.revealTodo') : t('focus.start');
  type DragItem = { id: string; rootId: string; parentId: string | null; group?: string };
  const drags = new Map<HTMLElement, { items: Map<string, DragItem>; dispose(): void }>();
  const expanded = new Set<string>();
  const draftSession = createInspectorDescriptionDraftSession({
    confirmed: id => runtime.query.get(id)?.description ?? null,
    revision: id => runtime.revision(id),
    write: (id, value, heads) => ui.send({ kind: 'patch', todoId: id, patch: { description: value } }, [...heads]),
    failed: id => {
      const entry = ui.failures.find(({ command }) =>
        command.request.kind === 'patch' && command.request.todoId === id &&
        typeof command.request.patch.description === 'string');
      if (!entry || entry.command.request.kind !== 'patch') return null;
      return { commandId: entry.command.commandId, value: entry.command.request.patch.description! };
    },
    retry: commandId => ui.retry(commandId),
  }, options.initialDrafts);
  const untrackNotes = options.noteActions?.track(draftSession);
  const place = (host: HTMLElement, nodes: HTMLElement[]) => {
    // A confirmation must not restore the pre-gesture DOM order under the pointer.
    if (host.classList.contains('is-queue-live-dragging')) return;
    const focused = doc.activeElement;
    let next = host.firstElementChild;
    for (const node of nodes) { if (node === next) next = next.nextElementSibling; else host.insertBefore(node, next); }
    if (focused instanceof win.HTMLElement && focused.matches('.sws-r1-today-detail-child[tabindex]')
      && doc.activeElement !== focused && host.contains(focused)) focused.focus({ preventScroll: true });
  };
  let inspectorId: string | null = null, disposed = false, closing = false, composing = false;
  let disposeInspectorLayout: (retainView?: boolean) => void = () => {};
  let scopeDate: string | null = null;
  let reviewRows: ((tasks: readonly Todo[]) => Todo[]) | undefined;
  let previousCompletedOpen = false;
  let calendarPaneMotion: Animation | undefined;
  let calendarPaneDate: string | null = null;
  let calendarPaneTask: string | null = null;
  let skipCalendarPaneMotion = false;
  let collapsed = ui.selectedId === null, calendarMode = false, calendarDay = false;
  let closeCalendarDay: (() => void) | undefined;
  let todaySelection: string | null = null, todayCollapsed = false;
  let lastSelectedId: string | null = ui.selectedId;
  let outsideTodayDetail: string | null = null;
  let sidebarOpen = false, sidebarExitTimer: number | undefined;
  let releaseCalendarPane: (() => void) | undefined;
  let inspectorSurface = '';
  const inspectorHistoryKey = '__swsTodoInspector';
  const inspectorHistoryBaseKey = '__swsTodoInspectorBase';
  const inspectorHistoryOwner = newTodoId(win);
  type InspectorHistoryMarker = { owner: string; todoId: string; route: string };
  let inspectorHistoryEntry = false, inspectorForwardAvailable = false, applyingInspectorHistory = false;
  let inspectorHistoryRoute = '';
  const currentRoute = () => root.dataset.route ?? 'today';
  const readInspectorHistoryMarker = (state: unknown): InspectorHistoryMarker | null => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return null;
    const marker = (state as Record<string, unknown>)[inspectorHistoryKey];
    if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return null;
    const value = marker as Record<string, unknown>;
    return value.owner === inspectorHistoryOwner && typeof value.todoId === 'string' && typeof value.route === 'string'
      ? { owner: inspectorHistoryOwner, todoId: value.todoId, route: value.route } : null;
  };
  const readInspectorHistoryBaseMarker = (state: unknown): { owner: string; route: string } | null => {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return null;
    const marker = (state as Record<string, unknown>)[inspectorHistoryBaseKey];
    if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return null;
    const value = marker as Record<string, unknown>;
    return value.owner === inspectorHistoryOwner && typeof value.route === 'string'
      ? { owner: inspectorHistoryOwner, route: value.route } : null;
  };
  const writeInspectorHistory = (todoId: string, replace: boolean) => {
    const state: unknown = win.history.state;
    const base = state && typeof state === 'object' && !Array.isArray(state) ? state as Record<string, unknown> : {};
    const route = currentRoute();
    const marker = { owner: inspectorHistoryOwner, todoId, route };
    try {
      if (replace) win.history.replaceState({ ...base, [inspectorHistoryKey]: marker }, '', win.location.href);
      else {
        const baseState: Record<string, unknown> = {
          ...base, [inspectorHistoryBaseKey]: { owner: inspectorHistoryOwner, route },
        };
        delete baseState[inspectorHistoryKey];
        win.history.replaceState(baseState, '', win.location.href);
        win.history.pushState({ ...baseState, [inspectorHistoryKey]: marker }, '', win.location.href);
      }
      inspectorHistoryEntry = true; inspectorForwardAvailable = false; inspectorHistoryRoute = route;
    } catch { inspectorHistoryEntry = false; inspectorForwardAvailable = false; inspectorHistoryRoute = ''; }
  };
  let inspectorHistoryPaused = false;
  // The host maps history.back/forward to its file navigation. Pair only
  // our own pushState entries with same-document browser traversals.
  const backFromInspector = () => win.History.prototype.back.call(win.history);
  const syncInspectorHistorySelection = (previousId: string | null, nextId: string | null) => {
    if (applyingInspectorHistory || inspectorHistoryPaused) return;
    const route = currentRoute();
    if (nextId !== null) {
      if (!root.classList.contains('is-narrow') || calendarMode || !['today', 'inbox', 'project'].includes(route)) return;
      const marker = readInspectorHistoryMarker(win.history.state);
      const replace = inspectorHistoryEntry && inspectorHistoryRoute === route && marker?.route === route;
      writeInspectorHistory(nextId, replace);
    } else if (previousId !== null && inspectorHistoryEntry) {
      const marker = readInspectorHistoryMarker(win.history.state);
      if (marker?.route === route && inspectorHistoryRoute === route) backFromInspector();
      else { inspectorHistoryEntry = false; inspectorForwardAvailable = false; inspectorHistoryRoute = ''; }
    }
  };
  const markInspectorPopState = (event: PopStateEvent) => {
    (event as PopStateEvent & { __swsTodoInspectorHandled?: boolean }).__swsTodoInspectorHandled = true;
  };
  const onInspectorPopState = (event: PopStateEvent): boolean => {
    const marker = readInspectorHistoryMarker(event.state), baseMarker = readInspectorHistoryBaseMarker(event.state), route = currentRoute();
    if (marker) {
      // Another SW route owns this history entry. Let the inherited shell restore
      // that route first; it will then ask this workbench to restore the detail.
      if (marker.route !== route) return false;
      inspectorHistoryEntry = true; inspectorForwardAvailable = false; inspectorHistoryRoute = route;
      markInspectorPopState(event);
      if (!runtime.query.get(marker.todoId)) {
        inspectorHistoryEntry = false; inspectorHistoryRoute = '';
        backFromInspector();
        return true;
      }
      applyingInspectorHistory = true; collapsed = false;
      if (ui.selectedId !== marker.todoId) ui.select(marker.todoId); else render();
      applyingInspectorHistory = false;
      return true;
    }
    if (baseMarker?.route === route) {
      inspectorHistoryEntry = false; inspectorForwardAvailable = true; inspectorHistoryRoute = route;
      markInspectorPopState(event);
      applyingInspectorHistory = true; collapsed = true;
      if (ui.selectedId !== null) ui.select(null, null, 'card-selection'); else if (sidebarOpen) render();
      applyingInspectorHistory = false;
      return true;
    }
    if (inspectorHistoryEntry && inspectorHistoryRoute !== route) {
      inspectorHistoryEntry = false; inspectorForwardAvailable = false; inspectorHistoryRoute = '';
    } else if (inspectorForwardAvailable && inspectorHistoryRoute !== route) {
      inspectorForwardAvailable = false; inspectorHistoryRoute = '';
    }
    return false;
  };
  const onInspectorAuxClick = (event: MouseEvent) => {
    if (inspectorHistoryPaused) return;
    const route = currentRoute(), marker = readInspectorHistoryMarker(win.history.state);
    if (event.button === 3 && inspectorHistoryEntry && inspectorHistoryRoute === route && marker?.route === route) {
      event.preventDefault(); event.stopImmediatePropagation(); backFromInspector();
    } else if (event.button === 4 && inspectorForwardAvailable && inspectorHistoryRoute === route) {
      event.preventDefault(); event.stopImmediatePropagation(); win.History.prototype.forward.call(win.history);
    }
  };
  const restoreInspectorHistoryFromCurrentState = () => {
    const marker = readInspectorHistoryMarker(win.history.state);
    if (!marker || marker.route !== currentRoute() || !runtime.query.get(marker.todoId)) return false;
    inspectorHistoryEntry = true; inspectorForwardAvailable = false; inspectorHistoryRoute = marker.route;
    applyingInspectorHistory = true; collapsed = false;
    if (ui.selectedId !== marker.todoId) ui.select(marker.todoId); else render();
    applyingInspectorHistory = false;
    return true;
  };
  const restoreInspectorSelectionWithoutHistory = (todoId: string) => {
    if (!runtime.query.get(todoId)) return false;
    const baseMarker = readInspectorHistoryBaseMarker(win.history.state);
    inspectorHistoryEntry = false; inspectorForwardAvailable = baseMarker !== null;
    inspectorHistoryRoute = baseMarker?.route ?? currentRoute();
    applyingInspectorHistory = true; collapsed = false;
    if (ui.selectedId !== todoId) ui.select(todoId); else render();
    applyingInspectorHistory = false;
    return true;
  };
  if (!options.inheritedShell) win.addEventListener('popstate', onInspectorPopState, true);
  // Window capture runs before the inherited shell's document-level handler,
  // so a side-button Back closes the Inspector before it can leave Inbox.
  win.addEventListener('auxclick', onInspectorAuxClick, true);
  const stopSidebarExit = () => {
    if (sidebarExitTimer !== undefined) win.clearTimeout(sidebarExitTimer);
    sidebarExitTimer = undefined;
    root.classList.remove('is-inspector-exiting', 'is-narrow-detail-exiting');
    releaseCalendarPane?.();
    releaseCalendarPane = undefined;
  };
  // Closing clears the task selection. The next click (even on the same card)
  // must reopen, without exposing an empty Inspector toggle.
  const collapseSidebar = () => {
    collapsed = true;
    if (calendarMode && closeCalendarDay) closeCalendarDay();
    else if (ui.selectedId !== null) {
      const card = cards.get(ui.selectedId)?.host.querySelector<HTMLElement>('.sws-r1-card-body');
      ui.select(null, null, 'card-selection');
      if (!main.inert && card !== doc.activeElement) card?.focus({ preventScroll: true });
    }
    else render();
  };
  const toggleSidebar = button(rail, t('tasks.collapseSidebar'), collapseSidebar, 'chevron-right');
  toggleSidebar.className = 'sws-p3-sidebar-toggle';
  toggleSidebar.setAttribute('aria-controls', aside.id);
  let updateInspector: ((todo: Todo) => void) | null = null;
  let preferredInspectorWidth = 400;
  let inspectorLimit = maxInspectorWidth;
  const preference = `sws-isolated-todo-width:${options.preferenceKey}`;
  const disclosureKey = (name: string) => `sws-isolated-todo-${name}:${options.preferenceKey}`;
  const readDisclosure = (name: string) => {
    try { return win.localStorage.getItem(disclosureKey(name)) === 'open'; } catch { return false; }
  };
  const rememberDisclosure = (details: HTMLDetailsElement, name: string) => {
    details.open = readDisclosure(name);
    details.querySelector('summary')!.addEventListener('click', event => {
      event.preventDefault();
      details.open = !details.open;
      try { win.localStorage.setItem(disclosureKey(name), details.open ? 'open' : 'closed'); } catch { /* optional UI preference */ }
    });
  };
  rememberDisclosure(complete, 'completed');
  try {
    const saved = Number(win.localStorage.getItem(preference));
    if (saved >= minInspectorWidth && saved <= maxInspectorWidth) preferredInspectorWidth = Math.round(saved);
  } catch { /* optional presentation preference */ }
  splitter.setAttribute('aria-valuemin', String(minInspectorWidth));
  const currentInspectorWidth = () => Math.min(preferredInspectorWidth, inspectorLimit);
  const paintInspectorWidth = (width: number) => {
    layout.style.setProperty('--sws-p3-inspector-width', width + 'px');
  };
  const calendarPreview = calendarResizePreview(layout);
  let paintedInspectorWidth = 0;
  const applyInspectorWidth = () => {
    calendarPreview.clear();
    const width = currentInspectorWidth();
    paintedInspectorWidth = width;
    paintInspectorWidth(width);
    splitter.setAttribute('aria-valuemax', String(inspectorLimit));
    splitter.setAttribute('aria-valuenow', String(width));
  };
  applyInspectorWidth();
  const cancelInspectorResize = bindDeferredWidth(splitter, {
    right: true, step: 20,
    enabled: () => sidebarOpen && !disposed,
    bounds: () => ({ width: currentInspectorWidth(), min: minInspectorWidth, max: inspectorLimit }),
    preview: width => {
      if (calendarMode && !root.classList.contains('is-narrow')) calendarPreview.resize(paintedInspectorWidth, width);
      paintedInspectorWidth = width;
      paintInspectorWidth(width);
    },
    restore: applyInspectorWidth,
    commit: width => {
      preferredInspectorWidth = width;
      applyInspectorWidth();
      try { win.localStorage.setItem(preference, String(width)); } catch { /* Optional display preference. */ }
    },
  });
  function updateNarrowDetail() {
    const narrow = root.classList.contains('is-narrow') && !calendarMode;
    const detailOpen = narrow && sidebarOpen && ui.selectedId !== null;
    const detailExiting = narrow && !sidebarOpen && root.classList.contains('is-inspector-exiting');
    const detailSurface = detailOpen || detailExiting;
    root.classList.toggle('is-narrow-task-detail', detailSurface);
    root.classList.toggle('is-narrow-detail-exiting', detailExiting);
    main.inert = detailSurface;
    if (detailSurface) main.setAttribute('aria-hidden', 'true'); else main.removeAttribute('aria-hidden');
    toggleSidebar.setAttribute('aria-label', detailOpen ? t('tasks.backToList') : t('tasks.collapseSidebar'));
    toggleSidebar.title = detailOpen ? t('tasks.backToList') : t('tasks.collapseSidebar');
    splitter.inert = detailSurface || inspectorLimit === minInspectorWidth;
  }
  const updateResponsiveLayout = (width = root.getBoundingClientRect().width) => {
    if (!width) return;
    const { narrow, maxWidth } = todoInspectorLayout(width, calendarMode);
    const wasNarrow = root.classList.contains('is-narrow');
    if (inspectorLimit === maxWidth && narrow === wasNarrow) return;
    cancelInspectorResize();
    inspectorLimit = maxWidth;
    applyInspectorWidth();
    root.classList.toggle('is-narrow', narrow);
    updateNarrowDetail();
    if (narrow && !wasNarrow && sidebarOpen && ui.selectedId !== null)
      syncInspectorHistorySelection(null, ui.selectedId);
  };
  const observer = new ResizeObserver(entries => updateResponsiveLayout(entries[0]?.borderBoxSize[0]?.inlineSize));
  observer.observe(root);
  const localToday = () => { const date = (options.now ?? (() => new Date()))(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
  const today = () => scopeDate ?? localToday();
  const focusState = (todoId: string): ConfirmedTodoFocusState => {
    if (options.confirmedTodoFocus) return options.confirmedTodoFocus(todoId);
    const minutes = options.confirmedFocusMinutes?.(todoId);
    return { status: 'ready', seconds: typeof minutes === 'number' && Number.isFinite(minutes) ? Math.max(0, minutes * 60) : 0,
      sessionCount: typeof minutes === 'number' && minutes > 0 ? 1 : 0 };
  };
  const resolveActualTime = createTodoCompletionResolver({
    dialog: actualTimeDialog,
    read: id => !closing && !disposed ? ui.task(id) : undefined,
    focusState,
    retryFocusHistory: options.retryFocusHistory,
    onUnavailable: options.onUnavailable,
  });
  const awaitingOccurrence = (id: string): boolean => {
    if (!projectScoped) return false;
    const row = projectRows.get(id);
    if (row) return row.waiting;
    const occurrence = runtime.query.get(id)?.occurrence;
    return Boolean(occurrence && occurrence.originScheduledDate > projectDate);
  };
  const toggleTodo = async (rootId: string, targetId: string) => {
    const todo = ui.task(rootId);
    if (!todo || awaitingOccurrence(rootId)) return;
    await resolveActualTime(todo, state => toggleCompletionDecision(todo, targetId, state),
      minutes => ui.toggle(rootId, targetId, minutes), true);
  };
  /** Explicit detail intent. Plain Presenter selection must not force a Planner pane open. */
  const openTodoDetail = (todoId: string, { outsideToday = false } = {}) => {
    if (disposed || closing || root.dataset.route === 'planner' || !runtime.query.get(todoId)) return;
    options.noteActions?.rememberTask(todoId);
    outsideTodayDetail = outsideToday ? todoId : null;
    collapsed = false;
    ui.select(todoId);
    render();
  };
  const routePanels = projectScoped ? null : mountTodoRoutePanels(root, main, pageTitle, ui, {
    today, preferenceKey: options.preferenceKey, projects: options.projects, externalNavigation: options.inheritedShell, planner: options.planner,
    onOpenProject: options.onOpenProject, onOpenTodoDetail: openTodoDetail,
    onFocusProject: options.onFocusProject,
    confirmedProjectFocusMinutes: options.confirmedProjectFocusMinutes, onRouteChange: () => render(),
    confirmedTodoFocus: focusState, confirmedFocusSessions: options.confirmedFocusSessions,
    journeySources: options.journeySources, retryFocusHistory: options.retryFocusHistory && handleAsyncAction(options.retryFocusHistory), now: options.now,
    confirmedFocusHistory: options.confirmedFocusHistory, statisticsHeader: options.statisticsHeader, writing: options.writing,
    statisticsAppearance: options.appearance,
    onToggle: toggleTodo,
  });
  const submit = (action: Promise<unknown>) => { void action.catch(() => {}); };
  input.addEventListener('compositionstart', () => { composing = true; }); input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && (composing || event.isComposing)) event.preventDefault(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (closing || composing || !input.value.trim()) return;
    const title = input.value.trim();
    input.value = ''; input.focus({ preventScroll: true });
    // The scoped Project capture uses the same shared form; the command is the
    // atomic Project create when the scope supplies it (Today keeps its own).
    const createProject = options.projectScope?.create;
    if (projectScopeId && createProject) {
      const todoId = newTodoId(win);
      const commandId = newTodoId(win);
      ui.captureProject(projectScopeId, todoId, title, () => createProject(title, todoId, commandId));
      return;
    }
    if (calendarMode && scopeDate && !projectScoped) {
      ui.captureCalendar(title, scopeDate);
      const pane = main.closest<HTMLElement>('.sws-calendar-inspector-body');
      if (pane) pane.scrollTop = 0;
      return;
    }
    submit(projectScoped
      ? ui.send({ kind: 'create', input: { todoId: newTodoId(win), title, scheduledDate: null, projectId: projectScopeId } })
      : root.dataset.route === 'inbox' && !calendarMode
        ? ui.createUnscheduled(title)
        : scopeDate ? ui.createForDate(title, scopeDate) : ui.createToday(title));
  });
  let composingWithin = false;
  root.addEventListener('compositionstart', () => { composingWithin = true; });
  root.addEventListener('compositionend', () => { composingWithin = false; });
  // Escape dismisses the IME candidate first. Intercept before field handlers
  // can discard a draft, while leaving the native IME default action intact.
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (composingWithin || event.isComposing)) event.stopPropagation();
  }, true);
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !root.classList.contains('is-inspector-open')) return;
    if (Array.from(root.querySelectorAll<HTMLElement>('dialog[open], [role="menu"], .sws-picker-popover'))
      .some(layer => layer.getClientRects().length > 0)) return;
    event.preventDefault();
    const selectedId = ui.selectedId;
    const selectedDay = calendarMode ? root.querySelector<HTMLElement>('.sws-calendar-overview-day.is-selected .sws-calendar-overview-day-head') : null;
    collapseSidebar();
    // A removed collapse toggle cannot retain keyboard focus. Return focus to
    // the task that opened the Inspector, then allow the same task to reopen.
    const taskCard = selectedId ? cards.get(selectedId)?.host.querySelector<HTMLElement>('.sws-r1-card-body') : null;
    const monthTask = selectedId ? Array.from(root.querySelectorAll<HTMLElement>('.sws-calendar-overview-event'))
      .find(item => item.dataset.todoId === selectedId) : null;
    const focusTarget = calendarMode ? monthTask ?? selectedDay : taskCard?.isConnected ? taskCard : !main.hidden ? input : null;
    if (!main.inert && focusTarget !== doc.activeElement) focusTarget?.focus({ preventScroll: true });
  });
  function remove(id: string) {
    void ui.remove(id).then(() => showUndo(() => ui.undo())).catch(() => {});
  }
  // A preview can be backed by an old occurrence. Only the unmaterialized
  // first task supplies its own values. Later previews belong to the series.
  const historyPreview = (id: string) => projectRows.get(id)?.historyPreview === true;
  const canMark = (task: Todo) => {
    const row = projectRows.get(task.todoId);
    return row ? row.group !== 'completed' : !task.completed && !task.occurrence?.skippedAt;
  };
  function previewTemplate(task: Todo) {
    const row = projectRows.get(task.todoId);
    return row?.historyPreview && row.previewSeriesId ? runtime.query.series(row.previewSeriesId)?.template : null;
  }
  function isImportant(task: Todo): boolean {
    return previewTemplate(task)?.important ?? task.important;
  }
  function toggleImportance(id: string) {
    const task = ui.task(id);
    if (!task || !canMark(task)) return;
    const template = previewTemplate(task);
    if (template) {
      const seriesId = template.todoId;
      submit(runtime.submit({
        commandId: newTodoId(win), expectedHeads: runtime.query.store.seriesHeads(seriesId),
        request: { kind: 'revise-series', seriesId, patch: { template: { ...template, important: !template.important } } },
      }).catch(() => options.projectScope?.report?.(t('tasks.importanceFailed'))));
    } else if (!historyPreview(id) && !task.completed && !task.occurrence?.skippedAt) {
      submit(ui.send({ kind: 'patch', todoId: id, patch: { important: !task.important } }));
    }
  }
  function confirmChildDelete(id: string, node: TodoChild) {
    void deletionConfirmation.confirm({ kind: 'child', title: node.title,
      childrenCount: descendantCount(node), undoAvailable: Boolean(restoreChild) })
      .then(accepted => {
        if (!accepted || closing || disposed || historyPreview(id)) return;
        const current = ui.task(id);
        const path = current ? pathToNode(current, node.todoId) : [];
        const parent = path.at(-2), target = path.at(-1);
        if (!parent || !target || !restoreChild) {
          if (target) submit(ui.send({ kind: 'remove-child', todoId: id,
            targetId: target.todoId, at: (options.now ?? (() => new Date()))().toISOString() }));
          return;
        }
        const snapshot = copy(target), parentId = parent.todoId;
        const index = parent.children.findIndex(child => child.todoId === target.todoId);
        if (index < 0) return;
        if (ui.selectedChildId && pathToNode(current!, ui.selectedChildId).some(item => item.todoId === target.todoId))
          ui.select(id);
        const action = ui.send({ kind: 'remove-child', todoId: id, targetId: target.todoId,
          at: (options.now ?? (() => new Date()))().toISOString() });
        submit(action.then(receipt => {
          if (closing || disposed || !restoreChild) return;
          const deletionEventId = receipt.eventId;
          if (!deletionEventId) return;
          const currentRoot = ui.task(id);
          const currentParent = currentRoot ? pathToNode(currentRoot, parentId).at(-1) : undefined;
          const siblingsAfterDelete = currentParent?.children.map(item => item.todoId) ?? [];
          showUndo(() => restoreChild({
            rootId: id, childId: snapshot.todoId, parentId, index,
            subtree: copy(snapshot), deletionEventId,
          }), () => {
            const liveRoot = ui.task(id);
            const liveParent = liveRoot ? pathToNode(liveRoot, parentId).at(-1) : undefined;
            return Boolean(liveParent && JSON.stringify(liveParent.children.map(item => item.todoId)) ===
              JSON.stringify(siblingsAfterDelete));
          });
        }));
      });
  }
  function bindTaskMenu(host: HTMLElement, id: string, child?: () => TodoChild,
    onRenameChild?: () => void, onConvertChild?: () => void) {
    const show = (event: MouseEvent | KeyboardEvent) => {
      if (closing) return;
      // The Inspector also owns a root context menu. A child edit or focus
      // change must never let that root menu take over the same right-click.
      const node = event.targetNode;
      const target = node?.instanceOf(Element) ? node : null;
      if (!child && target?.closest('.sws-p3-child')) return;
      if (child) {
        event.stopPropagation();
        if (historyPreview(id)) { event.preventDefault(); return; }
      }
      const editing = target?.closest('input, textarea, [contenteditable="true"]');
      if (editing && event instanceof win.MouseEvent &&
          !target?.matches('input.sws-r1-today-child-inline-title[readonly]')) return;
      event.preventDefault(); event.stopPropagation();
      const popup = new Menu();
      if (child) {
        const node = child();
        if (onRenameChild) popup.addItem(item => item.setTitle(t('tasks.rename')).setIcon('pencil').onClick(onRenameChild));
        if (onConvertChild && !node.children.length && !runtime.metricWritesDisabled) {
          const existing = Boolean(node.quantity || quantityMetric(node.todoId));
          const label = existing && node.quantityHidden !== true ? t('tasks.makeStandard')
            : existing ? t('tasks.restoreQuantity') : t('tasks.makeQuantity');
          popup.addItem(item => item.setTitle(label).setIcon(activeQuantityIcon()).onClick(onConvertChild));
        }
        popup.addItem(item => item.setTitle(t('tasks.deleteChild')).setIcon('trash-2').onClick(() => confirmChildDelete(id, node)));
      } else {
        const current = ui.task(id);
        if ((calendarMode || projectScoped) && current && canMark(current)) {
          popup.addItem(item => item.setTitle(isImportant(current) ? t('tasks.unimportant') : t('tasks.important'))
            .setIcon('star').onClick(() => toggleImportance(id)));
          if (!calendarMode && options.onFocus && !current.completed && !awaitingOccurrence(id))
            popup.addItem(item => item.setTitle(timerLabel(id)).setIcon(activeTimer?.todoId === id ? 'timer' : 'play').onClick(() => options.onFocus?.(id)));
        }
        if (current && !awaitingOccurrence(id)) options.noteActions?.menu(popup, current);
        if (!historyPreview(id)) popup.addItem(item => item.setTitle(t('tasks.delete')).setIcon('trash-2').onClick(() => {
          const task = ui.task(id);
          if (!task) return;
          void deletionConfirmation.confirm({ kind: 'task', title: task.title, childrenCount: descendantCount(task) })
            .then(accepted => {
              if (accepted && !closing && !disposed && !historyPreview(id) && ui.task(id)) remove(id);
            });
        }));
      }
      if (event instanceof win.MouseEvent) popup.showAtMouseEvent(event);
      else {
        const bounds = (target ?? host).getBoundingClientRect();
        popup.showAtPosition({ x: bounds.left, y: bounds.bottom }, doc);
      }
    };
    host.addEventListener('contextmenu', show);
    host.addEventListener('keydown', event => {
      if (!event.isComposing && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) show(event);
    });
  }
  function paintOrdinals(host: HTMLElement, changed?: readonly HTMLElement[]) {
    const affected = changed && new Set<Element>(changed);
    for (let index = 0; index < host.children.length; index++) {
      const row = host.children[index];
      if (affected && !affected.delete(row)) continue;
      const grip = row.firstElementChild?.querySelector(':scope > .sws-p3-order-number');
      const number = String(index + 1);
      if (grip && grip.textContent !== number) {
        grip.textContent = number;
        if (grip.tagName === 'BUTTON') grip.setAttribute('aria-description', t('tasks.ordinal', { number }));
      }
      if (affected?.size === 0) break;
    }
  }
  /** Canonical Project order projected through the runtime's own Project route,
   * so the visible sequence is the persisted sequence. Roots the order does not
   * know yet (e.g. an unconfirmed create) append without being dropped. */
  function projectOrderProjection(members = ui.tasks({ projectId: projectScopeId })): Todo[] {
    const ordered = runtime.read?.({ kind: 'project', projectId: projectScopeId });
    if (!ordered?.length) return members;
    const rank = new Map(ordered.map((todo, index) => [todo.todoId, index]));
    return [...members].sort((a, b) => (rank.get(a.todoId) ?? Number.MAX_SAFE_INTEGER)
      - (rank.get(b.todoId) ?? Number.MAX_SAFE_INTEGER));
  }
  /** Active groups with equal dates use canonical Project order as the tie-breaker. */
  async function commitProjectOrder(movingId: string, targetId: string, placement: 'before' | 'after'): Promise<boolean> {
    const scope = options.projectScope;
    if (!scope?.reorder) return false;
    const base = projectOrderProjection().map(todo => todo.todoId);
    if (!base.includes(movingId) || !base.includes(targetId)) {
      scope.report?.(t('tasks.orderPending'));
      return false;
    }
    const ids = base.filter(id => id !== movingId);
    const index = ids.indexOf(targetId);
    if (index < 0) { scope.report?.(t('tasks.orderMissing')); return false; }
    ids.splice(index + (placement === 'after' ? 1 : 0), 0, movingId);
    try { await scope.reorder(base, ids); return true; }
    catch (error) {
      scope.report?.(t('tasks.orderFailed') + ' · ' + (error instanceof Error ? error.message : String(error)));
      return false;
    }
  }
  function attachDrag(list: HTMLElement, entries: DragItem[]) {
    const current = drags.get(list);
    // Reordering a stable set must not tear down the gesture's event handlers.
    if (current && current.items.size === entries.length && entries.every(item => {
      const known = current.items.get(item.id);
      return known && item.rootId === known.rootId && item.parentId === known.parentId && item.group === known.group;
    })) return;
    current?.dispose();
    const isChildList = Boolean(entries[0]?.parentId);
    const dispose = attachQueueLiveDrag(list, { entries: entries.map(item => ({ key: item.id, item })), rowSelector: isChildList ? '.sws-p3-child' : '.sws-p3-task', keyAttribute: 'data-drag-id',
      handleSelector: null,
      dragActivationSelector: isChildList ? '.sws-r1-today-child-inline-title:not(:focus)' : '.sws-r1-card-body',
      wholeRow: true, optimisticDrop: true, liveDomReorder: true,
      requireDropInsideList: projectScoped && !isChildList,
      onDragStart: () => { if (!isChildList) root.classList.add('is-root-dragging'); },
      onDragEnd: () => { if (!isChildList) root.classList.remove('is-root-dragging'); },
      groupKey: item => item.parentId ?? item.group ?? 'roots',
      onError: () => render(), onLiveOrderChange: changed => paintOrdinals(list, changed),
      onCommit: async (moving, target, placement) => {
        if (moving.parentId && historyPreview(moving.rootId)) return false;
        // A Project-scoped list mixes scheduled and unscheduled roots, so it has
        // no single date scope: any two visible cards commit the Project order.
        if (projectScoped && !moving.parentId) {
          const result = await commitProjectOrder(moving.id, target.id, placement);
          if (result) render();
          return result;
        }
        const source = ui.task(moving.rootId);
        if (!source) return false;
        const scope = moving.parentId ? [] : ui.tasks(source.scheduledDate === null ? {date:null, projectId:source.projectId} : {date:source.scheduledDate});
        const siblings = moving.parentId ? pathToNode(source, moving.parentId).at(-1)?.children.map(child => child.todoId)
          : scope.filter(todo => todo.completed === source.completed).map(todo => todo.todoId);
        if (!siblings?.includes(moving.id)) return false;
        const ids = siblings.filter(id => id !== moving.id), index = ids.indexOf(target.id); if (index < 0) return false; ids.splice(index + (placement === 'after' ? 1 : 0), 0, moving.id);
        let indexInGroup = 0;
        const fullOrder = scope.map(todo => todo.completed === source.completed ? ids[indexInGroup++] : todo.todoId);
        await ui.send(moving.parentId ? { kind: 'reorder-children', todoId: source.todoId, parentId: moving.parentId, ids }
          : source.scheduledDate ? { kind: 'reorder', date: source.scheduledDate, ids: fullOrder } : { kind: 'reorder-unscheduled', projectId: source.projectId, ids: fullOrder }); return true;
      } });
    drags.set(list, { items: new Map(entries.map(item => [item.id, item])), dispose });
  }
  /** One canonical quantity projection for both root and descendant rows.
   * New metrics are independent of the completion checkbox; legacy quantities
   * continue to use their historical completion semantics. */
  function inlineQuantity(node: TodoChild, rootId: string): TodoInlineQuantityState | null {
    if (node.quantityHidden === true) return null;
    const metric = runtime.query.metricsForOwner?.({ kind: 'todo', todoId: node.todoId })
      ?.find(item => item.definition.valueSemantics === 'quantity-ledger');
    if (metric && typeof metric.definition.target === 'number') {
      const id = metric.definition.metricId, now = (options.now ?? (() => new Date()))().toISOString();
      const evaluated = runtime.metricEvaluation?.(id, { asOf: localDateAt(now, metric.definition.workspaceTimeZone) });
      return {
        current: typeof evaluated?.value === 'number' ? evaluated.value : 0,
        target: metric.definition.target, unit: metric.definition.unitCode ?? '',
        readonly: Boolean(runtime.metricWritesDisabled || awaitingOccurrence(rootId)),
        revision: runtime.query.store.metricRevision(id),
        save: (value, expectedHeads) => {
          const live = runtime.query.metric(id);
          if (!live) return Promise.reject(Error('数量指标已不存在'));
          const at = (options.now ?? (() => new Date()))().toISOString();
          const observation = quantityMetricOperation({ metric: live.definition,
            operation: { kind: 'set-total', value }, commandId: newTodoId(win),
            at, revision: live.definition.ruleRevision });
          return ui.send({ kind: 'metric-observe', metricId: id, observation }, expectedHeads);
        },
      };
    }
    if (!node.quantity) return null;
    return {
      current: node.quantity.current, target: node.quantity.total, unit: node.quantity.unit,
      revision: runtime.revision(rootId),
      readonly: awaitingOccurrence(rootId),
      save: value => {
        if (value > node.quantity!.total) return Promise.reject(Error('旧数量待办不得超出原目标'));
        const root = ui.task(rootId);
        if (!root) return Promise.reject(Error('任务已不存在'));
        return resolveActualTime(root, state => quantityCompletionDecision(root, node.todoId, value, state),
          minutes => ui.send({ kind: 'quantity', todoId: rootId, targetId: node.todoId, current: value,
            at: (options.now ?? (() => new Date()))().toISOString(),
            ...(minutes === undefined ? {} : { manualActualMinutes: minutes }) }));
      },
    };
  }
  const quantityMetric = (id: string) => runtime.query.metricsForOwner?.({ kind: 'todo', todoId: id })
    ?.find(metric => metric.definition.valueSemantics === 'quantity-ledger');
  function mountQuantityEditor(typeControl: HTMLElement, noticeHost: HTMLElement, rootId: string, initial: TodoChild,
    onCancel?: () => void) {
    const id = initial.todoId;
    const isChild = id !== rootId;
    const quantityCreate = element('form', typeControl, 'sws-p3-type-inline');
    quantityCreate.hidden = true;
    typeControl.classList.add('is-quantity-closed');
    const currentHost = element('span', quantityCreate, 'sws-p3-type-current');
    const currentQuantity = mountTodoInlineQuantity(currentHost);
    const draftCurrent = element('span', currentHost, 'sws-p3-type-initial-current', '0');
    element('span', quantityCreate, 'sws-p3-type-slash', '/');
    const quantityCreateTarget = element('input', quantityCreate, 'sws-p3-quantity-target');
    quantityCreateTarget.type = 'number'; quantityCreateTarget.min = '0'; quantityCreateTarget.step = 'any';
    quantityCreateTarget.placeholder = '0'; quantityCreateTarget.setAttribute('aria-label', t('tasks.targetQuantity'));
    const quantityCreateUnit = element('input', quantityCreate, 'sws-p3-quantity-unit');
    const leaveDefinitionField = (event: PointerEvent) => {
      const active = doc.activeElement;
      if (event.button === 0 && (active === quantityCreateTarget || active === quantityCreateUnit) && !event.composedPath().includes(active)) (active as HTMLInputElement).blur();
    };
    for (const field of [quantityCreateTarget, quantityCreateUnit]) {
      field.addEventListener('focus', () => doc.addEventListener('pointerdown', leaveDefinitionField, true));
      field.addEventListener('blur', () => doc.removeEventListener('pointerdown', leaveDefinitionField, true));
    }
    quantityCreateUnit.type = 'text'; quantityCreateUnit.maxLength = 24;
    quantityCreateUnit.setAttribute('aria-label', t('tasks.unit'));
    if (!isChild) quantityCreateUnit.placeholder = ' ';
    quantityCreateUnit.autocomplete = 'off';
    const typeNotice = element('div', noticeHost, 'sws-p3-type-notice');
    typeNotice.hidden = true;
    typeNotice.setAttribute('role', 'status');
    let node = initial;
    let creating = false, composingQuantity = false;
    const draft = { target: '', unit: '', generation: 0, dirty: false, saving: false, error: '',
      timer: undefined as number | undefined };
    const saveQuantity = async (): Promise<void> => {
      if (!draft.dirty || draft.saving || closing || disposed || runtime.metricWritesDisabled ||
          composingQuantity) return;
      const target = Number(draft.target), unitCode = draft.unit.trim();
      if (!draft.target.trim() || !Number.isFinite(target) || target <= 0 || !unitCode) return;
      const owner = ui.task(rootId);
      const node = owner && (id === owner.todoId ? owner : pathToNode(owner, id).at(-1));
      if (!node || node.children.length || node.quantity) return;
      const metric = quantityMetric(id);
      if (metric && metric.definition.target === target && metric.definition.unitCode === unitCode) {
        draft.dirty = false;
        return;
      }
      const generation = draft.generation;
      draft.saving = true;
      const at = (options.now ?? (() => new Date()))().toISOString();
      try {
        if (metric) await ui.send({
          kind: 'metric-revise', metricId: metric.definition.metricId,
          expectedRevision: metric.definition.ruleRevision,
          definition: { ...copy(metric.definition), target, unitCode, ruleRevision: metric.definition.ruleRevision + 1 }
        }, runtime.query.store.metricRevision(metric.definition.metricId));
        else {
          const created = newQuantityMetric({ todoId: id, name: node.title, target, unitCode,
            workspaceTimeZone: runtime.query.workspaceTimeZone() ??
              Intl.DateTimeFormat().resolvedOptions().timeZone, at });
          await ui.send({ kind: 'metric-create', definition: created.definition,
            initialObservations: [created.openingObservation] });
        }
        draft.error = '';
        if (draft.generation === generation) draft.dirty = false;
        creating = false;
      } catch {
        draft.error = t('tasks.autoSaveFailed');
      } finally {
        draft.saving = false;
        if (draft.dirty && draft.generation !== generation) scheduleQuantity(250);
        if (typeNotice.isConnected) {
          typeNotice.textContent = draft.error;
          typeNotice.hidden = !draft.error;
        }
      }
    };
    const scheduleQuantity = (delay = 400): void => {
      if (draft.timer !== undefined) win.clearTimeout(draft.timer);
      draft.timer = win.setTimeout(() => { draft.timer = undefined; void saveQuantity(); }, delay);
    };
    const update = (current: TodoChild) => {
      node = current;
      const metric = quantityMetric(id);
      const existing = Boolean(metric || node.quantity);
      const numeric = existing ? node.quantityHidden !== true : creating;
      quantityCreate.hidden = !numeric;
      typeControl.classList.toggle('is-quantity-closed', !numeric);
      if (isChild) typeControl.parentElement?.classList.toggle('is-editing-quantity', numeric);
      quantityCreate.inert = !numeric;
      // Keep the last painted values during the root editor's exit animation.
      if (!numeric && !isChild) return false;
      const progress = numeric && existing ? inlineQuantity(node, rootId) : null;
      currentQuantity.update(progress);
      draftCurrent.hidden = Boolean(progress);
      if (!draft.dirty && !quantityCreate.contains(doc.activeElement)) {
        quantityCreateTarget.value = String(metric?.definition.target ?? node.quantity?.total ?? '');
        quantityCreateUnit.value = metric?.definition.unitCode ?? node.quantity?.unit ?? '';
      }
      quantityCreateTarget.readOnly = quantityCreateUnit.readOnly =
        Boolean(runtime.metricWritesDisabled || node.quantity && !metric);
      if (!isChild) quantityCreateUnit.title = metric ? t('tasks.unitHelp') :
        node.quantity ? t('tasks.legacyUnit') : '';
      return numeric;
    };
    const cancelDraft = () => {
      if (draft.saving) return;
      if (draft.timer !== undefined) win.clearTimeout(draft.timer);
      draft.timer = undefined;
      draft.dirty = false;
      draft.error = '';
      typeNotice.hidden = true;
      creating = false;
      const metric = quantityMetric(id);
      quantityCreateTarget.value = String(metric?.definition.target ?? node.quantity?.total ?? '');
      quantityCreateUnit.value = metric?.definition.unitCode ?? node.quantity?.unit ?? '';
      update(node);
      onCancel?.();
    };
    const toggle = (current: TodoChild, onDraftOpened?: () => void): void => {
      if (runtime.metricWritesDisabled) return;
      if (current.quantity || quantityMetric(id)) {
        const nextHidden = current.quantityHidden !== true;
        if (!nextHidden && current.children.length) return;
        const result = ui.send(id === rootId
          ? { kind: 'patch', todoId: rootId, patch: { quantityHidden: nextHidden } }
          : { kind: 'edit-child', todoId: rootId, targetId: id, patch: { quantityHidden: nextHidden } });
        submit(result);
      } else if (!current.children.length) {
        if (creating) cancelDraft();
        else {
          creating = true;
          if (onDraftOpened) onDraftOpened();
          else update(current);
          quantityCreateTarget.focus({ preventScroll: true });
        }
      }
    };
    const noteInput = () => {
      draft.target = quantityCreateTarget.value;
      draft.unit = quantityCreateUnit.value;
      draft.generation++;
      draft.dirty = true;
      typeNotice.hidden = true;
      if (!composingQuantity) scheduleQuantity();
    };
    quantityCreateTarget.addEventListener('input', noteInput);
    quantityCreateUnit.addEventListener('input', noteInput);
    quantityCreate.addEventListener('compositionstart', () => { composingQuantity = true; });
    quantityCreate.addEventListener('compositionend', () => { composingQuantity = false; noteInput(); });
    quantityCreate.addEventListener('focusout', event => {
      if (!quantityCreate.contains(event.relatedTarget as Node)) scheduleQuantity(0);
    });
    quantityCreate.addEventListener('submit', event => { event.preventDefault(); scheduleQuantity(0); });
    quantityCreate.addEventListener('keydown', event => {
      if (event.isComposing || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelDraft();
    });
    return {
      update, toggle,
      dispose() {
        currentQuantity.dispose();
        doc.removeEventListener('pointerdown', leaveDefinitionField, true);
        if (draft.timer !== undefined) win.clearTimeout(draft.timer);
        if (draft.dirty) void saveQuantity();
      },
    };
  }
  function childRows(host: HTMLElement, rootId: string, depth = 0, inList = false) {
    const legacyNested = depth > 0;
    const rows = new Map<string, { host: HTMLElement; update(child: TodoChild, parent: TodoChild): void; dispose(): void }>();
    const patch = (parentNode: TodoChild) => {
      for (const child of parentNode.children) {
        let row = rows.get(child.todoId);
        if (!row) {
          const box = element('div', host, 'sws-p3-child'); box.dataset.dragId = child.todoId; box.dataset.nodeId = child.todoId;
          const controls = createTodayInspectorChildRow(box, {
            title: child.title, completed: child.completed, canComplete: !legacyNested && !awaitingOccurrence(rootId),
            canEdit: true
          });
          controls.moveUp.remove();
          controls.moveDown.remove();
          const ordinal = element('span', controls.element, 'sws-p3-order-number sws-p3-child-number');
          ordinal.setAttribute('data-sws-no-drag', '');
          controls.element.prepend(ordinal);
          controls.element.tabIndex = 0;
          controls.element.setAttribute('role', 'group');
          const name = controls.titleInput!; name.dataset.todoChildId = child.todoId; name.readOnly = true;
          let currentParent = parentNode, currentChild = child, renaming = false, composingName = false, isRenaming = false;
          const leaveChildTitle = (event: PointerEvent) => {
            if (event.composedPath().includes(name)) return;
            // Chromium can restore a blurred input's selection on the next click.
            // Collapse it while the input still owns the editing selection.
            name.setSelectionRange(0, 0);
            name.blur();
            finishRename();
          };
          const beginRename = () => {
            if (renaming || isRenaming || name.disabled) return;
            doc.addEventListener('pointerdown', leaveChildTitle, true);
            isRenaming = true; name.readOnly = false;
            name.focus({ preventScroll: true }); name.select();
          };
          let quantityEditor: ReturnType<typeof mountQuantityEditor> | undefined;
          let compactQuantity: ReturnType<typeof mountTodoInlineQuantity> | undefined;
          const paintCompactQuantity = (current: TodoChild) => {
            const progress = legacyNested ? null : inlineQuantity(current, rootId);
            controls.element.classList.toggle('has-progress-rail', !!progress);
            if (!progress) { compactQuantity?.dispose(); compactQuantity = undefined; return; }
            if (!compactQuantity) {
              compactQuantity = mountTodoInlineQuantity(controls.element, true);
              compactQuantity.element.classList.add('sws-p3-child-progress-rail');
              controls.remove.before(compactQuantity.element);
            }
            compactQuantity.update(progress);
            const digits = (value: number) => String(value).length;
            const unitWidth = Array.from(progress.unit).reduce((width, character) => width + (character.charCodeAt(0) > 255 ? 2 : 1), 0);
            compactQuantity.element.dataset.progressCurrent = String(digits(progress.current));
            compactQuantity.element.dataset.progressTargetDigits = String(digits(progress.target));
            compactQuantity.element.dataset.progressTarget = String(digits(progress.target) + 1 + unitWidth);
          };
          const editQuantity = () => {
            if (!quantityEditor) {
              const field = element('div', controls.element, 'sws-p3-child-quantity');
              field.setAttribute('data-sws-no-drag', '');
              controls.remove.before(field);
              quantityEditor = mountQuantityEditor(field, box, rootId, currentChild);
            }
            return quantityEditor;
          };
          if (!inList && !legacyNested) box.addEventListener('sws-edit-child-quantity', event => {
            event.stopPropagation(); editQuantity().toggle(currentChild);
          });
          if (!legacyNested) {
            bindTaskMenu(box, rootId, () => currentChild, beginRename, () => {
              if (!inList) editQuantity().toggle(currentChild);
              else {
                const targetId = currentChild.todoId;
                collapsed = false;
                ui.select(rootId, targetId);
                const target = Array.from(inspector.querySelectorAll<HTMLElement>('.sws-p3-child')).find(row => row.dataset.nodeId === targetId);
                // Conversion/definition editing belongs to the Inspector, never
                // a second definition form in the execution list.
                if (target) target.dispatchEvent(new win.CustomEvent('sws-edit-child-quantity'));
              }
            });
            controls.remove.addEventListener('click', event => {
              event.stopPropagation();
              confirmChildDelete(rootId, currentChild);
            });
          }
          const saveName = () => {
            if (historyPreview(rootId)) return;
            const next = name.value.trim();
            if (legacyNested || renaming || composingName || name.readOnly) return;
            if (!next) { name.setAttribute('aria-invalid', 'true'); return; }
            if (next === currentChild.title) { delete name.dataset.dirty; name.removeAttribute('aria-invalid'); return; }
            renaming = true; name.disabled = true; name.dataset.dirty = 'true';
            const action = ui.send({ kind: 'edit-child', todoId: rootId, targetId: currentChild.todoId, patch: { title: next } });
            submit(action);
            void action.then(() => {
              if (name.isConnected) { name.value = next; delete name.dataset.dirty; name.removeAttribute('aria-invalid'); }
            }).catch(() => {
              if (name.isConnected) { name.dataset.dirty = 'true'; name.setAttribute('aria-invalid', 'true'); name.readOnly = true; }
            }).finally(() => {
              renaming = false;
              if (name.isConnected) name.disabled = false;
            });
          };
          if (!legacyNested) name.addEventListener('focus', () => { if (inspector.contains(name)) ui.select(rootId, currentChild.todoId); });
          name.addEventListener('pointerdown', event => {
            // A right mouse down must not focus the readonly title. Focus
            // selects and repaints the child Inspector, which can shift the
            // pointer under a sticky section header before contextmenu fires.
            if (event.button === 2 && name.readOnly) { event.preventDefault(); return; }
            if (event.button === 0 && event.pointerType !== 'touch' && doc.activeElement !== name) event.preventDefault();
          });
          if (!legacyNested) {
            name.addEventListener('click', () => {
              if (!isRenaming && !closing) ui.select(rootId, currentChild.todoId);
            });
            name.addEventListener('dblclick', event => { event.stopPropagation(); beginRename(); });
          } else name.readOnly = true;
          name.addEventListener('input', () => { name.dataset.dirty = 'true'; name.removeAttribute('aria-invalid'); });
          name.addEventListener('compositionstart', () => { composingName = true; });
          name.addEventListener('compositionend', () => {
            composingName = false;
            if (doc.activeElement !== name) finishRename();
          });
          name.addEventListener('keydown', event => {
            if (event.isComposing || event.key === 'Process') return;
            if (event.key === 'Enter' && isRenaming) {
              event.preventDefault(); name.setSelectionRange(0, 0); name.blur(); finishRename();
            }
            if (event.key === 'Escape') {
              event.preventDefault(); event.stopPropagation();
              name.value = currentChild.title; delete name.dataset.dirty; name.removeAttribute('aria-invalid');
              name.setSelectionRange(0, 0); name.blur(); finishRename();
            }
          });
          const finishRename = () => {
            if (!isRenaming || composingName) return;
            isRenaming = false;
            doc.removeEventListener('pointerdown', leaveChildTitle, true);
            saveName();
            name.readOnly = true;
            name.setSelectionRange(0, 0);
          };
          name.addEventListener('blur', finishRename);
          const move = (direction: -1 | 1) => {
            if (legacyNested || historyPreview(rootId)) return;
            const ids = currentParent.children.map(item => item.todoId);
            const from = ids.indexOf(currentChild.todoId), to = from + direction;
            if (from < 0 || to < 0 || to >= ids.length) return;
            [ids[from], ids[to]] = [ids[to], ids[from]];
            submit(ui.send({ kind: 'reorder-children', todoId: rootId, parentId: currentParent.todoId, ids }));
          };
          const childBehavior = bindTodayInspectorChildRowBehavior(controls, {
            onToggle: () => { if (!legacyNested) void toggleTodo(rootId, currentChild.todoId).catch(() => {}); },
            onMove: move,
          });
          const nested = element('div', box, 'sws-p3-child-list'), nestedRows = childRows(nested, rootId, depth + 1, inList);
          nested.setAttribute('data-sws-no-drag', '');
          row = { host: box, dispose: () => {
            doc.removeEventListener('pointerdown', leaveChildTitle, true);
            childBehavior.dispose(); compactQuantity?.dispose(); quantityEditor?.dispose(); nestedRows.dispose();
          }, update(current, parent) {
            currentChild = current; currentParent = parent;
            const failedEdit = ui.failures.some(failure => failure.command.request.kind === 'edit-child'
              && failure.command.request.todoId === rootId && failure.command.request.targetId === current.todoId);
            const draftChanged = name.dataset.dirty === 'true' && name.value.trim() !== current.title;
            if (name.dataset.dirty === 'true' && !draftChanged && !ui.isPending(rootId) && !failedEdit) {
              delete name.dataset.dirty; name.removeAttribute('aria-invalid');
            }
            name.readOnly = legacyNested || !isRenaming || failedEdit || (draftChanged && ui.isPending(rootId));
            controls.update({
              title: current.title, completed: current.completed, canComplete: !legacyNested && !awaitingOccurrence(rootId),
              canEdit: true,
              canDelete: !legacyNested
            });
            box.classList.toggle('is-target-child', ui.selectedChildId === current.todoId);
            box.classList.toggle('is-legacy-nested', legacyNested);
            controls.element.setAttribute('aria-label', t('tasks.subtaskLabel') + ' · ' + current.title);
            controls.element.setAttribute('aria-keyshortcuts', parent.children.length > 1 ? 'Alt+ArrowUp Alt+ArrowDown Shift+F10' : 'Shift+F10');
            box.classList.toggle('is-sortable', parent.children.length > 1);
            if (inList) paintCompactQuantity(current);
            else if (!legacyNested && current.quantityHidden !== true && (current.quantity || quantityMetric(current.todoId)))
              editQuantity().update(current);
            else quantityEditor?.update(current);
            nestedRows(current);
          } };
          rows.set(child.todoId, row);
        }
        row.update(child, parentNode);
      }
      for (const [id, row] of rows) if (!parentNode.children.some(child => child.todoId === id)) { row.dispose(); row.host.remove(); rows.delete(id); }
      if (!legacyNested) attachDrag(host, parentNode.children.map(child => ({ id: child.todoId, rootId, parentId: parentNode.todoId })));
      place(host, parentNode.children.map(child => rows.get(child.todoId)!.host));
      paintOrdinals(host);
    };
    patch.dispose = () => { rows.forEach(row => row.dispose()); rows.clear(); };
    return patch;
  }
  function makeCard(todo: Todo) {
    const host = element('div', activeList, 'sws-p3-task'); host.dataset.rootId = todo.todoId; host.dataset.dragId = todo.todoId;
    const { row, check, body, title, meta, actions } = createTodayTaskCardElements(host);
    const toggleChildren = () => {
      if (expanded.has(todo.todoId)) expanded.delete(todo.todoId);
      else expanded.add(todo.todoId);
      render();
    };
    const number = element('span', row, 'sws-p3-order-number sws-p3-root-number');
    number.dataset.productDelta = 'ordinal';
    row.prepend(number);
    row.dataset.taskId = todo.todoId; bindTaskMenu(row, todo.todoId);
    body.setAttribute('aria-keyshortcuts', 'Shift+F10');
    const selectCard = (id: string) => {
      if (!closing) {
        collapsed = false;
        options.noteActions?.rememberTask(id);
        ui.select(id, null, 'card-selection');
        // Focus cannot stay on a button in a hidden or inert list.
        if (calendarMode) inspector.querySelector<HTMLElement>('.sws-p3-calendar-task-back')?.focus({ preventScroll: true });
        else if (main.inert) toggleSidebar.focus({ preventScroll: true });
        else if (doc.activeElement === doc.body) body.focus({ preventScroll: true });
      }
    };
    const sharedBehavior = bindTodayTaskCardBehavior({ row, check, body, title }, todo.todoId, {
      onSelect: selectCard,
      movesList: () => calendarMode,
      openingInspector: () => sidebarOpen || calendarMode ? undefined : {
        layout,
        restore() {
          if (!sidebarOpen || ui.selectedId !== todo.todoId || disposed || closing) return false;
          collapseSidebar();
          if (main.inert) {
            stopSidebarExit();
            render();
          }
          return true;
        },
      },
      canRename: () => !closing && !historyPreview(todo.todoId) && !root.classList.contains('is-root-dragging'),
      onRename: title => submit(ui.send({kind:'patch',todoId:todo.todoId,patch:{title}})),
      onToggle(id) { if (!closing) void toggleTodo(id, id).catch(() => {}); },
      completionMark: projectScoped ? 'today' : undefined,
      completionFeedbackEnabled: () => !calendarMode &&
        (projectScoped || !root.dataset.route || root.dataset.route === 'today' || root.dataset.route === 'inbox'),
      onCompletionSettled: () => settleCompletedCard(todo.todoId),
    });
    const quantity = mountTodoInlineQuantity(row);
    row.insertBefore(quantity.element, actions);
    let quantityGlyph: HTMLSpanElement | undefined;
    const updateQuantityIcon = () => {
      if (quantity.element.hidden) return;
      if (!quantityGlyph) {
        quantityGlyph = element('span', quantity.element, 'sws-p3-inline-quantity-icon');
        quantityGlyph.setAttribute('aria-hidden', 'true');
        quantity.element.prepend(quantityGlyph);
      }
      paintQuantityIcon(quantityGlyph);
    };
    let badge: HTMLButtonElement | null = null, count: HTMLButtonElement | null = null;
    // One action slot stays aligned when a card moves between the two lists.
    let flag = false;
    const focus = button(actions, timerLabel(todo.todoId), () => {
      if (flag) options.noteActions?.recordEvent(todo.todoId);
      else options.onFocus?.(todo.todoId);
    }, 'play');
    const updateTimer = () => {
      const timer = !flag && activeTimer?.todoId === todo.todoId ? activeTimer : null;
      const state = flag ? 'flag' : timer ? timer.paused ? 'paused' : 'running' : 'idle';
      if (focus.dataset.timerState === state) return;
      focus.dataset.timerState = state;
      focus.classList.toggle('sws-r1-task-focus', !flag);
      focus.classList.toggle('sws-note-flag', flag);
      focus.classList.toggle('sws-icon-button', flag);
      const label = flag ? t('notes.event') : timerLabel(todo.todoId);
      focus.setAttribute('aria-label', label);
      focus.title = label;
      setIcon(focus, flag ? 'flag' : timer ? 'timer' : 'play');
    };
    updateTimer();
    focus.disabled = !options.onFocus;
    const projectSchedule = projectScoped ? element('div', host, 'sws-p3-project-row-schedule') : null;
    projectSchedule?.setAttribute('data-sws-no-drag', '');
    const children = element('div', host, 'sws-p3-child-list'), patchChildren = childRows(children, todo.todoId, 0, true);
    children.setAttribute('data-sws-no-drag', '');
    let projected = todo;
    return { host, updateQuantityIcon, updateTimer, get todo() { return projected; },
      get holdingCompletion() { return sharedBehavior.holdingCompletion; },
      cancelCompletionFeedback: () => sharedBehavior.cancelCompletionFeedback(),
      setSelected(selected: boolean) { row.classList.toggle('is-selected', selected); },
      dispose: () => { sharedBehavior.dispose(); quantity.dispose(); patchChildren.dispose(); }, update(current: Todo) {
      projected = current;
      const timetable = projectRows.get(current.todoId);
      sharedBehavior.update({
        title: current.title, completed: current.completed && !timetable?.preview, important: isImportant(current),
        selected: ui.selectedId === current.todoId, pending: ui.isPending(current.todoId),
      });
      const waiting = awaitingOccurrence(current.todoId);
      check.disabled = waiting;
      if (projectSchedule) {
        const detail = timetable?.detail ?? '';
        projectSchedule.hidden = !detail;
        if (projectSchedule.textContent !== detail) projectSchedule.textContent = detail;
      }
      const measured = inlineQuantity(current, current.todoId);
      const measure = timetable?.preview && measured ? { ...measured, current: 0 } : measured;
      quantity.update(measure);
      // Shared rail uses confirmed lengths; drafts do not shift sibling cards.
      const digits = (value: number) => String(value).length;
      const currentChars = measure ? digits(measure.current) : digits(current.children.filter(child => child.completed).length);
      const targetChars = measure ? digits(measure.target) + 1 + Array.from(measure.unit).reduce((n,ch)=>n+(ch.charCodeAt(0)>255?2:1),0) : digits(current.children.length);
      row.classList.toggle('has-project-link', !!current.projectId && !projectScoped);
      row.classList.toggle('has-child-count', current.children.length > 0);
      row.classList.toggle('has-card-progress', !!measure || current.children.length > 0);
      row.dataset.progressCurrent = String(currentChars); row.dataset.progressTarget = String(targetChars);
      row.dataset.progressTargetDigits = String(measure ? digits(measure.target) : digits(current.children.length));
      updateQuantityIcon();
      // A project-scoped page is already inside that Project; a second project
      // badge would be a redundant, misleading navigation affordance.
      if (current.projectId && !projectScoped) {
        const info = options.projects?.find(project => project.id === current.projectId);
        if (!badge) {
          badge = element('button', row, 'sws-r1-card-project sws-p3-card-project-link');
          badge.type = 'button';
          badge.addEventListener('click', event => {
            event.stopPropagation();
            const id = badge?.dataset.projectId;
            if (id && !closing) routePanels?.openProject(id);
          });
          row.insertBefore(badge, actions);
        }
        badge.dataset.projectId = current.projectId;
        badge.dataset.tone = info?.tone ?? 'violet';
        badge.setAttribute('aria-label', t('tasks.linkProject') + ' · ' + (info?.name ?? current.projectId));
        badge.title = info?.name ?? current.projectId;
        badge.replaceChildren();
        const glyph = element('span', badge, 'sws-r1-card-project-icon'); setIcon(glyph, info?.icon ?? 'folder-kanban');
        element('span', badge, 'sws-r1-card-project-name', info?.name ?? current.projectId);
      } else { badge?.remove(); badge = null; }
      if (current.children.length) {
        if (!count) {
          count = button(row, t('tasks.expandChildren'), toggleChildren);
          count.className = 'sws-r1-card-subcount'; row.insertBefore(count, actions);
          const glyph = element('span', count, 'sws-r1-card-subcount-icon'); glyph.setAttribute('aria-hidden','true'); setIcon(glyph,'list-checks');
          const value = element('span', count, 'sws-r1-card-subcount-value');
          element('span', value, 'sws-r1-card-subcount-current');
          element('span', value, 'sws-r1-card-subcount-slash', '/');
          element('span', value, 'sws-r1-card-subcount-target');
        }
        const completed = current.children.filter(child => child.completed).length;
        count.querySelector('.sws-r1-card-subcount-current')!.textContent = String(completed);
        count.querySelector('.sws-r1-card-subcount-target')!.textContent = String(current.children.length);
        count.title = t('calendar.completedSubtasks', { done: completed, total: current.children.length });
      } else { count?.remove(); count = null; }
      const displayCompleted = current.completed && !timetable?.preview && !sharedBehavior.holdingCompletion;
      meta.hidden = !meta.children.length;
      const showFlag = !!(options.noteActions && displayCompleted && current.completedAt && !waiting &&
        !calendarMode && (projectScoped || currentRoute() === 'today'));
      flag = showFlag;
      updateTimer();
      focus.disabled = flag ? ui.isPending(current.todoId) : !options.onFocus;
      focus.hidden = calendarMode || waiting || (displayCompleted && !flag);
      actions.classList.toggle('is-empty', focus.hidden && actions.childElementCount === 1);
      const expandable = current.children.length > 0 && (!displayCompleted || !!revealedProjectRoots?.has(current.todoId));
      const expandedHere = expandable && expanded.has(current.todoId);
      if (count) {
        count.disabled = !expandable;
        count.setAttribute('aria-label', expandable ? t(expandedHere ? 'tasks.collapseChildren' : 'tasks.expandChildren') + ' · ' + current.title : count.title);
        if (expandable) count.setAttribute('aria-expanded', String(expandedHere));
        else count.removeAttribute('aria-expanded');
      }
      children.hidden = !expandedHere;
      children.inert = !expandedHere || historyPreview(current.todoId);
      patchChildren(current);
    } };
  }
  function descriptionEditor(host: HTMLElement, id: string, initial: string) {
    const label = element('span', host, 'sws-p3-description-label');
    fillInspectorHeading(label, t('tasks.description'), 'align-left');
    label.setAttribute('aria-hidden', 'true');
    if (options.noteActions) {
      const editor = options.noteActions.editor(host, id, initial, draftSession);
      disposeInspectorLayout = () => editor.dispose();
      return (value: string) => editor.update(value);
    }
    const control = element('textarea', host, options.inheritedShell ? 'sws-r1-today-note-input' : 'sws-r1-today-description-direct');
    control.setAttribute('aria-label', t('tasks.descriptionAria'));
    control.placeholder = t('tasks.addDescription');
    control.rows = 1;
    control.value = initial;
    const fit = win.CSS.supports('field-sizing', 'content') ? undefined : () => {
      if (!control.isConnected || !control.clientWidth) return;
      control.style.removeProperty("height");
      control.classList.add("sws-measure-text-height");
      control.style.height = `${control.scrollHeight + control.offsetHeight - control.clientHeight}px`;
      control.classList.remove("sws-measure-text-height");
    };
    let observer: ResizeObserver | undefined;
    if (fit) {
      let measuredWidth = 0;
      observer = new ResizeObserver(() => {
        const width = control.clientWidth;
        if (width !== measuredWidth) { measuredWidth = width; fit(); }
      });
      observer.observe(control);
      void doc.fonts?.ready.then(fit);
    }
    const status = element('div', host, 'sws-r1-today-note-status'); status.setAttribute('aria-live', 'polite');
    const retry = element('button', host, 'sws-r1-today-draft-retry', t('tasks.retryDraft'));
    retry.type = 'button'; retry.setAttribute('aria-label', t('tasks.retryDescription'));
    const syncDescription = () => {
      host.classList.toggle('has-description', control.value.length > 0);
      fit?.();
    };
    const binding = draftSession.bind(id, control, status, retry, syncDescription);
    syncDescription();
    disposeInspectorLayout = () => { observer?.disconnect(); binding.dispose(); };
    return (value: string) => { binding.update(value); syncDescription(); };
  }
  function estimatedTime(host: HTMLElement, todo: Todo, boundary: HTMLElement) {
    const wrap = element('div', host, 'sws-p3-estimate');
    return mountTaskEstimatePicker(wrap, {
      value: todo.estimatedMinutes,
      compactWithin: boundary,
      formatTriggerLabel: minutes => minutes === null ? t('tasks.addEstimate') : t('tasks.estimatedTime', { time: formatFocusDuration(minutes * 60) }),
      onCommit: estimatedMinutes => submit(ui.send({
        kind: 'patch', todoId: todo.todoId, patch: { estimatedMinutes }
      })),
    });
  }
  function makeInspector(todo: Todo) {
    inspector.replaceChildren();
    const body = element('div', inspector, 'sws-p3-task-details');
    bindTaskMenu(body, todo.todoId);
    const navigation = element('div', body, 'sws-p3-calendar-task-navigation');
    const back = button(navigation, t('tasks.backToDate'), () => {
      ui.select(null);
      const card = cards.get(todo.todoId)?.host;
      if (card && calendarSidebar.contains(card)) {
        if (completeList.contains(card)) complete.open = true;
        const focus = card.querySelector<HTMLElement>('.sws-r1-card-body');
        focus?.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else calendarSidebar.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }, 'arrow-left');
    back.classList.add('sws-p3-calendar-task-back');
    const titleSummary = element('span', navigation, 'sws-p3-calendar-task-name');
    const titleRow = element('div', body, 'sws-p3-inspector-title-row');
    const taskTitle = element('textarea', titleRow, 'sws-p3-inspector-title');
    taskTitle.rows = 1; taskTitle.maxLength = 500;
    taskTitle.setAttribute('aria-label', t('create.taskName'));
    const importance = !calendarMode
      ? button(titleRow, t('tasks.important'), () => toggleImportance(todo.todoId), 'star') : null;
    if (importance) importance.classList.add('sws-p3-inspector-importance');
    const more = options.noteActions ? button(titleRow, t('notes.more'), () => {
      const rect = more!.getBoundingClientRect();
      more!.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.bottom }));
    }, 'ellipsis') : null;
    if (more) {
      more.classList.add('sws-note-more');
      titleRow.classList.add('sws-p3-title-with-more');
    }
    const linked = options.noteActions ? element('div', body, 'sws-note-context') : null;
    const patchLinks = linked ? options.noteActions?.details(linked, todo) : undefined;
    const typeSection = element('section', body, 'sws-p3-todo-type-section');
    const typeHeading = element('div', typeSection, 'sws-p3-type-heading');
    fillInspectorHeading(element('span', typeHeading), t('tasks.type'), 'shapes');
    const typeToggle = button(typeHeading, t('tasks.makeQuantityTask'), changeQuantityType);
    typeToggle.classList.add('sws-p3-type-toggle');
    const typeIconHost = element('span', typeToggle, 'sws-p3-type-icon-host');
    typeIconHost.setAttribute('aria-hidden', 'true');
    const typeLabel = element('span', typeToggle);
    const progressRow = element('div', typeSection, 'sws-p3-quantity-progress');
    element('span', progressRow, 'sws-p3-quantity-progress-label', t('tasks.progress'));
    const quantityEditor = mountQuantityEditor(progressRow, typeSection, todo.todoId, todo, () => {
      const current = ui.task(todo.todoId);
      if (current) paintQuantityMetric(current);
      typeToggle.focus({ preventScroll: true });
    });
    let currentTitle = todo.title, titleAtFocus = todo.title, composingTitle = false;
    const saveTitle = () => {
      const value = taskTitle.value.replace(/\s*\n\s*/g, ' ').trim();
      if (closing || composingTitle || taskTitle.readOnly || historyPreview(todo.todoId)) return;
      if (!value || taskTitle.value === titleAtFocus) { taskTitle.value = currentTitle; return; }
      if (value !== currentTitle) submit(ui.send({ kind: 'patch', todoId: todo.todoId, patch: { title: value } }));
      else taskTitle.value = currentTitle;
    };
    taskTitle.addEventListener('focus', () => { titleAtFocus = taskTitle.value; });
    taskTitle.addEventListener('compositionstart', () => { composingTitle = true; });
    taskTitle.addEventListener('compositionend', () => { composingTitle = false; });
    taskTitle.addEventListener('blur', saveTitle);
    taskTitle.addEventListener('keydown', event => {
      if (composingTitle || event.isComposing || event.key === 'Process') return;
      if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'Escape' && !taskTitle.readOnly) taskTitle.value = currentTitle;
        taskTitle.blur();
      }
    });
    const description = element('div', body, 'sws-p3-description-card');
    body.insertBefore(description, typeSection);
    const patchDescription = descriptionEditor(description, todo.todoId, todo.description);
    const children = section(body, t('tasks.children'), 'list-tree');
    children.classList.add('sws-p3-inspector-children');
    const summary = children.querySelector('summary')!; summary.setAttribute('aria-label', t('tasks.childrenSection')); let childrenManuallyChanged = false;
    const childChevron = summary.querySelector<HTMLElement>('.sws-r1-today-section-chevron')!;
    const childCount = element('span', summary, 'sws-p3-child-progress');
    summary.insertBefore(childCount, childChevron);
    const emptyChildIcon = element('span', summary, 'sws-p3-child-empty-icon');
    emptyChildIcon.setAttribute('aria-hidden', 'true'); setIcon(emptyChildIcon, 'plus');
    let emptyChildren = false;
    summary.addEventListener('click', event => {
      if (!emptyChildren) { childrenManuallyChanged = true; return; }
      event.preventDefault();
      if (!closing) openChildComposer();
    });
    const childHost = element('div', children, 'sws-r1-today-detail-children'), patchChildren = childRows(childHost, todo.todoId);
    let lastNumeric: boolean | undefined;
    function paintQuantityMetric(node: Todo): void {
      const existing = Boolean(quantityMetric(node.todoId) || node.quantity);
      const numeric = quantityEditor.update(node);
      if (lastNumeric !== undefined && lastNumeric !== numeric) progressRow.dataset.animate = '';
      lastNumeric = numeric;
      paintQuantityIcon(typeIconHost, numeric ? activeQuantityIcon() : 'check-square');
      typeToggle.classList.toggle('is-quantity', numeric);
      typeLabel.textContent = numeric ? t('tasks.quantity') : t('tasks.standard');
      typeToggle.disabled = Boolean(runtime.metricWritesDisabled || !numeric && node.children.length);
      const label = numeric ? t('tasks.switchToStandard') : existing ? t('tasks.switchToExistingQuantity') : t('tasks.switchToQuantity');
      typeToggle.setAttribute('aria-label', label);
      typeToggle.title = node.children.length ? t('tasks.childrenPreventQuantity') : label;
    }
    function changeQuantityType(): void {
      const current = ui.task(todo.todoId);
      if (!current || runtime.metricWritesDisabled) return;
      // Persisted switches repaint through the presenter's optimistic update.
      // Only the local draft needs a synchronous Inspector repaint.
      quantityEditor.toggle(current, () => paintQuantityMetric(current));
    }
    const disposeDescription = disposeInspectorLayout;
    disposeInspectorLayout = () => {
      quantityEditor.dispose();
      patchChildren.dispose();
      disposeDescription();
    };
    const metadata = element('div', body, 'sws-p3-inspector-properties');
    const dateRow = element('div', metadata, 'sws-p3-property');
    fillInspectorHeading(element('span', dateRow), t('tasks.scheduledDate'), 'calendar-days');
    const dateControl = element('span', dateRow, 'sws-p3-date-property');
    const dateIcon = element('span', dateControl, 'sws-p3-date-icon');
    const dateLabel = element('span', dateControl, 'sws-p3-date-label');
    dateLabel.setAttribute('aria-hidden', 'true');
    const date = element('button', dateControl, 'sws-r1-today-date-direct sws-p3-date-input');
    date.type = 'button'; date.setAttribute('aria-label', t('tasks.scheduledDate'));
    let datePicker: SharedDatePickerHandle | null = null;
    date.addEventListener('click', () => {
      datePicker?.dispose();
      datePicker = openSharedDatePicker({ anchor: date, currentDate: runtime.query.get(todo.todoId)?.scheduledDate ?? null,
        onConfirm: value => submit(ui.send({ kind: 'schedule', todoId: todo.todoId, date: value })) });
    });
    const readRecurrence = runtime.recurrenceInfo?.bind(runtime), saveRecurrence = runtime.saveRecurrence?.bind(runtime);
    const recurrence = readRecurrence && saveRecurrence ? mountTodoRecurrenceInspector(metadata, {
      read: () => readRecurrence(todo.todoId),
      save: (rule, revision) => saveRecurrence(todo.todoId, rule, revision),
      scheduledDate: () => runtime.query.get(todo.todoId)?.scheduledDate ?? null,
      now: options.now,
    }) : null;
    const projectRow = element('div', metadata, 'sws-p3-property');
    fillInspectorHeading(element('span', projectRow), t('tasks.project'), 'folder-kanban');
    const projectPicker = mountTodayProjectPicker(projectRow, {
      projects: options.projects ?? [], value: todo.projectId,
      // Scoped Project pages transfer through the atomic Project port so the
      // move keeps its undo token; every other surface keeps Today's patch.
      onChange: projectId => {
        const assign = options.projectScope?.assignProject;
        submit(assign ? assign(todo.todoId, projectId) : ui.send({ kind: 'patch', todoId: todo.todoId, patch: { projectId } }));
      },
    });
    const reminderPanel = mountTodoReminderPanel(metadata, {
      todoId: todo.todoId,
      now: options.now,
      readTodo: () => runtime.query.get(todo.todoId),
      updateReminderAt: async reminderAt => {
        const previous = runtime.query.get(todo.todoId)?.reminderAt ?? '';
        const failed = ui.failures.find(({ command: { request } }) =>
          isReminderPatch(request) && request.todoId === todo.todoId);
        let retryId: string | undefined;
        if (failed?.command.request.kind === 'patch') {
          const id = failed.command.commandId;
          if (failed.command.request.patch.reminderAt === reminderAt) retryId = id;
          else {
            if (!await runtime.verifyCommandAbsent?.(id)) throw Error(t('tasks.retryPreviousReminder'));
            ui.discard(id);
          }
        }
        const receipt = await (retryId ? ui.retry(retryId)
          : ui.send({ kind: 'patch', todoId: todo.todoId, patch: { reminderAt } }));
        // The Presenter advances guards for queued local edits. Compensation must use the exact original receipt.
        return () => runtime.submit({ commandId: newTodoId(root.win), expectedHeads: [receipt.eventId],
          request: { kind: 'patch', todoId: todo.todoId, patch: { reminderAt: previous } } });
      },
    });
    const timeRow = element('div', metadata, 'sws-p3-time-row');
    const focusTime = mountInspectorFocusTime(timeRow);
    const picker = estimatedTime(focusTime.estimate, todo, aside);
    const smartFocus = options.smartFocusSettings ? mountInspectorSmartFocus(focusTime.details, {
      readDefaults: options.smartFocusSettings,
      save: async value => { await ui.send({ kind: 'patch', todoId: todo.todoId, patch: { smartFocus: value } }); },
    }) : null;
    const previousDispose = disposeInspectorLayout;
    // Detach bindings and external popups now. The inert rows belong to
    // the Inspector until it finishes sliding out or is replaced.
    disposeInspectorLayout = retainView => {
      previousDispose();
      datePicker?.dispose();
      recurrence?.dispose(retainView);
      projectPicker.dispose(retainView);
      reminderPanel.dispose(retainView);
      picker.dispose(retainView);
      smartFocus?.dispose(retainView);
    };
    const composer = element('div', children, 'sws-r1-today-detail-child-composer');
    const childForm = element('form', composer, 'sws-r1-today-child-entry');
    const childInput = element('input', childForm); childInput.setAttribute('aria-label', t('tasks.addChild')); childInput.placeholder = t('tasks.childName'); childInput.maxLength = 500;
    const addChild = button(composer, t('tasks.addChild'), openChildComposer, 'plus');
    addChild.classList.add('sws-r1-today-subtask-add'); composer.prepend(addChild);
    childForm.hidden = true;
    function openChildComposer() {
      if (historyPreview(todo.todoId)) return;
      children.open = true; childForm.hidden = false; addChild.hidden = true; childInput.focus({ preventScroll: true });
    }
    const cancelChild = () => {
      childInput.value = ''; childForm.hidden = true; addChild.hidden = emptyChildren;
      if (emptyChildren) children.open = false;
      (emptyChildren ? summary : addChild).focus({ preventScroll: true });
    };
    button(childForm, t('tasks.cancelChild'), cancelChild, 'x');
    let childComposing = false; childInput.addEventListener('compositionstart', () => { childComposing = true; }); childInput.addEventListener('compositionend', () => { childComposing = false; });
    childInput.addEventListener('keydown', event => {
      if (event.isComposing || childComposing || event.key === 'Process') {
        if (event.key === 'Enter') event.preventDefault();
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelChild(); }
    });
    // A submit control keeps Enter available alongside the explicit cancel button.
    const submitChild = element('button', childForm); submitChild.type = 'submit'; submitChild.setAttribute('aria-label', t('tasks.createChild')); setIcon(submitChild, 'arrow-up');
    childForm.addEventListener('submit', event => {
      event.preventDefault();
      if (closing || childComposing || historyPreview(todo.todoId) || !childInput.value.trim()) return;
      const title = childInput.value.trim();
      childInput.value = ''; childInput.focus({ preventScroll: true });
      // Every new child is a direct child of this root. The Store v9 protocol
      // independently rejects nested parent IDs and child quantity payloads.
      submit(ui.addChild(todo.todoId, todo.todoId, title));
    });
    return (current: Todo) => {
      navigation.hidden = !calendarMode;
      titleSummary.textContent = current.title; titleSummary.title = current.title;
      titleSummary.hidden = calendarMode;
      // Keep the title and task type together beside Calendar's return button.
      if (calendarMode && titleRow.parentElement !== navigation) navigation.append(titleRow);
      else if (!calendarMode && titleRow.parentElement !== body) body.insertBefore(titleRow, linked ?? description);
      patchLinks?.(current);
      currentTitle = current.title; taskTitle.title = current.title;
      const failedTitle = ui.failures.find(({ command }) => command.request.kind === 'patch'
        && command.request.todoId === todo.todoId && command.request.patch.title !== undefined)?.command.request;
      // Reading a preview must not turn an edit into a patch of the last occurrence.
      // Keep disclosure, the template star and the series editor available.
      const historical = historyPreview(current.todoId);
      taskTitle.readOnly = historical || Boolean(failedTitle);
      if (historical !== childHost.inert) {
        childHost.inert = historical;
        composer.hidden = historical;
        description.inert = historical;
        typeSection.inert = historical;
        if (linked) linked.inert = historical;
        for (const field of Array.from(metadata.children)) {
          if (!field.classList.contains('sws-p3-recurrence')) (field as HTMLElement).inert = historical;
        }
      }
      if (doc.activeElement !== taskTitle) taskTitle.value = failedTitle?.kind === 'patch' ? failedTitle.patch.title! : current.title;
      taskTitle.hidden = false;
      taskTitle.classList.toggle('sws-p3-calendar-task-editable-title', calendarMode);
      const completed = current.completed && !projectRows.get(current.todoId)?.preview;
      if (completed) taskTitle.setAttribute('aria-description', t('tasks.completed'));
      else taskTitle.removeAttribute('aria-description');
      if (importance) {
        const marked = isImportant(current);
        importance.hidden = !canMark(current);
        titleRow.classList.toggle('sws-p3-title-with-importance', !importance.hidden);
        importance.setAttribute('aria-pressed', String(marked));
        const label = marked ? t('tasks.unimportant') : t('tasks.important');
        importance.setAttribute('aria-label', label);
        importance.title = label;
      }
      patchDescription(current.description);
      const repeat = recurrence?.refresh();
      const projected = projectRows.get(current.todoId);
      const nextDate = projected?.preview ? projected.date : !current.scheduledDate ? repeat?.nextDate : null;
      const displayedDate = nextDate ?? current.scheduledDate;
      dateRow.hidden = Boolean(projectScoped && nextDate);
      date.hidden = Boolean(nextDate);
      dateControl.classList.toggle('is-readonly', date.hidden);
      dateLabel.setAttribute('aria-hidden', String(!nextDate));
      date.setAttribute('aria-label', current.scheduledDate ? t('tasks.changeScheduledDate', { date: current.scheduledDate }) : t('tasks.setScheduledDate'));
      projectPicker.update(current.projectId);
      const isToday = displayedDate === localToday();
      dateControl.dataset.isToday = String(isToday);
      dateControl.dataset.hasDate = String(Boolean(displayedDate));
      setIcon(dateIcon, isToday ? 'sun' : displayedDate ? 'calendar-days' : 'calendar-plus');
      const scheduledDate = current.scheduledDate;
      dateLabel.textContent = nextDate ? t('tasks.nextOccurrence', { date: nextDate })
        : isToday ? t('navigation.today') : scheduledDate ? uiDate(new Date(scheduledDate + 'T12:00:00'), { month: 'short', day: 'numeric' }) : t('planner.unscheduled');
      dateControl.title = nextDate ? t('tasks.recurrenceScheduled', { date: nextDate })
        : current.scheduledDate ? t('tasks.changeScheduledDate', { date: current.scheduledDate }) : t('tasks.setScheduledDate');
      const wasEmpty = emptyChildren;
      emptyChildren = current.children.length === 0;
      childCount.textContent = emptyChildren ? '' : `${current.children.filter(child => child.completed).length}/${current.children.length}`;
      summary.setAttribute('aria-label', emptyChildren ? t('tasks.addChild') : t('tasks.childrenSection'));
      childChevron.hidden = emptyChildren; emptyChildIcon.hidden = !emptyChildren || historical;
      summary.inert = emptyChildren && historical;
      addChild.hidden = emptyChildren || !childForm.hidden;
      if (emptyChildren) children.open = !childForm.hidden;
      else if (wasEmpty || !childrenManuallyChanged) children.open = true;
      patchChildren(current);
      paintQuantityMetric(current);
      picker.update(current.estimatedMinutes);
      reminderPanel.refresh?.();
      const projection = actualTimeProjection(current, focusState(current.todoId));
      focusTime.update(projection, options.confirmedFocusSessions?.(current.todoId) ?? null, options.now?.() ?? new Date());
      smartFocus?.update(current.smartFocus);
    };
  }
  function renderFailures() {
    const failures = ui.failures.filter(({ command }) => root.dataset.route !== 'planner' || command.request.kind !== 'arrange');
    const signature = JSON.stringify([failures.map(({ command, error }) => [command.commandId, error]), runtime.status]);
    if (signature === failureSignature) return;
    failureSignature = signature;
    if (!failures.length) {
      errors.textContent = runtime.status === 'error' ? t('tasks.loadFailed') : '';
      failureCount = 0;
      return;
    }
    if (failureGroup.parentElement !== errors) errors.replaceChildren(failureGroup);
    if (failureCount === 0 || failureCount === 1 && failures.length > 1) failureGroup.open = failures.length === 1;
    failureCount = failures.length;
    failureSummary.textContent = t('tasks.unsavedChanges', { count: failureCount });
    failureList.replaceChildren();
    for (const failure of failures) {
      const request = failure.command.request;
      if (request.kind === 'arrange') {
        const warning = element('li', failureList);
        element('strong', warning, '', t('tasks.plannerSchedule'));
        element('div', warning, '', t('tasks.checkPlanner'));
        continue;
      }
      if (isReminderPatch(request)) {
        const warning = element('li', failureList);
        element('strong', warning, '', t('tasks.updateReminder'));
        element('div', warning, '', failure.error.replace(/^Error: /, ''));
        button(warning, t('tasks.retryReminder'), () => retryTodoReminderUpdate(request.todoId), undefined, t('tasks.retryReminder'));
        continue;
      }
      const ordering = request.kind === 'reorder' || request.kind === 'reorder-unscheduled' || request.kind === 'reorder-children';
      const draftEdit = request.kind === 'edit-child' || request.kind === 'patch' && ('title' in request.patch || 'description' in request.patch);
      const label = request.kind === 'reorder' ? `${request.date} 待办排序` : request.kind === 'reorder-children' ? t('tasks.childOrder')
        : ordering ? t('tasks.unscheduledOrder') : request.kind === 'create' ? t('tasks.unsavedCreate', { title: request.input.title, date: request.input.scheduledDate ?? '' })
        : request.kind === 'add-child' ? `新建子任务「${request.child.title}」` : draftEdit ? t('tasks.editDraft') : t('tasks.update');
      const warning = element('li', failureList);
      element('strong', warning, '', label);
      element('div', warning, '', failure.error.replace(/^Error: /, ''));
      button(warning, t('tasks.retryOperation'), () => submit(ui.retry(failure.command.commandId)), undefined, t('tasks.retry'));
      button(warning, ordering ? t('tasks.discardThisOrder') : t('tasks.discardUnsaved'), () => {
        if (request.kind === 'patch' && 'description' in request.patch)
          draftSession.discard(request.todoId);
        if (request.kind === 'edit-child') {
          const current = runtime.query.get(request.todoId), child = current ? pathToNode(current, request.targetId).at(-1) : undefined;
          const editors = Array.from(root.querySelectorAll<HTMLInputElement>('.sws-r1-today-child-inline-title')).filter(input => input.dataset.todoChildId === request.targetId);
          if (child) for (const editor of editors) { editor.value = child.title; delete editor.dataset.dirty; editor.removeAttribute('aria-invalid'); editor.readOnly = false; }
        }
        ui.discard(failure.command.commandId);
      }, undefined, ordering ? t('tasks.discardOrder') : draftEdit ? t('tasks.discardInput') : t('tasks.discardOperation'));
    }
  }
  let batchingRoute = false;
  let lastRenderedRoute = root.dataset.route ?? 'today';
  function renderInspector(selected: Todo | null, retainExit = false) {
    if (inspectorId !== (selected?.todoId ?? null)) {
      disposeInspectorLayout(retainExit);
      disposeInspectorLayout = () => {};
      inspectorId = selected?.todoId ?? null;
      updateInspector = selected ? makeInspector(selected) : null;
    }
    if (selected) updateInspector?.(selected);
    else if (!retainExit && inspector.firstChild) inspector.replaceChildren();
  }
  // A finished animation changes list membership, not the entire projection.
  let renderedTasks: Todo[] = [];
  function reconcileTaskGroups(tasks: Todo[]) {
      if (projectScoped) {
        const datedGroups = new Map<string, ProjectTodoRow[]>();
        const done: Todo[] = [];
        for (const todo of tasks) {
          const row = projectRows.get(todo.todoId)!;
          if (row.group === 'completed') { done.push(todo); continue; }
          const key = row.date ?? 'unscheduled';
          const rows = datedGroups.get(key);
          if (rows) rows.push(row); else datedGroups.set(key, [row]);
        }
        for (const [key, target] of projectGroups) if (!datedGroups.has(key)) {
          drags.get(target.list)?.dispose();
          drags.delete(target.list);
          target.section.remove();
          projectGroups.delete(key);
        }
        const dateSections: HTMLElement[] = [];
        // The projection already orders overdue, dated and unscheduled rows.
        for (const [key, rows] of datedGroups) {
          let target = projectGroups.get(key);
          if (!target) {
            const section = element('section', projectTimeline!, 'sws-p3-project-time-group');
            const heading = element('h4', section, 'sws-r1-today-group-heading');
            const list = element('div', section, 'sws-r1-today-group sws-p3-active');
            target = { section, heading, list };
            projectGroups.set(key, target);
          }
          const { group, date } = rows[0];
          target.section.dataset.timeGroup = group;
          if (date) target.section.dataset.date = date;
          const label = projectTodoDateLabel(group, date, projectDate);
          if (target.heading.textContent !== label) target.heading.textContent = label;
          // One drag scope per displayed date. Waiting restricts execution only.
          attachDrag(target.list, rows.map(({ todo }) => ({ id: todo.todoId, rootId: todo.todoId, parentId: null })));
          place(target.list, rows.map(({ todo }) => cards.get(todo.todoId)!.host));
          paintOrdinals(target.list);
          dateSections.push(target.section);
        }
        place(projectTimeline!, dateSections);
        projectTimeline!.hidden = !datedGroups.size;
        completeCaption.textContent = done.some(todo => !todo.completed) ? t('tasks.completedOrEnded') : t('tasks.completed');
        place(completeList, done.map(todo => cards.get(todo.todoId)!.host));
        paintOrdinals(completeList);
        complete.hidden = done.length === 0;
        completeLabel.textContent = String(done.length);
        groupHasActiveTasks = false;
        groupHeadingElement.hidden = undoAction === null;
        return;
      }
      const activeTasks = tasks.filter(todo => !todo.completed || cards.get(todo.todoId)!.holdingCompletion);
      const completedTasks = tasks.filter(todo => todo.completed && !cards.get(todo.todoId)!.holdingCompletion);
      // Canonical ordering commands must not include a confirmed completed card
      // temporarily retained in the active group for its exit presentation.
      // Unscheduled ordering is stored per project. Preview exactly the same
      // sibling scope as the eventual command, even in one flat Inbox.
      const rootEntry = (todo: Todo) => ({
        id: todo.todoId, rootId: todo.todoId, parentId: null,
        group: todo.scheduledDate === null ? JSON.stringify(todo.projectId) : reviewRows ? todo.scheduledDate : undefined,
      });
      attachDrag(activeList, activeTasks.filter(todo => !todo.completed).map(rootEntry));
      attachDrag(completeList, completedTasks.map(rootEntry));
      place(activeList, activeTasks.map(todo => cards.get(todo.todoId)!.host));
      place(completeList, completedTasks.map(todo => cards.get(todo.todoId)!.host));
      paintOrdinals(activeList); paintOrdinals(completeList);
      groupHasActiveTasks = activeTasks.length > 0;
      groupHeadingElement.hidden = !groupHasActiveTasks && undoAction === null;
      groupCount.textContent = String(activeTasks.length);
      const completedCount = completedTasks.length;
      complete.hidden = completedCount === 0;
      if (completeLabel.textContent !== String(completedCount)) completeLabel.textContent = String(completedCount);
  }
  function settleCompletedCard(id: string) {
    if (disposed || batchingRoute || !root.isConnected) return;
    const card = cards.get(id);
    if (!card || !card.todo.completed || card.holdingCompletion || !renderedTasks.some(todo => todo.todoId === id)) return;
    if (projectScoped) { render(); return; }
    // Direct transfer of the collapsed node: no Inspector or peer card rebuild.
    const next = renderedTasks.slice(renderedTasks.findIndex(todo => todo.todoId === id) + 1)
      .map(todo => cards.get(todo.todoId)?.host).find(node => node?.parentElement === completeList);
    completeList.insertBefore(card.host, next ?? null);
    card.update(card.todo);
    reconcileTaskGroups(renderedTasks);
  }
  function updateSidebar(selected: Todo | null, route: string, routeHidesInspector: boolean) {
    // Calendar date selection has its own populated Diary/Todo panel; it is not an empty task Inspector.
    const open = !routeHidesInspector && !collapsed &&
      (selected !== null || calendarMode && calendarDay || !calendarMode && !projectScoped);
    // Planner never reserves an Inspector track, including route entry.
    // A close within the current page can slide out. A route change must
    // never carry the previous task's description into a different page.
    const surface = calendarMode ? 'calendar' : route;
    const changedSurface = inspectorSurface !== surface;
    const returningId = !open && !changedSurface && main.inert ? inspectorId : null;
    inspectorSurface = surface;
    if (!open || changedSurface) cancelInspectorResize();
    if (open || routeHidesInspector || changedSurface) stopSidebarExit();
    else if (sidebarOpen && !win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      stopSidebarExit();
      root.classList.add('is-inspector-exiting');
      sidebarExitTimer = win.setTimeout(() => {
        sidebarExitTimer = undefined;
        if (disposed || root.classList.contains('is-inspector-open')) return;
        stopSidebarExit();
        aside.hidden = true; rail.hidden = true; toggleSidebar.hidden = true;
        if (!inspectorId) inspector.replaceChildren();
        updateNarrowDetail();
        if (returningId && (doc.activeElement === doc.body || doc.activeElement === toggleSidebar)) {
          cards.get(returningId)?.host.querySelector<HTMLElement>('.sws-r1-card-body')?.focus({ preventScroll: true });
        }
      }, 210);
    }
    sidebarOpen = open;
    root.classList.toggle('is-inspector-open', open); root.classList.toggle('is-inspector-collapsed', !open);
    const keepUntilExit = !open && root.classList.contains('is-inspector-exiting');
    aside.hidden = !open && !keepUntilExit;
    rail.hidden = !open && !keepUntilExit;
    toggleSidebar.hidden = !open && !keepUntilExit;
    aside.inert = !open;
    if (!open) aside.setAttribute('aria-hidden', 'true');
    else aside.removeAttribute('aria-hidden');
    if (!keepUntilExit) {
      inspector.hidden = selected === null;
      inspectorEmpty.hidden = !open || selected !== null || calendarMode;
      calendarSidebar.hidden = !calendarMode || !calendarDay || selected !== null;
      aside.classList.toggle('shows-calendar-day', !calendarSidebar.hidden);
    }
    toggleSidebar.setAttribute('aria-expanded', String(open));
    updateNarrowDetail();
    // Dispose draft bindings immediately but keep the inert view visible
    // until the slide finishes. Reopening cancels the previous cleanup.
    renderInspector(selected, keepUntilExit);
    const calendarDate = calendarMode && calendarDay && open ? scopeDate : null;
    const calendarTask = calendarDate ? selected?.todoId ?? null : null;
    if (calendarDate !== calendarPaneDate || calendarTask !== calendarPaneTask) {
      calendarPaneMotion?.cancel();
      calendarPaneMotion = undefined;
      const changingPane = calendarDate && calendarDate === calendarPaneDate &&
        (calendarTask === null) !== (calendarPaneTask === null);
      if (changingPane && !skipCalendarPaneMotion && !win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const surface = calendarTask ? inspector : calendarSidebar;
        calendarPaneMotion = surface.animate([
          { opacity: .72, transform: `translateX(${calendarTask ? 8 : -8}px)` },
          { opacity: 1, transform: 'translateX(0)' },
        ], { duration: 160, easing: 'ease-out' });
      }
      calendarPaneDate = calendarDate;
      calendarPaneTask = calendarTask;
    }
  }

  function render(change?: 'card-selection') {
    if (disposed || batchingRoute) return;
    const route = root.dataset.route ?? 'today';
    const changedRoute = route !== lastRenderedRoute;
    if (changedRoute) {
      if (inspectorHistoryRoute && inspectorHistoryRoute !== route) {
        inspectorHistoryEntry = false; inspectorForwardAvailable = false; inspectorHistoryRoute = '';
      }
      const historyMarker = readInspectorHistoryMarker(win.history.state);
      const historyBaseMarker = readInspectorHistoryBaseMarker(win.history.state);
      if (!inspectorHistoryPaused && ((historyMarker && historyMarker.route !== route) || (historyBaseMarker && historyBaseMarker.route !== route))) {
        const state = win.history.state as Record<string, unknown>, next = { ...state };
        delete next[inspectorHistoryKey]; delete next[inspectorHistoryBaseKey];
        try { win.history.replaceState(next, '', win.location.href); } catch { /* history is an optional navigation aid */ }
      }
      lastRenderedRoute = route;
    }
    const previousSelectedId = lastSelectedId;
    const hadOutsideDetail = outsideTodayDetail !== null;
    if (ui.selectedId !== outsideTodayDetail) outsideTodayDetail = null;
    if (ui.selectedId !== lastSelectedId) {
      if (ui.selectedId !== null && root.dataset.route !== 'planner') collapsed = false;
      lastSelectedId = ui.selectedId;
      syncInspectorHistorySelection(previousSelectedId, ui.selectedId);
    }
    // Changing selection does not change the projection. Use only cards
    // already reconciled on this surface. Commands, cross-page navigation
    // and selections outside the list still take the full render path.
    if (change === 'card-selection' && !changedRoute && !calendarMode && !hadOutsideDetail &&
        !ui.pendingCount && (projectScoped || route === 'today' || route === 'inbox')) {
      const next = ui.selectedId ? cards.get(ui.selectedId) : undefined;
      const inScope = next && (projectScoped ? projectRows.has(next.todo.todoId)
        : next.todo.scheduledDate === (route === 'inbox' ? null : today()));
      if (inScope || (ui.selectedId === null && collapsed)) {
        if (previousSelectedId && previousSelectedId !== ui.selectedId) {
          cards.get(previousSelectedId)?.setSelected(false);
        }
        next?.setSelected(true);
        updateSidebar(next?.todo ?? null, route, false);
        return;
      }
    }
    // The day inspector and the cells have different data needs. Never clone
    // ten years of descriptions before selecting a single date or root.
    const all = projectScoped ? ui.tasks({ projectId:projectScopeId })
      : calendarMode ? !calendarDay ? [] : ui.tasks(reviewRows ? { reviewDate:today() } : { date:today() })
      : route === 'inbox' ? ui.tasks({ date:null })
      : route === 'today' ? ui.tasks({ date:today() }) : ui.tasks();
    if (!projectScoped && !calendarMode && outsideTodayDetail && ui.selectedId === outsideTodayDetail &&
        !all.some(todo => todo.todoId === outsideTodayDetail)) {
      const selected = ui.task(outsideTodayDetail);
      if (selected) all.push(selected);
    }
    // A child restore token is only valid while its exact sibling topology is
    // unchanged. Remove the affordance as soon as a later add/reorder/delete
    // makes that inverse unsafe, rather than showing a retry for a stale undo.
    if (undoAction && undoValidity && !undoValidity()) dismissUndo();
    root.dataset.pendingCount = String(ui.pendingCount); renderFailures();
    // The Today projection is hidden on other routes. Do not reconcile hundreds of
    // hidden cards for a Planner/Project command; the same Query is patched when Today returns.
    const inboxMode = !projectScoped && !calendarMode && root.dataset.route === 'inbox';
    // The Project execution surface is a projection of the same list, so it is
    // always reconciled; only its Todo filter differs.
    const renderTodayProjection = projectScoped ? true
      : calendarMode ? calendarDay : !root.dataset.route || root.dataset.route === 'today' || inboxMode;
    if (!calendarMode && !projectScoped) {
      pageTitle.textContent = inboxMode ? t('navigation.tasks') : t('navigation.today');
      input.placeholder = t(inboxMode ? 'tasks.scheduleLater' : 'tasks.create');
      input.setAttribute('aria-label', inboxMode ? t('tasks.newUnscheduled') : t('tasks.newToday'));
      form.querySelector('button[type="submit"]')?.setAttribute('aria-label', inboxMode ? t('tasks.addUnscheduled') : t('tasks.addToday'));
      empty.textContent = inboxMode ? t('tasks.noUnscheduled') : t('tasks.noToday');
    }
    if (projectScoped) {
      input.setAttribute('aria-label', t('tasks.newProject'));
      form.querySelector('button[type="submit"]')?.setAttribute('aria-label', t('tasks.addProject'));
      empty.textContent = t('tasks.emptyProject', { project: projectLabel });
    }
    if (renderTodayProjection) {
      const confirmed = projectScoped ? projectOrderProjection(all) : [];
      const previews = projectScoped ? [...ui.projectCaptures.values()].reverse().filter(entry =>
        entry.todo.projectId === projectScopeId && !runtime.query.get(entry.todo.todoId)) : [];
      projectRows.clear();
      if (projectScoped) {
        projectDate = localToday();
        const rows = projectTodoRows([...previews.map(entry => entry.todo), ...confirmed], projectDate,
          id => runtime.recurrenceInfo?.(id) ?? null, id => runtime.query.series(id)?.firstTodoId, revealedProjectRoots);
        for (const row of rows) projectRows.set(row.todo.todoId, row);
      }
      const tasks = projectScoped ? [...projectRows.values()].map(row => row.todo)
        : calendarMode && reviewRows ? reviewRows(all)
        : all.filter(todo => inboxMode ? todo.scheduledDate === null : todo.scheduledDate === today());
      for (const todo of tasks) { let card = cards.get(todo.todoId); if (!card) { card = makeCard(todo); cards.set(todo.todoId, card); } card.update(todo); }
      const pendingById = new Map(previews.map(entry => [entry.todo.todoId, entry]));
      for (const todo of projectScoped ? tasks : []) {
        const host = cards.get(todo.todoId)!.host;
        const entry = pendingById.get(todo.todoId);
        host.inert = Boolean(entry && !entry.failed);
        let retry = host.querySelector<HTMLButtonElement>('.sws-project-create-retry');
        if (entry?.failed && !retry) {
          retry = button(host.querySelector<HTMLElement>('.sws-r1-today-card') ?? host, t('tasks.unsavedRetry'), entry.retry, undefined, t('tasks.unsavedRetry'));
          retry.classList.add('sws-project-create-retry');
        } else if (!entry?.failed) retry?.remove();
      }
      const taskIds = new Set(tasks.map(todo => todo.todoId));
      for (const [id, card] of cards) if (!taskIds.has(id)) { card.dispose(); card.host.remove(); cards.delete(id); }
      renderedTasks = tasks;
      reconcileTaskGroups(tasks);
      let currentChars=1, targetChars=4;
      for (const todo of tasks) {
        const row=cards.get(todo.todoId)?.host.querySelector<HTMLElement>('.sws-r1-today-card');
        currentChars=Math.max(currentChars, Number(row?.dataset.progressCurrent)||0);
        targetChars=Math.max(targetChars, Number(row?.dataset.progressTarget)||0);
      }
      // Bound pathological labels; complete value remains available in the tooltip/editor.
      let targetDigits = 1;
      for (const todo of tasks) {
        const row = cards.get(todo.todoId)?.host.querySelector<HTMLElement>('.sws-r1-today-card');
        targetDigits = Math.max(targetDigits, Number(row?.dataset.progressTargetDigits) || 0);
        cards.get(todo.todoId)?.host.querySelectorAll<HTMLElement>('.sws-p3-child-progress-rail').forEach(rail => {
          currentChars = Math.max(currentChars, Number(rail.dataset.progressCurrent) || 0);
          targetChars = Math.max(targetChars, Number(rail.dataset.progressTarget) || 0);
          targetDigits = Math.max(targetDigits, Number(rail.dataset.progressTargetDigits) || 0);
        });
      }
      list.style.setProperty('--sws-progress-current', `max(12px, calc(${Math.min(9,currentChars)}ch + 4px))`);
      list.style.setProperty('--sws-progress-target-width', `${Math.min(9,targetDigits)}ch`);
      list.style.setProperty('--sws-progress-tail', `${Math.min(14,targetChars)+2}ch`);
      empty.hidden = tasks.length > 0;
    } else {
      renderedTasks = [];
      cards.forEach(card => card.cancelCompletionFeedback());
    }
    // Planner selects tasks across its visible date board and queue.
    const plannerMode = root.dataset.route === 'planner';
    const routeHidesInspector = plannerMode || ['project', 'statistics', 'journey'].includes(root.dataset.route ?? '') && !projectScoped;
    const selected = !routeHidesInspector && (!calendarMode || calendarDay)
      ? all.find(todo => todo.todoId === ui.selectedId
        && (projectScoped ? todo.projectId === projectScopeId
          : calendarMode ? calendarDay && cards.has(todo.todoId)
          : inboxMode ? todo.scheduledDate === null
          : todo.scheduledDate === today() || todo.todoId === outsideTodayDetail)) ?? null
      : null;
    updateSidebar(selected, route, routeHidesInspector);
    options.onProjection?.(all);
    routePanels?.update(all);
    for (const [list, binding] of drags) if (!root.contains(list)) { binding.dispose(); drags.delete(list); }
  }
  const unsubscribe = ui.subscribe(render);
  const unsubscribeTimer = options.subscribeFocusTimer?.(next => {
    if (disposed || closing) return;
    const previous = activeTimer?.todoId;
    activeTimer = next;
    if (previous) cards.get(previous)?.updateTimer();
    if (next && next.todoId !== previous) cards.get(next.todoId)?.updateTimer();
  });
  const unsubscribeFocusHistory = options.subscribeFocusHistory?.(() => {
    if (disposed || closing) return;
    const selected = inspectorId ? ui.task(inspectorId) ?? null : null;
    if (selected) updateInspector?.(selected);
    routePanels?.refreshFocusProjection();
  }) ?? (() => {});
  if (options.initialSelectedId && runtime.query.get(options.initialSelectedId)) ui.select(options.initialSelectedId); render();
  return { presenter: ui, root, layout, calendarSidebar, taskListSurface: main,
    toggleTodo,
    openTodoDetail,
    revealProjectTodos(ids: readonly string[]): boolean {
      if (!projectScopeId || disposed || closing || !root.isConnected || !ids.length) return false;
      const targets = projectTodoTargets(runtime.query.read({ projectId: projectScopeId }), ids);
      if (!targets.length) return false;
      const { rootId, id } = targets[0];
      const childId = id === rootId ? null : id;
      const expand = new Set<string>();
      for (const target of targets) if (target.id !== target.rootId) {
        // Only the root has a disclosure. Nested legacy rows share its visibility.
        expanded.add(target.rootId);
        expand.add(target.rootId);
      }
      const roots = new Set(targets.map(target => target.rootId));
      const needsProjection = [...roots].some(key => !cards.has(key) || projectRows.get(key)?.preview);
      revealedProjectRoots = roots;
      collapsed = false;
      outsideTodayDetail = null;
      options.noteActions?.rememberTask(rootId);
      if (ui.selectedChildId && ui.selectedId) expand.add(ui.selectedId);
      ui.select(rootId, childId, 'card-selection');
      // Ordinary selection only patches the Inspector. Reproject when a
      // recurring occurrence wasn't one of the series' visible rows.
      if (needsProjection) render();
      else for (const key of expand) {
        const card = cards.get(key);
        if (card) card.update(card.todo);
      }
      if (targets.some(target => projectRows.get(target.rootId)?.group === 'completed')) complete.open = true;
      const card = cards.get(rootId);
      if (!card?.host.isConnected) return false;
      win.requestAnimationFrame(() => {
        if (disposed || closing || !card.host.isConnected || ui.selectedId !== rootId || ui.selectedChildId !== childId) return;
        const target = main.inert ? inspector : card.host;
        const row = childId ? target.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(childId)}"] > .sws-r1-today-detail-child`)
          : main.inert ? toggleSidebar : card.host.querySelector<HTMLElement>('.sws-r1-card-body');
        const group = row?.closest('details');
        if (group) group.open = true;
        row?.focus({ preventScroll: true });
        (row ?? card.host).scrollIntoView({ block: 'center', inline: 'nearest' });
      });
      return true;
    },
    // A note link must land on a real row. In particular, a project may
    // show only one occurrence of a repeating task, not the linked occurrence.
    revealTodo(id: string): boolean {
      const card = cards.get(id);
      if (disposed || closing || !card?.host.isConnected || !renderedTasks.some(todo => todo.todoId === id)) return false;
      if (completeList.contains(card.host)) complete.open = true;
      collapsed = false;
      outsideTodayDetail = null;
      options.noteActions?.rememberTask(id);
      ui.select(id, null, 'card-selection');
      if (!calendarMode) win.requestAnimationFrame(() => {
        if (!disposed && ui.selectedId === id && card.host.isConnected)
          card.host.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
      return true;
    },
    restoreInspectorHistoryFromCurrentState,
    hasInspectorHistoryMarkerForCurrentInstance() {
      return readInspectorHistoryMarker(win.history.state) !== null;
    },
    inspectorHistoryRouteForCurrentInstance() {
      return readInspectorHistoryMarker(win.history.state)?.route ?? null;
    },
    restoreInspectorSelectionWithoutHistory,
    setInspectorHistoryPaused(paused: boolean) { inspectorHistoryPaused = paused; },
    reconcileInspectorHistorySelection() {
      const route = currentRoute(), selected = ui.selectedId;
      const marker = readInspectorHistoryMarker(win.history.state);
      const base = readInspectorHistoryBaseMarker(win.history.state);
      inspectorHistoryEntry = marker?.route === route;
      inspectorForwardAvailable = !inspectorHistoryEntry && base?.route === route;
      inspectorHistoryRoute = inspectorHistoryEntry || inspectorForwardAvailable ? route : '';
      if (selected !== null && (!inspectorHistoryEntry || marker?.todoId !== selected)) {
        syncInspectorHistorySelection(null, selected);
      } else if (selected === null && inspectorHistoryEntry) {
        // An Inspector closed while history was paused must not return when the
        // delayed traversal settles. Do not traverse again on its behalf.
        const next = { ...(win.history.state as Record<string, unknown>) };
        delete next[inspectorHistoryKey]; delete next[inspectorHistoryBaseKey];
        try { win.history.replaceState(next, '', win.location.href); } catch { /* optional navigation aid */ }
        inspectorHistoryEntry = false; inspectorForwardAvailable = false; inspectorHistoryRoute = '';
      }
    },
    handleInspectorHistoryPopState: onInspectorPopState,
    collapseInspector() {
      const wasApplyingHistory = applyingInspectorHistory;
      applyingInspectorHistory = true;
      try { collapseSidebar(); }
      finally { applyingInspectorHistory = wasApplyingHistory; }
    },
    selectCalendarTask(id: string, animate: boolean) {
      options.noteActions?.rememberTask(id);
      const previous = skipCalendarPaneMotion;
      skipCalendarPaneMotion = !animate;
      try { ui.select(id); }
      finally { skipCalendarPaneMotion = previous; }
    },
    setRoute(route: 'today' | 'inbox' | 'calendar' | 'planner' | 'project' | 'statistics' | 'journey') {
      outsideTodayDetail = null;
      routePanels?.navigate(route);
      render();
    },
    batchRouteUpdates(update: () => void) {
      const alreadyBatching = batchingRoute;
      batchingRoute = true;
      try { update(); }
      finally { batchingRoute = alreadyBatching; if (!alreadyBatching) render(); }
    },
    refreshPlannerCapacity() { routePanels?.refreshPlannerCapacity(); },
    refreshStatisticsAppearance() { routePanels?.refreshStatisticsAppearance(); },
    setPlannerColumnWidth(width: NonNullable<PlannerSources['columnWidth']>) { routePanels?.setPlannerColumnWidth(width); },
    setQuantityTodoIcon(next: SmartHomepageSettings['quantityTodoIcon']) {
      quantityIcon = next;
      const glyph = inspector.querySelector<HTMLElement>('.sws-p3-type-toggle.is-quantity .sws-p3-type-icon-host');
      if (glyph) paintQuantityIcon(glyph);
      cards.forEach(card => card.updateQuantityIcon());
    },
    focusProject(id: string) { routePanels?.focusProject(id); },
    setCalendarMode(active: boolean, _openDay?: () => void, closeDay?: () => void) {
      if (active === calendarMode) return;
      cancelInspectorResize();
      calendarMode = active; calendarDay = false; closeCalendarDay = closeDay;
      if (!active && reviewRows) {
        reviewRows = undefined;
        capture.hidden = false;
        complete.open = previousCompletedOpen;
      }
      root.classList.toggle('sws-p3-calendar-mode', active);
      if (active) { todaySelection = ui.selectedId; todayCollapsed = collapsed; collapsed = false; main.hidden = true; root.append(errors, undoHost); ui.select(null); }
      else {
        collapsed = todayCollapsed;
        layout.prepend(main); main.hidden = false;
        groupHeadingElement.append(undoHost);
        lastSelectedId = todaySelection;
        ui.select(todaySelection);
        render();
      }
      updateResponsiveLayout();
    },
    setCalendarDay(open: boolean, onClosed?: () => void) {
      calendarDay = open;
      if (open) collapsed = false;
      render();
      if (onClosed) {
        if (sidebarExitTimer !== undefined) releaseCalendarPane = onClosed;
        else onClosed();
      }
    },
    setDateScope(date: string | null, review?: (tasks: readonly Todo[]) => Todo[]) {
      if (review && !reviewRows) { previousCompletedOpen = complete.open; complete.open = true; }
      if (!review && reviewRows) complete.open = previousCompletedOpen;
      reviewRows = review;
      capture.hidden = Boolean(review);
      if (date !== null && !parseDateOnly(date)) throw Error('Invalid task surface date');
      const dateChanged = scopeDate !== date;
      scopeDate = date;
      if (dateChanged && calendarMode && ui.selectedId !== null) ui.select(null);
      if (date) root.dataset.scopeDate = date; else delete root.dataset.scopeDate;
      form.querySelector('button[type="submit"]')?.setAttribute('aria-label', date ? t('tasks.addDay') : t('tasks.addToday'));
      empty.textContent = date ? t('tasks.noDay') : t('tasks.noToday');
      input.setAttribute('aria-label', date ? t('tasks.newDay') : t('tasks.newToday'));
      render();
    },
    snapshotDrafts() { return draftSession.snapshot(); }, async flush() {
    closing = true; root.setAttribute('aria-busy', 'true');
    try {
      await flushProjectDescriptionDrafts(ui);
      await draftSession.flush();
      await ui.drain();
    } finally { closing = false; root.removeAttribute('aria-busy'); }
  }, dispose() {
    disposed = true; routePanels?.dispose(); unsubscribeTimer?.(); unsubscribeFocusHistory(); unsubscribe(); untrackNotes?.(); draftSession.dispose(); disposeInspectorLayout(); if (!options.presenter) ui.dispose();
    deletionConfirmation.dispose(); actualTimeDialog.dispose(); dismissUndo(); observer.disconnect(); drags.forEach(binding => binding.dispose()); drags.clear(); cards.forEach(card => card.dispose()); cards.clear();
    cancelInspectorResize(); stopSidebarExit(); calendarPaneMotion?.cancel();
    win.removeEventListener('popstate', onInspectorPopState, true);
    win.removeEventListener('auxclick', onInspectorAuxClick, true);
    const marker = readInspectorHistoryMarker(win.history.state), baseMarker = readInspectorHistoryBaseMarker(win.history.state);
    if (marker || baseMarker) {
      const state = win.history.state as Record<string, unknown>, next = { ...state };
      delete next[inspectorHistoryKey]; delete next[inspectorHistoryBaseKey];
      try { win.history.replaceState(next, '', win.location.href); } catch { /* stale history is harmless after this view is disposed */ }
    }
    if (undoTimer !== undefined) win.clearTimeout(undoTimer); root.remove();
  } };
}
