import { createDetachedEl } from "../ui/create-detached-el";
import { handleAsyncAction } from "../ui/async-action";
import { isRendererRecord } from "../utils/desktop-runtime";
import type { KeyEventEdit } from "../data/key-events";
import { setIcon } from 'obsidian';
import { todayFocusSeconds, formatFocusDuration } from '../focus/time-projection';
import { DEFAULT_SETTINGS, normalizeCalendarColors, normalizePlannerColumnWidth, type SmartHomepageSettings } from '../settings/model';
import { applyWorkspaceTypography, WORKSPACE_FONT_DEFAULTS } from '../settings/workspace-typography';
import { setWorkspacePage, ensureHomepageShell, applyRootAppearance } from './workspace-shell';
import { patchHeaderBranding, patchHeaderContext, patchWorkspaceNavLevel, type WorkspaceHeaderHost } from './header';
import { mountTodoWorkspace, type TodoWorkspaceViewOptions } from './todo-workspace';
import type { TodoWorkspacePort } from './todo-workspace-presenter';
import { mountTodoCalendar, type CalendarDisplayPatch } from './todo-calendar';
import type { DiaryCalendarKeyEvents, DiaryHistory } from '../data/diary';
import type { CalendarProjectDeadline } from '../data/calendar-project-deadlines';
import { formatDate } from '../utils/date';
import { t } from '../i18n/messages';

export interface InheritedTodoWorkspaceOptions extends TodoWorkspaceViewOptions {
  appearance?: Partial<SmartHomepageSettings>;
  brandingResource?: string | null;
  resolveBrandingResource?: () => string | null;
  fallbackBrandingResource?: () => string | null;
  reportBrandingFailure?: () => void;
  onUnavailable?: (label: string) => void;
  onNavigate?: (level: WorkspaceHeaderHost['workspaceLevel']) => void;
  /** The caller mounts a separate Project surface and must suppress the internal Project route panel. */
  externalProjectSurface?: boolean;
  saveCalendarDisplay?: (patch: CalendarDisplayPatch) => Promise<void>;
  readCalendarHistory?: (date: string) => Promise<DiaryHistory>;
  getDiarySource?: (date: string) => string | null;
  openDiarySource?: (path: string) => void;
  openDiaryLink?: (link: string, sourcePath: string, newTab: boolean) => void;
  patchProjectHeader?: () => boolean;
  renderDiaryMarkdown?: (markdown: string, parent: HTMLElement, date: string) => Promise<{ sourcePath: string; dispose(): void } | void> | { sourcePath: string; dispose(): void } | void;
  saveKeyEvent?: (date: string, title: string, edit?: KeyEventEdit) => Promise<string[]>;
  readCalendarKeyEvents?: (date: string) => Promise<DiaryCalendarKeyEvents>;
  readProjectDeadlines?: () => Promise<readonly CalendarProjectDeadline[]>;
  onSelectProjectDeadline?: (deadline: CalendarProjectDeadline) => void;
  openProjectCreation?: () => void;
  openWorkspaceFlashnote?: () => void;
  openGlobalFocus?: () => void;
  mountHabitPage?: (parent: HTMLElement, back: () => void) => { dispose(): void; refresh(): void; attachHeader(context: HTMLElement): void };
  onHabitVisibility?: (active: boolean, previousLevel: WorkspaceHeaderHost['workspaceLevel'], inbox: boolean) => void;
}
/** Actual V1 Shell/Header own the visible structure. This host only binds
 * isolated data/actions; it never runs the old Plugin onload or data loaders. */
export function mountInheritedTodoWorkspace(parent: HTMLElement, runtime: TodoWorkspacePort, options: InheritedTodoWorkspaceOptions) {
  const settings: SmartHomepageSettings = { ...structuredClone(DEFAULT_SETTINGS), ...WORKSPACE_FONT_DEFAULTS, ...options.appearance };
  const routeMap = { dispatch: 'today', calendar: 'calendar', week: 'planner', projects: options.externalProjectSurface ? 'today' : 'project',
    statistics: 'statistics', journey: 'journey' } as const;
  let mounted: ReturnType<typeof mountTodoWorkspace> | undefined;
  let calendar: ReturnType<typeof mountTodoCalendar> | undefined;
  let inboxButton: HTMLButtonElement | undefined;
  let habitSurface: HTMLElement | undefined;
  let habitPage: ReturnType<NonNullable<InheritedTodoWorkspaceOptions['mountHabitPage']>> | undefined;
  const win = parent.ownerDocument.defaultView!;
  let previousLevel: WorkspaceHeaderHost['workspaceLevel'] = 'dispatch';
  let previousSelectedTodoId: string | null = null;
  let todayListScrollTop = 0, inboxListScrollTop = 0;
  let inboxHistoryEntry = false, inboxOriginToken: string | null = null;
  let inboxHistorySequence = 0;
  const inboxHistoryOwner = `sws-inbox-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const inboxHistoryReturnTokens = new Set<string>();
  const inboxHistoryReturnExpiryTimers = new Map<string, number>();
  let pendingInboxHistoryReturn: { token: string; finish: (didNavigate: boolean, keepLateGuard?: boolean) => void } | undefined;
  const retireInboxHistoryReturnToken = (token: string) => {
    inboxHistoryReturnTokens.delete(token);
    const timer = inboxHistoryReturnExpiryTimers.get(token);
    if (timer !== undefined) win.clearTimeout(timer);
    inboxHistoryReturnExpiryTimers.delete(token);
  };
  const clearInboxHistoryMarkers = () => {
    const state: unknown = win.history.state;
    if (!state || typeof state !== 'object' || Array.isArray(state)) return;
    const next = { ...(state as Record<string, unknown>) };
    delete next.__swsTodoInbox;
    delete next.__swsTodoInspector;
    delete next.__swsTodoInspectorBase;
    try { win.history.replaceState(next, '', win.location.href); } catch { /* best-effort cleanup after a failed history move */ }
  };
  const backOutOfInboxHistory = (originToken: string | null, onUnconfirmedReturn?: () => void) => new Promise<void>(resolve => {
    const offset = mounted?.inspectorHistoryRouteForCurrentInstance() === 'inbox' ? -2 : -1;
    let settled = false, timeout: number | undefined;
    let onPopState = (_event: PopStateEvent) => {};
    const finish = (didNavigate: boolean, keepLateGuard = false) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) win.clearTimeout(timeout);
      win.removeEventListener('popstate', onPopState);
      if (pendingInboxHistoryReturn?.token === originToken) pendingInboxHistoryReturn = undefined;
      if (originToken) {
        if (didNavigate || !keepLateGuard) retireInboxHistoryReturnToken(originToken);
        else {
          const previousTimer = inboxHistoryReturnExpiryTimers.get(originToken);
          if (previousTimer !== undefined) win.clearTimeout(previousTimer);
          const expiry = win.setTimeout(() => retireInboxHistoryReturnToken(originToken), 1000);
          inboxHistoryReturnExpiryTimers.set(originToken, expiry);
        }
      }
      if (!didNavigate) clearInboxHistoryMarkers();
      resolve();
    };
    onPopState = event => {
      const state = event.state && typeof event.state === 'object' && !Array.isArray(event.state)
        ? event.state as Record<string, unknown> : null;
      if (!originToken || state?.__swsTodoInboxOrigin === originToken) finish(true);
    };
    if (originToken) {
      inboxHistoryReturnTokens.add(originToken);
      pendingInboxHistoryReturn = { token: originToken, finish };
    }
    win.addEventListener('popstate', onPopState);
    // A missing event and a delayed traversal are indistinguishable. Button
    // returns are already painted; keep their history source intact instead of
    // rebasing the native traversal on a timer. An explicit revisit may adopt
    // the retained entry once this grace expires.
    timeout = onUnconfirmedReturn
      ? win.setTimeout(onUnconfirmedReturn, 1120)
      : win.setTimeout(() => finish(false, true), 120);
    try { win.history.go(offset); } catch { finish(false); }
  });
  let projectReturnToPlanner = false;
  let plannerRangeLabel = '', plannerWeekStart = '';
  const isInbox = () => mounted?.root.dataset.route === 'inbox';
  const syncInboxButton = () => {
    const active = isInbox();
    if (!inboxButton) return;
    inboxButton.setAttribute('aria-label', active ? t("navigation.returnOriginal") : t("navigation.openTasks"));
    inboxButton.title = active ? t("navigation.returnOriginal") : t("navigation.tasks");
    inboxButton.empty(); setIcon(inboxButton, active ? 'arrow-left' : 'inbox');
  };
  const unsupported = (label: string) => options.onUnavailable?.(t("workspace.unavailable", { label }));
  const statisticsHeader = createDetachedEl(parent.ownerDocument, 'div');
  const context = () => {
    const header = parent.querySelector<HTMLElement>('.sws-page-context');
    const toolbar = parent.querySelector<HTMLElement>('.sws-p3-planner-toolbar');
    const inbox = mounted?.root.dataset.route === 'inbox';
    const level = host.workspaceLevel;
    const showStatistics = header && !habitPage && !inbox && level === 'statistics';
    if (!showStatistics) statisticsHeader.remove();
    if (habitPage) {
      if (toolbar && header?.contains(toolbar)) parent.querySelector('.sws-p3-planner-week-board')?.prepend(toolbar);
      parent.querySelector('.sws-page-context')?.classList.remove('is-today-summary');
      if (!header?.querySelector('.sws-hb-weekbar')) patchHeaderContext(parent, t('navigation.habits'), '');
      if (header) habitPage.attachHeader(header);
      return;
    }
    inboxButton?.setAttribute('aria-current', inbox ? 'page' : 'false');
    syncInboxButton();
    if (toolbar && header?.contains(toolbar) && (inbox || host.workspaceLevel !== 'week'))
      parent.querySelector('.sws-p3-planner-week-board')?.prepend(toolbar);
    if (inbox) {
      parent.querySelector('.sws-page-context')?.classList.remove('is-today-summary');
      patchHeaderContext(parent, t('navigation.tasks'), '');
      return;
    }
    if (showStatistics) {
      header.classList.remove('is-today-summary');
      if (statisticsHeader.parentElement !== header) {
        patchHeaderContext(parent, t('navigation.statistics'), '');
        header.append(statisticsHeader);
      }
      return;
    }
    if (level === 'calendar') { calendar?.patchHeader(); return; }
    if (level === 'projects' && options.patchProjectHeader?.()) return;
    if (level === 'dispatch') {
      const now = (options.now ?? (() => new Date()))(), day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const tasks = runtime.query.read({ date: day }), completed = tasks.filter(todo => todo.completed).length;
      const progress = Math.round(runtime.query.progress({ date: day }).progress * 100);
      patchHeaderContext(parent, t('navigation.today'), `${completed}/${tasks.length} · ${progress}%`);
      parent.querySelector('.sws-page-context')?.classList.add('is-today-summary');
      renderTodayFocusTotal();
    } else {
      parent.querySelector('.sws-page-context')?.classList.remove('is-today-summary');
      if (level === 'week' && toolbar && header?.contains(toolbar)) {
        const subtitle = header.querySelector('.sws-page-context-subtitle');
        if (subtitle) {
          if (subtitle.textContent !== plannerRangeLabel) subtitle.textContent = plannerRangeLabel;
          header.setAttribute('title', t('navigation.planner') + ' · ' + plannerRangeLabel);
          return;
        }
      }
      if (level === 'week' && header) {
        patchHeaderContext(parent, '', '');
        header.hidden = false;
        header.createSpan({ cls: 'sws-page-context-subtitle', text: plannerRangeLabel });
        if (toolbar) header.append(toolbar);
      } else patchHeaderContext(parent, level === 'projects' ? t('navigation.projects') : level === 'journey' ? t('navigation.achievements') : '', '');
    }
  };
  const host: WorkspaceHeaderHost = {
    settings, workspaceLevel: 'dispatch', homepageBrandingResourcePath: () => options.resolveBrandingResource?.() ?? options.brandingResource ?? null,
    homepageBrandingFallbackResourcePath: options.fallbackBrandingResource,
    reportBrandingFailure: options.reportBrandingFailure,
    headerBackgroundResourcePath: () => null,
    openGenericFocusLauncher: () => options.openGlobalFocus ? options.openGlobalFocus() : unsupported(t("focus.start")),
    openWorkspaceFlashnote: options.openWorkspaceFlashnote,
    openHabitDashboard: options.mountHabitPage ? () => toggleHabitPage() : undefined,
    openProjectCreateModal: options.openProjectCreation ?? (() => unsupported(t("projects.create"))), refreshHomepage: async () => { if (habitPage) habitPage.refresh(); else await runtime.refresh(); },
    prefetchWorkspaceLevel: async () => {},
    setWorkspaceLevel: async level => {
      if (!(level in routeMap)) { unsupported(t("workspace.thisArea")); return; }
      closeHabitPage(false);
      if (level !== 'projects') projectReturnToPlanner = false;
      if (isInbox() && inboxHistoryEntry) {
        inboxHistoryEntry = false;
        const originToken = inboxOriginToken;
        inboxOriginToken = null;
        previousSelectedTodoId = null;
        beginInboxHistoryReturn(mounted!, originToken, false);
      }
      host.workspaceLevel = level; setWorkspacePage(content, level); patchWorkspaceNavLevel(parent, level);
      if (level === 'calendar') {
        mounted!.setRoute('today');
        calendar ??= mountTodoCalendar(mounted!.layout, mounted!.presenter, {
          today: () => { const now = (options.now ?? (() => new Date()))(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; },
          now: options.now,
          colors: normalizeCalendarColors(settings.calendarColors), taskSurface: mounted!.taskListSurface,
          sidebar: mounted!.calendarSidebar, setDayAvailable: mounted!.setCalendarDay.bind(mounted),
          selectTask: mounted!.selectCalendarTask.bind(mounted),
          onToggle: mounted!.toggleTodo,
          setTaskDate: date => mounted!.setDateScope(date),
          readHistory: options.readCalendarHistory, renderDiaryMarkdown: options.renderDiaryMarkdown,
          getDiarySource: options.getDiarySource, openDiarySource: options.openDiarySource,
          openDiaryLink: options.openDiaryLink,
          saveKeyEvent: options.saveKeyEvent,
          readCalendarKeyEvents: options.readCalendarKeyEvents, readProjectDeadlines: options.readProjectDeadlines,
          onSelectProjectDeadline: options.onSelectProjectDeadline ?? (options.onOpenProject ? deadline => {
            void host.setWorkspaceLevel('projects').then(() => options.onOpenProject?.(deadline.projectId));
          } : undefined),
          showKeyEvents: settings.calendarMonthShowKeyEvents, showProjectDeadlines: settings.calendarProjectDeadlinesEnabled,
          reviewLayers: settings.calendarReviewDisplayLayers, hideOtherRecipients: settings.calendarHideOtherRecipients,
          saveDisplay: options.saveCalendarDisplay,
        });
        mounted!.setCalendarMode(true, calendar.openCurrentDay, calendar.closeCurrentDay);
        calendar.update(mounted!.presenter.tasks()); calendar.show();
      } else {
        mounted!.batchRouteUpdates(() => {
          calendar?.hide(); mounted!.setCalendarMode(false); mounted!.setDateScope(null);
          mounted!.setRoute(routeMap[level as Exclude<keyof typeof routeMap, 'calendar'>]);
        });
      }
      context();
      options.onNavigate?.(level);
    },
  };
  const closeHabitPage = (restore = true) => {
    if (!habitPage) return;
    habitPage.dispose(); habitPage = undefined; habitSurface?.remove(); habitSurface = undefined;
    parent.querySelector('[data-sws-header-action=habits]')?.setAttribute('aria-current', 'false');
    if (restore && mounted) {
      setWorkspacePage(content, isInbox() ? 'inbox' : host.workspaceLevel);
      mounted.root.hidden = host.workspaceLevel === 'projects' && !!options.externalProjectSurface && !isInbox();
      if (host.workspaceLevel === 'calendar' && !isInbox()) { if (calendar) calendar.show(); else void host.setWorkspaceLevel('calendar'); }
      patchWorkspaceNavLevel(parent, isInbox() ? null : host.workspaceLevel);
      options.onHabitVisibility?.(false, host.workspaceLevel, isInbox());
      context();
    }
  };
  const toggleHabitPage = () => {
    if (habitPage) { closeHabitPage(); return; }
    if (!mounted || !options.mountHabitPage) return;
    calendar?.hide(); mounted.root.hidden = true;
    options.onHabitVisibility?.(true, host.workspaceLevel, isInbox());
    habitSurface = content.createDiv('sws-habits-route');
    habitPage = options.mountHabitPage(habitSurface, () => closeHabitPage());
    setWorkspacePage(content, 'habits');
    patchWorkspaceNavLevel(parent, null);
    parent.querySelector('[data-sws-header-action=habits]')?.setAttribute('aria-current', 'page');
    context();
  };
  const openCalendarDate = async (date: string) => {
    await host.setWorkspaceLevel('calendar');
    calendar?.openDate(date);
  };
  const openCanonicalTodoDetail = async (id: string) => {
    const todo = runtime.query.get(id);
    if (!todo || todo.deleted) return;
    if (todo.scheduledDate) await openCalendarDate(todo.scheduledDate);
    else await host.setWorkspaceLevel('dispatch');
    mounted?.openTodoDetail(id, { outsideToday: !todo.scheduledDate });
  };
  let historyReturnPending = false, disposed = false;
  let unconfirmedOrigin: string | null = null;
  const adoptUnconfirmedInboxHistory = () => {
    const state: unknown = win.history.state;
    const token = unconfirmedOrigin;
    if (!token || pendingInboxHistoryReturn?.token !== token || !isRendererRecord(state) || state.__swsTodoInbox !== true ||
        state.__swsTodoInboxOriginRef !== token) return false;
    inboxHistoryEntry = true;
    inboxOriginToken = token;
    pendingInboxHistoryReturn.finish(true);
    return true;
  };
  const attachInboxHistory = () => {
    const state: unknown = win.history.state;
    const base: Record<string, unknown> = state && typeof state === 'object' && !Array.isArray(state)
      ? { ...(state as Record<string, unknown>) } : {};
    delete base.__swsTodoInbox;
    const token = typeof base.__swsTodoInboxOrigin === 'string'
      ? base.__swsTodoInboxOrigin
      : typeof base.__swsTodoInboxOriginRef === 'string'
        ? base.__swsTodoInboxOriginRef : `${inboxHistoryOwner}:${++inboxHistorySequence}`;
    if (inboxHistoryReturnTokens.has(token) && pendingInboxHistoryReturn?.token !== token)
      retireInboxHistoryReturnToken(token);
    try {
      const entry = { ...base };
      delete entry.__swsTodoInboxOrigin;
      delete entry.__swsTodoInspector;
      delete entry.__swsTodoInspectorBase;
      win.history.replaceState({ ...base, __swsTodoInboxOrigin: token }, '', win.location.href);
      win.history.pushState({ ...entry, __swsTodoInbox: true, __swsTodoInboxOriginRef: token }, '', win.location.href);
      inboxOriginToken = token;
      inboxHistoryEntry = true;
    } catch {
      try { win.history.replaceState(base, '', win.location.href); } catch { /* keep the original state if rollback is unavailable */ }
      inboxOriginToken = null;
      inboxHistoryEntry = false;
    }
  };
  function beginInboxHistoryReturn(current: ReturnType<typeof mountTodoWorkspace>, originToken: string | null,
    restoringOrigin: boolean) {
    current.setInspectorHistoryPaused(true);
    historyReturnPending = true;
    void backOutOfInboxHistory(originToken, originToken ? () => {
      // A revisit may reuse the still-current Inbox entry. If the user moved
      // on to another page, release Inspector history even if the host never replies.
      unconfirmedOrigin = originToken;
      if (isInbox()) adoptUnconfirmedInboxHistory();
      else if (!restoringOrigin) pendingInboxHistoryReturn?.finish(false, true);
    } : undefined).then(() => {
      if (disposed) return;
      historyReturnPending = false;
      unconfirmedOrigin = null;
      if (isInbox() && !inboxHistoryEntry) attachInboxHistory();
      current.setInspectorHistoryPaused(false);
      current.reconcileInspectorHistorySelection();
    });
  }
  const restoreInbox = (fromHistory = false) => {
    if (!mounted || !isInbox()) return;
    const shouldPop = inboxHistoryEntry && !fromHistory;
    const originToken = inboxOriginToken;
    inboxHistoryEntry = false;
    inboxOriginToken = null;
    const current = mounted;
    const level = previousLevel, selection = previousSelectedTodoId;
    inboxListScrollTop = current.taskListSurface.scrollTop;
    // Calculate the history offset while the current Inbox entry (including a
    // possibly open Inbox Inspector) is still intact, but don't await the move.
    if (shouldPop) beginInboxHistoryReturn(current, originToken, true);
    else current.setInspectorHistoryPaused(true);
    current.batchRouteUpdates(() => {
      // With inboxHistoryEntry cleared, setWorkspaceLevel commits synchronously.
      void host.setWorkspaceLevel(level).catch(() => {});
      if (level === 'dispatch' && selection) {
        if (!current.restoreInspectorSelectionWithoutHistory(selection)) current.collapseInspector();
      } else current.collapseInspector();
    });
    if (level === 'dispatch') current.taskListSurface.scrollTop = todayListScrollTop;
    if (!historyReturnPending) {
      current.setInspectorHistoryPaused(false);
      current.reconcileInspectorHistorySelection();
    }
  };
  const onPopState = (event: PopStateEvent) => {
    const state = event.state && typeof event.state === 'object' && !Array.isArray(event.state)
      ? event.state as Record<string, unknown> : null;
    const originToken = typeof state?.__swsTodoInboxOrigin === 'string' ? state.__swsTodoInboxOrigin : null;
    if (originToken && inboxHistoryReturnTokens.has(originToken)) {
      const pending = pendingInboxHistoryReturn?.token === originToken ? pendingInboxHistoryReturn : undefined;
      if (pending) pending.finish(true);
      else retireInboxHistoryReturnToken(originToken);
      return;
    }
    if (state?.__swsTodoInbox === true) {
      inboxHistoryEntry = true;
      inboxOriginToken = typeof state.__swsTodoInboxOriginRef === 'string' ? state.__swsTodoInboxOriginRef : null;
      if (!isInbox() && mounted) {
        if (host.workspaceLevel === 'dispatch') todayListScrollTop = mounted.taskListSurface.scrollTop;
        host.workspaceLevel = 'dispatch';
        setWorkspacePage(content, 'inbox');
        mounted.batchRouteUpdates(() => {
          mounted!.collapseInspector();
          mounted!.setRoute('inbox');
        });
        mounted.taskListSurface.scrollTop = inboxListScrollTop;
        patchWorkspaceNavLevel(parent, null);
        context();
        options.onNavigate?.('dispatch');
      } else if (mounted?.handleInspectorHistoryPopState(event)) return;
      if ((event as PopStateEvent & { __swsTodoInspectorHandled?: boolean }).__swsTodoInspectorHandled) return;
      mounted?.restoreInspectorHistoryFromCurrentState();
      return;
    }
    if (mounted?.handleInspectorHistoryPopState(event)) return;
    if ((event as PopStateEvent & { __swsTodoInspectorHandled?: boolean }).__swsTodoInspectorHandled) return;
    if (habitPage) closeHabitPage();
    if (inboxHistoryEntry && isInbox()) { inboxHistoryEntry = false; restoreInbox(true); }
    else if (projectReturnToPlanner && host.workspaceLevel === 'projects') restorePlanner();
  };
  const restorePlanner = () => {
    if (!projectReturnToPlanner || host.workspaceLevel !== 'projects') return;
    projectReturnToPlanner = false;
    void host.setWorkspaceLevel('week');
  };
  const onAuxClick = (event: MouseEvent) => {
    if (event.button !== 3) return;
    if (habitPage) { event.preventDefault(); event.stopImmediatePropagation(); closeHabitPage(); return; }
    if (isInbox()) {
      event.preventDefault(); event.stopImmediatePropagation(); restoreInbox(false);
    } else if (projectReturnToPlanner && host.workspaceLevel === 'projects') {
      event.preventDefault(); event.stopImmediatePropagation(); restorePlanner();
    }
  };
  win.addEventListener('popstate', onPopState);
  parent.ownerDocument.addEventListener('auxclick', onAuxClick, true);
  applyRootAppearance(host, parent);
  applyWorkspaceTypography(parent, settings);
  const content = ensureHomepageShell(host, parent, 'dispatch');
  const focusAction = parent.querySelector<HTMLButtonElement>('[data-sws-header-action=focus]');
  const focusTotal = createDetachedEl(parent.ownerDocument, 'span'); focusTotal.className='sws-focus-header-total';
  let focusTotalDay = '';
  function renderTodayFocusTotal(){
    const context=parent.querySelector<HTMLElement>('.sws-page-context.is-today-summary');
    const title=context?.querySelector('.sws-page-context-title');
    if(title && title.textContent===t("navigation.today") && title.nextElementSibling!==focusTotal)title.after(focusTotal);
  }
  const refreshFocusTotal = () => {
    const now = options.now?.() ?? new Date();
    focusTotalDay = now.toDateString();
    const date = formatDate(now);
    const seconds = todayFocusSeconds(options.confirmedFocusHistory?.({ start: date, end: date }) ?? {status:'loading'}, now);
    focusTotal.textContent = seconds === null ? '—' : formatFocusDuration(seconds);
    focusTotal.title=t('focus.todayEffective') + ' ' + focusTotal.textContent;
    focusTotal.setAttribute('aria-label',focusTotal.title);
    if(focusAction){focusAction.title=t("focus.start");focusAction.setAttribute('aria-label',t("focus.start"))}
    renderTodayFocusTotal();
  };
  const releaseFocusTotal = options.subscribeFocusHistory?.(refreshFocusTotal) ?? (()=>{});
  refreshFocusTotal();
  const focusDayTimer = win.setInterval(() => { if ((options.now?.() ?? new Date()).toDateString() !== focusTotalDay) refreshFocusTotal(); }, 60_000);
  if (!options.openWorkspaceFlashnote) inboxButton = parent.querySelector<HTMLElement>('.sws-header-actions')?.createEl('button', {
    cls: 'sws-header-command', attr: { type: 'button', 'aria-label': t("navigation.openTasks"), title: t("navigation.tasks"), 'data-sws-inbox-command': '' },
  });
  function openInbox() {
      if (!mounted) return;
      closeHabitPage();
      if (isInbox()) return;
      previousLevel = host.workspaceLevel;
      if (historyReturnPending) adoptUnconfirmedInboxHistory();
      else attachInboxHistory();
      const current = mounted;
      if (previousLevel === 'dispatch') todayListScrollTop = current.taskListSurface.scrollTop;
      calendar?.hide();
      current.batchRouteUpdates(() => {
        current.setCalendarMode(false);
        current.setDateScope(null);
        previousSelectedTodoId = previousLevel === 'dispatch' ? current.presenter.selectedId : null;
        current.collapseInspector();
        host.workspaceLevel = 'dispatch';
        setWorkspacePage(content, 'inbox');
        current.setRoute('inbox');
      });
      current.taskListSurface.scrollTop = inboxListScrollTop;
      patchWorkspaceNavLevel(parent, null);
      context();
      options.onNavigate?.('dispatch');
  }
  if (inboxButton) {
    setIcon(inboxButton, 'inbox');
    inboxButton.addEventListener('click', () => isInbox() ? restoreInbox(false) : openInbox());
  }
  parent.dataset.swsIsolated = 'true'; parent.setAttribute('aria-label', runtime.isolationNotice ? t('tasks.isolated') : t('navigation.workspace'));
  mounted = mountTodoWorkspace(content, runtime, {
    ...options, inheritedShell: true, statisticsHeader,
    planner: {
      ...options.planner,
      queueCollapsed: settings.plannerQueueCollapsed,
      columnWidth: normalizePlannerColumnWidth(settings.plannerColumnWidth),
      readProjectDeadlines: options.readProjectDeadlines,
      get capacityByWeekday() { return settings.plannerCapacityByWeekday; },
      get capacityDays() { return settings.plannerCapacityDays; },
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      initialWeek: () => {
        if (plannerWeekStart) return plannerWeekStart;
        const now = (options.now ?? (() => new Date()))();
        return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
      },
      onRangeChange: (label, weekStart) => {
        plannerRangeLabel = label; plannerWeekStart = weekStart;
        if (host.workspaceLevel === 'week') context();
      },
      onSelectProjectDeadline: options.onSelectProjectDeadline ?? (deadline => openCalendarDate(deadline.date)),
      onOpenCalendarDate: handleAsyncAction(openCalendarDate),
      onOpenTodoDetail: id => { void openCanonicalTodoDetail(id); },
    },
    onOpenProject: id => {
      projectReturnToPlanner = host.workspaceLevel === 'week';
      void host.setWorkspaceLevel('projects').then(() => {
        if (options.onOpenProject) options.onOpenProject(id);
        else mounted?.focusProject(id);
      });
    },
    onProjection: todos => { calendar?.update(todos); options.onProjection?.(todos); context(); },
  });
  context();
  const current = mounted;
  return { ...current, headerHost: host, openInbox, openHabits() { if (!habitPage) toggleHabitPage(); },
    activeDestination() { return habitPage ? 'habits' as const : isInbox() ? 'inbox' as const : host.workspaceLevel; },
    applyCalendarDisplay(patch: CalendarDisplayPatch) {
      Object.assign(settings, patch);
      calendar?.applyDisplay(patch);
    },
    updateKeyEvents(date: string, titles: string[]) { calendar?.updateKeyEvents(date, titles); },
    async refreshDiarySources() {
    calendar?.dispose();
    calendar = undefined;
    if (host.workspaceLevel === 'calendar' && !habitPage) await host.setWorkspaceLevel('calendar');
  }, updateTypography(appearance: Partial<SmartHomepageSettings>) {
    const previousBackfill = settings.habitAllowBackfill;
    Object.assign(settings, appearance);
    if (previousBackfill !== settings.habitAllowBackfill) habitPage?.refresh();
    if (appearance.plannerCapacityByWeekday || appearance.plannerCapacityDays) current.refreshPlannerCapacity();
    if (appearance.plannerColumnWidth !== undefined)
      current.setPlannerColumnWidth(normalizePlannerColumnWidth(settings.plannerColumnWidth));
    if (appearance.quantityTodoIcon !== undefined)
      current.setQuantityTodoIcon(settings.quantityTodoIcon);
    applyRootAppearance(host, parent);
    applyWorkspaceTypography(parent, settings);
    const wordmark = parent.querySelector('.sws-app-wordmark');
    const kicker = wordmark?.querySelector<HTMLElement>('.sws-app-wordmark-eyebrow');
    const name = wordmark?.querySelector<HTMLElement>('.sws-app-wordmark-name');
    if (kicker) kicker.textContent = settings.headerKicker.trim() || t("navigation.workspace");
    if (name) name.textContent = [settings.titlePrimary, settings.titleSecondary]
      .map(value => value.trim()).filter(Boolean).join(' ') || 'Smart WorkSpace';
    const header = parent.querySelector<HTMLElement>('.smart-homepage-header');
    if (header) patchHeaderBranding(host, header);
  }, dispose() {
    disposed = true;
    if (historyReturnPending) pendingInboxHistoryReturn?.finish(true);
    if (inboxHistoryEntry) {
      inboxHistoryEntry = false;
      const originToken = inboxOriginToken;
      inboxOriginToken = null;
      void backOutOfInboxHistory(originToken);
    }
    win.removeEventListener('popstate', onPopState);
    parent.ownerDocument.removeEventListener('auxclick', onAuxClick, true);
    for (const token of inboxHistoryReturnTokens) retireInboxHistoryReturnToken(token);
    pendingInboxHistoryReturn = undefined;
    closeHabitPage(false); releaseFocusTotal(); win.clearInterval(focusDayTimer); calendar?.dispose(); current.dispose(); parent.replaceChildren();
  } };
}
