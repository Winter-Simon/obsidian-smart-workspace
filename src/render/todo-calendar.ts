import { uiDate } from "../i18n/language";
import { t } from "../i18n/messages";
import { createDetachedEl } from "../ui/create-detached-el";
import type { KeyEventEdit } from "../data/key-events";
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { Menu, Notice, setIcon } from 'obsidian';
import type { Todo } from '../todo/model';
import type { TodoWorkspacePresenter } from './todo-workspace-presenter';
import { parseDateOnly } from '../utils/date';
import { calendarAnchorForMonth, calendarPeriodLabel, calendarWeekDates, type CalendarPerspective } from '../data/calendar';
import { calendarRevealWeek } from './calendar-week-window';
import { createCalendarWeekScroll } from './calendar-week-scroll';
import { adjacentCalendarMonth, calendarCellWidthMode, calendarDayProjection, calendarHoverSummary, monthRemainder, monthSchedule, type CalendarDayScheduleItem } from './schedule-summary';
import { calendarMonthVisibleCount, calendarTodoMonthRowCapacity } from './calendar-layout';
import { captureCalendarPerspectiveMotion, type CalendarPerspectiveMotion } from './calendar-perspective-motion';
import { createCalendarWorkspaceElements, createCalendarStage, createCalendarMonthSurface, createCalendarOverviewElements, createCalendarOverviewDay, createCalendarEventStrip, createCalendarHeaderControls, createCalendarDayInspectorFrame } from './calendar-elements';
import type { DiaryCalendarKeyEvents, DiaryHistory } from '../data/diary';
import type { CalendarProjectDeadline } from '../data/calendar-project-deadlines';
import {
  calendarReviewPresetLayers, calendarReviewTasks, calendarTaskDate, workspaceReviewLayers,
  type CalendarReviewLayer
} from '../data/calendar-review';
import { openTodoCreateDialog, type TodoDialogHandle } from './todo-create-dialog';
import { getTodoReminderPanelContext } from './todo-reminder-panel';

export type CalendarDisplayPatch = Partial<Pick<import('../settings/model').SmartHomepageSettings,
  'calendarMonthShowKeyEvents' | 'calendarProjectDeadlinesEnabled' | 'calendarReviewDisplayLayers' | 'calendarHideOtherRecipients'>>;

interface CalendarOptions {
  saveDisplay?: (patch: CalendarDisplayPatch) => Promise<void>;
  hideOtherRecipients?: boolean;
  onToggle?: (rootId: string, targetId: string) => Promise<void>;
  today(): string;
  now?: () => Date;
  colors: Record<string, string>;
  taskSurface: HTMLElement;
  sidebar: HTMLElement;
  setDayAvailable(open: boolean, onClosed?: () => void): void;
  selectTask(id: string, animate: boolean): void;
  setTaskDate(date: string | null, review?: (tasks: readonly Todo[]) => Todo[]): void;
  /** Non-Todo sections remain an explicit original-owner port. */
  readHistory?: (date: string) => Promise<DiaryHistory>;
  getDiarySource?: (date: string) => string | null;
  openDiarySource?: (path: string) => void;
  openDiaryLink?: (link: string, sourcePath: string, newTab: boolean) => void;
  renderDiaryMarkdown?: (markdown: string, parent: HTMLElement, date: string) => Promise<{ sourcePath: string; dispose(): void } | void> | { sourcePath: string; dispose(): void } | void;
  saveKeyEvent?: (date: string, title: string, edit?: KeyEventEdit) => Promise<string[]>;
  readCalendarKeyEvents?: (date: string) => Promise<DiaryCalendarKeyEvents>;
  readProjectDeadlines?: () => Promise<readonly CalendarProjectDeadline[]>;
  onSelectProjectDeadline?: (deadline: CalendarProjectDeadline) => void;
  showKeyEvents?: boolean;
  showProjectDeadlines?: boolean;
  reviewLayers?: readonly CalendarReviewLayer[];
}

/** Original V1 Calendar geometry and virtual-week engine, with a narrow new
 * Todo projection. No fake Sidecar/TodayTodo objects or legacy writer calls. */
export function mountTodoCalendar(parent: HTMLElement, ui: TodoWorkspacePresenter, options: CalendarOptions) {
  const { root, content } = createCalendarWorkspaceElements(parent, options.colors, 'schedule');
  const sidebarColors = Object.entries(options.colors);
  for (const [key, value] of sidebarColors) options.sidebar.style.setProperty(`--sws-calendar-color-${key}`, value);
  root.dataset.isolatedTodoCalendar = 'true'; root.hidden = true;
  const deadlineStatus = content.createDiv('sws-calendar-deadline-status'); deadlineStatus.hidden = true;
  deadlineStatus.setAttribute('role', 'status'); deadlineStatus.setAttribute('aria-live', 'polite');
  const saving = content.createDiv({ cls: 'sws-calendar-saving-task', attr: { role: 'status' } });
  const stage = createCalendarStage(content); stage.dataset.calendarView = 'month';
  const surface = createCalendarMonthSurface(stage), overview = createCalendarOverviewElements(surface);
  let anchor = options.today(), selectedDate = anchor, perspective: CalendarPerspective = 'schedule';
  overview.root.dataset.calendarPerspective = perspective;
  let monthPicker: SharedDatePickerHandle | undefined;
  let majorMonth = anchor.slice(0, 7), disposed = false, cleanupFrame = 0;
  // Read each mounted day once per verified/optimistic revision. A click
  // changes only the sidebar. Virtual rows release their cached tasks.
  const tasksByDate = new Map<string, Todo[]>();
  let renderedVersion = -1;
  function reindexTasks(): void {
    const pending = ui.savingDatedTask;
    const status = pending ? t('calendar.savingTodo', pending) : '';
    if (saving.textContent !== status) saving.textContent = status;
    renderedVersion = ui.projectionVersion;
    tasksByDate.clear();
  }
  /** Width is measured once per projection batch; measuring it per cell would
   * force a synchronous layout for every date during the sidebar transition. */
  let measuredWidth = 0;
  function measureWidth(): number {
    const width = overview.viewport.clientWidth;
    if (width > 0) measuredWidth = width;
    return measuredWidth;
  }
  let reconciledWidthMode: ReturnType<typeof calendarCellWidthMode> | undefined;
  /** One width measurement per batch, then only connected cells are projected. */
  function patchRows(): void {
    measureWidth();
    for (const [date, row] of dayRows) if (row.day.isConnected) patchDay(date);
  }
  let showKeyEvents = options.showKeyEvents ?? true, showProjectDeadlines = options.showProjectDeadlines ?? true;
  let perspectiveMotion: CalendarPerspectiveMotion | undefined;
  let reviewLayers = new Set<CalendarReviewLayer>(workspaceReviewLayers(options.reviewLayers));
  let projectDeadlines: CalendarProjectDeadline[] = [], deadlineReadError = '', deadlineReadGeneration = 0;
  const deadlinesByDate = new Map<string, CalendarProjectDeadline[]>();
  root.dataset.calendarShowKeyEvents = String(showKeyEvents);
  root.dataset.calendarShowProjectDeadlines = String(showProjectDeadlines);
  let controls: ReturnType<typeof createCalendarHeaderControls> | undefined;
  let pane: ReturnType<typeof createCalendarDayInspectorFrame> | undefined;
  let paneBody: HTMLElement | undefined, historyBody: HTMLElement | undefined;
  let historyGeneration = 0;
  // The day/task selection is immediate. Only explicit Todo/Diary tab
  // changes animate; navigating dates must not replay a content transition.
  let diaryRender: { sourcePath: string; dispose(): void } | void;
  function releaseDiaryRender(): void {
    diaryRender?.dispose();
    diaryRender = undefined;
  }
  let activeSection: 'items' | 'diary' = 'items';
  let sectionMotion: Animation | undefined;
  const sectionScroll = new Map<string, number>();
  let renderedSectionKey: string | undefined;
  function sectionScrollOwner(): HTMLElement { return paneBody ?? options.sidebar; }
  function rememberSectionScroll(): void {
    if (renderedSectionKey) sectionScroll.set(renderedSectionKey, sectionScrollOwner().scrollTop);
    renderedSectionKey = undefined;
  }
  function presentSection(body: HTMLElement, section: 'items' | 'diary', animate = false): void {
    const key = `${selectedDate}:${section}`;
    sectionScrollOwner().scrollTop = sectionScroll.get(key) ?? 0;
    renderedSectionKey = key;
    body.dataset.sw022Transition = section;
    sectionMotion?.cancel(); sectionMotion = undefined;
    if (!animate || ownerWindow.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const motion = body.animate([
      { opacity: .65, transform: `translateX(${section === 'diary' ? 9 : -9}px)` },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: 180, easing: 'ease-out' });
    sectionMotion = motion;
    motion.onfinish = () => { if (sectionMotion === motion) sectionMotion = undefined; };
  }

  let inspectorTabs: { items: HTMLButtonElement; diary: HTMLButtonElement; source: HTMLButtonElement } | undefined;
  let emphasisOnly = false;
  function setEmphasisOnly(value: boolean) {
    emphasisOnly = value;
    closeOverflow(false);
    closeAllRowHover();
    patchRows();
    patchHeader();
  }
  type CalendarDayRow = {
    day: HTMLElement; head: HTMLElement; events: HTMLElement; record: HTMLElement; rowHeight: number; capacity: number;
    nodes: Map<string, HTMLElement>; nodeText: Map<string, string>;
    paintedOrder: string; paintedRecord: string;
    paintedSelected?: boolean; paintedMajor?: boolean; paintedCount?: number;
    paintedHasEvents?: boolean; paintedEventCapacity?: number;
    keyEvents: DiaryCalendarKeyEvents['keyEvents']; keyEventsLoaded: boolean;
    keyEventsLoading: boolean; readVersion: number; closeHover: () => void; more?: HTMLButtonElement; filtered?: HTMLButtonElement;
  };
  const dayRows = new Map<string, CalendarDayRow>();
  const ownerWindow = root.ownerDocument.defaultView!;
  let activeOverflow: { date: string; day: HTMLElement; trigger: HTMLButtonElement; dialog: HTMLElement; onPointer: (event: PointerEvent) => void; onKey: (event: KeyboardEvent) => void; onResize: () => void } | undefined;
  let createDialog: TodoDialogHandle | null = null;
  let activeHoverPreview: { close: () => void } | undefined;
  let overflowActionDepth = 0;
  const reminders = getTodoReminderPanelContext()?.service;
  let hideOtherRecipients = options.hideOtherRecipients ?? false, recipientFrame = 0;
  const visibleRecipients = (tasks: Todo[]) => {
    if (!hideOtherRecipients || !reminders) return tasks;
    return tasks.filter(todo => !todo.reminderAt || !reminders.isExplicitlyAddressedToOthers(todo.todoId));
  };
  function overviewTasksOn(date: string): Todo[] {
    let rows = tasksByDate.get(date);
    if (!rows) {
      rows = ui.tasks(perspective === 'review' ? { reviewDate:date } : { date });
      tasksByDate.set(date, rows);
    }
    return visibleRecipients(rows);
  }
  function reviewRows(tasks: readonly Todo[]): Todo[] {
    const day = tasks.filter(todo => calendarTaskDate(todo, 'review') === selectedDate);
    return calendarReviewTasks(visibleRecipients(day), reviewLayers);
  }
  function syncDayScope(): void {
    if (pane) options.setTaskDate(selectedDate, perspective === 'review' ? reviewRows : undefined);
  }
  const refreshRecipientProjection = () => {
    if (perspective === 'review') syncDayScope();
    closeOverflow(false);
    closeAllRowHover();
    patchRows();
  };
  const unsubscribeRecipients = reminders?.subscribe(() => {
    if (!hideOtherRecipients || root.hidden || recipientFrame) return;
    recipientFrame = ownerWindow.requestAnimationFrame(() => {
      recipientFrame = 0;
      if (!disposed && !root.hidden) refreshRecipientProjection();
    });
  });
  const deadlinesOn = (date: string) => showProjectDeadlines ? deadlinesByDate.get(date) ?? [] : [];
  function selectProjectDeadline(deadline: CalendarProjectDeadline): void {
    if (options.onSelectProjectDeadline) options.onSelectProjectDeadline(deadline);
    else openDay(deadline.date, 'items');
  }
  function selectProjectDeadlineById(date: string, id: string): void {
    const deadline = projectDeadlines.find(item => item.id === id);
    if (deadline) selectProjectDeadline(deadline);
    else openDay(date, 'items');
  }
  function patchDeadlineStatus(): void {
    deadlineStatus.hidden = !deadlineReadError;
    deadlineStatus.textContent = deadlineReadError ? t('calendar.deadlineError', { error: deadlineReadError }) : '';
  }
  function replaceProjectDeadlines(values: readonly CalendarProjectDeadline[]): void {
    projectDeadlines = values.filter(deadline => Boolean(deadline.id && deadline.projectName && parseDateOnly(deadline.date)));
    deadlinesByDate.clear();
    for (const deadline of projectDeadlines) {
      const items = deadlinesByDate.get(deadline.date) ?? [];
      items.push(deadline); deadlinesByDate.set(deadline.date, items);
    }
  }
  async function refreshProjectDeadlines(): Promise<void> {
    if (!options.readProjectDeadlines || !showProjectDeadlines) return;
    const generation = ++deadlineReadGeneration;
    try {
      const values = await options.readProjectDeadlines();
      if (disposed || generation !== deadlineReadGeneration) return;
      replaceProjectDeadlines(values); deadlineReadError = '';
    } catch (error) {
      if (disposed || generation !== deadlineReadGeneration) return;
      deadlineReadError = error instanceof Error ? error.message : String(error);
    }
    patchDeadlineStatus();
    patchRows();
    patchDayDeadlines();
  }
  function setShowKeyEvents(value: boolean): void {
    showKeyEvents = value; root.dataset.calendarShowKeyEvents = String(value);
    if (!value) closeAllRowHover();
    patchRows();
    patchHeader();
  }
  function setShowProjectDeadlines(value: boolean): void {
    showProjectDeadlines = value; root.dataset.calendarShowProjectDeadlines = String(value);
    if (!value) { closeAllRowHover(); deadlineReadError = ''; patchDeadlineStatus(); }
    if (value && !projectDeadlines.length) void refreshProjectDeadlines();
    patchRows();
    patchDayDeadlines(); patchHeader();
  }
  function setReviewLayers(next: Iterable<CalendarReviewLayer>): void {
    reviewLayers = new Set(workspaceReviewLayers([...next]));
    closeOverflow(false);
    if (perspective === 'review') syncDayScope();
    closeAllRowHover();
    patchRows();
    patchHeader();
  }
  function applyDisplay(patch: CalendarDisplayPatch): void {
    if (patch.calendarMonthShowKeyEvents !== undefined) setShowKeyEvents(patch.calendarMonthShowKeyEvents);
    if (patch.calendarProjectDeadlinesEnabled !== undefined) setShowProjectDeadlines(patch.calendarProjectDeadlinesEnabled);
    if (patch.calendarReviewDisplayLayers) setReviewLayers(patch.calendarReviewDisplayLayers);
    if (patch.calendarHideOtherRecipients !== undefined) {
      hideOtherRecipients = patch.calendarHideOtherRecipients;
      refreshRecipientProjection();
    }
  }
  function changeDisplay(patch: CalendarDisplayPatch): void {
    if (!options.saveDisplay) { applyDisplay(patch); return; }
    void options.saveDisplay(patch).catch(error => {
      console.error('[Smart WorkSpace] Calendar display settings', error);
      new Notice(t("calendar.settingsSaveFailed"));
    });
  }
  function showDisplayMenu(event: MouseEvent): void {
    const menu = new Menu();
    if (controls && !controls.perspectives.get('schedule')?.getClientRects().length) {
      for (const [key, control] of controls.perspectives)
        menu.addItem(item => item.setTitle(control.textContent ?? '').setChecked(perspective === key).onClick(() => setPerspective(key)));
      menu.addSeparator();
    }
    if (perspective === 'review') {
      for (const [preset, label] of [['brief', t("calendar.brief")], ['standard', t("calendar.standard")], ['complete', t("calendar.full")]] as const) {
        const layers = workspaceReviewLayers([...calendarReviewPresetLayers(preset)]);
        const checked = layers.length === reviewLayers.size && layers.every(layer => reviewLayers.has(layer));
        menu.addItem(item => item.setTitle(label).setChecked(checked).onClick(() => changeDisplay({ calendarReviewDisplayLayers: layers })));
      }
      menu.addSeparator();
      ([
        ['keyEvents', t("calendar.keyEvents")], ['important', t("calendar.completedImportant")], ['project', t("calendar.completedProjectTasks")],
        ['completed', t("calendar.completedRegular")], ['unfinished', t("calendar.openTasks")]
      ] as const).forEach(([layer, label]) => menu.addItem(item => item.setTitle(label)
        .setChecked(reviewLayers.has(layer)).onClick(() => {
          const next = new Set(reviewLayers);
          if (next.has(layer)) next.delete(layer); else next.add(layer);
          changeDisplay({ calendarReviewDisplayLayers: [...next] });
        })));
    } else {
      menu.addItem(item => item.setTitle(t('calendar.emphasisOnly')).setChecked(emphasisOnly)
        .onClick(() => setEmphasisOnly(!emphasisOnly)));
      menu.addItem(item => item.setTitle(t("calendar.keyEvents"))
        .setChecked(showKeyEvents).onClick(() => changeDisplay({ calendarMonthShowKeyEvents: !showKeyEvents })));
      menu.addItem(item => item.setTitle(t("calendar.projectDeadline")).setChecked(showProjectDeadlines)
        .onClick(() => changeDisplay({ calendarProjectDeadlinesEnabled: !showProjectDeadlines })));
    }
    if (reminders) menu.addItem(item => item.setTitle(t("calendar.hideOtherReminders")).setChecked(hideOtherRecipients)
      .onClick(() => changeDisplay({ calendarHideOtherRecipients: !hideOtherRecipients })));
    const anchor = (event.currentTarget as HTMLButtonElement).getBoundingClientRect();
    menu.showAtPosition({ x: anchor.left, y: anchor.bottom }, root.ownerDocument);
  }
  function eventClass(todo: Todo, date: string) {
    const legacy = todo.compatibility?.legacyDaily;
    const routine = !!todo.occurrence || !!legacy && typeof legacy === 'object' && !Array.isArray(legacy) && legacy.source === 'daily-template';
    return todo.completed ? 'is-completed' : todo.important ? 'is-important' : routine ? 'is-routine'
      : date < options.today() ? 'is-overdue' : todo.projectId ? 'is-project' : 'is-ordinary';
  }
  function closeOverflow(restoreFocus = false) {
    const active = activeOverflow; if (!active) return;
    activeOverflow = undefined;
    root.ownerDocument.removeEventListener('pointerdown', active.onPointer, true);
    root.ownerDocument.removeEventListener('keydown', active.onKey, true);
    ownerWindow.removeEventListener('resize', active.onResize);
    active.dialog.remove();
    active.trigger.setAttribute('aria-expanded', 'false'); active.trigger.removeAttribute('aria-controls');
    if (restoreFocus && active.trigger.isConnected) active.trigger.focus({ preventScroll: true });
  }
  function positionPreview(anchor: HTMLElement, preview: HTMLElement, rightBoundary?: number) {
    const rootRect = overview.root.getBoundingClientRect(), cellRect = anchor.getBoundingClientRect(), gap = 8;
    const availableWidth = Math.min(rootRect.width, (rightBoundary ?? rootRect.right) - rootRect.left - gap);
    const usableWidth = rightBoundary !== undefined ? Math.max(0, availableWidth) : rootRect.width;
    if (usableWidth < rootRect.width) preview.style.maxWidth = `${usableWidth}px`;
    const previewRect = preview.getBoundingClientRect();
    let left = cellRect.right - rootRect.left + gap;
    if (left + previewRect.width > usableWidth) left = cellRect.left - rootRect.left - previewRect.width - gap;
    left = Math.min(left, usableWidth - previewRect.width);
    let top = cellRect.top - rootRect.top;
    if (top + previewRect.height > rootRect.height) top = Math.max(0, cellRect.bottom - rootRect.top - previewRect.height);
    preview.style.left = `${Math.max(0, left)}px`; preview.style.top = `${Math.max(0, top)}px`;
  }
  function closeHoverPreview(): void {
    const active = activeHoverPreview; activeHoverPreview = undefined; active?.close();
  }
  function closeAllRowHover(): void {
    closeHoverPreview();
    for (const row of dayRows.values()) row.closeHover();
  }
  function shouldReadDiarySummary(date: string): boolean {
    if (!options.readCalendarKeyEvents || date > options.today()) return false;
    return perspective === 'review'
      ? reviewLayers.has('keyEvents')
      : showKeyEvents;
  }
  function visibleKeyEventsFor(row: CalendarDayRow): DiaryCalendarKeyEvents['keyEvents'] {
    const date = row.day.dataset.calendarDate ?? '';
    if (date > options.today()) return [];
    if (perspective === 'review') return reviewLayers.has('keyEvents') ? row.keyEvents : [];
    return showKeyEvents ? row.keyEvents : [];
  }
  function scheduleFor(date: string): { entries: CalendarDayScheduleItem[]; filtered: number } {
    const tasks = overviewTasksOn(date);
    if (perspective === 'review') {
      return { filtered: 0, entries: calendarReviewTasks(tasks, reviewLayers).map(todo => ({ kind: 'todo', todo })) };
    }
    const deadlines = deadlinesOn(date);
    if (date < options.today()) return { entries: [], filtered: 0 };
    return monthSchedule(tasks, deadlines, emphasisOnly);
  }
  function visibleScheduleFor(date: string) { return scheduleFor(date).entries; }
  function scheduleKey(item: CalendarDayScheduleItem): string {
    return item.kind === 'todo' ? 'todo:' + item.todo.todoId : 'deadline:' + item.deadline.id;
  }
  /** The isolated month uses 22px strips with 2px gaps at every width. */
  function capacityForHeight(rowHeight: number): number {
    return calendarTodoMonthRowCapacity(rowHeight);
  }
  function projectionFor(row: CalendarDayRow, schedule: readonly CalendarDayScheduleItem[]) {
    return calendarDayProjection(measuredWidth, row.rowHeight, schedule, row.record.childElementCount + Number(!!row.filtered));
  }
  function shownScheduleFor(date: string, row: CalendarDayRow, schedule = visibleScheduleFor(date)): CalendarDayScheduleItem[] {
    const { capacity } = projectionFor(row, schedule);
    return schedule.slice(0, calendarMonthVisibleCount(schedule.length, capacity));
  }
  function hiddenScheduleFor(date: string, row: CalendarDayRow, schedule = visibleScheduleFor(date), shown = shownScheduleFor(date, row, schedule)): CalendarDayScheduleItem[] {
    return schedule.slice(shown.length);
  }
  function attachDayHoverPreview(row: CalendarDayRow): () => void {
    let timer: number | undefined, preview: HTMLElement | undefined;
    const close = (): void => {
      if (timer !== undefined) ownerWindow.clearTimeout(timer);
      timer = undefined; preview?.remove(); preview = undefined;
      if (activeHoverPreview?.close === close) activeHoverPreview = undefined;
    };
    const open = (): void => {
      if (timer !== undefined) ownerWindow.clearTimeout(timer);
      timer = ownerWindow.setTimeout(() => {
        timer = undefined;
        if (pane || !row.day.isConnected) return;
        const date = row.day.dataset.calendarDate ?? '';
        const { entries, filtered } = scheduleFor(date);
        if (!entries.length && !filtered) return;
        const summary = calendarHoverSummary(entries, shownScheduleFor(date, row, entries).length);
        closeAllRowHover();
        preview = overview.root.createDiv('sws-calendar-hover-preview sws-calendar-day-hover-preview');
        const heading = preview.createDiv('sws-day-preview-title');
        setIcon(heading.createSpan({ attr: { 'aria-hidden': 'true' } }), 'calendar-days');
        const parts = parseDateOnly(date);
        heading.createEl('strong', { text: parts ? uiDate(new Date(parts.year, parts.month - 1, parts.day), { month: 'short', day: 'numeric' }) : date });
        const counts = [
          summary.open && t('calendar.openTaskCount', { count: summary.open }),
          summary.completed && t('calendar.completedCount', { count: summary.completed }),
          summary.deadlines && t('calendar.remainingDeadlines', { count: summary.deadlines }),
        ].filter(Boolean);
        heading.createSpan({ cls: 'sws-day-preview-count', text: counts.join(' · ') });
        const list = preview.createDiv('sws-day-preview-items');
        for (const entry of summary.rows) {
          const { className, text, tone } = eventAppearance(entry, date);
          const strip = list.createSpan({ cls: className, text });
          if (tone) strip.style.setProperty('--sws-calendar-event-tone', 'var(--sws-calendar-color-' + tone + ')');
          if (entry.kind === 'todo') strip.dataset.todoId = entry.todo.todoId;
          else strip.dataset.projectDeadlineId = entry.deadline.id;
        }
        if (filtered || summary.remaining) {
          preview.createDiv({ cls: 'sws-day-preview-more', text: [
            summary.remaining ? '+' + summary.remaining : '', filtered ? t('calendar.hiddenTasks', { count: filtered }) : '',
          ].filter(Boolean).join(' · ') });
        }
        positionPreview(row.day, preview); activeHoverPreview = { close };
      }, 350);
    };
    row.head.addEventListener('mouseenter', open); row.head.addEventListener('mouseleave', close);
    row.head.addEventListener('focus', open); row.head.addEventListener('blur', close);
    return close;
  }
  function attachKeyEventHoverPreview(row: CalendarDayRow): () => void {
    let openTimer: number | undefined, closeTimer: number | undefined, preview: HTMLElement | undefined;
    const clearTimer = (timer: number | undefined): void => { if (timer !== undefined) ownerWindow.clearTimeout(timer); };
    const close = (): void => {
      clearTimer(openTimer); clearTimer(closeTimer); openTimer = undefined; closeTimer = undefined;
      preview?.remove(); preview = undefined;
      if (activeHoverPreview?.close === close) activeHoverPreview = undefined;
    };
    const keepOpen = (): void => { clearTimer(closeTimer); closeTimer = undefined; };
    const scheduleClose = (): void => { clearTimer(closeTimer); closeTimer = ownerWindow.setTimeout(close, 180); };
    const open = (): void => {
      keepOpen(); clearTimer(openTimer);
      openTimer = ownerWindow.setTimeout(() => {
        openTimer = undefined;
        const events = visibleKeyEventsFor(row);
        if (pane || !events.length || !row.record.isConnected) return;
        closeAllRowHover();
        preview = overview.root.createDiv('sws-calendar-hover-preview sws-calendar-key-events-hover-preview');
        const heading = preview.createDiv('sws-calendar-hover-preview-head');
        heading.createSpan({ text: t("calendar.keyEvents"), cls: 'sws-calendar-hover-preview-kicker' });
        const date = row.day.dataset.calendarDate ?? '', parts = parseDateOnly(date);
        heading.createEl('strong', { text: parts ? uiDate(new Date(parts.year, parts.month - 1, parts.day), { month: "short", day: "numeric" }) : date, cls: 'sws-calendar-hover-preview-title' });
        const list = preview.createDiv('sws-calendar-key-events-hover-list');
        events.forEach((title, index) => {
          const entry = list.createDiv('sws-calendar-key-events-hover-item');
          entry.createSpan({ text: String(index + 1).padStart(2, '0'), cls: 'sws-calendar-key-events-hover-index' });
          entry.createSpan({ text: title, cls: 'sws-calendar-key-events-hover-title' });
        });
        preview.addEventListener('mouseenter', keepOpen); preview.addEventListener('mouseleave', scheduleClose);
        positionPreview(row.record, preview); activeHoverPreview = { close };
      }, 350);
    };
    row.record.addEventListener('mouseenter', open); row.record.addEventListener('mouseleave', scheduleClose);
    row.record.addEventListener('focus', open); row.record.addEventListener('blur', scheduleClose);
    return close;
  }
  function renderKeyEvents(row: CalendarDayRow, schedule: readonly CalendarDayScheduleItem[]): void {
    const events = visibleKeyEventsFor(row);
    // A long list of key events must not push scheduled tasks or +N beyond the cell.
    // The existing hover/focus preview still exposes every original key event.
    const maxRecordRows = Math.max(1, row.capacity - Number(schedule.length > 0));
    const collapsed = events.length > maxRecordRows;
    const signature = `${row.capacity}|${schedule.length > 0}|${collapsed}|${events.join('\u0001')}`;
    if (row.paintedRecord === signature) return;
    row.paintedRecord = signature;
    row.record.empty();
    row.record.classList.toggle('is-visible', events.length > 0);
    row.record.classList.toggle('is-empty', events.length === 0);
    if (!events.length) {
      row.record.removeAttribute('role'); row.record.removeAttribute('tabindex'); row.record.removeAttribute('aria-label');
      return;
    }
    if (collapsed) {
      row.record.createSpan({ text: t("calendar.keyEventCount", { count: events.length }), cls: 'sws-calendar-overview-key-event-summary' });
    } else {
      events.forEach(event => {
        const item = row.record.createDiv('sws-calendar-overview-key-event');
        item.createSpan({ text: event, cls: 'sws-calendar-overview-key-event-title' });
      });
    }
    row.record.setAttribute('role', 'button'); row.record.setAttribute('tabindex', '0');
    row.record.setAttribute('aria-label', t('calendar.showKeyEvents', { count: events.length }));
  }
  function ensureKeyEvents(date: string, row: CalendarDayRow): void {
    const reader = options.readCalendarKeyEvents;
    if (!reader || !shouldReadDiarySummary(date) || row.keyEventsLoaded || row.keyEventsLoading) return;
    row.keyEventsLoading = true;
    const version = ++row.readVersion;
    void reader(date).then(result => {
      if (version !== row.readVersion || disposed || dayRows.get(date) !== row || !row.day.isConnected) return;
      row.keyEvents = result.keyEvents;
      row.keyEventsLoaded = true; row.keyEventsLoading = false;
      patchDay(date);
    }).catch(() => { if (version === row.readVersion) row.keyEventsLoading = false; });
  }
  function toggleOverflow(date: string, row: CalendarDayRow): void {
    const trigger = row.more; if (!trigger) return;
    if (activeOverflow?.trigger === trigger) { closeOverflow(true); return; }
    closeOverflow(false); closeAllRowHover();
    const hidden = hiddenScheduleFor(date, row); if (!hidden.length) return;
    const dialog = overview.root.createDiv({ cls: 'sws-calendar-hover-preview sws-calendar-overflow-preview', attr: { role: 'dialog', 'aria-label': t('calendar.moreEventsForDate', { date }) } });
    dialog.id = 'sws-calendar-overflow-' + date; dialog.dataset.calendarOverflowDate = date;
    const heading = dialog.createDiv('sws-calendar-hover-preview-head');
    const parts = parseDateOnly(date);
    const shortDate = parts ? uiDate(new Date(parts.year, parts.month - 1, parts.day), { month: "short", day: "numeric" }) : date;
    heading.createEl('strong', { text: shortDate + ' · ' + t('calendar.moreEvents'), cls: 'sws-calendar-hover-preview-title' });
    const list = dialog.createDiv('sws-calendar-hover-list');
    const checkboxes: HTMLInputElement[] = [];
    hidden.forEach(entry => {
      if (entry.kind === 'deadline') {
        const button = list.createEl('button', {
          cls: 'sws-calendar-overflow-item is-deadline',
          attr: { type: 'button', 'data-project-deadline-id': entry.deadline.id }
        });
        setIcon(button.createSpan({ attr: { 'aria-hidden': 'true' } }), 'calendar-days');
        button.createSpan({ text: t('calendar.projectDeadline') + ' · ' + entry.deadline.projectName });
        button.addEventListener('click', event => { event.stopPropagation(); closeOverflow(false); selectProjectDeadline(entry.deadline); });
        return;
      }
      const todo = entry.todo;
      const item = list.createDiv({ cls: 'sws-calendar-overflow-item' + (todo.completed ? ' is-completed' : ''), attr: { 'data-todo-id': todo.todoId } });
      const checkbox = item.createEl('input', { type: 'checkbox', attr: { 'aria-label': t('calendar.completeTask', { title: todo.title }) } });
      checkbox.checked = todo.completed;
      checkbox.addEventListener('click', event => event.stopPropagation());
      checkbox.addEventListener('change', () => {
        const previous = todo.completed; checkbox.disabled = true; item.classList.toggle('is-completed', checkbox.checked); overflowActionDepth++;
        void (options.onToggle ? options.onToggle(todo.todoId, todo.todoId) : ui.toggle(todo.todoId, todo.todoId)).then(() => {
          const current = ui.task(todo.todoId);
          if (!current) { item.remove(); return; }
          checkbox.checked = current.completed; item.classList.toggle('is-completed', current.completed);
          // A completion can move the item to a different date or category.
          if (activeOverflow?.dialog === dialog) closeOverflow(false);
        }).catch(error => {
          checkbox.checked = previous; item.classList.toggle('is-completed', previous);
          let feedback = dialog.querySelector<HTMLElement>('.sws-calendar-overflow-error');
          if (!feedback) { feedback = dialog.createDiv('smart-homepage-muted sws-calendar-overflow-error'); feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite'); }
          feedback.textContent = t('calendar.saveError', { error: error instanceof Error ? error.message : String(error) });
        }).finally(() => {
          overflowActionDepth--; checkbox.disabled = false;
          if (activeOverflow?.dialog === dialog && !hiddenScheduleFor(date, row).length) closeOverflow(false);
        });
      });
      const open = item.createEl('button', { cls: 'sws-p3-overflow-task', text: todo.title, attr: { type: 'button', title: todo.title } });
      open.addEventListener('click', () => openTask(date, todo.todoId)); checkboxes.push(checkbox);
    });
    const overlay = root.closest('.sws-p3-product-layout.is-narrow.is-inspector-open');
    const rail = overlay?.querySelector<HTMLElement>(':scope > .sws-r1-today-layout > .sws-p3-sidebar-rail');
    const railLeft = rail?.getBoundingClientRect().left;
    const bounds = overview.root.getBoundingClientRect();
    if (railLeft !== undefined && railLeft - bounds.left < 128) {
      // Keyboard access to an obscured cell still opens a usable list without
      // making the calendar underneath a narrow drawer pointer-interactive.
      dialog.setAttribute('popover', 'manual');
      const left = Math.max(8, bounds.left + 8), right = Math.min(ownerWindow.innerWidth - 8, bounds.right - 8);
      const top = Math.max(8, bounds.top), bottom = Math.min(ownerWindow.innerHeight - 8, bounds.bottom);
      dialog.style.width = `${Math.max(0, Math.min(280, right - left))}px`;
      dialog.style.maxHeight = `${Math.max(0, bottom - top)}px`;
      dialog.style.left = `${left}px`;
      dialog.showPopover();
      dialog.style.top = `${Math.max(top, Math.min(row.day.getBoundingClientRect().top, bottom - dialog.offsetHeight))}px`;
    } else {
      positionPreview(row.day, dialog, railLeft);
    }
    trigger.setAttribute('aria-expanded', 'true'); trigger.setAttribute('aria-controls', dialog.id);
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof ownerWindow.Node && (row.day.contains(event.target) || dialog.contains(event.target))) return;
      closeOverflow(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); event.stopPropagation(); closeOverflow(true);
    };
    root.ownerDocument.addEventListener('pointerdown', onPointer, true);
    root.ownerDocument.addEventListener('keydown', onKey, true);
    const onResize = () => closeOverflow(false);
    ownerWindow.addEventListener('resize', onResize);
    activeOverflow = { date, day: row.day, trigger, dialog, onPointer, onKey, onResize };
    checkboxes[0]?.focus({ preventScroll: true });
  }
  function patchDay(date: string): void {
    const row = dayRows.get(date); if (!row) return;
    ensureKeyEvents(date, row);
    const { entries: schedule, filtered } = scheduleFor(date);
    const compact = calendarCellWidthMode(measuredWidth) === 'compact';
    if (filtered) {
      if (!row.filtered) {
        const reset = row.filtered = row.day.createEl('button', { cls:'sws-calendar-filtered', attr: { type:'button' } });
        reset.onclick = event => {
          event.stopPropagation();
          setEmphasisOnly(false);
          row.head.focus({ preventScroll: true });
        };
      }
      const text = t(compact ? 'calendar.compactHidden' : 'calendar.hiddenTasks', { count: filtered });
      row.filtered.classList.toggle('is-compact-count', compact);
      if (row.filtered.textContent !== text) row.filtered.textContent = text;
      row.filtered.setAttribute('aria-label', t('calendar.restoreHidden', { count: filtered }));
    } else if (row.filtered) {
      row.filtered.remove();
      row.filtered = undefined;
    }
    row.capacity = capacityForHeight(row.rowHeight);
    renderKeyEvents(row, schedule);
    const { capacity, footer } = projectionFor(row, schedule);
    const shown = schedule.slice(0, capacity);
    if (row.paintedEventCapacity !== capacity) {
      row.paintedEventCapacity = capacity;
      row.day.style.setProperty('--sws-overview-event-capacity', String(capacity));
    }
    const selected = selectedDate === date && Boolean(pane);
    if (row.head.getAttribute('aria-expanded') !== String(selected)) row.head.setAttribute('aria-expanded', String(selected));
    if (row.paintedSelected !== selected) { row.day.classList.toggle('is-selected', selected); row.paintedSelected = selected; }
    const major = date.slice(0, 7) === majorMonth;
    if (row.paintedMajor !== major) { row.day.classList.toggle('is-outside', !major); row.day.classList.toggle('is-major-month', major); row.paintedMajor = major; }
    if (row.paintedCount !== schedule.length) { row.day.dataset.overviewEventCount = String(schedule.length); row.paintedCount = schedule.length; }
    renderEventStrips(date, row, shown);
    const hidden = schedule.length - shown.length;
    if (hidden > 0) {
      row.day.classList.add('has-calendar-overflow');
      const more = row.more ?? row.day.createEl('button', { cls: 'sws-calendar-overview-more', attr: { type: 'button', 'aria-label': t("calendar.showHidden"), 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } });
      if (!row.more) { row.more = more; more.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); toggleOverflow(date, row); }); more.addEventListener('keydown', event => event.stopPropagation()); }
      const { display, label } = monthRemainder(schedule, shown.length);
      row.day.classList.toggle('has-count-footer', footer);
      more.classList.toggle('is-count-footer', footer);
      more.classList.toggle('is-compact-count', compact);
      if (more.textContent !== display) more.textContent = display;
      const ariaLabel = label + ' · ' + t('calendar.moreEventsForDate', { date });
      if (more.getAttribute('aria-label') !== ariaLabel) more.setAttribute('aria-label', ariaLabel);
      const expanded = String(activeOverflow?.trigger === more);
      if (more.getAttribute('aria-expanded') !== expanded) more.setAttribute('aria-expanded', expanded);
      if (row.day.lastElementChild !== more) row.day.append(more);
    } else if (row.more) {
      if (activeOverflow?.trigger === row.more) closeOverflow(false);
      row.more.remove(); row.more = undefined;
      row.day.classList.remove('has-calendar-overflow', 'has-count-footer');
    }
    const hasEvents = schedule.length > 0 || visibleKeyEventsFor(row).length > 0;
    if (row.paintedHasEvents !== hasEvents) { row.day.classList.toggle('has-events', hasEvents); row.paintedHasEvents = hasEvents; }
  }
  function eventAppearance(entry: CalendarDayScheduleItem, date: string) {
    const className = entry.kind === 'todo'
      ? 'sws-calendar-event-strip sws-calendar-overview-event ' + eventClass(entry.todo, date)
      : 'sws-calendar-project-deadline sws-calendar-event-strip sws-calendar-overview-deadline';
    const text = entry.kind === 'todo' ? entry.todo.title : entry.deadline.projectName;
    const tone = entry.kind === 'deadline' ? 'projectDeadline' : perspective === 'review'
      ? !entry.todo.completed ? 'reviewUnfinished' : entry.todo.important ? 'important'
        : entry.todo.projectId ? 'reviewProject' : 'reviewCompleted'
      : className.includes('is-important') ? 'important' : className.includes('is-routine') ? 'routine'
        : className.includes('is-overdue') ? '' : 'normal';
    return { className, text, tone };
  }
  /** Keyed strips are reused and reordered only when the visible sequence
   * changes; text is written only when the title or state class differs. */
  function renderEventStrips(date: string, row: CalendarDayRow, shown: readonly CalendarDayScheduleItem[]): void {
    const shownKeys = new Set<string>();
    for (const entry of shown) {
      const key = scheduleKey(entry);
      shownKeys.add(key);
      let node = row.nodes.get(key);
      if (!node) {
        const isTodo = entry.kind === 'todo';
        node = createCalendarEventStrip(row.events, isTodo ? entry.todo.title : entry.deadline.projectName, '', false, false);
        node.setAttribute('role', 'button'); node.tabIndex = 0;
        if (isTodo) {
          node.dataset.todoId = entry.todo.todoId;
          const todoId = entry.todo.todoId;
          const open = () => openTask(date, todoId);
          node.addEventListener('click', event => { event.stopPropagation(); open(); });
          node.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); open(); } });
        } else {
          node.dataset.projectDeadlineId = entry.deadline.id;
          const deadlineId = entry.deadline.id;
          const open = () => selectProjectDeadlineById(date, deadlineId);
          node.addEventListener('click', event => { event.stopPropagation(); open(); });
          node.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); open(); } });
        }
        row.nodes.set(key, node);
      }
      const { className, text, tone } = eventAppearance(entry, date);
      const signature = className + '\u0001' + text + '\u0001' + tone;
      if (row.nodeText.get(key) === signature) continue;
      row.nodeText.set(key, signature);
      node.className = className;
      if (tone) node.style.setProperty('--sws-calendar-event-tone', 'var(--sws-calendar-color-' + tone + ')');
      else node.style.removeProperty('--sws-calendar-event-tone');
      node.textContent = text;
      node.title = entry.kind === 'todo' ? text : t('calendar.projectDeadline') + ' · ' + text + ' · ' + date;
      node.setAttribute('aria-label', node.title);
    }
    for (const [key, node] of row.nodes) {
      if (shownKeys.has(key)) continue;
      node.remove(); row.nodes.delete(key); row.nodeText.delete(key);
    }
    const order = shown.map(scheduleKey);
    const orderSignature = order.join('\u0002');
    if (row.paintedOrder === orderSignature) return;
    row.paintedOrder = orderSignature;
    let cursor = row.events.firstElementChild;
    for (const key of order) {
      const node = row.nodes.get(key)!;
      if (node === cursor) cursor = cursor.nextElementSibling;
      else row.events.insertBefore(node, cursor);
    }
  }
  const controller = createCalendarWeekScroll(overview.viewport, overview.grid, anchor, false, (weekStart, rowHeight) => {
    const week = createDetachedEl(root.ownerDocument, 'div'); week.className = 'sws-calendar-virtual-week'; week.dataset.weekStart = weekStart;
    for (const date of calendarWeekDates(weekStart)) {
      const parts = parseDateOnly(date)!;
      const { day, head } = createCalendarOverviewDay(week, { date, day: parts.day, month: parts.month, outside: date.slice(0, 7) !== majorMonth, today: date === options.today(), selected: date === selectedDate && Boolean(pane), ariaLabel: t("calendar.dayDetails", { date }) });
      const record = day.createDiv('sws-calendar-overview-record'), events = day.createDiv('sws-calendar-overview-events');
      const row: CalendarDayRow = {
        day, head, events, record, rowHeight, capacity: capacityForHeight(rowHeight),
        nodes: new Map(), nodeText: new Map(), paintedOrder: '', paintedRecord: '',
        keyEvents: [], keyEventsLoaded: false, keyEventsLoading: false,
        readVersion: 0, closeHover: () => {}
      };
      const closeDayPreview = attachDayHoverPreview(row), closeKeyPreview = attachKeyEventHoverPreview(row);
      row.closeHover = () => { closeDayPreview(); closeKeyPreview(); };
      dayRows.set(date, row); patchDay(date);
      const toggleDay = () => {
        if (pane && selectedDate === date) closeDay();
        else openDay(date);
      };
      day.addEventListener('click', event => { if (!(event.target instanceof ownerWindow.Element) || !event.target.closest('[data-todo-id],[data-project-deadline-id],button')) toggleDay(); });
      head.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleDay(); } });
      const openCreate = () => {
        createDialog?.close();
        createDialog = openTodoCreateDialog({
          date, now: options.now, anchor: head, sharedReminderEditor: true,
          onSubmit: value => {
            ui.captureCalendar(value.title, date, value.reminderAt);
            createDialog = null;
            if (paneBody && activeSection === 'items' && date === selectedDate) paneBody.scrollTop = 0;
          },
        });
      };
      day.addEventListener('contextmenu', event => {
        if ((event.target as Element | null)?.closest('[data-todo-id],[data-project-deadline-id],button:not(.sws-calendar-overview-day-head)')) return;
        event.preventDefault(); openCreate();
      });
      head.addEventListener('keydown', event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault(); event.stopPropagation(); openCreate();
      });
    }
    return week;
  }, month => {
    majorMonth = month;
    anchor = month + '-01';
    overview.root.dataset.calendarMajorMonth = month;
    for (const [date, row] of dayRows) {
      const major = date.slice(0, 7) === month;
      if (row.paintedMajor === major) continue;
      row.day.classList.toggle('is-outside', !major);
      row.day.classList.toggle('is-major-month', major);
      row.paintedMajor = major;
    }
    patchHeader();
  }, () => {
    if (cleanupFrame) ownerWindow.cancelAnimationFrame(cleanupFrame);
    cleanupFrame = ownerWindow.requestAnimationFrame(() => {
      cleanupFrame = 0;
      for (const [date, row] of dayRows) if (!row.day.isConnected) {
        if (activeOverflow?.day === row.day) closeOverflow(false);
        row.closeHover(); dayRows.delete(date); tasksByDate.delete(date);
      }
    });
  }, (event, detail) => {
    // Inspector open/close only animates the workspace column width. Re-project
    // cells solely when that width crosses a real capacity step; yesterday's
    // full-window repaint on every animation frame was the dropped-frame cause.
    if (event !== 'calendar-resize-reconcile') return;
    if (detail?.width) measuredWidth = detail.width; else measureWidth();
    const mode = calendarCellWidthMode(measuredWidth);
    if (mode === reconciledWidthMode) return;
    reconciledWidthMode = mode;
    closeOverflow(false);
    for (const [date, row] of dayRows) if (row.day.isConnected) patchDay(date);
  }, 120);
  overview.viewport.addEventListener('scroll', () => { closeOverflow(false); closeAllRowHover(); }, { passive: true });
  function shiftPeriod(delta: number) {
    closeOverflow(false);
    closeAllRowHover();
    const date = adjacentCalendarMonth(anchor, delta);
    controller.scrollToDate(date);
    patchHeader();
  }
  function revealDate(date: string) {
    closeOverflow(false);
    closeAllRowHover();
    controller.scrollToDate(calendarRevealWeek(date, Number(overview.viewport.dataset.visibleWeeks) || 3));
    if (pane) openDay(date, activeSection);
    else selectedDate = date;
    patchHeader();
  }
  function patchHeader() {
    if (root.hidden || disposed) return;
    const context = parent.closest('.smart-homepage-root')?.querySelector<HTMLElement>('.sws-page-context'); if (!context) return;
    context.hidden = false; context.removeClass('is-page-identity'); context.addClass('is-calendar-context', 'sws-p3-calendar-toolbar');
    context.closest('.smart-homepage-header')?.classList.add('is-calendar-header', 'sws-p3-calendar-header');
    if (!controls?.period.isConnected) {
      context.empty(); controls = createCalendarHeaderControls(context, calendarPeriodLabel(anchor, 'month'), perspective, true);
      controls.previous.addEventListener('click', () => shiftPeriod(-1)); controls.next.addEventListener('click', () => shiftPeriod(1));
      controls.today.addEventListener('click', () => revealDate(options.today()));
      controls.period.addEventListener('click', () => {
        if (monthPicker) { monthPicker.dispose(); return; }
        monthPicker=openSharedDatePicker({ anchor: controls!.period, currentDate: anchor, granularity:'month', onClose:()=>{monthPicker=undefined;}, onConfirm: date=>{
          if (!date) return; const year=Number(date.slice(0,4)), month=Number(date.slice(5,7));
          revealDate(calendarAnchorForMonth(selectedDate, year, month));
        }});
      });
      for (const [value, button] of controls.perspectives) button.addEventListener('click', () => setPerspective(value));
      controls.display.addEventListener('click', showDisplayMenu);
    }
    controls.period.textContent = calendarPeriodLabel(anchor, 'month');
    controls.period.title = controls.period.textContent;

    for (const [value, button] of controls.perspectives) {
      const active = value === perspective;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    controls.display.classList.toggle('is-filtered', emphasisOnly && perspective !== 'review');
    controls.display.setAttribute('aria-label', t('calendar.display') + (emphasisOnly && perspective !== 'review' ? ' · ' + t('calendar.emphasisOnly') : ''));
    controls.display.classList.toggle('is-active', perspective === 'review' || showKeyEvents || showProjectDeadlines);
  }
  function setPerspective(next: CalendarPerspective) {
    if (next === perspective) return;
    perspectiveMotion?.cancel();
    const direction = next === 'review' ? -1 : 1;
    const motion = captureCalendarPerspectiveMotion(stage, direction);
    perspectiveMotion = motion;
    closeOverflow(false); closeAllRowHover(); perspective = next; root.dataset.calendarPerspective = next; overview.root.dataset.calendarPerspective = next;
    reindexTasks();
    syncDayScope();
    patchDayDeadlines();
    // rerenderAtDate remounts every retained week; each new cell is projected
    // during construction, so a second full pass would only repeat that work.
    controller.rerenderAtDate(selectedDate, next === 'review');
    patchHeader();
    motion?.play();
  }
  function parkSurface() { options.taskSurface.hidden = true; parent.append(options.taskSurface); }
  function patchDayDeadlines(): void {
    if (!paneBody || activeSection !== 'items') return;
    paneBody.querySelector('.sws-calendar-day-deadlines')?.remove();
    if (perspective === 'review') return;
    const deadlines = deadlinesOn(selectedDate);
    if (!deadlines.length) return;
    const section = paneBody.createDiv('sws-calendar-project-deadlines sws-calendar-day-deadlines');
    const heading = section.createDiv('sws-p3-calendar-deadline-heading');
    heading.createEl('h3', { text: t("calendar.projectDeadline") });
    heading.createSpan({ text: String(deadlines.length), cls: 'sws-p3-calendar-deadline-count' });
    deadlines.forEach(deadline => {
      const button = section.createEl('button', {
        cls: 'sws-calendar-project-deadline sws-calendar-detail-deadline',
        attr: { type: 'button', 'data-project-deadline-id': deadline.id, 'aria-label': t('calendar.projectDeadline') + ' · ' + deadline.projectName + ' · ' + selectedDate }
      });
      const copy = button.createSpan('sws-p3-calendar-deadline-copy');
      copy.createSpan({ text: t("calendar.projectDeadline"), cls: 'sws-p3-calendar-deadline-kind' });
      copy.createEl('strong', { text: deadline.projectName, cls: 'sws-p3-calendar-deadline-name' });
      button.createSpan({ text: selectedDate.slice(5), cls: 'sws-p3-calendar-deadline-date' });
      button.disabled = !options.onSelectProjectDeadline;
      if (options.onSelectProjectDeadline) button.addEventListener('click', () => selectProjectDeadline(deadline));
    });
  }
  function closeDay() {
    rememberSectionScroll();
    sectionMotion?.cancel(); sectionMotion = undefined;
    const previous = selectedDate;
    closeOverflow(false); closeAllRowHover(); historyGeneration++; releaseDiaryRender();
    const closing = pane?.inspector;
    pane = undefined; paneBody = undefined; historyBody = undefined; inspectorTabs = undefined;
    // The workspace keeps the exiting panel inert until the grid finishes.
    // A rapid reopen may already have moved the shared list to another day.
    options.setDayAvailable(false, closing ? () => {
      if (closing.contains(options.taskSurface)) parkSurface();
      closing.remove();
    } : undefined);
    ui.select(null); patchDay(previous);
  }
  function showSection(section: typeof activeSection, animate = false) {
    if (!paneBody || !pane) return;
    const animateModeChange = animate && section !== activeSection;
    const generation = ++historyGeneration, body = paneBody;
    rememberSectionScroll();
    sectionMotion?.cancel(); sectionMotion = undefined;
    releaseDiaryRender();
    activeSection = section; body.dataset.inspectorSection = section;
    if (inspectorTabs) {
      inspectorTabs.items.setAttribute('aria-pressed', String(section === 'items'));
      inspectorTabs.diary.setAttribute('aria-pressed', String(section === 'diary'));
      inspectorTabs.source.hidden = section !== 'diary' || !options.openDiarySource || !options.getDiarySource?.(selectedDate);
    }
    if (section === 'items') {
      historyBody?.remove(); historyBody = undefined;
      body.removeAttribute('aria-busy'); body.removeAttribute('inert');
      body.append(options.taskSurface); options.taskSurface.hidden = false;
      patchDayDeadlines();
      presentSection(body, 'items', animateModeChange);
      return;
    }
    if (!options.readHistory) return;
    parkSurface(); body.setAttribute('aria-busy', 'true'); body.setAttribute('inert', '');
    historyBody?.remove(); historyBody = undefined;
    if (!historyBody) historyBody = body.createDiv({ text: t("calendar.loading"), cls: 'sws-calendar-loading' });
    const date = selectedDate;
    const staging = createDetachedEl(root.ownerDocument, 'div'); staging.className = 'sws-calendar-day-panel sws-calendar-diary-markdown markdown-rendered';
    void options.readHistory(date).then(async day => {
      if (generation !== historyGeneration || disposed || !body.isConnected) return;
      if (date <= options.today() && options.saveKeyEvent) renderEventForm(staging, date, day);
      const markdown = day.markdown;
      if (!markdown.trim()) staging.createDiv({ text: t("calendar.noDailyNoteContent"), cls: 'smart-homepage-muted' });
      else if (options.renderDiaryMarkdown) {
        const rendered = await options.renderDiaryMarkdown(markdown, staging, date);
        if (generation !== historyGeneration || disposed || !body.isConnected) {
          rendered?.dispose();
          return;
        }
        diaryRender = rendered;
        if (rendered?.sourcePath) staging.dataset.sourcePath = rendered.sourcePath;
      }
      else staging.createEl('pre', { text: markdown });
      if (generation !== historyGeneration || disposed || !body.isConnected) return;
      const sourcePath = staging.dataset.sourcePath || options.getDiarySource?.(date);
      if (sourcePath && options.openDiaryLink) {
        staging.addEventListener('click', event => {
          const anchor = (event.target as Element | null)?.closest?.('a.internal-link');
          const link = anchor?.getAttribute('data-href') || anchor?.getAttribute('href');
          if (!link) return;
          event.preventDefault();
          event.stopPropagation();
          const selection = staging.ownerDocument.getSelection();
          if (selection && !selection.isCollapsed && staging.contains(selection.anchorNode)) return;
          options.openDiaryLink?.(link, sourcePath, event.ctrlKey || event.metaKey);
        }, { capture: true });
      }
      historyBody?.remove(); historyBody = staging; body.append(staging); body.removeAttribute('aria-busy'); body.removeAttribute('inert'); presentSection(body, 'diary', animateModeChange);
    }).catch(() => {
      if (generation !== historyGeneration || disposed || !body.isConnected) return;
      staging.createDiv({ text: t("calendar.loadError"), cls: 'smart-homepage-muted' });
      staging.createEl('button', { text: t("habits.retry"), attr: { type: 'button' } }).addEventListener('click', () => showSection(section));
      historyBody?.remove(); historyBody = staging; body.append(staging); body.removeAttribute('aria-busy'); body.removeAttribute('inert'); presentSection(body, 'diary', animateModeChange);
    });
  }
  let refreshEvents: ((date: string, titles: string[]) => void) | undefined;
  function renderEventForm(parent: HTMLElement, date: string, day: DiaryHistory) {
    const section = parent.createDiv('sws-diary-key-events');
    section.createEl('h4', { text: t("calendar.keyEvents") });
    const list = section.createEl('ul');
    const form = section.createEl('form');
    const field = form.createEl('input', { attr: { type: 'text', placeholder: t("calendar.addKeyEventPlaceholder"), 'aria-label': t("calendar.keyEventTitle"), required: '' } });
    const submit = form.createEl('button', { cls: 'clickable-icon', attr: { type: 'submit' } });
    const message = section.createDiv({ attr: { role: 'status' } });
    let editing: KeyEventEdit | undefined;
    let addDraft = '';
    let queue = Promise.resolve();

    function setMode(edit?: KeyEventEdit) {
      editing = edit;
      const label = edit ? t("calendar.saveChanges") : t("calendar.addKeyEvent");
      submit.setAttribute('aria-label', label);
      submit.title = label;
      setIcon(submit, edit ? 'check' : 'arrow-up');
      field.placeholder = edit ? t("calendar.editKeyEvent") : t("calendar.addKeyEventPlaceholder");
      for (const [index, item] of Array.from(list.children).entries()) {
        item.classList.toggle('is-editing', index === edit?.index);
      }
    }
    function renderList(titles: string[]) {
      list.empty();
      list.hidden = !titles.length;
      titles.forEach((title, index) => {
        const button = list.createEl('li').createEl('button', { text: title, cls: 'sws-key-event-title', attr: { type: 'button', title: t("calendar.editKeyEvent") } });
        button.onclick = () => {
          if (!editing) addDraft = field.value;
          setMode({ index, title });
          field.value = title;
          field.focus();
          field.select();
        };
      });
      setMode(editing);
    }
    refreshEvents = (current, titles) => {
      if (date === current && section.isConnected) renderList(titles);
    };
    renderList(day.keyEvents);
    field.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape' && editing) {
        event.preventDefault();
        event.stopPropagation();
        field.value = addDraft;
        setMode();
      }
    };
    // Keep mouse submission on the same caret as keyboard submission.
    submit.onmousedown = event => event.preventDefault();
    function save(title: string, edit?: KeyEventEdit) {
      queue = queue.then(async () => {
        try {
          const titles = await options.saveKeyEvent!(date, title, edit);
          if (disposed) return;
          const row = dayRows.get(date);
          if (row) {
            row.readVersion++;
            row.keyEventsLoaded = row.keyEventsLoading = false;
            patchDay(date);
          }
          if (historyBody !== parent || date !== selectedDate || activeSection !== 'diary') return;
          renderList(titles);
          if (inspectorTabs) inspectorTabs.source.hidden = !options.openDiarySource || !options.getDiarySource?.(date);
        } catch (error) {
          if (!section.isConnected) return;
          const failure = message.createDiv();
          failure.createSpan({ text: error instanceof Error ? error.message : t("focus.saveFailed") });
          if (!field.value && !editing && !edit) {
            field.value = title;
            form.addEventListener('submit', () => failure.remove(), { once: true });
          } else {
            const retry = failure.createEl('button', { text: t("habits.retry"), attr: { type: 'button', title } });
            retry.onclick = () => {
              failure.remove();
              save(title, edit);
            };
          }
        }
      });
    }
    form.onsubmit = event => {
      event.preventDefault();
      const title = field.value.trim(), edit = editing;
      if (!title) return;
      field.value = edit ? addDraft : '';
      setMode();
      field.focus();
      save(title, edit);
    };
  }
  function openDay(date: string, section = activeSection) {
    closeOverflow(false); closeAllRowHover();
    const previous = selectedDate;
    selectedDate = date; historyGeneration++; releaseDiaryRender();
    if (!pane) {
      pane = createCalendarDayInspectorFrame(options.sidebar, true);
      const tabs = pane.header.createDiv('sws-p3-calendar-inspector-switcher');
      tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', t("calendar.dayContent"));
      const items = tabs.createEl('button', { cls: 'sws-p3-calendar-inspector-tab', attr: { type: 'button', 'data-inspector-items': 'true', 'aria-label': t("navigation.tasks"), title: t("navigation.tasks"), 'aria-pressed': 'true' } });
      setIcon(items, 'list-todo');
      const diary = tabs.createEl('button', { cls: 'sws-p3-calendar-inspector-tab', attr: { type: 'button', 'data-inspector-diary': 'true', 'aria-label': t("calendar.dailyNote"), title: t("calendar.dailyNote"), 'aria-pressed': 'false' } });
      const source = tabs.createEl('button', { cls: 'sws-p3-calendar-inspector-tab sws-p3-calendar-diary-source',
        attr: { type: 'button', 'aria-label': t("calendar.openDailyNoteSource"), title: t("calendar.openDailyNoteSource") } });
      source.hidden = true;
      setIcon(source, 'arrow-up-right');
      source.addEventListener('click', () => {
        const path = options.getDiarySource?.(selectedDate);
        if (activeSection === 'diary' && path) options.openDiarySource?.(path);
      });
      setIcon(diary, 'book-open');
      items.addEventListener('click', () => showSection('items', true));
      diary.addEventListener('click', () => showSection('diary', true));
      diary.disabled = !options.readHistory;
      inspectorTabs = { items, diary, source };
      paneBody = pane.inspector.createDiv('sws-calendar-inspector-body');
    }
    pane.title.textContent = date; pane.inspector.setAttribute('aria-label', t("calendar.detailsForDate", { date }));
    syncDayScope();
    if (ui.selectedId) ui.select(null);
    showSection(section);
    options.setDayAvailable(true);
    // Only the deselected and selected cells change; the rest of the window is untouched.
    if (previous !== date) patchDay(previous);
    patchDay(date);
  }
  function openTask(date: string, id: string) {
    const sameTaskList = Boolean(pane) && date === selectedDate && activeSection === 'items';
    if (!sameTaskList) openDay(date, 'items');
    else { closeOverflow(false); closeAllRowHover(); }
    options.selectTask(id, sameTaskList);
  }
  return {
    root, patchHeader, applyDisplay, openCurrentDay: () => openDay(selectedDate, 'items'), closeCurrentDay: closeDay,
    refreshDiarySources(colors: Record<string, string>, display: CalendarDisplayPatch) {
      // Calendar preferences and diary locations share the settings refresh.
      for (const [key, color] of Object.entries(colors)) {
        root.style.setProperty('--sws-calendar-color-' + key, color);
        options.sidebar.style.setProperty('--sws-calendar-color-' + key, color);
      }
      applyDisplay(display);
      // Source changes invalidate diary reads, not the live task list, its
      // draft, the selected day, or the calendar's scroll position.
      for (const row of dayRows.values()) {
        row.readVersion++;
        row.keyEvents = [];
        row.keyEventsLoaded = row.keyEventsLoading = false;
      }
      if (!root.hidden) {
        closeAllRowHover();
        patchRows();
        if (pane && activeSection === 'diary') showSection('diary');
      }
    },
    updateKeyEvents(date: string, titles: string[]) {
      if (disposed) return;
      const row = dayRows.get(date);
      if (row) {
        row.readVersion++;
        row.keyEventsLoaded = false;
        row.keyEventsLoading = false;
        if (row.day.isConnected) patchDay(date);
      }
      refreshEvents?.(date, titles);
    },
    openDate(date: string, schedule = false) {
      // Review uses completion dates and can filter out unfinished tasks.
      if (schedule) setPerspective('schedule');
      controller.scrollToDate(calendarRevealWeek(date, Number(overview.viewport.dataset.visibleWeeks) || 3));
      openDay(date, 'items');
    },
    update() {
      if (disposed || root.hidden || renderedVersion === ui.projectionVersion) return;
      reindexTasks();
      if (overflowActionDepth === 0) closeOverflow(false);
      closeAllRowHover();
      patchRows();
    },
    show() { root.hidden = false; reindexTasks(); controller.reconcile(); patchRows(); void refreshProjectDeadlines(); if (pane) openDay(selectedDate, activeSection); patchHeader(); },
    hide() { monthPicker?.dispose(); if (root.hidden) return; perspectiveMotion?.cancel(); perspectiveMotion = undefined; root.hidden = true; closeDay(); tasksByDate.clear(); deadlineReadGeneration++; },
    dispose() {
      monthPicker?.dispose();
      unsubscribeRecipients?.();
      if (recipientFrame) ownerWindow.cancelAnimationFrame(recipientFrame);
      for (const [key] of sidebarColors) options.sidebar.style.removeProperty(`--sws-calendar-color-${key}`);
      createDialog?.close(); createDialog = null;
      sectionMotion?.cancel(); sectionScroll.clear();
      perspectiveMotion?.cancel(); perspectiveMotion = undefined;
      closeOverflow(false); closeAllRowHover();
      disposed = true; deadlineReadGeneration++; historyGeneration++;
      releaseDiaryRender(); controller.disconnect();
      if (cleanupFrame) ownerWindow.cancelAnimationFrame(cleanupFrame);
      dayRows.clear();
      // An inactive calendar no longer owns the list. A diary settings refresh
      // must not take it back from Today or Inbox and hide all their rows.
      if (pane?.inspector.contains(options.taskSurface)) parkSurface();
      pane?.inspector.remove();
      root.remove();
    },
  };
}
