import { formatFocusDuration } from '../focus/duration';
import { uiDate, uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import type { Todo } from '../todo/model';
import { Notice, setIcon } from 'obsidian';
import { mountCanonicalProjectPanel, type ProjectCanonicalPanel } from './project-canonical-panel';
import type { TodoWorkspacePresenter } from './todo-workspace-presenter';
import type { CalendarProjectDeadline } from '../data/calendar-project-deadlines';
import type { PlannerCapacityByWeekday, PlannerColumnWidth } from '../settings/model';
import { mountPlannerWeekBoard } from './planner-week-board';
import type { ConfirmedTodoFocusState, FocusWorkspacePort } from '../focus/workspace-bridge';
import type { FocusSession } from '../focus/types';
import { createStatisticsReview } from './statistics-review';
import { openTodoCreateDialog, type TodoDialogHandle } from './todo-create-dialog';
import type { JourneyReadSources } from '../data/journey-read-sources';

type Route = 'today' | 'inbox' | 'calendar' | 'planner' | 'project' | 'statistics' | 'journey';
interface Options {
  today: () => string;
  preferenceKey: string;
  projects?: readonly { id: string; name: string; icon?: string; tone?: string }[];
  externalNavigation?: boolean;
  planner?: PlannerSources;
  onOpenProject?: (projectId: string) => void;
  /** Shared Inspector entry supplied by A; only canonical todoId crosses this boundary. */
  onOpenTodoDetail?: (todoId: string) => void;
  onFocusProject?: (projectId: string) => void;
  confirmedProjectFocusMinutes?: (projectId: string) => number | null;
  confirmedTodoFocus?: (todoId: string) => ConfirmedTodoFocusState;
  confirmedFocusSessions?: (todoId: string) => readonly FocusSession[] | null;
  journeySources?: JourneyReadSources;
  retryFocusHistory?: () => void;
  statisticsHeader?: HTMLElement;
  statisticsAppearance?: Partial<import('../settings/statistics-appearance').StatisticsAppearance>;
  writing?: import('../notes/writing-history').WritingPort;
  confirmedFocusHistory?: FocusWorkspacePort['confirmedHistory'];
  now?: () => Date;
  onRouteChange?: () => void;
  onToggle?: (rootId: string, targetId: string) => Promise<void>;
}
export interface PlannerSources {
  queueCollapsed?: boolean;
  columnWidth?: PlannerColumnWidth;
  saveQueueCollapsed?: (collapsed: boolean) => Promise<void>;
  onOpenTodoDetail?: (todoId: string) => void;
  readProjectDeadlines?: () => Promise<readonly CalendarProjectDeadline[]>;
  onSelectProjectDeadline?: (deadline: CalendarProjectDeadline) => void;
  onOpenCalendarDate?: (date: string) => void;
  capacityByWeekday?: PlannerCapacityByWeekday;
  capacityDays?: readonly (keyof PlannerCapacityByWeekday)[];
  timeZone?: string;
  /** Presentation-only range callback; header never owns Todo facts. */
  onRangeChange?: (label: string, weekStart: string) => void;
  initialWeek?: () => string;
}
/** Routes project the verified Query and pending Presenter intents.
 * Planner's mixed queue order is a local display preference. */
export function mountTodoRoutePanels(
  root: HTMLElement, main: HTMLElement, title: HTMLElement, ui: TodoWorkspacePresenter, options: Options,
): { update(todos: Todo[]): void; navigate(route: Route): void; refreshPlannerCapacity(): void; setPlannerColumnWidth(width: PlannerColumnWidth): void; openProject(id: string): void; focusProject(id: string): void; refreshFocusProjection(): void; refreshStatisticsAppearance(): void; dispose(): void } {
  const doc = root.ownerDocument;
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, host: HTMLElement, cls = '', text = ''): HTMLElementTagNameMap[K] => {
    const node = createDetachedEl(doc, tag); node.className = cls; node.textContent = text; host.append(node); return node;
  };
  const action = (host: HTMLElement, text: string, perform: () => void, label = text): HTMLButtonElement => {
    const node = element('button', host, '', text); node.type = 'button'; node.setAttribute('aria-label', label);
    node.addEventListener('click', perform); return node;
  };
  const nav = options.externalNavigation ? null : element('nav', root, 'sws-p3-routes');
  if (nav) { nav.setAttribute('aria-label', t('tasks.viewGroup')); root.insertBefore(nav, main.parentElement); }
  const panel = element('section', main, 'sws-p3-secondary'); panel.setAttribute('aria-label', t('tasks.viewCurrent'));
  const routes: { kind: Route; label: string; title: string }[] = [
    { kind: 'today', label: t('navigation.today'), title: t('navigation.today') },
    { kind: 'inbox', label: t('navigation.tasks'), title: t('navigation.tasks') },
    { kind: 'calendar', label: t('navigation.calendar'), title: t('navigation.calendar') },
    { kind: 'planner', label: t('navigation.planner'), title: t('navigation.planner') },
    { kind: 'project', label: t('navigation.projects'), title: t('navigation.projects') },
    { kind: 'statistics', label: t('navigation.statistics'), title: t('navigation.statistics') },
  ];
  let route: Route = 'today', anchor = options.today(), latest: Todo[] = [];
  let plannerBoard: ReturnType<typeof mountPlannerWeekBoard> | undefined;
  let plannerColumnWidth = options.planner?.columnWidth ?? 0;
  let createDialog: TodoDialogHandle | null = null;
  let projectView: { root: HTMLElement; cards: Map<string, { section: HTMLElement; title: HTMLElement; summary: HTMLElement; fill: HTMLElement; content: HTMLElement; focusButton: HTMLButtonElement | null; contentKey: string | null; completedOpen: boolean }> } | undefined;
  let canonicalProjectPanel: ProjectCanonicalPanel | null = null;
  let canonicalProjectRoot: HTMLElement | null = null;
  const tabs = new Map<Route, HTMLButtonElement>();
  if (nav) for (const item of routes) tabs.set(item.kind, action(nav, item.title, () => {
    route = item.kind;
    if (options.onRouteChange) { root.dataset.route = route; options.onRouteChange(); }
    else update(latest);
  }, item.label));
  const dateAt = (date: Date): string => date.toISOString().slice(0, 10);
  const dateAdd = (value: string, days: number): string => {
    const date = new Date(`${value}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + days); return dateAt(date);
  };
  const projectFor = (id: string) => options.projects?.find(project => project.id === id);
  const names = (id: string | null): string => id === null ? t('tasks.noProject') : projectFor(id)?.name ?? id;
  function focusProject(id: string): void {
    route = 'project'; update(latest); options.onRouteChange?.();
    doc.defaultView?.requestAnimationFrame(() => {
      const card = Array.from(panel.querySelectorAll<HTMLElement>('.sws-p3-project-card')).find(item => item.dataset.projectId === id);
      card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); card?.classList.add('is-target-project');
    });
  }
  function openProject(id: string): void {
    if (options.onOpenProject) options.onOpenProject(id); else focusProject(id);
  }
  const statistics = createStatisticsReview(panel, {
    now: options.now ?? (() => new Date()),
    history: options.confirmedFocusHistory ?? (() => ({ status: 'loading' })),
    openTask: options.planner?.onOpenTodoDetail ?? options.onOpenTodoDetail,
    toolbar: options.statisticsHeader,
    appearance: options.statisticsAppearance,
    writing: options.writing,
  });
  function projectBadge(host: HTMLElement, id: string, className = 'sws-p3-route-project'): HTMLButtonElement {
    const info = projectFor(id), badge = element('button', host, className);
    badge.type = 'button'; badge.dataset.projectId = id; badge.dataset.tone = info?.tone ?? 'violet';
    badge.setAttribute('aria-label', t('projects.open', { name: info?.name ?? id })); badge.title = info?.name ?? id;
    const glyph = element('span', badge, 'sws-r1-card-project-icon'); setIcon(glyph, info?.icon ?? 'folder-kanban');
    element('span', badge, 'sws-r1-card-project-name', info?.name ?? id);
    badge.addEventListener('click', event => { event.stopPropagation(); openProject(id); });
    return badge;
  }

  function taskRow(host: HTMLElement, todo: Todo): HTMLElement {
    const row = element('div', host, 'sws-p3-route-task'); row.dataset.todoId = todo.todoId;
    row.classList.toggle('is-complete', todo.completed);
    const mark = action(row, todo.completed ? '✓' : '○', () => { void options.onToggle?.(todo.todoId, todo.todoId).catch(() => {}); },
      t(todo.completed ? 'tasks.reopen' : 'tasks.complete', { task: todo.title }));
    mark.className = 'sws-p3-route-check';
    const open = action(row, todo.title, () => ui.select(todo.todoId), t('tasks.viewNamed', { task: todo.title }));
    open.className = 'sws-p3-route-open'; open.title = todo.title;
    if (todo.projectId) projectBadge(row, todo.projectId);
    return row;
  }
  function controls(text: string, back: () => void, forward: () => void): HTMLElement {
    const bar = element('div', panel, 'sws-p3-route-controls');
    action(bar, '‹', back, t('calendar.previousPeriod'));
    element('strong', bar, '', text);
    action(bar, '›', forward, t('calendar.nextPeriod'));
    return bar;
  }
  function calendar(todos: Todo[]): void {
    const month = new Date(`${anchor.slice(0, 7)}-01T00:00:00.000Z`);
    const shift = (by: number) => { month.setUTCMonth(month.getUTCMonth() + by); anchor = dateAt(month); update(latest); };
    controls(uiDate(month, { year: 'numeric', month: 'long', timeZone: 'UTC' }), () => shift(-1), () => shift(1));
    const grid = element('div', panel, 'sws-p3-calendar');
    for (let i = 0; i < 7; i++) element('div', grid, 'sws-p3-weekday',
      uiDate(new Date(Date.UTC(2026, 0, 5 + i)), { weekday: uiLanguage() === 'zh-CN' ? 'narrow' : 'short', timeZone: 'UTC' }));
    const firstWeekday = (month.getUTCDay() + 6) % 7;
    for (let index = 0; index < 42; index++) {
      const date = dateAdd(dateAt(month), index - firstWeekday);
      const day = element('div', grid, 'sws-p3-calendar-day'); day.dataset.date = date;
      day.tabIndex = 0;
      day.setAttribute('aria-label', t('tasks.createDateHint', { date }));
      day.classList.toggle('is-outside-month', date.slice(0, 7) !== anchor.slice(0, 7));
      day.classList.toggle('is-today', date === options.today());
      element('span', day, 'sws-p3-calendar-number', date.slice(8));
      for (const todo of todos.filter(item => item.scheduledDate === date)) taskRow(day, todo);
      const openCreate = () => {
        createDialog?.close();
        createDialog = openTodoCreateDialog({
          date, now: options.now, anchor: day, sharedReminderEditor: true,
          onSubmit: value => ui.createForDate(value.title, date, value.reminderAt).then(() => { createDialog = null; }),
        });
      };
      day.addEventListener('contextmenu', event => {
        if ((event.target as Element | null)?.closest('.sws-p3-route-task')) return;
        event.preventDefault(); openCreate();
      });
      day.addEventListener('keydown', event => {
        if ((event.target as Element | null)?.closest('.sws-p3-route-task')) return;
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault(); openCreate();
      });
    }
  }
  function planner(todos: Todo[]): void {
    if (!plannerBoard?.resume()) {
      panel.replaceChildren();
      plannerBoard = mountPlannerWeekBoard(panel, ui, {
        onToggle: options.onToggle,
        today: options.today, now: options.now, preferenceKey: options.preferenceKey, planner: options.planner, projects: options.projects, onOpenProject: openProject,
        ...((options.onOpenTodoDetail ?? options.planner?.onOpenTodoDetail)
          ? { onOpenTodoDetail: (todoId: string) => (options.onOpenTodoDetail ?? options.planner?.onOpenTodoDetail)?.(todoId) }
          : {}),
      });
    }
    plannerBoard.setColumnWidth(plannerColumnWidth);
    plannerBoard.update(todos);
  }
  function project(todos: Todo[]): void {
    // The isolated V1 canonical runtime owns every Project Todo fact and
    // transaction. Never run a parallel Project Markdown writer here.
    if (ui.runtime.projectPort) {
      if (!canonicalProjectPanel || !canonicalProjectRoot?.isConnected) {
        canonicalProjectPanel?.dispose();
        panel.replaceChildren();
        canonicalProjectRoot = element('div', panel, 'sws-p3-projects');
        canonicalProjectPanel = mountCanonicalProjectPanel(canonicalProjectRoot, ui,
          message => new Notice(t('tasks.projectActionError', { message }), 6000));
      }
      canonicalProjectPanel.update(todos, options.projects ?? []);
      return;
    }
    const durationText = (minutes: number) => minutes >= 60
      ? Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '')
      : minutes + 'min';
    if (!projectView || !projectView.root.isConnected) {
      panel.replaceChildren();
      const root = element('div', panel, 'sws-p3-projects');
      projectView = { root, cards: new Map() };
    }
    const view = projectView;
    const ids: Array<string | null> = [];
    for (const item of options.projects ?? []) if (!ids.includes(item.id)) ids.push(item.id);
    for (const todo of todos) if (todo.projectId !== null && !ids.includes(todo.projectId)) ids.push(todo.projectId);
    if (todos.some(todo => todo.projectId === null)) ids.push(null);
    if (!ids.length) {
      if (!view.root.firstElementChild) element('p', view.root, 'sws-p3-project-empty', t('tasks.noProjectsYet'));
      return;
    }
    const liveKeys = new Set<string>();
    ids.forEach((id, index) => {
      const key = id ?? '__unassigned_project__';
      liveKeys.add(key);
      let card = view.cards.get(key);
      if (!card) {
        const section = element('section', view.root, 'sws-p3-project-card');
        section.dataset.projectId = id ?? '';
        const header = element('header', section, 'sws-p3-project-header');
        const glyph = element('span', header, 'sws-p3-project-icon');
        const info = id === null ? undefined : projectFor(id);
        glyph.dataset.tone = info?.tone ?? 'violet'; setIcon(glyph, id === null ? 'folder' : info?.icon ?? 'folder-kanban');
        const identity = element('div', header, 'sws-p3-project-identity');
        const title = element('strong', identity, 'sws-p3-project-title', names(id));
        const summary = element('span', identity, 'sws-p3-project-summary');
        const focusButton = id !== null && options.onFocusProject
          ? action(header, '', () => options.onFocusProject?.(id), t('tasks.focusInProject', { name: names(id) }))
          : null;
        if (focusButton) {
          focusButton.classList.add('sws-p3-project-focus');
          setIcon(focusButton, 'play');
        }
        const progress = element('span', section, 'sws-p3-project-progress');
        const fill = element('span', progress, 'sws-p3-project-progress-fill');
        const content = element('div', section, 'sws-p3-project-task-list sws-p3-project-content');
        card = { section, title, summary, fill, content, focusButton, contentKey: null, completedOpen: false };
        view.cards.set(key, card);
      }
      const matching = todos.filter(todo => todo.projectId === id);
      const completed = matching.filter(todo => todo.completed);
      const active = matching.filter(todo => !todo.completed);
      const estimated = matching.reduce((sum, todo) => sum + (todo.estimatedMinutes ?? 0), 0);
      const unknown = matching.filter(todo => todo.estimatedMinutes === null).length;
      card.title.textContent = names(id);
      const confirmedFocusMinutes = id === null ? null : options.confirmedProjectFocusMinutes?.(id) ?? null;
      const focusSummary = confirmedFocusMinutes === null ? '' : ' · ' + t('notes.reviewFocus', { time: formatFocusDuration(confirmedFocusMinutes * 60) });
      card.summary.textContent = t('tasks.projectSummary', { active: active.length, done: completed.length, estimate: durationText(estimated) }) +
        (unknown ? ' · ' + t('tasks.unestimatedItems', { count: unknown }) : '') + focusSummary;
      if (card.focusButton) {
        card.focusButton.disabled = !options.onFocusProject;
        card.focusButton.title = t('tasks.focusInProject', { name: names(id) });
        card.focusButton.setAttribute('aria-label', card.focusButton.title);
      }
      card.fill.style.width = (matching.length ? completed.length / matching.length * 100 : 0) + '%';
      const contentKey = JSON.stringify(matching.map(todo => [
        todo.todoId, todo.title, todo.completed, todo.scheduledDate, todo.estimatedMinutes, todo.important
      ]));
      if (card.contentKey !== contentKey) {
        const previousDetails = card.content.querySelector('details');
        if (previousDetails) card.completedOpen = previousDetails.open;
        card.contentKey = contentKey;
        card.content.replaceChildren();
        const appendTask = (host: HTMLElement, todo: Todo) => {
          const row = taskRow(host, todo);
          row.classList.add('sws-p3-project-task');
          row.querySelector('.sws-p3-route-project')?.remove();
          if (todo.scheduledDate) element('span', row, 'sws-p3-project-task-date', todo.scheduledDate.slice(5));
          element('span', row, 'sws-p3-project-task-estimate',
            todo.estimatedMinutes === null ? t('planner.noEstimate') : durationText(todo.estimatedMinutes));
          if (todo.important) element('span', row, 'sws-p3-project-task-important', '★');
        };
        for (const todo of active) appendTask(card.content, todo);
        if (completed.length) {
          const details = element('details', card.content, 'sws-p3-project-completed');
          details.open = card.completedOpen;
          element('summary', details, '', t('tasks.completed') + ' (' + completed.length + ')');
          details.addEventListener('toggle', () => { card.completedOpen = details.open; });
          for (const todo of completed) appendTask(details, todo);
        }
        if (!matching.length) element('p', card.content, 'sws-p3-project-empty', t('tasks.noProjectTasks'));
      }
      const current = view.root.children[index] ?? null;
      if (current !== card.section) view.root.insertBefore(card.section, current);
    });
    for (const [key, card] of view.cards) if (!liveKeys.has(key)) {
      card.section.remove();
      view.cards.delete(key);
    }
  }
  function update(todos: Todo[]): void {
    latest = todos; root.dataset.route = route;
    if (route !== 'planner') plannerBoard?.cancelInteraction();
    if (route !== 'statistics') statistics.hide();
    if (route !== 'project' && canonicalProjectPanel) {
      canonicalProjectPanel.dispose(); canonicalProjectPanel = null; canonicalProjectRoot = null;
    }
    for (const item of routes) tabs.get(item.kind)?.setAttribute('aria-current', item.kind === route ? 'page' : 'false');
    title.textContent = routes.find(item => item.kind === route)!.title;
    panel.className = 'sws-p3-secondary';
    // The Today route has its own persistent cards. Never rebuild hidden
    // secondary route DOM on every optimistic/create/confirmation projection.
    panel.hidden = route === 'today' || route === 'inbox';
    if (panel.hidden) return;
    if (route === 'planner') { planner(todos); return; }
    if (route === 'project') { project(todos); return; }
    if (route === 'statistics') { statistics.update(todos); return; }
    panel.replaceChildren(); panel.removeAttribute('data-week-start');
    if (route === 'calendar') calendar(todos);
  }
  return {
    update,
    navigate(next: Route) { route = next; root.dataset.route = route; },
    refreshPlannerCapacity() { if (route === 'planner') plannerBoard?.update(latest); },
    refreshStatisticsAppearance() { if (route === 'statistics') statistics.refreshAppearance(); },
    setPlannerColumnWidth(width: PlannerColumnWidth) {
      plannerColumnWidth = width;
      if (route === 'planner') plannerBoard?.setColumnWidth(width);
    },
    openProject,
    focusProject,
    dispose() {
      statistics.hide(); createDialog?.close(); plannerBoard?.cancelInteraction(); },
    refreshFocusProjection() {
      statistics.refreshFocus();
      if (route !== 'project' || !projectView) return;
      const durationText = (minutes: number) => minutes >= 60
        ? Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '')
        : minutes + 'min';
      // Focus history changes only the confirmed-time suffix. Keep the existing
      // Project cards, task rows, scroll position and disclosure state intact.
      for (const [key, card] of projectView.cards) {
        const id = key === '__unassigned_project__' ? null : key;
        const matching = latest.filter(todo => todo.projectId === id);
        const completed = matching.filter(todo => todo.completed);
        const active = matching.filter(todo => !todo.completed);
        const estimated = matching.reduce((sum, todo) => sum + (todo.estimatedMinutes ?? 0), 0);
        const unknown = matching.filter(todo => todo.estimatedMinutes === null).length;
        const confirmed = id === null ? null : options.confirmedProjectFocusMinutes?.(id) ?? null;
        const focusSummary = confirmed === null ? '' : ' · ' + t('notes.reviewFocus', { time: formatFocusDuration(confirmed * 60) });
        card.summary.textContent = t('tasks.projectSummary', { active: active.length, done: completed.length, estimate: durationText(estimated) }) +
          (unknown ? ' · ' + t('tasks.unestimatedItems', { count: unknown }) : '') + focusSummary;
      }
    },
  };
}
