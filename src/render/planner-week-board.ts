import { editTaskTitle, isTitleTarget, registerTaskRename } from './task-title-editor';
import { createDetachedEl } from "../ui/create-detached-el";
import { bindDeferredWidth } from './deferred-width';
import { setIcon } from 'obsidian';
import type { Todo } from '../todo/model';
import type { TimeBlock } from '../todo/time-block';
import type { TodoArrangementPlacement } from '../todo/transactions';
import { planPlannerArrangement } from './planner-scheduling-guard';
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { dragScrollStep, queueDropPlan, queueInsertionIndex } from './queue-live-drag';
import { mountTodayProjectPicker } from './today-project-picker';
import type { TodoWorkspacePresenter } from './todo-workspace-presenter';
import type { PlannerSources } from './todo-workspace-routes';
import { openTodoCreateDialog, openTodoReminderDialog, type TodoDialogHandle } from './todo-create-dialog';
import type { PlannerColumnWidth } from '../settings/model';
import { plannerSummary } from './schedule-summary';
import { plannerStripStart, plannerVisibleDays } from './planner-layout';
import { t } from '../i18n/messages';
import { uiDate, uiLanguage } from '../i18n/language';

interface BoardOptions {
  onToggle?: (rootId: string, targetId: string) => Promise<void>;
  today: () => string;
  now?: () => Date;
  preferenceKey: string;
  planner?: PlannerSources;
  projects?: readonly { id: string; name: string; icon?: string; tone?: string }[];
  onOpenProject: (id: string) => void;
  /** Optional request notification; the shared picker and canonical write remain Planner-owned. */
  onChooseTodoDate?: (todoId: string, anchor: HTMLElement) => void;
}
interface DayColumn {
  host: HTMLElement;
  date: string;
  header: HTMLElement;
  heading: HTMLElement;
  dateLabel: HTMLElement;
  capacity: HTMLElement;
  active: HTMLElement;
  completed: HTMLDetailsElement;
  completedLabel: HTMLElement;
  completedList: HTMLElement;
  error: HTMLElement;
  signature: string;
  members: Todo[];
  rows: Map<string, { element: HTMLElement; signature: string; order: string }>;
}
interface RailGroup {
  details: HTMLDetailsElement;
  summary: HTMLElement;
  count: HTMLElement;
  list: HTMLElement;
  rows: Map<string, { element: HTMLElement; signature: string }>;
}
type CardMode = 'day' | 'rail';
interface DropTarget {
  date: string | null;
  list: HTMLElement | null;
  anchor: HTMLElement | null;
  before: boolean;
}
interface RailPlacement {
  todoId: string;
  anchorId?: string;
  before: boolean;
  commandId?: string;
  active: boolean;
}

/** SW-014 Planner: a future-first continuous board (today → forward) with a
 * left "unscheduled / reschedule" rail and real pointer dragging. Every Todo
 * fact is still projected from the single Presenter; no second data source. */
export function mountPlannerWeekBoard(host: HTMLElement, ui: TodoWorkspacePresenter, options: BoardOptions) {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, into: HTMLElement, cls = '', content = ''): HTMLElementTagNameMap[K] => {
    const item = createDetachedEl(doc, tag); item.className = cls; item.textContent = content; into.append(item); return item;
  };
  const button = (into: HTMLElement, label: string, fn: (event:MouseEvent) => void, glyph?: string, content = '') => {
    const item = node('button', into, '', content); item.type = 'button'; item.title = label;
    item.setAttribute('aria-label', label);
    if (glyph) {
      if (content) item.textContent = '';
      setIcon(item, glyph);
      if (content) node('span', item, '', content);
    }
    item.addEventListener('click', fn); return item;
  };
  const minutes = (value: number) => value >= 60
    ? Math.floor(value / 60) + 'h' + (value % 60 ? ' ' + value % 60 + 'm' : '')
    : value + 'min';
  const clock = (value: number) => value === 1440 ? '24:00'
    : String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
  const dateAdd = (date: string, days: number) => {
    const value = new Date(date + 'T00:00:00.000Z'); value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  };
  const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  const weekdayIndex = (date: string) => (new Date(date + 'T00:00:00.000Z').getUTCDay() + 6) % 7;
  const weekdays = ['planner.monday', 'planner.tuesday', 'planner.wednesday', 'planner.thursday', 'planner.friday', 'planner.saturday', 'planner.sunday'] as const;
  const weekdayKeys = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
  const today = () => options.today();
  const notBeforeToday = (date: string) => date < today() ? today() : date;
  const root = node('section', host, 'sws-p3-planner-week-board');
  root.dataset.plannerSubview = 'week-board';
  const toolbar = node('div', root, 'sws-p3-planner-toolbar');
  const range = node('span', toolbar, 'sws-p3-planner-range');
  button(toolbar, t('planner.today'), () => { closeCalendar(); goTo(today()); }, 'calendar-days').className = 'sws-p3-planner-current-week';
  const jump = button(toolbar, t('planner.chooseDate'), () => {
    if (!calendar.matches(':popover-open')) {
      calendarMonth = anchor.slice(0, 7);
      paintCalendar();
    }
  }, 'calendar-search');
  jump.className = 'sws-p3-planner-calendar-trigger';
  const calendar = node('div', toolbar, 'sws-p3-planner-calendar-popover');
  // The transformed header and folded tool tray both clip normal positioned children.
  calendar.popover = 'auto';
  calendar.setAttribute('role', 'group');
  calendar.setAttribute('aria-label', t('planner.chooseDate'));
  jump.popoverTargetElement = calendar;
  jump.setAttribute('aria-expanded', 'false');
  function positionCalendar(): void {
    const rect = jump.getBoundingClientRect();
    const width = doc.documentElement.clientWidth, height = doc.documentElement.clientHeight;
    const below = height - rect.bottom - 14, above = rect.top - 14;
    const up = below < 300 && above > below;
    calendar.style.left = Math.max(8, Math.min(rect.right - 244, width - 252)) + 'px';
    calendar.style.top = up ? 'auto' : rect.bottom + 6 + 'px';
    calendar.style.bottom = up ? height - rect.top + 6 + 'px' : 'auto';
    calendar.style.maxHeight = Math.max(0, up ? above : below) + 'px';
  }
  calendar.addEventListener('beforetoggle', event => {
    const opening = event.newState === 'open';
    jump.setAttribute('aria-expanded', String(opening));
    if (opening) positionCalendar();
  });
  function closeCalendar(): void {
    if (calendar.matches(':popover-open')) calendar.hidePopover();
  }
  toolbar.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !calendar.matches(':popover-open')) return;
    event.preventDefault();
    event.stopPropagation();
    closeCalendar();
    jump.focus();
  });
  let calendarMonth = today().slice(0, 7);
  function paintCalendar(refocus = 0): void {
    calendar.replaceChildren();
    const header = node('div', calendar, 'sws-p3-planner-calendar-head');
    const changeMonth = (months: number) => {
      const date = new Date(calendarMonth + '-01T00:00:00Z');
      date.setUTCMonth(date.getUTCMonth() + months);
      calendarMonth = date.toISOString().slice(0, 7);
      paintCalendar(months);
    };
    const previous = button(header, t('planner.previousMonth'), () => changeMonth(-1), 'chevron-left');
    node('span', header, 'sws-p3-planner-calendar-month', calendarMonth.replace('-', ' / '));
    const next = button(header, t('planner.nextMonth'), () => changeMonth(1), 'chevron-right');
    if (refocus) (refocus < 0 ? previous : next).focus({ preventScroll: true });
    const days = node('div', calendar, 'sws-p3-planner-calendar-grid');
    for (let weekday = 0; weekday < 7; weekday++) {
      const date = new Date(Date.UTC(2024, 0, 1 + weekday));
      node('span', days, 'is-weekday', uiDate(date, { weekday: uiLanguage() === 'zh-CN' ? 'narrow' : 'short', timeZone: 'UTC' }));
    }
    const first = new Date(calendarMonth + '-01T00:00:00Z');
    const offset = (first.getUTCDay() + 6) % 7;
    const size = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    for (let i = 0; i < offset; i++) node('span', days);
    for (let day = 1; day <= size; day++) {
      const date = calendarMonth + '-' + String(day).padStart(2, '0');
      const target = button(days, t('planner.jumpToDate', { date }), () => { closeCalendar(); goTo(date); jump.focus(); }, undefined, String(day));
      target.className = date === today() ? 'is-today' : '';
      if (date < today()) target.classList.add('is-past');
    }
  }
  const arrangementStatus = node('div', root, 'sws-p3-planner-arrangement-status');
  arrangementStatus.setAttribute('role', 'status');
  arrangementStatus.hidden = true;
  const arrangementList = node('ol', root, 'sws-p3-failure-list');
  arrangementList.setAttribute('aria-label', t('planner.arrangementLabel'));
  arrangementList.hidden = true;
  let arrangementSignature = '', arrangementNotice = '';
  function paintArrangementFeedback(): void {
    const arrangements = ui.arrangements;
    const failures = arrangements.filter(item => item.state !== 'pending').map(item => ({
      ...item,
      todo: ui.runtime.query.get(item.request.todoId),
      currentBlock: ui.runtime.query.timeBlock(item.request.todoId),
    }));
    const saving = arrangements.length - failures.length;
    const unresolved = failures.length ? t('planner.arrangementsPending', { count: failures.length }) : '';
    if (saving || unresolved) arrangementNotice = '';
    const status = saving ? t('planner.arrangementsSaving', { count: saving, pending: unresolved ? ` ${unresolved}` : '' }) : unresolved || arrangementNotice;
    if (arrangementStatus.textContent !== status) arrangementStatus.textContent = status;
    arrangementStatus.classList.toggle('is-saving', saving > 0 && !unresolved);
    arrangementStatus.hidden = !status;
    const signature = JSON.stringify(failures.map(({ commandId, state, error, todo, currentBlock }) =>
      [commandId, state, error, todo?.title, todo?.scheduledDate, currentBlock?.startMinute, currentBlock?.endMinute]));
    if (signature === arrangementSignature) return;
    arrangementSignature = signature;
    arrangementList.replaceChildren();
    arrangementList.hidden = failures.length === 0;
    const placement = (date: string | null, block: Pick<TimeBlock, 'startMinute' | 'endMinute'> | null) =>
      date ? date + (block ? ` ${clock(block.startMinute)}–${clock(block.endMinute)}` : t('planner.dateOnly')) : t('planner.unscheduled');
    for (const { commandId, state, request, error, todo, currentBlock } of failures) {
      const row = node('li', arrangementList);
      node('span', row, 'sws-p3-planner-recovery-title', todo?.title ?? t('planner.missingTask'));
      node('div', row, '', t('planner.currentTarget', { current: todo ? placement(todo.scheduledDate, currentBlock) : t('planner.noTask'), target: placement(request.date, request.block) }));
      const guidance = state === 'blocked' ? t('planner.blockedHelp')
        : state === 'review' ? t('planner.reviewHelp')
        : state === 'resume' ? t('planner.resumeHelp')
        : t('planner.retryHelp');
      node('div', row, '', guidance);
      node('div', row, 'sws-p3-planner-error', error.replace(/^Error: /, ''));
      const retryText = state === 'review' ? t('planner.confirmReschedule') : state === 'resume' ? t('planner.continueSchedule') : t('planner.retryConfirm');
      if (state !== 'blocked' && (state !== 'review' || todo)) {
        button(row, retryText, () => {
          arrangementNotice = '';
          const resumingRail = [...railPlacements].find(placement => placement.commandId === commandId);
          if (resumingRail) resumingRail.active = true;
          const save = state === 'review' ? ui.confirmArrangement(commandId) : ui.retry(commandId);
          if (resumingRail) {
            resumingRail.commandId = pendingRailCommand(request.todoId) ?? commandId;
          }
          void save.then(() => {
            if (resumingRail) finishRailPlacement(resumingRail, true);
          }).catch(reason => {
            if (resumingRail) finishRailPlacement(resumingRail, false);
            if (!ui.arrangements.some(item => item.commandId === commandId && item.state !== 'pending'))
              arrangementNotice = reason instanceof Error ? reason.message : String(reason);
            paintArrangementFeedback();
          });
        }, undefined, retryText);
      }
      if (state !== 'retry') button(row, t('planner.abandonSchedule'), () => {
        arrangementNotice = '';
        const placement = [...railPlacements].find(item => item.commandId === commandId);
        if (placement) railPlacements.delete(placement);
        ui.discard(commandId);
      }, undefined, t('planner.discardSchedule'));
    }
  }

  // A future-first layout: the rail on the left, the continuous date board on
  // the right. The rail projects two business entities without merging them.
  const layout = node('div', root, 'sws-p3-planner-layout');
  let measuredWidth = 0;
  function sizeBoard(width: number): void {
    if (!width || measuredWidth === width) return;
    measuredWidth = width;
    for (const element of [layout, toolbar])
      element.style.setProperty('--sws-planner-inline-unit', width / 100 + 'px');
    if (calendar.matches(':popover-open')) positionCalendar();
  }
  const boardSize = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (!width || width === measuredWidth) return;
    sizeBoard(width);
  });
  const rail = node('aside', layout, 'sws-p3-planner-rail');
  rail.setAttribute('aria-label', t('planner.queue'));
  const railHead = node('div', rail, 'sws-p3-planner-rail-head');
  railHead.title = t('planner.dragHint');
  rail.setAttribute('aria-description',t('planner.dragHint'));
  const railWidthKey = 'sws-planner-rail-width:' + options.preferenceKey;
  const railMinimum = 172;
  const railMaximum = () => Math.max(railMinimum, Math.min(560, Math.floor(layout.clientWidth * .46)));
  const railSplitter = node('div', rail, 'sws-p3-planner-rail-splitter');
  railSplitter.tabIndex = 0;
  railSplitter.setAttribute('role', 'separator');
  railSplitter.setAttribute('aria-orientation', 'vertical');
  railSplitter.setAttribute('aria-label', t('planner.resizeQueue'));
  railSplitter.setAttribute('aria-valuemin', String(railMinimum));
  railSplitter.setAttribute('aria-valuemax', '560');
  const setRailWidth = (value: number, persist = false) => {
    const width = Math.max(railMinimum, Math.min(560, Math.round(value)));
    layout.style.setProperty('--planner-rail-preferred-width', width + 'px');
    railSplitter.setAttribute('aria-valuenow', String(width));
    if (persist) try { (rail.ownerDocument.defaultView ?? win).localStorage.setItem(railWidthKey, String(width)); }
    catch { /* Layout preference is optional. */ }
  };
  try {
    const width = Number(win.localStorage.getItem(railWidthKey));
    if (Number.isFinite(width) && width >= railMinimum) setRailWidth(width);
  } catch { /* Layout preference is optional. */ }
  // The committed value also controls the fold animation. During a resize
  // only change the grid track, keeping inherited day/card styles stable.
  const clearRailPreview = () => layout.style.removeProperty('grid-template-columns');
  const cancelResize = bindDeferredWidth(railSplitter, {
    bounds: () => ({ width: rail.getBoundingClientRect().width, min: railMinimum, max: railMaximum() }),
    preview: width => { layout.style.gridTemplateColumns = width + 'px minmax(0, 1fr)'; },
    restore: clearRailPreview,
    commit: width => { clearRailPreview(); setRailWidth(width, true); },
    enabled: () => !drag && !foldAnimations.length && !railClosed,
  });
  const railCollapsedKey = `sws-planner-rail-collapsed:${options.preferenceKey}`;
  const saveRailCollapsed = (collapsed: boolean) => {
    if (options.planner?.saveQueueCollapsed) {
      collapse.disabled = pool.disabled = true;
      railError.textContent = '';
      void options.planner.saveQueueCollapsed(collapsed).then(() => {
        options.planner!.queueCollapsed = collapsed;
      }).catch(error => { applyRailCollapsed(!collapsed); railError.textContent = t('planner.saveLayoutError', { error: String(error) }); })
        .finally(() => { collapse.disabled = pool.disabled = false; });
      return;
    }
    try { win.localStorage.setItem(railCollapsedKey, collapsed ? 'true' : 'false'); } catch { /* Preferences are best-effort. */ }
  };
  const readRailCollapsed = () => {
    if (typeof options.planner?.queueCollapsed === 'boolean') return options.planner.queueCollapsed;
    try { return win.localStorage.getItem(railCollapsedKey) === 'true'; } catch { return false; }
  };
  const viewport = node('div', layout, 'sws-p3-planner-board-scroll');
  let foldAnimations: Animation[] = [];
  let railClosed = false;
  function settleFold() {
    foldAnimations.forEach(animation => animation.cancel());
    foldAnimations = [];
    layout.classList.remove('is-folding');
    viewport.style.removeProperty('width');
    viewport.style.removeProperty('height');
    layout.classList.toggle('is-rail-collapsed', railClosed);
    railSplitter.hidden = railClosed;
    rail.inert = railClosed;
  }
  const applyRailCollapsed = (collapsed: boolean, animate = true) => {
    cancelResize();
    const moving = animate && !win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Desktop keeps both surfaces mounted. CSS translates the original columns
    // without a synchronous measure of the task list on click.
    const before = moving && root.clientWidth < 456 ? viewport.getBoundingClientRect() : null;
    railClosed = collapsed;
    settleFold();
    if (before) {
      layout.classList.remove('is-rail-collapsed');
      const board = viewport.getBoundingClientRect();
      const dy = layout.getBoundingClientRect().top + layout.clientTop - board.top;
      layout.classList.add('is-folding');
      viewport.style.height = (board.height - dy) + 'px';
      const frames = [
        { transform: `translateY(${before.top - board.top}px)` },
        { transform: `translateY(${collapsed ? dy : 0}px)` },
      ];
      foldAnimations = [rail, viewport].map(element =>
        element.animate(frames, { duration: 180, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both' }));
      foldAnimations[1].onfinish = settleFold;
    }
    const label = collapsed ? t('planner.expandQueue') : t('planner.collapseQueue');
    pool.title = label;
    pool.setAttribute('aria-label', label);
    pool.setAttribute('aria-expanded', String(!collapsed));
    setIcon(poolIcon, collapsed ? 'panel-left-open' : 'panel-left-close');
    poolCount.textContent = collapsed ? railTotal.textContent : '';
  };
  const toggleRail = () => {
    detachDrag();
    const collapsed = !railClosed;
    applyRailCollapsed(collapsed);
    saveRailCollapsed(collapsed);
  };
  node('span', railHead, 'sws-p3-planner-rail-title', t('planner.inboxHeading'));
  const railTotal = node('span', railHead, 'sws-p3-planner-rail-total');
  const collapse = button(railHead, t('planner.collapseQueue'), () => { toggleRail(); pool.focus({preventScroll:true}); }, 'panel-left-close');
  collapse.className = 'sws-planner-head-action';
  const railBody = node('div', rail, 'sws-p3-planner-rail-body');
  sizeBoard(root.clientWidth);
  const railError = node('div', rail, 'sws-p3-planner-error');
  railError.setAttribute('role', 'status'); railError.setAttribute('aria-live', 'polite');
  const railEmpty = node('p', railBody, 'sws-p3-planner-rail-empty', t('planner.noUnscheduled'));
  function createRailGroup(kind: 'unscheduled' | 'overdue', title: string): RailGroup {
    const details = node('details', railBody, 'sws-p3-planner-rail-group' + (kind === 'overdue' ? ' sws-p3-planner-overdue-details' : ''));
    details.dataset.plannerPendingKind = kind;
    details.open = true;
    const summary = node('summary', details, 'sws-p3-planner-rail-group-head');
    node('span', summary, 'sws-p3-planner-rail-group-title', title);
    const count = node('span', summary, 'sws-p3-planner-rail-group-count', '0');
    const list = node('div', details, 'sws-p3-planner-rail-list');
    return { details, summary, count, list, rows: new Map() };
  }
  const railGroups = {
    overdue: createRailGroup('overdue', t('planner.overdue')),
    unscheduled: createRailGroup('unscheduled', t('planner.unscheduled')),
  };
  const railOrderKey = 'sws-planner-rail-order:' + options.preferenceKey;
  let railOrder: string[] = [];
  const railPlacements = new Set<RailPlacement>();
  try {
    const saved: unknown = JSON.parse(win.localStorage.getItem(railOrderKey) ?? '[]');
    if (Array.isArray(saved)) railOrder = saved.filter((id): id is string => typeof id === 'string');
  } catch { /* Optional Planner display order. */ }
  function rememberRailOrder(): void {
    try { win.localStorage.setItem(railOrderKey, JSON.stringify(railOrder)); }
    catch { /* The in-view order remains usable. */ }
  }
  function pendingRailCommand(todoId: string): string | undefined {
    return ui.arrangements.filter(item => item.state === 'pending' &&
      item.request.todoId === todoId && item.request.date === null).at(-1)?.commandId;
  }
  function activeRailPlacement(todoId: string): RailPlacement | undefined {
    return [...railPlacements].filter(placement => placement.active && placement.todoId === todoId).at(-1);
  }
  function placeRailId(ids: string[], todoId: string, placement: Pick<RailPlacement, 'anchorId' | 'before'>): string[] {
    const ordered = ids.filter(id => id !== todoId);
    const anchor = placement.anchorId ? ordered.indexOf(placement.anchorId) : -1;
    ordered.splice(anchor < 0 ? ordered.length : anchor + (placement.before ? 0 : 1), 0, todoId);
    return ordered;
  }
  function rememberRailPlacement(todoId: string, placement: Pick<RailPlacement, 'anchorId' | 'before'>): void {
    const visible = taskRows(railGroups.unscheduled.list).map(row => row.dataset.todoId!)
      .filter(id => !activeRailPlacement(id));
    const keep = new Set(visible);
    for (const pending of railPlacements) {
      if (pending.active && ui.runtime.query.get(pending.todoId)?.scheduledDate === null) keep.add(pending.todoId);
    }
    const known = [...new Set([...railOrder.filter(id => keep.has(id)), ...visible])];
    railOrder = placeRailId(known, todoId, placement);
    rememberRailOrder();
  }
  function finishRailPlacement(placement: RailPlacement, confirmed: boolean): void {
    if (!railPlacements.has(placement)) return;
    if (confirmed) {
      railPlacements.delete(placement);
      rememberRailPlacement(placement.todoId, placement);
    } else if (placement.commandId) placement.active = false;
    else railPlacements.delete(placement);
    paintRail(latest);
    reconcileDragRows();
  }
  function reorderRail(todoId: string, placement: Pick<RailPlacement, 'anchorId' | 'before'>): void {
    const ids = placeRailId(taskRows(railGroups.unscheduled.list).map(row => row.dataset.todoId!), todoId, placement);
    const provisional = new Map(ids.map(id => [id, activeRailPlacement(id)]));
    if (!provisional.get(todoId)) {
      const nextConfirmed = ids.slice(ids.indexOf(todoId) + 1).find(id => !provisional.get(id));
      rememberRailPlacement(todoId, { anchorId: nextConfirmed, before: true });
    }
    // Use the next confirmed neighbor for the temporary slots, so a move
    // next to a pending arrival can update the visible order immediately.
    let nextConfirmed: string | undefined;
    for (const id of [...ids].reverse()) {
      const pending = provisional.get(id);
      if (pending) Object.assign(pending, { anchorId: nextConfirmed, before: true });
      else nextConfirmed = id;
    }
    for (const pending of provisional.values()) if (pending) {
      railPlacements.delete(pending);
      railPlacements.add(pending);
    }
    paintRail(latest);
  }
  viewport.tabIndex = 0; viewport.setAttribute('aria-label', t('planner.calendarLabel'));
  const pages = node('div', root, 'sws-planner-pages');
  const pool = button(pages,t('planner.inboxHeading'),toggleRail);
  pool.className = 'sws-planner-pool';
  const poolIcon = node('span',pool);
  node('span',pool,'sws-planner-pool-label',t('planner.inboxHeading'));
  const poolCount = node('span',pool,'sws-planner-pool-count');
  applyRailCollapsed(readRailCollapsed(), false);
  let visibleDays = 1, stripStart = 0;
  const strip = node('div',pages,'sws-planner-strip');
  const markers = Array.from({length:7}, () => {
    const marker = button(strip,'',()=>{
      if (drag?.active || !marker.dataset.date) return;
      closeCalendar();
      goTo(marker.dataset.date);
    });
    return marker;
  });
  const arrows = node('div',pages,'sws-planner-arrows');
  function pageDates(direction: number) {
    if (drag?.active) return;
    closeCalendar();
    goTo(notBeforeToday(dateAdd(anchor, direction)));
  }
  const previousPage = button(arrows, t('planner.previousDates'), () => pageDates(-1), 'chevron-left');
  button(arrows, t('planner.nextDates'), () => pageDates(1), 'chevron-right');
  const dateColumns = node('div', viewport, 'sws-p3-planner-overview');
  let viewportWidth=0, preferredColumnWidth: PlannerColumnWidth = 0;
  function fitDays(width:number) {
    if (!width || !initialized || suspended || viewportWidth===width) return;
    // Resizing invalidates cached hit boxes, even without a window resize.
    if (drag?.active) detachDrag();
    viewportWidth=width;
    const count=plannerVisibleDays(width,preferredColumnWidth);
    if(count!==visibleDays){
      visibleDays=count;
      dateColumns.style.setProperty('--planner-visible-days',String(count));
      showAnchor(anchor);
    }
    if (anchor!==horizonStart) scrollToDate(anchor);
  }
  const daySize = new ResizeObserver(([entry])=>fitDays(entry.contentRect.width));
  const columns = new Map<string, DayColumn>();
  const dayErrors = new Map<string, string>();
  // Editor drafts are UI-only. TimeBlock facts always come from canonical Query.
  const horizonStep = 7;
  let anchor = notBeforeToday(options.planner?.initialWeek?.() ?? today());
  let horizonStart = today();
  let horizonLength = 28;
  let latest: Todo[] = [];
  let initialized = false, scrollQueued = false, railSignature = '';

  const horizonEnd = () => dateAdd(horizonStart, horizonLength - 1);
  const horizonDates = () => Array.from({ length: horizonLength }, (_, i) => dateAdd(horizonStart, i));
  const columnWidth = () => {
    const first = dateColumns.firstElementChild as HTMLElement | null;
    return first?.getBoundingClientRect().width || 300;
  };
  function ensureHorizon(date: string): void {
    if (date <= horizonEnd()) return;
    while (date > horizonEnd()) horizonLength += horizonStep;
    syncColumns();
    paintDays(latest);
  }
  function showAnchor(date: string): void {
    anchor = date;
    previousPage.disabled = date <= today();
    const first = dayDiff(horizonStart,date);
    stripStart = plannerStripStart(first,visibleDays,stripStart);
    markers.forEach((marker,i)=>{
      const offset=stripStart+i, value=dateAdd(horizonStart,offset);
      if(marker.dataset.date!==value){
        marker.dataset.date=value;
        marker.textContent=value.slice(-2);
        marker.title=value+' '+t(weekdays[weekdayIndex(value)]);
        marker.setAttribute('aria-label',marker.title);
        marker.classList.toggle('is-today',value===today());
      }
      marker.setAttribute('aria-pressed',String(offset>=first && offset<first+visibleDays));
    });
    const start = dateAdd(horizonStart,stripStart), finish = dateAdd(start, 6);
    const label = start.slice(5).replace('-', '/') + ' — ' + finish.slice(5).replace('-', '/');
    if (range.textContent !== label) range.textContent = label;
    range.title = start + ' — ' + finish;
    if (root.dataset.weekStart !== horizonStart) root.dataset.weekStart = horizonStart;
    if (root.dataset.anchorDate !== date) root.dataset.anchorDate = date;
    if (host.dataset.weekStart !== horizonStart) host.dataset.weekStart = horizonStart;
    if (host.dataset.anchorDate !== date) host.dataset.anchorDate = date;
    // The shared header is presentation only; do not repaint it inside a drag
    // frame. detachDrag() re-syncs the label once the gesture is over.
    if (!drag?.active) options.planner?.onRangeChange?.(label, date);
  }
  function scrollToDate(date: string): void {
    const index = Math.max(0, Math.min(horizonLength - 1, dayDiff(horizonStart, date)));
    viewport.scrollLeft = index * columnWidth();
  }
  function syncColumns(): void {
    const dates = horizonDates();
    for (const date of dates) if (!columns.has(date)) columns.set(date, createDay(date));
    for (const [date, day] of columns) if (date < horizonStart || date > horizonEnd()) {
      day.host.remove(); columns.delete(date);
    }
    // Inserting only new columns preserves focus and DOM identity in the
    // overlapping part of the window during a drag or an optimistic update.
    for (let i = dates.length - 1; i >= 0; i--) {
      const current = columns.get(dates[i])!.host;
      const next = i + 1 < dates.length ? columns.get(dates[i + 1])!.host : null;
      if (current.nextElementSibling !== next) dateColumns.insertBefore(current, next);
    }
  }
  function goTo(date: string): void {
    const target = notBeforeToday(date);
    ensureHorizon(dateAdd(target,6));
    showAnchor(target);
    scrollToDate(target);
  }
  interface ListGeometry { top: number; rows: HTMLElement[]; midpoints: number[]; gap: number }
  interface DragSession {
    document: Document;
    window: Window;
    todoId: string; source: HTMLElement; pointerId: number;
    startX: number; startY: number; x: number; y: number;
    offsetX: number; offsetY: number;
    active: boolean; ghost: HTMLElement | null;
    shifted: Map<HTMLElement, { original: string; delta: number }>;
    sourceList: HTMLElement;
    sourceDate: string | null;
    sourceRows: HTMLElement[];
    sourceMidpoints: number[];
    geometry: Map<HTMLElement, ListGeometry>;
    sourceCenterOffset: number;
    sourceHeight: number; sourceStep: number;
    target: DropTarget | null; markedTarget: DropTarget | null; frame: number;
    moved: boolean; rehit: boolean;
    boardRect: DOMRect; railRect: DOMRect; railToggleRect: DOMRect | null; startScrollLeft: number;
    columnLeft: number; columnPitch: number; boardScrollTop: number;
    scrollLeft: number; maxScrollLeft: number;
    boardEdge: number; boardEdgeSince: number; lastFrame: number;
    key: (event: KeyboardEvent) => void;
    move: (event: PointerEvent) => void; up: (event: PointerEvent) => void; cancel: () => void;
    pointerCanceled: (event: PointerEvent) => void; visibility: () => void;
  }
  let drag: DragSession | null = null;
  let pendingSwallow: { document: Document; listener: (event: MouseEvent) => void } | null = null;
  const releaseClickGuardOnPress = (event: PointerEvent) => {
    if (!drag?.active && event.isPrimary !== false) clearDragClickGuard();
  };
  function clearDragClickGuard(): void {
    if (!pendingSwallow) return;
    pendingSwallow.document.removeEventListener('click', pendingSwallow.listener, true);
    pendingSwallow.document.removeEventListener('pointerdown', releaseClickGuardOnPress, true);
    pendingSwallow = null;
  }
  function refreshDragHit(): boolean {
    const session = drag;
    if (!session?.active) return false;
    session.geometry.clear();
    session.rehit = true;
    if (!session.frame) session.frame = session.window.requestAnimationFrame(dragTick);
    return true;
  }
  function observeScroll(): void {
    if (!root.isConnected || !initialized || drag?.active) return;
    const index = Math.max(0, Math.min(horizonLength - 1, Math.round(viewport.scrollLeft / columnWidth())));
    const date = dateAdd(horizonStart, index);
    if (date !== anchor) showAnchor(date);
    if (!drag && index + visibleDays >= horizonLength - 1) {
      horizonLength += horizonStep;
      syncColumns(); paintDays(latest);
    }
  }
  let snapTimer = 0;
  function alignDaysAfterScroll() {
    // Chromium can emit scrollend for each individual wheel delta.
    win.clearTimeout(snapTimer);
    snapTimer = win.setTimeout(() => {
      if (!initialized || drag || suspended || !root.isConnected) return;
      const pitch = columnWidth(), offset = viewport.scrollLeft;
      const snapped = Math.round(offset / pitch) * pitch;
      if (Math.abs(offset - snapped) > 1) viewport.scrollLeft = snapped;
    }, 120);
  }
  viewport.addEventListener('scroll', () => {
    const session = drag;
    if (session?.active) {
      const top = viewport.scrollTop;
      session.scrollLeft = viewport.scrollLeft;
      if (top !== session.boardScrollTop) {
        session.boardScrollTop = top;
        refreshDragHit();
      } else if (!session.frame) {
        session.rehit = true;
        session.frame = session.window.requestAnimationFrame(dragTick);
      }
      return;
    }
    alignDaysAfterScroll();
    if (scrollQueued) return;
    scrollQueued = true;
    (viewport.ownerDocument.defaultView ?? win).requestAnimationFrame(() => { scrollQueued = false; observeScroll(); });
  }, { passive: true });
  railBody.addEventListener('scroll', refreshDragHit, { passive: true });

  /* ------------------------------------------------------------------ drag */
  const taskRows = (list: HTMLElement) => Array.from(list.children).filter((item): item is HTMLElement =>
    item.classList.contains('sws-p3-planner-task'));
  function listGeometry(session: DragSession, list: HTMLElement): ListGeometry {
    const cached = session.geometry.get(list);
    if (cached) return cached;
    const rows = list === session.sourceList ? session.sourceRows : taskRows(list);
    const geometry = { top: list.getBoundingClientRect().top, rows,
      midpoints: list === session.sourceList ? session.sourceMidpoints : rows.map(row => row.offsetTop + row.offsetHeight / 2),
      gap: Number.parseFloat(session.window.getComputedStyle(list).rowGap) || 0 };
    session.geometry.set(list, geometry);
    return geometry;
  }

  function dropAt(session: DragSession, element: Element | null, y: number): DropTarget | null {
    if (!element || !root.contains(element)) return null;
    const complete = session.source.classList.contains('is-complete');
    const date = element.closest<HTMLElement>('.sws-p3-planner-day-card')?.dataset.date ?? null;
    const day = date ? columns.get(date) : undefined;
    let list: HTMLElement | null;
    if (day) {
      list = complete && !day.completed.open ? null : complete ? day.completedList : day.active;
    } else if (rail.contains(element) || element === pool) {
      const group = railGroups.unscheduled;
      if (element.closest('.sws-p3-planner-overdue-details') && session.sourceList === railGroups.overdue.list) return null;
      list = complete || railClosed || element===pool || !group.details.open || group.details.hidden ? null : group.list;
    } else return null;
    if (!list) return { date, list, anchor: null, before: false };

    const geometry = listGeometry(session, list);
    const center = y + session.sourceCenterOffset - geometry.top;
    if (list === session.sourceList) {
      const from = session.sourceRows.indexOf(session.source);
      const to = queueInsertionIndex(center, session.sourceMidpoints, from);
      const plan = queueDropPlan(session.sourceRows, from, to);
      return { date, list, anchor: plan?.target ?? null, before: plan?.placement === 'before' };
    }
    const { rows, midpoints } = geometry;
    const next = rows[midpoints.findIndex(midpoint => center < midpoint)];
    return { date, list, anchor: next ?? rows.at(-1) ?? null, before: Boolean(next) };
  }

  function overRailToggle(session: DragSession, x: number, y: number): boolean {
    const box = session.railToggleRect;
    return box !== null && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
  }
  function dragElement(session: DragSession, x: number, y: number): Element | null {
    const { boardRect: board, railRect } = session;
    if (overRailToggle(session, x, y)) return pool;
    if (x >= board.left && x < board.right && y >= board.top && y < board.bottom && session.columnPitch > 0) {
      const index = Math.floor((x + session.scrollLeft - session.columnLeft) / session.columnPitch);
      return dateColumns.children.item(index);
    }
    return x >= railRect.left && x < railRect.right && y >= railRect.top && y < railRect.bottom
      ? session.document.elementFromPoint(x, y) : null;
  }

  // Shift only the rows around the insertion position.
  function previewReflow(session: DragSession, target: DropTarget | null): void {
    const list = target?.list;
    const from = session.sourceRows.indexOf(session.source);
    const desired = new Map<HTMLElement, number>();
    const foreignList = list && list !== session.sourceList ? list : null;
    if (target && list !== session.sourceList) {
      for (const row of session.sourceRows.slice(from + 1)) desired.set(row, -session.sourceStep);
    }
    if (foreignList && target) {
      const { rows, gap } = listGeometry(session, foreignList);
      const step = session.sourceHeight + (rows.length ? gap : 0);
      const at = target.anchor ? rows.indexOf(target.anchor) + (target.before ? 0 : 1) : rows.length;
      for (const row of rows.slice(at)) desired.set(row, step);
    } else if (target?.anchor && list === session.sourceList) {
      const at = session.sourceRows.indexOf(target.anchor) + (target.before ? 0 : 1);
      const first = at <= from ? at : from + 1;
      const last = at <= from ? from : at;
      for (const row of session.sourceRows.slice(first, last)) {
        desired.set(row, at <= from ? session.sourceStep : -session.sourceStep);
      }
    }
    for (const [row, state] of session.shifted) if (state.delta && !desired.has(row)) {
      row.style.transform = state.original;
      state.delta = 0;
    }
    for (const [row, delta] of desired) {
      const state = session.shifted.get(row);
      if (state?.delta === delta) continue;
      if (state) state.delta = delta;
      else {
        session.shifted.set(row, { original: row.style.transform, delta });
        row.classList.add('is-planner-reflow');
      }
      row.style.transform = 'translate3d(0,' + delta + 'px,0)';
    }
  }
  function dragTick(now: number): void {
    const session = drag;
    if (!session || !session.active) return;
    if (!root.isConnected || root.ownerDocument !== session.document) { detachDrag(); return; }
    const win = session.window;
    session.frame = 0;
    // The viewport and rail boxes are measured once per drag instead of on
    // every frame: repeated geometry reads force layout on a large board.
    const board = session.boardRect;
    let boardScrolled = false;
    let railScrolled = false;
    let edgeDirection = 0;
    if (session.x >= board.left && session.x <= board.right && session.y >= board.top && session.y <= board.bottom
        && !overRailToggle(session, session.x, session.y)) {
      const edge = Math.min(24, board.width / 5);
      edgeDirection = session.x < board.left + edge ? -1 : session.x > board.right - edge ? 1 : 0;
    }
    const elapsed = now - session.lastFrame;
    session.lastFrame = now;
    if (edgeDirection !== session.boardEdge) {
      session.boardEdge = edgeDirection;
      session.boardEdgeSince = now;
    }
    const waitingForEdge = edgeDirection !== 0 && now - session.boardEdgeSince < 110;
    if (edgeDirection && !waitingForEdge) {
      const next = Math.max(0, Math.min(session.maxScrollLeft, session.scrollLeft + dragScrollStep(edgeDirection * 22, elapsed)));
      boardScrolled = next !== session.scrollLeft;
      if (boardScrolled) {
        session.scrollLeft = next;
        viewport.scrollLeft = next;
      }
    }
    const railBox = session.railRect;
    if (session.x >= railBox.left && session.x <= railBox.right && session.y >= railBox.top && session.y <= railBox.bottom) {
      const edge = 40;
      const step = session.y < railBox.top + edge ? -16 : session.y > railBox.bottom - edge ? 16 : 0;
      if (step) {
        const before = railBody.scrollTop;
        railBody.scrollTop = before + dragScrollStep(step, elapsed);
        // The first animation timestamp can precede the pointer event.
        // Keep the edge active until a positive interval is available.
        railScrolled = elapsed <= 0 || railBody.scrollTop !== before;
      }
    }
    if (waitingForEdge || boardScrolled || railScrolled) session.frame = win.requestAnimationFrame(dragTick);
    const rehitRequested = session.rehit;
    const rehit = rehitRequested || railScrolled || boardScrolled;
    if (railScrolled) session.geometry.clear();
    const moved = session.moved;
    if (!moved && !rehit && session.markedTarget === session.target) return;
    session.moved = false;
    session.rehit = false;
    const next = dropAt(session, dragElement(session, session.x, session.y), session.y);
    if (moved && session.ghost) session.ghost.style.transform =
      `translate3d(${session.x - session.offsetX}px,${session.y - session.offsetY}px,0)`;
    const previous = session.target;
    const changed = next?.date !== previous?.date || next?.list !== previous?.list ||
      next?.anchor !== previous?.anchor || next?.before !== previous?.before;
    if (changed) session.target = next;
    // While dates are moving under the pointer, keep only the ghost visible.
    // Repaint the insertion marker once the viewport stops auto-scrolling.
    const marker = boardScrolled ? null : session.target;
    if (marker !== session.markedTarget) {
      markDrop(session.markedTarget, false);
      markDrop(marker, true);
      session.markedTarget = marker;
    }
    if (changed || rehitRequested || railScrolled) previewReflow(session, next);
  }
  function markDrop(target: DropTarget | null, active: boolean): void {
    if (!target) return;
    const column = target.date ? columns.get(target.date) : undefined;
    column?.header.classList.toggle('is-planner-drop-column', active);
    if (!target.list) column?.host.classList.toggle('is-planner-drop-date', active);
    if (!target.date && !target.list) pool.classList.toggle('is-planner-drop-rail', active);
    if (target.anchor) target.anchor.classList.toggle(target.before ? 'is-drop-before' : 'is-drop-after', active);
    else target.list?.classList.toggle('is-drop-at-start', active && !target.list.firstElementChild);
  }
  function detachDrag(): void {
    const session = drag;
    if (!session) return;
    drag = null;
    const { window: win, document: dragDocument } = session;
    win.removeEventListener('pointermove', session.move, true);
    win.removeEventListener('pointerup', session.up, true);
    win.removeEventListener('pointercancel', session.pointerCanceled, true);
    win.removeEventListener('blur', session.cancel);
    win.removeEventListener('resize', session.cancel);
    win.removeEventListener('pagehide', session.cancel);
    win.removeEventListener('keydown', session.key, true);
    dragDocument.removeEventListener('visibilitychange', session.visibility);
    root.removeEventListener('lostpointercapture', session.pointerCanceled);
    if (session.frame) win.cancelAnimationFrame(session.frame);
    try {
      if (root.hasPointerCapture(session.pointerId)) root.releasePointerCapture(session.pointerId);
    } catch { /* The pointer or owner document may already have gone away. */ }
    if (!session.active) return;
    session.ghost?.remove();
    root.classList.remove('is-planner-dragging');
    markDrop(session.markedTarget, false);
    for (const [row, state] of session.shifted) {
      row.classList.remove('is-planner-reflow');
      row.style.transform = state.original;
    }
    session.source.classList.remove('is-planner-drag-source');
    delete root.dataset.dragging;
    const ending = pendingSwallow;
    if (ending) win.setTimeout(() => {
      if (pendingSwallow === ending) clearDragClickGuard();
    }, 260);
    // A non-scrolling drag must not trigger an extra viewport geometry read
    // or header/date projection during the confirmation critical path.
    if (session.scrollLeft !== session.startScrollLeft && !suspended) {
      alignDaysAfterScroll();
      if (scrollQueued) return;
      scrollQueued = true;
      win.requestAnimationFrame(() => { scrollQueued = false; observeScroll(); });
    }
  }
  function activateDrag(session: DragSession): void {
    const { window: win, document: doc } = session;
    closeEditor();
    session.active = true;
    session.lastFrame = win.performance.now();
    const box = session.source.getBoundingClientRect();
    const boardBox = viewport.getBoundingClientRect();
    session.boardRect = new DOMRect(boardBox.left + viewport.clientLeft, boardBox.top + viewport.clientTop,
      viewport.clientWidth, viewport.clientHeight);
    session.railRect = rail.getBoundingClientRect();
    session.railToggleRect = pool.getBoundingClientRect();
    session.startScrollLeft = viewport.scrollLeft;
    session.scrollLeft = session.startScrollLeft;
    session.maxScrollLeft = viewport.scrollWidth - viewport.clientWidth;
    session.boardScrollTop = viewport.scrollTop;
    session.columnLeft = dateColumns.getBoundingClientRect().left + session.startScrollLeft;
    session.columnPitch = columnWidth();
    session.offsetX = Math.max(0, session.startX - box.left);
    session.offsetY = Math.max(0, session.startY - box.top);
    // Keep the card's markup and theme while escaping transformed ancestors.
    const ghost = createDetachedEl(doc, 'div');
    ghost.className = 'sws-p3-isolated sws-p3-planner-drag-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    const card = session.source.cloneNode(true) as HTMLElement;
    card.removeAttribute('data-todo-id');
    card.querySelector('.sws-p3-planner-context-menu')?.remove();
    card.querySelectorAll('details[open]').forEach(menu => menu.removeAttribute('open'));
    const style = win.getComputedStyle(session.source);
    const palette = win.getComputedStyle(root);
    for (const token of ['surface', 'surface-alt', 'text', 'muted', 'faint', 'accent']) {
      const property = '--sws-planner-' + token;
      ghost.style.setProperty(property, palette.getPropertyValue(property));
    }
    const title = session.source.querySelector<HTMLElement>('.sws-p3-planner-task-title');
    const metadata = session.source.querySelector<HTMLElement>('.sws-p3-planner-task-meta');
    if (title) ghost.style.setProperty('--planner-task-size', win.getComputedStyle(title).fontSize);
    if (metadata) ghost.style.setProperty('--planner-meta-size', win.getComputedStyle(metadata).fontSize);
    Object.assign(ghost.style, { width: box.width + 'px', height: box.height + 'px', font: style.font });
    Object.assign(card.style, {
      gridTemplateColumns: style.gridTemplateColumns, gap: style.gap,
      alignItems: style.alignItems, padding: style.padding, border: style.border,
    });
    ghost.append(card);
    ghost.style.transform = `translate3d(${box.left}px,${box.top}px,0)`;
    // Portal to body so transformed panel ancestors cannot offset viewport coordinates.
    doc.body.append(ghost);
    session.ghost = ghost;
    session.sourceRows = taskRows(session.sourceList);
    session.sourceMidpoints = session.sourceRows.map(row => row.offsetTop + row.offsetHeight / 2);
    session.sourceCenterOffset = box.top + box.height / 2 - session.startY;
    session.sourceHeight = session.source.offsetHeight;
    const gap = Number.parseFloat(win.getComputedStyle(session.sourceList).rowGap) || 0;
    session.sourceStep = session.sourceHeight + gap;
    session.source.classList.add('is-planner-drag-source');
    // Keep subsequent pointer events on the board while positioning rows from cached geometry.
    try { root.setPointerCapture(session.pointerId); } catch { /* Window listeners also handle synthetic or interrupted input. */ }
    root.classList.add('is-planner-dragging');
    root.dataset.dragging = session.todoId;
    // The pointerup that ends a drag must not also open the task Inspector.
    const listener = (event: MouseEvent) => {
      if (!event.detail) return;
      event.preventDefault(); event.stopPropagation();
      clearDragClickGuard();
    };
    pendingSwallow = { document: doc, listener };
    doc.addEventListener('click', listener, true);
    doc.addEventListener('pointerdown', releaseClickGuardOnPress, true);
    if (!session.frame) session.frame = win.requestAnimationFrame(dragTick);
  }
  function attachCardDrag(row: HTMLElement, todoId: string): void {
    row.addEventListener('pointerdown', event => {
      const dragDocument = row.ownerDocument, win = dragDocument.defaultView;
      if (!win) return;
      if (drag && drag.document !== dragDocument) detachDrag();
      if (event.button !== 0 || event.isPrimary === false || drag) return;
      const sourceList = row.parentElement;
      const task = latest.find(todo => todo.todoId === todoId);
      if (!sourceList || !task) return;
      const sourceDate = task.scheduledDate;
      const origin = event.target as HTMLElement;
      const control = origin.closest('button,input,textarea,select,form,summary,a,[contenteditable="true"]');
      if (control && !control.matches('.sws-p3-planner-task-title')) return;
      clearDragClickGuard();
      const session: DragSession = {
        document: dragDocument, window: win,
        todoId, source: row, pointerId: event.pointerId,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        offsetX: 0, offsetY: 0, active: false, ghost: null,
        shifted: new Map(), sourceList, sourceDate,
        sourceRows: [], sourceMidpoints: [], geometry: new Map(), sourceCenterOffset: 0, sourceHeight: 0, sourceStep: 0,
        target: null, markedTarget: null, frame: 0,
        moved: false, rehit: false,
        boardRect: new DOMRect(), railRect: new DOMRect(), railToggleRect: null, startScrollLeft: 0,
        columnLeft: 0, columnPitch: 0, boardScrollTop: 0, scrollLeft: 0, maxScrollLeft: 0,
        boardEdge: 0, boardEdgeSince: 0, lastFrame: 0,
        key: (keyEvent: KeyboardEvent) => {
          if (keyEvent.key !== 'Escape') return;
          keyEvent.preventDefault(); keyEvent.stopPropagation();
          detachDrag();
        },
        move: (moveEvent: PointerEvent) => {
          if (moveEvent.pointerId !== session.pointerId) return;
          if (moveEvent.buttons === 0 || root.ownerDocument !== dragDocument) { detachDrag(); return; }
          session.x = moveEvent.clientX; session.y = moveEvent.clientY;
          session.moved = true;
          if (!session.active) {
            if (Math.abs(session.x - session.startX) + Math.abs(session.y - session.startY) < 5) return;
            activateDrag(session);
          }
          // Coalesce pointer moves into at most one style/hit-test frame.
          if (session.active && !session.frame) session.frame = win.requestAnimationFrame(dragTick);
        },
        up: (upEvent: PointerEvent) => {
          if (upEvent.pointerId !== session.pointerId) return;
          const dropped = session.active && root.ownerDocument === dragDocument
            ? dropAt(session, dragElement(session, upEvent.clientX, upEvent.clientY), upEvent.clientY)
            : null;
          detachDrag();
          if (dropped) void applyDrop(session, dropped).catch(() => {});
        },
        cancel: () => detachDrag(),
        pointerCanceled: event => { if (event.pointerId === session.pointerId) detachDrag(); },
        visibility: () => { if (dragDocument.hidden) detachDrag(); },
      };
      drag = session;
      win.addEventListener('pointermove', session.move, true);
      win.addEventListener('pointerup', session.up, true);
      win.addEventListener('pointercancel', session.pointerCanceled, true);
      // Only window-level blur cancels. Capturing blur also receives ordinary
      // focus transitions inside task cards, prematurely aborting drags.
      win.addEventListener('blur', session.cancel);
      win.addEventListener('resize', session.cancel);
      win.addEventListener('pagehide', session.cancel);
      win.addEventListener('keydown', session.key, true);
      dragDocument.addEventListener('visibilitychange', session.visibility);
      root.addEventListener('lostpointercapture', session.pointerCanceled);
    });
  }
  async function applyDrop(session: DragSession, target: DropTarget): Promise<void> {
    const { todoId, sourceDate } = session;
    const moving = latest.find(todo => todo.todoId === todoId);
    if (!moving || moving.scheduledDate !== sourceDate) return;
    const anchorId = target.anchor?.dataset.todoId;
    if (target.date === null) {
      const placement = { anchorId, before: target.before };
      if (sourceDate === null) {
        if (anchorId) reorderRail(todoId, placement);
      } else {
        const provisional: RailPlacement | null = moving.completed ? null : { todoId, ...placement, active: true };
        if (provisional) railPlacements.add(provisional);
        try {
          const predecessor = provisional ? pendingRailCommand(todoId) : undefined;
          const save = schedule(todoId, null, railError);
          const queued = provisional ? pendingRailCommand(todoId) : undefined;
          if (provisional && queued !== predecessor) provisional.commandId = queued;
          await save;
          if (provisional) finishRailPlacement(provisional, true);
        } catch (error) {
          if (provisional) finishRailPlacement(provisional, false);
          throw error;
        }
      }
      return;
    }
    const date = target.date;
    const day = columns.get(date);
    if (sourceDate === date) {
      if (!day || !anchorId) return;
      const ids = day.members.map(item => item.todoId).filter(id => id !== todoId);
      const index = ids.indexOf(anchorId);
      if (index < 0) return;
      ids.splice(index + (target.before ? 0 : 1), 0, todoId);
      try { await ui.send({ kind: 'reorder', date, ids }); }
      catch (error) {
        day.signature = '';
        paintDays(ui.tasks());
        saveError(error, day.error, t('planner.sortFailed'));
      }
      return;
    }
    const placement = anchorId ? { anchorId, side: target.before ? 'before' : 'after' } as const : undefined;
    await schedule(todoId, date, day?.error ?? railError, placement);
  }
  /* --------------------------------------------------------------- editing */
  function saveError(error: unknown, target: HTMLElement, prefix = t('planner.saveFailed')): void {
    const message = prefix + '：' + (error instanceof Error ? error.message : String(error));
    target.textContent = message;
    const date = target.closest<HTMLElement>('.sws-p3-planner-day-card')?.dataset.date;
    if (date) {
      dayErrors.set(date, message);
      const live = columns.get(date);
      if (live && live.error !== target) live.error.textContent = message;
    }
  }
  let taskDatePicker: SharedDatePickerHandle | null = null;
  function chooseTodoDate(todoId: string, anchor: HTMLElement, feedback: HTMLElement): void {
    options.onChooseTodoDate?.(todoId, anchor);
    taskDatePicker?.dispose();
    const currentDate = latest.find(todo => todo.todoId === todoId)?.scheduledDate ?? null;
    taskDatePicker = openSharedDatePicker({
      anchor, currentDate,
      onConfirm: date => {
        taskDatePicker = null;
        if (!root.isConnected) return;
        void schedule(todoId, date, feedback).catch(() => {});
      },
    });
  }
  async function schedule(todoId: string, date: string | null, feedback: HTMLElement, placement?: TodoArrangementPlacement): Promise<void> {
    feedback.textContent = '';
    const feedbackDate = feedback.closest<HTMLElement>('.sws-p3-planner-day-card')?.dataset.date;
    if (feedbackDate) dayErrors.delete(feedbackDate);
    let submitted = false;
    try {
      if (ui.failures.some(item => 'todoId' in item.command.request && item.command.request.todoId === todoId))
        throw Error(t('planner.pendingWriteError'));
      const task = latest.find(todo => todo.todoId === todoId);
      if (!task || task.deleted) throw Error(t('planner.taskMissingError'));
      const original = ui.timeBlockFor(todoId);
      const intent = planPlannerArrangement(task, original, date, null, () => new Date().toISOString(), placement);
      if (intent.kind === 'blocked') throw Error(intent.reason);
      if (intent.kind === 'noop') return;
      arrangementNotice = '';
      const writing = ui.send(intent.request);
      submitted = true;
      await writing;
      arrangementNotice = '';
    } catch (error) {
      if (!submitted) saveError(error, feedback, t('planner.scheduleError'));
      throw error;
    } finally {
      paintArrangementFeedback();
    }
  }
  /* ----------------------------------------------------------------- cards */
  // Only the active card mounts a shared picker: hundreds of idle cards do
  // not need document listeners, portals, or duplicate estimate styles.
  let activeEditor: { host: HTMLElement; dispose(): void } | null = null;
  let todoDialog: TodoDialogHandle | null = null;
  function closeEditor(): void {
    const previous = activeEditor; activeEditor = null; previous?.dispose();
  }
  function editTitle(row: HTMLElement, todoId: string, title: HTMLElement, feedback: HTMLElement, event?: MouseEvent): void {
    if (drag?.active || !latest.some(todo => todo.todoId === todoId)) return;
    closeEditor();
    activeEditor=editTaskTitle({row,button:title,title,event,finish(value) {
      activeEditor=null;
      if (value) void ui.send({kind:'patch',todoId,patch:{title:value}}).catch(error=>saveError(error,feedback));
    }});
  }
  function editProject(todoId: string, trigger: HTMLElement, feedback: HTMLElement): void {
    closeEditor();
    const current = latest.find(todo => todo.todoId === todoId);
    if (!current) return;
    const host = createDetachedEl(trigger.ownerDocument, 'span'); host.className = 'sws-p3-planner-inline-picker';
    const fromMenu = trigger === trigger.closest('.sws-p3-planner-task');
    if (fromMenu) trigger.append(host);
    else { trigger.after(host); trigger.hidden = true; }
    const commit = (patch: { projectId: string | null }) => {
      closeEditor();
      void ui.send({ kind: 'patch', todoId, patch }).catch(error => saveError(error, feedback));
    };
    const onDismiss = () => {
      const restoreFocus = fromMenu || host.contains(host.ownerDocument.activeElement);
      closeEditor();
      if (restoreFocus) trigger.focus({ preventScroll: true });
    };
    const picker = mountTodayProjectPicker(host, { projects: options.projects ?? [], value: current.projectId, compact: true,
        onChange: projectId => commit({ projectId }), onDismiss });
    activeEditor = { host, dispose() { picker.dispose(); host.remove(); if (!fromMenu) trigger.hidden = false; } };
    picker.open();
  }
  function createTaskCard(todo: Todo, date: string | null, mode: CardMode): HTMLElement {
    const feedback = date ? columns.get(date)?.error ?? railError : railError;
    const row = createDetachedEl(doc, 'div');
    row.className = 'sws-p3-planner-task';
    row.dataset.todoId = todo.todoId; row.classList.toggle('is-complete', todo.completed);
    row.dataset.plannerCard = mode;
    row.tabIndex = 0;
    if (mode === 'rail') row.dataset.plannerPendingKind = todo.scheduledDate === null ? 'unscheduled' : 'overdue';
    attachCardDrag(row, todo.todoId);
    const check = button(row, t(todo.completed ? 'tasks.reopen' : 'tasks.complete', { task: todo.title }), () => {
      void (options.onToggle ? options.onToggle(todo.todoId, todo.todoId) : ui.toggle(todo.todoId, todo.todoId)).catch(error => saveError(error, feedback));
    }, todo.completed ? 'check-square' : 'square');
    check.className = 'sws-p3-planner-task-check'; check.setAttribute('aria-pressed', String(todo.completed));
    const content = node('div', row, 'sws-p3-planner-task-content');
    const title = button(content, t('planner.editTitleAction', { title: todo.title }),
      event => { if (!event.detail) editTitle(row,todo.todoId,title,feedback); }, undefined, todo.title);
    const rename = () => editTitle(row, todo.todoId, title, feedback);
    registerTaskRename(row, rename);
    registerTaskRename(title, rename);
    row.addEventListener('dblclick',event=>{
      if (!isTitleTarget(event,title)) return;
      event.stopPropagation();
      editTitle(row,todo.todoId,title,feedback,event);
    });
    title.className = 'sws-p3-planner-task-title';
    if (todo.projectId) {
      const sub = node('div', content, 'sws-p3-planner-task-sub');
      const project = options.projects?.find(item => item.id === todo.projectId);
      const badge = button(sub, t('planner.project'), () => editProject(todo.todoId, badge, feedback), project?.icon ?? 'folder-kanban',
        project?.name ?? todo.projectId);
      badge.className = 'sws-p3-planner-project'; badge.dataset.tone = project?.tone ?? 'violet';
    }
    const meta = node('div', row, 'sws-p3-planner-task-meta');
    const estimate = node('input', meta, 'sws-p3-planner-estimate-action');
    estimate.type = 'text';
    estimate.inputMode = 'numeric';
    estimate.placeholder = ' ';
    const clockIcon=node('span',meta,'sws-planner-estimate-icon');
    clockIcon.setAttribute('aria-hidden','true');
    setIcon(clockIcon,'clock-3');
    estimate.title = t('planner.estimatePlaceholder');
    estimate.setAttribute('aria-label', t('planner.estimateAria') + todo.title);
    const display = todo.estimatedMinutes === null ? '' : minutes(todo.estimatedMinutes);
    estimate.value = display;
    estimate.addEventListener('focus', () => {
      closeEditor();
      // Keep the click target in place when the formatted duration switches to digits.
      estimate.style.minInlineSize = win.getComputedStyle(estimate).inlineSize;
      estimate.value = todo.estimatedMinutes?.toString() ?? '';
      estimate.select();
      activeEditor = { host: estimate, dispose() {
        estimate.setCustomValidity('');
        estimate.style.removeProperty('min-inline-size');
        estimate.value = display;
      } };
    });
    const validMinutes = () => {
      const draft = estimate.value.trim();
      return !draft || (/^\d+$/.test(draft) && Number(draft) >= 1 && Number(draft) <= 10080);
    };
      const invalidMessage = t('planner.invalidEstimate');
    estimate.addEventListener('input', () => {
      estimate.style.removeProperty('min-inline-size');
      estimate.setCustomValidity('');
    });
    estimate.addEventListener('keydown', event => {
      if (event.isComposing || event.key === 'Process') return;
      if (event.key !== 'Escape' && event.key !== 'Enter') return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Enter' && !validMinutes()) {
        estimate.setCustomValidity(invalidMessage);
        estimate.reportValidity();
        return;
      }
      if (event.key === 'Escape') closeEditor();
      row.focus({ preventScroll: true });
    });
    estimate.addEventListener('blur', () => {
      if (activeEditor?.host !== estimate) return;
      const valid = validMinutes();
      const value = estimate.value.trim() ? Number(estimate.value) : null;
      closeEditor();
      if (!valid) { saveError(Error(invalidMessage), feedback); return; }
      if (value !== todo.estimatedMinutes)
        void ui.send({ kind: 'patch', todoId: todo.todoId, patch: { estimatedMinutes: value } })
          .catch(error => saveError(error, feedback));
    });
    // One contextual menu is created only when requested, instead of two
    // buttons per task during the 208-task cold projection and every update.
    // A's shared date picker is now the single month/day UI; this card only
    // forwards the selected value into its existing canonical schedule().
    let context: HTMLElement | null = null;
    const closeMenu = () => { if (context) { if (context.matches(':popover-open')) context.hidePopover(); context.hidden = true; } };
    const readConfirmed = () => ui.runtime.query.get(todo.todoId);
    const openContext = () => {
      const current = ui.tasks().find(item => item.todoId === todo.todoId);
      if (!current) return;
      root.querySelectorAll<HTMLElement>('.sws-p3-planner-context-menu').forEach(menu => { if (menu.matches(':popover-open')) menu.hidePopover(); menu.hidden = true; });
      if (!context) {
        context = node('div', row, 'sws-p3-planner-context-menu');
        context.hidden = true;
        context.setAttribute('role', 'menu');
        context.setAttribute('popover', 'manual');
      }
      const menu = context;
      menu.replaceChildren();
      const action = (label: string, fn: () => void) => {
        const item = button(menu, label, () => { closeMenu(); fn(); }, undefined, label);
        item.setAttribute('role', 'menuitem');
      };
      action(t('planner.scheduleToday'), () => { void schedule(todo.todoId, today(), feedback).catch(() => {}); });
      action(t('planner.chooseDate'), () => chooseTodoDate(todo.todoId, row, feedback));
      action(t('planner.cancelSchedule'), () => { void schedule(todo.todoId, null, feedback).catch(() => {}); });
      if (!current.projectId) action(t('planner.setProject'), () => editProject(todo.todoId, row, feedback));
      action(current.estimatedMinutes === null ? t('planner.setEstimate') : t('planner.changeEstimate'), () => estimate.focus({ preventScroll: true }));
      const confirmed = readConfirmed();
      if (confirmed) action(confirmed.reminderAt ? t('planner.changeReminder') : t('planner.setReminder'), () => {
        const latest = readConfirmed();
        if (!latest) return;
        todoDialog?.close();
        todoDialog = openTodoReminderDialog({
          title: latest.title, scheduledDate: latest.scheduledDate, reminderAt: latest.reminderAt,
          now: options.now, anchor: row,
          onSubmit: reminderAt => ui.send({ kind: 'patch', todoId: todo.todoId, patch: { reminderAt } })
            .then(() => { todoDialog = null; }),
        });
      });
      const { projectId } = current;
      if (projectId && options.onOpenProject) action(t('planner.openProject'), () => options.onOpenProject?.(projectId));
      context.hidden = false;
      const rowRect = row.getBoundingClientRect();
      context.showPopover();
      const { width, height } = context.getBoundingClientRect();
      const view = row.ownerDocument.defaultView ?? win;
      context.style.left = Math.max(8, Math.min(rowRect.left + 14, view.innerWidth - width - 8)) + 'px';
      context.style.top = Math.max(8, Math.min(view.innerHeight - height - 8,
        rowRect.bottom + height + 8 <= view.innerHeight ? rowRect.bottom - 2 : rowRect.top - height + 2)) + 'px';
      context.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    };
    row.addEventListener('contextmenu', event => { event.preventDefault(); if (!drag) openContext(); });
    row.addEventListener('focusout', event => {
      if (context && !context.contains(event.relatedTarget as Node | null)) closeMenu();
    });
    row.addEventListener('keydown', event => {
      if (context && !context.hidden && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const items = Array.from(context.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).filter(item => !item.disabled);
        if (items.length) {
          const index = items.indexOf(row.ownerDocument.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
            (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          event.preventDefault(); event.stopPropagation();
          items[next].focus({ preventScroll: true });
        }
      } else if (event.key === 'Escape' && context && !context.hidden) {
        event.preventDefault(); closeMenu(); row.focus();
      } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault(); openContext();
      }
    });
    // The card is detached until its container inserts it; this keeps the
    // reconcile paths of the day columns and the rail identical.
    return row;
  }

  function createDay(date: string): DayColumn {
    const section = node('section', dateColumns, 'sws-p3-planner-day-card');
    const index = weekdayIndex(date);
    section.dataset.date = date; section.classList.toggle('is-today', date === today()); section.tabIndex = 0;
    section.setAttribute('aria-label', t(weekdays[index]) + ' ' + date + ' · ' + t('tasks.newDay'));
    const head = node('header', section, 'sws-p3-planner-day-head');
    const line = node('div', head, 'sws-p3-planner-day-line');
    const heading = node('span', line, 'sws-p3-planner-day-title', t(weekdays[index]));
    const dateLabel = node('span', line, 'sws-p3-planner-day-date', date.slice(5).replace('-', '/'));
    const capacity = node('span', head, 'sws-p3-planner-day-capacity');
    const dateDrop = node('div', section, 'sws-p3-planner-drop-zone sws-p3-planner-date-zone', t('planner.dropDay'));
    dateDrop.setAttribute('aria-label', t('planner.dropDate') + date);
    const active = node('div', section, 'sws-p3-planner-task-list');
    const completed = node('details', section, 'sws-p3-planner-completed');
    const completedLabel = node('summary', completed, '', t('tasks.completed') + ' (0)');
    const completedList = node('div', completed, 'sws-p3-planner-completed-list');
    const error = node('div', section, 'sws-p3-planner-error');
    error.setAttribute('role', 'status'); error.setAttribute('aria-live', 'polite');
    error.textContent = dayErrors.get(date) ?? '';
    const state: DayColumn = { host: section, date, header: head, heading, dateLabel, capacity, active,
      completed, completedLabel, completedList, error, signature: '', members: [], rows: new Map() };
    const openCreate = () => {
      todoDialog?.close();
      todoDialog = openTodoCreateDialog({
        date, now: options.now, anchor: section,
        onSubmit: value => ui.createForDate(value.title, date, value.reminderAt).then(() => { todoDialog = null; }),
      });
    };
    button(line,t('tasks.newDay')+' · '+date,openCreate,'plus').className='sws-planner-head-action';
    section.addEventListener('contextmenu', event => {
      if ((event.target as Element | null)?.closest('.sws-p3-planner-task')) return;
      event.preventDefault(); openCreate();
    });
    section.addEventListener('keydown', event => {
      if ((event.target as Element | null)?.closest('.sws-p3-planner-task')) return;
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault(); openCreate();
    });
    return state;
  }

  function paintDays(todos: Todo[]): boolean {
    const byDate = new Map<string, Todo[]>();
    for (const todo of todos) if (todo.scheduledDate) {
      let daily = byDate.get(todo.scheduledDate);
      if (!daily) { daily = []; byDate.set(todo.scheduledDate, daily); }
      daily.push(todo);
    }
    let changed = false;
    for (const date of horizonDates()) {
      const day = columns.get(date); if (!day) continue;
      const index = weekdayIndex(date);
      const daily = byDate.get(date) ?? [];
      day.members = daily;
      const weekday = weekdayKeys[index];
      const capacity = options.planner?.capacityDays?.includes(weekday)
        ? options.planner?.capacityByWeekday?.[weekday] : undefined;
      const rowKeys = new Map(daily.map(todo => [todo.todoId, JSON.stringify([
        todo.title, todo.completed, todo.projectId, todo.estimatedMinutes, todo.important,
        todo.children.map(child => child.completed),
      ])]));
      const signature = JSON.stringify([capacity, ...rowKeys]);
      if (day.signature === signature) continue;
      day.signature = signature;
      changed = true;
      const summary = plannerSummary(daily, capacity);
      if (day.capacity.textContent !== summary.label) day.capacity.textContent = summary.label;
      day.capacity.title = summary.description;
      day.capacity.setAttribute('aria-label', summary.description);
      day.capacity.classList.toggle('is-over', summary.over);
      const present = new Set(daily.map(todo => todo.todoId));
      for (const [id, record] of day.rows) if (!present.has(id)) {
        record.element.remove(); day.rows.delete(id);
      }
      const reconcile = (container: HTMLElement, entries: Todo[]) => {
        let next: HTMLElement | null = null;
        for (let i = entries.length - 1; i >= 0; i--) {
          const todo = entries[i];
          const key = rowKeys.get(todo.todoId)!;
          let record = day.rows.get(todo.todoId);
          if (!record || record.signature !== key) {
            const element = createTaskCard(todo, date, 'day');
            record?.element.remove();
            record = { element, signature: key, order: '' };
            day.rows.set(todo.todoId, record);
          }
          if (record.element.parentElement !== container || record.element.nextElementSibling !== next)
            container.insertBefore(record.element, next);
          next = record.element;
        }
      };
      reconcile(day.active, daily.filter(item => !item.completed));
      reconcile(day.completedList, daily.filter(item => item.completed));
      const activeCount = daily.filter(item => !item.completed).length;
      const completedCount = daily.length - activeCount;
      day.completed.hidden = completedCount === 0;
      day.completedLabel.textContent = t('tasks.completed') + ' (' + completedCount + ')';
    }
    return changed;
  }

  function paintRail(todos: Todo[]): boolean {
    const active = todos.filter(item => !item.deleted && !item.completed);
    const ranks = new Map(railOrder.map((id, index) => [id, index]));
    let unscheduled = active.filter(item => item.scheduledDate === null)
      .sort((a, b) => (ranks.get(a.todoId) ?? railOrder.length) - (ranks.get(b.todoId) ?? railOrder.length));
    if (railPlacements.size) {
      const visible = new Map(unscheduled.map(todo => [todo.todoId, todo]));
      let ids = [...visible.keys()];
      for (const placement of railPlacements) if (placement.active && visible.has(placement.todoId))
        ids = placeRailId(ids, placement.todoId, placement);
      unscheduled = ids.map(id => visible.get(id)!);
    }
    const overdue = active.filter(item => item.scheduledDate !== null && item.scheduledDate < today())
      .sort((a, b) => a.scheduledDate!.localeCompare(b.scheduledDate!));
    const key = JSON.stringify([today(), unscheduled.map(item => [item.todoId, item.title, item.projectId, item.estimatedMinutes, item.children.map(child => child.completed)]),
      overdue.map(item => [item.todoId, item.title, item.projectId, item.scheduledDate, item.estimatedMinutes, item.children.map(child => child.completed)])]);
    if (key === railSignature) return false;
    railSignature = key;
    const openState = {
      unscheduled: railGroups.unscheduled.details.open,
      overdue: railGroups.overdue.details.open,
    };
    const fill = (group: RailGroup, kind: 'unscheduled' | 'overdue', entries: Todo[]) => {
      group.details.hidden = entries.length === 0;
      group.count.textContent = String(entries.length);
      group.summary.setAttribute('aria-label', (kind === 'unscheduled' ? t('planner.unscheduled') : t('planner.overdue')) + ' ' + entries.length);
      const present = new Set(entries.map(todo => todo.todoId));
      for (const [id, row] of group.rows) if (!present.has(id)) {
        row.element.remove();
        group.rows.delete(id);
      }
      let next: HTMLElement | null = null;
      for (let i = entries.length - 1; i >= 0; i--) {
        const todo = entries[i];
        const signature = JSON.stringify([todo.title, todo.projectId, todo.scheduledDate,
          todo.estimatedMinutes, todo.important, todo.children.map(child => child.completed)]);
        let row = group.rows.get(todo.todoId);
        if (!row || row.signature !== signature) {
          const element = createTaskCard(todo, null, 'rail');
          element.dataset.plannerPendingKind = kind;
          row?.element.remove();
          row = { element, signature };
          group.rows.set(todo.todoId, row);
        }
        if (row.element.parentElement !== group.list || row.element.nextElementSibling !== next)
          group.list.insertBefore(row.element, next);
        next = row.element;
      }
    };
    fill(railGroups.unscheduled, 'unscheduled', unscheduled);
    fill(railGroups.overdue, 'overdue', overdue);
    railGroups.unscheduled.details.open = openState.unscheduled;
    railGroups.overdue.details.open = openState.overdue;
    railTotal.textContent = String(unscheduled.length + overdue.length);
    poolCount.textContent = railClosed ? railTotal.textContent : '';
    railEmpty.hidden = unscheduled.length + overdue.length > 0;
    rail.dataset.unscheduledCount = String(unscheduled.length);
    rail.dataset.overdueCount = String(overdue.length);
    return true;
  }

  function update(todos: Todo[]): void {
    boardSize.observe(root);
    daySize.observe(viewport);
    latest = todos;
    paintArrangementFeedback();
    const railChanged = paintRail(todos);
    if (!initialized) {
      horizonStart = today();
      horizonLength = Math.max(28, Math.ceil((dayDiff(horizonStart, anchor) + 7) / horizonStep) * horizonStep);
      syncColumns();
      initialized = true;
      paintDays(todos);
      showAnchor(anchor);
      if (anchor !== horizonStart) scrollToDate(anchor);
      return;
    }
    const daysChanged = paintDays(todos);
    if (railChanged || daysChanged) reconcileDragRows();
    if (activeEditor && !activeEditor.host.isConnected) closeEditor();
  }
  function reconcileDragRows(): void {
    const session = drag;
    if (session?.active) {
      if (!session.source.isConnected || session.source.parentElement !== session.sourceList) detachDrag();
      else {
        const rows = taskRows(session.sourceList);
        if (rows.length !== session.sourceRows.length || rows.some((row, index) => row !== session.sourceRows[index])) {
          session.sourceRows = rows;
          session.sourceMidpoints = rows.map(row => row.offsetTop + row.offsetHeight / 2);
        }
        refreshDragHit();
      }
    }
  }
  // Statistics replaces the contents of the shared panel. Reuse the board
  // on return, but still reconcile every task through update(). Date headers
  // and project badges also depend on data outside the task projection.
  const language = uiLanguage();
  const projectLabels = () => JSON.stringify(options.projects?.map(({ id, name, icon, tone }) => [id, name, icon, tone]));
  const labels = projectLabels();
  let suspended = false;
  function resume(): boolean {
    if (!suspended && root.parentElement === host) return true;
    suspended = false;
    if (horizonStart !== today() || language !== uiLanguage() || labels !== projectLabels()) {
      // The shared header may already have taken the previous toolbar.
      toolbar.remove();
      return false;
    }
    if (root.parentElement === host) return true;
    host.replaceChildren(root);
    // Detached scroll containers lose their offset even at the same width.
    // Re-anchor in the first resize callback, once column widths are known.
    measuredWidth = 0;
    viewportWidth = 0;
    showAnchor(anchor);
    return true;
  }
  return { root, update, resume, setColumnWidth(width: PlannerColumnWidth) {
    if (preferredColumnWidth === width) return;
    preferredColumnWidth = width;
    detachDrag();
    viewportWidth=0;
    if(initialized) fitDays(viewport.clientWidth);
  }, cancelInteraction() {
    suspended = true;
    win.clearTimeout(snapTimer);
    boardSize.disconnect();
    daySize.disconnect();
    cancelResize();
    settleFold();
    root.querySelectorAll<HTMLElement>('.sws-p3-planner-context-menu:popover-open').forEach(menu => {
      menu.hidePopover();
      menu.hidden = true;
    });
    closeEditor();
    todoDialog?.close(); todoDialog = null;
    taskDatePicker?.dispose(); taskDatePicker = null;
    closeCalendar();
    detachDrag();
    clearDragClickGuard();
  } };
}
