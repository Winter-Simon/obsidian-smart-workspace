import { todayDateOnly } from "../utils/date";
import { visibleWorkspaceLevel } from "../data/navigation";
import SmartHomepagePlugin from "../main";
import { loadDecisions, loadReviews } from "../data/decisions";
import { loadProjectDispatchData, loadProjectWorkspaceData, ProjectDispatchData, type ProjectWorkspaceData } from "../data/workspace";
import { loadDossierData } from "../data/dossiers";
import { SmartModuleId } from "../settings";
import { patchHeaderContext, patchWorkspaceNavLevel } from "./header";
import { setWorkspacePage, ensureHomepageShell, applyRootAppearance } from "./workspace-shell";
import { dispatchModuleState, patchFeedbackStrip, patchTodayMainlineProjection, renderDispatchConsole, renderDispatchModule } from "./workspace";
import { renderProjectWorkspace } from "./projects";
import { disposeMarkdownPanes } from "./markdown";
import { renderDossier } from "./dossier";
import { loadAchievementWorkspace } from "../data/achievement-service";
import { disposeStatisticsTooltips, renderStatistics } from "./statistics";
import type { StatisticsData } from "./statistics";
import { disposeCalendarWorkspace, patchCalendarHeaderContext, patchCalendarSelection, refreshCalendarStage, renderCalendarWorkspace } from "./calendar";
import { animateTodoReorder, captureTodoRects, type TodoMotionAxis } from "./todo-motion";
import { renderReviewWorkspace } from "./review";
import { renderPlanningWorkspace } from "./planning";
import { renderR1TodayWorkspace, refreshR1TodayWorkspace } from "./today-r1";
import { todayExecutionTodos } from "../data/todo-visibility";
import { calculateR1TaskProgress } from "../data/r1-task-progress";
import { routeLoaderPlan } from "../data/route-loader-plan";
import { loadOpinions } from "../data/opinions";
import type { ThoughtMaterialItem } from "../data/thought-materials";
import type { ProposalItem } from "../data/proposals";

export type TodoMotionPolicy = "none" | "surface" | "queue-y" | "xy";

export interface TodoRefreshOptions {
  motion?: TodoMotionPolicy;
  calendarSelectionSequence?: number;
  todoInteractionGeneration?: number;
  /** Legacy flag retained for callers; month switches now use the persistent
   * Stage directly and never invoke the old transitionFrom handoff. */
  calendarPresentationTransition?: boolean;
}

/** Resolve motion per rendered surface; omission and explicit none both mean no FLIP. */
export function todoRefreshMotionAxis(options: TodoRefreshOptions, surface: TodoMotionAxis): TodoMotionAxis | null {
  if (!options.motion || options.motion === "none") return null;
  if (options.motion === "surface") return surface;
  return options.motion === "queue-y" ? "y" : "xy";
}

export async function renderHomepage(plugin: SmartHomepagePlugin, el: HTMLElement): Promise<void> {
  plugin.registerRoot(el);
  disposeStatisticsTooltips(el);
  plugin.renderInstrumentation.increment("full");
  const requestSequence = ++plugin.homepageRequestSequence;
  plugin.workspaceLevel = visibleWorkspaceLevel(plugin.workspaceLevel, plugin.settings.focusCollectionRewardsEnabled);
  const level = plugin.workspaceLevel;
  const dossierKey = `${plugin.dossierTarget?.kind ?? ""}:${plugin.dossierTarget?.file.path ?? ""}`;
  const isCurrentRequest = (): boolean => plugin.homepageRequestSequence === requestSequence
    && plugin.hasRenderedRoot(el)
    && plugin.workspaceLevel === level
    && `${plugin.dossierTarget?.kind ?? ""}:${plugin.dossierTarget?.file.path ?? ""}` === dossierKey;
  const liveContent = el.querySelector<HTMLElement>(".smart-workspace-content");
  if (liveContent) {
    // Every primary route now follows the same contract: keep the current live
    // surface and the persistent shell in place while the target is built off-DOM,
    // then commit it atomically. This avoids route-specific shell flashes/reflow.
    liveContent.setAttr("aria-busy", "true");
    (liveContent as HTMLElement & { inert?: boolean }).inert = true;
  }
  let staged: HTMLElement | undefined;
  try {
  const plan = routeLoaderPlan(level, plugin.dossierTarget?.kind);
  const primaryCacheStatus = level === "dispatch" ? plugin.dispatchCacheStatus()
    : level === "week" ? "hit"
    : level === "statistics" ? plugin.statisticsCacheStatus()
    : level === "journey" ? plugin.achievementCacheStatus()
    : null;
  await plugin.flushWeekEditor();
  await plugin.flushProjectBodyEditor();
  plugin.disposeProjectBodyEditor();

  let dispatch: ProjectDispatchData | null = null;
  let projectWorkspace: ProjectWorkspaceData | null = null;
  let allDecisions: Awaited<ReturnType<typeof loadDecisions>> = [];
  let opinions: Awaited<ReturnType<typeof loadOpinions>> = [];
  let materials: ThoughtMaterialItem[] = [];
  let proposals: ProposalItem[] = [];
  let reviews: Awaited<ReturnType<typeof loadReviews>> | null = null;
  let dossier: Awaited<ReturnType<typeof loadDossierData>> | null = null;
  let journey: Awaited<ReturnType<typeof loadAchievementWorkspace>> | null = null;
  let statistics: StatisticsData | null = null;
  let pageContextLabel = "";
  let pageContextText = "";

  // Route is captured before any loader runs. Independent domains start
  // together so navigation latency is the slowest required read, not their sum.
  const dispatchNeedsLoad = plan.dispatch && !plugin.lastDispatchData;
  if (dispatchNeedsLoad) plugin.renderInstrumentation.increment("dispatch-load");
  if (plan.projects) plugin.renderInstrumentation.increment("project-load");
  if (plan.decisions) plugin.renderInstrumentation.increment("decision-load");

  const dispatchLoad: Promise<ProjectDispatchData | null> = plan.dispatch
    ? dispatchNeedsLoad
      ? loadProjectDispatchData(plugin.app, plugin.settings)
      : Promise.resolve(plugin.lastDispatchData)
    : Promise.resolve(null);
  const projectLoad: Promise<ProjectWorkspaceData | null> = plan.projects
    ? plugin.ensureProjectWorkspaceData()
    : Promise.resolve(null);
  const reviewRouteLoad = plan.decisions && level === "review"
    ? plugin.ensureReviewRouteData()
    : null;
  const decisionsLoad: Promise<Awaited<ReturnType<typeof loadDecisions>>> = plan.decisions
    ? reviewRouteLoad
      ? reviewRouteLoad.then((data) => data.decisions)
      : loadDecisions(plugin.app, plugin.settings)
    : Promise.resolve([]);
  const opinionsLoad: Promise<Awaited<ReturnType<typeof loadOpinions>>> = reviewRouteLoad
    ? reviewRouteLoad.then((data) => data.opinions)
    : Promise.resolve([]);
  const materialsLoad: Promise<ThoughtMaterialItem[]> = reviewRouteLoad
    ? reviewRouteLoad.then((data) => data.materials)
    : Promise.resolve([]);
  const proposalsLoad: Promise<ProposalItem[]> = reviewRouteLoad
    ? reviewRouteLoad.then((data) => data.proposals)
    : Promise.resolve([]);
  const reviewsLoad: Promise<Awaited<ReturnType<typeof loadReviews>> | null> = plan.dossier && plan.decisions
    ? loadReviews(plugin.app, plugin.settings)
    : Promise.resolve(null);

  [dispatch, projectWorkspace, allDecisions, opinions, materials, proposals, reviews] = await Promise.all([
    dispatchLoad,
    projectLoad,
    decisionsLoad,
    opinionsLoad,
    materialsLoad,
    proposalsLoad,
    reviewsLoad
  ]);
  if (dispatchNeedsLoad && dispatch) plugin.cacheDispatchData(dispatch);
  if (plan.dossier && plugin.dossierTarget) {
    plugin.renderInstrumentation.increment("dossier-load");
    dossier = await loadDossierData(plugin.app, plugin.settings, plugin.dossierTarget.kind, plugin.dossierTarget.file, projectWorkspace ?? { projects: [], projectTree: [] }, allDecisions, reviews ?? []);
  }
  if (plan.achievement) {
    const status = plugin.achievementCacheStatus();
    if (status === "hit") journey = plugin.lastAchievementWorkspace;
    else {
      if (plugin.needsJourneyDispatch()) {
        plugin.renderInstrumentation.increment("dispatch-load");
        dispatch = await plugin.ensureJourneyDispatch();
      } else dispatch = plugin.lastDispatchData;
      plugin.renderInstrumentation.increment("achievement-load");
      journey = await plugin.ensureAchievementWorkspace(dispatch ?? undefined);
    }
  }
  if (plan.statistics) {
    if (plugin.statisticsCacheStatus() !== "hit") plugin.renderInstrumentation.increment("statistics-load");
    statistics = await plugin.ensureStatisticsData();
  }

  if (!isCurrentRequest()) return;
  if (dispatchNeedsLoad && dispatch) plugin.cacheDispatchData(dispatch);
  if (projectWorkspace) plugin.lastProjectWorkspaceData = projectWorkspace;
  if (dossier) plugin.lastDossierData = dossier;
  if (journey) plugin.lastAchievementWorkspace = journey;

  // Build the complete target page off-DOM.  In particular, Calendar has an
  // asynchronous index/render path; clearing the live root first would let
  // the browser clamp the source scroll position before the target exists.
  const staging = document.createElement("div");
  staging.dataset.smartWorkspaceLevel = level;
  const content = staging.createDiv("smart-workspace-content");
  staged = content;
  content.dataset.smartWorkspaceLevel = level;
  if (level === "dispatch" && dispatch) {
    await renderR1TodayWorkspace(plugin, content, dispatch);
    const todayTasks = todayExecutionTodos(dispatch.todos);
    const finished = todayTasks.filter(todo => todo.completed).length;
    pageContextLabel = "今日";
    pageContextText = `${finished}/${todayTasks.length} · ${calculateR1TaskProgress(todayTasks).percentage}%`;
  }
  if (level === "review" && projectWorkspace) renderReviewWorkspace(plugin, content, projectWorkspace, allDecisions, opinions, materials, proposals);
  if (level === "week") {
    plugin.renderInstrumentation.increment("week-load");
    const weeklyContext = await renderPlanningWorkspace(plugin, content);
    if (weeklyContext) {
      pageContextLabel = "规划表";
      pageContextText = weeklyContext;
    }
  }
  if (level === "calendar") {
    plugin.renderInstrumentation.increment("calendar-load");
    await renderCalendarWorkspace(plugin, content);
  }
  if (level === "projects" && projectWorkspace) {
    renderProjectWorkspace(plugin, content, projectWorkspace);
    pageContextLabel = "项目";
    pageContextText = String(projectWorkspace.projects.length) + " 个项目";
  }
  if (level === "dossiers") {
    if (plugin.dossierTarget?.kind === "项目") {
      pageContextLabel = "项目";
      pageContextText = plugin.dossierTarget.file.basename;
    }
    if (plugin.dossierTarget && dossier) await renderDossier(plugin, content, dossier);
    else content.createDiv({ text: "未选择案卷。", cls: "smart-homepage-empty" });
  }
  if (level === "closeout") {
    content.createDiv({ cls: "sws-closeout-page-host" });
    pageContextLabel = "实录";
    pageContextText = plugin.getCloseoutDate().replace(/-/g, "/");
  }
  if (level === "statistics" && statistics) renderStatistics(plugin, content, statistics);

  if (!isCurrentRequest()) { disposeCalendarWorkspace(content); return; }
  const shell = ensureHomepageShell(plugin, el, level);
  applyRootAppearance(plugin, el);
  disposeMarkdownPanes(shell);
  disposeCalendarWorkspace(shell);
  shell.replaceChildren(...Array.from(content.childNodes));
  if (level === "closeout") {
    const host = shell.querySelector<HTMLElement>(".sws-closeout-page-host");
    if (host) plugin.mountCloseoutPage(host);
  }
  setWorkspacePage(shell, level);
  // Route content and Rail identity commit in the same task.
  patchWorkspaceNavLevel(el, level);
  shell.setAttr("aria-busy", "false");
  (shell as HTMLElement & { inert?: boolean }).inert = false;
  patchHeaderContext(el, pageContextLabel, pageContextText);
  el.querySelector<HTMLElement>(".sws-page-context")?.toggleClass("is-today-summary", level === "dispatch");
  if (level === "calendar") {
    const calendar = shell.querySelector<HTMLElement>(".sws-calendar-workspace");
    if (calendar) patchCalendarHeaderContext(plugin, el, calendar);
  }
  if (primaryCacheStatus) {
    plugin.markPrimaryRouteShellVisible(primaryCacheStatus);
    if (level === "dispatch" && primaryCacheStatus === "stale") {
      void plugin.ensureJourneyDispatch().then((fresh) => {
        if (!isCurrentRequest()) return;
        patchDispatchWorkspaceProjection(plugin, el, fresh);
        plugin.primeAchievementWorkspace(fresh);
        plugin.markPrimaryRouteFresh();
      }).catch((error) => console.error("[Smart WorkSpace] Today background refresh failed", error));
    } else plugin.markPrimaryRouteFresh();
  }
  if (level === "dispatch" && dispatch && primaryCacheStatus !== "stale") plugin.primeAchievementWorkspace(dispatch);
  if (level !== "closeout") plugin.scheduleWorkspacePrefetch();
  } finally {
    if (staged) disposeMarkdownPanes(staged);
    // If loading, including the Thought registry, fails before atomic commit,
    // restore interaction on the still-visible page. A superseded render must
    // not unlock the surface owned by the newer request.
    if (isCurrentRequest() && liveContent?.isConnected && liveContent === el.querySelector('.smart-workspace-content')) {
      liveContent.setAttr('aria-busy', 'false');
      (liveContent as HTMLElement & { inert?: boolean }).inert = false;
    }
  }
}


export async function refreshCalendarWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement, options: TodoRefreshOptions = {}): Promise<void> {
  const current = root.querySelector<HTMLElement>(".sws-calendar-workspace");
  if (plugin.workspaceLevel !== "calendar" || !current) {
    await renderHomepage(plugin, root);
    return;
  }
  const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
  const scrollTop = scroller?.scrollTop ?? 0;
  const motionAxis = options.calendarPresentationTransition ? null : todoRefreshMotionAxis(options, "xy");
  const before = motionAxis ? captureTodoRects(current) : null;
  // transitionFrom/transitionTo are now represented by Stage data attributes;
  // no second workspace is created for a presentation switch.
  await refreshCalendarStage(plugin, current);
  if (before && motionAxis) animateTodoReorder(current, before, { axis: motionAxis });
  if (scroller) scroller.scrollTop = scrollTop;
}

export async function refreshReviewWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement): Promise<void> {
  const current = root.querySelector<HTMLElement>(".sws-review-workspace");
  if (plugin.workspaceLevel !== "review" || !current) {
    await renderHomepage(plugin, root);
    return;
  }
  const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
  const scrollTop = scroller?.scrollTop ?? 0;
  plugin.renderInstrumentation.increment("project-load");
  plugin.renderInstrumentation.increment("decision-load");
  const [projects, reviewData] = await Promise.all([
    loadProjectWorkspaceData(plugin.app, plugin.settings),
    plugin.ensureReviewRouteData()
  ]);
  if (plugin.workspaceLevel !== "review") return;
  plugin.lastProjectWorkspaceData = projects;
  const staging = document.createElement("div");
  renderReviewWorkspace(plugin, staging, projects, reviewData.decisions, reviewData.opinions, reviewData.materials, reviewData.proposals);
  current.replaceWith(staging.firstElementChild!);
  if (scroller) scroller.scrollTop = scrollTop;
}

export async function refreshCalendarSelection(plugin: SmartHomepagePlugin, root: HTMLElement, options: TodoRefreshOptions = {}): Promise<void> {
  if (plugin.workspaceLevel !== "calendar" || plugin.calendarView !== "month") {
    await refreshCalendarWorkspace(plugin, root, options);
    return;
  }
  const motionAxis = todoRefreshMotionAxis(options, "xy");
  const before = motionAxis ? captureTodoRects(root.querySelector<HTMLElement>(".sws-calendar-day-panel") ?? root) : null;
  await patchCalendarSelection(plugin, root, options.calendarSelectionSequence);
  if (before) {
    const panel = root.querySelector<HTMLElement>(".sws-calendar-day-panel");
    if (panel && motionAxis) animateTodoReorder(panel, before, { axis: motionAxis });
  }
}

export function patchDispatchWorkspaceProjection(plugin: SmartHomepagePlugin, root: HTMLElement, dispatch: ProjectDispatchData, options: TodoRefreshOptions = {}): boolean {
  if (plugin.workspaceLevel !== "dispatch") return false;
  const todayR1 = root.querySelector<HTMLElement>(".sws-r1-today");
  if (todayR1) {
    const strip = todayR1.querySelector<HTMLElement>("[data-smart-feedback-strip]");
    if (strip) patchFeedbackStrip(plugin, strip, dispatch.report, dispatch.gapHistory);
    void refreshR1TodayWorkspace(plugin, todayR1).catch(error => console.error("[SW R1] Today refresh failed", error));
    return true;
  }
  const dashboard = root.querySelector<HTMLElement>(".smart-workspace-dashboard");
  if (!dashboard) return false;
  patchTodayMainlineProjection(plugin, root, dispatch);
  patchHeaderContext(root, dispatch.mainline?.projectName ? "主线" : "", dispatch.mainline?.projectName ?? "");
  const strip = root.querySelector<HTMLElement>("[data-smart-feedback-strip]");
  if (strip) patchFeedbackStrip(plugin, strip, dispatch.report, dispatch.gapHistory);
  const old = dashboard.querySelector<HTMLElement>('[data-smart-module="today-todos"]');
  // Compare data before constructing an off-DOM tree or measuring FLIP rects.
  // Identical refreshes must not allocate new split observers and row listeners.
  if (old?.dataset.smartModuleState === dispatchModuleState(dispatch)) return true;
  const previousDispatch = dispatchModuleSnapshot(old);
  const focus = old ? captureFocus(old) : null;
  const motionAxis = todoRefreshMotionAxis(options, "y");
  const before = motionAxis && old ? captureTodoRects(old) : null;
  const staging = document.createElement("div");
  const fresh = renderDispatchModule(plugin, staging, "today-todos", dispatch);
  const dispatchJustCompleted = previousDispatch.pendingCount > 0 && dispatch.projectDispatchPendingIds.length === 0;
  if (old && fresh && old.dataset.smartModuleState !== fresh.dataset.smartModuleState) {
    const scrollTop = root.scrollTop;
    old.replaceWith(fresh);
    root.scrollTop = scrollTop;
    if (before && motionAxis) animateTodoReorder(fresh, before, { axis: motionAxis });
    if (dispatchJustCompleted) playTodayDispatchCompletion(fresh, previousDispatch.actionIds);
    plugin.renderInstrumentation.increment("todo");
    restoreFocus(fresh, focus);
  } else if (old && !fresh) old.remove();
  else if (!old && fresh) dashboard.appendChild(fresh);
  return true;
}

interface DispatchModuleSnapshot {
  pendingCount: number;
  actionIds: Set<string>;
}

function dispatchModuleSnapshot(module: HTMLElement | null): DispatchModuleSnapshot {
  if (!module) return { pendingCount: 0, actionIds: new Set() };
  try {
    const state = JSON.parse(module.dataset.smartModuleState ?? "{}") as {
      projectDispatchPendingIds?: unknown[];
      projectActions?: unknown[];
    };
    const pendingCount = Array.isArray(state.projectDispatchPendingIds) ? state.projectDispatchPendingIds.length : 0;
    const actionIds = new Set<string>();
    if (Array.isArray(state.projectActions)) {
      state.projectActions.forEach((item) => {
        if (Array.isArray(item) && typeof item[0] === "string") actionIds.add(item[0]);
      });
    }
    return { pendingCount, actionIds };
  } catch {
    const fallback = Number(module.querySelector<HTMLElement>(".sws-today-project-dispatch-trigger")?.dataset.pendingCount ?? 0);
    return { pendingCount: Number.isFinite(fallback) ? fallback : 0, actionIds: new Set() };
  }
}

function playTodayDispatchCompletion(module: HTMLElement, previousActionIds: Set<string>): void {
  const trigger = module.querySelector<HTMLElement>(".sws-today-project-dispatch-trigger");
  const title = module.querySelector<HTMLElement>(".sws-today-project-dispatch-title");
  if (!trigger || !title) return;

  trigger.addClass("is-dispatch-complete");
  const label = title.createSpan({
    text: "今日已安排",
    cls: "sws-today-project-dispatch-complete-label",
    attr: { role: "status", "aria-live": "polite" }
  });

  module.querySelectorAll<HTMLElement>(".sws-project-action-row[data-smart-key]").forEach((row) => {
    const key = row.dataset.smartKey;
    if (key && !previousActionIds.has(key)) row.addClass("is-dispatch-arrival");
  });

  window.setTimeout(() => {
    if (trigger.isConnected) trigger.removeClass("is-dispatch-complete");
    label.remove();
  }, 1500);
}

export async function refreshHomepageModules(plugin: SmartHomepagePlugin, root: HTMLElement, moduleIds: SmartModuleId[], options: TodoRefreshOptions = {}): Promise<void> {
  const todayR1 = root.querySelector<HTMLElement>(".sws-r1-today");
  if (plugin.workspaceLevel === "dispatch" && todayR1) {
    if (options.todoInteractionGeneration) plugin.renderInstrumentation.markTodoPatchStart(options.todoInteractionGeneration);
    try { await refreshR1TodayWorkspace(plugin, todayR1); }
    finally { if (options.todoInteractionGeneration) plugin.renderInstrumentation.markTodoPatchEnd(options.todoInteractionGeneration); }
    return;
  }
  const dashboard = root.querySelector<HTMLElement>(".smart-workspace-dashboard");
  if (plugin.workspaceLevel !== "dispatch" || !dashboard) {
    if (options.todoInteractionGeneration) plugin.renderInstrumentation.markTodoPatchStart(options.todoInteractionGeneration);
    await renderHomepage(plugin, root);
    if (options.todoInteractionGeneration) plugin.renderInstrumentation.markTodoPatchEnd(options.todoInteractionGeneration);
    return;
  }
  if (options.todoInteractionGeneration) plugin.renderInstrumentation.markTodoPatchStart(options.todoInteractionGeneration);
  const requestSequence = plugin.homepageRequestSequence;
  const module = dashboard.querySelector('[data-smart-module="today-todos"]');
  plugin.renderInstrumentation.increment("dispatch-load");
  const dispatch = await loadProjectDispatchData(plugin.app, plugin.settings);
  // A slow mutation refresh must never commit into a later navigation/render.
  if (plugin.workspaceLevel !== "dispatch" || plugin.homepageRequestSequence !== requestSequence
    || root.querySelector('[data-smart-module="today-todos"]') !== module) return;
  plugin.cacheDispatchData(dispatch);
  if (moduleIds.includes("today-todos")) patchDispatchWorkspaceProjection(plugin, root, dispatch, options);
  if (options.todoInteractionGeneration) plugin.renderInstrumentation.markTodoPatchEnd(options.todoInteractionGeneration);
}

export async function refreshStatisticsWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement, requestSequence = plugin.statisticsRequestSequence): Promise<void> {
  const current = root.querySelector<HTMLElement>(".sws-statistics-workspace");
  if (plugin.workspaceLevel !== "statistics" || !current) {
    await renderHomepage(plugin, root);
    return;
  }
  disposeStatisticsTooltips(current);
  const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
  const scrollTop = scroller?.scrollTop ?? 0;
  const status = plugin.statisticsCacheStatus();
  const staging = document.createElement("div");
  renderStatistics(plugin, staging, plugin.statisticsDataSnapshot() ?? {});
  current.replaceWith(staging.firstElementChild!);
  const next = root.querySelector<HTMLElement>(".sws-statistics-workspace")!;
  next.setAttr("aria-busy", status === "hit" ? "false" : "true");
  if (status !== "hit") {
    plugin.renderInstrumentation.increment("statistics-load");
    const data = await plugin.ensureStatisticsData();
    if (plugin.workspaceLevel !== "statistics" || requestSequence !== plugin.statisticsRequestSequence) return;
    const fresh = document.createElement("div");
    renderStatistics(plugin, fresh, data);
    next.replaceWith(fresh.firstElementChild!);
  }
  if (scroller) scroller.scrollTop = scrollTop;
}

function syncStableDom(current: HTMLElement, fresh: HTMLElement): void {
  syncAttributes(current, fresh);
  const original = Array.from(current.childNodes);
  const nextChildren = Array.from(fresh.childNodes);
  const keyed = new Map(original.flatMap((node) => node instanceof HTMLElement && node.dataset.smartKey
    ? [[node.dataset.smartKey, node] as const]
    : []));
  nextChildren.forEach((next, index) => {
    const key = next instanceof HTMLElement ? next.dataset.smartKey : "";
    const existing = key ? keyed.get(key) : original[index];
    if (existing instanceof HTMLElement && next instanceof HTMLElement && existing.tagName === next.tagName && existing.className === next.className) {
      syncStableDom(existing, next);
      const position = current.childNodes[index];
      if (position !== existing) current.insertBefore(existing, position ?? null);
      return;
    }
    if (existing instanceof Text && next instanceof Text) {
      if (existing.data !== next.data) existing.data = next.data;
      return;
    }
    const position = current.childNodes[index];
    if (position) position.replaceWith(next);
    else current.appendChild(next);
  });
  while (current.childNodes.length > nextChildren.length) current.lastChild?.remove();
}

function syncAttributes(current: HTMLElement, fresh: HTMLElement): void {
  Array.from(current.attributes).forEach((attribute) => {
    if (!fresh.hasAttribute(attribute.name)) current.removeAttribute(attribute.name);
  });
  Array.from(fresh.attributes).forEach((attribute) => {
    if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
  });
}

interface ModuleFocusState {
  key: string;
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
}

function captureFocus(module: HTMLElement): ModuleFocusState | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) || !module.contains(active)) return null;
  const key = active.dataset.smartFocusKey;
  if (!key) return null;
  return { key, value: active.value, selectionStart: active.selectionStart, selectionEnd: active.selectionEnd };
}

function restoreFocus(module: HTMLElement, state: ModuleFocusState | null): void {
  if (!state) return;
  const input = Array.from(module.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-smart-focus-key]"))
    .find((item) => item.dataset.smartFocusKey === state.key);
  if (!input) return;
  input.value = state.value;
  input.focus({ preventScroll: true });
  if (state.selectionStart !== null && state.selectionEnd !== null) input.setSelectionRange(state.selectionStart, state.selectionEnd);
}
