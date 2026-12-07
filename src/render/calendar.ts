import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { createCalendarWeekScroll, type CalendarWeekScroll } from "./calendar-week-scroll";
import { calendarWeekMonth } from "./calendar-week-window";
import { captureCalendarPerspectiveMotion, type CalendarPerspectiveMotion } from "./calendar-perspective-motion";
import { Menu, Notice, setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import { normalizeCalendarColors } from "../settings/model";
import { renderCalendarHistory } from "./calendar-history";
import {
  calendarDayPresentation, calendarListSection, calendarPeriodLabel, calendarOverviewScheduleOrder, calendarOverviewVisibleSchedule, calendarMovePolicy, calendarWeekDates, calendarRecordPreview, calendarPreviewTodos, projectWeeklyNodes,
  calendarOutlookScheduleOrder, calendarOutlookVisibleSchedule,
  isoWeekNumber, monthAnchor, todoMatchesCalendarFilter, calendarTodoVisibleInCalendar, type CalendarDayCell, type CalendarDaySummary, type CalendarListSection, type CalendarPerspective
} from "../data/calendar";
import { calendarDayMenuActions, calendarTodoMenuPolicy, type CalendarTodoMenuAction } from "../data/calendar-menu";
import { calendarIndexFor } from "../data/calendar-index";
import { loadInboxTodos } from "../data/calendar-mutation";
import { loadProjects, type ProjectItem } from "../data/projects";
import { projectDeadlineCandidates, selectedProjectDeadlines, type CalendarProjectDeadline } from "../data/calendar-project-deadlines";
import { diaryIndexFor } from "../data/diary-index";
import { legacyTodoRetiredForActiveView } from "../data/daily-todo-fence";
import { listDailySidecarDates } from "../data/daily-sidecar";
import { readDailyTodoInstances } from "../data/daily-todo-store";
import { loadDiaryOverviewDate, readTodosForDate } from "../data/diary";
import type { TodaySubTodo, TodayTodo } from "../data/todo-types";
import {
  deriveActiveQueuePresentation,
  isProjectQuantityLeaf,
  projectQuantityPresentation,
  quantityEditorOwnedBy
} from "../data/todo-presentation";
import { addDateOnlyDays, compareDateOnly, parseDateOnly, startOfDateOnlyWeek, todayDateOnly } from "../utils/date";
import { iconButton } from "./shared";
import { renderProgress, updateProgress } from "./progress";
import { attachQueueLiveDrag } from "./queue-live-drag";
import { loadWeeklyPlan } from "../data/weekly-focus";
import { readDailySidecar, type DailyGapSnapshot } from "../data/daily-sidecar";
import { parseKeyEvents, type KeyEvent } from "../data/key-events";
import { calendarReviewMatchingPreset, calendarReviewPresetLayers, calendarReviewTodoRank, calendarReviewTodoVisible, normalizeCalendarReviewLayers, type CalendarReviewLayer, type CalendarReviewPreset } from "../data/calendar-review";
import { TodayQuickAddQueue } from "./today-quick-add";
import { createCalendarWorkspaceElements, createCalendarStage, createCalendarMonthSurface, createCalendarOverviewElements, createCalendarOverviewDay, createCalendarEventStrip, createCalendarHeaderControls, createCalendarDayInspectorFrame } from './calendar-elements';

const INSPECTOR_FILTERS = [["important", "仅看要事"], ["project", "项目"], ["ordinary", "普通"], ["completed", "已完成"]] as const;
const LIST_SECTIONS: Array<[CalendarListSection, string]> = [
  ["inbox", "待办箱"], ["overdue", "逾期"], ["today", "今天"], ["tomorrow", "明天"],
  ["next-seven", "未来7日"], ["later", "稍后"], ["completed", "已完成"]
];
const daySummaryByCell = new WeakMap<HTMLElement, CalendarDaySummary | undefined>();
interface OverviewDayState {
  root: HTMLElement;
  eventArea: HTMLElement;
  recordArea: HTMLElement;
  all: OverviewScheduleItem[];
  ordered: OverviewScheduleItem[];
  nodes: Map<string, HTMLElement>;
  more?: HTMLElement;
  popover?: HTMLElement;
  keyEvents: KeyEvent[];
  recordRows: number;
  capacity: number;
}
const overviewDayState = new WeakMap<HTMLElement, OverviewDayState>();
let activeOverviewOverflow: { close: () => void } | undefined;
type CalendarDeadlineMap = ReadonlyMap<string, CalendarProjectDeadline[]>;
type CalendarDiaryEntries = Awaited<ReturnType<ReturnType<typeof diaryIndexFor>["entries"]>>;
export interface CalendarMonthModel {
  anchorMonth: string;
  selectedDate: string;
  visibleDates: readonly string[];
  cells: readonly CalendarDayCell[];
  perspective: CalendarPerspective;
  index: ReadonlyMap<string, CalendarDaySummary>;
  projects: ProjectItem[];
  entries: CalendarDiaryEntries;
  candidates: CalendarProjectDeadline[];
  deadlineMap: CalendarDeadlineMap;
  selectedIds: string;
  enabled: boolean;
}
interface OverviewCapacityController {
  reconcile: () => void;
  disconnect: () => void;
  patchTodo?: (date: string, todo: TodayTodo) => void;
  scrollToDate?: CalendarWeekScroll["scrollToDate"];
  firstDate?: CalendarWeekScroll["firstDate"];
  setPerspective?: (perspective: CalendarPerspective, date: string) => void;
}

interface NativeTooltipGuard {
  disconnect: () => void;
}

interface CalendarShellState {
  monthPicker?: SharedDatePickerHandle;
  model: CalendarMonthModel;
  modelRequestGeneration: number;
  overviewCapacity?: OverviewCapacityController;
  inspectorCloseGeneration?: number;
  escapeCleanup?: () => void;
  activeStage?: HTMLElement;
  perspectiveMotion?: CalendarPerspectiveMotion;
  perspectiveGeneration?: number;
  perspectiveFrame?: number;
}

const calendarShellStates = new WeakMap<HTMLElement, CalendarShellState>();

interface CalendarDataSnapshot {
  index: ReadonlyMap<string, CalendarDaySummary>;
  projects: ProjectItem[];
  entries: CalendarDiaryEntries;
  candidates: CalendarProjectDeadline[];
}

interface CalendarDataCacheEntry {
  data?: CalendarDataSnapshot;
  promise?: Promise<CalendarDataSnapshot>;
}

const calendarDataCache = new WeakMap<SmartHomepagePlugin, CalendarDataCacheEntry>();

interface WeekWorkspaceSnapshot {
  model: CalendarMonthModel;
  weekStart: string;
  plan: Awaited<ReturnType<typeof loadWeeklyPlan>>;
}

interface WeekWorkspaceCacheEntry {
  data?: WeekWorkspaceSnapshot;
  promise?: Promise<WeekWorkspaceSnapshot>;
  dirty: boolean;
}

const weekWorkspaceCache = new WeakMap<SmartHomepagePlugin, WeekWorkspaceCacheEntry>();

export function weekWorkspaceCacheStatus(plugin: SmartHomepagePlugin): "hit" | "stale" | "miss" {
  const cached = weekWorkspaceCache.get(plugin);
  return !cached?.data ? "miss" : cached.dirty ? "stale" : "hit";
}

export function invalidateWeekWorkspaceData(plugin: SmartHomepagePlugin): void {
  const cached = weekWorkspaceCache.get(plugin);
  if (cached) cached.dirty = true;
  else weekWorkspaceCache.set(plugin, { dirty: true });
}

export async function prefetchWeekWorkspaceData(plugin: SmartHomepagePlugin): Promise<void> {
  await ensureWeekWorkspaceSnapshot(plugin, false);
}

export function invalidateCalendarWorkspaceData(plugin: SmartHomepagePlugin): void {
  calendarDataCache.delete(plugin);
  invalidateWeekWorkspaceData(plugin);
}

export async function prefetchCalendarWorkspaceData(plugin: SmartHomepagePlugin): Promise<void> {
  await ensureCalendarDataSnapshot(plugin);
}

export function disposeCalendarWorkspace(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".sws-calendar-workspace").forEach((workspace) => {
    const state = calendarShellStates.get(workspace);
    state?.monthPicker?.dispose();
    state?.overviewCapacity?.disconnect();
    state?.perspectiveMotion?.cancel();
    if (state?.perspectiveFrame) workspace.ownerDocument.defaultView?.cancelAnimationFrame(state.perspectiveFrame);
    state?.escapeCleanup?.();
    calendarShellStates.delete(workspace);
  });
}
const calendarPerspectiveStates = new WeakMap<SmartHomepagePlugin, CalendarPerspective>();
function reviewDisplayFor(plugin: SmartHomepagePlugin): Set<CalendarReviewLayer> {
  return new Set(normalizeCalendarReviewLayers(plugin.settings.calendarReviewDisplayLayers));
}

function calendarPerspectiveFor(plugin: SmartHomepagePlugin): CalendarPerspective {
  return calendarPerspectiveStates.get(plugin) ?? "natural";
}

export async function renderCalendarWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement): Promise<void> {
  plugin.renderInstrumentation.increment("calendar-workspace-render");
  plugin.calendarView = "month";
  plugin.calendarMonthPresentation = "overview";
  const colors = normalizeCalendarColors(plugin.settings.calendarColors);
  const { root } = createCalendarWorkspaceElements(parent, colors, calendarPerspectiveFor(plugin));
  const model = await loadCalendarModel(plugin);

  const state: CalendarShellState = { model, modelRequestGeneration: 0 };
  calendarShellStates.set(root, state);
  bindCalendarWorkspaceEscape(plugin, root, state);
  root.addEventListener("click", (event) => {
    if (!plugin.calendarDayInspectorOpen || plugin.calendarDayInspectorPinned) return;
    if (!(event.target instanceof Element)) return;
    if (event.target.closest(".sws-calendar-overview-day, .sws-calendar-day-inspector, .sws-calendar-hover-preview, button, a")) return;
    closeCalendarInspector(plugin, root, state);
  });
  await renderCalendarStage(plugin, root, state);
}

export function patchCalendarHeaderContext(plugin: SmartHomepagePlugin, pageRoot: HTMLElement, calendarRoot: HTMLElement): void {
  const context = pageRoot.querySelector<HTMLElement>(".sws-page-context");
  if (!context) return;
  const state = calendarShellStates.get(calendarRoot);
  state?.monthPicker?.dispose();
  context.empty();
  context.hidden = false;
  context.addClass("is-calendar-context");
  context.closest(".smart-homepage-header")?.classList.add("is-calendar-header");

  const { previous, period, today, next, perspectives, display } = createCalendarHeaderControls(context, calendarPeriodLabel(plugin.calendarAnchorDate, "month"), calendarPerspectiveFor(plugin));
  previous.addEventListener("click", () => void shiftCalendarPerspectivePeriod(plugin, calendarRoot, -1));
  period.addEventListener("click", () => {
    if (!state) return;
    if (state.monthPicker) { state.monthPicker.dispose(); return; }
    state.monthPicker = openSharedDatePicker({ anchor: period, currentDate: plugin.calendarAnchorDate, granularity: 'month',
      onClose: () => { state.monthPicker = undefined; }, onConfirm: async date => {
        if (!date) return;
        await plugin.setCalendarPeriodMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
        context.querySelector<HTMLButtonElement>('.sws-header-calendar-period')?.focus({ preventScroll: true });
      } });
  });
  today.addEventListener("click", () => void resetCalendarPerspectiveToToday(plugin, calendarRoot));
  next.addEventListener("click", () => void shiftCalendarPerspectivePeriod(plugin, calendarRoot, 1));

  perspectives.forEach((button, value) => {
    button.addEventListener("click", () => void setCalendarPerspective(plugin, calendarRoot, value));
  });
  display.addEventListener("click", (event) => showCalendarDisplayMenu(plugin, event));
}

/** First-class Week route projection; it reuses the Calendar/Project facts and
 * weekly-plan owner without creating another Todo or progress store. */
export async function renderTacticalWeekWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement): Promise<string> {
  const snapshot = await ensureWeekWorkspaceSnapshot(plugin, true);
  // The first-class Week route is always the real current week; browsing a past
  // month in Calendar must not silently turn “本周” into a historical read-only week.
  return renderWeek(plugin, parent, snapshot.model, todayDateOnly(), snapshot);
}

export async function refreshTacticalWeekWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement): Promise<void> {
  const current = root.querySelector<HTMLElement>(".sws-weekly-execution-workspace");
  if (plugin.workspaceLevel !== "week" || !current) return;
  const staging = document.createElement("div");
  const context = await renderTacticalWeekWorkspace(plugin, staging);
  if (plugin.workspaceLevel !== "week" || !current.isConnected) return;
  const fresh = staging.querySelector<HTMLElement>(".sws-weekly-execution-workspace");
  if (!fresh) return;
  current.replaceWith(fresh);
  const pageContext = root.querySelector<HTMLElement>(".sws-page-context");
  if (pageContext) {
    pageContext.empty();
    pageContext.hidden = false;
    if (context) {
      pageContext.createSpan({ text: "本周", cls: "sws-page-context-label" });
      pageContext.createSpan({ text: context, cls: "sws-page-context-value" });
      pageContext.setAttr("title", `本周 · ${context}`);
    }
  }
}

export async function refreshCalendarStage(plugin: SmartHomepagePlugin, root: HTMLElement): Promise<void> {
  const state = calendarShellStates.get(root);
  if (!state) {
    const parent = root.parentElement;
    if (!parent) return;
    const staging = document.createElement("div");
    await renderCalendarWorkspace(plugin, staging);
    root.replaceWith(staging.firstElementChild!);
    return;
  }
  const request = ++state.modelRequestGeneration;
  const model = await loadCalendarModel(plugin);
  if (request !== state.modelRequestGeneration || !root.isConnected) return;
  state.model = model;
  updateCalendarToolbar(plugin, root);
  await renderCalendarStage(plugin, root, state);
}

async function ensureCalendarDataSnapshot(plugin: SmartHomepagePlugin): Promise<CalendarDataSnapshot> {
  const cached = calendarDataCache.get(plugin);
  if (cached?.data) return cached.data;
  if (cached?.promise) return cached.promise;

  const entry: CalendarDataCacheEntry = {};
  const promise = (async (): Promise<CalendarDataSnapshot> => {
    plugin.renderInstrumentation.increment("calendar-vault-read");
    const index = await calendarIndexFor(plugin.app).snapshot(plugin.settings);
    plugin.renderInstrumentation.increment("calendar-project-load");
    const projects = await loadProjects(plugin.app, plugin.settings);
    plugin.renderInstrumentation.increment("calendar-vault-read");
    const entries = [...await diaryIndexFor(plugin.app).entries(plugin.settings)];
    {
      const owned = new Set(entries.map((item) => item.file.basename));
      const sidecarOnlyDates = (await listDailySidecarDates(plugin.app)).filter((date) => !owned.has(date));
      const sidecarOnly = await Promise.all(sidecarOnlyDates.map(async (date) => {
        const todos = await readDailyTodoInstances(plugin.app, plugin.settings, date);
        return todos.length ? { file: todos[0].file, todos, content: "" } : null;
      }));
      entries.push(...sidecarOnly.filter((item): item is NonNullable<typeof item> => item !== null));
    }
    return { index, projects, entries, candidates: projectDeadlineCandidates(projects) };
  })();
  entry.promise = promise;
  calendarDataCache.set(plugin, entry);
  try {
    entry.data = await promise;
    return entry.data;
  } finally {
    delete entry.promise;
  }
}

async function ensureWeekWorkspaceSnapshot(plugin: SmartHomepagePlugin, allowStale: boolean): Promise<WeekWorkspaceSnapshot> {
  let cached = weekWorkspaceCache.get(plugin);
  if (!cached) {
    cached = { dirty: true };
    weekWorkspaceCache.set(plugin, cached);
  }
  if (allowStale && cached.data) return cached.data;
  if (!cached.dirty && cached.data) return cached.data;
  if (cached.promise) return cached.promise;

  const promise = (async (): Promise<WeekWorkspaceSnapshot> => {
    const model = await loadCalendarModel(plugin);
    const dates = calendarWeekDates(todayDateOnly());
    const weekStart = dates[0]!;
    const plan = await loadWeeklyPlan(plugin.app, weekStart);
    return { model, weekStart, plan };
  })();
  cached.promise = promise;
  try {
    const data = await promise;
    cached.data = data;
    cached.dirty = false;
    return data;
  } finally {
    delete cached.promise;
  }
}

async function loadCalendarModel(plugin: SmartHomepagePlugin): Promise<CalendarMonthModel> {
  const anchor = monthAnchor(plugin.calendarAnchorDate);
  const perspective = calendarPerspectiveFor(plugin);
  const cells = calendarWeekDates(plugin.calendarAnchorDate).map((date): CalendarDayCell => ({ date, day: parseDateOnly(date)!.day, inMonth: true, today: date === todayDateOnly(), selected: date === plugin.calendarSelectedDate, isoWeek: isoWeekNumber(date) }));
  const { index, projects, entries, candidates } = await ensureCalendarDataSnapshot(plugin);
  const retired = legacyTodoRetiredForActiveView(plugin.app.vault.adapter);
  const visibleIndex = retired ? new Map([...index].map(([date, item]): [string, CalendarDaySummary] => [date, {
    ...item, openTodoCount: 0, importantOpenTodoCount: 0, completedTodoCount: 0, topOpenTodos: []
  }])) : index;
  const visibleEntries = retired ? entries.map(item => ({ ...item, todos: [] })) : entries;
  const selectedDeadlines = selectedProjectDeadlines(candidates, [], plugin.settings.calendarProjectDeadlinesEnabled);
  const deadlineMap = groupProjectDeadlines(selectedDeadlines);
  const model: CalendarMonthModel = {
    anchorMonth: anchor,
    selectedDate: plugin.calendarSelectedDate,
    visibleDates: cells.map((cell) => cell.date),
    cells,
    perspective,
    index: visibleIndex, projects, entries: visibleEntries, candidates, deadlineMap, selectedIds: "",
    enabled: plugin.settings.calendarProjectDeadlinesEnabled
  };
  plugin.renderInstrumentation.increment("calendar-month-model-build");
  return model;
}

async function renderCalendarStage(plugin: SmartHomepagePlugin, root: HTMLElement, state: CalendarShellState): Promise<void> {
  const content = root.querySelector<HTMLElement>(".sws-calendar-content") ?? root;
  const stage = state.activeStage ?? createCalendarStage(content);
  state.activeStage = stage;
  const firstDate = state.overviewCapacity?.firstDate?.();
  state.overviewCapacity?.disconnect();
  stage.empty();
  stage.dataset.calendarView = plugin.calendarView;
  if (plugin.calendarView === "month") {
    const surface = createCalendarMonthSurface(stage);
    state.overviewCapacity = renderOverview(plugin, surface, state.model.entries, state.model.deadlineMap, state.model.perspective);
    if (firstDate) stage.win.requestAnimationFrame(() => state.overviewCapacity?.scrollToDate?.(firstDate));
    await patchDayInspector(plugin, root, state);
  } else if (plugin.calendarView === "week") await renderWeek(plugin, stage, state.model);
  else await renderList(plugin, stage, state.model.index, state.model.deadlineMap);
}

export async function patchCalendarSelection(plugin: SmartHomepagePlugin, root: HTMLElement, selectionSequence = plugin.calendarSelectionSequence): Promise<void> {
  const workspace = root.querySelector<HTMLElement>(".sws-calendar-workspace");
  if (!workspace || plugin.calendarView !== "month") return;
  const state = calendarShellStates.get(workspace);
  const stage = state?.activeStage;
  if (plugin.calendarDayInspectorOpen && !stage?.querySelector(`.sws-calendar-overview-day[data-calendar-date="${plugin.calendarSelectedDate}"]`)) {
    state?.overviewCapacity?.scrollToDate?.(plugin.calendarSelectedDate);
  }
  patchCalendarSelectedCell(stage, plugin.calendarSelectedDate);
  if (state) await patchDayInspector(plugin, workspace, state, selectionSequence);
}

function patchCalendarSelectedCell(stage: HTMLElement | undefined, date: string): void {
  stage?.querySelectorAll<HTMLElement>(".sws-calendar-overview-day.is-selected").forEach((cell) => cell.removeClass("is-selected"));
  stage?.querySelector<HTMLElement>(`.sws-calendar-overview-day[data-calendar-date="${date}"]`)?.addClass("is-selected");
}

/** Explicit navigation from the period picker and existing commands uses the
 * live native scroll owner rather than loading/replacing a month page. */
export function scrollCalendarToDate(plugin: SmartHomepagePlugin, root: HTMLElement, date: string): boolean {
  const workspace = root.querySelector<HTMLElement>(".sws-calendar-workspace");
  const state = workspace && calendarShellStates.get(workspace);
  const controller = state?.overviewCapacity;
  if (!controller?.scrollToDate) return false;
  state?.perspectiveMotion?.cancel();
  controller.scrollToDate(date);
  void patchCalendarSelection(plugin, root);
  return true;
}

export async function refreshCalendarDayData(plugin: SmartHomepagePlugin, root: HTMLElement): Promise<void> {
  const workspace = root.querySelector<HTMLElement>(".sws-calendar-workspace");
  const state = workspace && calendarShellStates.get(workspace);
  const stage = state?.activeStage;
  const surface = stage?.querySelector<HTMLElement>(".sws-calendar-overview-surface");
  if (!workspace || !state || !stage || !surface) return;
  const request = ++state.modelRequestGeneration;
  const model = await loadCalendarModel(plugin);
  if (request !== state.modelRequestGeneration || state.activeStage !== stage || !workspace.isConnected || !surface.isConnected || plugin.calendarView !== "month") return;
  state.model = model;
  await renderCalendarStage(plugin, workspace, state);
  await patchDayInspector(plugin, workspace, state, plugin.calendarSelectionSequence);
}


function closeCalendarInspector(plugin: SmartHomepagePlugin, workspace: HTMLElement, state: CalendarShellState): void {
  if (!plugin.calendarDayInspectorOpen) return;
  plugin.calendarDayInspectorOpen = false;
  plugin.calendarSelectionSequence++;
  void patchDayInspector(plugin, workspace, state);
}

function dismissInspectorInnerLayer(workspace: HTMLElement): boolean {
  const editor = workspace.querySelector<HTMLElement>('.sws-calendar-inspector-editor:not([hidden])');
  const cancel = editor?.querySelector<HTMLButtonElement>('[data-inspector-edit-cancel]');
  if (cancel) { cancel.click(); return true; }
  if (activeOverviewOverflow || workspace.querySelector('.sws-calendar-hover-preview')) {
    dismissCalendarHoverSurfaces(workspace);
    return true;
  }
  return false;
}

function bindCalendarWorkspaceEscape(plugin: SmartHomepagePlugin, workspace: HTMLElement, state: CalendarShellState): void {
  state.escapeCleanup?.();
  const ownerDocument = workspace.ownerDocument;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!workspace.isConnected) {
      state.escapeCleanup?.();
      return;
    }
    if (event.key !== "Escape" || event.isComposing || !plugin.calendarDayInspectorOpen) return;
    if (!workspace.querySelector(".sws-calendar-day-inspector")) return;
    event.stopPropagation();
    event.preventDefault();
    if (dismissInspectorInnerLayer(workspace)) return;
    closeCalendarInspector(plugin, workspace, state);
  };
  ownerDocument.addEventListener("keydown", onKeyDown, true);
  state.escapeCleanup = () => {
    ownerDocument.removeEventListener("keydown", onKeyDown, true);
    state.escapeCleanup = undefined;
  };
}

/** One panel instance, owned by workspace content rather than the Month stage. */
async function patchDayInspector(plugin: SmartHomepagePlugin, workspace: HTMLElement, state: CalendarShellState, sequence = plugin.calendarSelectionSequence): Promise<void> {
  const stage = workspace.querySelector<HTMLElement>(".sws-calendar-stage");
  const content = workspace.querySelector<HTMLElement>(".sws-calendar-content");
  if (!stage || !content) return;
  let inspector = content.querySelector<HTMLElement>(".sws-calendar-day-inspector");
  if (!plugin.calendarDayInspectorOpen) {
    const generation = state.inspectorCloseGeneration = (state.inspectorCloseGeneration ?? 0) + 1;
    if (inspector) {
      const focusDate = plugin.calendarSelectedDate;
      const closing = inspector;
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      content.removeClass("is-inspector-pinned");
      const finish = (): void => {
        if (state.inspectorCloseGeneration !== generation || plugin.calendarDayInspectorOpen) return;
        const focusSelector = `.sws-calendar-overview-day[data-calendar-date="${focusDate}"] .sws-calendar-overview-day-head`;
        const focusTarget = workspace.querySelector<HTMLElement>(focusSelector);
        if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
        closing.remove();
        content.removeClass("is-inspector-pinned");
        state.overviewCapacity?.reconcile();
        const settledFocusTarget = workspace.querySelector<HTMLElement>(focusSelector);
        if (settledFocusTarget?.isConnected) settledFocusTarget.focus({ preventScroll: true });
        // The virtual week can replace its visible day row on a following frame,
        // especially at 320px. Restore the new node only when focus fell back to
        // BODY; never steal focus from a subsequent deliberate interaction.
        const restoreAfterVirtualization = (): void => {
          if (state.inspectorCloseGeneration !== generation || plugin.calendarDayInspectorOpen ||
            plugin.calendarSelectedDate !== focusDate || !workspace.isConnected) return;
          if (workspace.ownerDocument.activeElement !== workspace.ownerDocument.body) return;
          workspace.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
        };
        window.requestAnimationFrame(() => {
          restoreAfterVirtualization();
          window.requestAnimationFrame(restoreAfterVirtualization);
        });
      };
      if (reducedMotion) finish();
      else {
        closing.addClass("is-closing");
        closing.setAttribute("inert", "");
        window.setTimeout(finish, 145);
      }
    } else content.removeClass("is-inspector-pinned");
    return;
  }
  state.inspectorCloseGeneration = (state.inspectorCloseGeneration ?? 0) + 1;
  dismissCalendarHoverSurfaces(workspace);
  content.toggleClass("is-inspector-pinned", plugin.calendarDayInspectorPinned);
  if (!plugin.calendarDayInspectorPinned && plugin.calendarDayInspectorPlacementPreference === "auto") {
    const selected = stage.querySelector<HTMLElement>(`.sws-calendar-overview-day[data-calendar-date="${plugin.calendarSelectedDate}"]`);
    const board = stage.getBoundingClientRect();
    const cell = selected?.getBoundingClientRect();
    plugin.calendarDayInspectorLastFloatingPlacement = cell && cell.left + cell.width / 2 > board.left + board.width / 2 ? "left" : "right";
  }
  if (!inspector) {
    const frame = createCalendarDayInspectorFrame(content); inspector = frame.inspector;
    const header = frame.header;
    const place = (placement: "left" | "right"): void => {
      plugin.calendarDayInspectorPinned = false;
      plugin.calendarDayInspectorPlacementPreference = placement;
      plugin.calendarDayInspectorLastFloatingPlacement = placement;
      void patchDayInspector(plugin, workspace, state);
    };
    const left = iconButton(header, "chevron-left", "详情靠左");
    left.dataset.inspectorPlaceLeft = "true";
    left.addEventListener("click", () => place("left"));
    const right = iconButton(header, "chevron-right", "详情靠右");
    right.dataset.inspectorPlaceRight = "true";
    right.addEventListener("click", () => place("right"));
    const pin = iconButton(header, "pin", "固定日详情");
    pin.dataset.inspectorPin = "true";
    pin.addEventListener("click", () => { plugin.calendarDayInspectorPinned = !plugin.calendarDayInspectorPinned; void patchDayInspector(plugin, workspace, state); });
    iconButton(header, "x", "关闭日详情").addEventListener("click", () => closeCalendarInspector(plugin, workspace, state));
    const tabs = inspector.createDiv("sws-calendar-inspector-tabs");
    const items = tabs.createEl("button", { text: "待办", attr: { type: "button", "data-inspector-items": "true" } });
    items.addEventListener("click", () => {
      plugin.calendarDayInspectorSection = "items";
      if (plugin.calendarFilter === "all") void patchDayInspector(plugin, workspace, state);
      else void plugin.setCalendarFilter("all");
    });
    const recordTab = tabs.createEl("button", { text: "实录", attr: { type: "button", "data-inspector-record": "true" } });
    recordTab.addEventListener("click", () => {
      plugin.calendarDayInspectorSection = "record";
      void patchDayInspector(plugin, workspace, state);
    });
    const reflectionTab = tabs.createEl("button", { text: "思论", attr: { type: "button", "data-inspector-reflection": "true" } });
    reflectionTab.addEventListener("click", () => {
      plugin.calendarDayInspectorSection = "reflection";
      void patchDayInspector(plugin, workspace, state);
    });
    const more = tabs.createEl("button", { text: "…", cls: "sws-calendar-inspector-overflow", attr: { type: "button", "aria-label": "更多日详情分类", "data-inspector-overflow": "true" } });
    more.addEventListener("click", (event) => {
      const menu = new Menu();
      INSPECTOR_FILTERS.forEach(([filter, label]) => menu.addItem((item) => item.setTitle(label).setChecked(plugin.calendarDayInspectorSection === "items" && plugin.calendarFilter === filter).onClick(() => {
        plugin.calendarDayInspectorSection = "items";
        if (plugin.calendarFilter === filter) void patchDayInspector(plugin, workspace, state);
        else void plugin.setCalendarFilter(filter);
      })));
      const selectedDate = plugin.calendarSelectedDate;
      if (state.model.index.get(selectedDate)?.hasLockedOutcome && !plugin.isCalendarCorrectionActive(selectedDate)) {
        menu.addSeparator();
        menu.addItem((item) => item.setTitle("修正历史").onClick(() => plugin.requestCalendarHistoryCorrection(selectedDate)));
      }
      if (calendarPerspectiveFor(plugin) === "review" && selectedDate <= todayDateOnly()) {
        const selectedEntry = state.model.entries.find((entry) => entry.file.basename === selectedDate);
        const isLeave = /^日状态:\s*(?:请假|"请假")\s*$/m.test(selectedEntry?.content ?? "");
        menu.addSeparator();
        menu.addItem((item) => item
          .setTitle(isLeave ? "恢复为正常日" : "标记为请假")
          .onClick(() => void plugin.setCalendarDayState(selectedDate, isLeave ? "normal" : "leave")));
      }
      menu.showAtMouseEvent(event);
    });
    inspector.createDiv("sws-calendar-inspector-body");
  }
  if (plugin.calendarDayInspectorPinned && !content.querySelector(".sws-calendar-inspector-split-handle")) {
    const storedRatio = plugin.settings.calendarSplitRatio;
    // 0.45 is the legacy Calendar split default, not a user-adjusted Inspector
    // width. Every usable Inspector ratio (including values below 0.6) must
    // survive leaving Calendar and reconstructing its DOM on return.
    const initialRatio = storedRatio === 0.45 ? 0.68 : storedRatio;
    const split = content.createDiv("sws-calendar-inspector-split-handle");
    split.setAttrs({ role: "separator", tabindex: "0", "aria-label": "拖动调整日历与详情宽度", "aria-orientation": "vertical" });
    let appliedRatio = initialRatio;
    const applyRatio = (value: number): void => {
      const width = Math.max(1, content.clientWidth || 1000);
      const low = Math.min(0.78, Math.max(0.55, 520 / width));
      const high = Math.max(low, Math.min(0.78, 1 - 329 / width));
      appliedRatio = Math.min(high, Math.max(low, value));
      content.style.setProperty("--smart-split", `${appliedRatio * 100}%`);
      split.setAttr("aria-valuenow", String(Math.round(appliedRatio * 100)));
    };
    const commitRatio = (): void => {
      plugin.settings.calendarSplitRatio = Number(appliedRatio.toFixed(3));
      void plugin.saveSettings();
    };
    applyRatio(initialRatio);
    split.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      split.setPointerCapture(event.pointerId);
      const rect = content.getBoundingClientRect();
      const move = (moveEvent: PointerEvent): void => applyRatio((moveEvent.clientX - rect.left) / Math.max(1, rect.width));
      const end = (): void => {
        split.removeEventListener("pointermove", move);
        split.removeEventListener("pointerup", end);
        split.removeEventListener("pointercancel", end);
        split.removeEventListener("lostpointercapture", end);
        commitRatio();
      };
      split.addEventListener("pointermove", move);
      split.addEventListener("pointerup", end);
      split.addEventListener("pointercancel", end);
      split.addEventListener("lostpointercapture", end);
    });
    split.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      applyRatio(appliedRatio + (event.key === "ArrowRight" ? 0.02 : -0.02));
      commitRatio();
    });
    split.addEventListener("dblclick", () => { applyRatio(0.68); commitRatio(); });
  }
  inspector.removeClass("is-closing");
  inspector.removeAttribute("inert");
  inspector.style.removeProperty("position");
  inspector.style.removeProperty("left");
  inspector.style.removeProperty("top");
  inspector.style.removeProperty("width");
  inspector.dataset.placement = plugin.calendarDayInspectorPinned ? "pinned-right" : `floating-${plugin.calendarDayInspectorLastFloatingPlacement}`;
  const date = plugin.calendarSelectedDate;
  const section = plugin.calendarDayInspectorSection;
  inspector.setAttribute("aria-label", `${compactDateLabel(date)}详情`);
  inspector.querySelector("h2")!.textContent = compactDateLabel(date);
  const pin = inspector.querySelector<HTMLButtonElement>("[data-inspector-pin]")!;
  pin.setAttribute("aria-pressed", String(plugin.calendarDayInspectorPinned));
  pin.setAttribute("aria-label", plugin.calendarDayInspectorPinned ? "取消固定日详情" : "固定日详情");
  inspector.querySelector<HTMLElement>("[data-inspector-place-left]")?.setAttribute("aria-pressed", String(!plugin.calendarDayInspectorPinned && plugin.calendarDayInspectorLastFloatingPlacement === "left"));
  inspector.querySelector<HTMLElement>("[data-inspector-place-right]")?.setAttribute("aria-pressed", String(!plugin.calendarDayInspectorPinned && plugin.calendarDayInspectorLastFloatingPlacement === "right"));
  inspector.querySelector<HTMLElement>("[data-inspector-items]")?.setAttribute("aria-pressed", String(section === "items"));
  inspector.querySelector<HTMLElement>("[data-inspector-record]")?.setAttribute("aria-pressed", String(section === "record"));
  inspector.querySelector<HTMLElement>("[data-inspector-reflection]")?.setAttribute("aria-pressed", String(section === "reflection"));
  const overflow = inspector.querySelector<HTMLElement>("[data-inspector-overflow]");
  if (overflow) {
    const label = section === "items" && plugin.calendarFilter !== "all" ? INSPECTOR_FILTERS.find(([filter]) => filter === plugin.calendarFilter)?.[1] : undefined;
    // Keep the category description in the menu and accessible label. Long
    // captions here pushed the 思论 tab outside the pinned Inspector at narrow widths.
    overflow.setText("…");
    overflow.setAttribute("aria-label", label ? "更多日详情分类，当前：" + label : "更多日详情分类");
    overflow.setAttribute("aria-pressed", String(Boolean(label)));
  }
  const key = `${date}:${section}:${sequence}:${state.modelRequestGeneration}`;
  if (inspector.dataset.contentKey === key) return;
  inspector.dataset.contentKey = key;
  const body = inspector.querySelector<HTMLElement>(".sws-calendar-inspector-body")!;
  const previousSection = body.dataset.inspectorSection ?? "";
  const preserveInnerScroll = previousSection === section && inspector.dataset.renderedDate === date;
  const previousInnerScrollTop = body.scrollTop;
  const staging = document.createElement("div");
  staging.className = "sws-calendar-day-panel";
  body.setAttribute("aria-busy", "true");
  body.setAttribute("inert", "");
  body.addClass("is-loading");
  // Keep the existing panel in place while async diary data loads. This prevents
  // the Inspector from collapsing to a one-line loading placeholder and then
  // expanding again. inert prevents stale controls from mutating the old date.
  if (!body.childElementCount) body.createDiv({ text: "加载中…", cls: "sws-calendar-loading" });
  try {
    if (section === "items") {
      await renderDayPanel(
        plugin,
        staging,
        date,
        Boolean(state.model.index.get(date)?.hasLockedOutcome),
        sequence,
        true,
        state.model.deadlineMap,
        state
      );
    } else {
      const day = await loadDiaryOverviewDate(plugin.app, plugin.settings, new Date(`${date}T12:00:00`));
      renderCalendarHistory(staging, day, section, plugin.settings.calendarThoughtDefaultExpansion);
    }
  } catch {
    staging.replaceChildren();
    staging.createDiv({ text: "暂时无法加载，请重试。", cls: "smart-homepage-muted" });
    staging.createEl("button", { text: "重试" }).addEventListener("click", () => { inspector!.dataset.contentKey = ""; void patchDayInspector(plugin, workspace, state); });
  }
  if (!plugin.calendarDayInspectorOpen || plugin.calendarSelectionSequence !== sequence || inspector.dataset.contentKey !== key || !content.contains(inspector)) return;
  body.replaceChildren(staging);
  inspector.dataset.renderedDate = date;
  body.dataset.inspectorSection = section;
  body.removeAttribute("aria-busy");
  body.removeAttribute("inert");
  body.removeClass("is-loading");
  body.scrollTop = preserveInnerScroll ? previousInnerScrollTop : 0;
}

export function updateCalendarToolbar(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  const currentPerspective = calendarPerspectiveFor(plugin);
  const period = root.querySelector<HTMLElement>("[data-calendar-command='period']");
  if (period) period.setText(calendarPeriodLabel(plugin.calendarAnchorDate, "month"));
  root.dataset.calendarPerspective = currentPerspective;
  root.querySelectorAll<HTMLElement>("[data-calendar-perspective]").forEach((button) => {
    const active = button.dataset.calendarPerspective === currentPerspective;
    button.toggleClass("is-active", active);
    button.setAttr("aria-pressed", String(active));
  });
  const display = root.querySelector<HTMLElement>("[data-calendar-command='display']");
  if (display) display.toggleClass("is-active", currentPerspective === "review" || (currentPerspective === "natural" && plugin.settings.calendarMonthShowKeyEvents) || plugin.settings.calendarProjectDeadlinesEnabled);
  const pageRoot = root.closest<HTMLElement>(".smart-homepage-root");
  if (pageRoot) patchCalendarHeaderContext(plugin, pageRoot, root);
}

async function setCalendarPerspective(plugin: SmartHomepagePlugin, root: HTMLElement, next: CalendarPerspective): Promise<void> {
  const previous = calendarPerspectiveFor(plugin);
  if (previous === next) return;
  const state = calendarShellStates.get(root);
  if (!state) return;
  state.perspectiveMotion?.cancel();
  const ownerWindow = root.ownerDocument.defaultView;
  if (state.perspectiveFrame && ownerWindow) ownerWindow.cancelAnimationFrame(state.perspectiveFrame);
  const generation = state.perspectiveGeneration = (state.perspectiveGeneration ?? 0) + 1;
  dismissCalendarHoverSurfaces(root);
  const direction = next === "review" || (next === "natural" && previous === "outlook") ? -1 : 1;
  const restoreFocus = Boolean(root.ownerDocument.activeElement?.closest(".sws-header-calendar-views"));
  const motion = state.activeStage && captureCalendarPerspectiveMotion(state.activeStage, direction);
  state.perspectiveMotion = motion;
  calendarPerspectiveStates.set(plugin, next);
  plugin.calendarAnchorDate = todayDateOnly();
  plugin.calendarSelectedDate = todayDateOnly();
  state.model.perspective = next;
  updateCalendarToolbar(plugin, root);
  if (restoreFocus) root.closest(".smart-homepage-root")?.querySelector<HTMLButtonElement>(`.sws-header-calendar-views [data-calendar-perspective="${next}"]`)?.focus({ preventScroll: true });
  const apply = (): void => {
    state.perspectiveFrame = undefined;
    if (state.perspectiveGeneration !== generation || calendarPerspectiveFor(plugin) !== next) { motion?.cancel(); return; }
    const overview = state.overviewCapacity;
    if (overview?.setPerspective) overview.setPerspective(next, plugin.calendarSelectedDate);
    else void renderCalendarStage(plugin, root, state);
    void patchDayInspector(plugin, root, state);
    if (state.perspectiveMotion === motion && motion) motion.play();
  };
  if (ownerWindow) state.perspectiveFrame = ownerWindow.requestAnimationFrame(apply);
  else apply();
}

async function shiftCalendarPerspectivePeriod(plugin: SmartHomepagePlugin, root: HTMLElement, delta: number): Promise<void> {
  const state = calendarShellStates.get(root);
  const controller = state?.overviewCapacity;
  if (!controller?.scrollToDate) return;
  state?.perspectiveMotion?.cancel();
  const date = addDateOnlyDays(controller.firstDate?.() ?? plugin.calendarAnchorDate, delta * 7)!;
  controller.scrollToDate(date);
}

async function resetCalendarPerspectiveToToday(plugin: SmartHomepagePlugin, root: HTMLElement): Promise<void> {
  plugin.calendarSelectedDate = todayDateOnly();
  const state = calendarShellStates.get(root);
  state?.perspectiveMotion?.cancel();
  state?.overviewCapacity?.scrollToDate?.(plugin.calendarSelectedDate);
  const pageRoot = root.closest<HTMLElement>(".smart-homepage-root");
  if (!pageRoot) return;
  if (plugin.calendarDayInspectorOpen) await patchCalendarSelection(plugin, pageRoot);
  else patchCalendarSelectedCell(state?.activeStage, plugin.calendarSelectedDate);
}

function showCalendarDisplayMenu(plugin: SmartHomepagePlugin, event: MouseEvent): void {
  const menu = new Menu();
  if (calendarPerspectiveFor(plugin) === "review") {
    const layers = reviewDisplayFor(plugin);
    const current = calendarReviewMatchingPreset(layers);
    const target = event.currentTarget as HTMLElement | null;
    const workspace = target?.closest<HTMLElement>(".sws-calendar-workspace")
      ?? target?.closest(".smart-homepage-root")?.querySelector<HTMLElement>(".sws-calendar-workspace");
    const refresh = (): void => {
      if (workspace) void refreshCalendarStage(plugin, workspace);
    };
    ([ ["brief", "精简"], ["standard", "标准"], ["complete", "完整"] ] as const).forEach(([preset, label]) =>
      menu.addItem((item) => item.setTitle(label).setChecked(current === preset).onClick(() => {
        plugin.settings.calendarReviewDisplayLayers = [...calendarReviewPresetLayers(preset as CalendarReviewPreset)];
        void plugin.saveSettings();
        refresh();
      })));
    menu.addSeparator();
    ([
      ["keyEvents", "关键事件"], ["important", "已完成要事"], ["project", "项目推进"],
      ["completed", "普通已完成待办"], ["unfinished", "未完成事项"],
      ["dayState", "日状态"], ["record", "收卷 / 实录标记"]
    ] as const).forEach(([layer, label]) => menu.addItem((item) => item.setTitle(label).setChecked(layers.has(layer)).onClick(() => {
      const next = new Set(layers);
      if (next.has(layer)) next.delete(layer); else next.add(layer);
      plugin.settings.calendarReviewDisplayLayers = [...next];
      void plugin.saveSettings();
      refresh();
    })));
    menu.showAtMouseEvent(event);
    return;
  }
  if (calendarPerspectiveFor(plugin) === "natural") menu.addItem((item) => item
    .setTitle("关键事件")
    .setChecked(plugin.settings.calendarMonthShowKeyEvents)
    .onClick(() => void plugin.setCalendarMonthKeyEvents(!plugin.settings.calendarMonthShowKeyEvents)));
  menu.addItem((item) => item
    .setTitle("项目截止")
    .setChecked(plugin.settings.calendarProjectDeadlinesEnabled)
    .onClick(() => void plugin.setCalendarProjectDeadlinesEnabled(!plugin.settings.calendarProjectDeadlinesEnabled)));
  menu.showAtMouseEvent(event);
}

type CalendarOverviewEntry = Pick<TodayTodo, "stableId" | "line" | "text" | "source" | "important" | "completed" | "reminderAt" | "dailyTaskId">;
type OverviewScheduleItem =
  | { kind: "todo"; todo: CalendarOverviewEntry }
  | { kind: "deadline"; deadline: CalendarProjectDeadline };

function renderOverview(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  entries: CalendarDiaryEntries,
  deadlineMap: CalendarDeadlineMap,
  perspective: CalendarPerspective
): OverviewCapacityController {
  const { root, viewport, grid } = createCalendarOverviewElements(parent);
  let activePerspective = perspective;
  root.dataset.calendarPerspective = activePerspective;
  const byDate = new Map(entries.map((entry) => [entry.file.basename, entry]));
  const today = todayDateOnly();
  let activeMonth = calendarWeekMonth(startOfDateOnlyWeek(plugin.calendarAnchorDate)!);
  root.dataset.calendarMajorMonth = activeMonth;
  const patchVisibleMonthOwnership = (month: string): void => {
    activeMonth = month;
    root.dataset.calendarMajorMonth = month;
    root.querySelectorAll<HTMLElement>(".sws-calendar-overview-day[data-calendar-month]").forEach((day) => {
      const outside = day.dataset.calendarMonth !== month;
      day.toggleClass("is-outside", outside);
      day.toggleClass("is-major-month", !outside);
    });
  };
  const renderWindowWeek = (weekStart: string, rowHeight: number): HTMLElement => {
    const week = root.ownerDocument.createElement("div");
    week.className = "sws-calendar-virtual-week";
    week.dataset.weekStart = weekStart;
    const observedDays: HTMLElement[] = [];
    calendarWeekDates(weekStart).forEach((date) => {
      const parts = parseDateOnly(date)!;
      const month = date.slice(0, 7);
      const outside = month !== activeMonth;
      const cell: CalendarDayCell = { date, day: parts.day, inMonth: true, today: date === today, selected: date === plugin.calendarSelectedDate, isoWeek: isoWeekNumber(date) };
      const { day, head } = createCalendarOverviewDay(week, { date: cell.date, day: parts.day, outside, today: cell.today, selected: cell.selected, month: parts.month, ariaLabel: dayAriaLabel(cell.date, byDate.get(cell.date) ? { openTodoCount: byDate.get(cell.date)!.todos.filter((todo) => !todo.completed).length } as CalendarDaySummary : undefined) });
      const entry = byDate.get(cell.date);
      const todos = (entry?.todos ?? []).filter(calendarTodoVisibleInCalendar);
      const deadlines = deadlineMap.get(cell.date) ?? [];
      const all = [
        ...todos.map((todo): OverviewScheduleItem => ({ kind: "todo", todo })),
        ...deadlines.map((deadline): OverviewScheduleItem => ({ kind: "deadline", deadline }))
      ];
      const ordered = activePerspective === "outlook" ? all : calendarOverviewScheduleOrder(all);
      const open = cell.inMonth ? overviewScheduleForDate(activePerspective, ordered, cell.date, today, reviewDisplayFor(plugin)) : [];
      const badges = day.createDiv("sws-calendar-overview-badges");
      if (activePerspective === "review" && cell.date < today) {
        void readDailySidecar(plugin.app, cell.date).then((sidecar) => {
          if (root.dataset.calendarPerspective !== "review" || day.dataset.calendarDate !== cell.date) return;
          renderCalendarGapBadge(badges, sidecar?.gapSnapshot);
        }).catch((error) => console.error("[Smart WorkSpace] calendar gap badge load failed", error));
      }
      const eventArea = day.createDiv("sws-calendar-overview-events");
      const entryClosed = /^日终收卷:\s*(?:true|是|"true")\s*$/m.test(entry?.content ?? "");
      const historical = cell.date < today || (cell.date === today && entryClosed);
      const dayStateLeave = /^日状态:\s*(?:请假|"请假")\s*$/m.test(entry?.content ?? "");
      const reviewLayers = reviewDisplayFor(plugin);
      day.toggleClass("is-leave-day", activePerspective === "review" && reviewLayers.has("dayState") && dayStateLeave);
      if (activePerspective === "review" && reviewLayers.has("dayState") && dayStateLeave) {
        badges.createSpan({ text: "请假", cls: "sws-calendar-overview-leave-badge" });
      }
      if (activePerspective === "review" && reviewLayers.has("record")) {
        const hasRecord = Boolean(calendarRecordPreview(entry?.content ?? "", plugin.settings.recordHeadings));
        if (entryClosed || hasRecord) badges.createSpan({ text: entryClosed ? "已收卷" : "有实录", cls: "sws-calendar-overview-record-badge" });
      }
      const keyEventEligible = activePerspective === "review" ? cell.date <= today : historical;
      const keyEvents = cell.inMonth && activePerspective !== "outlook" && keyEventEligible && (activePerspective === "review" ? reviewLayers.has("keyEvents") : plugin.settings.calendarMonthShowKeyEvents) ? parseKeyEvents(entry?.content ?? "") : [];
      const recordArea = day.createDiv("sws-calendar-overview-record");
      if (keyEvents.length) day.insertBefore(recordArea, eventArea);
      const recordRows = renderOverviewRecord(recordArea, keyEvents, open.length === 0);
      if (keyEvents.length) attachKeyEventsHoverPreview(plugin, root, day, cell.date, keyEvents, entryClosed);
      const state: OverviewDayState = { root, eventArea, recordArea, all: ordered, ordered: open, nodes: new Map(), keyEvents, recordRows, capacity: 4 };
      overviewDayState.set(day, state);
      day.style.setProperty("--sws-overview-event-capacity", String(state.capacity));
      patchOverviewDay(plugin, day, state, state.capacity, cell.date);
      patchOverviewRecord(state, false);
      observedDays.push(day);
      day.addEventListener("click", (event) => {
        if (event.target instanceof Element && event.target.closest("button, a, .sws-calendar-overview-event, .sws-calendar-overview-more")) return;
        if (!plugin.calendarDayInspectorPinned) plugin.calendarDayInspectorPlacementPreference = "auto";
        void plugin.selectCalendarDate(cell.date);
      });
      day.addEventListener("dblclick", (event) => {
        if (event.target instanceof Element && event.target.closest("button, a, .sws-calendar-overview-event, .sws-calendar-overview-more")) return;
        event.preventDefault(); void plugin.openCalendarDiary(cell.date);
      });
      head.addEventListener("keydown", async (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        plugin.calendarAnchorDate = cell.date;
        if (!plugin.calendarDayInspectorPinned) plugin.calendarDayInspectorPlacementPreference = "auto";
        await plugin.selectCalendarDate(cell.date);
        parent.closest(".sws-calendar-workspace")?.querySelector<HTMLElement>(".sws-calendar-day-inspector")?.focus();
      });
    });
    const capacity = Math.max(1, Math.min(4, Math.floor((rowHeight - 56) / 36)));
    observedDays.forEach((day) => {
      const state = overviewDayState.get(day)!;
      state.capacity = capacity;
      day.style.setProperty("--sws-overview-week-rows", String(state.capacity));
      patchOverviewDay(plugin, day, state, state.capacity, day.dataset.calendarDate ?? "");
    });
    return week;
  };
  const tooltipGuard = suppressNativeTooltips(root);
  const workspace = parent.closest<HTMLElement>(".sws-calendar-workspace");
  const controller = createCalendarWeekScroll(viewport, grid, plugin.calendarAnchorDate, activePerspective === "review", renderWindowWeek, (weekStart) => {
    plugin.calendarAnchorDate = addDateOnlyDays(weekStart, 3)!;
    const month = calendarWeekMonth(weekStart);
    if (month !== activeMonth) patchVisibleMonthOwnership(month);
    const period = workspace?.closest(".smart-homepage-root")?.querySelector<HTMLElement>(".sws-header-calendar-period");
    if (period && period.dataset.month !== month) {
      period.dataset.month = month;
      period.setText(calendarPeriodLabel(plugin.calendarAnchorDate, "month"));
    }
  }, () => {
    closeOverviewOverflow();
    if (workspace) dismissCalendarHoverSurfaces(workspace);
  }, (event) => plugin.renderInstrumentation.increment(event));
  return {
    ...controller,
    setPerspective: (next, date) => {
      activePerspective = next;
      root.dataset.calendarPerspective = next;
      controller.rerenderAtDate(date, next === "review");
    },
    patchTodo: (date, todo) => {
      let entry = byDate.get(date);
      if (!entry) {
        entry = { file: todo.file, todos: [], content: "" };
        byDate.set(date, entry);
      }
      if (!entry.todos.some(item => item.stableId === todo.stableId)) entry.todos.push(todo);
      const day = root.querySelector<HTMLElement>(`.sws-calendar-overview-day[data-calendar-date="${date}"]`);
      const dayState = day && overviewDayState.get(day);
      if (!day || !dayState) return;
      if (!dayState.all.some(item => item.kind === "todo" && item.todo.stableId === todo.stableId)) {
        dayState.all.push({ kind: "todo", todo });
      }
      const ordered = activePerspective === "outlook"
        ? calendarOutlookScheduleOrder(dayState.all)
        : calendarOverviewScheduleOrder(dayState.all);
      dayState.all = ordered;
      dayState.ordered = overviewScheduleForDate(activePerspective, ordered, date, todayDateOnly(), reviewDisplayFor(plugin));
      patchOverviewDay(plugin, day, dayState, dayState.capacity, date);
    },
    disconnect: () => { controller.disconnect(); closeOverviewOverflow(); tooltipGuard.disconnect(); }
  };
}

/** Month Overview owns its hover cards; never let a child opt back into native title UI. */
function suppressNativeTooltips(root: HTMLElement): NativeTooltipGuard {
  const clearTitle = (element: Element): void => {
    if (element.hasAttribute("title")) element.removeAttribute("title");
  };
  const clearTitles = (): void => {
    clearTitle(root);
    root.querySelectorAll("[title]").forEach(clearTitle);
  };
  clearTitles();
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver((records) => {
    if (records.some((record) => record.type === "childList" || record.attributeName === "title")) clearTitles();
  });
  observer?.observe(root, { attributes: true, attributeFilter: ["title"], childList: true, subtree: true });
  const clearEventTarget = (event: Event): void => {
    if (!(event.target instanceof Element) || !root.contains(event.target)) return;
    let current: Element | null = event.target;
    while (current) {
      clearTitle(current);
      if (current === root) break;
      current = current.parentElement;
    }
  };
  root.addEventListener("pointerover", clearEventTarget, true);
  root.addEventListener("mouseover", clearEventTarget, true);
  root.addEventListener("focusin", clearEventTarget, true);
  return {
    disconnect: () => {
      observer?.disconnect();
      root.removeEventListener("pointerover", clearEventTarget, true);
      root.removeEventListener("mouseover", clearEventTarget, true);
      root.removeEventListener("focusin", clearEventTarget, true);
    }
  };
}

export function patchCalendarMonthPastEvents(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  const workspace = root.querySelector<HTMLElement>(".sws-calendar-workspace");
  if (!workspace || plugin.calendarView !== "month" || plugin.calendarMonthPresentation !== "overview") return;
  const today = todayDateOnly();
  closeOverviewOverflow();
  workspace.querySelectorAll<HTMLElement>(".sws-calendar-overview-day").forEach((day) => {
    const state = overviewDayState.get(day);
    if (!state) return;
    const date = day.dataset.calendarDate ?? "";
    const perspective = calendarPerspectiveFor(plugin);
    state.ordered = overviewScheduleForDate(perspective, state.all, date, today, reviewDisplayFor(plugin));
    day.classList.remove("is-past-events-hidden");
    patchOverviewDay(plugin, day, state, state.capacity, day.dataset.calendarDate ?? "");
    patchOverviewRecord(state, false);
  });
}

/** Past toggles patch retained state only; neither Diary nor Project data is read again. */
export function patchCalendarMonthCompletedPastEvents(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  patchCalendarMonthPastEvents(plugin, root);
}

function overviewScheduleForDate(perspective: CalendarPerspective, items: OverviewScheduleItem[], date: string, today: string, reviewLayers: ReadonlySet<CalendarReviewLayer>): OverviewScheduleItem[] {
  if (perspective === "review") return items
    .filter((item): item is Extract<OverviewScheduleItem, { kind: "todo" }> => item.kind === "todo" && calendarReviewTodoVisible(item.todo, reviewLayers))
    .sort((a, b) => calendarReviewTodoRank(a.todo) - calendarReviewTodoRank(b.todo));
  if (perspective === "outlook") return date < today ? [] : calendarOutlookScheduleOrder(items);
  if (perspective === "natural" && date < today) return [];
  const open = items.filter((item) => item.kind !== "todo" || !item.todo.completed);
  if (perspective === "natural" && date === today) {
    return open.filter((item) => item.kind === "deadline" || item.todo.important || Boolean(item.todo.reminderAt));
  }
  return open;
}

function overviewScheduleKey(item: OverviewScheduleItem): string {
  if (item.kind === "deadline") return `deadline:${item.deadline.id}`;
  return `todo:${overviewTodoKey(item.todo)}`;
}

function overviewTodoKey(todo: CalendarOverviewEntry): string {
  return todo.stableId ?? `line-${todo.line}`;
}

function patchOverviewDay(plugin: SmartHomepagePlugin, day: HTMLElement, state: OverviewDayState, capacity: number, date: string): void {
  day.classList.toggle("has-events", state.ordered.length > 0);
  const effectiveCapacity = state.root.dataset.calendarPerspective === "outlook"
    ? Math.min(4, Math.max(3, capacity - 1))
    : Math.max(1, capacity - state.recordRows);
  day.style.setProperty("--sws-overview-event-capacity", String(effectiveCapacity));
  const visibleCapacity = state.root.dataset.calendarPerspective === "outlook"
    ? effectiveCapacity
    : state.ordered.length > effectiveCapacity ? Math.max(0, effectiveCapacity - 1) : effectiveCapacity;
  const { visible, hidden } = state.root.dataset.calendarPerspective === "outlook"
    ? calendarOutlookVisibleSchedule(state.ordered, capacity)
    : calendarOverviewVisibleSchedule(state.ordered, visibleCapacity);
  const visibleKeys = new Set(visible.map(overviewScheduleKey));
  visible.forEach((item) => {
    const key = overviewScheduleKey(item);
    let node = state.nodes.get(key);
    if (!node) {
      node = item.kind === "deadline"
        ? renderProjectDeadlineStrip(plugin, state.eventArea, item.deadline, "sws-calendar-overview-deadline", false, true)
        : renderCalendarEventStrip(state.eventArea, item.todo, date, "sws-calendar-overview-event", false, true);
      state.nodes.set(key, node);
    }
    if (item.kind === "deadline") {
      node.className = "sws-calendar-project-deadline sws-calendar-event-strip sws-calendar-overview-deadline";
      node.empty();
      node.createSpan({ text: item.deadline.projectName, cls: "sws-calendar-project-deadline-name" });
      const accessibleLabel = `项目截止 · ${item.deadline.projectName} · ${item.deadline.date}`;
      node.setAttr("aria-label", accessibleLabel);
    } else {
      const todo = item.todo;
      node.textContent = todo.text;
      node.className = `sws-calendar-event-strip sws-calendar-overview-event ${overviewEventClass(todo, date)}`;
      node.setAttr("aria-label", todo.text);
    }
    state.eventArea.appendChild(node);
  });
  Array.from(state.nodes.entries()).forEach(([key, node]) => {
    if (visibleKeys.has(key)) return;
    node.remove();
    state.nodes.delete(key);
  });
  if (hidden.length > 0) {
    if (!state.more) {
      state.more = document.createElement("button");
      state.more.setAttribute("type", "button");
      state.more.classList.add("sws-calendar-overview-more");
      state.more.setAttribute("aria-label", "显示被折叠的日程");
      state.more.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleOverviewOverflow(plugin, day, state, date);
      });
      state.more.addEventListener("keydown", (event) => event.stopPropagation());
    }
    state.more.textContent = `+${hidden.length}`;
    state.more.setAttribute("aria-label", `显示 ${hidden.length} 项折叠日程`);
    state.more.setAttribute("aria-expanded", String(Boolean(state.popover)));
    state.eventArea.appendChild(state.more);
  } else if (state.more) {
    closeOverviewOverflow();
    state.more.remove();
  }
  day.dataset.overviewEventCount = String(state.ordered.length);
}

function renderCalendarGapBadge(parent: HTMLElement, snapshot: DailyGapSnapshot | undefined): void {
  parent.querySelector(".sws-calendar-overview-gap-badge")?.remove();
  if (!snapshot) return;
  const label = calendarGapStateLabel(snapshot.dayState);
  const badge = parent.createSpan({ text: label, cls: `sws-calendar-overview-gap-badge is-${snapshot.dayState}` });
  badge.setAttr("aria-label", `${label} · 未回应 ${snapshot.commitments.unresolved} · 项目未推进 ${snapshot.projects.unadvanced} · ${snapshot.records.count > 0 ? "实录已写" : "实录未写"}`);
}

function calendarGapStateLabel(state: DailyGapSnapshot["dayState"]): string {
  if (state === "progressed") return "有推进";
  if (state === "progressed-no-record") return "有推进 · 无实录";
  if (state === "no-commitment") return "无承诺";
  if (state === "resolved-no-progress") return "已重新决定";
  return "无推进";
}

function renderOverviewRecord(parent: HTMLElement, keyEvents: readonly KeyEvent[], roomForFourth: boolean): number {
  parent.empty();
  if (!keyEvents.length) {
    parent.addClass("is-empty");
    return 0;
  }
  parent.removeClass("is-empty");
  const visibleCount = keyEvents.length <= 3 ? keyEvents.length : keyEvents.length === 4 && roomForFourth ? 4 : 3;
  keyEvents.slice(0, visibleCount).forEach((event) => {
    const row = parent.createDiv("sws-calendar-overview-key-event");
    row.createSpan({ text: event.title, cls: "sws-calendar-overview-key-event-title" });
  });
  return visibleCount;
}

function patchOverviewRecord(state: OverviewDayState, _pastHidden: boolean): void {
  state.recordArea.toggleClass("is-visible", state.keyEvents.length > 0);
  state.recordArea.toggleClass("is-hidden", state.keyEvents.length === 0);
}

/** Week/List keep their existing todo-only ordering while sharing the same priority helper. */
function overviewEventOrder(todos: CalendarOverviewEntry[]): CalendarOverviewEntry[] {
  return calendarOverviewScheduleOrder(todos.map((todo) => ({ kind: "todo" as const, todo }))).map(({ todo }) => todo);
}

function overviewEventClass(todo: CalendarOverviewEntry, date: string): string {
  if (todo.completed) return "is-completed";
  if (date < todayDateOnly() && !todo.completed) return "is-overdue";
  if (todo.important) return "is-important";
  if (todo.source === "project") return "is-project";
  if (todo.source === "daily-template") return "is-routine";
  return "is-ordinary";
}

function toggleOverviewOverflow(plugin: SmartHomepagePlugin, day: HTMLElement, state: OverviewDayState, date: string): void {
  if (state.popover) { closeOverviewOverflow(); return; }
  closeOverviewOverflow();
  const capacity = state.root.dataset.calendarPerspective === "outlook"
    ? Math.min(4, Math.max(3, state.capacity - 1))
    : Math.max(1, state.capacity - state.recordRows);
  const visibleCapacity = state.root.dataset.calendarPerspective === "outlook"
    ? capacity
    : state.ordered.length > capacity ? Math.max(0, capacity - 1) : capacity;
  const { visible } = state.root.dataset.calendarPerspective === "outlook"
    ? calendarOutlookVisibleSchedule(state.ordered, state.capacity)
    : calendarOverviewVisibleSchedule(state.ordered, visibleCapacity);
  const hidden = state.ordered.slice(visible.length);
  const popover = state.root.createDiv({ cls: "sws-calendar-hover-preview sws-calendar-overflow-preview", attr: { role: "dialog", "aria-label": `${date} 的其余日程` } });
  const heading = popover.createDiv("sws-calendar-hover-preview-head");
  heading.createSpan({ text: "其余日程", cls: "sws-calendar-hover-preview-kicker" });
  heading.createEl("strong", { text: compactDateLabel(date), cls: "sws-calendar-hover-preview-title" });
  hidden.forEach((item) => {
    const row = popover.createDiv(`sws-calendar-overflow-item${item.kind === "todo" && item.todo.completed ? " is-completed" : ""}`);
    if (item.kind === "deadline") row.setText(`项目截止 · ${item.deadline.projectName}`);
    else {
      const checkbox = row.createEl("input", { type: "checkbox", attr: { "aria-label": `完成 ${item.todo.text}` } });
      checkbox.checked = item.todo.completed;
      checkbox.addEventListener("click", (event) => event.stopPropagation());
      checkbox.addEventListener("change", async () => {
        checkbox.disabled = true;
        row.toggleClass("is-completed", checkbox.checked);
        try {
          const canonical = (await readTodosForDate(plugin.app, plugin.settings, date)).find((todo) => todo.stableId === item.todo.stableId || (!item.todo.stableId && todo.line === item.todo.line && todo.text === item.todo.text));
          if (!canonical) throw new Error("待办已变更");
          await plugin.setCalendarTodoCompleted(canonical, checkbox.checked);
        }
        catch { checkbox.checked = !checkbox.checked; row.toggleClass("is-completed", checkbox.checked); }
        finally { checkbox.disabled = false; }
      });
      row.createSpan({ text: item.todo.text });
    }
  });
  const close = (): void => closeOverviewOverflow();
  state.popover = popover;
  positionPreview(state.root, day, popover);
  state.more?.setAttribute("aria-expanded", "true");
  const onDocumentPointer = (event: PointerEvent): void => {
    if (event.target instanceof Node && (day.contains(event.target) || popover.contains(event.target))) return;
    close();
  };
  const onDocumentKey = (event: KeyboardEvent): void => { if (event.key === "Escape") close(); };
  document.addEventListener("pointerdown", onDocumentPointer, true);
  document.addEventListener("keydown", onDocumentKey, true);
  activeOverviewOverflow = {
    close: () => {
      document.removeEventListener("pointerdown", onDocumentPointer, true);
      document.removeEventListener("keydown", onDocumentKey, true);
      closeOverviewOverflowFor(state);
    }
  };
}

function closeOverviewOverflowFor(state: OverviewDayState): void {
  state.popover?.remove();
  state.popover = undefined;
  state.more?.setAttribute("aria-expanded", "false");
  activeOverviewOverflow = undefined;
}

function closeOverviewOverflow(): void {
  activeOverviewOverflow?.close();
}

function renderCalendarEventStrip(parent: HTMLElement, todo: CalendarOverviewEntry, date: string, extraClass = "", append = true, suppressNativeTooltip = false): HTMLElement {
  return createCalendarEventStrip(parent, todo.text, `${extraClass} ${overviewEventClass(todo, date)}`, append, !suppressNativeTooltip);
}

async function renderWeek(plugin: SmartHomepagePlugin, parent: HTMLElement, model: CalendarMonthModel, anchorDate = plugin.calendarAnchorDate, snapshot?: WeekWorkspaceSnapshot): Promise<string> {
  const dates = calendarWeekDates(anchorDate);
  const weekStart = dates[0];
  const plan = snapshot && snapshot.weekStart === weekStart
    ? snapshot.plan
    : await loadWeeklyPlan(plugin.app, weekStart);
  const root = parent.createDiv("sws-weekly-execution-workspace");
  const editable = weekStart >= startOfDateOnlyWeek(todayDateOnly())!;
  const main = root.createDiv("sws-week-workbench-main");
  const todosByDate = new Map(model.entries.map((entry) => [entry.file.basename, entry.todos]));
  const right = main.createDiv("sws-week-workbench-side");
  const nodes = right.createEl("section", { cls: "sws-week-card sws-weekly-nodes" });
  const nodeRows = projectWeeklyNodes(dates, todosByDate, model.deadlineMap);
  const nodesHead = nodes.createDiv("sws-week-card-heading");
  const nodeTitle = nodesHead.createDiv("sws-week-card-title-cluster");
  const nodeTitleLine = nodeTitle.createDiv("sws-week-card-title-line");
  nodeTitleLine.createEl("h3", { text: "本周节点" });
  nodeTitleLine.createSpan({ text: String(nodeRows.length), cls: "sws-weekly-node-count" });
  nodeTitle.createDiv({ text: "来自项目截止、重要事项与日历。", cls: "smart-homepage-muted sws-week-card-helper" });
  const nodeList = nodes.createDiv("sws-weekly-node-list");
  let nodesExpanded = false;
  const renderNodes = () => {
    nodeList.empty();
    if (!nodeRows.length) {
      nodeList.createDiv({ text: "本周没有要事或项目截止节点。", cls: "smart-homepage-muted sws-weekly-node-empty" });
      return;
    }
    nodeRows.slice(0, nodesExpanded ? nodeRows.length : 3).forEach((node) => renderWeeklyNode(plugin, nodeList, node));
  };
  if (nodeRows.length > 3) {
    const toggle = nodesHead.createEl("button", { cls: "sws-week-link-action sws-week-icon-action", attr: { type: "button", "aria-label": `查看全部 ${nodeRows.length} 项`, title: `查看全部 ${nodeRows.length} 项`, "aria-expanded": "false" } });
    setIcon(toggle, "chevron-down");
    toggle.addEventListener("click", () => {
      nodesExpanded = !nodesExpanded;
      const label = nodesExpanded ? "收起本周节点" : `查看全部 ${nodeRows.length} 项`;
      toggle.setAttr("aria-label", label);
      toggle.setAttr("title", label);
      toggle.setAttr("aria-expanded", String(nodesExpanded));
      setIcon(toggle, nodesExpanded ? "chevron-up" : "chevron-down");
      renderNodes();
    });
  }
  renderNodes();
  const note = right.createEl("section", { cls: "sws-week-card sws-weekly-note" });
  const noteHead = note.createDiv("sws-week-card-heading");
  const noteTitle = noteHead.createDiv("sws-week-card-title-cluster");
  noteTitle.createEl("h3", { text: "本周一句话" });
  noteTitle.createDiv({ text: "给自己一个方向。", cls: "smart-homepage-muted sws-week-card-helper" });
  if (editable) {
    const label = plan.note ? "编辑本周一句话" : "写下本周一句话";
    const noteAction = noteHead.createEl("button", { cls: "sws-week-link-action sws-week-icon-action", attr: { type: "button", "aria-label": label, title: label } });
    setIcon(noteAction, plan.note ? "pencil" : "plus");
    noteAction.addEventListener("click", () => plugin.openWeeklyNoteModal(weekStart, plan.note ?? ""));
  }
  note.createDiv({ text: plan.note ? `“${plan.note}”` : "尚未写下本周方向。", cls: plan.note ? "sws-weekly-note-quote" : "smart-homepage-muted sws-weekly-note-empty" });
  return compactWeekRangeLabel(weekStart);
}

function renderWeeklyNode(plugin: SmartHomepagePlugin, parent: HTMLElement, node: ReturnType<typeof projectWeeklyNodes>[number]): void {
  const button = parent.createEl("button", { cls: `sws-weekly-node is-${node.kind}`, attr: { type: "button", "aria-label": `打开 ${shortDate(node.date)} 的月度详情` } });
  const copy = button.createSpan("sws-weekly-node-copy");
  copy.createSpan({ text: node.title, cls: "sws-weekly-node-title" });
  const meta = copy.createSpan("sws-weekly-node-meta");
  meta.createSpan({ text: shortDate(node.date), cls: "sws-weekly-node-date" });
  meta.createSpan({ text: weekdayLabel(node.date), cls: "sws-weekly-node-weekday" });
  const tail = button.createSpan("sws-weekly-node-tail");
  tail.createSpan({ text: node.kind === "deadline" ? "项目截止" : node.kind === "overdue-important" ? "逾期" : "要事", cls: `sws-weekly-node-badge is-${node.kind}` });
  tail.createSpan({ text: "›", cls: "sws-weekly-node-chevron", attr: { "aria-hidden": "true" } });
  button.addEventListener("click", () => void plugin.openCalendarMonthDetail(node.date));
}

function weekdayLabel(value: string): string {
  const parts = parseDateOnly(value);
  return parts ? `周${"日一二三四五六"[new Date(parts.year, parts.month - 1, parts.day).getDay()]}` : "";
}

function compactWeekRangeLabel(weekStart: string): string {
  const start = parseDateOnly(weekStart);
  const end = parseDateOnly(addDateOnlyDays(weekStart, 6) ?? weekStart);
  if (!start || !end) return weekStart;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(start.month)}.${pad(start.day)}–${pad(end.month)}.${pad(end.day)}`;
}

async function renderList(plugin: SmartHomepagePlugin, parent: HTMLElement, index: ReadonlyMap<string, CalendarDaySummary>, deadlineMap: CalendarDeadlineMap): Promise<void> {
  const tabs = parent.createDiv("sws-calendar-list-tabs");
  LIST_SECTIONS.forEach(([id, label]) => tabs.createEl("button", { text: label, cls: plugin.calendarListSection === id ? "is-active" : "" })
    .addEventListener("click", () => void plugin.setCalendarListSection(id)));
  const body = parent.createDiv("sws-calendar-list-body");
  if (plugin.calendarListSection === "inbox") {
    const quickHost = body.createDiv("sws-calendar-create");
    const todos = await loadInboxTodos(plugin.app, plugin.settings);
    const list = body.createDiv("sws-calendar-inbox-list");
    const renderInbox = () => {
      list.empty();
      renderCalendarUnifiedQueue(plugin, list, todos, false, { compact: true });
      if (!todos.length) list.createDiv("smart-homepage-empty").setText("待办箱为空。");
    };
    renderInbox();
    renderQuickInput(plugin, quickHost, "记入无日期待办箱…", (title, interactionId) => plugin.addInboxQuickTodo(title, interactionId), (created) => {
      if (!todos.some(todo => todo.stableId === created.stableId)) todos.push(created);
      renderInbox();
    });
    return;
  }
  const today = todayDateOnly();
  const entries = await diaryIndexFor(plugin.app).activeEntries(plugin.settings);
  const rows = entries.flatMap(({ file, todos }) => todos.map((todo) => ({ date: file.basename, todo })))
    .filter(({ todo }) => calendarTodoVisibleInCalendar(todo))
    .filter(({ date, todo }) => calendarListSection(date, todo.completed, today) === plugin.calendarListSection)
    .sort((left, right) => left.date.localeCompare(right.date));
  rows.forEach(({ date, todo }) => {
    const group = body.createDiv("sws-calendar-list-row");
    group.createEl("button", { text: shortDate(date), cls: "sws-calendar-list-date" }).addEventListener("click", () => {
      plugin.calendarSelectedDate = date;
      plugin.calendarAnchorDate = date;
      void plugin.setCalendarView("month");
    });
    renderCalendarTaskRow(plugin, group, todo, false, Boolean(index.get(date)?.hasLockedOutcome));
  });
  Array.from(deadlineMap.entries()).flatMap(([date, deadlines]) => deadlines.map((deadline) => ({ date, deadline })))
    .filter(({ date }) => calendarListSection(date, false, today) === plugin.calendarListSection)
    .sort((a, b) => a.date.localeCompare(b.date) || a.deadline.projectName.localeCompare(b.deadline.projectName, "zh-Hans-CN"))
    .forEach(({ date, deadline }) => {
      const group = body.createDiv("sws-calendar-list-row sws-calendar-project-deadline-row");
      group.createEl("button", { text: shortDate(date), cls: "sws-calendar-list-date" }).addEventListener("click", () => {
        plugin.calendarSelectedDate = date;
        plugin.calendarAnchorDate = date;
        void plugin.setCalendarView("month");
      });
      renderProjectDeadlineStrip(plugin, group, deadline, "sws-calendar-list-deadline");
    });
  const deadlineRows = body.querySelectorAll(".sws-calendar-project-deadline-row").length;
  if (!rows.length && !deadlineRows) body.createDiv("smart-homepage-empty").setText("此分区没有待办。");
}

async function renderDayPanel(plugin: SmartHomepagePlugin, panel: HTMLElement, date: string, sourceLocked: boolean, selectionSequence?: number, agendaMode = false, deadlineMap: CalendarDeadlineMap = new Map(), shellState?: CalendarShellState): Promise<void> {
  panel.dataset.calendarPanelDate = date;
  const historyReadOnly = agendaMode && date < todayDateOnly();
  const effectiveSourceLocked = sourceLocked || historyReadOnly;

  const create = effectiveSourceLocked ? null : panel.createDiv("sws-calendar-create");
  if (create) renderCalendarDayQuickInput(plugin, create, panel, date, shellState);
  else if (plugin.isCalendarStreakGraceActive(date) || plugin.isCalendarCorrectionActive(date)) {
    const lock = panel.createDiv("sws-calendar-history-lock");
    const streakGrace = plugin.isCalendarStreakGraceActive(date);
    lock.createSpan({
      text: streakGrace
        ? "昨日补录中：只修正昨天真实完成的状态与数量，完成后重新结算。"
        : "历史修正中：完成与结算字段仍锁定。",
      cls: "smart-homepage-muted"
    });
    if (streakGrace) lock.createEl("button", { text: "完成补录并重算" }).addEventListener("click", () => void plugin.finishCalendarStreakGrace(date));
  }
  const loading = panel.createDiv({ text: "加载中…", cls: "sws-calendar-loading" });
  const todos = (await readTodosForDate(plugin.app, plugin.settings, date)).filter(calendarTodoVisibleInCalendar);
  if (selectionSequence !== undefined && (selectionSequence !== plugin.calendarSelectionSequence || plugin.workspaceLevel !== "calendar" || plugin.calendarSelectedDate !== date)) return;
  loading.remove();
  const visible = plugin.calendarFilter === "all" ? todos : todos.filter((todo) => todoMatchesCalendarFilter(todo, plugin.calendarFilter));
  if (!todos.length) {
    const empty = panel.createDiv("sws-calendar-empty");
    empty.createDiv({ text: "今日暂无安排", cls: "smart-homepage-muted" });
    if (create) empty.createEl("button", { text: "+ 新增待办" }).addEventListener("click", () => create.querySelector<HTMLInputElement>("input")?.focus());
  } else {
    if (agendaMode && historyReadOnly) renderCalendarHistoryActions(plugin, panel, visible, date);
    else if (agendaMode) renderCalendarAgenda(plugin, panel, visible, effectiveSourceLocked, false);
    else renderCalendarUnifiedQueue(plugin, panel, visible, effectiveSourceLocked, { reorderable: true, canonicalTodos: todos });
    if (!visible.length) panel.createDiv("smart-homepage-empty").setText("此日期没有符合筛选的待办。");
  }
  const deadlines = deadlineMap.get(date) ?? [];
  if (deadlines.length) {
    const section = panel.createDiv("sws-calendar-project-deadlines");
    section.createEl("h3", { text: "项目截止" });
    deadlines.forEach((deadline) => renderProjectDeadlineStrip(plugin, section, deadline, "sws-calendar-detail-deadline"));
  }
}

function renderCalendarDayQuickInput(plugin: SmartHomepagePlugin, parent: HTMLElement, panel: HTMLElement, date: string, shellState?: CalendarShellState): void {
  const form = parent.createEl("form", { cls: "sws-calendar-quick-input" });
  const input = form.createEl("input", { type: "text", placeholder: "新增一项待办…" });
  const submit = form.createEl("button", { attr: { type: "submit", "aria-label": "新增待办", title: "新增待办" } });
  setIcon(submit, "plus");
  const workspace = panel.closest<HTMLElement>(".sws-calendar-workspace");
  const capturedShell = shellState ?? (workspace ? calendarShellStates.get(workspace) : undefined);
  const pendingInteractionIds: number[] = [];
  const queue = new TodayQuickAddQueue<TodayTodo>(async title => {
    const interactionId = pendingInteractionIds.shift();
    if (interactionId) plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
    const created = await plugin.addCalendarQuickTodo(date, title, interactionId);
    if (!created?.stableId) throw new Error("任务未创建：日期可能已经收卷");
    return created;
  });
  let composing = false;
  const enqueue = (title: string): void => {
    const preview = parent.createDiv("sws-calendar-quick-pending");
    preview.setText(title);
    preview.setAttr("aria-busy", "true");
    const commit = (): void => {
      const interactionId = plugin.renderInstrumentation.beginInteraction("calendar", "quick-add");
      pendingInteractionIds.push(interactionId);
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
      void queue.enqueue(title).then(created => {
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
        preview.remove();
        try { patchCalendarDayProjection(plugin, panel, date, created, capturedShell); }
        catch (error) { new Notice(`任务已保存，但日历视图更新失败：${error instanceof Error ? error.message : String(error)}`, 5000); }
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
        plugin.renderInstrumentation.finishInteraction(interactionId, "success");
      }).catch(error => {
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
        new Notice(error instanceof Error ? error.message : String(error), 5000);
        if (preview.isConnected) {
          preview.addClass("is-failed");
          preview.setAttr("aria-busy", "false");
          const retry = preview.createEl("button", { text: "重试", cls: "sws-calendar-quick-retry", attr: { type: "button" } });
          retry.addEventListener("click", () => {
            retry.remove();
            preview.removeClass("is-failed");
            preview.setAttr("aria-busy", "true");
            commit();
          });
        }
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
        plugin.renderInstrumentation.finishInteraction(interactionId, "error");
      });
    };
    commit();
  };
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", event => {
    if ((event.isComposing || composing) && event.key === "Enter") event.preventDefault();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (composing) return;
    const title = input.value.trim();
    if (!title || title.length > 500) return;
    input.value = "";
    input.focus({ preventScroll: true });
    enqueue(title);
  });
}

function patchCalendarDayProjection(
  plugin: SmartHomepagePlugin,
  panel: HTMLElement,
  date: string,
  todo: TodayTodo,
  capturedShell?: CalendarShellState
): void {
  if (legacyTodoRetiredForActiveView(plugin.app.vault.adapter)) return;
  const workspace = panel.closest<HTMLElement>(".sws-calendar-workspace");
  const shell = capturedShell ?? (workspace && calendarShellStates.get(workspace));
  if (shell) {
    let entry = shell.model.entries.find(item => item.file.basename === date);
    if (!entry) {
      entry = { file: todo.file, todos: [], content: "" };
      shell.model.entries.push(entry);
    }
    if (!entry.todos.some(item => item.stableId === todo.stableId)) entry.todos.push(todo);
    const todos = entry.todos.filter(calendarTodoVisibleInCalendar);
    const previous = shell.model.index.get(date);
    const summary: CalendarDaySummary = {
      date,
      hasDiary: previous?.hasDiary ?? Boolean("stat" in entry.file),
      openTodoCount: todos.filter(item => !item.completed).length,
      importantOpenTodoCount: todos.filter(item => !item.completed && item.important).length,
      completedTodoCount: todos.filter(item => item.completed).length,
      hasLockedOutcome: previous?.hasLockedOutcome ?? false,
      topOpenTodos: calendarPreviewTodos(todos)
    };
    const index = new Map(shell.model.index);
    index.set(date, summary);
    shell.model = { ...shell.model, index };
    if (shell.activeStage) patchMonthDaySummary(shell.activeStage, date, summary);
    shell.overviewCapacity?.patchTodo?.(date, todo);
  }
  if (!panel.isConnected || panel.dataset.calendarPanelDate !== date) return;
  if (!todoMatchesCalendarFilter(todo, plugin.calendarFilter)) {
    panel.querySelector(".sws-calendar-empty")?.remove();
    const empty = panel.querySelector<HTMLElement>(".smart-homepage-empty") ?? panel.createDiv("smart-homepage-empty");
    empty.setText("此日期没有符合筛选的待办。");
    return;
  }
  panel.querySelector(".sws-calendar-empty")?.remove();
  panel.querySelector(".smart-homepage-empty")?.remove();
  const agenda = panel.querySelector<HTMLElement>(".sws-calendar-agenda") ?? panel.createDiv("sws-calendar-agenda");
  const before = agenda.querySelector<HTMLElement>(".sws-calendar-agenda-routine, .sws-calendar-completed");
  const existingCount = agenda.children.length;
  renderCalendarTaskRow(plugin, agenda, todo, false, false, 0, undefined, "agenda-collapsed");
  const createdRow = agenda.children.item(existingCount);
  if (createdRow && before) agenda.insertBefore(createdRow, before);
}

function renderCalendarHistoryActions(plugin: SmartHomepagePlugin, panel: HTMLElement, visible: TodayTodo[], date: string): void {
  const list = panel.createDiv("sws-calendar-history-list");
  visible.forEach((todo) => {
    const row = list.createDiv(`sws-calendar-history-item${todo.completed ? " is-completed" : ""}${todo.important ? " is-important" : ""}`);
    const status = row.createSpan({ cls: "sws-calendar-history-status", attr: { "aria-hidden": "true" } });
    setIcon(status, todo.completed ? "check" : "circle");
    const copy = row.createDiv("sws-calendar-history-copy");
    copy.createSpan({ text: todo.text, cls: "sws-calendar-history-title" });
    if (todo.children.length) {
      const completedChildren = todo.children.filter((child) => child.completed).length;
      copy.createSpan({ text: `子项完成 ${completedChildren}/${todo.children.length}`, cls: "sws-calendar-history-meta" });
    }
    if (!todo.completed) {
      row.addClass("is-actionable");
      row.setAttr("aria-label", `${todo.text}，右键可补做或延期`);
      row.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        showHistoricalTodoMenu(plugin, event, todo, date);
      });
    }
  });
}

function renderCalendarAgenda(plugin: SmartHomepagePlugin, panel: HTMLElement, visible: TodayTodo[], sourceLocked: boolean, revealCompleted = false): void {
  const open = visible.filter((todo) => !todo.completed);
  const ordered = [...open].sort(compareAgendaTodos);
  const routine = ordered.filter((todo) => todo.source === "daily-template");
  const regular = ordered.filter((todo) => todo.source !== "daily-template");
  const agenda = panel.createDiv("sws-calendar-agenda");
  regular.forEach((todo) => renderCalendarTaskRow(plugin, agenda, todo, false, sourceLocked, 0, undefined, "agenda-collapsed"));
  if (routine.length) {
    const details = agenda.createEl("details", { cls: "sws-calendar-agenda-routine" });
    details.createEl("summary", { text: `例行 · ${routine.length} ›` });
    details.addEventListener("toggle", () => {
      if (!details.open || details.dataset.agendaRendered === "true") return;
      details.dataset.agendaRendered = "true";
      routine.forEach((todo) => renderCalendarTaskRow(plugin, details, todo, false, sourceLocked, 0, undefined, "agenda-expanded"));
    });
  }
  const completed = visible.filter((todo) => todo.completed);
  if (completed.length) {
    const details = agenda.createEl("details", { cls: "sws-calendar-completed" });
    if (plugin.calendarFilter === "completed" || revealCompleted) details.open = true;
    details.createEl("summary", { text: `已完成 ${completed.length}项` });
    completed.forEach((todo) => renderCalendarTaskRow(plugin, details, todo, false, sourceLocked, 0, undefined, "agenda-expanded"));
  }
}

function compareAgendaTodos(left: TodayTodo, right: TodayTodo): number {
  const rank = agendaGroupRank(left) - agendaGroupRank(right);
  if (rank) return rank;
  const leftTime = agendaTime(left.reminderAt);
  const rightTime = agendaTime(right.reminderAt);
  if (leftTime !== null || rightTime !== null) {
    if (leftTime === null) return 1;
    if (rightTime === null) return -1;
    if (leftTime !== rightTime) return leftTime - rightTime;
  }
  return left.line - right.line;
}

function agendaTime(value: string): number | null {
  const match = /(?:T|\s)(\d{2}):(\d{2})/.exec(value) ?? /^(\d{2}):(\d{2})/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function agendaGroupRank(todo: TodayTodo): number {
  if (todo.important) return 0;
  if (todo.source === "project") return 1;
  if (todo.source === "ordinary") return 2;
  return 3;
}

function renderCalendarUnifiedQueue(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  visible: TodayTodo[],
  sourceLocked: boolean,
  options: { draggable?: boolean; reorderable?: boolean; compact?: boolean; canonicalTodos?: TodayTodo[] } = {}
): void {
  const canonicalTodos = options.canonicalTodos ?? visible;
  const presentation = deriveActiveQueuePresentation(visible);
  const { importantOpen: important, ordinaryOpen: ordinary, ordinalByItem: ordinalByTodo } = presentation;
  if (important.length) {
    const section = parent.createDiv("sws-calendar-task-group is-important");
    section.createEl("h3", { text: `今日要事 ${important.length}${important.length > 5 ? " · 略多" : ""}` });
    important.forEach((todo) => renderCalendarTaskRow(plugin, section, todo, Boolean(options.draggable), sourceLocked, ordinalByTodo.get(todo)!, options.reorderable ? canonicalTodos : undefined));
    attachCalendarLiveReorder(plugin, section, important, sourceLocked, Boolean(options.reorderable));
  }
  if (ordinary.length) {
    const section = parent.createDiv("sws-calendar-task-group is-ordinary");
    section.createEl("h3", { text: "待办库存" });
    ordinary.forEach((todo) => renderCalendarTaskRow(plugin, section, todo, Boolean(options.draggable), sourceLocked, ordinalByTodo.get(todo)!, options.reorderable ? canonicalTodos : undefined));
    attachCalendarLiveReorder(plugin, section, ordinary, sourceLocked, Boolean(options.reorderable));
  }
  const completed = visible.filter((todo) => todo.completed);
  if (!completed.length) return;
  const details = parent.createEl("details", { cls: "sws-calendar-completed" });
  if (plugin.calendarFilter === "completed") details.open = true;
  details.createEl("summary", { text: `已完成 ${completed.length}项` });
  completed.forEach((todo) => renderCalendarTaskRow(plugin, details, todo, false, sourceLocked, 0, options.reorderable ? canonicalTodos : undefined));
}

export type CalendarTaskRowPresentation = "full" | "agenda-collapsed" | "agenda-expanded";

export function renderCalendarTaskRow(plugin: SmartHomepagePlugin, parent: HTMLElement, todo: TodayTodo, draggable = false, sourceLocked = false, order = 0, reorderTodos?: TodayTodo[], presentation: CalendarTaskRowPresentation = "full"): void {
  const policy = calendarMovePolicy(todo.source, sourceLocked);
  const inspectorPresentation = presentation !== "full";
  const canTransferDate = !inspectorPresentation && draggable && policy.movable && !todo.completed;
  const correction = sourceLocked && plugin.isCalendarCorrectionActive(todo.file.basename);
  const streakGrace = sourceLocked && plugin.isCalendarStreakGraceActive(todo.file.basename);
  const canReorder = Boolean(!inspectorPresentation && reorderTodos && plugin.calendarFilter === "all" && (!sourceLocked || correction) && todo.stableId && !todo.completed);
  const agendaCollapsed = presentation === "agenda-collapsed";
  const item = parent.createDiv("sws-calendar-todo-item");
  item.dataset.swsTodoKey = todo.stableId ? `${todo.file.path}:${todo.stableId}` : `${todo.file.path}:${todo.text}`;
  const row = item.createDiv(`sws-calendar-todo is-${todo.source}${todo.completed ? " is-completed" : ""}${inspectorPresentation ? " is-inspector" : ""}${todo.important ? " is-important" : ""}`);
  row.dataset.swsTodoKey = todo.stableId ? `${todo.file.path}:${todo.stableId}` : `${todo.file.path}:${todo.text}`;
  // Context menu must be mounted on the compact row before its expanded detail
  // is hydrated, otherwise collapsed Calendar tasks cannot be deleted by right-click.
  const openTaskContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    showTodoMenu(plugin, event, todo, sourceLocked, correction);
  };
  row.addEventListener("contextmenu", openTaskContextMenu);
  if (!inspectorPresentation) attachCalendarReorderTarget(plugin, row, todo, reorderTodos, sourceLocked);
  const content = row.createDiv("sws-calendar-todo-content");
  const lead = content.createDiv("sws-calendar-todo-lead");
  let todoTitle: HTMLElement;
  if (canTransferDate || canReorder) {
    const handle = lead.createSpan({ text: "⠿", cls: "sws-calendar-drag-handle", attr: { title: "拖动排序" } });
    handle.draggable = true;
    row.addClass("is-draggable");
    handle.addEventListener("dragstart", (event) => {
      if (canTransferDate) event.dataTransfer?.setData("text/x-sws-calendar-todo", todoKey(todo));
      if (canReorder) event.dataTransfer?.setData("text/x-sws-calendar-reorder", calendarDragPayload(todo));
      if (canReorder) event.dataTransfer?.setData(calendarDragGroupType(todo.important), "1");
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    });
  }
  if (!inspectorPresentation && order > 0) lead.createSpan({ text: String(order).padStart(2, "0"), cls: "sws-calendar-todo-order" });
  const checkbox = lead.createEl("input", { type: "checkbox", attr: { "aria-label": `完成 ${todo.text}` } });
  checkbox.checked = todo.completed;
  const ownership = projectQuantityPresentation(todo);
  checkbox.disabled = (sourceLocked && !streakGrace) || !ownership.parentCompletionEditable;
  if (ownership.parentCompletionEditable) {
    let completionPending = false;
    checkbox.addEventListener("change", async () => {
      if (completionPending) return;
      completionPending = true;
      checkbox.disabled = true;
      row.addClass("is-pending");
      const requested = checkbox.checked;
      row.toggleClass("is-completed", requested);
      todoTitle.toggleClass("smart-homepage-done", requested);
      try {
        await plugin.setCalendarTodoCompleted(todo, requested);
      } catch {
        checkbox.checked = !requested;
        row.toggleClass("is-completed", !requested);
        todoTitle.toggleClass("smart-homepage-done", !requested);
      } finally {
        completionPending = false;
        checkbox.disabled = sourceLocked && !streakGrace;
        row.removeClass("is-pending");
      }
    });
  }
  if (todo.important && !inspectorPresentation) lead.createSpan({ text: "★", cls: "sws-calendar-important", attr: { "aria-label": "当日要事" } });
  todoTitle = lead.createSpan({ text: todo.text, cls: "sws-calendar-todo-text" });
  let compactQuantity: HTMLElement | undefined;
  if (agendaCollapsed) {
    row.addClass("is-agenda-collapsed");
    if (todo.reminderAt) row.createSpan({ text: reminderLabel(todo.reminderAt), cls: "sws-calendar-todo-reminder" });
    if (quantityEditorOwnedBy(todo) && todo.quantity) compactQuantity = renderCalendarQuantitySummary(row, todo.quantity.current, todo.quantity.total, todo.quantity.unit);
    else if (ownership.leaves.length) renderCalendarCompactChildProgress(row, ownership);
  }
  const expandedNodes: HTMLElement[] = [];
  const trackExpanded = <T extends HTMLElement>(node: T): T => {
    if (agendaCollapsed) expandedNodes.push(node);
    return node;
  };
  const hydrateExpanded = () => {
    if (item.dataset.agendaExpanded === "true") return;
    item.dataset.agendaExpanded = "true";
    if (!inspectorPresentation) trackExpanded(lead.createSpan({ text: calendarSourceLabel(todo), cls: "sws-calendar-source" }));
    if (todo.description) trackExpanded(content.createDiv({ text: todo.description, cls: "sws-calendar-todo-description" }));
    if (!agendaCollapsed && todo.reminderAt) row.createSpan({ text: reminderLabel(todo.reminderAt), cls: "sws-calendar-todo-reminder" });
    if (quantityEditorOwnedBy(todo) && todo.quantity) {
      compactQuantity?.remove();
      const control = renderCalendarQuantity(plugin, row, todo.text, todo.quantity.current, todo.quantity.total, todo.quantity.unit, (sourceLocked && !streakGrace) || todo.file.path === plugin.settings.calendarInboxPath, (value) => plugin.setCalendarTodoQuantity(todo, value));
      if (agendaCollapsed) trackExpanded(control);
    }
    const menuButton = iconButton(row, "ellipsis", "任务操作");
    menuButton.addClass("sws-calendar-todo-menu");
    const openMenu = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); showTodoMenu(plugin, event, todo, sourceLocked, correction); };
    menuButton.addEventListener("click", openMenu);
    trackExpanded(menuButton);
    if (todo.children.length) {
      const subtodoHost = agendaCollapsed ? trackExpanded(item.createDiv("sws-calendar-agenda-expanded-children")) : item;
      renderSubTodos(plugin, subtodoHost, todo, sourceLocked);
    }
  };
  if (agendaCollapsed && agendaRowNeedsExpansion(todo, ownership)) {
    const disclosure = row.createEl("button", { cls: "sws-calendar-agenda-disclosure", attr: { type: "button", "aria-expanded": "false", "aria-label": "展开详情" } });
    setIcon(disclosure, "chevron-right");
    disclosure.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const expanded = disclosure.getAttr("aria-expanded") === "true";
      disclosure.setAttr("aria-expanded", String(!expanded));
      disclosure.empty();
      setIcon(disclosure, expanded ? "chevron-right" : "chevron-down");
      disclosure.setAttr("aria-label", expanded ? "展开详情" : "收起详情");
      if (!expanded) {
        expandedNodes.forEach((node) => { node.hidden = false; });
        hydrateExpanded();
      } else {
        expandedNodes.forEach((node) => { node.hidden = true; });
      }
      item.toggleClass("is-agenda-expanded", !expanded);
      row.toggleClass("is-agenda-expanded", !expanded);
    });
  } else {
    hydrateExpanded();
  }
}

function agendaRowNeedsExpansion(todo: TodayTodo, ownership: ReturnType<typeof projectQuantityPresentation>): boolean {
  return Boolean(todo.description || todo.children.length || todo.source !== "ordinary" || todo.quantity || ownership.leaves.length);
}

function attachCalendarLiveReorder(plugin: SmartHomepagePlugin, group: HTMLElement, todos: TodayTodo[], sourceLocked: boolean, reorderable: boolean): void {
  if (!reorderable || plugin.calendarFilter !== "all" || (sourceLocked && !plugin.isCalendarCorrectionActive(plugin.calendarSelectedDate))) return;
  const entries = todos.filter((todo) => Boolean(todo.stableId) && !todo.completed).map((todo) => ({
    key: `${todo.file.path}:${todo.stableId}`,
    item: todo
  }));
  attachQueueLiveDrag(group, {
    entries,
    rowSelector: ".sws-calendar-todo-item",
    handleSelector: ".sws-queue-drag-handle",
    onCommit: (moving, target, placement) => plugin.placeTodoInQueue(moving, target, placement, { motion: "none" }),
    onError: (error) => new Notice(error instanceof Error ? error.message : String(error))
  });
}

function renderCalendarQuantity(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  label: string,
  current: number,
  total: number,
  unit: string,
  disabled: boolean,
  onCommit: (value: number) => Promise<void>,
  options: { showProgress?: boolean } = {}
): HTMLElement {
  const quantity = parent.createDiv("sws-calendar-todo-quantity smart-workspace-quantity-controls");
  const progress = options.showProgress !== false
    ? renderProgress(plugin, quantity, total > 0 ? current / total * 100 : null, `${label}完成进度`, "smart-homepage-quantity-progress sws-calendar-todo-progress")
    : null;
  const amount = quantity.createSpan({ cls: "sws-calendar-todo-amount" });
  const input = quantity.createEl("input", { type: "number", value: String(current), attr: { min: "0", max: String(total), step: "any", "aria-label": `${label}当前完成数量` } });
  input.disabled = disabled;
  let displayedCurrent = current;
  let pending = false;
  const display = (value: number) => {
    displayedCurrent = value;
    input.value = String(value);
    amount.setText(`${value} / ${total}${unit}`);
    if (progress) updateProgress(progress, total > 0 ? value / total * 100 : null);
  };
  display(current);
  const submit = async () => {
    if (pending) return;
    const parsed = Number(input.value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      display(displayedCurrent);
      return;
    }
    const next = parsed;
    if (next === displayedCurrent) {
      display(displayedCurrent);
      return;
    }
    pending = true;
    const previous = displayedCurrent;
    display(next);
    input.disabled = true;
    try {
      await onCommit(next);
    } catch {
      display(previous);
    } finally {
      pending = false;
      input.disabled = disabled;
    }
  };
  input.addEventListener("input", () => {
    const parsed = Number(input.value);
    if (progress && Number.isFinite(parsed) && parsed >= 0) updateProgress(progress, total > 0 ? parsed / total * 100 : null);
  });
  input.addEventListener("change", () => void submit());
  input.addEventListener("blur", () => void submit());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); input.blur(); }
    if (event.key === "Escape") { event.preventDefault(); display(displayedCurrent); input.blur(); }
  });
  return quantity;
}

function renderCalendarQuantitySummary(parent: HTMLElement, current: number, total: number, unit: string): HTMLElement {
  return parent.createSpan({ cls: "sws-calendar-todo-quantity-compact", text: `${current} / ${total}${unit}` });
}

function renderCalendarCompactChildProgress(parent: HTMLElement, presentation: ReturnType<typeof projectQuantityPresentation>): HTMLElement {
  const text = presentation.amounts.length === 1 ? presentation.amounts[0] : `${Math.round(presentation.percent)}%`;
  return parent.createSpan({ cls: "sws-calendar-todo-quantity-compact", text });
}

function renderSubTodos(plugin: SmartHomepagePlugin, item: HTMLElement, todo: TodayTodo, sourceLocked: boolean): void {
  const details = item.createEl("details", { cls: "sws-calendar-subtodos" });
  details.createEl("summary", { text: `${todo.children.filter((child) => child.completed).length} / ${todo.children.length} · ${todo.children.length}项` });
  todo.children.forEach((child) => {
    const row = details.createDiv(`sws-calendar-subtodo${child.completed ? " is-completed" : ""}`);
    row.dataset.swsTodoKey = child.stableId ? `${todo.file.path}:${child.stableId}` : `${todo.file.path}:${todo.stableId ?? todo.text}:${child.text}`;
    const lead = row.createDiv("sws-calendar-todo-lead");
    const checkbox = lead.createEl("input", { type: "checkbox", attr: { "aria-label": `完成 ${child.text}` } });
    const childTitle = lead.createSpan({ text: child.text, cls: "sws-calendar-todo-text" });
    checkbox.checked = child.completed;
    const projectQuantityLeaf = isProjectQuantityLeaf(todo, child);
    const streakGrace = sourceLocked && plugin.isCalendarStreakGraceActive(todo.file.basename);
    checkbox.disabled = (sourceLocked && !streakGrace) || projectQuantityLeaf;
    if (!projectQuantityLeaf) checkbox.addEventListener("change", () => {
      const requested = checkbox.checked;
      row.toggleClass("is-completed", requested);
      childTitle.toggleClass("smart-homepage-done", requested);
      void plugin.completeSubTodo(todo.file, child, requested).catch(() => {
        checkbox.checked = !requested;
        row.toggleClass("is-completed", !requested);
        childTitle.toggleClass("smart-homepage-done", !requested);
      });
    });
    if (child.quantity) renderCalendarQuantity(plugin, row, child.text, child.quantity.current, child.quantity.total, child.quantity.unit, sourceLocked && !streakGrace, (value) => plugin.setCalendarSubTodoQuantity(todo, child, value), { showProgress: false });
    if (!sourceLocked) {
      const button = iconButton(row, "ellipsis", "子待办操作");
      button.addClass("sws-calendar-todo-menu");
      const open = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); showSubTodoMenu(plugin, event, todo, child); };
      button.addEventListener("click", open);
      row.addEventListener("contextmenu", open);
    }
  });
}

function renderProjectQuantitySummary(parent: HTMLElement, presentation: ReturnType<typeof projectQuantityPresentation>): void {
  const summary = parent.createDiv("sws-project-quantity-summary");
  summary.createSpan({ text: `${Math.round(presentation.percent)}% · ${presentation.status}` });
  presentation.amounts.forEach((amount) => summary.createSpan({ text: amount }));
}

function showHistoricalTodoMenu(plugin: SmartHomepagePlugin, event: MouseEvent, todo: TodayTodo, date: string): void {
  const menu = new Menu();
  let hasAction = false;
  if (!todo.completed && projectQuantityPresentation(todo).parentCompletionEditable) {
    menu.addItem((item) => item.setTitle("补做完成").setIcon("check").onClick(() => void plugin.completeHistoricalCalendarTodo(todo, date)));
    hasAction = true;
  }
  const canDefer = !todo.completed && calendarMovePolicy(todo.source, false).movable;
  if (canDefer) {
    if (hasAction) menu.addSeparator();
    const today = todayDateOnly();
    const tomorrow = addDateOnlyDays(today, 1)!;
    menu.addItem((item) => item.setTitle("延期到今天").setIcon("calendar-check").onClick(() => void plugin.deferHistoricalCalendarTodo(todo, date, today)));
    menu.addItem((item) => item.setTitle("延期到明天").setIcon("calendar-plus").onClick(() => void plugin.deferHistoricalCalendarTodo(todo, date, tomorrow)));
    menu.addItem((item) => item.setTitle("延期到指定日期…").setIcon("calendar-arrow-down").onClick(() => plugin.promptHistoricalCalendarDefer(todo, date)));
    hasAction = true;
  }
  if (hasAction) menu.addSeparator();
  if (todo.sourcePath) {
    menu.addItem((item) => item
      .setTitle(todo.source === "project" ? "前往项目" : todo.source === "daily-template" ? "前往习惯 / 模板" : "前往来源")
      .setIcon("external-link")
      .onClick(() => void plugin.openFile(todo.sourcePath)));
  }
  menu.addItem((item) => item.setTitle("查看日记").setIcon("book-open").onClick(() => void plugin.openCalendarDiary(date)));
  menu.showAtMouseEvent(event);
}

function showTodoMenu(plugin: SmartHomepagePlugin, event: MouseEvent, todo: TodayTodo, sourceLocked: boolean, correction = false): void {
  const policy = calendarTodoMenuPolicy(todo, sourceLocked, plugin.settings.calendarInboxPath);
  const menu = new Menu();
  const add = (action: CalendarTodoMenuAction, title: string, icon: string, run: () => void) => {
    if (policy.actions.includes(action)) menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick(run));
  };
  add("toggle-important", todo.important ? "取消当日要事" : "设为当日要事", todo.important ? "star-off" : "star", () => void plugin.setTodoImportant(todo, !todo.important));
  add("reminder", "设置提醒…", "bell", () => plugin.openTodoReminderModal(todo));
  if (!sourceLocked && todo.file.path !== plugin.settings.calendarInboxPath) {
    menu.addItem((item) => item.setTitle("上移").setIcon("arrow-up").onClick(() => void plugin.moveTodoInQueue(todo, "up")));
    menu.addItem((item) => item.setTitle("下移").setIcon("arrow-down").onClick(() => void plugin.moveTodoInQueue(todo, "down")));
  }
  if (policy.actions.some((action) => action.startsWith("move-"))) menu.addSeparator();
  const sourceDate = todo.file.basename;
  const tomorrow = addDateOnlyDays(todayDateOnly(), 1)!;
  if (sourceDate !== todayDateOnly()) add("move-today", "移到今天", "calendar-check", () => void plugin.transferCalendarTodo(todo, { kind: "date", date: todayDateOnly() }, "move"));
  if (sourceDate !== tomorrow) add("move-tomorrow", "移到明天", "calendar-plus", () => void plugin.transferCalendarTodo(todo, { kind: "date", date: tomorrow }, "move"));
  add("move-date", "移到指定日期…", "calendar-arrow-down", () => plugin.promptCalendarTransfer(todo, "move"));
  add("copy-today", "复制到今天", "copy-check", () => void plugin.transferCalendarTodo(todo, { kind: "date", date: todayDateOnly() }, "copy"));
  add("copy-tomorrow", "复制到明天", "calendar-days", () => void plugin.transferCalendarTodo(todo, { kind: "date", date: addDateOnlyDays(todayDateOnly(), 1)! }, "copy"));
  add("copy-date", "复制到…", "copy", () => plugin.promptCalendarTransfer(todo, "copy"));
  if (policy.actions.includes("edit") || policy.actions.includes("delete") || policy.actions.includes("open-source")) menu.addSeparator();
  add("edit", "编辑", "pencil", () => plugin.openTodoEditModal(todo));
  add("delete", "删除", "trash-2", () => void plugin.deleteCalendarTodo(todo));
  add("open-source", todo.source === "project" ? "前往项目" : todo.source === "daily-template" ? "前往模板" : "前往来源", "external-link", () => void plugin.openFile(todo.sourcePath));
  add("open-diary", "查看日记", "book-open", () => void plugin.openCalendarDiary(todo.file.basename));
  if (correction && todo.source === "ordinary") menu.addItem((item) => item.setTitle("修正标题、描述与子待办…").setIcon("pencil").onClick(() => plugin.openTodoEditModal(todo)));
  menu.showAtMouseEvent(event);
}

function showSubTodoMenu(plugin: SmartHomepagePlugin, event: MouseEvent, owner: TodayTodo, child: TodaySubTodo): void {
  const menu = new Menu();
  menu.addItem((item) => item.setTitle("上移").setIcon("arrow-up").onClick(() => void plugin.moveSubTodoInQueue(owner.file, child, "up")));
  menu.addItem((item) => item.setTitle("下移").setIcon("arrow-down").onClick(() => void plugin.moveSubTodoInQueue(owner.file, child, "down")));
  menu.addSeparator();
  menu.addItem((item) => item.setTitle("编辑").setIcon("pencil").onClick(() => plugin.openSubTodoEditModal(owner, child)));
  menu.addItem((item) => item.setTitle("删除").setIcon("trash-2").onClick(() => plugin.confirmDeleteSubTodo(owner.file, owner.text, child)));
  menu.showAtMouseEvent(event);
}

async function showDayMenu(plugin: SmartHomepagePlugin, event: MouseEvent, date: string): Promise<void> {
  const today = todayDateOnly();
  const todayTodos = await readTodosForDate(plugin.app, plugin.settings, today);
  const todayLocked = Boolean((await calendarIndexFor(plugin.app).snapshot(plugin.settings)).get(today)?.hasLockedOutcome);
  const movable = todayTodos.filter((todo) => !todo.completed && calendarMovePolicy(todo.source, todayLocked).movable);
  const important = todayTodos.filter((todo) => todo.important && !todo.completed && calendarMovePolicy(todo.source, todayLocked).copyable);
  const actions = calendarDayMenuActions({ date, today, movableTodayCount: movable.length, copyableImportantCount: important.length });
  const menu = new Menu();
  if (actions.includes("create")) menu.addItem((item) => item.setTitle("新增待办").setIcon("plus").onClick(() => plugin.openCalendarQuickTodo(date)));
  if (actions.includes("open-diary")) menu.addItem((item) => item.setTitle("打开日记").setIcon("book-open").onClick(() => void plugin.openCalendarDiary(date)));
  if (actions.length > 2) menu.addSeparator();
  if (actions.includes("move-today-open")) menu.addItem((item) => item.setTitle("将今日未完成移到此日").setIcon("calendar-arrow-down").onClick(() => void plugin.transferTodayCalendarTodos(date, "move")));
  if (actions.includes("copy-today-important")) menu.addItem((item) => item.setTitle("复制今日要事到此日").setIcon("copy-check").onClick(() => void plugin.transferTodayCalendarTodos(date, "copy-important")));
  menu.showAtMouseEvent(event);
}

function attachDayHoverPreview(root: HTMLElement, button: HTMLElement, date: string, summary?: CalendarDaySummary): void {
  daySummaryByCell.set(button, summary);
  let timer: number | null = null;
  let preview: HTMLElement | null = null;
  const close = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    const closing = preview;
    preview = null;
    if (!closing) return;
    closing.addClass("is-closing");
    window.setTimeout(() => closing.remove(), 130);
  };
  button.addEventListener("mouseenter", () => {
    timer = window.setTimeout(() => {
      timer = null;
      const current = daySummaryByCell.get(button);
      if (!current || (!current.openTodoCount && !current.completedTodoCount)) return;
      root.querySelectorAll<HTMLElement>(".sws-calendar-hover-preview").forEach((element) => element.remove());
      preview = root.createDiv("sws-calendar-hover-preview");
      const heading = preview.createDiv("sws-calendar-hover-preview-head");
      heading.createSpan({ text: "日历概览", cls: "sws-calendar-hover-preview-kicker" });
      heading.createEl("strong", { text: compactDateLabel(date), cls: "sws-calendar-hover-preview-title" });
      preview.createDiv({ text: `${current.openTodoCount}项未完成`, cls: "sws-calendar-hover-count" });
      if (current.topOpenTodos.length) {
        const list = preview.createDiv("sws-calendar-hover-list");
        current.topOpenTodos.forEach((todo) => list.createDiv({
          text: `${todo.important ? "★" : "□"} ${todo.title}`,
          cls: "sws-calendar-hover-task",
          attr: { "aria-label": todo.title }
        }));
      }
      if (current.openTodoCount > current.topOpenTodos.length) preview.createDiv({ text: `+${current.openTodoCount - current.topOpenTodos.length}项`, cls: "sws-calendar-hover-more" });
      if (current.completedTodoCount) preview.createDiv({ text: `已完成 ${current.completedTodoCount}项`, cls: "sws-calendar-hover-completed" });
      positionPreview(root, button, preview);
    }, 350);
  });
  button.addEventListener("mouseleave", close);
  button.addEventListener("blur", close);
}

function attachKeyEventsHoverPreview(plugin: SmartHomepagePlugin, root: HTMLElement, anchor: HTMLElement, date: string, keyEvents: readonly KeyEvent[], closed = false): void {
  let timer: number | null = null;
  let hideTimer: number | null = null;
  let preview: HTMLElement | null = null;
  const hide = () => {
    if (timer !== null) window.clearTimeout(timer);
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    timer = null;
    hideTimer = null;
    const closing = preview;
    preview = null;
    if (!closing) return;
    closing.addClass("is-closing");
    window.setTimeout(() => closing.remove(), 130);
  };
  const keepOpen = () => {
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    hideTimer = null;
    preview?.removeClass("is-closing");
  };
  const scheduleHide = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    if (!preview) return;
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, 180);
  };
  anchor.addEventListener("mouseenter", () => {
    keepOpen();
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      if (!anchor.isConnected || !root.isConnected) return;
      const scroll = anchor.closest<HTMLElement>(".sws-calendar-week-scroll");
      if (scroll) {
        const visible = scroll.getBoundingClientRect();
        const cell = anchor.getBoundingClientRect();
        if (cell.bottom <= visible.top || cell.top >= visible.bottom) return;
      }
      // Key events remain readable from their Calendar cells when the
      // right-hand Day Inspector is open (including pinned mode).
      root.querySelectorAll<HTMLElement>(".sws-calendar-key-events-hover-preview").forEach((element) => element.remove());
      preview = root.createDiv("sws-calendar-hover-preview sws-calendar-key-events-hover-preview");
      preview.addEventListener("mouseenter", keepOpen);
      preview.addEventListener("mouseleave", scheduleHide);
      const heading = preview.createDiv("sws-calendar-hover-preview-head");
      heading.createSpan({ text: closed ? "已收卷 · 关键事件" : "关键事件", cls: "sws-calendar-hover-preview-kicker" });
      heading.createEl("strong", { text: compactDateLabel(date), cls: "sws-calendar-hover-preview-title" });
      const list = preview.createDiv("sws-calendar-key-events-hover-list");
      keyEvents.forEach((event, index) => {
        const row = list.createDiv("sws-calendar-key-events-hover-item");
        row.createSpan({ text: String(index + 1).padStart(2, "0"), cls: "sws-calendar-key-events-hover-index" });
        row.createSpan({ text: event.title, cls: "sws-calendar-key-events-hover-title" });
      });
      positionPreview(root, anchor, preview);
    }, 350);
  });
  anchor.addEventListener("mouseleave", scheduleHide);
  anchor.addEventListener("blur", scheduleHide);
}

function dismissCalendarHoverSurfaces(workspace: HTMLElement): void {
  closeOverviewOverflow();
  workspace.querySelectorAll<HTMLElement>(".sws-calendar-hover-preview").forEach((element) => element.remove());
}

function positionPreview(root: HTMLElement, button: HTMLElement, preview: HTMLElement): void {
  const rootRect = root.getBoundingClientRect();
  const cellRect = button.getBoundingClientRect();
  const previewRect = preview.getBoundingClientRect();
  const gap = 8;
  let left = cellRect.right - rootRect.left + gap;
  if (left + previewRect.width > rootRect.width) left = cellRect.left - rootRect.left - previewRect.width - gap;
  let top = cellRect.top - rootRect.top;
  if (top + previewRect.height > rootRect.height) top = Math.max(0, cellRect.bottom - rootRect.top - previewRect.height);
  preview.style.left = `${Math.max(0, left)}px`;
  preview.style.top = `${Math.max(0, top)}px`;
}

function renderDayCellContent(button: HTMLElement, day: number, summary?: CalendarDaySummary, hidePastTaskMarkers = false): void {
  button.empty();
  button.createSpan({ text: String(day), cls: "sws-calendar-day-number" });
  const status = button.createSpan({ cls: "sws-calendar-day-status" });
  let record: HTMLElement | null = null;
  calendarDayPresentation({ inMonth: true, today: false, selected: false }, 0, summary, { hidePastTaskMarkers, today: todayDateOnly() }).markers.forEach((marker) => {
    if (marker.kind === "diary") {
      record ??= button.createSpan({ cls: "sws-calendar-day-record" });
      record.createSpan({ text: marker.text, cls: "is-diary", attr: { "aria-label": marker.title } });
    } else {
      renderDayTaskMarker(status, marker);
    }
  });
}

function renderDayTaskMarker(parent: HTMLElement, marker: { text: string; title: string }): void {
  const markerEl = parent.createSpan({ cls: "is-open-todo", attr: { "aria-label": marker.title } });
  if (marker.text === "✦") {
    markerEl.addClass("is-past-complete");
    const svg = createStatusSvg("0 0 14 14", "sws-calendar-status-svg");
    const star = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    star.setAttribute("points", "7,0.8 8.75,5.25 13.2,7 8.75,8.75 7,13.2 5.25,8.75 0.8,7 5.25,5.25");
    svg.appendChild(star);
    markerEl.appendChild(svg);
    return;
  }
  if (marker.text === "◐") {
    markerEl.addClass("is-past-incomplete");
    const svg = createStatusSvg("0 0 14 14", "sws-calendar-status-svg");
    const half = document.createElementNS("http://www.w3.org/2000/svg", "path");
    half.setAttribute("d", "M7 1a6 6 0 0 0 0 12Z");
    const outline = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    outline.setAttribute("cx", "7");
    outline.setAttribute("cy", "7");
    outline.setAttribute("r", "6");
    outline.setAttribute("class", "sws-calendar-status-outline");
    svg.appendChild(half);
    svg.appendChild(outline);
    markerEl.appendChild(svg);
    return;
  }
  const important = marker.text === "⭐";
  markerEl.addClass(important ? "is-future-important" : "is-future-normal");
  const svg = createStatusSvg("0 0 14 14", "sws-calendar-status-svg");
  if (important) {
    const star = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    star.setAttribute("points", "7,0.8 8.75,5.25 13.2,7 8.75,8.75 7,13.2 5.25,8.75 0.8,7 5.25,5.25");
    svg.appendChild(star);
  } else {
    const pin = document.createElementNS("http://www.w3.org/2000/svg", "path");
    pin.setAttribute("d", "M4 1h6l1 3-2 2v3l-2 2-2-2V6L3 4Z");
    svg.appendChild(pin);
  }
  markerEl.appendChild(svg);
}

function createStatusSvg(viewBox: string, className: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  return svg;
}

function patchMonthDaySummary(root: HTMLElement, date: string, summary?: CalendarDaySummary, hidePastTaskMarkers = false): void {
  const cell = root.querySelector<HTMLElement>(`[data-calendar-date="${date}"]`);
  if (!cell) return;
  const day = Number(cell.querySelector(".sws-calendar-day-number")?.textContent ?? parseDateOnly(date)?.day ?? 0);
  renderDayCellContent(cell, day, summary, hidePastTaskMarkers);
  daySummaryByCell.set(cell, summary);
  cell.setAttr("aria-label", dayAriaLabel(date, summary));
}

function renderQuickInput(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  placeholder: string,
  onSubmit: (value: string, interactionId?: number) => Promise<TodayTodo | null>,
  onCreated: (todo: TodayTodo) => void
): void {
  const form = parent.createEl("form", { cls: "sws-calendar-quick-input" });
  const input = form.createEl("input", { type: "text", placeholder });
  const submit = form.createEl("button", { attr: { type: "submit", "aria-label": "新增待办", title: "新增待办" } });
  setIcon(submit, "plus");
  const pendingInteractionIds: number[] = [];
  const queue = new TodayQuickAddQueue<TodayTodo>(async title => {
    const interactionId = pendingInteractionIds.shift();
    if (interactionId) plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
    const created = await onSubmit(title, interactionId);
    if (!created?.stableId) throw new Error("待办未创建，请检查待办箱是否可写。");
    return created;
  });
  let composing = false;
  const enqueue = (title: string): void => {
    const preview = parent.createDiv("sws-calendar-quick-pending");
    preview.setText(title);
    preview.setAttr("aria-busy", "true");
    const commit = (): void => {
      const interactionId = plugin.renderInstrumentation.beginInteraction("calendar-inbox", "quick-add");
      pendingInteractionIds.push(interactionId);
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
      void queue.enqueue(title).then(created => {
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
        preview.remove();
        try { onCreated(created); }
        catch (error) { console.error("[Smart WorkSpace] inbox projection update failed", error); }
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
        plugin.renderInstrumentation.finishInteraction(interactionId, "success");
      }).catch(error => {
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
        new Notice(error instanceof Error ? error.message : String(error), 5000);
        if (preview.isConnected) {
          preview.addClass("is-failed");
          preview.setAttr("aria-busy", "false");
          const retry = preview.createEl("button", { text: "重试", cls: "sws-calendar-quick-retry", attr: { type: "button" } });
          retry.addEventListener("click", () => {
            retry.remove();
            preview.removeClass("is-failed");
            preview.setAttr("aria-busy", "true");
            commit();
          });
        }
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
        plugin.renderInstrumentation.finishInteraction(interactionId, "error");
      });
    };
    commit();
  };
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", event => {
    if ((event.isComposing || composing) && event.key === "Enter") event.preventDefault();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (composing) return;
    const value = input.value.trim();
    if (!value || value.length > 500) return;
    input.value = "";
    input.focus({ preventScroll: true });
    enqueue(value);
  });
}

function compactDateLabel(value: string): string {
  const parts = parseDateOnly(value);
  if (!parts) return value;
  const year = parts.year === new Date().getFullYear() ? "" : `${parts.year}年`;
  return `${year}${parts.month}月${parts.day}日 · 周${"日一二三四五六"[new Date(parts.year, parts.month - 1, parts.day).getDay()]}`;
}

function shortDate(value: string): string {
  const parts = parseDateOnly(value);
  return parts ? `${parts.month}月${parts.day}日` : value;
}

function dayAriaLabel(date: string, summary?: CalendarDaySummary): string {
  return `${compactDateLabel(date)}${summary?.openTodoCount ? `，${summary.openTodoCount}项未完成` : ""}`;
}

function groupProjectDeadlines(deadlines: CalendarProjectDeadline[]): Map<string, CalendarProjectDeadline[]> {
  const result = new Map<string, CalendarProjectDeadline[]>();
  deadlines.forEach((deadline) => {
    const bucket = result.get(deadline.date) ?? [];
    bucket.push(deadline);
    result.set(deadline.date, bucket);
  });
  return result;
}

async function loadSelectedCalendarDeadlines(plugin: SmartHomepagePlugin): Promise<CalendarDeadlineMap> {
  if (!plugin.settings.calendarProjectDeadlinesEnabled) return new Map();
  const projects = await loadProjects(plugin.app, plugin.settings);
  const candidates = projectDeadlineCandidates(projects);
  return groupProjectDeadlines(selectedProjectDeadlines(candidates, [], true));
}

function renderProjectDeadlineMarker(parent: HTMLElement, count: number): void {
  const marker = parent.createSpan({ cls: "sws-calendar-project-deadline-marker", attr: { "aria-label": `项目截止 ${count} 项` } });
  marker.setText("◆");
}

function renderProjectDeadlineStrip(plugin: SmartHomepagePlugin, parent: HTMLElement, deadline: CalendarProjectDeadline, className: string, append = true, suppressNativeTooltip = false): HTMLElement {
  const accessibleLabel = `项目截止 · ${deadline.projectName} · ${deadline.date}`;
  const button = parent.createEl("button", { cls: `sws-calendar-project-deadline sws-calendar-event-strip ${className}`, attr: { type: "button", "data-project-deadline-id": deadline.id, "aria-label": accessibleLabel } });
  if (!suppressNativeTooltip) button.setAttr("title", accessibleLabel);
  button.createSpan({ text: deadline.projectName, cls: "sws-calendar-project-deadline-name" });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void plugin.openDossier("项目", deadline.file);
  });
  button.addEventListener("dblclick", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
  });
  if (!append) button.detach();
  return button;
}

function reminderLabel(value: string): string {
  return /(?:T|\s)(\d{2}:\d{2})/.exec(value)?.[1] ?? /^(\d{2}:\d{2})/.exec(value)?.[1] ?? value;
}

function attachCalendarReorderTarget(plugin: SmartHomepagePlugin, row: HTMLElement, target: TodayTodo, todos: TodayTodo[] | undefined, sourceLocked: boolean): void {
  if (sourceLocked || !todos || !target.stableId) return;
  row.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("text/x-sws-calendar-reorder")) return;
    if (!event.dataTransfer.types.includes(calendarDragGroupType(target.important))) return;
    event.preventDefault();
    event.stopPropagation();
    row.toggleClass("is-drop-before", event.offsetY < row.getBoundingClientRect().height / 2);
    row.toggleClass("is-drop-after", event.offsetY >= row.getBoundingClientRect().height / 2);
  });
  row.addEventListener("dragleave", () => row.removeClasses(["is-drop-before", "is-drop-after"]));
  row.addEventListener("drop", (event) => {
    const payload = parseCalendarDragPayload(event.dataTransfer?.getData("text/x-sws-calendar-reorder") ?? "");
    row.removeClasses(["is-drop-before", "is-drop-after"]);
    if (!payload) return;
    const moving = todos.find((todo) => todo.file.path === payload.path && todo.stableId === payload.id);
    if (!moving || moving.stableId === target.stableId) return;
    if (moving.important !== target.important) return;
    event.preventDefault();
    event.stopPropagation();
    const placement = event.offsetY < row.getBoundingClientRect().height / 2 ? "before" : "after";
    void plugin.placeTodoInQueue(moving, target, placement);
  });
}

function calendarDragGroupType(important: boolean): string {
  return `text/x-sws-calendar-reorder-${important ? "important" : "ordinary"}`;
}

function todoKey(todo: TodayTodo): string {
  return `${todo.file.path}|${todo.stableId ?? todo.line}`;
}

function calendarDragPayload(todo: TodayTodo): string {
  return JSON.stringify({ path: todo.file.path, id: todo.stableId ?? "" });
}

function parseCalendarDragPayload(value: string): { path: string; id: string } | null {
  try {
    const parsed = JSON.parse(value) as { path?: unknown; id?: unknown };
    const path = String(parsed.path ?? "");
    const id = String(parsed.id ?? "");
    return path && id ? { path, id } : null;
  } catch {
    return null;
  }
}

function calendarSourceLabel(todo: TodayTodo): string {
  if (todo.source === "project") return "项目";
  if (todo.source === "daily-template") return todo.dailyTaskId ? "习惯" : "每日";
  return "临时";
}
