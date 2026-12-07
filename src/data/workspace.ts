import { propertyText } from "../utils/property-text";
import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import { addDays, formatDate, startOfDateOnlyWeek } from "../utils/date";
import { loadDiaryOverviewWindow, loadTodayTodos, loadTodosForDate, loadWeekDiaryOverview, type TodayTodo } from "./diary";
import { todayExecutionTodos } from "./todo-visibility";
import { loadProjects, type ProjectItem } from "./projects";
import { hasMeaningfulText } from "../utils/display";
import { loadRecordSupervisions, type RecordSupervisionItem, recordCharacterCount } from "./record-supervision";
import { type HabitDashboardItem, habitObligationSatisfied, loadHabitDashboard } from "./habits";
import { dailyOutcomeFromProgress } from "../feedback/daily-outcome";
import { calculateTodayProgress, createTodayScoreItem, type TodayProgressResult, type TodayProgressWeights } from "../feedback/today-progress";
import { buildTodayScoreItems } from "./today-score";
import { calculateGuardStatus, guardDayCompletion } from "../feedback/guard";
import { compareWeeklyMomentum } from "../feedback/momentum";
import type { DailyOutcome, GuardStatus, JourneyEvent, WeeklyMomentum } from "../feedback/types";
import { readJourneyEvents, readJourneyEventsReadOnly } from "./journey-service";
import { diaryIndexFor } from "./diary-index";
import { readRetainedDailyHistory, type RetainedDailyDay } from './retained-daily-history';
import { extractFrontmatterValues, missingRequiredDiaryProperties, normalizeDiaryTime } from "./diary-editor";
import { loadTemporaryDrafts } from "./temporary-drafts";
import { countWrittenThoughts } from "./thought-count";
import { activeProjectChildren, applyProjectLifecycle, buildProjectRelationGraph, projectOwnMetricProgress, type ProjectRelationGraph } from "./project-lifecycle";
import { isDeprecatedProjectPercentageEvent } from "../feedback/achievements/legacy-project-stage";
import { shouldOfferPreviousClose, shouldOfferPreviousGraceCorrection } from "./close-day";
import { loadTodayProjectActions, pendingTodayProjectDispatchIds, type TodayProjectAction } from "./project-review";
import { readDailySidecar } from "./daily-sidecar";
import { loadWeeklyPlan } from "./weekly-focus";
import { resolveTodayMainline, type TodayMainlineProjection } from "./mainline";
import { calculateStreakStatus, isJournalComplete, resolveStreakFact, resolveStreakRuleState, streakRuleVersionForDate, type StreakStatus, type StreakDayFact } from "../feedback/streak";
import { FocusStore } from "../focus/store";
import { buildTodayFocusContext, type TodayFocusContext } from "../focus/today-context";
import { buildDailyFocusDigest, type DailyFocusDigest } from "../focus/daily-digest";
import { buildDailyGapSnapshot, loadRecentDailyGapHistory, type DailyGapHistoryEntry } from "./daily-gap";
import type { DailyGapSnapshot } from "./daily-sidecar";

export interface TodayReport {
  recordWritten: boolean;
  flashnoteCount: number;
  thoughtCount: number;
  todoCompleted: number;
  todoTotal: number;
  lastSevenDays: Array<{ date: string; complete: boolean }>;
  habits: HabitDashboardItem[];
  outcome: DailyOutcome;
  guard: GuardStatus;
  streak: StreakStatus;
  /** Read-only projection of the same canonical facts used for milestone dates. */
  streakHistory: readonly StreakDayFact[];
  momentum: WeeklyMomentum;
  recentJourney: JourneyEvent[];
  todayMilestoneCount: number;
  todayJourneyCount: number;
  todayProgress: TodayProgressResult;
  closed: boolean;
  perfectClose: boolean;
}

export interface ProjectWorkspaceNode {
  project: ProjectItem;
  children: ProjectWorkspaceNode[];
}

export interface ProjectDispatchData {
  projects: ProjectItem[];
  todos: TodayTodo[];
  projectTree: ProjectWorkspaceNode[];
  report: TodayReport;
  week: Awaited<ReturnType<typeof loadWeekDiaryOverview>>;
  recordSupervisions: RecordSupervisionItem[];
  diaryStatus: TodayDiaryStatus;
  projectActions: TodayProjectAction[];
  projectDispatchPendingIds: string[];
  mainline: TodayMainlineProjection | null;
  focusContext?: TodayFocusContext;
  focusDigest?: DailyFocusDigest;
  gap: DailyGapSnapshot;
  gapHistory?: DailyGapHistoryEntry[];
}

export interface ProjectWorkspaceData {
  projects: ProjectItem[];
  projectTree: ProjectWorkspaceNode[];
  /** Preserved immutable events, loaded through the read-only Journey seam. */
  journeyEvents?: JourneyEvent[];
}

/** Project-only loader for Project and Review routes. It deliberately avoids
 * Today diaries, habits, drafts, supervision, and scoring. */
export async function loadProjectWorkspaceData(
  app: App,
  settings: SmartHomepageSettings,
  options: { readOnlyHistory?: boolean } = {},
): Promise<ProjectWorkspaceData> {
  const [projects, journeyEvents] = await Promise.all([
    loadProjects(app, settings),
    options.readOnlyHistory ? readJourneyEventsReadOnly(app, settings) : readJourneyEvents(app, settings)
  ]);
  const graph = applyProjectLifecycle(projects, journeyEvents);
  return { projects, projectTree: buildProjectWorkspaceTree(graph), journeyEvents };
}

/** Publish a verified standalone create without rerunning the Vault/history loaders. */
export async function includeCreatedProject(app: App, settings: SmartHomepageSettings, data: ProjectWorkspaceData, file: TFile): Promise<void> {
  const [project] = await loadProjects(app, settings, file);
  if (!project?.hasPersistentId) throw Error('无法读取新项目身份。');
  if (data.projects.some(p => p.file.path === file.path)) return;
  applyProjectLifecycle([project], []);
  const projects = [...data.projects, project];
  const tree = buildProjectWorkspaceTree(buildProjectRelationGraph(projects));
  data.projects = projects;
  data.projectTree = tree;
}

export interface TodayDiaryStatus {
  closed: boolean;
  sleepTime: string;
  wakeTime: string;
  keywordCount: number;
  peopleCount: number;
  missingRequiredProperties: Array<"睡觉时间" | "起床时间">;
  recordDraft: boolean;
  recordWritten: boolean;
  thoughtDraftCount: number;
  thoughtCount: number;
  previousDate: string;
  previousNeedsClose: boolean;
  previousGraceCorrectionAvailable: boolean;
}

export async function loadProjectDispatchData(app: App, settings: SmartHomepageSettings, today = new Date(), options: { recomputeClosedDate?: string } = {}): Promise<ProjectDispatchData> {
  const date = formatDate(today);
  const actualToday = formatDate(new Date());
  const weekStart = startOfDateOnlyWeek(date) ?? date;
  const [projects, todos, history, allDiaryEntries, recordSupervisions, habits, journeyEvents, diaryStatus, dailySidecar, weeklyPlan, focusSessions, gapHistory, retainedHistory] = await Promise.all([
    loadProjects(app, settings),
    date === actualToday ? loadTodayTodos(app, settings) : loadTodosForDate(app, settings, date),
    loadDiaryOverviewWindow(app, settings, 90, today, undefined, options),
    diaryIndexFor(app).entries(settings),
    loadRecordSupervisions(app, settings, today),
    loadHabitDashboard(app, settings, today),
    readJourneyEvents(app, settings),
    loadTodayDiaryStatus(app, settings, date),
    readDailySidecar(app, date),
    loadWeeklyPlan(app, weekStart),
    date === actualToday ? new FocusStore(app.vault.adapter).history() : Promise.resolve([]),
    loadRecentDailyGapHistory(app, date, 14, settings.recordHeadings, settings.diaryFolder),
    readRetainedDailyHistory(app)
  ]);
  const week = history.slice(-7);
  const graph = applyProjectLifecycle(projects, journeyEvents);
  const projectTree = buildProjectWorkspaceTree(graph);
  const visibleTodos = todayExecutionTodos(todos);
  const visibleJourneyEvents = journeyEvents.filter((event) => !isDeprecatedProjectPercentageEvent(event));
  const projectActions = await loadTodayProjectActions(app, projects, date);
  const projectDispatchPendingIds = pendingTodayProjectDispatchIds(projects, dailySidecar);
  const mainline = resolveTodayMainline(dailySidecar?.mainline, visibleTodos, projectActions, projects, weeklyPlan);
  const focusMainline = mainline ? {
    ...(mainline.projectId ? { projectId: mainline.projectId } : {}),
    ...(mainline.ref.kind === "todo" ? { todoId: mainline.ref.todoId } : {})
  } : null;
  const focusContext = date === actualToday ? buildTodayFocusContext(focusSessions, date, focusMainline) : undefined;
  const focusDigest = date === actualToday ? buildDailyFocusDigest(focusSessions, date, focusMainline) : undefined;
  const report = buildTodayReport(week, history, allDiaryEntries, visibleTodos, date, habits, settings, visibleJourneyEvents, today, projectActions, retainedHistory);
  const gap = buildDailyGapSnapshot({
    todos: visibleTodos,
    projectActions,
    dispositions: dailySidecar?.todoDispositions,
    recordWritten: diaryStatus.recordWritten,
    focusSessionCount: focusDigest?.sessionCount ?? 0
  });
  return { projects, todos: visibleTodos, projectTree, report, week, recordSupervisions, diaryStatus, projectActions, projectDispatchPendingIds, mainline, focusContext, focusDigest, gap, gapHistory };
}

async function loadTodayDiaryStatus(app: App, settings: SmartHomepageSettings, date: string): Promise<TodayDiaryStatus> {
  const path = normalizePath(`${settings.diaryFolder.replace(/\/$/, "")}/${date}.md`);
  const file = app.vault.getAbstractFileByPath(path);
  const content = file instanceof TFile ? await app.vault.cachedRead(file) : "";
  const frontmatter = extractFrontmatterValues(content);
  const drafts = await loadTemporaryDrafts(app, date);
  const closed = frontmatter["日终收卷"] === true || String(frontmatter["日终收卷"]).toLowerCase() === "true";
  const recordDraft = drafts.find((draft) => draft.kind === "record");
  const thoughtDrafts = drafts.filter((draft) => draft.kind === "thought");
  const previousDate = formatDate(addDays(new Date(`${date}T12:00:00`), -1));
  const previousPath = normalizePath(`${settings.diaryFolder.replace(/\/$/, "")}/${previousDate}.md`);
  const previousFile = app.vault.getAbstractFileByPath(previousPath);
  const previousContent = previousFile instanceof TFile ? await app.vault.cachedRead(previousFile) : "";
  const previousFrontmatter = extractFrontmatterValues(previousContent);
  const previousClosed = previousFrontmatter["日终收卷"] === true || String(previousFrontmatter["日终收卷"]).toLowerCase() === "true";
  const [previousDrafts, previousSidecar] = await Promise.all([
    loadTemporaryDrafts(app, previousDate),
    readDailySidecar(app, previousDate)
  ]);
  return {
    closed,
    sleepTime: normalizeDiaryTime(propertyText(frontmatter["睡觉时间"] ?? "")),
    wakeTime: normalizeDiaryTime(propertyText(frontmatter["起床时间"] ?? "")),
    keywordCount: frontmatterListCount(frontmatter["关键词"]),
    peopleCount: frontmatterListCount(frontmatter["人物"]),
    missingRequiredProperties: missingRequiredDiaryProperties(frontmatter),
    recordDraft: Boolean(recordDraft),
    recordWritten: recordCharacterCount(content, settings.recordHeadings) > 0 || Boolean(recordDraft?.content.trim()),
    thoughtDraftCount: thoughtDrafts.length,
    thoughtCount: countWrittenThoughts(content, settings.thoughtHeadings, thoughtDrafts),
    previousDate,
    previousNeedsClose: shouldOfferPreviousClose(previousFile instanceof TFile, previousDrafts.length, previousClosed),
    previousGraceCorrectionAvailable: shouldOfferPreviousGraceCorrection(previousFile instanceof TFile, previousClosed, Boolean(previousSidecar?.closeSnapshot))
  };
}

function frontmatterListCount(value: unknown): number {
  if (Array.isArray(value)) return value.map(String).map((item) => item.trim()).filter(Boolean).length;
  return propertyText(value ?? "").split(/\s+/).map((item) => item.trim()).filter(Boolean).length;
}

export function projectMetricProgress(project: ProjectItem): number | null {
  return projectOwnMetricProgress(project);
}

function buildProjectWorkspaceTree(graph: ProjectRelationGraph): ProjectWorkspaceNode[] {
  const build = (project: ProjectItem): ProjectWorkspaceNode => ({
    project,
    children: activeProjectChildren(project, graph).map(build)
  });
  return graph.roots.map(build);
}

function buildTodayReport(
  week: Awaited<ReturnType<typeof loadWeekDiaryOverview>>,
  history: Awaited<ReturnType<typeof loadDiaryOverviewWindow>>,
  allDiaryEntries: Awaited<ReturnType<ReturnType<typeof diaryIndexFor>["entries"]>>,
  todos: TodayTodo[],
  date: string,
  habits: HabitDashboardItem[],
  settings: SmartHomepageSettings,
  journeyEvents: JourneyEvent[],
  todayDate: Date,
  projectActions: TodayProjectAction[] = [],
  retainedHistory: RetainedDailyDay[] = []
): TodayReport {
  const today = week.find((day) => day.date === date) ?? week[week.length - 1];
  const todayProgress = buildTodayProgress(todos, habits, settings.todayProgressWeights, date, projectActions);
  const outcome = today?.lockedOutcome ?? dailyOutcomeFromProgress(date, todayProgress);
  const historyByDate = new Map(history.map((day) => [day.date, day]));
  const guardFacts = allDiaryEntries.map(({ file, content, todos: dayTodos }) => {
    const frontmatter = parseFrontmatter(content);
    const historical = historyByDate.get(file.basename);
    const storedRule = frontmatter["守成要求实录"] === undefined ? null : {
      requireRecord: frontmatterTruth(frontmatter["守成要求实录"]),
      requireClose: frontmatterTruth(frontmatter["守成要求收卷"]),
      requireCoreHabit: frontmatterTruth(frontmatter["守成要求核心习惯"]),
      requireFinanceReconcile: false,
      coreHabitId: propertyText(frontmatter["守成核心习惯ID"] ?? "")
    };
    const rule = historical?.guardRule ?? (file.basename === date ? null : storedRule) ?? (file.basename === date
      ? { requireRecord: settings.guardRequireRecord, requireClose: settings.guardRequireClose, requireCoreHabit: false, requireFinanceReconcile: false, coreHabitId: "" }
      : { requireRecord: true, requireClose: true, requireCoreHabit: false, requireFinanceReconcile: false, coreHabitId: "" });
    const selectedHabit = rule.coreHabitId ? dayTodos.find((todo) => todo.dailyTaskId === rule.coreHabitId) : null;
    return {
      date: file.basename,
      storedConfirmed: frontmatter["守成达成"] === undefined ? undefined : frontmatterTruth(frontmatter["守成达成"]),
      recordComplete: recordCharacterCount(content, settings.recordHeadings) >= 20,
      closed: historical?.closed ?? (frontmatter["日终收卷"] === true || String(frontmatter["日终收卷"]).toLowerCase() === "true"),
      coreHabitComplete: habitObligationSatisfied(habits.find((habit) => habit.definition.taskId === rule.coreHabitId)?.definition, file.basename, selectedHabit?.completed === true),
      financeReconciled: true,
      rule
    };
  });
  const retained = retainedHistory.filter(day => day.date <= date);
  const frozenGuard = retained.flatMap(day => day.sidecar.closeSnapshot ? [{ date: day.date, confirmed: day.sidecar.closeSnapshot.guard.confirmed }] : []);
  const guard = calculateGuardStatus(guardFacts, date, frozenGuard);
  const legacyEligibilityByDate = new Map(guardFacts.map((fact) => [
    fact.date,
    historyByDate.get(fact.date)?.guardConfirmed ?? fact.storedConfirmed ?? guardDayCompletion(fact).confirmed
  ]));
  for (const fact of frozenGuard) legacyEligibilityByDate.set(fact.date, fact.confirmed);
  const streakRule = resolveStreakRuleState(settings.streakRule, date, Boolean(today?.closed));
  let streakFacts = allDiaryEntries.map(({ file, content }) => {
    const frontmatter = parseFrontmatter(content);
    const historical = historyByDate.get(file.basename);
    const recordComplete = historical?.recordQualified ?? recordCharacterCount(content, settings.recordHeadings) >= 20;
    const closed = historical?.closed ?? frontmatterTruth(frontmatter["日终收卷"]);
    const missingRequiredProperties = missingRequiredDiaryProperties(frontmatter);
    const ruleVersion = streakRuleVersionForDate(streakRule, file.basename);
    const legacyQualified = legacyEligibilityByDate.get(file.basename) ?? false;
    const excused = historical?.dayState === "leave" || propertyText(frontmatter["日状态"] ?? "").trim() === "请假";
    // Use the same normalized overview fact consumed by Statistics whenever
    // the day is in the loaded history window. Only dates outside that window
    // fall back to local raw facts, and never to a fabricated completion value.
    if (file.basename !== date && historical) {
      return resolveStreakFact({
        date: file.basename,
        progress: historical.streakProgress ?? historical.progress,
        journalComplete: historical.streakJournalComplete ?? historical.journalComplete === true,
        finalized: true,
        ruleVersion,
        legacyQualified,
        excused,
        closed: historical.closed,
        missingRequiredProperties,
        recordComplete: historical.recordQualified,
        progressSource: historical.lockedOutcome ? "closeSnapshot/lockedOutcome" : "diary-overview"
      });
    }
    const creditedProgress = Number(frontmatter["历史实录Streak进度"]);
    const credited = frontmatter["历史实录Streak进度"] !== undefined
      && Number.isFinite(creditedProgress)
      && creditedProgress >= 0 && creditedProgress <= 100
      && frontmatter["历史实录Streak合格"] !== undefined;
    const progress = file.basename === date ? todayProgress.value : credited ? creditedProgress : null;
    return resolveStreakFact({
      date: file.basename,
      progress,
      finalized: file.basename !== date || closed,
      ruleVersion,
      legacyQualified,
      excused,
      closed,
      missingRequiredProperties,
      recordComplete,
      journalComplete: file.basename === date
        ? isJournalComplete({
          missingRequiredProperties,
          recordComplete,
          requireRecord: settings.guardRequireRecord,
          closed,
          requireClose: settings.guardRequireClose
        })
        : credited && closed && frontmatterTruth(frontmatter["历史实录Streak合格"]),
      progressSource: file.basename === date ? "live-today-progress" : credited ? "historical-close-credit" : "outside-history-window"
    });
  });
  const streakByDate = new Map(streakFacts.map(fact => [fact.date, fact]));
  for (const day of retained) {
    const snapshot = day.sidecar.closeSnapshot, credit = day.sidecar.streakCredit;
    if (!snapshot && !credit) continue;
    const existing = streakByDate.get(day.date);
    const fact = resolveStreakFact({ date: day.date, progress: credit?.progress ?? snapshot?.todayProgress.value ?? existing?.progress,
      journalComplete: credit?.journalComplete ?? existing?.journalComplete ?? false,
      finalized: Boolean(snapshot) || day.date !== date, ruleVersion: streakRuleVersionForDate(streakRule, day.date),
      legacyQualified: snapshot?.guard.confirmed ?? existing?.legacyQualified, excused: existing?.excused,
      closed: Boolean(snapshot) || existing?.closed, progressSource: 'retained-close-snapshot/credit' });
    streakByDate.set(day.date, fact);
  }
  streakFacts = [...streakByDate.values()];
  if (!streakFacts.some((fact) => fact.date === date)) {
    const todayDay = historyByDate.get(date);
    streakFacts.push(resolveStreakFact({
      date,
      progress: todayProgress.value,
      finalized: Boolean(todayDay?.closed),
      ruleVersion: streakRuleVersionForDate(streakRule, date),
      legacyQualified: Boolean(todayDay?.guardConfirmed),
      excused: todayDay?.dayState === "leave",
      journalComplete: isJournalComplete({
        missingRequiredProperties: [],
        recordComplete: Boolean(todayDay?.recordQualified),
        requireRecord: settings.guardRequireRecord,
        closed: Boolean(todayDay?.closed),
        requireClose: settings.guardRequireClose
      }),
      progressSource: "live-today-progress"
    }));
  }
  const streak = calculateStreakStatus(streakFacts, date);
  const elapsed = todayDate.getDay() === 0 ? 7 : todayDate.getDay();
  const currentWindow = history.slice(-elapsed);
  const previousWindow = history.slice(-(elapsed * 2), -elapsed);
  const momentum = compareWeeklyMomentum(buildMomentumComparisons(currentWindow, previousWindow));
  return {
    recordWritten: Boolean(today && hasMeaningfulText(today.record)),
    flashnoteCount: today?.flashnotes.length ?? 0,
    thoughtCount: today?.thoughts.filter((thought) => thought.content.some((line) => line.trim())).length ?? 0,
    todoCompleted: todos.filter((todo) => todo.completed).length,
    todoTotal: todos.length,
    lastSevenDays: week.map((day) => ({
      date: day.date,
      complete: hasMeaningfulText(day.record) && day.flashnotes.length > 0 && day.thoughts.some((thought) => hasMeaningfulText(thought.content))
    })),
    habits: [],
    outcome,
    guard,
    streak,
    streakHistory: streakFacts,
    momentum,
    recentJourney: journeyEvents.slice(0, 2),
    todayMilestoneCount: journeyEvents.filter((event) => event.date === date && event.type === "project").length,
    todayJourneyCount: journeyEvents.filter((event) => event.date === date).length,
    todayProgress,
    closed: Boolean(today?.closed),
    perfectClose: Boolean(today?.perfectClose)
  };
}

function buildTodayProgress(todos: TodayTodo[], habits: HabitDashboardItem[], weights: TodayProgressWeights, date: string, projectActions: TodayProjectAction[] = []): TodayProgressResult {
  const retired = new Set(habits.map(habit => habit.definition.taskId));
  const actionItems = projectActions.map((action) => createTodayScoreItem({
    stableId: action.id,
    text: action.title,
    completed: action.status === "completed",
    quantity: action.kind === "metric-quota"
      ? { current: action.todayDelta ?? 0, total: action.quota ?? 0, unit: action.unit ?? "" }
      : null
  }, {
    id: action.id,
    name: action.title,
    category: "projectPlans",
    sourceType: "project",
    sourceId: action.projectId
  }));
  return calculateTodayProgress([...buildTodayScoreItems(todos.filter(todo => !retired.has(todo.dailyTaskId)), [], date), ...actionItems], weights);
}

function parseFrontmatter(content: string): Record<string, unknown> {
  const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
  if (!raw) return {};
  try { return (parseYaml(raw) as Record<string, unknown>) ?? {}; } catch { return {}; }
}

function frontmatterTruth(value: unknown): boolean {
  return value === true || String(value).trim().toLowerCase() === "true";
}

function buildMomentumComparisons(
  current: Awaited<ReturnType<typeof loadDiaryOverviewWindow>>,
  previous: Awaited<ReturnType<typeof loadDiaryOverviewWindow>>
) {
  if (!current.length || previous.length !== current.length) return [];
  const ratio = (days: typeof current, completed: (day: typeof current[number]) => number, total: (day: typeof current[number]) => number): number | null => {
    const denominator = days.reduce((sum, day) => sum + total(day), 0);
    return denominator > 0 ? days.reduce((sum, day) => sum + completed(day), 0) / denominator * 100 : null;
  };
  return [
    { key: "keyTasks", label: "今日要事完成率", current: ratio(current, (d) => d.importantCompletedCount, (d) => d.importantTotalCount), previous: ratio(previous, (d) => d.importantCompletedCount, (d) => d.importantTotalCount) },
    { key: "todos", label: "待办处理率", current: ratio(current, (d) => d.todoCompletedCount, (d) => d.todoTotalCount), previous: ratio(previous, (d) => d.todoCompletedCount, (d) => d.todoTotalCount) },
    { key: "guard", label: "记录与收卷率", current: ratio(current, (d) => d.closed && hasMeaningfulText(d.record) ? 1 : 0, () => 1), previous: ratio(previous, (d) => d.closed && hasMeaningfulText(d.record) ? 1 : 0, () => 1) }
  ];
}
