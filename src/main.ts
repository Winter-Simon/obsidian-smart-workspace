import { localizeDefaultText, t } from "./i18n/messages";
import { mainWorkspaceLeaves } from "./settings/desktop-startup";
import { propertyText } from "./utils/property-text";
import { assertFrontmatter } from "./utils/frontmatter";
import { flashnotePath } from "./settings/flashnote-rule";
import { focusSourcePresentation, focusVisualState } from "./focus/presentation";
import { resolveSmartFocusReferenceProvider, type SmartFocusReferenceProvider } from "./focus/smart-focus-references";
import { SMART_FOCUS_PRODUCT_KEYS, type SmartFocusProductPatch } from "./settings/smart-focus-settings";
import { visibleWorkspaceLevel } from "./data/navigation";
import { OptimisticSave } from "./utils/optimistic-save";
import { syncCompletedTodoVisibility } from "./render/modules/todos";
import { normalizeCalendarReviewLayers } from "./data/calendar-review";
import { patchTodayFocus, patchTodayMainlineProjection, refreshTodayFocusHistory } from "./render/workspace";
import { FileSystemAdapter, ItemView, MarkdownRenderChild, MarkdownPostProcessorContext, Modal, Notice, Platform, Plugin, TFile, View, WorkspaceLeaf, normalizePath, getIcon } from "obsidian";
import {
  cloneDefaultSettings,
  DEFAULT_SETTINGS,
  LegacySmartModuleLayout,
  migrateSettingsData,
  normalizeLegacyCalendarSettings,
  normalizeModuleLayout,
  normalizeCalendarSplitRatio,
  normalizeCalendarWeekCardWidth,
  normalizeCalendarMonthRecordPreviewLines,
  normalizeCalendarWeekendEmphasis,
  normalizePlannerCapacityByWeekday,
  SmartHomepageSettings,
  SmartHomepageSettingTab,
  SmartModuleId,
  SmartModuleLayout,
  SmartOpenMode
  ,SETTINGS_SCHEMA_VERSION
} from "./settings";
import { DEFAULT_REMINDER_STATE, registerReminderLoop, stopReminderLoop, ReminderState } from "./actions/reminders";
import { BackgroundTasks, recordBackgroundShutdown, waitForPreviousBackgroundShutdown } from "./utils/background-tasks";
import { DEFAULT_MAIL_CREDENTIAL_STATE, decryptMailSecret, encryptMailSecret, hasMatchingMailCredential, mailCredentialFingerprint, mailCredentialStorageAvailable, sendLocalSmtpMail, todoReminderMailMessage, validateSmtpConfiguration, type MailCredentialState } from "./actions/email-reminder";
import { bringObsidianToFront, captureWindowContext, clearNotificationContexts, consumeNotificationContext, NotificationContext, restoreWindowAfterNotification, sendSmartNotification } from "./actions/notifications";
import { GlobalFlashnoteShortcutController, normalizeGlobalShortcut, resolveElectronGlobalShortcut } from "./actions/global-flashnote-shortcut";
import { FlashnoteCaptureWindowController, resolveFocusedFlashnoteRuntime, type FocusedFlashnoteDraft, type FocusedFlashnoteSubmitEvent } from "./actions/focused-flashnote-capture";
import { ConfirmActionModal, DateInputModal, DiaryMergeConflictModal, HealthCheckModal, ProjectCoverEditorModal, ProjectCreateModal, ReviewWizardModal, ReviewWizardOptions, ReviewWizardResult, SubtaskEditModal, SubtaskInputModal, TextInputModal, TodoEditModal, TodoInputModal, TodoReminderModal, TodayTodoCreateModal, type TodayTodoCreateValue } from "./actions/modals";
import { OpinionCreateModal, OpinionReviewModal } from "./actions/opinion-modals";
import { DiaryRelayModal } from "./actions/diary-capture-modal";
import { DailyGapHistoryModal, type DailyGapResponseAction, type DailyGapProjectResponseAction } from "./actions/daily-gap-history-modal";
import { DailySyncReviewModal } from "./actions/daily-sync-review-modal";
import { NumericMetricRecordModal, ProjectMetricEditModal, ProjectReviewModal } from "./actions/project-review-modal";
import { ThoughtDraftPickerModal, ThoughtTitleModal } from "./actions/thought-title-modal";
import { ThoughtDesktopWindows, resolveThoughtDesktopRuntime } from "./thoughts/desktop";
import { readThoughtTheme } from "./thoughts/theme";
import { ThoughtMarkdownRenderer } from "./thoughts/markdown";
import { WeeklyFocusModal } from "./actions/weekly-focus-modal";
import { WeeklyNoteModal } from "./actions/weekly-note-modal";
import { WeeklyCarryModal, type WeeklyCarryItem } from "./actions/weekly-carry-modal";
import { FocusStartModal } from "./actions/focus-modal";
import { focusProjectMetricOptions, type FocusTargetChoice, type FocusTargetGroups } from "./focus/launch-model";
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_DISPLAY_FONT, DEFAULT_FOCUS_LATIN_FONT, DEFAULT_FOCUS_NUMERIC_FONT, normalizeFocusDisplayGlyph, normalizeFocusFontFamily } from "./focus/display";
import { CalendarPeriodModal } from "./actions/calendar-period-modal";
import { calendarMonthNavigationWeek } from "./render/calendar-week-window";
import { DailyCloseModal } from "./actions/daily-close-modal";
import { appendFlashnote, appendTodayRecord, appendTodaySubTodo, appendTodo, appendTodoDetails, deleteTodaySubTodo, deleteTodayTodo, loadTodayTodos, loadTodosForDate, placeTodayTodo, reconcileTodayDailyTasks, reorderTodaySubTodo, reorderTodayTodo, setTodaySubTodoCompleted, setTodayTodoCompleted, setTodayTodoImportant, setTodayTodoQuantity, setTodayTodoReminder, TodoLocator, TodaySubTodo, TodayTodo, updateDiarySection, updateTodaySubTodoDetails, updateTodayTodoDetails } from "./data/diary";
import { childProgress } from "./data/todo-completion";
import { assertTaskWeight } from "./data/r1-task-progress";
import { resolveFocusTodo } from "./data/focus-todo-owner";
import { settleFocusTodoEffects } from "./data/focus-settlement";
import { mutateDailyTodoInstance } from "./data/daily-todo-store";
import { DecisionItem, loadDecisions } from "./data/decisions";
import { decisionStatusForReviewConclusion } from "./data/decision-review";
import { loadOpinions } from "./data/opinions";
import { loadThoughtMaterials, setThoughtMaterialCategory, setThoughtMaterialStatus, THOUGHT_MATERIAL_STORE_PATH, type ThoughtMaterialCategory, type ThoughtMaterialItem } from "./data/thought-materials";
import { createProposalFromMaterial, loadProposals } from "./data/proposals";
import { refreshCalendarSelection, refreshCalendarWorkspace, refreshHomepageModules as refreshRenderedHomepageModules, refreshReviewWorkspace, refreshStatisticsWorkspace, renderHomepage, type TodoRefreshOptions } from "./render/homepage";
import { refreshPlanningWorkspace } from "./render/planning";
import { forgetRecentlyConfirmedTodayTodo } from "./render/today-r1";
import { installWorkspacePageScrollbar } from "./render/page-scrollbar";
import { disposeCalendarWorkspace, invalidateCalendarWorkspaceData, invalidateWeekWorkspaceData, prefetchCalendarWorkspaceData, scrollCalendarToDate, patchCalendarMonthCompletedPastEvents, patchCalendarMonthPastEvents, refreshCalendarDayData, updateCalendarToolbar } from "./render/calendar";
import { disposeStatisticsTooltips } from "./render/statistics";
import { registerNativeTooltipGuards } from "./ui/native-tooltip-guard";
import { disposeMarkdownPanes } from "./render/markdown";
import { patchDossierWorkspace, patchProjectDataPanel, patchProjectMetricsFromData } from "./render/dossier";
import type { DossierData } from "./data/dossiers";
import { evaluateProjectMetrics } from "./data/project-metrics";
import { addDateOnlyDays, formatDate, formatTime, startOfDateOnlyWeek, todayDateOnly } from "./utils/date";
import { loadProjectDispatchData, loadProjectWorkspaceData, ProjectDispatchData, type ProjectWorkspaceData } from "./data/workspace";
import type { ProjectItem } from "./data/projects";
import type { ProjectOverallWeights } from "./data/project-progress";
import { createProjectFile, createProjectStableId, ensureProjectStableId, loadProjects, updateProjectProperties } from "./data/projects";
import { duplicateProjectIdentityGroups, normalizeProjectSourcePath, repairDuplicateProjectIdentities } from "./data/project-identity";
import { buildProjectUpdateFrontmatter, projectIconCover } from "./data/project-create";
import type { ProjectCreateOptions, ProjectCreateValue } from "./data/projects";
import { normalizeTimerImage } from "./focus/timer-icon";
import { isNotificationImagePath, resolveNotificationImagePath } from "./data/notification-image";
import { normalizeNotificationAppName, smartWorkspaceLaunchUri, SmartNotificationAction } from "./data/notification-toast";
import { PendingGuard } from "./data/pending-guard";
import { isProjectQuantityLeaf, projectQuantityPresentation, quantityEditorOwnedBy } from "./data/todo-presentation";
import { LazyRootRefreshState, WorkspaceRefreshCoordinator } from "./data/refresh-coordinator";
import { RenderInstrumentation } from "./data/render-instrumentation";
import { StatisticsSliceCache } from "./data/statistics-cache";
import { addWeeklyFocus, carryWeeklyFocus, editWeeklyFocusOutcome, loadWeeklyPlan, reactivateWeeklyFocus, saveWeeklyNote, settleWeeklyFocus, type WeeklyFocusEntry } from "./data/weekly-focus";
import type { StatisticsData } from "./render/statistics";
import { diaryIndexFor } from "./data/diary-index";
import { todoReminderIndexFor } from "./data/reminder-index";
import { markdownCacheFor } from "./data/markdown-cache";
import { handleSmartWorkspaceProtocol } from "./data/protocol-action";
import { createFlashnotePendingToken, FlashnotePendingStore, type FlashnoteCaptureSource, type QuickCaptureTarget } from "./data/flashnote-pending";
import { quickCaptureBundledIdentityPath, resolveQuickCaptureIdentity } from "./actions/focused-flashnote-capture";
import type { FlashnoteWriteResult } from "./data/diary";
import { DiaryPrompt } from "./notes/diary-prompt";
import { appendApprovedFlashnote, type DiaryPreferences } from "./notes/diary-write";
import { confirmFlashnote, DiarySkipped } from "./notes/diary-modal";
import { flashnoteEntry } from "./settings/flashnote-rule";
import { createDailyTask, ensureDailyTaskTemplate, loadDailyTaskTemplate, migrateLegacyDailyTaskSettings, readDailyTaskTemplate, updateDailyTask, removeDailyTask } from "./data/daily-tasks";
import { habitRegistryPath } from "./data/habits";
import { DailyTasksModal } from "./actions/habit-modals";
import { ensureDiaryForDate, ensureTodayDiary, loadDiaryOverviewDate } from "./data/diary";
import { getWorkspaceDisplayName } from "./utils/display";
import { diaryPropertyCommitPatch, extractFrontmatterValues, normalizeDiaryHandled } from "./data/diary-capture";
import { runWorkspaceHealthCheck } from "./data/health-check";
import { AchievementEditorModal, AchievementImageModal, AchievementImagePreviewModal, ProjectAchievementDisplayModal } from "./actions/feedback-modals";
import { appendJourneyEventToVault, migrateLegacyJourneyToLedger } from "./data/journey-service";
import { migrateLegacyAchievementMarkdownToStore } from "./data/achievement-store-service";
import { automaticJourneyEventId } from "./feedback";
import { projectMetricProgress } from "./data/workspace";
import { recordCharacterCount } from "./data/record-supervision";
import { parseYaml } from "obsidian";
import { DEFAULT_FEEDBACK_RUNTIME_STATE } from "./feedback";
import type { FeedbackRuntimeState } from "./feedback";
import type { CustomProjectMilestone } from "./feedback";
import type { AchievementDefinition, AchievementProgress } from "./feedback/achievements/types";
import { isHonorAchievement } from "./feedback/achievements/honor";
import type { AchievementBrowseCategory, AchievementStatusFilter } from "./feedback/achievements/wall";
import type { JourneyEventType } from "./feedback/types";
import { archiveCustomAchievementDefinition, loadAchievementWorkspace, persistNewAchievementUnlockEvents, reconcileJourneySources as reconcileJourneySourceEvents, removeCustomAchievement, saveAchievementImageOverride, saveCustomAchievement, saveProjectAchievementDisplayOverride, type AchievementUnlockResult, type AchievementWorkspace } from "./data/achievement-service";
import type { ProjectAchievementGroup } from "./feedback/achievements/grouping";
import { syncHistoricalProjectCompletions } from "./data/project-lifecycle";
import { closeProject, closeVerifiedProject } from "./data/project-close";
import { ProjectCloseModal } from "./actions/project-close-modal";
import { achievementImageResourcePath } from "./data/achievement-image";
import { achievementRemovalAction } from "./feedback/achievements/permissions";
import { AchievementNotificationCoordinator, achievementNotificationItem, type AchievementNotificationHost } from "./render/achievement-notification";
import { patchHeaderBranding, patchHeaderContext } from "./render/header";
import { createPrimaryRibbonNavigation, cyclePrimaryRibbon, syncPrimaryRibbonNavigation } from "./render/primary-ribbon-navigation";
import { isBrandingImagePath, resolveBrandingVaultPath } from "./data/branding";
import { evaluateClose } from "./feedback/close";
import { calculateTodayProgress, quantityProgress, TODAY_PROGRESS_SCORING_VERSION, updateTodayScoreItemLeaf } from "./feedback/today-progress";
import { patchDailyCosmosProgress, patchFeedbackStrip } from "./render/workspace";
import { dailyOutcomeFromProgress } from "./feedback/daily-outcome";
import { shouldApplyQuantityPreview } from "./data/quantity-refresh";
import { resolveStreakRuleState } from "./feedback/streak";
import { shiftHabitYear } from "./data/statistics";
import { calendarAnchorForMonth, calendarMovePolicy, shiftCalendarMonth, type CalendarFilter, type CalendarListSection, type CalendarMonthPresentation, type CalendarView } from "./data/calendar";
import { defaultReminderForTodo, reminderDraftFromValue, serializeReminderDraft, type TodoReminderDraft } from "./data/todo-reminder";
import { calendarIndexFor } from "./data/calendar-index";
import { appendCalendarTodo, deleteCalendarTodoFromSource, diaryPathForDate, setCalendarTodoCompletion, transferCalendarTodo, type CalendarDestination } from "./data/calendar-mutation";
import { type MetricSeriesRange, type NumericMetricDefinition } from "./data/project-metrics";
import { eligibleFocusMetric, focusMetricForProjectAction, uniqueFocusMetricId } from "./data/project-focus-time";
import { focusMetricUnitSeconds } from "./data/project-focus-time";
import type { FocusMetricSnapshot } from "./focus/metric-preview";
import { archiveTemporaryDrafts, ensureRecordTempDraft, loadTemporaryDrafts, loadThoughtLibrarySnapshots, mergeTemporaryDraftsIntoDiary, safeDraftTitle, type RecordMergeConflict } from "./data/temporary-drafts";
import { createThoughtLibraryFile, isThoughtLibraryPath } from "./thoughts/library";
import { CyberbossBridgeInbox, createBridgeExecutor, createFlashnoteInspector, resolveLocalBridgeFolder } from "./integrations/cyberboss-bridge";
import { CyberbossFocusSnapshotPublisher, focusBridgeSnapshot } from "./integrations/cyberboss-focus-snapshot";
import { trashProjectStorage, updateProjectStoragePaths, upsertProjectMachineEvent } from "./data/project-storage";
import { editProjectDetails, saveProjectWeights, saveProjectMetrics, saveProjectProgressPlan, updateProjectReview, writeProjectMetric, updateProjectPresentation, deleteProjectMetric } from "./data/project-non-todo";
import { legacyDailyTodoFenceEnabled } from "./data/daily-todo-fence";
import { prepareLegacyTodoCutover, restoreLegacyTodoCutoverFence } from "./data/legacy-todo-cutover";
import type { LegacyExternalWriterSafety } from "./data/legacy-external-writer-audit";
import { projectDeadlineChangedEvent } from "./data/project-structural-history";
import { InteractionTraceService, type InteractionTraceInput } from "./data/interaction-trace";
import { addMergeLedgerHashes, appendDailyCloseCorrection, createDailySidecar, enableDailySidecarJournal, listDailySidecarDates, readDailySidecar, setDailyStreakCredit, updateDailySidecar, upsertDailyTodoDisposition, writeDailySidecar } from "./data/daily-sidecar";
import { dailyGapSnapshotEquivalent, finalizeDailyGapSnapshot, loadRecentDailyGapHistory } from "./data/daily-gap";
import { migrateLegacyDailyMachineState } from "./data/daily-sidecar-migration";
import { dailyJournalRevisionToken } from "./data/daily-sidecar-journal";
import { enableSharedMachineJournal, machineJournalRevisionToken } from "./data/machine-sync-store";
import { readDeviceSettings, writeDeviceSettings, patchFocusHostDeviceSettings, mergeFocusHostSettings } from "./data/device-settings";
import { normalizeFocusOrbAppearance, normalizeFocusOrbSize } from "./focus/orb-appearance";
import { createFlashnoteShortcutBridge, type FlashnoteShortcutPort } from './focus/flashnote-shortcut-bridge';
import { clearTodayProjectActionReferences, commitTodayProjectDispatch, currentProjectDispatchSnapshot, setChecklistProjectActionCompleted, setMetricQuotaActionAcknowledged, setPersistedProjectActionCompleted, type TodayProjectAction } from "./data/project-review";
import { mainlineTargetForProjectAction, mainlineTargetForTodo, matchesMainlineProjectAction, matchesMainlineTodo, type TodayMainlineProjection } from "./data/mainline";
import { buildDailyClosePreview, buildDailyCloseSnapshotContext, isValidHistoricalCloseoutDate, type DailyCloseInput } from "./data/close-day";
import { appendCloseoutThoughtSnapshots, buildCloseoutMaterials } from "./data/closeout-materials";
import { persistCompletedDailyTodoFlashnotes, saveCloseoutDiary } from "./data/closeout-save";
import { parseKeyEvents } from "./data/key-events";
import { normalizeRecurrenceDraft, reviseRecurrence } from "./data/recurrence";
import { createOpinionFile, convertOpinionToDecision, opinionNextReviewDate, setOpinionStatus, updateOpinionReview, type OpinionItem } from "./data/opinions";
import { FocusCoordinator } from "./focus/coordinator";
import { createFocusWorkspaceBridge, type FocusWorkspaceBridge, type FocusWorkspacePort } from "./focus/workspace-bridge";
import type { FocusSource } from "./focus/types";
import type { FocusSession } from "./focus/types";
import type { NativeCheckpointSettlement } from "./focus/desktop-checkpoint";

const SMART_WORKSPACE_VIEW = "smart-workspace-view";
const LEGACY_EXPERIMENTAL_NAV_VIEW = "smart-workspace-navigation-view";
const LEGACY_SMART_HOMEPAGE_VIEW = "smart-homepage-view";
const SMART_NOTIFICATION_AUMID = "SmartWorkspace.Desktop.Notification";

function dossierTraceTab(tab: string): "overview" | "data" {
  const normalized = tab.trim().toLocaleLowerCase();
  if (normalized === "数据" || normalized === "data") return "data";
  return "overview";
}
export type SmartWorkspaceLevel = "dispatch" | "week" | "review" | "calendar" | "projects" | "dossiers" | "statistics" | "collection" | "journey" | "closeout";
export type JourneyTab = "achievements" | "timeline";
export type CollectionTab = "exchange" | "warehouse" | "collection";

interface ProjectUiState {
  search: string;
  filter: string;
  sort: string;
  view: string;
  month?: string;
  categoryId?: string;
  accountId?: string;
  date?: string;
}

interface NavigationSnapshot {
  workspaceLevel: SmartWorkspaceLevel;
  projectUi: ProjectUiState;
  dossierTarget: DossierTarget | null;
  journeyTab: JourneyTab;
  collectionTab: CollectionTab;
  journeyAchievementStatusFilter: AchievementStatusFilter;
  journeyAchievementCategoryFilter: AchievementBrowseCategory | "all";
  journeyTimelineFilter: JourneyEventType | "all";
  statisticsTab: StatisticsTab;
  statisticsTrendRange: StatisticsTrendRange;
  statisticsHabitId: string;
  statisticsMonthAnchor: string;
  statisticsHabitYear: number;
  calendarView: CalendarView;
  calendarMonthPresentation: CalendarMonthPresentation;
  calendarDayInspectorOpen: boolean;
  calendarDayInspectorPinned: boolean;
  calendarDayInspectorSection: "items" | "record" | "reflection";
  calendarWeekDays: 7;
  calendarSelectedDate: string;
  calendarAnchorDate: string;
  calendarFilter: CalendarFilter;
  calendarListSection: CalendarListSection;
  reviewTab: "due" | "materials" | "proposals" | "decisions";
  scrollTop: number;
}

export type StatisticsTab = "trend" | "focus" | "year" | "habits" | "month";
export type StatisticsTrendRange = "30" | "90" | "year";

export interface DossierTarget {
  kind: string;
  file: TFile;
  breadcrumbs: string[];
}

interface SmartHomepageData {
  settings?: Partial<SmartHomepageSettings>;
  reminderState?: Partial<ReminderState>;
  mailCredentialState?: Partial<MailCredentialState>;
  feedbackState?: Partial<FeedbackRuntimeState>;
}

class SmartHomepageView extends ItemView {
  private disposePageScrollbar: (() => void) | null = null;
  constructor(leaf: WorkspaceLeaf, private plugin: SmartHomepagePlugin, private viewType: string) {
    super(leaf);
  }

  getViewType(): string {
    return this.viewType;
  }

  getDisplayText(): string {
    return this.plugin.settings.viewTitle || "Smart WorkSpace";
  }

  getIcon(): string {
    return "landmark";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    await this.renderWorkspace();
    this.disposePageScrollbar?.();
    this.disposePageScrollbar = installWorkspacePageScrollbar(this.contentEl);
  }

  async refresh(): Promise<void> {
    await this.renderWorkspace();
  }

  private async renderWorkspace(): Promise<void> {
    try {
      await renderHomepage(this.plugin, this.contentEl);
      this.plugin.activateInteractionSurface();
    } catch (error) {
      console.error("[Smart WorkSpace] workspace render failed", error);
      disposeMarkdownPanes(this.contentEl);
      this.contentEl.empty();
      this.contentEl.addClass("smart-homepage-root");
      const panel = this.contentEl.createDiv("smart-homepage-empty");
      panel.createEl("h2", { text: "Smart WorkSpace 加载失败" });
      panel.createDiv({ text: error instanceof Error ? error.message : String(error), cls: "smart-homepage-muted" });
      const retry = panel.createEl("button", { text: "重试" });
      retry.addEventListener("click", () => { void this.renderWorkspace(); });
    }
  }
  async onClose(): Promise<void> {
    this.disposePageScrollbar?.();
    this.disposePageScrollbar = null;
    this.plugin.unregisterRoot(this.contentEl);
  }
}

declare const __SWS_FOCUS_BRIDGE_ONLY__: boolean;
declare const __SWS_FOCUS_REHEARSAL_VAULT_ROOT__: string;
declare const __SWS_FOCUS_LOCAL_VAULT_ROOT__: string;
const FOCUS_BRIDGE_ONLY_BUILD = typeof __SWS_FOCUS_BRIDGE_ONLY__ !== "undefined" && __SWS_FOCUS_BRIDGE_ONLY__;

interface LocalBridgeLoader {
  (id: "fs"): typeof import("node:fs");
  (id: "crypto"): typeof import("node:crypto");
  (id: "process"): NodeJS.Process;
}

export default class SmartHomepagePlugin extends Plugin {
  /** D2-gated, existing canonical Runtime Presenter. Never instantiate a
   * second TodoStore or switch legacy writers during ordinary Project render. */
  projectCanonicalPresenter: import("./render/todo-workspace-presenter").TodoWorkspacePresenter | null = null;
  focusSession: import("./data/focus").FocusSession | null = null;
  readonly focusBridgeOnly = FOCUS_BRIDGE_ONLY_BUILD;
  private focusCoordinator!: FocusCoordinator;
  private settingsTab: SmartHomepageSettingTab | null = null;
  private workspaceFocusBridge: FocusWorkspaceBridge | null = null;
  private workspaceFocusContextHandler: (() => Promise<void>) | null = null;
  private workspaceFocusTargetsProvider: (() => Promise<FocusTargetGroups>) | null = null;
  private workspaceSmartFocusReferenceProvider: SmartFocusReferenceProvider | null = null;
  private interactionTrace!: InteractionTraceService;
  get focusController() { return this.focusCoordinator.controller; }
  /** Lazy native seam for the new Todo Workspace; never creates a second Focus owner. */
  get focusWorkspacePort(): FocusWorkspacePort {
    if (!this.focusCoordinator) throw new Error("Focus runtime is not initialized");
    return this.workspaceFocusBridge ??= createFocusWorkspaceBridge(this.focusCoordinator);
  }
  /** The V1 workspace registers its own context destination without owning Focus. */
  registerWorkspaceFocusContextHandler(handler: () => Promise<void>): () => void {
    this.workspaceFocusContextHandler = handler;
    return () => {
      if (this.workspaceFocusContextHandler === handler) this.workspaceFocusContextHandler = null;
    };
  }

  /** The V1 workspace supplies current Todo/Project/metric targets without owning Focus. */
  registerWorkspaceFocusTargetsProvider(provider: () => Promise<FocusTargetGroups>): () => void {
    this.workspaceFocusTargetsProvider = provider;
    return () => {
      if (this.workspaceFocusTargetsProvider === provider) this.workspaceFocusTargetsProvider = null;
    };
  }

  /** The V1 workspace exposes live Todo references so shared settings can delete safely. */
  registerWorkspaceSmartFocusReferenceProvider(provider: SmartFocusReferenceProvider): () => void {
    this.workspaceSmartFocusReferenceProvider = provider;
    return () => {
      if (this.workspaceSmartFocusReferenceProvider === provider) this.workspaceSmartFocusReferenceProvider = null;
    };
  }
  private currentWorkspaceSmartFocusReferenceProvider(): SmartFocusReferenceProvider | null {
    if (this.workspaceSmartFocusReferenceProvider) return this.workspaceSmartFocusReferenceProvider;
    const registry = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins;
    return resolveSmartFocusReferenceProvider(registry, this);
  }
  smartFocusResourceTodoReferences(id: string): number | null {
    try { return this.currentWorkspaceSmartFocusReferenceProvider()?.resourceTodoReferences(id) ?? null; }
    catch { return null; }
  }
  smartFocusTemplateTodoReferences(id: string): number | null {
    try { return this.currentWorkspaceSmartFocusReferenceProvider()?.templateTodoReferences(id) ?? null; }
    catch { return null; }
  }
  smartFocusDeleteResourceReferences(id: string, persistCatalog: () => Promise<void>): Promise<number> {
    const provider = this.currentWorkspaceSmartFocusReferenceProvider();
    if (!provider?.deleteResourceReferences)
      return Promise.reject(new Error("当前工作区无法安全清理待办引用，资源未删除。"));
    return provider.deleteResourceReferences(id, persistCatalog);
  }
  settings: SmartHomepageSettings = cloneDefaultSettings();
  reminderState: ReminderState = { ...DEFAULT_REMINDER_STATE };
  mailCredentialState: MailCredentialState = { ...DEFAULT_MAIL_CREDENTIAL_STATE };
  private lastMailReminderErrorNoticeAt = 0;
  feedbackState: FeedbackRuntimeState = { ...DEFAULT_FEEDBACK_RUNTIME_STATE, projectProgress: {}, guardRecordPeriods: {}, decisionStates: {} };
  workspaceLevel: SmartWorkspaceLevel = "dispatch";
  private dailyCloseEditor: DailyCloseModal | null = null;
  private dailyCloseDate = "";
  private dailyCloseLoadToken = 0;
  projectUi: ProjectUiState = { search: "", filter: "active", sort: "due", view: "" };
  lastDispatchData: ProjectDispatchData | null = null;
  private pendingTodayCompletionPreviews = new Map<string, number>();
  lastProjectWorkspaceData: ProjectWorkspaceData | null = null;
  private projectWorkspaceDirty = true;
  private projectWorkspaceRevision = 0;
  private projectWorkspacePromise: Promise<ProjectWorkspaceData> | null = null;
  private reviewRouteData: { decisions: Awaited<ReturnType<typeof loadDecisions>>; opinions: Awaited<ReturnType<typeof loadOpinions>>; materials: Awaited<ReturnType<typeof loadThoughtMaterials>>; proposals: Awaited<ReturnType<typeof loadProposals>> } | null = null;
  private reviewRouteDirty = true;
  private reviewRouteRevision = 0;
  private reviewRoutePromise: Promise<{ decisions: Awaited<ReturnType<typeof loadDecisions>>; opinions: Awaited<ReturnType<typeof loadOpinions>>; materials: Awaited<ReturnType<typeof loadThoughtMaterials>>; proposals: Awaited<ReturnType<typeof loadProposals>> }> | null = null;
  lastAchievementWorkspace: AchievementWorkspace | null = null;
  private achievementWorkspaceDirty = true;
  private achievementWorkspaceRevision = 0;
  private dispatchWorkspaceDirty = true;
  private dispatchCacheDate = "";
  private observedLocalDate = todayDateOnly();
  private localDayRefreshPromise: Promise<void> | null = null;
  private observedDailyJournalSignature: string | null = null;
  private dailyJournalCheckRunning = false;
  private achievementWorkspacePromise: Promise<AchievementWorkspace> | null = null;
  private journeyDispatchPromise: Promise<ProjectDispatchData> | null = null;
  private routePrefetchTimer = 0;
  private routePrefetchIdleHandle = 0;
  readonly statisticsCache = new StatisticsSliceCache();
  dossierTarget: DossierTarget | null = null;
  lastDossierData: DossierData | null = null;
  journeyTab: JourneyTab = "achievements";
  collectionTab: CollectionTab = "exchange";
  journeyAchievementStatusFilter: AchievementStatusFilter = "all";
  journeyAchievementCategoryFilter: AchievementBrowseCategory | "all" = "all";
  journeyTimelineFilter: JourneyEventType | "all" = "all";
  statisticsTab: StatisticsTab = "trend";
  statisticsTrendRange: StatisticsTrendRange = "30";
  statisticsHabitId = "";
  statisticsMonthAnchor = `${formatDate(new Date()).slice(0, 7)}-01`;
  statisticsHabitYear = new Date().getFullYear();
  calendarView: CalendarView = "month";
  calendarMonthPresentation: CalendarMonthPresentation = "overview";
  calendarDayInspectorOpen = false;
  calendarDayInspectorPinned = false;
  calendarDayInspectorPlacementPreference: "auto" | "left" | "right" = "auto";
  calendarDayInspectorLastFloatingPlacement: "left" | "right" = "right";
  calendarDayInspectorSection: "items" | "record" | "reflection" = "items";
  calendarWeekDays = 7 as const;
  calendarSelectedDate = todayDateOnly();
  calendarAnchorDate = todayDateOnly();
  calendarFilter: CalendarFilter = "all";
  calendarListSection: CalendarListSection = "inbox";
  reviewTab: "due" | "materials" | "proposals" | "decisions" = "due";
  reviewCurrentMaterialKey = "";
  reviewDueSelectionKey = "";
  reviewDueFilter: "all" | "materials" | "proposals" | "decisions" = "all";
  reviewMaterialSearch = "";
  reviewMaterialCategoryFilter: "all" | "uncategorized" | ThoughtMaterialCategory = "all";
  calendarSelectionSequence = 0;
  homepageRequestSequence = 0;
  statisticsRequestSequence = 0;
  private primaryRouteNavigationGeneration = 0;
  private readonly modalDocuments = new Set<Document>();
  private renderedRoots = new Set<HTMLElement>();
  private lazyRootRefresh = new LazyRootRefreshState<HTMLElement, SmartModuleId>();
  private navigationEventRoots = new WeakSet<HTMLElement>();
  private navigationShortcutDocuments = new WeakSet<Document>();
  private readonly primaryRibbonNavigation = new Map<SmartWorkspaceLevel, HTMLElement>();
  readonly renderInstrumentation = new RenderInstrumentation();
  private longTaskObserver: PerformanceObserver | null = null;
  private disposeNativeTooltipGuard: (() => void) | null = null;
  private openingHomepage = false;
  private smartReturnArmed = false;
  private smartReturnLeaf: WorkspaceLeaf | null = null;
  private smartReturnCleanup: (() => void) | null = null;
  private dataRefreshTimer = 0;
  private todoSecondaryRefreshTimer = 0;
  private todoSecondaryRefreshPending = false;
  private todoSecondaryRefreshPromise: Promise<void> | null = null;
  private homepageRefreshPromise: Promise<void> | null = null;
  private homepageRefreshPending = false;
  private moduleRefreshPromise: Promise<void> | null = null;
  private pendingModuleRefresh = new Set<SmartModuleId>();
  private workspaceInitializationPromise: Promise<void> | null = null;
  private workspaceInitializationTimer = 0;
  private refreshCoordinator = new WorkspaceRefreshCoordinator();
  private todoExpansion = new Map<string, boolean>();
  private calendarCorrectionDate: string | null = null;
  private calendarStreakGraceDate: string | null = null;
  dossierSidebarExpanded = false;
  projectDataSidebarExpanded = true;
  weekEditingDate: string | null = null;
  weekFocusDate: string | null = null;
  private thoughtExpansion = new Map<string, boolean>();
  private dossierLogExpansion = new Map<string, boolean>();
  private dossierTabs = new Map<string, string>();
  private dossierMetricSelection = new Map<string, string>();
  private dossierMetricRanges = new Map<string, MetricSeriesRange>();
  private dossierMetricRecordsExpanded = new Set<string>();
  private navigationHistory: NavigationSnapshot[] = [];
  private navigationForward = new Array<NavigationSnapshot>();
  private recentDossiers: DossierTarget[] = [];
  private weekEditorFlush: (() => Promise<void>) | null = null;
  private projectBodyEditorFlush: (() => Promise<void>) | null = null;
  private projectBodyEditorDispose: (() => void) | null = null;
  private flashnoteModalGuard = new PendingGuard();
  private closeTodayGuard = new PendingGuard();
  private projectAchievementExpansion = new Map<string, boolean>();
  private animatedAchievementIds = new Set<string>();
  private achievementSyncPromise: Promise<void> | null = null;
  private achievementNotifications = new AchievementNotificationCoordinator(
    () => this.achievementNotificationHost(),
    (items) => void this.confirmAchievementNotificationsShown(items.map((item) => item.id))
  );
  private brandingResourceVersion = 0;
  private globalFlashnoteShortcut = new GlobalFlashnoteShortcutController(null);
  private globalFocusShortcut = new GlobalFlashnoteShortcutController(null);
  private globalThoughtShortcut = new GlobalFlashnoteShortcutController(null);
  private thoughtDesktop: ThoughtDesktopWindows | null = null;
  private flashnotePendingStore = new FlashnotePendingStore();
  private flashnoteCaptureWindow!: FlashnoteCaptureWindowController;
  private readonly completedQuickCaptureTokens = new Set<string>();
  private readonly inFlightQuickCaptureTokens = new Set<string>();
  private pendingFlashnoteRecoveryTimer = 0;
  private dailySidecarMigrationTimer = 0;
  private readonly backgroundTasks = new BackgroundTasks();
  private releaseDailyJournal: () => void = () => {};
  private releaseSharedJournal: () => void = () => {};
  backgroundShutdown: Promise<void> = Promise.resolve();
  private cutoverGatePromise: Promise<void> | null = null;
  private backgroundEventSequence = 0;

  /** All autonomous callbacks use the same generation-scoped task registry. */
  private runBackground(key: string, task: (active: () => boolean) => Promise<void>, finishAfterStop = false): void {
    void this.backgroundTasks.run(this.app.vault.adapter, key, task, finishAfterStop)
      .catch((error) => console.error(`[Smart WorkSpace] ${key} failed`, error));
  }


  /** Dormant P2-G gate, callable only from a separately authorized cutover
   * harness. No UI action or startup path invokes publication. */
  prepareLegacyTodoCutoverForGate(generationId: string, externalSafety: LegacyExternalWriterSafety): Promise<void> {
    if (this.cutoverGatePromise) return this.cutoverGatePromise;
    const pending = prepareLegacyTodoCutover(this.app, {
      generationId,
      externalSafety,
      stopBackgroundAdmission: () => this.backgroundTasks.stop(),
      stopReminders: () => stopReminderLoop(this),
      drainBackground: () => this.backgroundTasks.drain()
    });
    this.cutoverGatePromise = pending;
    // Prevent another plugin generation sharing the adapter from starting
    // until the complete seal/drain/marker outcome is known.
    recordBackgroundShutdown(this.app.vault.adapter, pending);
    void pending.catch(error => console.error("[Smart WorkSpace] Todo cutover gate blocked", error));
    return pending;
  }

  async onload(): Promise<void> {
    const vaultRoot = typeof __SWS_FOCUS_LOCAL_VAULT_ROOT__ !== "undefined"
      ? __SWS_FOCUS_LOCAL_VAULT_ROOT__
      : typeof __SWS_FOCUS_REHEARSAL_VAULT_ROOT__ !== "undefined" ? __SWS_FOCUS_REHEARSAL_VAULT_ROOT__ : null;
    if (vaultRoot) {
      const adapter = this.app.vault.adapter;
      if (!(adapter instanceof FileSystemAdapter)
        || adapter.getBasePath().toLowerCase() !== vaultRoot.toLowerCase()) {
        throw new Error("Wrong Vault for the formal trial rehearsal Focus Host");
      }
    }
    // The new generation must not join the old generation's pending-write scope
    // before the old shutdown barrier completes.
    await waitForPreviousBackgroundShutdown(this.app.vault.adapter);
    // The Focus-only test host never starts a legacy Todo writer. It must not
    // inspect, arm or create the production Todo-retirement fence/marker.
    if (!FOCUS_BRIDGE_ONLY_BUILD) {
      // A committed retirement marker must arm the fence before settings,
      // migrations or the old UI can issue any Todo writes.
      await restoreLegacyTodoCutoverFence(this.app);
    }
    if (!this.backgroundTasks.active) return;
    await this.backgroundTasks.run(this.app.vault.adapter, "plugin-onload", async (active) => {
      if (active()) await this.initializePluginRuntime();
    });
  }

  /**
   * Test-only Focus host. The V1 candidate owns every workspace view; this
   * build keeps only the existing Focus engine and its native presentation.
   * It deliberately does not start legacy Todo, migrations, reminders, or
   * the CyberBoss mailbox while the old plugin ID serves as Focus owner.
   */
  private async initializeFocusBridgeOnlyRuntime(): Promise<void> {
    // FocusStore archives through the append-only machine journal. Enable only
    // that shared store layer; no legacy Todo/Project or daily-sidecar writer starts.
    this.releaseSharedJournal = enableSharedMachineJournal(this.app.vault.adapter, (error) => {
      console.error("[Smart WorkSpace Focus] shared Focus history conflict", error);
      new Notice(`专注历史同步存在分歧（${error.field}），已停止危险写入。请保留记录并复核同步记录。`, 12000);
    });
    this.focusCoordinator = new FocusCoordinator({
      app: this.app,
      focusBridgeOnly: true,
      rememberDiary: preferences => this.rememberDiary(preferences),
      settings: () => this.settings,
      saveSettings: () => this.saveSettings(),
      addStatusBarItem: () => this.addStatusBarItem(),
      registerInterval: (id) => { this.registerInterval(id); },
      openGenericLauncher: () => this.openGenericFocusLauncher(),
      openLauncher: (source, subject, inApp, plan, targets) => this.openFocusLauncher(source, subject, inApp, plan, targets),
      openSettings: () => this.openFocusSettings(),
      projectIcon: source => this.resolveEmbeddedFocusProjectIcon(source),
      resolveEndSourcePatch: async () => ({}),
      settleFocus: async () => {},
      openContext: () => this.openActiveFocusContext(),
      mainline: async () => null,
      projectMetricSnapshot: async () => null,
      onTick: () => {},
      trace: input => this.recordInteractionTrace(input),
      focusRewardsEnabled: () => false,
      onHistory: () => {}
    });
    await this.focusCoordinator.initialize();
    if (!this.backgroundTasks.active) return;
    if (typeof __SWS_FOCUS_REHEARSAL_VAULT_ROOT__ !== "undefined") return;
    this.initializeFocusHostFlashnoteCapture();
    this.registerFocusHostCommands();
    const shortcutRuntime = Platform.isWin
      ? resolveElectronGlobalShortcut()
      : null;
    this.globalFlashnoteShortcut = new GlobalFlashnoteShortcutController(shortcutRuntime);
    this.globalFocusShortcut = new GlobalFlashnoteShortcutController(shortcutRuntime);
    // A renderer reload can bypass the plugin unload hook while Electron retains the OS registration.
    this.registerDomEvent(window, "pagehide", () => this.globalFlashnoteShortcut.disable());
    this.registerGlobalFlashnoteShortcut();
    this.registerGlobalFocusShortcut();
    this.runBackground("focus-host-flashnote-prewarm", async active => {
      if (active()) await this.flashnoteCaptureWindow.prewarm();
    });
    this.pendingFlashnoteRecoveryTimer = window.setTimeout(() => {
      this.pendingFlashnoteRecoveryTimer = 0;
      this.runBackground("focus-host-flashnote-recovery", async active => {
        if (active()) await this.recoverPendingFlashnote();
      });
    }, 1500);
  }

  private initializeFocusHostFlashnoteCapture(): void {
    this.registerModalOpacity();
    this.flashnoteCaptureWindow = new FlashnoteCaptureWindowController(
      resolveFocusedFlashnoteRuntime(),
      createFlashnotePendingToken,
      {
        onSubmit: event => this.commitFlashnoteCaptureWindow({ ...event, target: "flashnote" }),
        onCancel: (token, retainPending) => { if (!retainPending) void this.flashnotePendingStore.remove(token); },
        onDraft: async draft => { await this.flashnotePendingStore.persist(draft.token, draft.value, draft.source, "flashnote"); },
        onRecovered: () => { new Notice("⚠ 浮记输入窗口已恢复，原文未丢失。", 5000); },
        onUnavailable: (reason, draft) => this.handleFlashnoteCaptureUnavailable(
          reason,
          draft ? { ...draft, target: "flashnote", todoReminder: undefined } : undefined,
        ),
      },
    );
  }

  private registerFocusHostCommands(): void {
    this.addCommand({ id: "start-focus", name: t("focus.launch"), callback: () => this.openGenericFocusLauncher() });
    this.addCommand({ id: "start-free-focus", name: t("focus.startFree"), callback: () => this.openFocusLauncher() });
    this.addCommand({ id: "end-focus", name: t("focus.endFocus"), callback: () => void this.endFocusSession() });
    this.addCommand({
      id: 'new-flashnote',
      name: t("flashnote.defaultName"),
      callback: () => void this.openFocusedFlashnoteCapture("", createFlashnotePendingToken(), "command"),
    });
  }

  private async initializePluginRuntime(): Promise<void> {
    await this.loadSettings();
    if (!this.backgroundTasks.active) return;
    if (FOCUS_BRIDGE_ONLY_BUILD) {
      await this.initializeFocusBridgeOnlyRuntime();
      return;
    }
    this.installLongTaskObserver();
    this.disposeNativeTooltipGuard = registerNativeTooltipGuards(this);
    let lastSyncWarning = "";
    this.releaseSharedJournal = enableSharedMachineJournal(this.app.vault.adapter, (error) => {
      const signature = `${error.field}:${error.message}`;
      if (signature === lastSyncWarning) return;
      lastSyncWarning = signature;
      console.error("[Smart WorkSpace] shared multi-device conflict", error);
      new Notice("Smart WorkSpace：共享项目或工作记录存在同步分歧，已停止危险写入。请运行「复核多设备同步冲突」。", 12000);
    });
    this.releaseDailyJournal = enableDailySidecarJournal(this.app, (error) => {
      // Conflicts remain untouched on disk. Surface one warning per conflict
      // rather than silently substituting an empty daily task list.
      const signature = `${error.field}:${error.message}`;
      if (signature === lastSyncWarning) return;
      lastSyncWarning = signature;
      console.error("[Smart WorkSpace] daily multi-device conflict", error);
      new Notice("Smart WorkSpace：检测到每日数据同步冲突，已停止危险写入。请在命令面板选择「复核多设备同步冲突」。", 12000);
    });
    this.interactionTrace = new InteractionTraceService(this.app.vault.adapter, () => this.settings.interactionTraceEnabled);
    const interactionTraceInitialization = this.interactionTrace.initialize();
    if (!this.backgroundTasks.active) { await interactionTraceInitialization; return; }
    this.focusCoordinator = new FocusCoordinator({
      app: this.app,
      settings: () => this.settings,
      saveSettings: () => this.saveSettings(),
      addStatusBarItem: () => this.addStatusBarItem(),
      registerInterval: (id) => { this.registerInterval(id); },
      openGenericLauncher: () => this.openGenericFocusLauncher(),
      openLauncher: (source, subject, inApp, plan, targets) => this.openFocusLauncher(source, subject, inApp, plan, targets),
      openSettings: () => this.openFocusSettings(),
      projectMetricSnapshot: (source) => this.getFocusMetricSnapshot(source),
      resolveEndSourcePatch: async () => ({ todoCompletedAtEnd: await this.isActiveFocusTodoCompleted() }),
      settleFocus: (session, settlement) => this.settleFocusSession(session, settlement),
      openContext: () => this.openActiveFocusContext(),
      mainline: async () => {
        const data = await loadProjectDispatchData(this.app, this.settings);
        return data.mainline ? { projectId: data.mainline.projectId, todoId: data.mainline.ref.kind === "todo" ? data.mainline.ref.todoId : undefined } : null;
      },
      onTick: () => {
        for (const root of this.connectedRoots()) patchTodayFocus(this, root);
      },
      trace: (input) => this.recordInteractionTrace(input),
      // Retired Collection has no runtime reward accrual or reconciliation.
      // Keep historic files and the persisted legacy switch untouched.
      focusRewardsEnabled: () => false,
      onHistory: () => {
        for (const root of this.connectedRoots()) refreshTodayFocusHistory(this, root);
        this.markWorkspaceCachesDirty(new Set(["focus", "projects"]));
        // Saved Focus sessions may contribute to the project's daily metric quota.
        // Refresh after persistence, not on each unsaved timer tick.
        void this.refreshHomepageModules(["today-todos"]).catch((error) => console.error("[Smart WorkSpace] Focus quota refresh failed", error));
        void this.ensureJourneyDispatch().then((dispatch) => this.syncAchievementUnlocks(dispatch)).catch((error) => console.error("[Smart WorkSpace] focus achievement sync failed", error));
      }
    });
    await Promise.all([interactionTraceInitialization, this.focusCoordinator.initialize()]);
    if (!this.backgroundTasks.active) return;
    const thoughtRuntime = resolveThoughtDesktopRuntime(this.app, this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`);
    if (thoughtRuntime) {
      const thoughtDocument = this.app.workspace.containerEl.ownerDocument;
      const thoughtMarkdown = new ThoughtMarkdownRenderer(this.app, thoughtDocument, this);
      this.thoughtDesktop = new ThoughtDesktopWindows(this.app, thoughtRuntime, {
        today: () => formatDate(new Date()),
        accelerator: () => this.settings.globalThoughtShortcut,
        projects: async () => (await loadProjectDispatchData(this.app, this.settings)).projects
          .map((project) => ({ id: project.stableId, name: project.name })),
        ready: () => new Promise<void>((resolve) => this.app.workspace.onLayoutReady(resolve)),
        theme: () => readThoughtTheme(thoughtDocument, this.settings),
        pinGlyph: () => getIcon("pin")?.outerHTML ?? "",
        render: (source, path) => thoughtMarkdown.render(source, path),
        dispose: () => thoughtMarkdown.dispose(),
        openLink: async (href, path) => {
          if (/^https?:\/\//i.test(href)) {
            const host = window as Window & { require?: (name: "electron") => Pick<typeof import("electron"), "shell"> };
            await host.require?.("electron")?.shell?.openExternal(href);
          } else if (!/^[a-z][a-z\d+.-]*:/i.test(href)) await this.app.workspace.openLinkText(href, path);
        },
        openInPlugin: async (path) => { bringObsidianToFront(); await this.openFile(path); }
      });
      this.runBackground("thought-registry-initialize", async (active) => {
        if (active()) await this.thoughtDesktop?.initialize();
      });
    }
    // Local-only request mailbox: Cyberboss queues writes while Obsidian is
    // closed; the plugin performs all canonical Vault/Sidecar transactions.
    // Never expose this mailbox on a network interface or sync it between PCs.
    try {
      const desktopWindow = window as Window & { require?: LocalBridgeLoader };
      const nodeFs = desktopWindow.require?.("fs")?.promises;
      const nodeCrypto = desktopWindow.require?.("crypto");
      const nodeProcess = desktopWindow.require?.("process");
      const adapter = this.app.vault.adapter as typeof this.app.vault.adapter & { basePath?: string; getBasePath?: () => string };
      const vaultRoot = adapter.getBasePath?.() ?? adapter.basePath ?? "";
      const inboxPath = nodeCrypto && nodeProcess ? resolveLocalBridgeFolder(vaultRoot, nodeProcess.env ?? {}, nodeCrypto) : null;
      if (nodeFs && inboxPath) {
        const bridge = new CyberbossBridgeInbox(nodeFs, inboxPath,
          createBridgeExecutor(this.app, () => this.settings, () => this.thoughtDesktop?.workspace ?? null),
          createFlashnoteInspector(this.app, () => this.settings));
        const consume = () => this.runBackground("cyberboss-bridge-poll", async (active) => {
          if (active()) await bridge.poll();
        });
        this.registerInterval(window.setInterval(consume, 3_000));
        consume();
      }
      // Always publish a minimal read-only Focus snapshot while the plugin is open.
      // This never launches ManicTime monitoring, sends nudges or changes Vault data.
      if (nodeFs && inboxPath && this.focusController?.subscribe) {
        const publisher = new CyberbossFocusSnapshotPublisher(nodeFs, inboxPath);
        let lastSnapshotState = "";
        let lastSnapshotAt = 0;
        const publish = (force = false) => {
          if (!this.backgroundTasks.active) return;
          const current = focusBridgeSnapshot(this.focusController);
          const signature = current.status + ":" + current.phaseKind;
          const now = Date.now();
          // FocusController also emits every clock tick. Only semantic changes
          // or a heartbeat can trigger writes; not every tick.
          if (!force && signature === lastSnapshotState && now - lastSnapshotAt < 55_000) return;
          lastSnapshotState = signature;
          lastSnapshotAt = now;
          // The heartbeat is best-effort, but issued filesystem I/O must drain.
          this.runBackground("focus-bridge-publish", async (active) => {
            if (active()) await publisher.publish(this.focusController);
          });
        };
        const unsubscribe = this.focusController.subscribe(() => publish());
        this.register(() => unsubscribe());
        const heartbeat = window.setInterval(() => publish(true), 60_000);
        this.registerInterval(heartbeat);
        publish(true);
      }
    } catch (error) { console.error("[Smart WorkSpace] Cyberboss bridge initialization unavailable", error); }
    this.registerModalOpacity();
    this.flashnoteCaptureWindow = new FlashnoteCaptureWindowController(
      resolveFocusedFlashnoteRuntime(),
      createFlashnotePendingToken,
      {
        onSubmit: (event) => this.commitFlashnoteCaptureWindow(event),
        onCancel: (token, retainPending) => { if (!retainPending) void this.flashnotePendingStore.remove(token); },
        onDraft: async (draft) => { await this.flashnotePendingStore.persist(draft.token, draft.value, draft.source, draft.target, draft.todoReminder); },
        onRecovered: () => { new Notice("⚠ 输入窗口已恢复，原文未丢失。", 5000); },
        onUnavailable: (reason, draft) => this.handleFlashnoteCaptureUnavailable(reason, draft)
      }
    );
    this.calendarView = this.settings.calendarDefaultView;
    this.dossierSidebarExpanded = this.settings.dossierSidebarExpanded;
    this.projectDataSidebarExpanded = this.settings.projectDataSidebarExpanded;
    this.registerView(SMART_WORKSPACE_VIEW, (leaf) => new SmartHomepageView(leaf, this, SMART_WORKSPACE_VIEW));
    this.registerView(LEGACY_SMART_HOMEPAGE_VIEW, (leaf) => new SmartHomepageView(leaf, this, LEGACY_SMART_HOMEPAGE_VIEW));

    this.registerMarkdownCodeBlockProcessor("smart-homepage", async (_source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
      const child = new MarkdownRenderChild(el);
      child.register(() => this.unregisterRoot(el));
      ctx.addChild(child);
      this.registerRoot(el);
      await renderHomepage(this, el);
    });

    this.registerPrimaryRibbonNavigation();
    this.settingsTab = new SmartHomepageSettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.addCommands();
    // Explicit one-shot diagnostic. Unlike the optional live export, this
    // runs only when the user invokes this command in the test Obsidian Vault.
    this.addCommand({
      id: "cyberboss-export-focus-snapshot-once",
      name: "CyberBoss：导出一次专注状态（仅本机）",
      callback: () => {
        void (async () => {
          const desktopWindow = window as Window & { require?: LocalBridgeLoader };
          const nodeFs = desktopWindow.require?.("fs")?.promises;
          const nodeCrypto = desktopWindow.require?.("crypto");
          const nodeProcess = desktopWindow.require?.("process");
          const adapter = this.app.vault.adapter as { basePath?: string; getBasePath?: () => string };
          const vaultRoot = adapter.getBasePath?.() ?? adapter.basePath ?? "";
          const inboxPath = nodeCrypto && nodeProcess
            ? resolveLocalBridgeFolder(vaultRoot, nodeProcess.env ?? {}, nodeCrypto) : null;
          if (!nodeFs || !inboxPath) throw new Error("仅支持已启用本地桥接的桌面端");
          const snapshot = await new CyberbossFocusSnapshotPublisher(nodeFs, inboxPath)
            .publish(this.focusController);
          new Notice("CyberBoss 本地专注快照已导出：" + snapshot.status + " / " + snapshot.phaseKind);
        })().catch(() => new Notice("CyberBoss 快照导出失败：请检查桌面桥接环境"));
      }
    });
    this.addCommand({
      id: "review-multidevice-conflicts",
      name: "复核多设备同步冲突",
      callback: () => new DailySyncReviewModal(this.app, async () => {
        this.markWorkspaceCachesDirty(new Set(["diary", "calendar", "focus"]));
        invalidateWeekWorkspaceData(this);
        await this.refreshHomepage();
      }).open()
    });
    this.globalFlashnoteShortcut = new GlobalFlashnoteShortcutController(
      Platform.isWin ? resolveElectronGlobalShortcut() : null
    );
    this.globalFocusShortcut = new GlobalFlashnoteShortcutController(
      Platform.isWin ? resolveElectronGlobalShortcut() : null
    );
    this.globalThoughtShortcut = new GlobalFlashnoteShortcutController(this.thoughtDesktop ? resolveElectronGlobalShortcut() : null);
    // A renderer reload can bypass the plugin unload hook while Electron retains the OS registration.
    this.registerDomEvent(window, "pagehide", () => this.globalFlashnoteShortcut.disable());
    this.registerGlobalFlashnoteShortcut();
    this.registerGlobalFocusShortcut();
    this.registerGlobalThoughtShortcut();
    this.runBackground("flashnote-prewarm", async (active) => {
      if (active()) await this.flashnoteCaptureWindow.prewarm();
    });
    this.registerObsidianProtocolHandler("smart-workspace", (params) => {
      handleSmartWorkspaceProtocol(params, {
        openFlashnote: (contextToken) => {
          const context = consumeNotificationContext(contextToken);
          bringObsidianToFront();
          this.openFlashnoteModal(context);
        },
        revealHomepage: () => void this.revealHomepage(),
        revealReview: () => void this.revealReview()
      });
    });
    registerReminderLoop(this);
    // No Vault event fires at midnight. A cheap clock check promotes yesterday's
    // unfinished diary into the historical-gap reminder without user navigation.
    const checkDay = () => this.runBackground("local-day-boundary", async (active) => {
      if (active()) await this.refreshLocalDayBoundary();
    });
    const checkJournal = () => this.runBackground("synced-daily-journal", async (active) => {
      if (active()) await this.refreshSyncedDailyJournal();
    });
    this.registerInterval(window.setInterval(checkDay, 30_000));
    this.registerDomEvent(window, "focus", checkDay);
    this.registerInterval(window.setInterval(checkJournal, 30_000));
    checkJournal();
    this.pendingFlashnoteRecoveryTimer = window.setTimeout(() => {
      this.pendingFlashnoteRecoveryTimer = 0;
      this.runBackground("flashnote-recovery", async (active) => {
        if (active()) await this.recoverPendingFlashnote();
      });
    }, 1500);

    // The entire migration, including its later settings write, is one drainable operation.
    void this.runStartupMigration().catch((error) => console.error("[Smart WorkSpace] startup migration failed", error));

    this.scheduleWorkspaceInitialization();
    // The one-time diary cleanup is deliberately idle work: first usable UI wins.
    this.dailySidecarMigrationTimer = window.setTimeout(() => {
      this.dailySidecarMigrationTimer = 0;
      this.runBackground("daily-machine-migration", async (active) => {
        if (active()) await migrateLegacyDailyMachineState(this.app, this.settings);
      });
    }, 2500);

    this.registerWorkspaceAndVaultEvents();
  }

  private registerWorkspaceAndVaultEvents(): void {
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      if (this.backgroundTasks.active && this.settings.openWhenEmpty) {
        this.runBackground("workspace-open-when-empty", async (active) => {
          if (active()) await this.openWhenEmpty();
        });
      }
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      if (!this.backgroundTasks.active) return;
      this.runBackground("activated-root-refresh", async (active) => {
        if (active()) await this.refreshActivatedRoot();
      });
      if (leaf?.view instanceof SmartHomepageView) this.activateInteractionSurface();
      else this.interactionTrace?.closeSurface();
    }));

    // Vault events stay ordered at their synchronous cache-invalidating seam;
    // each issued async continuation gets its own identity and drains on unload.
    this.registerEvent(this.app.vault.on("create", (file) => {
      if (!this.backgroundTasks.active) return;
      if (file instanceof TFile) this.runBackground(`vault-create:${++this.backgroundEventSequence}`, async (active) => {
        if (active()) await this.thoughtDesktop?.created(file);
      });
      if (!this.patchBrandingForVaultChange(file.path)) this.scheduleDataRefresh(file.path);
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (!this.backgroundTasks.active) return;
      this.runBackground(`vault-delete:${++this.backgroundEventSequence}`, async (active) => {
        if (active()) await this.thoughtDesktop?.deleted(file.path);
      });
      if (!this.patchBrandingForVaultChange(file.path)) this.scheduleDataRefresh(file.path);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!this.backgroundTasks.active) return;
      if (file instanceof TFile) this.runBackground(`vault-modify:${++this.backgroundEventSequence}`, async (active) => {
        if (active()) await this.thoughtDesktop?.modified(file);
      });
      if (!this.patchBrandingForVaultChange(file.path)) this.scheduleDataRefresh(file.path);
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (!this.backgroundTasks.active) return;
      this.runBackground(`vault-rename:${++this.backgroundEventSequence}`, async (active) => {
        if (active()) await this.thoughtDesktop?.renamed(oldPath, file.path);
      });
      const brandingChanged = this.patchBrandingForVaultChange(file.path, oldPath);
      const oldProjectKey = normalizePath(oldPath);
      if (this.feedbackState.projectProgress[oldProjectKey] !== undefined && this.feedbackState.projectProgress[normalizePath(file.path)] === undefined) {
        this.feedbackState.projectProgress[normalizePath(file.path)] = this.feedbackState.projectProgress[oldProjectKey];
        delete this.feedbackState.projectProgress[oldProjectKey];
        // This settings mutation is already applied in memory. Its admitted
        // persistence must finish even if unload closes admission immediately.
        this.runBackground(`rename-settings:${++this.backgroundEventSequence}`, async () => {
          await this.saveSettings();
        }, true);
      }
      diaryIndexFor(this.app).rename(oldPath, file.path);
      todoReminderIndexFor(this.app).rename(oldPath, file.path);
      markdownCacheFor(this.app).rename(oldPath, file.path);
      if (!brandingChanged) {
        this.scheduleDataRefresh(oldPath);
        this.scheduleDataRefresh(file.path);
      }
    }));
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      if (this.backgroundTasks.active) this.scheduleDataRefresh(file.path);
    }));
  }

  onunload(): void {
    this.disposeNativeTooltipGuard?.();
    this.disposeNativeTooltipGuard = null;
    const reminderDrain = stopReminderLoop(this);
    this.backgroundTasks.stop();
    // Obsidian does not await onunload(). Publish the generation barrier now;
    // release Journals only after the last issued I/O has settled.
    this.backgroundShutdown = (async () => {
      await this.flashnoteBridge?.dispose();
      const outcomes = (await Promise.all([this.backgroundTasks.drain(), reminderDrain])).flat();
      const failed = outcomes.filter((outcome) => outcome.status === "rejected");
      await this.smartFocusSettingsQueue;
      try { await this.focusCoordinator?.drain(); }
      catch (error) { failed.push({ path: "focus-drain", status: "rejected", error }); }
      if (this.cutoverGatePromise) {
        try { await this.cutoverGatePromise; }
        catch (error) { failed.push({ path: "todo-cutover", status: "rejected", error }); }
      }
      try {
        await this.thoughtDesktop?.dispose();
      } catch (error) {
        failed.push({ path: "thought-desktop-dispose", status: "rejected", error });
      }
      if (failed.length) throw new AggregateError(failed.map((outcome) => outcome.status === "rejected" ? outcome.error : null), "Background shutdown contains failed operations");
    })().finally(() => {
      this.releaseDailyJournal();
      this.releaseSharedJournal();
    });
    recordBackgroundShutdown(this.app.vault.adapter, this.backgroundShutdown);
    void this.backgroundShutdown.catch((error) => console.error("[Smart WorkSpace] background shutdown failed", error));
    this.interactionTrace?.closeSurface();
    this.longTaskObserver?.disconnect();
    this.longTaskObserver = null;
    window.clearTimeout(this.workspaceInitializationTimer);
    window.clearTimeout(this.pendingFlashnoteRecoveryTimer);
    window.clearTimeout(this.dailySidecarMigrationTimer);
    window.clearTimeout(this.dataRefreshTimer);
    window.clearTimeout(this.todoSecondaryRefreshTimer);
    this.workspaceInitializationTimer = 0;
    this.pendingFlashnoteRecoveryTimer = 0;
    this.dailySidecarMigrationTimer = 0;
    this.dataRefreshTimer = 0;
    this.todoSecondaryRefreshTimer = 0;
    window.clearTimeout(this.routePrefetchTimer);
    this.routePrefetchTimer = 0;
    const idleWindow = window as Window & { cancelIdleCallback?: (handle: number) => void };
    if (this.routePrefetchIdleHandle) idleWindow.cancelIdleCallback?.(this.routePrefetchIdleHandle);
    this.routePrefetchIdleHandle = 0;
    this.flashnoteCaptureWindow?.dispose();
    this.smartReturnCleanup?.();
    this.globalFlashnoteShortcut.dispose();
    this.globalFocusShortcut.dispose();
    this.globalThoughtShortcut.dispose();
    this.workspaceFocusBridge?.dispose();
    this.workspaceFocusBridge = null;
    this.focusCoordinator?.dispose();
    for (const doc of this.modalDocuments) doc.body.style.removeProperty("--sws-modal-opacity");
    this.modalDocuments.clear();
    clearNotificationContexts();
    this.renderedRoots.forEach((root) => this.unregisterRoot(root));
    this.renderedRoots.clear();
    this.disposeProjectBodyEditor();
  }

  private installLongTaskObserver(): void {
    if (typeof PerformanceObserver === "undefined") return;
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) this.renderInstrumentation.recordLongTask(entry.duration);
      });
      observer.observe({ entryTypes: ["longtask"] });
      this.longTaskObserver = observer;
    } catch {
      this.longTaskObserver = null;
    }
  }

  recordInteractionTrace(input: InteractionTraceInput): void {
    this.interactionTrace?.trace(input);
  }

  activateInteractionSurface(): void {
    this.interactionTrace?.transitionSurface(this.currentInteractionSurface(), "navigation");
  }

  private currentInteractionSurface(): string {
    if (this.workspaceLevel !== "dossiers") return `workspace:${this.workspaceLevel}`;
    const tab = this.dossierTarget ? this.getDossierTab(this.dossierTarget.file, "总览") : "总览";
    return `dossier:${dossierTraceTab(tab)}`;
  }

  async loadSettings(): Promise<void> {
    const [legacy, device] = await Promise.all([
      this.loadData() as Promise<SmartHomepageData | null>,
      readDeviceSettings<SmartHomepageData>(this.app.vault.adapter),
    ]);
    const data = FOCUS_BRIDGE_ONLY_BUILD ? mergeFocusHostSettings(legacy, device) : device ?? legacy;
    this.settings = this.normalizeSettings(Object.assign(cloneDefaultSettings(), migrateSettingsData(data?.settings)));
    this.reminderState = Object.assign({}, DEFAULT_REMINDER_STATE, data?.reminderState ?? {});
    if (data?.reminderState?.lastFlashnoteReminderAt === undefined) {
      this.reminderState.lastFlashnoteReminderAt = data?.reminderState?.lastFlashnoteAt ?? 0;
    }
    this.reminderState.todoReminderSent = this.reminderState.todoReminderSent ?? {};
    this.reminderState.reportPhraseIndex = this.reminderState.reportPhraseIndex ?? {};
    this.reminderState.todoReminderChannelSent = this.reminderState.todoReminderChannelSent ?? {};
    this.reminderState.todoReminderEmailAttemptedAt = this.reminderState.todoReminderEmailAttemptedAt ?? {};
    this.mailCredentialState = { ...DEFAULT_MAIL_CREDENTIAL_STATE, ...(data?.mailCredentialState ?? {}) };
    this.feedbackState = {
      ...DEFAULT_FEEDBACK_RUNTIME_STATE,
      ...(data?.feedbackState ?? {}),
      projectProgress: { ...DEFAULT_FEEDBACK_RUNTIME_STATE.projectProgress, ...(data?.feedbackState?.projectProgress ?? {}) },
      guardRecordPeriods: { ...DEFAULT_FEEDBACK_RUNTIME_STATE.guardRecordPeriods, ...(data?.feedbackState?.guardRecordPeriods ?? {}) },
      decisionStates: { ...DEFAULT_FEEDBACK_RUNTIME_STATE.decisionStates, ...(data?.feedbackState?.decisionStates ?? {}) }
      ,achievementHistoricalUnknown: { ...DEFAULT_FEEDBACK_RUNTIME_STATE.achievementHistoricalUnknown, ...(data?.feedbackState?.achievementHistoricalUnknown ?? {}) }
      ,achievementNotifiedEventIds: { ...DEFAULT_FEEDBACK_RUNTIME_STATE.achievementNotifiedEventIds, ...(data?.feedbackState?.achievementNotifiedEventIds ?? {}) }
    };
  }

  async saveSettings(): Promise<void> {
    if (FOCUS_BRIDGE_ONLY_BUILD) {
      await patchFocusHostDeviceSettings(this.app.vault.adapter, this.settings);
      return;
    }
    this.applyModalOpacity();
    this.thoughtDesktop?.refreshTheme();
    const defaults = cloneDefaultSettings();
    const settings = Object.fromEntries(Object.keys(defaults).map((key) => [key, this.settings[key as keyof SmartHomepageSettings]])) as unknown as SmartHomepageSettings & { dailyTodoTemplate?: string };
    settings.schemaVersion = SETTINGS_SCHEMA_VERSION;
    await writeDeviceSettings(this.app.vault.adapter, {
      settings,
      reminderState: this.reminderState,
      mailCredentialState: this.mailCredentialState,
      feedbackState: this.feedbackState
    } satisfies SmartHomepageData);
  }

  private completedTodoVisibilitySave: OptimisticSave<boolean> | null = null;

  setCompletedTodosHidden(hidden: boolean): Promise<void> {
    if (!this.completedTodoVisibilitySave?.pending) this.completedTodoVisibilitySave = new OptimisticSave(
      this.settings.hideCompletedTodos,
      (value) => {
        this.settings.hideCompletedTodos = value;
        for (const root of this.connectedRoots()) syncCompletedTodoVisibility(root);
      },
      async () => { await this.saveSettings(); },
      (error) => new Notice(`显示设置保存失败，已恢复上次保存的状态：${error instanceof Error ? error.message : String(error)}`, 5000)
    );
    return this.completedTodoVisibilitySave.request(hidden);
  }

  async saveReminderState(): Promise<void> {
    await this.saveSettings();
  }

  private async runStartupMigration(): Promise<void> {
    return this.backgroundTasks.run(this.app.vault.adapter, "startup-migration", async (active) => {
      const dailyTasksChanged = await migrateLegacyDailyTaskSettings(this.app, this.settings);
      if (!active()) return;
      const streakRuleChanged = await this.ensureStreakRuleMigration();
      if (!active()) return;
      await migrateLegacyJourneyToLedger(this.app, this.settings);
      if (!active()) return;
      await migrateLegacyAchievementMarkdownToStore(this.app, this.settings);
      if (active() && (dailyTasksChanged || streakRuleChanged)) await this.saveSettings();
    });
  }

  private async ensureStreakRuleMigration(): Promise<boolean> {
    if (/^\d{4}-\d{2}-\d{2}$/.test(this.settings.streakRule.effectiveFrom)) return false;
    const today = formatDate(new Date());
    const sidecar = await readDailySidecar(this.app, today);
    let finalized = Boolean(sidecar?.closeSnapshot);
    if (!finalized) {
      const file = this.app.vault.getAbstractFileByPath(this.diaryPath(today));
      if (file instanceof TFile) {
        const frontmatter = extractFrontmatterValues(await this.app.vault.cachedRead(file));
        finalized = frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true");
      }
    }
    this.settings.streakRule = resolveStreakRuleState(this.settings.streakRule, today, finalized);
    return true;
  }

  async importSettings(value: unknown): Promise<void> {
    if (!value || typeof value !== "object") throw new Error("配置文件不是有效对象");
    const wrapper = value as { settings?: unknown };
    const candidate = wrapper.settings ?? value;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("未找到 settings 配置");
    const defaults = cloneDefaultSettings();
    const recognized: Partial<SmartHomepageSettings> = {};
    for (const key of Object.keys(defaults) as (keyof SmartHomepageSettings)[]) {
      if (Object.prototype.hasOwnProperty.call(candidate, key)) Object.defineProperty(recognized, key, { value: Reflect.get(candidate, key), enumerable: true });
    }
    this.settings = this.normalizeSettings({ ...defaults, ...recognized, ...normalizeLegacyCalendarSettings(recognized) });
    await this.saveSettings();
    await this.refreshHomepage();
  }

  private removeLegacyExperimentalNavigationPane(): void {
    this.app.workspace.getLeavesOfType(LEGACY_EXPERIMENTAL_NAV_VIEW).forEach((leaf) => leaf.detach());
  }

  private registerPrimaryRibbonNavigation(): void {
    this.primaryRibbonNavigation.clear();
    const navigation = createPrimaryRibbonNavigation({
      leftRibbon: this.app.workspace.leftRibbon,
      registerCleanup: callback => this.register(callback),
      addRibbonIcon: (icon, title, action) => this.addRibbonIcon(icon, title, action),
      navigate: level => this.navigateFromPrimaryRibbon(level),
      prefetch: level => this.prefetchWorkspaceLevel(level)
    });
    for (const [id, action] of navigation) this.primaryRibbonNavigation.set(id, action);
    this.syncPrimaryRibbonNavigationState();
  }

  private async navigateFromPrimaryRibbon(level: SmartWorkspaceLevel): Promise<void> {
    await this.openSmartHomepage(this.settings.manualOpenMode);
    if (this.workspaceLevel !== level) await this.setWorkspaceLevel(level);
    else this.syncPrimaryRibbonNavigationState();
  }

  private syncPrimaryRibbonNavigationState(): void {
    syncPrimaryRibbonNavigation(this.primaryRibbonNavigation, this.workspaceLevel, this.settings.railFillColor);
  }

  async setWorkspaceLevel(level: SmartWorkspaceLevel): Promise<void> {
    level = visibleWorkspaceLevel(level, this.settings.focusCollectionRewardsEnabled);
    if (this.workspaceLevel === level) return;
    this.patchWorkspaceNavigationPending(level);
    this.homepageRequestSequence++;
    this.calendarSelectionSequence++;
    this.pushNavigationSnapshot();
    this.workspaceLevel = level;
    this.interactionTrace?.transitionSurface(`workspace:${level}`, "navigation");
    if (level !== "calendar") {
      this.calendarCorrectionDate = null;
      this.calendarStreakGraceDate = null;
      // A pinned Day Inspector is a persistent Calendar workspace state. Keep it
      // open and pinned while other top-level routes are visited so returning to
      // Calendar restores the same date/right rail instead of resetting it.
      if (!this.calendarDayInspectorPinned) this.calendarDayInspectorOpen = false;
    }
    if (level === "journey") this.journeyTab = "achievements";
    if (level === "statistics") {
      // Legacy snapshots may still carry the removed Month tab; the runtime
      // always opens the compact Trend view now.
      this.statisticsTab = "trend";
      this.statisticsTrendRange = "30";
    }
    if (level !== "dossiers") this.dossierTarget = null;
    if (level === "dispatch" || level === "week" || level === "statistics" || level === "journey") {
      this.primaryRouteNavigationGeneration = this.renderInstrumentation.beginPrimaryRoute(level);
    }
    // Keep the painted Rail selection until the target route is ready.
    // Navigation supersedes stale work immediately. Do not deliberately paint
    // one frame with a new Rail selection over the old route, and do not queue
    // behind an obsolete full refresh when the user changes route again quickly.
    this.pendingModuleRefresh.clear();
    try {
      await this.refreshHomepage({ skipModuleRefreshWait: true, supersedeActive: true });
    } catch (error) {
      if (this.workspaceLevel === level) this.patchWorkspaceNavigationPending(null);
      throw error;
    }
  }

  private patchWorkspaceNavigationPending(level: SmartWorkspaceLevel | null): void {
    for (const [id, action] of this.primaryRibbonNavigation) {
      const pending = level !== null && id === level && !action.hidden;
      action.toggleClass("is-pending", pending);
      if (pending) action.dataset.swsNavPending = "true";
      else delete action.dataset.swsNavPending;
    }
    for (const root of this.connectedRoots()) {
      root.querySelectorAll<HTMLButtonElement>("[data-smart-workspace-nav]").forEach((button) => {
        const pending = level !== null && button.dataset.smartWorkspaceNav === level;
        button.toggleClass("is-pending", pending);
        if (pending) button.dataset.swsNavPending = "true";
        else delete button.dataset.swsNavPending;
      });
    }
  }

  async ensureProjectWorkspaceData(): Promise<ProjectWorkspaceData> {
    if (this.lastProjectWorkspaceData && !this.projectWorkspaceDirty) return this.lastProjectWorkspaceData;
    if (this.projectWorkspacePromise) return this.projectWorkspacePromise;
    const revision = this.projectWorkspaceRevision;
    let promise!: Promise<ProjectWorkspaceData>;
    promise = (async () => {
      const data = await loadProjectWorkspaceData(this.app, this.settings);
      if (revision !== this.projectWorkspaceRevision) {
        if (this.projectWorkspacePromise === promise) this.projectWorkspacePromise = null;
        return this.ensureProjectWorkspaceData();
      }
      this.lastProjectWorkspaceData = data;
      this.projectWorkspaceDirty = false;
      return data;
    })();
    this.projectWorkspacePromise = promise;
    try {
      return await promise;
    } finally {
      if (this.projectWorkspacePromise === promise) this.projectWorkspacePromise = null;
    }
  }

  async ensureReviewRouteData(): Promise<{ decisions: Awaited<ReturnType<typeof loadDecisions>>; opinions: Awaited<ReturnType<typeof loadOpinions>>; materials: Awaited<ReturnType<typeof loadThoughtMaterials>>; proposals: Awaited<ReturnType<typeof loadProposals>> }> {
    if (this.reviewRouteData && !this.reviewRouteDirty) return this.reviewRouteData;
    if (this.reviewRoutePromise) return this.reviewRoutePromise;
    const revision = this.reviewRouteRevision;
    let promise!: Promise<{ decisions: Awaited<ReturnType<typeof loadDecisions>>; opinions: Awaited<ReturnType<typeof loadOpinions>>; materials: Awaited<ReturnType<typeof loadThoughtMaterials>>; proposals: Awaited<ReturnType<typeof loadProposals>> }>;
    promise = (async () => {
      const [decisions, opinions, materials, proposals] = await Promise.all([
        loadDecisions(this.app, this.settings),
        loadOpinions(this.app, this.settings),
        loadThoughtMaterials(this.app, this.settings),
        loadProposals(this.app, this.settings)
      ]);
      const data = { decisions, opinions, materials, proposals };
      if (revision !== this.reviewRouteRevision) {
        if (this.reviewRoutePromise === promise) this.reviewRoutePromise = null;
        return this.ensureReviewRouteData();
      }
      this.reviewRouteData = data;
      this.reviewRouteDirty = false;
      return data;
    })();
    this.reviewRoutePromise = promise;
    try {
      return await promise;
    } finally {
      if (this.reviewRoutePromise === promise) this.reviewRoutePromise = null;
    }
  }

  async prefetchWorkspaceLevel(level: SmartWorkspaceLevel): Promise<void> {
    level = visibleWorkspaceLevel(level, this.settings.focusCollectionRewardsEnabled);
    if (level === this.workspaceLevel) return;
    try {
      if (level === "dispatch") await this.ensureJourneyDispatch();
      else if (level === "week") return; // Planner reads canonical dates when visited, not the retired Week cache.
      else if (level === "projects") await this.ensureProjectWorkspaceData();
      else if (level === "review") await Promise.all([this.ensureProjectWorkspaceData(), this.ensureReviewRouteData()]);
      else if (level === "calendar") await prefetchCalendarWorkspaceData(this);
      else if (level === "statistics") await this.ensureStatisticsData();
      else if (level === "journey") {
        const dispatch = await this.ensureJourneyDispatch();
        await this.ensureAchievementWorkspace(dispatch);
      }
    } catch (error) {
      console.debug("[Smart WorkSpace] route prefetch skipped", level, error);
    }
  }

  scheduleWorkspacePrefetch(): void {
    const hotRoutes: SmartWorkspaceLevel[] = this.workspaceLevel === "dispatch"
      ? ["week"]
      : this.workspaceLevel === "week"
        ? ["dispatch"]
        : ["dispatch", "week"];
    window.setTimeout(() => {
      hotRoutes.forEach((route) => void this.prefetchWorkspaceLevel(route));
    }, 0);
    if (this.routePrefetchTimer || this.routePrefetchIdleHandle) return;
    const run = (): void => {
      this.routePrefetchTimer = 0;
      this.routePrefetchIdleHandle = 0;
      const routes: SmartWorkspaceLevel[] = ["dispatch", "week", "calendar", "projects", "review", "statistics", "journey"];
      void (async () => {
        for (const route of routes) {
          await this.prefetchWorkspaceLevel(route);
          await new Promise<void>((resolve) => window.setTimeout(resolve, 12));
        }
      })();
    };
    const idleWindow = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number };
    if (idleWindow.requestIdleCallback) this.routePrefetchIdleHandle = idleWindow.requestIdleCallback(run, { timeout: 1200 });
    else this.routePrefetchTimer = window.setTimeout(run, 650);
  }

  statisticsDataSnapshot(): StatisticsData | null {
    const tab = this.statisticsTab === "month" ? "trend" : this.statisticsTab;
    return this.statisticsCache.snapshot(tab, this.statisticsTrendRange, this.statisticsHabitYear);
  }

  statisticsCacheStatus(): "hit" | "stale" | "miss" {
    const tab = this.statisticsTab === "month" ? "trend" : this.statisticsTab;
    return this.statisticsCache.status(tab, this.statisticsTrendRange, this.statisticsHabitYear);
  }

  ensureStatisticsData(): Promise<StatisticsData> {
    const tab = this.statisticsTab === "month" ? "trend" : this.statisticsTab;
    return this.statisticsCache.ensure(this.app, this.settings, tab, this.statisticsTrendRange, this.statisticsHabitYear);
  }

  achievementCacheStatus(): "hit" | "stale" | "miss" {
    return !this.lastAchievementWorkspace ? "miss" : this.achievementWorkspaceDirty ? "stale" : "hit";
  }

  dispatchCacheStatus(): "hit" | "stale" | "miss" {
    return !this.lastDispatchData ? "miss"
      : this.dispatchWorkspaceDirty || this.dispatchCacheDate !== todayDateOnly() ? "stale" : "hit";
  }

  needsJourneyDispatch(): boolean {
    return this.dispatchCacheStatus() !== "hit";
  }

  async ensureJourneyDispatch(): Promise<ProjectDispatchData> {
    if (this.dispatchCacheStatus() === "hit") return this.lastDispatchData!;
    if (!this.journeyDispatchPromise) {
      const requestedDate = todayDateOnly();
      this.journeyDispatchPromise = loadProjectDispatchData(this.app, this.settings).then((dispatch) => {
        this.lastDispatchData = dispatch;
        this.lastProjectWorkspaceData = { projects: dispatch.projects, projectTree: dispatch.projectTree };
        this.projectWorkspaceDirty = false;
        this.dispatchCacheDate = requestedDate;
        this.dispatchWorkspaceDirty = requestedDate !== todayDateOnly();
        return dispatch;
      }).finally(() => { this.journeyDispatchPromise = null; });
    }
    return this.journeyDispatchPromise;
  }

  cacheDispatchData(dispatch: ProjectDispatchData): void {
    this.lastDispatchData = dispatch;
    this.lastProjectWorkspaceData = { projects: dispatch.projects, projectTree: dispatch.projectTree };
    this.projectWorkspaceDirty = false;
    this.dispatchCacheDate = todayDateOnly();
    this.dispatchWorkspaceDirty = false;
    void this.persistObservedDailyGap(dispatch).catch((error) => console.error("[Smart WorkSpace] daily gap snapshot persistence failed", error));
  }

  /** Midnight is not a Vault mutation. Invalidate the date-scoped projections
   * on rollover (or when a suspended Obsidian window regains focus). */
  private async refreshLocalDayBoundary(): Promise<void> {
    const currentDay = todayDateOnly();
    if (currentDay === this.observedLocalDate) return;
    if (this.localDayRefreshPromise) return this.localDayRefreshPromise;
    this.localDayRefreshPromise = (async () => {
      // Let an in-flight load from the old date finish before invalidating it.
      if (this.journeyDispatchPromise) await this.journeyDispatchPromise.catch(() => {});
      if (!this.backgroundTasks.active) return;
      this.markWorkspaceCachesDirty(new Set(["diary", "calendar", "focus"]));
      invalidateWeekWorkspaceData(this);
      await this.refreshHomepage();
      this.observedLocalDate = currentDay;
    })();
    try {
      await this.localDayRefreshPromise;
    } catch (error) {
      // Retain the previous observed day so the next tick retries safely.
      console.error("[Smart WorkSpace] local day boundary refresh failed", error);
    } finally {
      this.localDayRefreshPromise = null;
    }
  }

  /** Native file synchronizers can update hidden machine data without a Vault
   * Markdown event. Watch immutable filenames, not file contents or mtime. */
  private async refreshSyncedDailyJournal(): Promise<void> {
    if (!this.backgroundTasks.active || this.dailyJournalCheckRunning) return;
    this.dailyJournalCheckRunning = true;
    try {
      const today = todayDateOnly();
      const dates = Array.from({ length: 14 }, (_, n) => addDateOnlyDays(today, -n))
        .filter((value): value is string => value !== null);
      const signature = [await dailyJournalRevisionToken(this.app.vault.adapter, dates),
        await machineJournalRevisionToken(this.app.vault.adapter)].join("\n--machine--\n");
      if (!this.backgroundTasks.active) return;
      const previous = this.observedDailyJournalSignature;
      this.observedDailyJournalSignature = signature;
      if (previous === null || previous === signature) return;
      this.markWorkspaceCachesDirty(new Set(["diary", "calendar", "focus", "projects", "weekly-focus", "journey", "decisions"]));
      invalidateWeekWorkspaceData(this);
      await this.refreshHomepage();
    } catch (error) {
      console.error("[Smart WorkSpace] external machine journal sync refresh failed", error);
    } finally {
      this.dailyJournalCheckRunning = false;
    }
  }

  private async persistObservedDailyGap(dispatch: ProjectDispatchData): Promise<void> {
    const date = todayDateOnly();
    const existing = await readDailySidecar(this.app, date);
    if (existing?.closeSnapshot || existing?.gapSnapshot?.finalized) return;
    if (dailyGapSnapshotEquivalent(existing?.gapSnapshot, dispatch.gap)) return;
    await updateDailySidecar(this.app, date, this.diaryPath(date), (sidecar) => {
      if (sidecar.closeSnapshot || sidecar.gapSnapshot?.finalized) return;
      sidecar.gapSnapshot = { ...dispatch.gap, finalized: false, updatedAt: new Date().toISOString() };
    });
  }

  private async finalizePreviousObservedGap(): Promise<void> {
    const today = todayDateOnly();
    const latestObservedDate = (await listDailySidecarDates(this.app)).filter((date) => date < today).at(-1);
    if (!latestObservedDate) return;
    const sidecar = await readDailySidecar(this.app, latestObservedDate);
    if (!sidecar?.gapSnapshot || sidecar.gapSnapshot.finalized || sidecar.closeSnapshot) return;
    sidecar.gapSnapshot = finalizeDailyGapSnapshot(sidecar.gapSnapshot);
    await writeDailySidecar(this.app, sidecar);
  }

  private async recordTodoDisposition(todo: TodayTodo, kind: "deferred" | "abandoned", targetDate?: string): Promise<void> {
    const sourceDate = todo.file.basename;
    if (!todo.stableId || !/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) return;
    await updateDailySidecar(this.app, sourceDate, todo.file.path, (sidecar) => {
      upsertDailyTodoDisposition(sidecar, {
        todoId: todo.stableId!,
        title: todo.text,
        important: todo.important,
        kind,
        decidedAt: new Date().toISOString(),
        ...(targetDate ? { targetDate } : {})
      });
    });
  }

  async ensureAchievementWorkspace(dispatch?: ProjectDispatchData): Promise<AchievementWorkspace> {
    if (this.lastAchievementWorkspace && !this.achievementWorkspaceDirty) return this.lastAchievementWorkspace;
    if (!this.achievementWorkspacePromise) {
      this.achievementWorkspacePromise = (async () => {
        const revision = this.achievementWorkspaceRevision;
        const seed = dispatch ?? await this.ensureJourneyDispatch();
        const workspace = await loadAchievementWorkspace(this.app, this.settings, seed);
        if (revision === this.achievementWorkspaceRevision) {
          this.lastAchievementWorkspace = workspace;
          this.achievementWorkspaceDirty = false;
        }
        return workspace;
      })().finally(() => { this.achievementWorkspacePromise = null; });
    }
    return this.achievementWorkspacePromise;
  }

  primeAchievementWorkspace(dispatch: ProjectDispatchData): void {
    void this.ensureAchievementWorkspace(dispatch).catch((error) => console.error("[Smart WorkSpace] achievement prime failed", error));
  }

  markWorkspaceCachesDirty(domains: ReadonlySet<string>): void {
    this.statisticsCache.invalidate(domains);
    if (domains.has("diary") || domains.has("projects") || domains.has("habits")) this.dispatchWorkspaceDirty = true;
    if (domains.has("projects") || domains.has("journey")) {
      this.projectWorkspaceRevision++;
      this.projectWorkspaceDirty = true;
    }
    if (domains.has("diary") || domains.has("projects") || domains.has("decisions")) {
      this.reviewRouteRevision++;
      this.reviewRouteDirty = true;
    }
    if (domains.has("diary") || domains.has("projects") || domains.has("calendar")) invalidateCalendarWorkspaceData(this);
    else if (domains.has("weekly-focus")) invalidateWeekWorkspaceData(this);
    if (["diary", "projects", "decisions", "habits", "journey", "focus"].some((domain) => domains.has(domain))) {
      this.achievementWorkspaceRevision++;
      this.achievementWorkspaceDirty = true;
    }
  }

  markPrimaryRouteShellVisible(cacheStatus: "hit" | "stale" | "miss"): void {
    if (this.primaryRouteNavigationGeneration) this.renderInstrumentation.markPrimaryRouteShellVisible(this.primaryRouteNavigationGeneration, cacheStatus);
  }

  markPrimaryRouteFresh(): void {
    if (this.primaryRouteNavigationGeneration) this.renderInstrumentation.markPrimaryRouteFresh(this.primaryRouteNavigationGeneration);
  }

  async openWeeklyFocusAddModal(preselected?: ProjectItem, weekStart = startOfDateOnlyWeek(todayDateOnly())!): Promise<void> {
    const [projects, plan] = await Promise.all([loadProjects(this.app, this.settings), loadWeeklyPlan(this.app, weekStart)]);
    new WeeklyFocusModal(this.app, {
      mode: "add", projects, selected: preselected,
      excludedProjectIds: new Set(plan.entries.map((entry) => entry.projectId)),
      activeCount: plan.entries.filter((entry) => entry.state === "active").length,
      onConfirm: async (project, outcome) => {
        await addWeeklyFocus(this.app, weekStart, project.stableId, outcome);
        await this.refreshAfterWeeklyFocusMutation();
      }
    }).open();
  }

  openWeeklyFocusEditModal(project: ProjectItem, entry: WeeklyFocusEntry, weekStart: string): void {
    new WeeklyFocusModal(this.app, {
      mode: "edit", projects: [project], selected: project, initialOutcome: entry.outcome, activeCount: 0,
      onConfirm: async (_project, outcome) => {
        await editWeeklyFocusOutcome(this.app, weekStart, entry.projectId, outcome);
        await this.refreshAfterWeeklyFocusMutation();
      }
    }).open();
  }

  openWeeklyFocusCarryModal(project: ProjectItem, entry: WeeklyFocusEntry, priorWeek: string, currentWeek: string): void {
    new WeeklyFocusModal(this.app, {
      mode: "carry", projects: [project], selected: project, initialOutcome: entry.outcome, activeCount: 0,
      onConfirm: async (_project, outcome) => {
        await carryWeeklyFocus(this.app, priorWeek, currentWeek, entry.projectId, outcome);
        this.recordInteractionTrace({ event: "weekly-carry", surface: "workspace:calendar", category: "execution", action: "carry", target: "project", result: "success" });
        await this.refreshAfterWeeklyFocusMutation();
      }
    }).open();
  }

  openWeeklyCarryResolver(items: WeeklyCarryItem[], priorWeek: string, currentWeek: string): void {
    new WeeklyCarryModal(
      this.app,
      items,
      (item) => { if (item.project) this.openWeeklyFocusCarryModal(item.project, item.entry, priorWeek, currentWeek); },
      async (item) => this.setWeeklyFocusState(priorWeek, item.entry.projectId, "dropped")
    ).open();
  }

  openWeeklyNoteModal(weekStart: string, initialValue: string): void {
    new WeeklyNoteModal(this.app, initialValue, async (value) => {
      await saveWeeklyNote(this.app, weekStart, value);
      await this.refreshAfterWeeklyFocusMutation();
    }).open();
  }

  async setWeeklyFocusState(weekStart: string, projectId: string, state: "done" | "dropped" | "active"): Promise<void> {
    if (state === "active") await reactivateWeeklyFocus(this.app, weekStart, projectId);
    else await settleWeeklyFocus(this.app, weekStart, projectId, state);
    this.recordInteractionTrace({ event: "weekly-state", surface: "workspace:calendar", category: "execution", action: state, target: "project", result: "success" });
    await this.refreshAfterWeeklyFocusMutation();
  }

  private async refreshAfterWeeklyFocusMutation(): Promise<void> {
    this.markWorkspaceCachesDirty(new Set(["weekly-focus"]));
    await this.refreshHomepage();
  }

  async setCalendarView(view: CalendarView): Promise<void> {
    if (this.calendarView === view) return;
    this.calendarSelectionSequence++;
    this.pushNavigationSnapshot();
    this.calendarView = view;
    if (view !== "month") { this.calendarDayInspectorOpen = false; this.calendarDayInspectorPinned = false; }
    this.calendarAnchorDate = this.calendarSelectedDate;
    await this.refreshCalendarView();
  }

  /** Explicit date navigation used by Week-derived constraints and load cells. */
  async openCalendarMonthDetail(date: string): Promise<void> {
    this.calendarSelectionSequence++;
    this.calendarDayInspectorSection = "items";
    this.calendarFilter = "all";
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    this.calendarSelectedDate = date;
    this.calendarAnchorDate = date;
    this.calendarMonthPresentation = "overview";
    this.calendarDayInspectorOpen = true;
    if (this.workspaceLevel !== "calendar") {
      this.calendarView = "month";
      await this.setWorkspaceLevel("calendar");
      return;
    }
    if (this.calendarView !== "month") {
      await this.setCalendarView("month");
    } else {
      await this.refreshCalendarView();
    }
    await this.selectCalendarDate(date);
  }

  async openCalendarMonthOverview(date: string): Promise<void> {
    this.calendarDayInspectorOpen = false;
    this.calendarSelectionSequence++;
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    this.calendarSelectedDate = date;
    this.calendarAnchorDate = date;
    if (this.calendarView !== "month") {
      this.calendarMonthPresentation = "overview";
      await this.setCalendarView("month");
    } else if (this.calendarMonthPresentation !== "overview") {
      await this.setCalendarMonthPresentation("overview");
    } else await this.refreshCalendarView();
  }

  openCalendarPeriodPicker(): void {
    new CalendarPeriodModal(this.app, this.calendarAnchorDate, async (year, month) => this.setCalendarPeriodMonth(year, month)).open();
  }

  async setCalendarPeriodMonth(year: number, month: number): Promise<void> {
    this.calendarSelectionSequence++;
    this.calendarAnchorDate = calendarAnchorForMonth(this.calendarAnchorDate, year, month);
    this.calendarSelectedDate = calendarAnchorForMonth(this.calendarSelectedDate, year, month);
    await this.navigateCalendarWeek(calendarMonthNavigationWeek(this.calendarSelectedDate));
  }

  /** Compatibility for old callers; Month itself always remains Overview. */
  async setCalendarMonthPresentation(presentation: CalendarMonthPresentation): Promise<void> {
    this.calendarMonthPresentation = "overview";
    this.calendarDayInspectorOpen = presentation === "agenda";
    if (this.calendarView !== "month") await this.setCalendarView("month");
    const sequence = ++this.calendarSelectionSequence;
    await Promise.all(Array.from(this.connectedRoots()).map(root => refreshCalendarSelection(this, root, { calendarSelectionSequence: sequence })));
  }

  async setCalendarMonthKeyEvents(visible: boolean): Promise<void> {
    if (this.settings.calendarMonthShowKeyEvents === visible) return;
    this.settings.calendarMonthShowKeyEvents = visible;
    await this.saveSettings();
    await this.refreshCalendarView();
  }

  async setCalendarMonthPastEvents(visible: boolean): Promise<void> {
    if (this.settings.calendarMonthShowPastEvents === visible) return;
    this.settings.calendarMonthShowPastEvents = visible;
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    if (this.calendarView === "month" && this.calendarMonthPresentation === "overview") {
      active.forEach((root) => patchCalendarMonthPastEvents(this, root));
    }
    await this.saveSettings();
    active.forEach((root) => root.querySelector<HTMLElement>(".sws-calendar-workspace") && updateCalendarToolbar(this, root.querySelector<HTMLElement>(".sws-calendar-workspace")!));
    if (this.calendarView === "month" && this.calendarDayInspectorOpen) {
      this.calendarSelectionSequence++;
      await Promise.all(active.map((root) => refreshCalendarSelection(this, root)));
    }
  }

  async setCalendarMonthCompletedPastEvents(visible: boolean): Promise<void> {
    if (this.settings.calendarMonthShowCompletedPastEvents === visible) return;
    this.settings.calendarMonthShowCompletedPastEvents = visible;
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    await this.saveSettings();
    active.forEach((root) => {
      patchCalendarMonthCompletedPastEvents(this, root);
      const calendar = root.querySelector<HTMLElement>(".sws-calendar-workspace");
      if (calendar) updateCalendarToolbar(this, calendar);
    });
  }


  async setCalendarProjectDeadlinesEnabled(enabled: boolean): Promise<void> {
    if (this.settings.calendarProjectDeadlinesEnabled === enabled) return;
    this.settings.calendarProjectDeadlinesEnabled = enabled;
    await this.saveSettings();
    await this.refreshCalendarView();
  }

  async setCalendarProjectDeadlineSelection(ids: string[]): Promise<void> {
    const next = Array.from(new Set(ids.map((id) => String(id).trim()).filter(Boolean)));
    const current = this.settings.calendarProjectDeadlineIds ?? [];
    if (current.length === next.length && current.every((id, index) => id === next[index])) return;
    this.settings.calendarProjectDeadlineIds = next;
    if (next.length && !this.settings.calendarProjectDeadlinesEnabled) this.settings.calendarProjectDeadlinesEnabled = true;
    await this.saveSettings();
    await this.refreshCalendarView();
  }

  async selectCalendarDate(date: string): Promise<void> {
    if (this.calendarSelectedDate === date && this.calendarDayInspectorOpen) return;
    if (!this.calendarDayInspectorOpen) {
      this.calendarDayInspectorSection = "items";
      this.calendarFilter = "all";
    }
    this.calendarDayInspectorOpen = true;
    const calendarSelectionSequence = ++this.calendarSelectionSequence;
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    this.calendarSelectedDate = date;
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    await Promise.all(active.map((root) => refreshCalendarSelection(this, root, { calendarSelectionSequence })));
  }

  private async navigateCalendarWeek(date: string): Promise<void> {
    let needsRefresh = false;
    for (const root of this.connectedRoots()) {
      if (!this.isRootActive(root)) { this.lazyRootRefresh.markFull(root); continue; }
      if (!scrollCalendarToDate(this, root, date)) needsRefresh = true;
    }
    if (needsRefresh) await this.refreshCalendarView();
  }

  async shiftCalendarPeriod(delta: number): Promise<void> {
    this.calendarSelectionSequence++;
    this.calendarAnchorDate = addDateOnlyDays(this.calendarAnchorDate, delta * 7) ?? this.calendarAnchorDate;
    await this.navigateCalendarWeek(this.calendarAnchorDate);
  }

  async resetCalendarToToday(): Promise<void> {
    this.calendarSelectionSequence++;
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    this.calendarSelectedDate = todayDateOnly();
    this.calendarAnchorDate = this.calendarSelectedDate;
    await this.navigateCalendarWeek(this.calendarSelectedDate);
  }

  async setCalendarFilter(filter: CalendarFilter): Promise<void> {
    if (this.calendarFilter === filter) return;
    this.calendarFilter = filter;
    await this.refreshCalendarMutationView();
  }

  async setCalendarListSection(section: CalendarListSection): Promise<void> {
    if (this.calendarListSection === section) return;
    this.calendarListSection = section;
    await this.refreshCalendarView();
  }

  /** Date writes may originate from Planner or Today; never redraw them via the Calendar fallback. */
  private async refreshDateTaskSurface(options: TodoRefreshOptions = {}): Promise<boolean> {
    if (this.workspaceLevel === "dispatch") {
      await this.refreshHomepageModules(["today-todos"], options);
      return true;
    }
    if (this.workspaceLevel !== "week") return false;
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    await Promise.all(active.map(async (root) => {
      const planner = root.querySelector<HTMLElement>(".sws-planning-workspace");
      if (planner) await refreshPlanningWorkspace(planner);
      else await renderHomepage(this, root);
    }));
    return true;
  }

  async refreshCalendarView(options: TodoRefreshOptions = {}): Promise<void> {
    if (await this.refreshDateTaskSurface(options)) return;
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    await Promise.all(active.map((root) => refreshCalendarWorkspace(this, root, options)));
  }

  private async refreshCalendarMutationView(options: TodoRefreshOptions = {}): Promise<void> {
    if (await this.refreshDateTaskSurface(options)) return;
    if (this.calendarView !== "month") {
      await this.refreshCalendarView(options);
      return;
    }
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    this.calendarSelectionSequence++;
    await Promise.all(active.map((root) => refreshCalendarDayData(this, root)));
  }

  async openCalendarDiary(date: string): Promise<void> {
    const file = await ensureDiaryForDate(this.app, this.settings, date);
    calendarIndexFor(this.app).invalidate(file.path, this.settings);
    await this.openFile(file);
  }

  async setCalendarDayState(date: string, state: "normal" | "leave"): Promise<void> {
    const file = await ensureDiaryForDate(this.app, this.settings, date);
    this.beginManagedWrite(file.path);
    await this.app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
      assertFrontmatter(frontmatter);
      frontmatter["日状态"] = state === "leave" ? "请假" : "正常";
      if (state === "normal") frontmatter["请假说明"] = "";
      else if (frontmatter["请假说明"] === undefined) frontmatter["请假说明"] = "";
    });
    calendarIndexFor(this.app).invalidate(file.path, this.settings);
    diaryIndexFor(this.app).invalidate(file.path);
    this.markWorkspaceCachesDirty(new Set(["diary", "calendar"]));
    await this.refreshCalendarView();
  }

  async addCalendarTodo(date: string, title: string): Promise<void> {
    const path = diaryPathForDate(this.settings, date);
    if (await this.isPathClosed(path)) return;
    this.beginManagedWrite(path);
    await appendCalendarTodo(this.app, this.settings, { kind: "date", date }, title);
    this.invalidateCalendarData(path);
    await this.refreshCalendarMutationView();
  }

  /** Today quick-add: one original Owner write; caller patches the Today projection.
   * Unlike addCalendarTodo, this deliberately avoids a second heavyweight surface refresh.
   */
  async addTodayQuickTodo(date: string, title: string, interactionId?: number): Promise<TodayTodo | null> {
    const value = title.trim();
    if (!value || value.length > 500) throw new Error("任务名称需要 1–500 个字符。");
    const path = diaryPathForDate(this.settings, date);
    if (await this.isPathClosed(path)) return null;
    this.beginManagedWrite(path);
    this.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-start");
    try {
      const created = await appendCalendarTodo(this.app, this.settings, { kind: "date", date }, value);
      if (!created?.stableId) throw new Error("未确认新增任务的稳定 ID。");
      this.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-end");
      this.invalidateCalendarData(path);
      return created;
    } catch (error) {
      this.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-end");
      throw error;
    }
  }
  /** Dated quick-add shared by Planner and Today; the caller reconciles its own view. */
  async addCalendarQuickTodo(date: string, title: string, interactionId?: number): Promise<TodayTodo | null> {
    return this.addTodayQuickTodo(date, title, interactionId);
  }

  openCalendarQuickTodo(date: string): void {
    new TodoInputModal(this.app, async (title) => this.addCalendarTodo(date, title), `为 ${date} 安排待办`).open();
  }

  isCalendarCorrectionActive(date: string): boolean {
    return this.workspaceLevel === "calendar" && this.calendarCorrectionDate === date;
  }

  isCalendarStreakGraceActive(date: string): boolean {
    return this.workspaceLevel === "calendar"
      && this.calendarSelectedDate === date
      && this.calendarStreakGraceDate === date
      && addDateOnlyDays(todayDateOnly(), -1) === date;
  }

  requestCalendarHistoryCorrection(date: string): void {
    new ConfirmActionModal(
      this.app,
      "修正历史",
      "只在当前日历日期与本次会话中开放标题、描述、子待办文字/顺序和队列顺序。完成、数量、要事及收卷结果继续锁定。",
      "进入修正",
      async () => {
        this.calendarCorrectionDate = date;
        await this.refreshCalendarMutationView();
      }
    ).open();
  }

  async finishCalendarStreakGrace(date: string): Promise<void> {
    if (!this.isCalendarStreakGraceActive(date)) {
      new Notice("昨日补录宽限期已结束或当前日期已变化。");
      return;
    }
    await this.closeDay(date, null, null, "grace");
    this.calendarStreakGraceDate = null;
    await this.refreshCalendarMutationView();
  }

  async addInboxTodo(title: string): Promise<void> {
    await this.addInboxQuickTodo(title);
    await this.refreshCalendarView();
  }

  /** Inbox quick-add persists through the Inbox Markdown Owner; the list surface reconciles locally. */
  async addInboxQuickTodo(title: string, interactionId?: number): Promise<TodayTodo | null> {
    const value = title.trim();
    if (!value || value.length > 500) throw new Error("任务名称需要 1–500 个字符。");
    const path = normalizePath(this.settings.calendarInboxPath || "Smart WorkSpace/待办箱.md");
    this.beginManagedWrite(path);
    this.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-start");
    try {
      const created = await appendCalendarTodo(this.app, this.settings, { kind: "inbox" }, value);
      if (!created?.stableId) throw new Error("未确认新增待办箱任务的稳定 ID。");
      this.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-end");
      this.invalidateCalendarData(path);
      return created;
    } catch (error) {
      this.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-end");
      throw error;
    }
  }

  async setCalendarTodoCompleted(todo: TodayTodo, completed: boolean, options: { allowClosedDate?: boolean } = {}): Promise<void> {
    if (!options.allowClosedDate && !this.isCalendarStreakGraceActive(todo.file.basename) && await this.isTodoLocked(todo)) return;
    if (!projectQuantityPresentation(todo).parentCompletionEditable) return;
    this.beginManagedWrite(todo.file.path);
    await setCalendarTodoCompletion(this.app, this.settings, todo, completed);
    this.recordInteractionTrace({ event: "todo-toggle", surface: "workspace:calendar", category: "execution", action: completed ? "complete" : "reopen", target: "todo", result: "success" });
    this.invalidateCalendarData(todo.file.path);
    await this.refreshCalendarMutationView({ motion: "surface" });
  }

  async completeHistoricalCalendarTodo(todo: TodayTodo, sourceDate: string): Promise<boolean> {
    if (todo.completed || sourceDate >= todayDateOnly()) return false;
    if (!projectQuantityPresentation(todo).parentCompletionEditable) {
      new Notice("该待办的完成状态由子项或来源管理，请从对应来源处理。");
      return false;
    }
    await this.setCalendarTodoCompleted(todo, true, { allowClosedDate: true });
    new Notice("已补做完成；原日期的收卷与 Streak 快照保持不变。");
    return true;
  }

  async deferHistoricalCalendarTodo(todo: TodayTodo, sourceDate: string, date: string): Promise<boolean> {
    const today = todayDateOnly();
    if (todo.completed || sourceDate >= today) return false;
    if (date < today) {
      new Notice("延期日期不能早于今天。");
      return false;
    }
    const targetPath = diaryPathForDate(this.settings, date);
    if (await this.isPathClosed(targetPath)) return false;
    this.beginManagedWrite(todo.file.path, targetPath);
    try {
      await transferCalendarTodo(this.app, this.settings, todo, { kind: "date", date }, "move", { allowLockedMove: true });
      await this.recordTodoDisposition(todo, "deferred", date);
      this.invalidateCalendarData(todo.file.path);
      this.invalidateCalendarData(targetPath);
      new Notice(`待办已延期至 ${date}；原日期收卷快照保持不变。`);
      await this.refreshCalendarMutationView();
      return true;
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 5000);
      return false;
    }
  }

  promptHistoricalCalendarDefer(todo: TodayTodo, sourceDate: string): void {
    new DateInputModal(this.app, "延期到指定日期", todayDateOnly(), async (date) => {
      await this.deferHistoricalCalendarTodo(todo, sourceDate, date);
    }).open();
  }

  async abandonHistoricalCalendarTodo(todo: TodayTodo, sourceDate: string): Promise<boolean> {
    if (todo.completed || sourceDate >= todayDateOnly()) return false;
    if (todo.source !== "ordinary") {
      new Notice("该事项由模板或其他来源管理，不能直接记为不做；请打开来源处理。");
      return false;
    }
    this.beginManagedWrite(todo.file.path);
    await this.recordTodoDisposition(todo, "abandoned");
    await deleteTodayTodo(this.app, this.settings, todo);
    this.invalidateCalendarData(todo.file.path);
    await this.refreshCalendarMutationView();
    new Notice("已记为不做；原日期的缺口事实仍保留。 ");
    return true;
  }

  async setCalendarTodoQuantity(todo: TodayTodo, current: number): Promise<void> {
    if (!todo.quantity || !quantityEditorOwnedBy(todo) || todo.file.path === normalizePath(this.settings.calendarInboxPath)) return;
    if (!this.isCalendarStreakGraceActive(todo.file.basename) && await this.isTodoLocked(todo)) return;
    this.beginManagedWrite(todo.file.path);
    await setTodayTodoQuantity(this.app, this.settings, todo.file, {
      id: todo.stableId,
      filePath: todo.file.path,
      taskText: todo.text,
      depth: 0,
      lineHint: todo.line
    }, Math.max(0, current), todo.quantity.total);
    this.invalidateCalendarData(todo.file.path);
    await this.refreshCalendarMutationView({ motion: "surface" });
  }

  async setCalendarSubTodoQuantity(owner: TodayTodo, child: TodaySubTodo, current: number): Promise<void> {
    if (!child.quantity || !quantityEditorOwnedBy(owner, child)) return;
    if (!this.isCalendarStreakGraceActive(owner.file.basename) && await this.isTodoLocked(owner)) return;
    this.beginManagedWrite(owner.file.path);
    await setTodayTodoQuantity(this.app, this.settings, owner.file, {
      id: child.stableId,
      filePath: owner.file.path,
      taskText: child.text,
      depth: child.depth,
      parentText: owner.text,
      lineHint: child.line
    }, Math.max(0, current), child.quantity.total);
    this.invalidateCalendarData(owner.file.path);
    await this.refreshCalendarMutationView({ motion: "surface" });
  }

  async deleteCalendarTodo(todo: TodayTodo): Promise<void> {
    if (await this.isTodoLocked(todo)) return;
    if (todo.source !== "ordinary") {
      new Notice("该任务由其他业务来源管理，不能在日历中直接删除。");
      return;
    }
    this.beginManagedWrite(todo.file.path);
    await deleteCalendarTodoFromSource(this.app, this.settings, todo);
    forgetRecentlyConfirmedTodayTodo(this, todo);
    this.invalidateCalendarData(todo.file.path);
    await this.refreshCalendarMutationView();
  }

  async transferCalendarTodo(todo: TodayTodo, destination: CalendarDestination, mode: "move" | "copy"): Promise<void> {
    if (mode === "move" && await this.isTodoLocked(todo)) return;
    const targetPath = destination.kind === "date" ? diaryPathForDate(this.settings, destination.date) : this.settings.calendarInboxPath;
    if (destination.kind === "date" && await this.isPathClosed(targetPath)) return;
    this.beginManagedWrite(todo.file.path, targetPath);
    try {
      await transferCalendarTodo(this.app, this.settings, todo, destination, mode);
      if (mode === "move") forgetRecentlyConfirmedTodayTodo(this, todo);
      if (mode === "move" && destination.kind === "date" && destination.date !== todo.file.basename) {
        await this.recordTodoDisposition(todo, "deferred", destination.date);
      }
      this.invalidateCalendarData(todo.file.path);
      this.invalidateCalendarData(targetPath);
      new Notice(mode === "move" ? "待办已移动。" : "待办副本已创建。");
      await this.refreshCalendarMutationView();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 5000);
    }
  }

  async transferTodayCalendarTodos(targetDate: string, mode: "move" | "copy-important"): Promise<void> {
    const today = todayDateOnly();
    if (targetDate === today) return;
    const sourcePath = diaryPathForDate(this.settings, today);
    const targetPath = diaryPathForDate(this.settings, targetDate);
    const todos = await loadTodosForDate(this.app, this.settings, today);
    const sourceLocked = Boolean((await calendarIndexFor(this.app).snapshot(this.settings)).get(today)?.hasLockedOutcome);
    const candidates = todos.filter((todo) => !todo.completed && (mode === "move" || todo.important));
    const eligible = candidates.filter((todo) => {
      const policy = calendarMovePolicy(todo.source, sourceLocked);
      return mode === "move" ? policy.movable : policy.copyable;
    });
    const skipped = candidates.length - eligible.length;
    if (!eligible.length) {
      new Notice(skipped ? "受管理任务不能执行此日期操作。" : "没有可处理的任务。");
      return;
    }
    this.beginManagedWrite(sourcePath, targetPath);
    for (const todo of eligible) {
      await transferCalendarTodo(this.app, this.settings, todo, { kind: "date", date: targetDate }, mode === "move" ? "move" : "copy");
      if (mode === "move") await this.recordTodoDisposition(todo, "deferred", targetDate);
    }
    this.invalidateCalendarData(sourcePath);
    this.invalidateCalendarData(targetPath);
    new Notice(`${mode === "move" ? "已移动" : "已复制"}${eligible.length}项。${skipped ? ` ${skipped}项受管理任务已跳过。` : ""}`);
    await this.refreshCalendarMutationView();
  }

  promptCalendarTransfer(todo: TodayTodo, mode: "move" | "copy"): void {
    new DateInputModal(this.app, mode === "move" ? "移动到指定日期" : "复制到指定日期", this.calendarSelectedDate, async (date) => {
      await this.transferCalendarTodo(todo, { kind: "date", date }, mode);
    }).open();
  }

  private invalidateCalendarData(path: string): void {
    diaryIndexFor(this.app).invalidate(path);
    calendarIndexFor(this.app).invalidate(path, this.settings);
    todoReminderIndexFor(this.app).invalidate(path);
    markdownCacheFor(this.app).invalidate(path);
  }

  async setStatisticsTab(tab: StatisticsTab): Promise<void> {
    const normalized = tab === "month" ? "trend" : tab;
    if (this.statisticsTab === normalized) return;
    this.pushNavigationSnapshot();
    this.statisticsTab = normalized;
    await this.refreshStatisticsView();
  }

  async setStatisticsTrendRange(range: StatisticsTrendRange): Promise<void> {
    if (this.statisticsTrendRange === range) return;
    this.pushNavigationSnapshot();
    this.statisticsTrendRange = range;
    await this.refreshStatisticsView();
  }

  async shiftStatisticsMonth(delta: number): Promise<void> {
    const next = shiftCalendarMonth(this.statisticsMonthAnchor, delta);
    if (next === this.statisticsMonthAnchor) return;
    this.statisticsMonthAnchor = next.slice(0, 7) + "-01";
    await this.refreshStatisticsView();
  }

  async resetStatisticsMonth(): Promise<void> {
    const current = `${formatDate(new Date()).slice(0, 7)}-01`;
    if (this.statisticsMonthAnchor === current) return;
    this.statisticsMonthAnchor = current;
    await this.refreshStatisticsView();
  }

  async shiftStatisticsHabitYear(delta: number): Promise<void> {
    const current = new Date().getFullYear();
    const next = shiftHabitYear(this.statisticsHabitYear, delta, current);
    if (next === this.statisticsHabitYear) return;
    this.statisticsHabitYear = next;
    await this.refreshStatisticsView();
  }

  async refreshStatisticsView(): Promise<void> {
    const requestSequence = ++this.statisticsRequestSequence;
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    await Promise.all(active.map((root) => refreshStatisticsWorkspace(this, root, requestSequence)));
  }

  async refreshReviewView(): Promise<void> {
    const active: HTMLElement[] = [];
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) active.push(root);
      else this.lazyRootRefresh.markFull(root);
    }
    await Promise.all(active.map((root) => refreshReviewWorkspace(this, root)));
  }

  async setStatisticsHabit(id: string): Promise<void> {
    if (this.statisticsHabitId === id) return;
    this.statisticsHabitId = id;
    await this.refreshStatisticsView();
  }

  async openJourney(tab: JourneyTab = "achievements"): Promise<void> {
    const same = this.workspaceLevel === "journey" && this.journeyTab === tab;
    if (same) return;
    this.pushNavigationSnapshot();
    this.homepageRequestSequence++;
    this.workspaceLevel = "journey";
    this.interactionTrace?.transitionSurface("workspace:journey", "navigation");
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    this.journeyTab = tab;

    this.dossierTarget = null;
    this.primaryRouteNavigationGeneration = this.renderInstrumentation.beginPrimaryRoute("journey");
    await this.refreshHomepage();
  }

  async setJourneyTab(tab: JourneyTab): Promise<void> {
    if (this.journeyTab === tab) return;
    this.pushNavigationSnapshot();
    this.journeyTab = tab;

    this.patchJourneyViewState();
  }

  async setJourneyAchievementStatusFilter(filter: AchievementStatusFilter): Promise<void> {
    if (this.journeyAchievementStatusFilter === filter) return;
    this.journeyAchievementStatusFilter = filter;
    this.patchJourneyViewState();
  }

  async setJourneyAchievementCategoryFilter(filter: AchievementBrowseCategory | "all"): Promise<void> {
    if (this.journeyAchievementCategoryFilter === filter) return;
    this.journeyAchievementCategoryFilter = filter;
    this.patchJourneyViewState();
  }

  async setJourneyTimelineFilter(filter: JourneyEventType | "all"): Promise<void> {
    if (this.journeyTimelineFilter === filter) return;
    this.journeyTimelineFilter = filter;
    this.patchJourneyViewState();
  }

  private patchJourneyViewState(): void { void this.refreshHomepage(); }

  confirmProjectCompletion(project: ProjectItem): void {
    if (project.completed || project.abolished) return;
    if (!project.completionEligible) {
      new Notice("项目尚有未满足的必需指标、结项清单或有效子项目。", 6000);
      return;
    }
    new ProjectCloseModal(
      this.app,
      project.name,
      async () => {
        this.beginManagedWrite(project.file.path, this.settings.journeyFilePath, project.sidecar.migration.backupPath);
        const fresh = (await loadProjectDispatchData(this.app, this.settings)).projects.find((item) => item.file.path === project.file.path);
        if (!fresh) throw new Error("项目来源已移动或删除，请重新打开。");
        await closeProject(this.app, this.settings, fresh);
        new Notice(`${project.name} 已结项。`);
        await this.refreshHomepage();
        window.setTimeout(() => {
          void (async () => {
            const dispatch = await this.ensureJourneyDispatch();
            await this.syncAchievementUnlocks(dispatch);
          })().catch((error) => {
            console.error("[Smart WorkSpace] failed to publish project completion achievement", error);
            new Notice("项目已结项，但成就通知同步失败；下次启动会自动重试。", 6000);
          });
        }, 0);
      }
    ).open();
  }

  async saveProjectProgressPlan(project: ProjectItem, plan: import('./data/project-storage').ProjectProgressPlan): Promise<void> {
    await saveProjectProgressPlan(this.app, project, plan);
  }

  async closeIsolatedProject(project: ProjectItem, evaluate: (fresh: ProjectItem, at: string) => Promise<import("./todo/project-metric-phase1").ProjectEvaluationSnapshot>): Promise<ProjectItem> {
    if (!this.focusBridgeOnly) throw new Error("此结项入口仅供隔离测试工作台使用。");
    return closeVerifiedProject(this.app, this.settings, project, evaluate);
  }

  /** Today project actions are references; resolve their current project before navigation. */
  async openTodayProjectActionDossier(projectId: string): Promise<void> {
    try {
      const project = (await this.ensureProjectWorkspaceData()).projects.find((item) => item.stableId === projectId);
      if (!project) {
        new Notice("所属项目已不存在或暂时无法找到。");
        return;
      }
      await this.openDossier("项目", project.file, undefined, "总览");
    } catch (error) {
      console.error("[Smart WorkSpace] failed to navigate from Today to project", error);
      new Notice("项目详情打开失败，请重试。");
    }
  }

  async openDossier(kind: string, file: TFile, breadcrumbs?: string[], tab?: string): Promise<void> {
    if (kind === "日记") {
      await this.openFile(file);
      return;
    }
    const nextKey = `dossiers:${kind}:${file.path}`;
    if (this.navigationKey(this.captureNavigation()) !== nextKey) this.pushNavigationSnapshot();
    const target = { kind, file, breadcrumbs: breadcrumbs ?? [file.basename] };
    if (tab) this.dossierTabs.set(file.path, tab);
    this.homepageRequestSequence++;
    this.dossierTarget = target;
    this.recentDossiers = [target, ...this.recentDossiers.filter((item) => item.file.path !== file.path)]
      .slice(0, this.settings.recentDossierLimit);
    this.workspaceLevel = "dossiers";
    this.interactionTrace?.transitionSurface(`dossier:${dossierTraceTab(tab ?? this.getDossierTab(file, "总览"))}`, "navigation");
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    await this.refreshHomepage();
  }

  async listProjectThoughts(projectId: string) {
    if (!this.thoughtDesktop) return [];
    await this.thoughtDesktop.initialize();
    return this.thoughtDesktop.workspace.projectThoughts(projectId);
  }

  getThoughtMetadataConflictCount(): number {
    return this.thoughtDesktop?.workspace.library?.conflictCount ?? 0;
  }

  async listUnlinkedThoughts(projectId: string) {
    if (!this.thoughtDesktop) return [];
    await this.thoughtDesktop.initialize();
    return this.thoughtDesktop.workspace.list().filter((record) => record.projectId !== projectId);
  }

  async linkExistingThought(id: string, projectId: string, projectName: string): Promise<void> {
    if (!this.thoughtDesktop) return;
    await this.thoughtDesktop.workspace.assignProject(id, projectId, projectName);
    await this.refreshHomepage();
  }

  async createProjectThought(projectId: string, projectName: string, title: string): Promise<void> {
    if (!this.thoughtDesktop) { new Notice("当前平台暂不支持独立思论编辑器。"); return; }
    await this.thoughtDesktop.initialize();
    const id = await this.thoughtDesktop.workspace.create(formatDate(new Date()), title, projectId, projectName);
    await this.openProjectThought(id);
    await this.refreshHomepage();
  }

  /** Open the native Thought editor, with an explicit Obsidian-file fallback.
   * A failed native window must never leave a project Thought button inert. */
  async openProjectThought(id: string, pathHint = ""): Promise<void> {
    const record = this.thoughtDesktop?.workspace.list().find((item) => item.thoughtId === id);
    const path = record?.path || pathHint;
    if (this.thoughtDesktop) {
      try {
        await this.thoughtDesktop.open(id);
        return;
      } catch (error) {
        console.error("[Smart WorkSpace] project Thought native editor failed", error);
        if (!path) {
          new Notice(`思论窗口打开失败：${error instanceof Error ? error.message : String(error)}`, 7000);
          return;
        }
        new Notice("独立思论窗口打开失败，已改用 Obsidian 编辑器。", 5000);
      }
    } else if (!path) {
      new Notice("思论窗口不可用，且未能定位思论文件。", 7000);
      return;
    }
    await this.openFile(path);
  }

  async unlinkProjectThought(id: string): Promise<void> {
    if (!this.thoughtDesktop) return;
    await this.thoughtDesktop.workspace.assignProject(id, null);
    await this.refreshHomepage();
  }

  async navigateBack(): Promise<void> {
    const previous = this.navigationHistory.pop();
    if (!previous) return;
    this.navigationForward.push(this.captureNavigation());
    await this.restoreNavigation(previous);
  }

  async navigateForward(): Promise<void> {
    const next = this.navigationForward.pop();
    if (!next) return;
    this.navigationHistory.push(this.captureNavigation());
    await this.restoreNavigation(next);
  }

  canNavigateBack(): boolean {
    return this.navigationHistory.length > 0;
  }

  canNavigateForward(): boolean {
    return this.navigationForward.length > 0;
  }

  getRecentDossiers(): readonly DossierTarget[] {
    return this.recentDossiers;
  }

  getDossierTab(file: TFile, fallback: string): string {
    return this.dossierTabs.get(file.path) ?? fallback;
  }

  async setDossierTab(file: TFile, tab: string): Promise<void> {
    this.dossierTabs.set(file.path, tab);
    const traceTab = dossierTraceTab(tab);
    this.interactionTrace?.transitionSurface(`dossier:${traceTab}`, "navigation");
    this.recordInteractionTrace({ event: "dossier-tab", surface: `dossier:${traceTab}`, category: "navigation", action: traceTab, result: "success" });
    await this.patchDossierViewState(file);
  }

  getDossierMetricSelection(file: TFile, fallback: string): string {
    return this.dossierMetricSelection.get(file.path) ?? fallback;
  }

  async setDossierMetricSelection(file: TFile, metricId: string): Promise<void> {
    this.dossierMetricSelection.set(file.path, metricId);
    this.dossierMetricRecordsExpanded.delete(file.path);
    this.patchProjectDataPanels(file);
  }

  async openDossierMetricData(file: TFile, metricId: string, breadcrumbs?: string[]): Promise<void> {
    this.dossierMetricSelection.set(file.path, metricId);
    this.dossierMetricRecordsExpanded.delete(file.path);
    this.dossierTabs.set(file.path, "数据");
    this.interactionTrace?.transitionSurface("dossier:data", "navigation");
    if (this.workspaceLevel === "dossiers" && this.dossierTarget?.file.path === file.path) {
      this.patchProjectDataPanels(file);
      return;
    }
    await this.openDossier("项目", file, breadcrumbs, "数据");
  }

  getDossierMetricRange(file: TFile): MetricSeriesRange {
    return this.dossierMetricRanges.get(file.path) ?? 30;
  }

  async setDossierMetricRange(file: TFile, range: MetricSeriesRange): Promise<void> {
    this.dossierMetricRanges.set(file.path, range);
    this.dossierMetricRecordsExpanded.delete(file.path);
    this.patchProjectDataPanels(file);
  }

  isDossierMetricRecordsExpanded(file: TFile): boolean {
    return this.dossierMetricRecordsExpanded.has(file.path);
  }

  async setDossierMetricRecordsExpanded(file: TFile, expanded: boolean): Promise<void> {
    if (expanded) this.dossierMetricRecordsExpanded.add(file.path);
    else this.dossierMetricRecordsExpanded.delete(file.path);
    this.patchProjectDataPanels(file);
  }

  async setDossierSidebarExpanded(value: boolean): Promise<void> {
    this.dossierSidebarExpanded = value;
    this.settings.dossierSidebarExpanded = value;
    void this.saveSettings();
    const file = this.dossierTarget?.file;
    if (file) await this.patchDossierViewState(file);
  }

  async setProjectDataSidebarExpanded(value: boolean): Promise<void> {
    this.projectDataSidebarExpanded = value;
    this.settings.projectDataSidebarExpanded = value;
    this.connectedRoots().forEach((root) => {
      const file = this.dossierTarget?.file;
      if (file) patchProjectDataPanel(this, root, file);
    });
    void this.saveSettings();
  }

  private patchProjectDataPanels(file: TFile): void {
    this.connectedRoots().forEach((root) => { patchProjectDataPanel(this, root, file); });
  }

  private async patchDossierViewState(file: TFile): Promise<void> {
    const data = this.lastDossierData;
    if (!data || this.dossierTarget?.file.path !== file.path) { await this.refreshHomepage(); return; }
    let patched = false;
    for (const root of this.connectedRoots()) {
      if (this.isRootActive(root)) patched = await patchDossierWorkspace(this, root, data) || patched;
      else this.lazyRootRefresh.markFull(root);
    }
    if (!patched) await this.refreshHomepage();
  }

  setProjectGridColumns(auto: boolean, value: 2 | 3 | 4 | 5 | 6): void {
    if (![2, 3, 4, 5, 6].includes(value)) return;
    this.settings.projectGridAutoColumns = auto;
    this.settings.projectGridDensity = value;
    void this.saveSettings();
  }

  setProjectGridDensity(value: 2 | 3 | 4 | 5 | 6): void { this.setProjectGridColumns(false, value); }

  isThoughtExpanded(key: string): boolean {
    return this.thoughtExpansion.get(key) ?? this.settings.thoughtTitlesExpanded;
  }

  setThoughtExpanded(key: string, value: boolean): void {
    this.thoughtExpansion.set(key, value);
  }

  isDossierLogExpanded(key: string): boolean {
    return this.dossierLogExpansion.get(key) ?? false;
  }

  setDossierLogExpanded(key: string, value: boolean): void {
    this.dossierLogExpansion.set(key, value);
  }

  async setWeekEditingDate(date: string | null): Promise<void> {
    await this.flushWeekEditor();
    this.weekEditingDate = date;
    if (date === null) this.weekFocusDate = null;
    if (this.workspaceLevel === "statistics") await this.refreshStatisticsView();
  }

  async openRecordSupervision(date: string): Promise<void> {
    this.beginManagedWrite(this.diaryPath(date));
    await ensureDiaryForDate(this.app, this.settings, date);
    await this.flushWeekEditor();
    await this.openFile(this.diaryPath(date));
  }

  registerWeekEditorFlush(flush: () => Promise<void>): void {
    this.weekEditorFlush = flush;
  }

  async flushWeekEditor(): Promise<void> {
    const flush = this.weekEditorFlush;
    this.weekEditorFlush = null;
    if (flush) await flush();
  }

  registerProjectBodyEditor(flush: (() => Promise<void>) | null, dispose: (() => void) | null): void {
    this.projectBodyEditorFlush = flush;
    this.projectBodyEditorDispose = dispose;
  }

  async flushProjectBodyEditor(): Promise<void> {
    const flush = this.projectBodyEditorFlush;
    this.projectBodyEditorFlush = null;
    if (flush) await flush();
  }

  disposeProjectBodyEditor(): void {
    const dispose = this.projectBodyEditorDispose;
    this.projectBodyEditorFlush = null;
    this.projectBodyEditorDispose = null;
    this.achievementNotifications.dispose();
    dispose?.();
  }


  async closeToday(): Promise<void> {
    await this.openCloseoutForDate(todayDateOnly());
  }

  /** Date-only historical backfill: never allow today's data or future facts. */
  async openHistoricalCloseout(date: string): Promise<void> {
    if (!isValidHistoricalCloseoutDate(date, todayDateOnly())) {
      new Notice("只能补录真实的过去日期。");
      return;
    }
    const sidecar = await readDailySidecar(this.app, date);
    const file = this.app.vault.getAbstractFileByPath(this.diaryPath(date));
    const content = file instanceof TFile ? await this.app.vault.cachedRead(file) : "";
    const frontmatterText = /^---\\r?\\n([\\s\\S]*?)\\r?\\n---/.exec(content)?.[1];
    let frontmatter: Record<string, unknown> = {};
    try { frontmatter = frontmatterText ? (parseYaml(frontmatterText) as Record<string, unknown>) ?? {} : {}; }
    catch { /* A broken YAML header cannot grant a historical close correction. */ }
    const closed = Boolean(sidecar?.closeSnapshot)
      || frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true");
    if (!closed) {
      await this.openCloseoutForDate(date);
      return;
    }
    if (!sidecar?.closeSnapshot) {
      new Notice("该日已收卷但没有可审计的快照，暂不能自动重算；请先核查历史日记。");
      return;
    }
    new ConfirmActionModal(
      this.app, "修订历史实录？",
      `${date} 已完成收卷。继续将修改该日实录并重新结算，原快照留档；Streak 按该日实际达标情况重新计算。请勿把后来完成的事项记作当日事实。`,
      "进入历史补录", () => this.openCloseoutForDate(date, "grace")
    ).open();
  }

  openHistoricalCloseoutPicker(): void {
    const yesterday = addDateOnlyDays(todayDateOnly(), -1);
    if (!yesterday) return;
    new DateInputModal(this.app, "补录过去日期的实录", yesterday, async (date) => {
      await this.openHistoricalCloseout(date);
    }).open();
  }

  getCloseoutDate(): string {
    return this.dailyCloseDate || todayDateOnly();
  }

  private async openCloseoutForDate(date: string, correctionMode: "normal" | "grace" = "normal"): Promise<void> {
    if (this.dailyCloseEditor && this.dailyCloseDate !== date) {
      new Notice("请先退出当前实录，再切换日期。");
      return;
    }
    if (this.dailyCloseEditor && this.dailyCloseDate === date) {
      if (this.workspaceLevel !== "closeout") this.pushNavigationSnapshot();
      this.workspaceLevel = "closeout";
      await this.openSmartHomepage("keep");
      return;
    }
    // Show the page now; IO and domain aggregation hydrate it asynchronously.
    const token = ++this.dailyCloseLoadToken;
    const editor = new DailyCloseModal(this.app,
      { progress: 0, commitmentCompleted: 0, commitmentTotal: 0, projectActionCompleted: 0, projectActionTotal: 0 } as ReturnType<typeof buildDailyClosePreview>,
      [], [], "", "", async (input) => await this.closeDay(date, null, input, correctionMode, () => void this.exitCloseoutPage()), date);
    editor.setLoading(true);
    this.dailyCloseDate = date;
    this.dailyCloseEditor = editor;
    this.pushNavigationSnapshot();
    this.workspaceLevel = "closeout";
    this.patchWorkspaceNavigationPending("closeout");
    const showing = this.openSmartHomepage("keep");
    const started = performance.now();
    try {
      const existingDiary = this.app.vault.getAbstractFileByPath(this.diaryPath(date));
      const [content, sidecar, drafts, thoughtSnapshots, data, day] = await Promise.all([
        existingDiary instanceof TFile ? this.app.vault.cachedRead(existingDiary) : Promise.resolve(""),
        readDailySidecar(this.app, date),
        loadTemporaryDrafts(this.app, date),
        loadThoughtLibrarySnapshots(this.app, date),
        loadProjectDispatchData(this.app, this.settings, new Date(`${date}T12:00:00`)),
        loadDiaryOverviewDate(this.app, this.settings, new Date(`${date}T12:00:00`))
      ]);
      if (token !== this.dailyCloseLoadToken || this.dailyCloseEditor !== editor) return;
      const frontmatterText = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
      let frontmatter: Record<string, unknown> = {};
      try { frontmatter = frontmatterText ? (parseYaml(frontmatterText) as Record<string, unknown>) ?? {} : {}; } catch { frontmatter = {}; }
      if (correctionMode !== "grace" &&
          (sidecar?.closeSnapshot || frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true"))) {
        new Notice(`${date} 已经收卷，历史结果保持不变。`);
        await this.exitCloseoutPage();
        return;
      }
      const materials = buildCloseoutMaterials(date, content, day, data, this.settings.flashnoteHeadings, this.settings.thoughtHeadings);
      appendCloseoutThoughtSnapshots(materials, content, [...drafts, ...thoughtSnapshots]);
      const recordDraft = drafts.find((draft) => draft.kind === "record" && draft.content.trim());
      await showing;
      if (token !== this.dailyCloseLoadToken || this.dailyCloseEditor !== editor) return;
      editor.hydrate(buildDailyClosePreview(data), materials, parseKeyEvents(content),
        day.recordRaw.trim() ? day.recordRaw : recordDraft?.content ?? "", recordDraft?.content ?? "");
      if (performance.now() - started > 500) console.debug("[SWS closeout] hydrated in", Math.round(performance.now() - started), "ms");
    } catch (error) {
      if (token !== this.dailyCloseLoadToken || this.dailyCloseEditor !== editor) return;
      console.error("[Smart WorkSpace] Failed to prepare closeout", error);
      new Notice("实录加载失败，请重试");
      await this.exitCloseoutPage();
    }
  }
  /** An embedded closeout editor uses the same data and save callback as the former modal. */
  mountCloseoutPage(host: HTMLElement): void {
    const editor = this.dailyCloseEditor;
    if (!editor) {
      host.createDiv({ text: "没有待处理的收卷草稿。", cls: "smart-homepage-empty" });
      return;
    }
    editor.mountPage(host, () => { void this.exitCloseoutPage(); });
  }

  async exitCloseoutPage(): Promise<void> {
    if (this.workspaceLevel !== "closeout") return;
    this.dailyCloseLoadToken++;
    this.dailyCloseEditor = null;
    this.dailyCloseDate = "";
    if (this.canNavigateBack()) await this.navigateBack();
    else await this.setWorkspaceLevel("dispatch");
  }

  async closeYesterday(): Promise<void> {
    const yesterday = addDateOnlyDays(todayDateOnly(), -1);
    if (yesterday) await this.openHistoricalCloseout(yesterday);
  }

  private async closeDay(date: string, recordConflictChoice: "keep-official" | "use-draft" | "merge" | null, closeInput: DailyCloseInput | null, correctionMode: "normal" | "grace" = "normal", onConflictResolved?: () => void): Promise<boolean> {
    if (!this.closeTodayGuard.acquire()) return false;
    try {
    const isToday = date === todayDateOnly();
    const dateLabel = isToday ? "今日" : date;
    const diaryFile = await ensureDiaryForDate(this.app, this.settings, date);
    this.beginManagedWrite(diaryFile.path, ...(this.lastDispatchData?.projects.map((project) => project.file.path) ?? []));
    const existingContent = await this.app.vault.cachedRead(diaryFile);
    const existingSidecar = await readDailySidecar(this.app, date);
    const existingFrontmatterText = /^---\r?\n([\s\S]*?)\r?\n---/.exec(existingContent)?.[1];
    let existingFrontmatter: Record<string, unknown> = {};
    try { existingFrontmatter = existingFrontmatterText ? (parseYaml(existingFrontmatterText) as Record<string, unknown>) ?? {} : {}; } catch { existingFrontmatter = {}; }
    const isGraceCorrection = correctionMode === "grace" && isValidHistoricalCloseoutDate(date, todayDateOnly()) && Boolean(existingSidecar?.closeSnapshot);
    if (correctionMode === "grace" && !isGraceCorrection) {
      new Notice("历史补录重算只允许过去已收卷且有快照的日期。");
      await this.refreshHomepageModules(["today-todos"]);
      return false;
    }
    if (!isGraceCorrection && (existingSidecar?.closeSnapshot || existingFrontmatter["日终收卷"] === true || String(existingFrontmatter["日终收卷"]).toLowerCase() === "true")) {
      new Notice(`${dateLabel}已经收卷，历史结果保持不变。`);
      await this.refreshHomepageModules(["today-todos"]);
      return false;
    }
    // The Closeout editor is an explicit final Record choice; preserve official text
    // during draft reconciliation, then write the user's edited Record below.
    const conflict = await this.mergeTemporaryDraftsForDate(date, closeInput ? "keep-official" : recordConflictChoice);
    if (conflict) {
      new DiaryMergeConflictModal(this.app, conflict.official, conflict.draft.content, async (choice) => {
        if (await this.closeDay(date, choice, closeInput, correctionMode, onConflictResolved)) onConflictResolved?.();
      }).open();
      return false;
    }
    const diaryPath = normalizePath(`${this.settings.diaryFolder}/${date}.md`);
    const diary = this.app.vault.getAbstractFileByPath(diaryPath);
    if (diary instanceof TFile) {
      const sidecarForProjection = await readDailySidecar(this.app, date);
      if (sidecarForProjection?.dailyTodos.length) {
        await persistCompletedDailyTodoFlashnotes(
          sidecarForProjection,
          this.settings.flashnoteHeadings[0] ?? "# 3 浮记",
          async (transform) => { await this.app.vault.process(diary, transform); },
          () => this.app.vault.read(diary),
          async (ids) => {
            await updateDailySidecar(this.app, date, diary.path, (sidecar) => {
              for (const id of ids) if (!sidecar.todoProjectionLedger.includes(id)) sidecar.todoProjectionLedger.push(id);
            });
          },
          this.app.vault.adapter
        );
        diaryIndexFor(this.app).invalidate(diary.path);
      }
      if (closeInput) {
        await saveCloseoutDiary(
          closeInput,
          this.settings.recordHeadings,
          async (transform) => { await this.app.vault.process(diary, transform); },
          () => this.app.vault.read(diary),
          { adapter: this.app.vault.adapter, todoHeading: this.settings.todoHeading }
        );
        diaryIndexFor(this.app).invalidate(diary.path);
      }
      let wasClosed = isGraceCorrection;
      let previouslyPerfect = existingSidecar?.closeSnapshot?.perfectClose ?? false;
      if (!isGraceCorrection) await this.app.fileManager.processFrontMatter(diary, (frontmatter: unknown) => {
          assertFrontmatter(frontmatter);
          wasClosed = frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true");
          previouslyPerfect = previouslyPerfect || frontmatter["圆满收卷"] === true || (typeof frontmatter["圆满收卷"] === "string" && frontmatter["圆满收卷"].toLowerCase() === "true");
          if (!wasClosed) frontmatter["日终收卷"] = true;
        });
      if (wasClosed && !isGraceCorrection) {
        new Notice(`${dateLabel}已经收卷，历史结果保持不变。`);
        await this.refreshHomepageModules(["today-todos"]);
        return false;
      }
      diaryIndexFor(this.app).invalidate(diary.path);
      const refreshed = await loadProjectDispatchData(
        this.app,
        this.settings,
        new Date(`${date}T12:00:00`),
        isGraceCorrection ? { recomputeClosedDate: date } : {}
      );
      const outcome = refreshed.report.outcome;
      const lockedDay = refreshed.week.find((day) => day.date === date);
      const closeEvaluation = evaluateClose({
        wasClosed: isGraceCorrection ? false : wasClosed,
        progress: refreshed.report.todayProgress.value,
        guardConfirmed: refreshed.report.guard.today.confirmed,
        previouslyPerfect
      });
      const previousSnapshot = existingSidecar?.closeSnapshot;
      const closeContext = isToday
        ? buildDailyCloseSnapshotContext(refreshed)
        : isGraceCorrection && previousSnapshot
          ? {
              ...(previousSnapshot.mainline ? { mainline: previousSnapshot.mainline } : {}),
              ...(previousSnapshot.nextAction ? { nextAction: previousSnapshot.nextAction } : {})
            }
          : {};
      const resultNote = isToday
        ? closeInput?.resultNote.trim() ?? ""
        : isGraceCorrection
          ? previousSnapshot?.resultNote ?? ""
          : "";
      if (closeEvaluation.shouldLockOutcome) {
        const closedAt = new Date().toISOString();
        const frozenGap = finalizeDailyGapSnapshot(refreshed.gap, closedAt);
        const statistics = {
          todoCompleted: lockedDay?.todoCompletedCount ?? 0,
          todoTotal: lockedDay?.todoTotalCount ?? 0,
          importantCompleted: lockedDay?.importantCompletedCount ?? 0,
          importantTotal: lockedDay?.importantTotalCount ?? 0,
          projectCompleted: lockedDay?.projectCompletedCount ?? 0,
          projectTotal: lockedDay?.projectTotalCount ?? 0,
          habitCompleted: lockedDay?.habitCompletedCount ?? 0,
          habitTotal: lockedDay?.habitTotalCount ?? 0
        };
        await updateDailySidecar(this.app, date, diary.path, (sidecar) => {
          if (isGraceCorrection && sidecar.closeSnapshot) appendDailyCloseCorrection(sidecar, "grace", sidecar.closeSnapshot, closedAt);
          const guardRule = isGraceCorrection && previousSnapshot
            ? previousSnapshot.guard.rule
            : {
                requireRecord: this.settings.guardRequireRecord,
                requireClose: this.settings.guardRequireClose,
                requireCoreHabit: false,
                requireFinanceReconcile: false,
                coreHabitId: ""
              };
          sidecar.closeSnapshot = {
            closedAt,
            perfectClose: closeEvaluation.perfectClose,
            outcome: {
              ...outcome,
              state: "locked",
              progress: refreshed.report.todayProgress.value,
              scoringVersion: TODAY_PROGRESS_SCORING_VERSION,
              weights: refreshed.report.todayProgress.weights,
              lockedAt: closedAt
            },
            todayProgress: refreshed.report.todayProgress,
            statistics,
            guard: {
              confirmed: refreshed.report.guard.today.confirmed,
              rule: guardRule
            },
            gap: frozenGap,
            ...(resultNote ? { resultNote } : {}),
            ...closeContext
          };
          sidecar.gapSnapshot = frozenGap;
          setDailyStreakCredit(
            sidecar,
            refreshed.report.todayProgress.value,
            lockedDay?.journalComplete === true,
            closedAt,
            isGraceCorrection ? "grace-correction" : "close"
          );
        });
        if (!isToday) {
          // Long-range Streak reads derive old diary facts directly from the diary
          // index outside the 90-day overview window. Mirror *frozen* credit so
          // historical backfills remain effective after they age out of that window.
          await this.app.fileManager.processFrontMatter(diary, (frontmatter: unknown) => {
            assertFrontmatter(frontmatter);
            frontmatter["历史实录Streak进度"] = refreshed.report.todayProgress.value;
            frontmatter["历史实录Streak合格"] = lockedDay?.journalComplete === true;
          });
          diaryIndexFor(this.app).invalidate(diary.path);
        }
      }
      const postCloseDispatch = isGraceCorrection
        ? await loadProjectDispatchData(this.app, this.settings)
        : refreshed;
      await this.recordCloseFeedbackEvents(postCloseDispatch, date);
      this.lastDispatchData = isGraceCorrection ? postCloseDispatch : await loadProjectDispatchData(this.app, this.settings);
    } else throw new Error("日记文件不存在，收卷已停止。");
    new Notice(isGraceCorrection ? `${dateLabel}历史补录重算完成，旧快照已保留。` : `${dateLabel}收卷完成。`);
    this.recordInteractionTrace({ event: "daily-close", surface: "workspace:dispatch", category: "execution", action: isGraceCorrection ? "grace-reclose" : isToday ? "today" : "past", result: "success" });
    await this.refreshHomepageModules(["today-todos"]);
    return true;
    } catch (error) {
      if (closeInput && correctionMode === "normal") {
        const persisted = await readDailySidecar(this.app, date).catch(() => null);
        if (persisted?.closeSnapshot) {
          new Notice("关键事件、实录与收卷快照已保存；后续反馈刷新未完成，请稍后刷新。", 6000);
          return true;
        }
        const file = this.app.vault.getAbstractFileByPath(this.diaryPath(date));
        if (file instanceof TFile) {
          await this.app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
            assertFrontmatter(frontmatter);
            if (frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true")) delete frontmatter["日终收卷"];
          });
          diaryIndexFor(this.app).invalidate(file.path);
        }
      }
      throw error;
    } finally {
      this.closeTodayGuard.release();
    }
  }

  private async mergeTemporaryDraftsForDate(date: string, recordConflictChoice: "keep-official" | "use-draft" | "merge" | null): Promise<RecordMergeConflict | null> {
    const releaseThoughts = await this.thoughtDesktop?.prepareArchive(date);
    try {
    this.flushOpenMarkdownEditors();
    const diaryFile = await ensureDiaryForDate(this.app, this.settings, date);
    const legacyDrafts = await loadTemporaryDrafts(this.app, date);
    const drafts = [...legacyDrafts, ...await loadThoughtLibrarySnapshots(this.app, date)];
    if (!drafts.length) return null;
    const sidecar = await readDailySidecar(this.app, date) ?? createDailySidecar(date, diaryFile.path);
    let mergedDrafts: Awaited<ReturnType<typeof loadTemporaryDrafts>> = [];
    let conflict: RecordMergeConflict | null = null;
    this.beginManagedWrite(diaryFile.path, ...drafts.map((draft) => draft.file.path));
    await this.app.vault.process(diaryFile, (content) => {
      const result = mergeTemporaryDraftsIntoDiary(content, drafts, this.settings.recordHeadings, this.settings.thoughtHeadings, recordConflictChoice, sidecar.mergeLedger);
      conflict = result.conflict;
      if (conflict) return content;
      mergedDrafts = result.merged;
      return result.content;
    });
    if (conflict) return conflict;
    addMergeLedgerHashes(sidecar, mergedDrafts);
    await writeDailySidecar(this.app, sidecar);
    const verified = await this.app.vault.cachedRead(diaryFile);
    const persistedSidecar = await readDailySidecar(this.app, date);
    if (!persistedSidecar) throw new Error("临时稿合并账本写后校验失败，已保留临时稿。");
    const verification = mergeTemporaryDraftsIntoDiary(verified, mergedDrafts, this.settings.recordHeadings, this.settings.thoughtHeadings, recordConflictChoice, persistedSidecar.mergeLedger);
    if (verification.content !== verified) throw new Error("临时稿合并未通过幂等验证，已停止收卷。");
    // A canonical thought is always editable: only the diary holds its snapshot.
    await archiveTemporaryDrafts(this.app, mergedDrafts.filter((draft) =>
      draft.file.path.startsWith("Daily/临时稿/")));
    diaryIndexFor(this.app).invalidate(diaryFile.path);
    return null;
    } finally { releaseThoughts?.(); }
  }

  private flushOpenMarkdownEditors(): void {
    const workspace = this.app.workspace as unknown as { iterateAllLeaves?: (callback: (leaf: WorkspaceLeaf) => void) => void };
    workspace.iterateAllLeaves?.((leaf) => {
      const view = leaf.view as unknown as { editor?: { blur?: () => void }; save?: () => void };
      view.editor?.blur?.();
      view.save?.();
    });
  }

  isTodoExpanded(key: string, fallback = false): boolean {
    return this.todoExpansion.get(key) ?? fallback;
  }

  setTodoExpanded(key: string, expanded: boolean): void {
    this.todoExpansion.set(key, expanded);
  }

  registerRoot(el: HTMLElement): void {
    this.renderedRoots.add(el);
    const ownerDocument = el.ownerDocument;
    if (!this.navigationShortcutDocuments.has(ownerDocument)) {
      this.navigationShortcutDocuments.add(ownerDocument);
      this.registerDomEvent(ownerDocument, "keydown", (event: KeyboardEvent) => this.handlePrimaryTabShortcut(event), true);
    }
    if (this.navigationEventRoots.has(el)) return;
    this.navigationEventRoots.add(el);
    this.registerDomEvent(el, "mouseup", (event: MouseEvent) => this.handleRootNavigationMouse(event));
    this.registerDomEvent(el, "keydown", (event: KeyboardEvent) => {
      // Esc leaves only the active closeout workspace; never intercept an IME,
      // nested dialog, native menu, modifier shortcut or already-handled event.
      if (this.workspaceLevel === "closeout"
        && event.key === "Escape" && !event.defaultPrevented && !event.isComposing
        && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
        && el.querySelector('.smart-workspace-content[data-smart-workspace-level="closeout"]')
        && !(event.targetNode?.instanceOf(HTMLElement) && event.targetNode.closest(".modal-container, .menu, [role='dialog']"))
        && !el.ownerDocument.querySelector(".modal-container:not([hidden]) .modal")) {
        event.preventDefault();
        event.stopPropagation();
        void this.exitCloseoutPage();
        return;
      }
      this.handleRootNavigationKey(event);
    });
  }

  hasRenderedRoot(el: HTMLElement): boolean {
    return this.renderedRoots.has(el);
  }

  unregisterRoot(el: HTMLElement): void {
    disposeMarkdownPanes(el);
    disposeCalendarWorkspace(el);
    disposeStatisticsTooltips(el);
    this.renderedRoots.delete(el);
    this.lazyRootRefresh.remove(el);
  }

  private connectedRoots(): HTMLElement[] {
    return Array.from(this.renderedRoots).filter((root) => {
      if (root.isConnected) return true;
      this.unregisterRoot(root);
      return false;
    });
  }

  private isRootActive(root: HTMLElement): boolean {
    const view = this.app.workspace.getActiveViewOfType(View);
    return view?.containerEl.contains(root) ?? false;
  }

  private markRootModulesDirty(root: HTMLElement, moduleIds: Iterable<SmartModuleId>): void {
    this.lazyRootRefresh.markModules(root, moduleIds);
  }

  private async refreshRootModules(root: HTMLElement, moduleIds: SmartModuleId[], options: TodoRefreshOptions = {}): Promise<void> {
    await refreshRenderedHomepageModules(this, root, moduleIds, options);
  }

  private async refreshActivatedRoot(): Promise<void> {
    for (const root of this.connectedRoots()) {
      if (!this.isRootActive(root)) continue;
      const pending = this.lazyRootRefresh.take(root);
      if (pending.full) {
        const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
        const scrollTop = scroller?.scrollTop ?? 0;
        const currentLevel = root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel;
        // Lazy roots follow the same primary-entry vs internal-refresh rule.
        const preserveScroll = currentLevel === this.workspaceLevel;
        await renderHomepage(this, root);
        if (scroller) scroller.scrollTop = preserveScroll ? scrollTop : 0;
        continue;
      }
      if (!pending.modules.size) continue;
      await this.refreshRootModules(root, Array.from(pending.modules));
    }
  }

  private handleRootNavigationMouse(event: MouseEvent): void {
    if (event.button !== 3 && event.button !== 4) return;
    const target = event.targetNode?.instanceOf(Element) ? event.targetNode : null;
    if (!target || this.isNavigationInput(target)) return;
    const canNavigate = event.button === 3 ? this.canNavigateBack() : this.canNavigateForward();
    if (!canNavigate) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.button === 3) void this.navigateBack();
    else void this.navigateForward();
  }

  private handlePrimaryTabShortcut(event: KeyboardEvent): void {
    const view = this.app.workspace.getActiveViewOfType(SmartHomepageView);
    if (!view) return;
    cyclePrimaryRibbon(event, view.contentEl, this.workspaceLevel, this.primaryRibbonNavigation, next => void this.setWorkspaceLevel(next));
  }

  private handleRootNavigationKey(event: KeyboardEvent): void {
    const target = event.targetNode?.instanceOf(Element) ? event.targetNode : null;
    if (!target || event.isComposing || this.isNavigationInput(target)) return;
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    const isBack = event.key === "ArrowLeft";
    if (isBack ? !this.canNavigateBack() : !this.canNavigateForward()) return;
    event.preventDefault();
    event.stopPropagation();
    if (isBack) void this.navigateBack();
    else void this.navigateForward();
  }

  private captureNavigation(): NavigationSnapshot {
    const root = Array.from(this.renderedRoots).find((item) => item.isConnected);
    const scroller = root?.closest<HTMLElement>(".view-content") ?? root?.parentElement;
    return {
      workspaceLevel: this.workspaceLevel,
      projectUi: structuredClone(this.projectUi),
      dossierTarget: this.dossierTarget,
      journeyTab: this.journeyTab,
      collectionTab: this.collectionTab,
      journeyAchievementStatusFilter: this.journeyAchievementStatusFilter,
      journeyAchievementCategoryFilter: this.journeyAchievementCategoryFilter,
      journeyTimelineFilter: this.journeyTimelineFilter,
      statisticsTab: this.statisticsTab,
      statisticsTrendRange: this.statisticsTrendRange,
      statisticsHabitId: this.statisticsHabitId,
      statisticsMonthAnchor: this.statisticsMonthAnchor,
      statisticsHabitYear: this.statisticsHabitYear,
      calendarView: this.calendarView,
      calendarMonthPresentation: this.calendarMonthPresentation,
      calendarDayInspectorOpen: this.calendarDayInspectorOpen,
      calendarDayInspectorPinned: this.calendarDayInspectorPinned,
      calendarDayInspectorSection: this.calendarDayInspectorSection,
      calendarWeekDays: this.calendarWeekDays,
      calendarSelectedDate: this.calendarSelectedDate,
      calendarAnchorDate: this.calendarAnchorDate,
      calendarFilter: this.calendarFilter,
      calendarListSection: this.calendarListSection,
      reviewTab: this.reviewTab,
      scrollTop: scroller?.scrollTop ?? 0
    };
  }

  private navigationKey(snapshot: NavigationSnapshot): string {
    if (snapshot.workspaceLevel === "dossiers") return `dossiers:${snapshot.dossierTarget?.kind ?? ""}:${snapshot.dossierTarget?.file.path ?? ""}`;
    if (snapshot.workspaceLevel === "closeout") return `closeout:${this.dailyCloseDate}`;
    if (snapshot.workspaceLevel === "projects") return `projects:${snapshot.projectUi.filter}:${snapshot.projectUi.sort}:${snapshot.projectUi.search}`;
    if (snapshot.workspaceLevel === "journey") return `journey:${snapshot.journeyTab}:${snapshot.journeyAchievementStatusFilter}:${snapshot.journeyAchievementCategoryFilter}:${snapshot.journeyTimelineFilter}`;
    if (snapshot.workspaceLevel === "collection") return `collection:${snapshot.collectionTab}`;
    if (snapshot.workspaceLevel === "statistics") return `statistics:${snapshot.statisticsTab}:${snapshot.statisticsTrendRange}:${snapshot.statisticsHabitId}:${snapshot.statisticsMonthAnchor}:${snapshot.statisticsHabitYear}`;
    if (snapshot.workspaceLevel === "calendar") return `calendar:${snapshot.calendarView}:${snapshot.calendarMonthPresentation}:${snapshot.calendarWeekDays}:${snapshot.calendarSelectedDate}:${snapshot.calendarAnchorDate}:${snapshot.calendarFilter}:${snapshot.calendarListSection}:${snapshot.calendarDayInspectorOpen ? "open" : "closed"}:${snapshot.calendarDayInspectorPinned ? "pinned" : "floating"}:${snapshot.calendarDayInspectorSection}`;
    if (snapshot.workspaceLevel === "review") return `review:${snapshot.reviewTab}`;
    return snapshot.workspaceLevel;
  }

  private pushNavigationSnapshot(): void {
    const snapshot = this.captureNavigation();
    const latest = this.navigationHistory.at(-1);
    if (!latest || this.navigationKey(latest) !== this.navigationKey(snapshot)) this.navigationHistory.push(snapshot);
    this.navigationForward = [];
  }

  private isNavigationInput(target: Element): boolean {
    return Boolean(target.closest("input, textarea, select, [contenteditable='true'], .modal-container, .cm-editor, .markdown-source-view"));
  }

  private async restoreNavigation(snapshot: NavigationSnapshot): Promise<void> {
    this.homepageRequestSequence++;
    this.workspaceLevel = snapshot.workspaceLevel === "closeout" && !this.dailyCloseEditor
      ? "dispatch"
      : visibleWorkspaceLevel(snapshot.workspaceLevel, this.settings.focusCollectionRewardsEnabled);
    this.patchWorkspaceNavigationPending(this.workspaceLevel);
    this.interactionTrace?.transitionSurface(snapshot.workspaceLevel === "dossiers" ? `dossier:${dossierTraceTab(snapshot.dossierTarget ? this.getDossierTab(snapshot.dossierTarget.file, "总览") : "总览")}` : `workspace:${snapshot.workspaceLevel}`, "navigation");
    this.calendarCorrectionDate = null;
    this.calendarStreakGraceDate = null;
    this.projectUi = structuredClone(snapshot.projectUi);
    this.dossierTarget = snapshot.dossierTarget;
    this.journeyTab = (["achievements", "timeline"] as JourneyTab[]).includes(snapshot.journeyTab) ? snapshot.journeyTab : "achievements";
    this.collectionTab = (["exchange", "warehouse", "collection"] as CollectionTab[]).includes(snapshot.collectionTab) ? snapshot.collectionTab : "exchange";
    this.journeyAchievementStatusFilter = snapshot.journeyAchievementStatusFilter;
    this.journeyAchievementCategoryFilter = snapshot.journeyAchievementCategoryFilter;
    this.journeyTimelineFilter = snapshot.journeyTimelineFilter;
    this.statisticsTab = (["trend", "focus", "month", "year", "habits"] as StatisticsTab[]).includes(snapshot.statisticsTab) ? (snapshot.statisticsTab === "month" ? "trend" : snapshot.statisticsTab) : "trend";
    this.statisticsTrendRange = (["30", "90", "year"] as StatisticsTrendRange[]).includes(snapshot.statisticsTrendRange) ? snapshot.statisticsTrendRange : "30";
    this.statisticsHabitId = snapshot.statisticsHabitId;
    this.statisticsMonthAnchor = snapshot.statisticsMonthAnchor;
    this.statisticsHabitYear = snapshot.statisticsHabitYear;
    this.calendarView = snapshot.calendarView;
    this.calendarMonthPresentation = "overview";
    this.calendarDayInspectorOpen = snapshot.calendarDayInspectorOpen;
    this.calendarDayInspectorPinned = snapshot.calendarDayInspectorPinned;
    this.calendarDayInspectorSection = snapshot.calendarDayInspectorSection;
    // 0.19.7 Week is fixed to one natural week; old 14-day snapshots degrade safely.
    this.calendarWeekDays = 7;
    this.calendarSelectedDate = snapshot.calendarSelectedDate;
    this.calendarAnchorDate = snapshot.calendarAnchorDate;
    this.calendarFilter = snapshot.calendarFilter;
    this.calendarListSection = snapshot.calendarListSection;
    this.reviewTab = snapshot.reviewTab === "materials" || snapshot.reviewTab === "proposals" || snapshot.reviewTab === "decisions" ? snapshot.reviewTab : "due";
    await this.refreshHomepage();
    window.requestAnimationFrame(() => this.restoreWorkspaceScroll(snapshot.scrollTop));
  }

  private restoreWorkspaceScroll(value: number): void {
    const root = Array.from(this.renderedRoots).find((item) => item.isConnected);
    const scroller = root?.closest<HTMLElement>(".view-content") ?? root?.parentElement;
    if (scroller) scroller.scrollTop = value;
  }

  async refreshHomepage(options: { skipModuleRefreshWait?: boolean; supersedeActive?: boolean } = {}): Promise<void> {
    if (!options.skipModuleRefreshWait && this.moduleRefreshPromise) await this.moduleRefreshPromise;
    if (this.homepageRefreshPromise) {
      if (options.supersedeActive) {
        // renderHomepage has request-sequence guards, so a navigation refresh can
        // safely race an older render and the stale route is prevented from committing.
        await this.performHomepageRefresh();
        return;
      }
      this.homepageRefreshPending = true;
      await this.homepageRefreshPromise;
      return;
    }
    this.homepageRefreshPromise = (async () => {
      do {
        this.homepageRefreshPending = false;
        await this.performHomepageRefresh();
      } while (this.homepageRefreshPending);
    })();
    try {
      await this.homepageRefreshPromise;
    } finally {
      this.homepageRefreshPromise = null;
    }
  }

  async refreshHeaderBranding(): Promise<void> {
    this.brandingResourceVersion++;
    for (const root of this.connectedRoots()) {
      const header = root.querySelector<HTMLElement>(".smart-homepage-header");
      if (header) patchHeaderBranding(this, header);
    }
  }

  private async performHomepageRefresh(): Promise<void> {
    await this.flushProjectBodyEditor();
    for (const root of this.connectedRoots()) {
      if (!this.isRootActive(root)) {
        this.lazyRootRefresh.markFull(root);
        continue;
      }
      const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
      const scrollTop = scroller?.scrollTop ?? 0;
      const currentLevel = root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel;
      // A different workspace is a page entry: its first frame starts at the
      // top. Same-workspace full refreshes retain the in-workspace scroll.
      const preserveScroll = currentLevel === this.workspaceLevel;
      await renderHomepage(this, root);
      this.lazyRootRefresh.take(root);
      if (scroller) scroller.scrollTop = preserveScroll ? scrollTop : 0;
    }
    this.syncPrimaryRibbonNavigationState();
    this.app.workspace.getLeavesOfType(SMART_WORKSPACE_VIEW).forEach((leaf) => {
      (leaf as WorkspaceLeaf & { updateHeader?: () => void }).updateHeader?.();
    });
  }

  async syncAchievementUnlocks(dispatch: ProjectDispatchData): Promise<void> {
    if (!this.settings.achievementEnabled || this.feedbackState.achievementInitializedVersion < 1) return;
    if (this.achievementSyncPromise) return this.achievementSyncPromise;
    this.achievementSyncPromise = (async () => {
      const workspace = await this.ensureAchievementWorkspace(dispatch);
      this.beginManagedWrite(this.settings.journeyFilePath);
      const unlocks = await persistNewAchievementUnlockEvents(this.app, this.settings, workspace, false, new Set(Object.keys(this.feedbackState.achievementHistoricalUnknown)));
      await this.publishAchievementUnlocks(unlocks, workspace);
    })();
    try {
      await this.achievementSyncPromise;
    } finally {
      this.achievementSyncPromise = null;
    }
  }

  async refreshHomepageModules(moduleIds: SmartModuleId[], options: TodoRefreshOptions = {}): Promise<void> {
    if (moduleIds.length === 0) return;
    moduleIds.forEach((id) => this.pendingModuleRefresh.add(id));
    if (this.moduleRefreshPromise) {
      await this.moduleRefreshPromise;
      return;
    }
    this.moduleRefreshPromise = (async () => {
      while (this.pendingModuleRefresh.size) {
        const batch = Array.from(this.pendingModuleRefresh);
        this.pendingModuleRefresh.clear();
        await this.performModuleRefresh(batch, options);
      }
    })();
    try {
      await this.moduleRefreshPromise;
    } finally {
      this.moduleRefreshPromise = null;
    }
  }

  /**
   * Todo completion patches the visible queue row itself. Refresh heavier
   * dispatch-derived surfaces on the next task so the click path never replaces
   * the Today module before its local state has settled.
   */
  private scheduleTodayTodoSecondaryRefresh(): void {
    if (!this.backgroundTasks.active) return;
    this.todoSecondaryRefreshPending = true;
    window.clearTimeout(this.todoSecondaryRefreshTimer);
    this.todoSecondaryRefreshTimer = window.setTimeout(() => {
      this.todoSecondaryRefreshTimer = 0;
      this.runBackground("today-secondary-refresh", async (active) => {
        if (active()) await this.flushTodayTodoSecondaryRefresh();
      });
    }, 0);
  }

  private async flushTodayTodoSecondaryRefresh(): Promise<void> {
    if (this.todoSecondaryRefreshPromise) return this.todoSecondaryRefreshPromise;
    this.todoSecondaryRefreshPromise = (async () => {
      while (this.todoSecondaryRefreshPending) {
        this.todoSecondaryRefreshPending = false;
        this.renderInstrumentation.increment("dispatch-load");
        const dispatch = await loadProjectDispatchData(this.app, this.settings);
        // If another completion landed during this load, discard the possibly
        // stale snapshot and immediately read the final persisted state again.
        if (this.todoSecondaryRefreshPending) continue;
        this.cacheDispatchData(dispatch);
        // Retire only saves visible in the fresh authoritative snapshot.
        // Other in-flight checkbox changes remain optimistically projected.
        for (const [id, requested] of this.pendingTodayCompletionPreviews) {
          const leaf = dispatch.report.todayProgress.items.flatMap(item => item.units).find(unit => unit.id === id);
          if (leaf && Math.abs(leaf.progress - requested) < .0001) this.pendingTodayCompletionPreviews.delete(id);
        }
        for (const root of this.connectedRoots()) {
          const strip = root.querySelector<HTMLElement>("[data-smart-feedback-strip]");
          if (strip) patchFeedbackStrip(this, strip, dispatch.report, dispatch.gapHistory);
        }
        if (this.pendingTodayCompletionPreviews.size) this.paintTodayCompletionPreview();
        if (this.workspaceLevel === "dispatch") {
          void this.syncAchievementUnlocks(dispatch).catch((error) => console.error("[Smart WorkSpace] achievement sync failed", error));
        }
      }
    })();
    try {
      await this.todoSecondaryRefreshPromise;
    } catch (error) {
      console.error("[Smart WorkSpace] deferred Todo refresh failed", error);
    } finally {
      this.todoSecondaryRefreshPromise = null;
      if (this.todoSecondaryRefreshPending && !this.todoSecondaryRefreshTimer) this.scheduleTodayTodoSecondaryRefresh();
    }
  }

  private async performModuleRefresh(moduleIds: SmartModuleId[], options: TodoRefreshOptions = {}): Promise<void> {
    for (const root of this.connectedRoots()) {
      if (!this.isRootActive(root)) {
        this.markRootModulesDirty(root, moduleIds);
        continue;
      }
      const pending = this.lazyRootRefresh.take(root);
      const merged = new Set(moduleIds);
      pending.modules.forEach((id) => merged.add(id));
      await this.refreshRootModules(root, Array.from(merged), options);
    }
    // Unlock evaluation follows execution mutations, but never blocks the
    // visible module patch or an unrelated route transition.
    if (this.workspaceLevel === "dispatch" && this.lastDispatchData) {
      void this.syncAchievementUnlocks(this.lastDispatchData).catch((error) => console.error("[Smart WorkSpace] achievement sync failed", error));
    }
  }

  private scheduleDataRefresh(path?: string): void {
    if (!this.backgroundTasks.active) return;
    if (path) {
      const normalized = normalizePath(path);
      diaryIndexFor(this.app).invalidate(normalized);
      calendarIndexFor(this.app).invalidate(normalized, this.settings);
      todoReminderIndexFor(this.app).invalidate(normalized);
      markdownCacheFor(this.app).invalidate(normalized);
      if (!this.refreshCoordinator.mark(normalized, this.settings)) return;
    }
    window.clearTimeout(this.dataRefreshTimer);
    this.dataRefreshTimer = window.setTimeout(() => {
      this.dataRefreshTimer = 0;
      this.runBackground("data-refresh", async (active) => {
        if (!active()) return;
        const ids = new Set<SmartModuleId>();
        const dirty = this.refreshCoordinator.flush();
        this.markWorkspaceCachesDirty(dirty.domains);
        if (dirty.domains.has("diary")) ids.add("today-todos");
        if (dirty.domains.has("projects")) ["today-todos", "due-decisions"].forEach((id) => ids.add(id as SmartModuleId));
        if (dirty.domains.has("decisions")) ids.add("due-decisions");
        if (dirty.domains.has("habits")) ids.add("today-todos");
        if ((dirty.domains.has("diary") || dirty.domains.has("habits") || dirty.domains.has("calendar")) && this.workspaceLevel === "calendar") await this.refreshCalendarView();
        else if (this.workspaceLevel === "review" && (dirty.domains.has("diary") || dirty.domains.has("projects") || dirty.domains.has("decisions"))) await this.refreshReviewView();
        else if (dirty.domains.has("journey") && this.workspaceLevel === "journey") await this.refreshHomepage();
        else if (this.workspaceLevel === "statistics" && dirty.domains.size > 0) await this.refreshStatisticsView();
        else if (ids.size > 0) await this.refreshHomepageModules(Array.from(ids));
      });
    }, 650);
  }

  beginManagedWrite(...paths: Array<string | null | undefined>): void {
    const domains = new Set<string>();
    paths.filter((path): path is string => Boolean(path)).forEach((path) => {
      const normalized = normalizePath(path);
      this.refreshCoordinator.beginManagedWrite(normalized);
      if (normalized.startsWith(`${normalizePath(this.settings.diaryFolder).replace(/\/$/, "")}/`)) domains.add("diary");
      if (normalized.startsWith(`${normalizePath(this.settings.projectFolder).replace(/\/$/, "")}/`)) domains.add("projects");
      if (normalized.startsWith(`${normalizePath(this.settings.decisionFolder).replace(/\/$/, "")}/`)) domains.add("decisions");
      if (normalized.startsWith(`${normalizePath(this.settings.opinionFolder).replace(/\/$/, "")}/`) || normalized === normalizePath(THOUGHT_MATERIAL_STORE_PATH)) domains.add("decisions");
      if (normalized === normalizePath(this.settings.journeyFilePath) || normalized === normalizePath(this.settings.achievementDefinitionPath)) domains.add("journey");
      if (normalized === normalizePath(habitRegistryPath(this.settings)) || normalized === normalizePath(this.settings.dailyTaskTemplatePath)) domains.add("habits");
    });
    this.markWorkspaceCachesDirty(domains);
  }

  private diaryPath(date = formatDate(new Date())): string {
    return normalizePath(`${this.settings.diaryFolder}/${date}.md`);
  }

  async openSmartHomepage(mode: SmartOpenMode = "keep"): Promise<void> {
    if (this.openingHomepage) return;
    this.openingHomepage = true;
    try {
      const existing = this.app.workspace.getLeavesOfType(SMART_WORKSPACE_VIEW)[0]
        ?? this.app.workspace.getLeavesOfType(LEGACY_SMART_HOMEPAGE_VIEW)[0];
      if (existing) {
        if (existing.view.getViewType() === LEGACY_SMART_HOMEPAGE_VIEW) {
          await existing.setViewState({ type: SMART_WORKSPACE_VIEW, active: true });
        }
        this.app.workspace.setActiveLeaf(existing, { focus: true });
        await this.app.workspace.revealLeaf(existing);
        await this.refreshHomepage(this.workspaceLevel === "closeout"
          ? { skipModuleRefreshWait: true, supersedeActive: true } : {});
        return;
      }

      let leaf: WorkspaceLeaf;
      if (mode === "replace-all") {
        const leaves = mainWorkspaceLeaves(this.app.workspace);
        leaves.slice(1).forEach((rootLeaf) => rootLeaf.detach());
        leaf = this.app.workspace.getLeaf(false);
      } else if (mode === "replace-current") {
        leaf = this.app.workspace.getLeaf(false);
      } else {
        leaf = this.app.workspace.getLeaf("tab");
      }

      await leaf.setViewState({ type: SMART_WORKSPACE_VIEW, active: true });
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      await this.app.workspace.revealLeaf(leaf);
    } finally {
      this.openingHomepage = false;
    }
  }

  async notify(title: string, body: string, action: SmartNotificationAction = "homepage"): Promise<void> {
    if (action === "flashnote") {
      await this.showFlashnoteCaptureWindow("reminder", body, createFlashnotePendingToken(), "notification");
      return;
    }
    const result = await sendSmartNotification(
      title,
      body,
      this.settings.useSystemNotifications,
      this.notificationIdentity(action),
      () => void (action === "review" ? this.revealReview() : this.revealHomepage())
    );
    if (!result.system && result.reason) {
      console.warn(`[Smart WorkSpace] notification fallback: ${result.reason}`);
    }
  }

  mailCredentialStatus(): { storageAvailable: boolean; saved: boolean; updatedAt: number } {
    return {
      storageAvailable: mailCredentialStorageAvailable(),
      saved: hasMatchingMailCredential(this.mailCredentialState, this.settings),
      updatedAt: this.mailCredentialState.updatedAt
    };
  }

  async saveMailAuthorizationCode(secret: string): Promise<void> {
    validateSmtpConfiguration(this.settings);
    this.mailCredentialState = {
      encryptedSecret: encryptMailSecret(secret),
      fingerprint: mailCredentialFingerprint(this.settings),
      updatedAt: Date.now()
    };
    await this.saveSettings();
  }

  async clearMailAuthorizationCode(): Promise<void> {
    this.mailCredentialState = { ...DEFAULT_MAIL_CREDENTIAL_STATE };
    await this.saveSettings();
  }

  async testMailReminder(): Promise<void> {
    const secret = decryptMailSecret(this.mailCredentialState, this.settings);
    await sendLocalSmtpMail(this.settings, secret, {
      subject: "[Smart WorkSpace] 本地邮件提醒测试",
      body: `Smart WorkSpace 本地邮件提醒已连接成功。\n\n发送时间：${new Date().toLocaleString()}\n该功能仅在 Obsidian 运行时执行。`
    });
    new Notice("测试邮件已发送，请检查收件箱。", 5000);
  }

  async sendTodoReminderEmail(todoText: string, reminderAt: string, description = ""): Promise<void> {
    const secret = decryptMailSecret(this.mailCredentialState, this.settings);
    await sendLocalSmtpMail(this.settings, secret, todoReminderMailMessage(todoText, reminderAt, description));
  }

  reportMailReminderFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[Smart WorkSpace] local mail reminder failed", error);
    const now = Date.now();
    if (now - this.lastMailReminderErrorNoticeAt < 15 * 60_000) return;
    this.lastMailReminderErrorNoticeAt = now;
    new Notice(`邮件提醒发送失败：${message}`, 8000);
  }

  async openFocusedFlashnoteCapture(
    initialValue = "",
    pendingToken = createFlashnotePendingToken(),
    source: FlashnoteCaptureSource = "global-shortcut",
    errorMessage = "",
    target: QuickCaptureTarget = "flashnote",
    todoReminder?: TodoReminderDraft
  ): Promise<void> {
    await this.showFlashnoteCaptureWindow("manual", "", pendingToken, source, initialValue, errorMessage, target, todoReminder);
  }

  protected async rememberDiary(preferences: DiaryPreferences): Promise<void> {
    Object.assign(this.settings, preferences);
    await this.saveSettings();
  }
  protected hasFlashnoteDiary(): boolean { return this.settings.diaryFolder !== undefined; }
  protected openFlashnoteDiarySettings(): void { this.openFocusSettings(); }

  private flashnoteUnavailable(): string | undefined {
    if (this.settings.flashnoteEnabled === false) {
      new Notice(t("settings.quickCaptureOff"));
      return t("flashnote.disabled");
    }
    if (FOCUS_BRIDGE_ONLY_BUILD || this.hasFlashnoteDiary()) return;
    const message = createFragment();
    message.append(t("settings.journalNotSet") + " ");
    const button = createEl("button");
    button.textContent = t("settings.configureJournal");
    message.append(button);
    const notice = new Notice(message, 10000);
    (button.closest(".notice") ?? notice.containerEl).classList.add("sws-flashnote-diary-notice");
    button.onclick = () => { notice.hide(); this.openFlashnoteDiarySettings(); };
    return t("settings.journalNotSet");
  }

  async showFlashnoteCaptureWindow(
    mode: "manual" | "reminder",
    body: string,
    pendingToken: string,
    source: FlashnoteCaptureSource,
    initialValue = "",
    errorMessage = "",
    target: QuickCaptureTarget = mode === "reminder" ? "flashnote" : "flashnote",
    todoReminder?: TodoReminderDraft
  ): Promise<void> {
    if (target === "flashnote" && (mode === "reminder" && !this.settings.flashnoteEnabled || this.flashnoteUnavailable())) return;
    const identity = await this.flashnoteCaptureIdentityPaths();
    const result = await this.flashnoteCaptureWindow.show({
      mode,
      displayName: localizeDefaultText("flashnote.defaultName", this.settings.flashnoteDisplayName || DEFAULT_SETTINGS.flashnoteDisplayName),
      title: localizeDefaultText("flashnote.defaultTitle", this.settings.flashnoteCaptureTitle),
      body,
      hint: localizeDefaultText("flashnote.defaultHint", this.settings.flashnoteCaptureHint),
      imagePath: identity.primaryPath,
      fallbackImagePath: identity.fallbackPath,
      identityMode: identity.mode,
      identitySourceKind: identity.sourceKind,
      organizationLabel: this.settings.quickCaptureOrganizationLabel,
      initialValue,
      errorMessage,
      token: pendingToken,
      source,
      target,
      todoReminder,
      flashnoteOnly: FOCUS_BRIDGE_ONLY_BUILD,
    });
    if (result.kind !== "unavailable") return;
    if (mode === "reminder") {
      const notificationContext = captureWindowContext();
      bringObsidianToFront();
      this.openFlashnoteModal(notificationContext, initialValue, pendingToken, source);
      return;
    }
    bringObsidianToFront();
    // A manual recovery may carry a non-flashnote target. Never route that
    // draft into the flashnote modal, which would silently write it to the
    // wrong canonical owner. Keep the pending target on disk and let the next
    // retry via the configured shortcut reopen the Quick Capture selector.
    if (target === "flashnote") {
      new Notice(errorMessage || t("flashnote.fallback"), 7000);
      this.openFlashnoteModal(undefined, initialValue, pendingToken, source);
    } else {
      new Notice(`⚠ ${target === "todo" ? "待办" : "实录"}小窗不可用，原文已保留。重新打开闪念即可继续。`, 8000);
    }
  }

  private async handleFlashnoteCaptureUnavailable(
    reason: string,
    draft?: FocusedFlashnoteDraft
  ): Promise<void> {
    if (!draft?.value.trim()) {
      console.error("[Smart WorkSpace] flashnote capture window stopped", reason);
      return;
    }
    await this.flashnotePendingStore.persist(draft.token, draft.value, draft.source, draft.target, draft.todoReminder);
    bringObsidianToFront();
    if (draft.target === "flashnote") {
      new Notice("⚠ 输入窗口异常退出，原文已保留并打开安全回退输入框。", 8000);
      this.openFlashnoteModal(undefined, draft.value, draft.token, "recovery");
    } else {
      new Notice(`⚠ 输入窗口异常退出，${draft.target === "todo" ? "待办" : "实录"}原文已保留。重新打开闪念即可继续。`, 8000);
    }
  }

  private async commitFlashnoteCaptureWindow(event: FocusedFlashnoteSubmitEvent): Promise<void> {
    const value = event.value.trim();
    if (!value) return;
    if (this.completedQuickCaptureTokens.has(event.token) || this.inFlightQuickCaptureTokens.has(event.token)) return;
    this.inFlightQuickCaptureTokens.add(event.token);
    try {
      const target = FOCUS_BRIDGE_ONLY_BUILD ? "flashnote" : event.target ?? "flashnote";
      let savedPath = "";
      if (target === "todo") {
        const reminder = reminderDraftFromValue(event.reminderAt ?? "");
        const reminderAt = reminder && serializeReminderDraft(reminder);
        if (!reminder || !reminderAt || reminder.date !== event.date) throw new Error("待办提醒日期或时间无效");
        const targetPath = this.diaryPath(reminder.date);
        if (await this.isPathClosed(targetPath)) throw new Error("目标日期已收卷，待办暂不可写");
        this.beginManagedWrite(targetPath);
        await appendTodoDetails(this.app, this.settings, {
          title: value, description: "", quantity: null, important: false, children: [], reminderAt
        }, reminder.date);
        this.invalidateCalendarData(targetPath);
      }
      else if (target === "record") { if (await this.isPathClosed(this.diaryPath())) throw new Error("今日已收卷，实录暂不可写"); this.beginManagedWrite(this.diaryPath()); await appendTodayRecord(this.app, this.settings, value); }
      else savedPath = (await this.addFlashnote(value, { pendingToken: event.token, source: event.source })).file.path;
      await this.flashnotePendingStore.remove(event.token);
      this.completedQuickCaptureTokens.add(event.token);
      this.flashnoteCaptureWindow.showSuccess(event.token, "✓ " + (target === "todo" ? t("flashnote.taskCreated") : target === "record" ? t("flashnote.recordWritten") : t("flashnote.written", { path: savedPath })));
      // A render failure after a canonical write must not invite a duplicate retry.
      if (target !== "flashnote") void this.refreshHomepageModules(["today-todos"]).catch((error) => console.error("[Smart WorkSpace] quick capture refresh failed", error));
    } catch (error) {
      if (!(error instanceof DiarySkipped)) console.error("[Smart WorkSpace] flashnote capture write failed", error);
      await this.flashnotePendingStore.persist(event.token, value, event.source, event.target ?? "flashnote", event.target === "todo" ? reminderDraftFromValue(event.reminderAt ?? "") ?? undefined : undefined);
      const failureMessage = (event.target ?? "flashnote") === "flashnote"
        ? (error instanceof DiarySkipped ? error.message : t("diary.entryFailed"))
        : `⚠ ${event.target === "todo" ? "待办" : "实录"}未写入，原文已保留，可重试`;
      if (!this.flashnoteCaptureWindow.showFailure(event.token, failureMessage)) {
        bringObsidianToFront();
        new Notice(`${failureMessage}。`, 8000);
        if ((event.target ?? "flashnote") === "flashnote") this.openFlashnoteModal(undefined, value, event.token, event.source);
      }
    } finally {
      this.inFlightQuickCaptureTokens.delete(event.token);
    }
  }

  private async recoverPendingFlashnote(): Promise<void> {
    const drafts = await this.flashnotePendingStore.list();
    const draft = FOCUS_BRIDGE_ONLY_BUILD
      ? drafts.find(item => item.target === "flashnote")
      : drafts[0];
    if (!this.backgroundTasks.active || !draft) return;
    await this.openFocusedFlashnoteCapture(
      draft.value,
      draft.token,
      "recovery",
      t("diary.draftRecovered"),
      draft.target,
      draft.todoReminder
    );
  }

  private async showFlashnoteWriteSuccessFallback(value: string): Promise<void> {
    const preview = value.replace(/\s+/g, " ").trim();
    await sendSmartNotification(
      "✓ 浮记已写入",
      `${formatTime(new Date())} · ${preview.length > 48 ? `${preview.slice(0, 48)}…` : preview}`,
      true,
      this.notificationIdentity("homepage")
    );
  }

  globalFlashnoteShortcutStatus(): { supported: boolean; registered: boolean; accelerator: string } {
    return {
      supported: this.globalFlashnoteShortcut.supported,
      registered: this.globalFlashnoteShortcut.registered,
      accelerator: this.globalFlashnoteShortcut.accelerator || this.settings.globalFlashnoteShortcut
    };
  }

  private flashnoteBridge: FlashnoteShortcutPort | null = null;
  get flashnoteShortcutPort(): FlashnoteShortcutPort {
    return this.flashnoteBridge ??= createFlashnoteShortcutBridge({
      controller: () => this.globalFlashnoteShortcut,
      read: () => ({ enabled: this.settings.globalFlashnoteShortcutEnabled, accelerator: this.settings.globalFlashnoteShortcut }),
      apply: value => {
        this.settings.globalFlashnoteShortcutEnabled = value.enabled;
        this.settings.globalFlashnoteShortcut = value.accelerator;
      },
      persist: () => this.saveSettings(),
      invoke: () => { void this.openFocusedFlashnoteCapture(); },
    });
  }

  async setGlobalFlashnoteShortcutEnabled(enabled: boolean): Promise<boolean> {
    return this.updateFlashnoteShortcutThroughBridge({ enabled });
  }

  async updateGlobalFlashnoteShortcut(accelerator: string): Promise<boolean> {
    return this.updateFlashnoteShortcutThroughBridge({ accelerator });
  }

  private async updateFlashnoteShortcutThroughBridge(patch: { enabled?: boolean; accelerator?: string }): Promise<boolean> {
    try {
      const ok = await this.flashnoteShortcutPort.update(patch);
      if (!ok) new Notice(t("flashnote.shortcutSaveError"), 6000);
      return ok;
    } catch (error) {
      new Notice(t("settings.captureShortcutError", { error: error instanceof Error ? error.message : String(error) }), 8000);
      return false;
    }
  }

  syncFlashnoteShortcut(): void {
    if (this.settings.flashnoteEnabled) this.registerGlobalFlashnoteShortcut();
    else this.globalFlashnoteShortcut.disable();
  }

  private registerGlobalFlashnoteShortcut(): void {
    if (!this.settings.flashnoteEnabled || !this.settings.globalFlashnoteShortcutEnabled) return;
    const result = this.globalFlashnoteShortcut.enable(this.settings.globalFlashnoteShortcut, () => void this.openFocusedFlashnoteCapture());
    if (!result.ok && Platform.isWin) this.noticeGlobalShortcutFailure(result.reason);
  }

  globalFocusShortcutStatus(): { supported: boolean; registered: boolean; accelerator: string } {
    return { supported: this.globalFocusShortcut.supported, registered: this.globalFocusShortcut.registered, accelerator: this.globalFocusShortcut.accelerator || this.settings.globalFocusShortcut };
  }

  async setGlobalFocusShortcutEnabled(enabled: boolean): Promise<boolean> {
    if (!enabled) { this.globalFocusShortcut.disable(); this.settings.globalFocusShortcutEnabled = false; await this.saveSettings(); return true; }
    const result = this.globalFocusShortcut.enable(this.settings.globalFocusShortcut, () => this.openGlobalFocusShortcut());
    if (!result.ok) { this.noticeFocusShortcutFailure(result.reason); return false; }
    this.settings.globalFocusShortcutEnabled = true; this.settings.globalFocusShortcut = result.accelerator; await this.saveSettings(); return true;
  }

  async updateGlobalFocusShortcut(raw: string): Promise<boolean> {
    const accelerator = normalizeGlobalShortcut(raw);
    if (!accelerator) { new Notice(t("focus.shortcutInvalid"), 5000); return false; }
    if (this.settings.globalFocusShortcutEnabled) {
      const result = this.globalFocusShortcut.replace(accelerator, () => this.openGlobalFocusShortcut());
      if (!result.ok) { this.noticeFocusShortcutFailure(result.reason); return false; }
    }
    this.settings.globalFocusShortcut = accelerator; await this.saveSettings(); return true;
  }

  private registerGlobalFocusShortcut(): void {
    if (!this.settings.globalFocusShortcutEnabled) return;
    const result = this.globalFocusShortcut.enable(this.settings.globalFocusShortcut, () => this.openGlobalFocusShortcut());
    if (!result.ok && Platform.isWin) this.noticeFocusShortcutFailure(result.reason);
  }

  private openGlobalFocusShortcut(): void {
    // The native Focus window is independent of the Obsidian workspace. A
    // global shortcut must reveal that window without restoring the main app.
    this.openGenericFocusLauncher();
  }

  private noticeFocusShortcutFailure(reason?: "unsupported" | "invalid" | "unavailable"): void {
    new Notice(t(reason === "unsupported" ? "focus.shortcutUnsupported"
      : reason === "invalid" ? "focus.shortcutInvalid" : "focus.shortcutConflict"), 6000);
  }

  private noticeGlobalShortcutFailure(reason?: "unsupported" | "invalid" | "unavailable"): void {
    new Notice(t(reason === "unsupported" ? "flashnote.shortcutUnsupported"
      : reason === "invalid" ? "flashnote.shortcutInvalid" : "flashnote.shortcutConflict"), 6000);
  }

  async testNotification(): Promise<void> {
    await this.showFlashnoteCaptureWindow(
      "reminder",
      t("flashnote.reminderTest"),
      createFlashnotePendingToken(),
      "notification"
    );
  }

  openFlashnoteModal(
    notificationContext?: NotificationContext,
    initialValue = "",
    pendingToken = createFlashnotePendingToken(),
    source: FlashnoteCaptureSource = "modal"
  ): void {
    if (this.flashnoteUnavailable()) { restoreWindowAfterNotification(notificationContext); return; }
    if (!this.flashnoteModalGuard.acquire()) {
      restoreWindowAfterNotification(notificationContext);
      return;
    }
    try {
      new TextInputModal(
        this.app,
        localizeDefaultText("flashnote.defaultTitle", this.settings.flashnoteCaptureTitle),
        localizeDefaultText("flashnote.defaultHint", this.settings.flashnoteCaptureHint),
        true,
        async (value) => {
          const result = await this.addFlashnote(value, { pendingToken, source });
          new Notice(t("flashnote.written", { path: result.file.path }));
        },
        (submitted) => {
          this.flashnoteModalGuard.release();
          if (!submitted) void this.flashnotePendingStore.remove(pendingToken);
          restoreWindowAfterNotification(notificationContext);
        },
        {
          rows: 3,
          className: "sws-flashnote-modal",
          initialValue,
          keepOpenOnError: true,
          errorMessage: t("flashnote.writeFailed"),
          submitLabel: t("flashnote.save")
        }
      ).open();
    } catch (error) {
      this.flashnoteModalGuard.release();
      throw error;
    }
  }

  async openTodayDiaryModal(): Promise<void> {
    const file = await ensureTodayDiary(this.app, this.settings);
    const content = await this.app.vault.read(file);
    const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const parsed = extractFrontmatterValues(content);
    const original = { ...(cached ?? {}), ...parsed };
    const suggestions = await this.diaryRelaySuggestions(file.path);
    new DiaryRelayModal(
      this.app,
      original,
      suggestions,
      async (value) => {
        let nextFrontmatter: Record<string, unknown> = {};
        this.beginManagedWrite(file.path);
        await this.app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
          assertFrontmatter(frontmatter);
          const error = diaryPropertyCommitPatch(frontmatter, value);
          if (error) throw new Error(error);
          nextFrontmatter = { ...frontmatter };
        });
        await this.refreshHomepageModules(["today-todos"]);
        return nextFrontmatter;
      }
    ).open();
  }

  private async diaryRelaySuggestions(currentPath: string): Promise<{ 关键词: string[]; 人物: string[] }> {
    const counts = { 关键词: new Map<string, { count: number; recent: string }>(), 人物: new Map<string, { count: number; recent: string }>() };
    const entries = await diaryIndexFor(this.app).entries(this.settings);
    for (const entry of entries) {
      if (entry.file.path === currentPath) continue;
      const values = extractFrontmatterValues(entry.content);
      (["关键词", "人物"] as const).forEach((key) => {
        normalizeDiaryHandled(values[key]).forEach((value) => {
          const stat = counts[key].get(value) ?? { count: 0, recent: "" };
          stat.count++;
          stat.recent = entry.file.basename > stat.recent ? entry.file.basename : stat.recent;
          counts[key].set(value, stat);
        });
        const raw = values[key];
        const list = Array.isArray(raw) ? raw.map(propertyText) : propertyText(raw).split(/[、,，]/);
        list.map((value) => value.trim()).filter(Boolean).forEach((value) => {
          const stat = counts[key].get(value) ?? { count: 0, recent: "" };
          stat.count++;
          stat.recent = entry.file.basename > stat.recent ? entry.file.basename : stat.recent;
          counts[key].set(value, stat);
        });
      });
    }
    const rank = (map: Map<string, { count: number; recent: string }>) => Array.from(map.entries())
      .sort((a, b) => b[1].recent.localeCompare(a[1].recent) || b[1].count - a[1].count || a[0].localeCompare(b[0], "zh-Hans-CN"))
      .map(([value]) => value);
    return { 关键词: rank(counts.关键词), 人物: rank(counts.人物) };
  }

  async openRecordTempDraft(): Promise<void> {
    const today = formatDate(new Date());
    const content = await this.app.vault.cachedRead(await ensureTodayDiary(this.app, this.settings));
    const frontmatter = extractFrontmatterValues(content);
    if (frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true")) {
      await this.openFile(this.diaryPath(today));
      return;
    }
    this.beginManagedWrite(`Daily/临时稿/${today} 实录.md`);
    await this.openFile(await ensureRecordTempDraft(this.app, today));
    await this.refreshHomepageModules(["today-todos"]);
  }

  globalThoughtShortcutStatus(): { supported: boolean; registered: boolean; accelerator: string } {
    return { supported: this.globalThoughtShortcut.supported, registered: this.globalThoughtShortcut.registered,
      accelerator: this.globalThoughtShortcut.accelerator || this.settings.globalThoughtShortcut };
  }

  async setGlobalThoughtShortcutEnabled(enabled: boolean): Promise<boolean> {
    if (!enabled) { this.globalThoughtShortcut.disable(); this.settings.globalThoughtShortcutEnabled = false; await this.saveSettings(); return true; }
    const result = this.globalThoughtShortcut.enable(this.settings.globalThoughtShortcut, () => void this.openThoughtDesktop());
    if (!result.ok) { new Notice("思论全局快捷键无法注册，请检查系统占用或桌面支持。", 5000); return false; }
    this.settings.globalThoughtShortcutEnabled = true;
    this.settings.globalThoughtShortcut = result.accelerator;
    await this.saveSettings(); return true;
  }

  async updateGlobalThoughtShortcut(raw: string): Promise<boolean> {
    const accelerator = normalizeGlobalShortcut(raw);
    if (!accelerator) { new Notice("快捷键格式无效，请使用 Alt+Shift+W 这样的组合。", 5000); return false; }
    if (this.settings.globalThoughtShortcutEnabled) {
      const result = this.globalThoughtShortcut.replace(accelerator, () => void this.openThoughtDesktop());
      if (!result.ok) { new Notice("思论快捷键已被占用，原快捷键仍保留。", 5000); return false; }
    }
    this.settings.globalThoughtShortcut = accelerator;
    await this.saveSettings(); return true;
  }

  private registerGlobalThoughtShortcut(): void {
    if (!this.settings.globalThoughtShortcutEnabled) return;
    const result = this.globalThoughtShortcut.enable(this.settings.globalThoughtShortcut, () => void this.openThoughtDesktop());
    if (!result.ok && this.thoughtDesktop) new Notice("思论全局快捷键未注册，可在设置中修改。", 5000);
  }

  async openThoughtDesktop(): Promise<void> {
    if (!this.thoughtDesktop) { new Notice("当前平台暂不支持思论独立桌面窗口。"); return; }
    try { await this.thoughtDesktop.showLauncher(); }
    catch (error) { new Notice(`思论窗口未打开：${error instanceof Error ? error.message : String(error)}`, 6000); }
  }

  async openThoughtTitleModal(): Promise<void> {
    if (this.thoughtDesktop) { await this.openThoughtDesktop(); return; }
    const today = formatDate(new Date());
    const thoughtDrafts = this.app.vault.getMarkdownFiles()
      .filter((file) => isThoughtLibraryPath(file.path) && file.basename.startsWith(`${today} 思论-`))
      .sort((a, b) => b.stat.mtime - a.stat.mtime || a.path.localeCompare(b.path, "zh-Hans-CN"));
    const createDraft = () => {
      new ThoughtTitleModal(this.app, async (title) => {
        const file = await createThoughtLibraryFile(this.app, today, safeDraftTitle(title));
        this.beginManagedWrite(file.path);
        await this.openFile(file);
        await this.refreshHomepageModules(["today-todos"]);
      }).open();
    };
    if (thoughtDrafts.length === 0) {
      createDraft();
      return;
    }
    new ThoughtDraftPickerModal(
      this.app,
      thoughtDrafts.map((file) => ({ title: file.basename.replace(/^\d{4}-\d{2}-\d{2} 思论-/, ""), file })),
      async (draft) => { await this.openFile(draft.file); },
      createDraft
    ).open();
  }

  openTodoModal(): void {
    new TodayTodoCreateModal(this.app, async (value) => this.createTodayTodo(value)).open();
  }

  private async createTodayTodo(value: TodayTodoCreateValue): Promise<void> {
    if (value.repeat === "once") {
      await appendTodoDetails(this.app, this.settings, value, value.date);
      new Notice("待办已写入。");
      await this.refreshHomepageModules(["today-todos"]);
      return;
    }

    // Recurring definitions stay owned by the existing daily-task template;
    // Today only presents their generated occurrence. This keeps history and
    // future generation compatible with the established adapter.
    const existingTemplate = await readDailyTaskTemplate(this.app, this.settings, true);
    const template = existingTemplate ?? await ensureDailyTaskTemplate(this.app, this.settings);
    const parsed = new Date(`${value.date}T12:00:00`);
    const weekday = parsed.getDay() === 0 ? 7 : parsed.getDay();
    const kind = value.repeat === "daily" ? "daily" : value.repeat === "weekly" ? "weekly" : "interval-days";
    const rule = normalizeRecurrenceDraft({
      kind,
      interval: value.repeat === "custom" ? value.repeatInterval : 1,
      weekdays: kind === "weekly" ? [weekday] : [],
      anchorDate: value.date,
      activeFrom: value.date
    }, value.date);
    const recurrence = reviseRecurrence(undefined, rule, value.date, "daily");
    await createDailyTask(this.app, this.settings, {
      text: value.title,
      important: value.important,
      description: value.description,
      quantity: value.quantity,
      subtasks: (value.children ?? []).map((child) => ({ text: child.title, completed: false, quantity: child.quantity, indent: "    ", metadata: "" })),
      recurrence
    });
    void template;
    new Notice("重复待办已加入模板，将从计划日期起生成今日实例。");
    await this.refreshHomepageModules(["today-todos"]);
  }

  openProjectCreateModal(): void {
    const options = this.loadProjectCreateOptions();
    new ProjectCreateModal(this.app, options, async (value) => {
      await this.createProject(value);
    }).open();
  }

  openTodayProjectDispatch(project: ProjectItem): void {
    this.recordInteractionTrace({ event: "modal-open", surface: "workspace:dispatch", category: "execution", action: "project-dispatch", target: "project" });
    void currentProjectDispatchSnapshot(this.app, project).then((current) => {
      new ProjectReviewModal(this.app, current, async (selection) => {
        await commitTodayProjectDispatch(this.app, current, selection, todayDateOnly(), this.diaryPath());
        this.markWorkspaceCachesDirty(new Set(["diary"]));
        this.recordInteractionTrace({ event: "project-dispatch-submit", surface: "workspace:dispatch", category: "execution", action: "project-dispatch", target: "project", result: "success" });
        const scheduled = selection.checklistSources.length > 0 || Boolean(selection.adHocTitle.trim()) || Boolean(selection.metricQuota);
        new Notice(scheduled ? `${current.name} 已加入今日推进。` : `${current.name} 今日已确认不推进。`);
        if (this.workspaceLevel === "dispatch") await this.refreshHomepageModules(["today-todos"], { motion: "surface" });
        else await this.refreshHomepage();
      }, (submitted) => this.recordInteractionTrace({ event: "modal-close", surface: "workspace:dispatch", category: "execution", action: "project-dispatch", target: "project", result: submitted ? "success" : "cancel" })).open();
    }).catch((error) => {
      new Notice(error instanceof Error ? error.message : "读取项目清单失败，请重试。");
    });
  }

  /** Legacy compatibility: historical callers now enter the Today dispatch flow. */
  openProjectReview(project: ProjectItem): void {
    this.openTodayProjectDispatch(project);
  }

  async saveProjectProgressWeights(project: ProjectItem, weights: ProjectOverallWeights): Promise<void> {
    const metrics = Math.max(0, Math.min(1, Number.isFinite(weights.metrics) ? weights.metrics : 0.7));
    const todos = Math.max(0, Math.min(1, Number.isFinite(weights.todos) ? weights.todos : 0.3));
    const total = metrics + todos;
    const normalized = total > 0
      ? { metrics: metrics / total, todos: todos / total }
      : { metrics: 0.7, todos: 0.3 };
    const saved = await saveProjectWeights(this.app, project, normalized);
    project.sidecar.weights = { ...saved };
    project.overallWeights = { ...saved };
    this.markWorkspaceCachesDirty(new Set(["projects"]));
  }

  openProjectReviewInterval(project: ProjectItem): void {
    new TextInputModal(this.app, `项目审议周期 · ${project.name}`, "天数（1–365）", false, async (raw) => {
      const intervalDays = Math.trunc(Number(raw));
      if (!Number.isFinite(intervalDays) || intervalDays < 1 || intervalDays > 365) throw new Error("审议周期须为 1–365 天。");
      await updateProjectReview(this.app, project, { intervalDays });
      new Notice(`项目审议周期已设为 ${intervalDays} 天。`);
      if (this.workspaceLevel === "review") await this.refreshReviewView();
      else await this.refreshHomepage();
    }, undefined, { initialValue: String(project.sidecar.reviewPolicy.intervalDays), keepOpenOnError: true, errorMessage: "请输入 1–365 之间的整数。" }).open();
  }

  async completeTodayProjectAction(action: TodayProjectAction, completed: boolean): Promise<void> {
    if (action.kind === "checklist") await setChecklistProjectActionCompleted(this.app, action, completed);
    else if (action.kind === "ad-hoc") await setPersistedProjectActionCompleted(this.app, todayDateOnly(), action.id, completed);
    else if (action.kind === "metric-quota") await setMetricQuotaActionAcknowledged(this.app, todayDateOnly(), action.id, completed);
    else return;
    this.recordInteractionTrace({ event: "project-action-toggle", surface: "workspace:dispatch", category: "execution", action: completed ? "complete" : "reopen", target: "project-action", result: "success" });
    await this.refreshHomepageModules(["today-todos"], { motion: "surface" });
  }

  openTodayProjectMetricRecord(action: TodayProjectAction): void {
    const project = this.lastDispatchData?.projects.find((item) => item.stableId === action.projectId);
    const metric = project?.metrics.find((item) => item.id === action.metricId);
    if (!project || !metric) {
      new Notice("项目或指标已变化，请刷新后重试。");
      return;
    }
    if (metric.focusAutoTrack || (action.kind === "metric-quota" && focusMetricUnitSeconds(metric.unit) !== null)) {
      new Notice("时间配额只能由已绑定的 Focus 专注增加；如尚未绑定，请先在项目指标中开启 Focus 自动累计。");
      return;
    }
    const allowSetToday = action.kind === "metric-quota" && metric.aggregate === "sum";
    new NumericMetricRecordModal(this.app, project, metric, async (value, note, mode) => {
      const writeMode = mode === "set" || (action.status === "completed" && metric.aggregate !== "sum") ? "edit" : "normal";
      await writeProjectMetric(this.app, project, metric, todayDateOnly(), value, note, writeMode);
      this.recordInteractionTrace({ event: "metric-record", surface: "workspace:dispatch", category: "execution", action: writeMode === "edit" ? "edit" : "record", target: "metric", result: "success" });
      new Notice(writeMode === "edit" ? `${metric.name} 今日当前值已更新。` : `${metric.name} 已增加记录。`);
      await this.refreshHomepageModules(["today-todos"]);
    }, { allowSetToday, todayValue: action.todayDelta ?? 0 }).open();
  }

  openProjectMetricEditor(project: ProjectItem, metric: NumericMetricDefinition | null): void {
    const editor = new ProjectMetricEditModal(this.app, project, metric?.id ?? null, async (next, primaryMetricId) => {
      this.beginManagedWrite(project.sidecar.migration.backupPath);
      const featured = primaryMetricId ? [primaryMetricId, ...project.featuredMetricIds.filter((id) => id !== primaryMetricId)] : project.featuredMetricIds;
      const start = performance.now();
      // The modal must not close until the canonical sidecar write commits.
      await saveProjectMetrics(this.app, project, next, featured);
      const committedAt = performance.now();
      this.markWorkspaceCachesDirty(new Set(["projects"]));
      const validIds = new Set(next.map((item) => item.id));
      const updatedProject: ProjectItem = {
        ...project, metrics: next,
        featuredMetricIds: [...new Set(featured)].filter((id) => validIds.has(id)).slice(0, 2),
        metricEvaluations: evaluateProjectMetrics(next, project.metricRecords, todayDateOnly())
      };
      this.dossierTabs.set(project.file.path, "数据");
      if (primaryMetricId) this.dossierMetricSelection.set(project.file.path, primaryMetricId);
      if (this.lastDossierData?.type === "project" && this.lastDossierData.project.file.path === project.file.path) {
        this.lastDossierData = { ...this.lastDossierData, project: updatedProject };
      }
      let patched = false;
      if (this.workspaceLevel === "dossiers" && this.dossierTarget?.file.path === project.file.path) {
        for (const root of this.connectedRoots()) {
          if (!this.isRootActive(root)) { this.lazyRootRefresh.markFull(root); continue; }
          patched = patchProjectMetricsFromData(this, root, updatedProject) || patched;
        }
      }
      if (!patched) {
        if (this.workspaceLevel === "dossiers" && this.dossierTarget?.file.path === project.file.path && this.lastDossierData?.type === "project")
          await this.patchDossierViewState(project.file);
        else await this.openDossier("项目", project.file, undefined, "数据");
      }
      console.debug("[Smart WorkSpace] metric-create", {
        saveMs: Math.round(committedAt - start), displayMs: Math.round(performance.now() - committedAt), targeted: patched
      });
    }, (selected) => {
      new ConfirmActionModal(this.app, "删除指标", `确认从项目中移除「${selected.name}」？历史记录仍保留。`, "删除指标", async () => {
        await deleteProjectMetric(this.app, project, selected.id);
        await clearTodayProjectActionReferences(this.app, project.stableId, selected.id);
        const next = project.metrics.find((item) => item.id !== selected.id)?.id;
        if (next) this.dossierMetricSelection.set(project.file.path, next); else this.dossierMetricSelection.delete(project.file.path);
        this.dossierTabs.set(project.file.path, "数据");
        editor.close();
        new Notice(`已删除指标「${selected.name}」。`);
        await this.refreshHomepage();
      }).open();
    });
    editor.open();
  }

  openProjectCoverEditor(project: ProjectItem): void {
    new ProjectCoverEditorModal(this.app, project.cover, async (cover) => {
      await updateProjectPresentation(this.app, project, project.description, cover);
      await this.refreshHomepage();
    }, this.settings.projectCoverImageFolder).open();
  }

  openProjectMetricRecord(project: ProjectItem, metric: NumericMetricDefinition): void {
    if (metric.focusAutoTrack) { new Notice("Focus 自动累计指标只能由专注会话更新。"); return; }
    new NumericMetricRecordModal(this.app, project, metric, async (value, note) => {
      await writeProjectMetric(this.app, project, metric, todayDateOnly(), value, note, "normal");
      this.recordInteractionTrace({ event: "metric-record", surface: "dossier:data", category: "execution", action: "record", target: "metric", result: "success" });
      new Notice(`${metric.name} 已记录。`);
      this.dossierTabs.set(project.file.path, "数据");
      this.dossierMetricSelection.set(project.file.path, metric.id);
      await this.refreshHomepage();
      if (this.workspaceLevel !== "dossiers" || this.dossierTarget?.file.path !== project.file.path) {
        await this.openDossier("项目", project.file, undefined, "数据");
      }
    }).open();
  }

  openProjectEditModal(project: ProjectItem): void {
    const options = this.loadProjectCreateOptions();
    const root = normalizePath(this.settings.projectFolder).replace(/\/$/, "");
    const parentPath = normalizePath(project.file.parent?.path ?? "");
    const folder = parentPath.startsWith(`${root}/`) ? parentPath.slice(root.length + 1) : "";
    const modal = new ProjectCreateModal(this.app, options, async (value) => {
      const targetFolder = normalizePath(`${root}/${value.folder}`);
      const previousDueDate = project.dueDate ? formatDate(project.dueDate) : "";
      const nextDueDate = value.dueDate.trim();
      const deadlineEvent = projectDeadlineChangedEvent(project.stableId, todayDateOnly(), previousDueDate, nextDueDate);
      const safeName = value.name.replace(/[\\/:*?"<>|]/g, "-");
      const targetPath = normalizePath(`${targetFolder}/${safeName}.md`);
      if (targetPath !== project.file.path) {
        const occupied = this.app.vault.getAbstractFileByPath(targetPath);
        if (occupied) throw new Error(`目标路径已存在：${targetPath}`);
      }
      this.beginManagedWrite(project.file.path, targetPath);
      if (legacyDailyTodoFenceEnabled(this.app.vault.adapter)) {
        await editProjectDetails(this.app, project, value, targetPath, todayDateOnly());
        this.recordInteractionTrace({ event: "project-edit", surface: "workspace:projects", category: "management", action: deadlineEvent ? "edit-with-deadline" : "edit", target: "project", result: "success" });
        await this.refreshHomepage();
        await this.openDossier("项目", project.file);
        return;
      }
      await this.app.vault.adapter.mkdir(targetFolder);
      await updateProjectProperties(this.app, project.file, buildProjectUpdateFrontmatter(value));
      if (targetPath !== project.file.path) await this.app.fileManager.renameFile(project.file, targetPath);
      if (targetPath !== project.sidecar.bodyPath) await updateProjectStoragePaths(this.app, project.stableId, targetPath);
      await updateProjectPresentation(this.app, project, value.description, value.coverKind === "image"
        ? { kind: "image", path: value.coverPath }
        : projectIconCover(value.coverIcon, value.coverTone));
      if (deadlineEvent) await upsertProjectMachineEvent(this.app, project.stableId, deadlineEvent);
      this.recordInteractionTrace({ event: "project-edit", surface: "workspace:projects", category: "management", action: deadlineEvent ? "edit-with-deadline" : "edit", target: "project", result: "success" });
      await this.refreshHomepage();
      await this.openDossier("项目", project.file);
    }, {
      name: project.name,
      folder,
      type: project.type,
      nature: project.nature,
      parent: project.linkTargets[0] ?? "",
      startDate: project.startDate ? formatDate(project.startDate) : formatDate(new Date()),
      dueDate: project.dueDate ? formatDate(project.dueDate) : "",
      description: project.description,
      coverKind: project.cover.kind,
      coverIcon: project.cover.icon ?? "folder-kanban",
      coverTone: project.cover.tone,
      coverPath: project.cover.path ?? ""
    }, () => {
      const projects = this.lastProjectWorkspaceData?.projects ?? this.lastDispatchData?.projects ?? [];
      const hasChildren = projects.some((candidate) => candidate.stableId !== project.stableId && candidate.linkTargets.some((target) => target === project.name || target.endsWith(`/${project.name}`)));
      if (hasChildren) { new Notice(`无法删除「${project.name}」：请先处理子项目。`); return; }
      new ConfirmActionModal(this.app, "删除项目", `确认删除项目「${project.name}」？项目正文、待办和 sidecar 将移入系统回收站；外部封面图片会保留。`, "删除项目", async () => {
        await trashProjectStorage(this.app, { bodyPath: project.file.path, taskPath: project.taskPath, projectId: project.stableId });
        await clearTodayProjectActionReferences(this.app, project.stableId);
        this.dossierTabs.delete(project.file.path);
        this.dossierMetricSelection.delete(project.file.path);
        if (this.dossierTarget?.file.path === project.file.path) this.dossierTarget = null;
        modal.close();
        new Notice(`项目「${project.name}」已移入回收站。`);
        await this.setWorkspaceLevel("projects");
      }).open();
    }, () => this.openProjectCoverEditor(project));
    modal.open();
  }

  private loadProjectCreateOptions(): ProjectCreateOptions {
    const projects = this.lastProjectWorkspaceData?.projects ?? this.lastDispatchData?.projects ?? [];
    const types = Array.from(new Set(projects.map((p) => p.type).filter(Boolean)));
    if (types.length === 0) types.push("阅读");
    const natures = Array.from(new Set(["普通项目", "主项目", ...projects.map((p) => p.nature).filter(Boolean)]));
    const names = projects.map((p) => p.name).filter(Boolean);
    return {
      types,
      natures,
      projects: names,
      folders: Array.from(new Set(projects.map((project) => {
        const root = normalizePath(this.settings.projectFolder).replace(/\/$/, "");
        const parent = normalizePath(project.file.parent?.path ?? "");
        return parent.startsWith(`${root}/`) ? parent.slice(root.length + 1) : "";
      }).filter(Boolean)))
    };
  }

  private async createProject(value: ProjectCreateValue): Promise<void> {
    const file = await createProjectFile(this.app, this.settings, value);
    if (!file) {
      new Notice("项目创建失败。");
      return;
    }
    new Notice(`项目「${file.basename}」已创建。`);
    await this.refreshHomepage();
    await this.openDossier("项目", file);
  }


  openSubTodoModal(todo: TodayTodo): void {
    new SubtaskInputModal(
      this.app,
      todo.text,
      async (value) => {
        await this.addSubTodo(todo, value);
      }
    ).open();
  }

  openTodoReminderModal(todo: TodayTodo): void {
    new TodoReminderModal(
      this.app,
      todo.text,
      defaultReminderForTodo(todo, {
        diaryFolder: this.settings.diaryFolder,
        selectedDate: this.calendarSelectedDate,
        selectedPath: diaryPathForDate(this.settings, this.calendarSelectedDate)
      }),
      async (value) => {
        await this.setTodoReminder(todo, value);
      }
    ).open();
  }

  async openDailyTasksModal(focusTaskId = ""): Promise<void> {
    try {
      const template = await loadDailyTaskTemplate(this.app, this.settings, true);
      new DailyTasksModal(this.app, template.tasks, {
        update: async (task, value) => {
          this.beginManagedWrite(this.settings.dailyTaskTemplatePath);
          return updateDailyTask(this.app, this.settings, task.id, value, task.raw);
        },
        remove: async (task) => {
          this.beginManagedWrite(this.settings.dailyTaskTemplatePath);
          return removeDailyTask(this.app, this.settings, task.id, task.raw);
        },
        create: async (value) => {
          this.beginManagedWrite(this.settings.dailyTaskTemplatePath);
          return createDailyTask(this.app, this.settings, value);
        }
      }, focusTaskId).open();
    } catch (error) { new Notice(String(error), 7000); }
  }

  async repairTodayDailyTasks(): Promise<void> {
    this.beginManagedWrite(this.diaryPath(), this.settings.dailyTaskTemplatePath);
    const result = await reconcileTodayDailyTasks(this.app, this.settings);
    if (result.missingTemplate) {
      new Notice(`每日任务模板不存在：${this.settings.dailyTaskTemplatePath}。没有创建空模板，也没有改动今日任务。`, 7000);
      return;
    }
    new Notice(result.addedIds.length ? `已补齐 ${result.addedIds.length} 项今日每日任务。` : "今日每日任务已经齐全。");
    if (result.addedIds.length) await this.refreshHomepageModules(["today-todos"]);
  }

  async openHabitCreateModal(): Promise<void> {
    new Notice("旧习惯档案只读；请使用工作区右上角独立习惯系统。");
  }

  async addFlashnote(
    value: string,
    options: { pendingToken?: string; source?: FlashnoteCaptureSource } = {}
  ): Promise<FlashnoteWriteResult> {
    const captured = value.trim();
    if (!captured) throw new Error("浮记内容为空，未写入");
    const pendingToken = options.pendingToken ?? createFlashnotePendingToken();
    await this.flashnotePendingStore.persist(pendingToken, captured, options.source ?? "modal");
    const unavailable = this.flashnoteUnavailable();
    if (unavailable) throw new Error(unavailable);
    const now = new Date();
    let result: FlashnoteWriteResult;
    if (FOCUS_BRIDGE_ONLY_BUILD) {
      const prompt = new DiaryPrompt(this.app, () => this.settings, "flashnote", now,
        () => flashnoteEntry(this.settings, captured, now), preferences => this.rememberDiary(preferences));
      const request = await confirmFlashnote(this.app, prompt, visible => {
        this.flashnoteCaptureWindow?.setDiaryReview(pendingToken, visible);
        if (visible) bringObsidianToFront();
      });
      if (!this.backgroundTasks.active) throw new DiarySkipped();
      this.beginManagedWrite(request.path);
      result = await appendApprovedFlashnote(this.app, this.settings, request);
    } else {
      this.beginManagedWrite(flashnotePath(this.settings, now));
      result = await appendFlashnote(this.app, this.settings, captured, now);
    }
    this.reminderState.lastFlashnoteAt = Date.now();
    try {
      await this.saveReminderState();
    } catch (error) {
      console.error("[Smart WorkSpace] failed to save flashnote completion time", error);
    }
    await this.flashnotePendingStore.remove(pendingToken);
    if (this.workspaceLevel === "statistics") await this.refreshStatisticsView();
    return result;
  }

  async addTodo(value: string, options: { silent?: boolean; skipRefresh?: boolean; stableId?: string; date?: string } = {}): Promise<void> {
    if (await this.isPathClosed(this.diaryPath())) {
      if (options.skipRefresh) throw new Error("今日已收卷，不能再新增待办");
      return;
    }
    this.beginManagedWrite(this.diaryPath());
    await appendTodo(this.app, this.settings, value, options.stableId, options.date);
    if (!options.silent) new Notice("待办已写入。");
    // The inline quick-create path stages its own immediate projection and
    // serializes Sidecar writes, then refreshes once after the batch.
    if (!options.skipRefresh) await this.refreshHomepageModules(["today-todos"]);
  }

  /** Instant progress preview from canonical cached scoring facts; never saves speculative values. */
  previewTodayTodoCompletion(todo: TodayTodo, completed: boolean | null): void {
    if (!todo.stableId) return;
    const children = todo.children.length ? todo.children : [];
    const leaves = children.length
      ? children.map((child) => ({
        id: child.stableId ?? "",
        previous: todo.bulkCompletionUndo?.children.find((entry) => entry.id === child.stableId)
      }))
      : [{ id: todo.stableId, previous: undefined }];
    for (const { id, previous } of leaves) {
      if (!id) continue;
      if (completed === null) this.pendingTodayCompletionPreviews.delete(id);
      else this.pendingTodayCompletionPreviews.set(id, completed ? 1 : previous ? childProgress(previous) : 0);
    }
    this.paintTodayCompletionPreview();
  }

  previewTodaySubTodoCompletion(child: TodaySubTodo, completed: boolean | null): void {
    if (!child.stableId) return;
    if (completed === null) this.pendingTodayCompletionPreviews.delete(child.stableId);
    else this.pendingTodayCompletionPreviews.set(child.stableId, completed ? 1 : 0);
    this.paintTodayCompletionPreview();
  }

  private paintTodayCompletionPreview(): void {
    const report = this.lastDispatchData?.report;
    if (!report || report.closed) return;
    let items = report.todayProgress.items;
    for (const [id, progress] of this.pendingTodayCompletionPreviews) {
      if (items.some(item => item.childLeafIds.includes(id))) {
        items = updateTodayScoreItemLeaf(items, id, progress);
      }
    }
    const value = this.pendingTodayCompletionPreviews.size
      ? calculateTodayProgress(items, report.todayProgress.weights).value
      : report.outcome.score;
    for (const root of this.connectedRoots()) {
      const strip = root.querySelector<HTMLElement>("[data-smart-feedback-strip]");
      if (strip) patchDailyCosmosProgress(strip, value);
    }
  }

  async completeTodo(todo: TodayTodo, completed: boolean, inputAt = performance.now()): Promise<number> {
    const timing = this.renderInstrumentation.beginTodoInteraction(inputAt);
    if (await this.isTodoLocked(todo)) { this.renderInstrumentation.cancelTodoInteraction(timing); return 0; }
    if (!projectQuantityPresentation(todo).parentCompletionEditable) { this.renderInstrumentation.cancelTodoInteraction(timing); return 0; }
    this.beginManagedWrite(todo.file.path);
    try {
      await setTodayTodoCompleted(this.app, this.settings, todo, completed);
      this.recordInteractionTrace({ event: "todo-toggle", surface: "workspace:dispatch", category: "execution", action: completed ? "complete" : "reopen", target: "todo", result: "success" });
      this.renderInstrumentation.markTodoPersisted(timing);
      this.invalidateCalendarData(todo.file.path);
      this.scheduleTodayTodoSecondaryRefresh();
      return timing;
    } catch (error) {
      this.renderInstrumentation.cancelTodoInteraction(timing);
      throw error;
    }
  }

  async openJourneyModal(): Promise<void> {
    await this.openJourney("timeline");
  }

  async openDailyGapHistory(): Promise<void> {
    const entries = await loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
    new DailyGapHistoryModal(this.app, entries, {
      openDate: (date) => void this.openFile(`${this.settings.diaryFolder}/${date}.md`),
      backfillDate: (date) => void this.openHistoricalCloseout(date),
      pickBackfillDate: () => this.openHistoricalCloseoutPicker(),
      respond: async (date, itemId, action, targetDate) => this.respondHistoricalGapCommitment(date, itemId, action, targetDate),
      respondProject: async (date, projectId, action, note) => this.respondHistoricalGapProject(date, projectId, action, note),
      openProject: (projectId) => void this.openGapProject(projectId)
    }).open();
  }

  private async openGapProject(projectId: string): Promise<void> {
    const project = (await loadProjects(this.app, this.settings)).find((item) => item.stableId === projectId);
    if (!project) {
      new Notice("项目已移动或不存在。");
      return;
    }
    await this.openFile(project.file.path);
  }

  private async respondHistoricalGapProject(date: string, projectId: string, action: DailyGapProjectResponseAction, note?: string) {
    const sidecar = await readDailySidecar(this.app, date);
    const project = sidecar?.gapSnapshot?.projectItems?.find((item) => item.projectId === projectId && item.state === "unadvanced");
    if (!sidecar?.gapSnapshot || !project) throw new Error("这条项目缺口已经变化，请重新打开缺口记录。");
    if (action === "undo" ? !project.response : action === "acknowledge" && Boolean(project.response)) {
      return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
    }

    const respondedAt = new Date().toISOString();
    await updateDailySidecar(this.app, date, sidecar.diaryPath, (fresh) => {
      const target = fresh.gapSnapshot?.projectItems?.find((item) => item.projectId === projectId && item.state === "unadvanced");
      if (!target) throw new Error("这条项目缺口已经变化，请重新打开缺口记录。");
      if (action === "undo") {
        delete target.response;
      } else if (!target.response || action === "note") {
        const trimmed = note?.trim().slice(0, 500);
        target.response = { kind: "acknowledged", respondedAt, ...(trimmed ? { note: trimmed } : {}) };
      }
      fresh.gapSnapshot!.updatedAt = respondedAt;
      // Never change the frozen project state/count or the closeSnapshot/score.
    });
    await this.refreshHomepage();
    return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
  }

  private async respondHistoricalGapCommitment(date: string, itemId: string, action: DailyGapResponseAction, targetDate?: string) {
    const sidecar = await readDailySidecar(this.app, date);
    const item = sidecar?.gapSnapshot?.commitmentItems?.find((candidate) => candidate.id === itemId && candidate.state === "unresolved");
    if (!sidecar?.gapSnapshot || !item) {
      new Notice("这条历史缺口已经变化，请重新打开缺口记录。");
      return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
    }
    if (item.response) return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);

    const todo = (await loadTodosForDate(this.app, this.settings, date)).find((candidate) => candidate.stableId === itemId);
    if (!todo) {
      new Notice("找不到这条事项的原始任务，暂时只能打开当日日记核对。");
      return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
    }

    let changed = false;
    if (action === "complete") changed = await this.completeHistoricalCalendarTodo(todo, date);
    else if (action === "defer") {
      if (!targetDate) return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
      changed = await this.deferHistoricalCalendarTodo(todo, date, targetDate);
    } else changed = await this.abandonHistoricalCalendarTodo(todo, date);
    if (!changed) return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);

    const respondedAt = new Date().toISOString();
    await updateDailySidecar(this.app, date, sidecar.diaryPath, (fresh) => {
      const target = fresh.gapSnapshot?.commitmentItems?.find((candidate) => candidate.id === itemId && candidate.state === "unresolved");
      if (!target) return;
      target.response = {
        kind: action === "complete" ? "completed-late" : action === "defer" ? "deferred" : "abandoned",
        respondedAt,
        ...(targetDate ? { targetDate } : {})
      };
      fresh.gapSnapshot!.updatedAt = respondedAt;
    });
    await this.refreshHomepage();
    return loadRecentDailyGapHistory(this.app, todayDateOnly(), 14, this.settings.recordHeadings, this.settings.diaryFolder);
  }

  async reconcileJourneySources(): Promise<void> {
    const dispatch = await loadProjectDispatchData(this.app, this.settings);
    const workspace = await loadAchievementWorkspace(this.app, this.settings, dispatch);
    const result = await reconcileJourneySourceEvents(this.app, this.settings, workspace);
    new Notice(result.ambiguous ? `成就来源已更新 ${result.updated} 条；${result.ambiguous} 条来源不明确，未猜测修改。` : `成就来源对账完成，更新 ${result.updated} 条。`);
    await this.refreshHomepage();
  }

  openAchievementEditor(existing: AchievementDefinition | null, workspace: AchievementWorkspace): void {
    const previous = existing ? workspace.progress.find((item) => item.definition.id === existing.id) : null;
    new AchievementEditorModal(this.app, workspace.facts, existing, async (definition) => {
      await this.commitAchievement(definition);
    }, Boolean(previous?.unlocked)).open();
  }

  private async commitAchievement(definition: AchievementDefinition): Promise<void> {
    this.beginManagedWrite(this.settings.achievementDefinitionPath, this.settings.journeyFilePath);
    await saveCustomAchievement(this.app, this.settings, definition);
    delete this.feedbackState.achievementHistoricalUnknown[definition.id];
    await this.saveSettings();
    const dispatch = await loadProjectDispatchData(this.app, this.settings);
    const workspace = await loadAchievementWorkspace(this.app, this.settings, dispatch);
    const unlocks = isHonorAchievement(definition) ? [] : await persistNewAchievementUnlockEvents(this.app, this.settings, workspace, false);
    await this.publishAchievementUnlocks(unlocks, workspace);
    await this.refreshHomepage();
  }

  openAchievementImagePicker(id: string, currentPath = ""): void {
    new AchievementImageModal(this.app, (path) => void this.setAchievementImage(id, path)).open();
  }

  openAchievementImagePreview(imageSrc: string, caption: string, trigger: HTMLElement): void {
    new AchievementImagePreviewModal(this.app, imageSrc, caption, trigger).open();
  }

  async setAchievementImage(id: string, imagePath: string): Promise<void> {
    this.beginManagedWrite(this.settings.achievementDefinitionPath);
    await saveAchievementImageOverride(this.app, this.settings, id, imagePath);
    await this.refreshHomepage();
  }

  openProjectAchievementDisplayEditor(group: ProjectAchievementGroup): void {
    new ProjectAchievementDisplayModal(this.app, group, async (value) => {
      this.beginManagedWrite(this.settings.achievementDefinitionPath);
      await saveProjectAchievementDisplayOverride(this.app, this.settings, `project:${group.projectId}`, value);
      await this.refreshHomepage();
    }).open();
  }

  isProjectAchievementExpanded(id: string, fallback: boolean): boolean {
    return this.projectAchievementExpansion.get(id) ?? fallback;
  }

  setProjectAchievementExpanded(id: string, expanded: boolean): void {
    this.projectAchievementExpansion.set(id, expanded);
  }

  shouldAnimateAchievement(id: string, unlockAt: string, today: string): boolean {
    if (unlockAt !== today || this.animatedAchievementIds.has(id)) return false;
    this.animatedAchievementIds.add(id);
    return true;
  }

  private achievementNotificationHost(): AchievementNotificationHost {
    const activeRoot = this.connectedRoots().find((root) => this.isRootActive(root));
    const documentRef = activeRoot?.ownerDocument ?? activeDocument;
    return { host: documentRef.body };
  }

  private async confirmAchievementNotificationsShown(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const seen = this.feedbackState.achievementNotifiedEventIds;
    let changed = false;
    ids.forEach((id) => {
      if (seen[id]) return;
      seen[id] = true;
      changed = true;
    });
    if (!changed) return;
    try {
      await this.saveSettings();
    } catch (error) {
      console.error("[Smart WorkSpace] failed to persist shown achievement notifications", error);
    }
  }

  private enqueueAchievementNotifications(unlocks: AchievementUnlockResult[]): void {
    this.achievementNotifications.enqueue(unlocks.map(({ progress, event }) => achievementNotificationItem(
      event,
      achievementImageResourcePath(this.app, progress.definition.imagePath ?? "")
    )));
  }

  private async publishAchievementUnlocks(unlocks: AchievementUnlockResult[], workspace: AchievementWorkspace): Promise<void> {
    const candidates = [...unlocks];
    const seen = this.feedbackState.achievementNotifiedEventIds;
    workspace.progress.forEach((progress) => {
      if (isHonorAchievement(progress.definition)) return;
      const event = progress.journeyEvent;
      if (!progress.unlocked || progress.unavailableReason || !event || seen[event.id]) return;
      candidates.push({ progress, event });
    });
    const unique = new Map<string, AchievementUnlockResult>();
    candidates.forEach((candidate) => unique.set(candidate.event.id, candidate));
    const fresh = Array.from(unique.values()).filter(({ event }) => !seen[event.id]);
    if (!fresh.length) return;
    this.enqueueAchievementNotifications(fresh);
  }

  deleteAchievement(progress: AchievementProgress): void {
    const action = achievementRemovalAction(progress.definition, progress.unlocked);
    if (!action) return;
    const message = isHonorAchievement(progress.definition)
      ? "确认删除该荣誉记录及其对应的年表事件？此操作不会影响其它成就记录。"
      : action === "archive"
      ? "该成就已经达成。将归档隐藏此自定义成就，年表中的历史解锁记录仍会保留。"
      : "确认删除此自定义成就定义？";
    new ConfirmActionModal(this.app, action === "archive" ? "归档成就" : "删除成就", message, action === "archive" ? "确认归档" : "确认删除", async () => {
      this.beginManagedWrite(this.settings.achievementDefinitionPath, ...(isHonorAchievement(progress.definition) ? [this.settings.journeyFilePath] : []));
      if (action === "archive") await archiveCustomAchievementDefinition(this.app, this.settings, progress.definition.id);
      else await removeCustomAchievement(this.app, this.settings, progress.definition.id);
      await this.refreshHomepage();
    }).open();
  }

  confirmProjectMilestone(project: ProjectItem, milestone: CustomProjectMilestone): void {
    new ConfirmActionModal(this.app, "标记阶段达成", `确认“${milestone.name}”已经达成？`, "确认达成", async () => {
      this.beginManagedWrite(project.file.path, this.settings.journeyFilePath);
      await this.app.fileManager.processFrontMatter(project.file, (frontmatter: unknown) => {
        assertFrontmatter(frontmatter);
        const source = Array.isArray(frontmatter["里程碑"]) ? frontmatter["里程碑"] : Array.isArray(frontmatter.milestones) ? frontmatter.milestones : [];
        source.forEach((item: unknown) => {
          if (!item || typeof item !== "object") return;
          const record = item as Record<string, unknown>;
          if (propertyText(record.id) === milestone.id) {
            if ("完成" in record || !("completed" in record)) record["完成"] = true;
            else record.completed = true;
          }
        });
      });
      const projectId = await ensureProjectStableId(this.app, project);
      await appendJourneyEventToVault(this.app, this.settings, {
        id: automaticJourneyEventId("project", project.runtimeKey, "custom", milestone.id), date: formatDate(new Date()), type: "project", importance: "major",
        title: `${project.name} · ${milestone.name}`, description: "手动确认阶段达成。", sourceType: "project", sourceId: projectId, sourcePath: project.file.path, autoGenerated: true
      });
      await this.refreshHomepage();
    }).open();
  }

  async completeSubTodo(file: TodayTodo["file"], todo: TodaySubTodo, completed: boolean,
    options: { skipTodaySurfaceRefresh?: boolean; ownerId?: string } = {}): Promise<void> {
    if (!this.isCalendarStreakGraceActive(file.basename) && await this.isPathClosed(file.path)) throw new Error("该日期已收卷，子待办状态未保存。");
    this.beginManagedWrite(file.path);
    await setTodaySubTodoCompleted(this.app, this.settings, { ...todo, file }, completed, options.ownerId);
    if (this.workspaceLevel === "dispatch") this.scheduleTodayTodoSecondaryRefresh();
    this.invalidateCalendarData(file.path);
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch"))
      await this.refreshTodoMutationView({ motion: "surface" });
  }

  async updateTodoQuantity(owner: TodayTodo, child: TodaySubTodo | undefined, current: number, total: number, previous: number): Promise<void> {
    if (!quantityEditorOwnedBy(owner, child) || await this.isPathClosed(owner.file.path)) return;
    const locator: TodoLocator = child
      ? { id: child.stableId, filePath: owner.file.path, taskText: child.text, depth: child.depth, parentText: owner.text, lineHint: child.line }
      : { id: owner.stableId, filePath: owner.file.path, taskText: owner.text, depth: 0, lineHint: owner.line };
    this.beginManagedWrite(owner.file.path);
    await setTodayTodoQuantity(this.app, this.settings, owner.file, locator, current, total);
    if (current !== previous) await this.refreshTodoMutationView({ motion: "surface" });
  }

  previewTodoQuantity(locator: TodoLocator, current: number, total: number): void {
    const report = this.lastDispatchData?.report;
    const progress = quantityProgress(current, total);
    if (!report || progress === null || !shouldApplyQuantityPreview(report.closed, progress, locator.id)) return;
    const unit = report.todayProgress.units.find((item) => item.id === locator.id);
    if (!unit) return;
    const next = calculateTodayProgress(updateTodayScoreItemLeaf(report.todayProgress.items, locator.id!, progress), report.todayProgress.weights);
    report.todayProgress = next;
    report.outcome = dailyOutcomeFromProgress(formatDate(new Date()), next);
    this.renderedRoots.forEach((root) => {
      const strip = root.querySelector<HTMLElement>("[data-smart-feedback-strip]");
      if (strip) patchFeedbackStrip(this, strip, report);
    });
  }

  async setHabitActive(taskId: string, active: boolean): Promise<void> {
    throw new Error("旧习惯档案只读；请使用独立习惯系统");
  }

  confirmHabitActive(taskId: string, name: string, active: boolean): void {
    new Notice("旧习惯档案只读；请使用独立习惯系统");
  }

  async updateWeekDiarySection(file: TFile, kind: "record" | "thought", value: string): Promise<void> {
    if (await this.isPathClosed(file.path)) return;
    this.beginManagedWrite(file.path);
    const headings = kind === "record" ? this.settings.recordHeadings : this.settings.thoughtHeadings;
    const fallback = headings[0] ?? (kind === "record" ? "# 1 实录" : "# 3 思论");
    await updateDiarySection(this.app, file, headings, fallback, value, this.settings.todoHeading);
    this.invalidateCalendarData(file.path);
  }

  async addSubTodo(todo: TodayTodo, value: import("./data/todo-types").SubTodoDetailsValue,
    options: { skipTodaySurfaceRefresh?: boolean; interactionId?: number } = {}): Promise<TodaySubTodo | null> {
    if (await this.isTodoLocked(todo)) throw new Error("该日期已收卷，子待办未写入。");
    this.beginManagedWrite(todo.file.path);
    this.renderInstrumentation.markInteractionPhase(options.interactionId ?? 0, "owner-write-start");
    let created: TodaySubTodo | null;
    try {
      created = await appendTodaySubTodo(this.app, this.settings, todo, value);
      this.renderInstrumentation.markInteractionPhase(options.interactionId ?? 0, "owner-write-end");
    } catch (error) {
      this.renderInstrumentation.markInteractionPhase(options.interactionId ?? 0, "owner-write-end");
      throw error;
    }
    this.invalidateCalendarData(todo.file.path);
    // Today reprojects just the changed Sidecar owner, not the entire daily + Project index.
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch")) {
      this.renderInstrumentation.markInteractionPhase(options.interactionId ?? 0, "dom-patch-start");
      try { await this.refreshTodoMutationView({ motion: "surface" }); }
      finally { this.renderInstrumentation.markInteractionPhase(options.interactionId ?? 0, "dom-patch-end"); }
    } else this.scheduleTodayTodoSecondaryRefresh();
    return created;
  }


  /** R1 Today inline edits update only requested Sidecar fields; never resubmit the child tree. */
  async updateTodayTaskFields(
    todo: TodayTodo, patch: { title?: string; description?: string; estimatedMinutes?: number | null },
    options: { skipTodaySurfaceRefresh?: boolean } = {}
  ): Promise<void> {
    if (todo.source !== "ordinary" || todo.storage !== "daily-sidecar" || !todo.stableId) {
      throw new Error("此任务由原始来源管理，请使用完整编辑器。");
    }
    if (await this.isTodoLocked(todo) || (await readDailySidecar(this.app, todo.file.basename))?.closeSnapshot) {
      throw new Error("该日期已收卷，任务详情未修改。");
    }
    if (patch.title !== undefined && !patch.title.trim()) throw new Error("任务名称不能为空。");
    if (patch.title !== undefined && patch.title.trim().length > 500) throw new Error("任务名称过长。");
    if (patch.estimatedMinutes !== undefined && patch.estimatedMinutes !== null &&
      (!Number.isFinite(patch.estimatedMinutes) || patch.estimatedMinutes < 0 || !Number.isSafeInteger(patch.estimatedMinutes))) {
      throw new Error("预计时间须为非负整数分钟。");
    }
    this.beginManagedWrite(todo.file.path);
    await mutateDailyTodoInstance(this.app, this.settings, todo.file.basename, todo.stableId, latest => {
      if (patch.title !== undefined) latest.title = patch.title.trim();
      if (patch.description !== undefined) latest.description = patch.description.trim();
      if (patch.estimatedMinutes !== undefined) {
        latest.estimatedMinutes = patch.estimatedMinutes && patch.estimatedMinutes > 0 ? patch.estimatedMinutes : null;
      }
    });
    this.invalidateCalendarData(todo.file.path);
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch"))
      await this.refreshTodoMutationView({ motion: "surface" });
  }

  openTodoEditModal(todo: TodayTodo): void {
    if (todo.source !== "ordinary") {
      new Notice("该任务由项目或每日模板管理，不能用通用编辑器修改定义。");
      return;
    }
    const correction = this.isCalendarCorrectionActive(todo.file.basename);
    new TodoEditModal(this.app, {
      title: todo.text,
      description: todo.description,
      quantity: todo.quantity ? { ...todo.quantity } : null,
      reminderAt: todo.reminderAt,
      important: todo.important,
      linkedProjectId: todo.linkedProjectId,
      estimatedMinutes: todo.estimatedMinutes,
      children: todo.children.map((child) => ({
        stableId: child.stableId,
        title: child.text,
        quantity: child.quantity ? { ...child.quantity } : null,
        completed: child.completed,
        depth: child.depth
      }))
    }, async (value) => {
      if (!this.isCalendarCorrectionActive(todo.file.basename) && await this.isTodoLocked(todo)) return;
      const quantityChanged = JSON.stringify(todo.quantity) !== JSON.stringify(value.quantity);
      if (todo.source === "project" && quantityChanged && !quantityEditorOwnedBy(todo)) throw new Error("请在最下层的待办中修改数量。");
      this.beginManagedWrite(todo.file.path);
      await updateTodayTodoDetails(this.app, this.settings, todo, value);
      this.invalidateCalendarData(todo.file.path);
      await this.refreshTodoMutationView({ motion: "surface" });
    }, {
      correction,
      reminderDraft: defaultReminderForTodo(todo, {
        diaryFolder: this.settings.diaryFolder,
        selectedDate: this.calendarSelectedDate,
        selectedPath: diaryPathForDate(this.settings, this.calendarSelectedDate)
      })
    }).open();
  }

  /** Today Inspector single-field child rename; keeps the original ID, quantity and completion facts. */
  async renameTodaySubTodo(owner: TodayTodo, child: TodaySubTodo, title: string,
    options: { skipTodaySurfaceRefresh?: boolean } = {}): Promise<void> {
    const clean = title.trim();
    if (!clean || clean.length > 500) throw new Error("子任务名称需要 1–500 个字符。");
    if (owner.source !== "ordinary" || !child.stableId) throw new Error("该子任务不支持原位修改。");
    if (clean === child.text) return;
    if (await this.isPathClosed(owner.file.path)) throw new Error("该日期已收卷，无法修改子任务。");
    this.beginManagedWrite(owner.file.path);
    await updateTodaySubTodoDetails(this.app, this.settings, owner.file, owner.text, child, {
      title: clean, quantity: child.quantity ? { ...child.quantity } : null
    }, owner.storage === "daily-sidecar" ? owner.stableId : undefined);
    this.invalidateCalendarData(owner.file.path);
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch"))
      await this.refreshTodoMutationView({ motion: "surface" });
    else this.scheduleTodayTodoSecondaryRefresh();
  }

  openSubTodoEditModal(owner: TodayTodo, todo: TodaySubTodo): void {
    const file = owner.file;
    const parentText = owner.text;
    if (isProjectQuantityLeaf(owner, todo)) {
      new Notice("项目指标叶子由项目执行量维护，不能在通用编辑器中更改类型。");
      return;
    }
    new SubtaskEditModal(this.app, parentText, { title: todo.text, quantity: todo.quantity ? { ...todo.quantity } : null }, async (value) => {
      if (await this.isPathClosed(file.path)) return;
      this.beginManagedWrite(file.path);
      await updateTodaySubTodoDetails(this.app, this.settings, file, parentText, todo, value);
      this.invalidateCalendarData(file.path);
      await this.refreshTodoMutationView();
    }).open();
  }

  confirmDeleteSubTodo(file: TodayTodo["file"], parentText: string, todo: TodaySubTodo): void {
    new ConfirmActionModal(this.app, "删除子待办", `确认删除“${todo.text}”？`, "确认删除", async () => {
      if (await this.isPathClosed(file.path)) return;
      this.beginManagedWrite(file.path);
      await deleteTodaySubTodo(this.app, this.settings, file, parentText, todo);
      this.invalidateCalendarData(file.path);
      await this.refreshTodoMutationView();
    }).open();
  }

  /** Today-only confirmed deletion. Use the original date/Inbox Owner and guard closeout. */
  confirmDeleteTodayTask(todo: TodayTodo): void {
    if (todo.source !== "ordinary" || !todo.stableId) {
      new Notice("此任务由其他来源管理，不允许直接删除。");
      return;
    }
    new ConfirmActionModal(
      this.app, "删除今日待办",
      `确定删除“${todo.text}”${todo.children.length ? "及其全部子任务" : ""}？删除不会撤销已有专注记录。`,
      "确认删除", async () => {
        if (await this.isTodoLocked(todo)) throw new Error("此日期已锁定，不能删除。");
        if (todo.storage === "daily-sidecar" && (await readDailySidecar(this.app, todo.file.basename))?.closeSnapshot) {
          throw new Error("此日期已收卷，不能删除。");
        }
        this.beginManagedWrite(todo.file.path);
        await deleteCalendarTodoFromSource(this.app, this.settings, todo);
        forgetRecentlyConfirmedTodayTodo(this, todo);
        this.invalidateCalendarData(todo.file.path);
        new Notice("待办已删除。");
        await this.refreshTodoMutationView({ motion: "surface" });
      }
    ).open();
  }

  async deleteTodo(todo: TodayTodo): Promise<void> {
    new ConfirmActionModal(this.app, "删除待办", `确认删除“${todo.text}”及其描述和子待办？`, "确认删除", async () => {
      if (await this.isTodoLocked(todo)) return;
      this.beginManagedWrite(todo.file.path);
      await deleteTodayTodo(this.app, this.settings, todo);
      new Notice("待办已删除。");
      await this.refreshTodoMutationView();
    }).open();
  }

  async abandonTodo(todo: TodayTodo): Promise<void> {
    new ConfirmActionModal(this.app, "今日不做", `确认把“${todo.text}”记为今天不做？这会留下明确决策记录，而不是算作未处理。`, "确认不做", async () => {
      if (await this.isTodoLocked(todo)) return;
      this.beginManagedWrite(todo.file.path);
      const sourceDate = todo.file.basename;
      if (todo.storage === "daily-sidecar" && todo.stableId && /^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) {
        await updateDailySidecar(this.app, sourceDate, todo.file.path, (sidecar) => {
          const index = sidecar.dailyTodos.findIndex((item) => item.id === todo.stableId);
          if (index < 0) throw new Error("待办已不存在，未执行不做操作。");
          sidecar.dailyTodos.splice(index, 1);
          upsertDailyTodoDisposition(sidecar, {
            todoId: todo.stableId!, title: todo.text, important: todo.important,
            kind: "abandoned", decidedAt: new Date().toISOString()
          });
        });
      } else {
        await this.recordTodoDisposition(todo, "abandoned");
        await deleteTodayTodo(this.app, this.settings, todo);
      }
      this.invalidateCalendarData(todo.file.path);
      new Notice("已记为今日不做。");
      await this.refreshTodoMutationView();
    }).open();
  }

  async setTodoImportant(todo: TodayTodo, important: boolean, options: { skipTodaySurfaceRefresh?: boolean } = {}): Promise<boolean> {
    // A locked date rejects an optimistic star toggle so its caller can roll back.
    if (await this.isTodoLocked(todo)) return false;
    this.beginManagedWrite(todo.file.path);
    await setTodayTodoImportant(this.app, this.settings, todo, important);
    todo.important = important;
    this.invalidateCalendarData(todo.file.path);
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch"))
      await this.refreshTodoMutationView({ motion: "surface" });
    return true;
  }

  /** R1 root-task weight; same DailySidecar owner and stable ID, never a second task copy. */
  async setTaskWeight(todo: TodayTodo, requested: number, childId?: string): Promise<boolean> {
    const weight = assertTaskWeight(requested);
    if (!todo.stableId || todo.storage !== "daily-sidecar" || todo.source === "project") {
      new Notice("该来源尚不支持在通用面板修改权重。");
      return false;
    }
    if (await this.isTodoLocked(todo) || (await readDailySidecar(this.app, todo.file.basename))?.closeSnapshot) return false;
    this.beginManagedWrite(todo.file.path);
    await mutateDailyTodoInstance(this.app, this.settings, todo.file.basename, todo.stableId, current => {
      if (childId) {
        const child = current.children.find(item => item.id === childId);
        if (!child) throw new Error("子任务身份已变化，权重未写入。");
        child.weight = weight;
      } else current.weight = weight;
    });
    this.invalidateCalendarData(todo.file.path);
    await this.refreshTodoMutationView({ motion: "surface" });
    return true;
  }

  async moveTodoInQueue(todo: TodayTodo, direction: "up" | "down"): Promise<void> {
    if (await this.isTodoLocked(todo)) return;
    this.beginManagedWrite(todo.file.path);
    await reorderTodayTodo(this.app, this.settings, todo, direction);
    this.invalidateCalendarData(todo.file.path);
    await this.refreshTodoMutationView({ motion: "surface" });
  }

  async placeTodoInQueue(moving: TodayTodo, target: TodayTodo, placement: "before" | "after", options: Pick<TodoRefreshOptions, "motion"> & { skipTodaySurfaceRefresh?: boolean } = {}): Promise<boolean> {
    if (moving.file.path !== target.file.path || moving.stableId === target.stableId) return false;
    if (!this.isCalendarCorrectionActive(moving.file.basename) && await this.isTodoLocked(moving)) return false;
    this.beginManagedWrite(moving.file.path);
    await placeTodayTodo(this.app, this.settings, moving, target, placement);
    this.invalidateCalendarData(moving.file.path);
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch")) {
      await this.refreshTodoMutationView({ motion: options.motion ?? "surface" });
    }
    return true;
  }

  async moveSubTodoInQueue(file: TodayTodo["file"], todo: TodaySubTodo, direction: "up" | "down",
    options: { skipTodaySurfaceRefresh?: boolean; ownerId?: string } = {}): Promise<void> {
    if (await this.isPathClosed(file.path)) return;
    this.beginManagedWrite(file.path);
    await reorderTodaySubTodo(this.app, this.settings, file, todo, direction, options.ownerId);
    this.invalidateCalendarData(file.path);
    if (!(options.skipTodaySurfaceRefresh && this.workspaceLevel === "dispatch"))
      await this.refreshTodoMutationView({ motion: "surface" });
    else this.scheduleTodayTodoSecondaryRefresh();
  }

  async setTodoReminder(todo: TodayTodo, value: string | null): Promise<void> {
    if (await this.isTodoLocked(todo)) return;
    this.beginManagedWrite(todo.file.path);
    await setTodayTodoReminder(this.app, this.settings, todo, value);
    new Notice(value ? `待办提醒已设为 ${value}。` : "待办提醒已清除。");
    await this.refreshTodoMutationView();
  }

  private async refreshTodoMutationView(options: TodoRefreshOptions = {}): Promise<void> {
    if (await this.refreshDateTaskSurface(options)) return;
    if (this.workspaceLevel === "calendar") await this.refreshCalendarMutationView(options);
    else await this.refreshHomepageModules(["today-todos"], options);
  }

  private async isTodoLocked(todo: TodayTodo): Promise<boolean> {
    return this.isPathClosed(todo.file.path);
  }

  private async isPathClosed(path: string): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(file instanceof TFile)) return false;
    const content = await this.app.vault.cachedRead(file);
    const frontmatterText = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "";
    const closed = /^(?:日终收卷\s*:\s*true|今日战果锁定时间\s*:\s*.+)$/m.test(frontmatterText);
    if (closed) new Notice("该日已经收卷，待办队列只读。");
    return closed;
  }

  async revealHomepage(): Promise<void> {
    await this.openSmartHomepage(this.settings.manualOpenMode);
  }

  async revealReview(): Promise<void> {
    await this.openSmartHomepage(this.settings.manualOpenMode);
    await this.setWorkspaceLevel("review");
  }

  async setReviewTab(tab: "due" | "materials" | "proposals" | "decisions"): Promise<void> {
    if (this.reviewTab === tab) return;
    this.reviewTab = tab;
    this.pushNavigationSnapshot();
    await this.refreshReviewView();
  }

  async setReviewDueSelection(key: string): Promise<void> {
    if (this.reviewDueSelectionKey === key) return;
    this.reviewDueSelectionKey = key;
    await this.refreshReviewView();
  }

  async setReviewDueFilter(filter: "all" | "materials" | "proposals" | "decisions"): Promise<void> {
    if (this.reviewDueFilter === filter) return;
    this.reviewDueFilter = filter;
    this.reviewDueSelectionKey = "";
    await this.refreshReviewView();
  }

  async selectReviewThoughtMaterial(material: ThoughtMaterialItem): Promise<void> {
    if (this.reviewCurrentMaterialKey === material.sourceKey) return;
    this.reviewCurrentMaterialKey = material.sourceKey;
    await this.refreshReviewView();
  }

  async retainThoughtMaterial(material: ThoughtMaterialItem): Promise<void> {
    if (this.reviewCurrentMaterialKey === material.sourceKey) this.reviewCurrentMaterialKey = "";
    if (this.reviewDueSelectionKey === `material:${material.sourceKey}`) this.reviewDueSelectionKey = "";
    this.beginManagedWrite(THOUGHT_MATERIAL_STORE_PATH);
    await setThoughtMaterialStatus(this.app, material.sourceKey, "留存");
    new Notice("已收入留存素材。", 1800);
    await this.refreshReviewView();
  }

  async discardThoughtMaterial(material: ThoughtMaterialItem): Promise<void> {
    if (this.reviewCurrentMaterialKey === material.sourceKey) this.reviewCurrentMaterialKey = "";
    if (this.reviewDueSelectionKey === `material:${material.sourceKey}`) this.reviewDueSelectionKey = "";
    this.beginManagedWrite(THOUGHT_MATERIAL_STORE_PATH);
    await setThoughtMaterialStatus(this.app, material.sourceKey, "舍弃");
    new Notice("素材已舍弃，不再进入待甄别。", 1800);
    await this.refreshReviewView();
  }

  async reopenThoughtMaterial(material: ThoughtMaterialItem): Promise<void> {
    this.beginManagedWrite(THOUGHT_MATERIAL_STORE_PATH);
    await setThoughtMaterialStatus(this.app, material.sourceKey, "待甄别");
    new Notice("素材已放回待甄别。", 1800);
    await this.refreshReviewView();
  }

  async updateThoughtMaterialCategory(material: ThoughtMaterialItem, category: ThoughtMaterialCategory | ""): Promise<void> {
    this.beginManagedWrite(THOUGHT_MATERIAL_STORE_PATH);
    await setThoughtMaterialCategory(this.app, material.sourceKey, category);
    new Notice(category ? `已归类为${category}。` : "已取消素材分类。", 1800);
    await this.refreshReviewView();
  }

  async promoteThoughtMaterial(material: ThoughtMaterialItem): Promise<void> {
    if (this.reviewCurrentMaterialKey === material.sourceKey) this.reviewCurrentMaterialKey = "";
    if (this.reviewDueSelectionKey === `material:${material.sourceKey}`) this.reviewDueSelectionKey = "";
    const proposal = await createProposalFromMaterial(this.app, this.settings, material, (path) => this.beginManagedWrite(path));
    this.beginManagedWrite(THOUGHT_MATERIAL_STORE_PATH);
    await setThoughtMaterialStatus(this.app, material.sourceKey, "已立案", proposal.path);
    new Notice(`已形成议案：${proposal.basename}`, 2400);
    await this.refreshReviewView();
  }

  openOpinionCreate(): void {
    new OpinionCreateModal(this.app, async (value) => {
      // The destination file name is generated by the writer; mark the exact
      // resolved path immediately before the create event is emitted.
      const file = await createOpinionFile(this.app, this.settings, value, undefined, (path) => this.beginManagedWrite(path));
      this.beginManagedWrite(file.path);
      new Notice(`意见已创建：${file.basename}`, 3500);
      await this.refreshReviewView();
    }).open();
  }

  openOpinionReview(opinion: OpinionItem): void {
    new OpinionReviewModal(this.app, opinion, async (note) => {
      this.beginManagedWrite(opinion.file.path);
      await updateOpinionReview(this.app, opinion, todayDateOnly(), note);
      new Notice("意见审议已记录。", 3000);
      await this.refreshReviewView();
    }).open();
  }

  editOpinionCycle(opinion: OpinionItem): void {
    new TextInputModal(this.app, "编辑意见审议周期", "天数（1–365）", false, async (value) => {
      const days = Math.trunc(Number(value));
      if (!Number.isFinite(days) || days < 1 || days > 365) throw new Error("审议周期须为 1–365 天。");
      const anchor = opinion.lastReviewDate || opinion.createdDate || todayDateOnly();
      this.beginManagedWrite(opinion.file.path);
      await this.app.fileManager.processFrontMatter(opinion.file, (frontmatter: unknown) => {
        assertFrontmatter(frontmatter);
        frontmatter["审议周期"] = days;
        frontmatter["下次审议"] = opinionNextReviewDate(anchor, days);
      });
      await this.refreshReviewView();
    }, undefined, { initialValue: String(opinion.cycleDays) }).open();
  }

  async archiveOpinion(opinion: OpinionItem): Promise<void> {
    this.beginManagedWrite(opinion.file.path);
    await setOpinionStatus(this.app, opinion, "已归档");
    new Notice("意见已归档。", 3000);
    await this.refreshReviewView();
  }

  convertOpinion(opinion: OpinionItem): void {
    new TextInputModal(this.app, "转为决议", "决议标题", false, async (title) => {
      const value = title.trim() || opinion.title;
      this.beginManagedWrite(opinion.file.path);
      const decision = await convertOpinionToDecision(this.app, this.settings, opinion, value, (path) => this.beginManagedWrite(path));
      new Notice(`已生成决议：${decision.basename}`, 4000);
      await this.refreshReviewView();
    }, undefined, { initialValue: opinion.title }).open();
  }

  async openFile(fileOrPath: TFile | string | null | undefined): Promise<void> {
    if (!fileOrPath) return;
    const file = fileOrPath instanceof TFile
      ? fileOrPath
      : this.app.vault.getAbstractFileByPath(normalizePath(fileOrPath));

    if (file instanceof TFile) {
      this.smartReturnArmed = true;
      const leaf = this.app.workspace.getLeaf(false);
      this.smartReturnLeaf = leaf;
      await leaf.openFile(file);
      this.bindSmartReturnLeaf(leaf);
      return;
    }

    new Notice(`无法打开文件：${typeof fileOrPath === "string" ? fileOrPath : fileOrPath.path}`);
  }

  async createReview(decision: DecisionItem): Promise<void> {
    const options = await this.loadReviewWizardOptions();
    const latest = decision.latestReview;
    new ReviewWizardModal(
      this.app,
      {
        decisionName: getWorkspaceDisplayName(decision.name),
        nature: decision.nature,
        supervision: decision.supervision,
        decisionDate: decision.date,
        daysSinceReview: decision.daysSinceReview,
        previousReview: latest ? {
          date: latest.date ? formatDate(latest.date) : "",
          execution: latest.execution,
          effect: latest.effect,
          conclusion: latest.conclusion
        } : null
      },
      options,
      async (value) => this.createReviewFile(decision, value)
    ).open();
  }

  private async createReviewFile(decision: DecisionItem, value: ReviewWizardResult): Promise<void> {
    const now = new Date();
    const date = formatDate(now);
    const time = formatTime(now);
    const shortName = getWorkspaceDisplayName(decision.name);
    const baseName = `${date}-${shortName}审查`;
    const path = await this.uniqueMarkdownPath(this.settings.reviewFolder, baseName);
    const body = [
      "# 审议结果",
      "",
      `- 执行：${value.execution}`,
      `- 效果：${value.effect}`,
      `- 结论：${value.conclusion}`,
      ...(value.problem ? ["", "# 问题", "", value.problem] : []),
      ...(value.followUp ? ["", "# 后续", "", value.followUp] : []),
      ""
    ];
    this.beginManagedWrite(path);
    const content = [
      "---",
      "类型: 审议",
      `对应决议: "[[${decision.file.path.replace(/\.md$/, "")}]]"`,
      `日期: ${date}T${time}:00`,
      `执行情况: ${this.yamlText(value.execution)}`,
      `效果评价: ${this.yamlText(value.effect)}`,
      `审查结论: ${this.yamlText(value.conclusion)}`,
      `问题: ${this.yamlText(value.problem)}`,
      `整改: ${this.yamlText(value.followUp)}`,
      "---",
      ...body
    ].join("\n");

    await this.app.vault.create(path, content);

    const nextStatus = decisionStatusForReviewConclusion(value.conclusion);
    if (nextStatus) {
      this.beginManagedWrite(decision.file.path);
      await this.app.fileManager.processFrontMatter(decision.file, (frontmatter: unknown) => {
        assertFrontmatter(frontmatter);
        frontmatter["状态"] = nextStatus;
        frontmatter["状态变更日期"] = date;
      });
    }

    this.markWorkspaceCachesDirty(new Set(["decisions"]));
    await this.refreshHomepageModules(["due-decisions"]);
    await this.refreshReviewView();

    if (value.conclusion === "修订决议") {
      await this.openFile(decision.file);
      new Notice("审议完成，已打开原决议进入修订。", 3000);
      return;
    }

    const suffix = nextStatus ? ` · 已${nextStatus}` : "";
    new Notice(`审议完成 · ${value.conclusion}${suffix}`, 2600);
  }

  private async openWhenEmpty(): Promise<void> {
    if (this.openingHomepage) return;
    const leaves = mainWorkspaceLeaves(this.app.workspace);
    if (leaves.length !== 1) return;
    const state = leaves[0].getViewState();
    if (state.type === "empty") {
      await this.openSmartHomepage("replace-current");
    }
  }

  private scheduleWorkspaceInitialization(): void {
    if (!this.backgroundTasks.active) return;
    const initialize = (): void => {
      if (!this.backgroundTasks.active) return;
      window.clearTimeout(this.workspaceInitializationTimer);
      this.workspaceInitializationTimer = 0;
      if (this.workspaceInitializationPromise) return;
      this.workspaceInitializationPromise = this.backgroundTasks.run(this.app.vault.adapter, "workspace-initialization", async (active) => {
        if (active()) await this.initializeWorkspace();
      }).catch((error) => {
        console.error("[Smart WorkSpace] startup initialization failed", error);
        throw error;
      }).finally(() => {
        this.workspaceInitializationPromise = null;
      });
      void this.workspaceInitializationPromise.catch(() => {});
    };

    this.app.workspace.onLayoutReady(initialize);
    this.workspaceInitializationTimer = window.setTimeout(initialize, 1200);
  }

  private async initializeWorkspace(): Promise<void> {
    this.removeLegacyExperimentalNavigationPane();
    // Open the user-facing workspace first. Maintenance/catch-up failures must
    // never leave startup stranded on an empty or third-party start view.
    if (this.settings.openOnStartup) {
      await this.openSmartHomepage(this.settings.startupOpenMode);
    }

    try {
      const daily = await reconcileTodayDailyTasks(this.app, this.settings);
      if (daily.missingTemplate) new Notice(`每日任务模板不存在：${this.settings.dailyTaskTemplatePath}。已安全跳过补齐，请在健康检查中处理。`, 7000);
    } catch (error) {
      console.error("[Smart WorkSpace] startup daily reconciliation failed", error);
    }

    try {
      await this.finalizePreviousObservedGap();
    } catch (error) {
      console.error("[Smart WorkSpace] previous daily gap finalization failed", error);
    }

    try {
      await this.initializeFeedbackBaseline();
    } catch (error) {
      console.error("[Smart WorkSpace] startup feedback baseline failed", error);
    }

    try {
      await this.initializeAchievementBaseline();
    } catch (error) {
      console.error("[Smart WorkSpace] startup achievement baseline failed", error);
    }

    if (this.settings.achievementEnabled && this.feedbackState.achievementInitializedVersion >= 1) {
      try {
        const dispatch = await this.ensureJourneyDispatch();
        await this.syncAchievementUnlocks(dispatch);
      } catch (error) {
        console.error("[Smart WorkSpace] startup achievement catch-up failed", error);
      }
    }
  }
  private async initializeAchievementBaseline(): Promise<void> {
    if (!this.settings.achievementEnabled || this.feedbackState.achievementInitializedVersion >= 1) return;
    // Existing Markdown and Journey events are sufficient to rebuild historical state.
    // The marker only prevents repeating the initial full scan and never stores unlock facts.
    const dispatch = await loadProjectDispatchData(this.app, this.settings);
    const workspace = await loadAchievementWorkspace(this.app, this.settings, dispatch);
    this.beginManagedWrite(this.settings.journeyFilePath);
    const unlocks = await persistNewAchievementUnlockEvents(this.app, this.settings, workspace, true);
    unlocks.forEach(({ event }) => { this.feedbackState.achievementNotifiedEventIds[event.id] = true; });
    workspace.progress.forEach((progress) => {
      if (progress.journeyEvent) this.feedbackState.achievementNotifiedEventIds[progress.journeyEvent.id] = true;
    });
    this.feedbackState.achievementHistoricalUnknown = Object.fromEntries(
      workspace.progress.filter((item) => item.unlocked && !item.journeyEvent && !item.unlockAt).map((item) => [item.definition.id, true])
    );
    this.feedbackState.achievementInitializedVersion = 1;
    await this.saveSettings();
  }

  private async initializeFeedbackBaseline(): Promise<void> {
    if (this.feedbackState.initialized) return;
    const dispatch = await loadProjectDispatchData(this.app, this.settings);
    this.feedbackState.projectProgress = Object.fromEntries(dispatch.projects.map((project) => [project.runtimeKey, projectMetricProgress(project) ?? 0]));
    const totals = await this.feedbackTotals();
    this.feedbackState.recordTotal = totals.records;
    this.feedbackState.closureTotal = totals.closures;
    this.feedbackState.guardBest = dispatch.report.streak.best;
    this.feedbackState.initialized = true;
    this.feedbackState.initializedAt = new Date().toISOString();
    await this.saveSettings();
  }

  private async feedbackTotals(): Promise<{ records: number; closures: number }> {
    let records = 0;
    let closures = 0;
    for (const { content } of await diaryIndexFor(this.app).entries(this.settings)) {
      if (recordCharacterCount(content, this.settings.recordHeadings) >= 20) records++;
      const raw = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];
      try {
        const frontmatter = raw ? (parseYaml(raw) as Record<string, unknown>) ?? {} : {};
        if (frontmatter["日终收卷"] === true || (typeof frontmatter["日终收卷"] === "string" && frontmatter["日终收卷"].toLowerCase() === "true")) closures++;
      } catch { /* damaged frontmatter is reported by health check */ }
    }
    return { records, closures };
  }

  private async recordCloseFeedbackEvents(dispatch: ProjectDispatchData, date: string): Promise<void> {
    const streak = dispatch.report.streak;
    const totals = await this.feedbackTotals();
    const emit = (event: Parameters<typeof appendJourneyEventToVault>[2]) => appendJourneyEventToVault(this.app, this.settings, event);
    for (const threshold of [7, 14, 30, 60, 100, 365]) {
      if (streak.current !== threshold) continue;
      await emit({ id: automaticJourneyEventId("guard", "streak", threshold, streak.start), date, type: "guard", importance: threshold >= 30 ? "major" : "minor", title: `Streak 达到 ${threshold} 日`, description: `本轮 Streak 始于 ${streak.start}。`, sourceType: "guard", sourceId: streak.start, sourcePath: this.diaryPath(date), autoGenerated: true });
    }
    const periodKey = `record:${streak.start}`;
    if (streak.current > this.feedbackState.guardBest && !this.feedbackState.guardRecordPeriods[periodKey]) {
      await emit({ id: automaticJourneyEventId("record", "guard-best", streak.start), date, type: "record", importance: "major", title: `刷新历史最长 Streak：${streak.current}日`, description: `此前最佳为 ${this.feedbackState.guardBest} 日。`, sourceType: "guard", sourceId: streak.start, sourcePath: this.diaryPath(date), autoGenerated: true });
      this.feedbackState.guardRecordPeriods[periodKey] = true;
    }
    for (const [kind, current, previous, label] of [["record", totals.records, this.feedbackState.recordTotal, "实录"], ["closure", totals.closures, this.feedbackState.closureTotal, "日终收卷"]] as const) {
      for (const threshold of [30, 100, 365]) if (previous < threshold && current >= threshold) await emit({ id: automaticJourneyEventId("record", kind, threshold), date, type: "record", importance: threshold >= 100 ? "major" : "minor", title: `累计完成第 ${threshold} 次${label}`, description: "累计执行节点。", sourceType: kind, sourceId: String(threshold), sourcePath: this.diaryPath(date), autoGenerated: true });
    }
    this.feedbackState.guardBest = Math.max(this.feedbackState.guardBest, streak.best);
    this.feedbackState.recordTotal = totals.records;
    this.feedbackState.closureTotal = totals.closures;
    await this.saveSettings();
  }

  private async returnToHomepageFromLinkedFile(): Promise<void> {
    this.smartReturnArmed = false;
    this.smartReturnCleanup?.();
    this.smartReturnCleanup = null;
    const leaf = this.smartReturnLeaf ?? this.app.workspace.getLeaf(false);
    this.smartReturnLeaf = null;
    const homepageLeaves = [
      ...this.app.workspace.getLeavesOfType(SMART_WORKSPACE_VIEW),
      ...this.app.workspace.getLeavesOfType(LEGACY_SMART_HOMEPAGE_VIEW)
    ].filter((item, index, all) => item !== leaf && all.indexOf(item) === index);
    homepageLeaves.forEach((item) => item.detach());
    await leaf.setViewState({ type: SMART_WORKSPACE_VIEW, active: true });
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    await this.app.workspace.revealLeaf(leaf);
    await this.refreshHomepage();
  }

  private bindSmartReturnLeaf(leaf: WorkspaceLeaf): void {
    this.smartReturnCleanup?.();
    const container = leaf.view.containerEl;
    const mouse = (event: MouseEvent) => {
      const target = event.targetNode?.instanceOf(Element) ? event.targetNode : null;
      if (!this.smartReturnArmed || event.button !== 3 || !target || this.isNavigationInput(target)) return;
      event.preventDefault();
      event.stopPropagation();
      void this.returnToHomepageFromLinkedFile();
    };
    const key = (event: KeyboardEvent) => {
      const target = event.targetNode?.instanceOf(Element) ? event.targetNode : null;
      if (!this.smartReturnArmed || !event.altKey || event.key !== "ArrowLeft" || !target || this.isNavigationInput(target)) return;
      event.preventDefault();
      event.stopPropagation();
      void this.returnToHomepageFromLinkedFile();
    };
    container.addEventListener("mouseup", mouse);
    container.addEventListener("keydown", key);
    this.smartReturnCleanup = () => {
      container.removeEventListener("mouseup", mouse);
      container.removeEventListener("keydown", key);
    };
  }

  openGenericFocusLauncher(preferredProjectId?: string): void {
    void this.openGenericFocusDesktopLauncher(preferredProjectId);
  }

  private async openGenericFocusDesktopLauncher(preferredProjectId?: string): Promise<void> {
    const emptyTargets: FocusTargetGroups = { todos: [], projects: [], recentIds: [] };
    let targetsTask: Promise<FocusTargetGroups> | undefined;
    if (!this.focusController.active) {
      if (FOCUS_BRIDGE_ONLY_BUILD) {
        const provider = this.workspaceFocusTargetsProvider;
        targetsTask = provider
          ? Promise.resolve().then(() => provider()).catch(error => {
            console.error("[Smart WorkSpace] workspace focus target suggestions unavailable", error);
            return emptyTargets;
          })
          : Promise.resolve(emptyTargets);
      } else {
        targetsTask = Promise.resolve().then(() => this.loadFocusTargetGroups()).catch(error => {
          console.error("[Smart WorkSpace] focus target suggestions unavailable", error);
          new Notice("关联项目或今日待办暂不可读取；自由专注仍可使用，请复核同步数据。", 6000);
          return emptyTargets;
        });
      }
    }
    try {
      // Start the native surface first. Target discovery runs concurrently and
      // patches the picker later without resetting text or mode edits.
      const showTask = this.focusCoordinator.showDesktop({ kind: "free" }, "", undefined, true);
      if (targetsTask) void targetsTask.then(targets => this.focusCoordinator.updateLaunchTargets(targets, preferredProjectId))
        .catch(error => console.error("[Smart WorkSpace] Focus target projection failed", error));
      const shown = await showTask;
      if (!shown) new Notice("独立专注窗口不可用，请回到 Obsidian 检查桌面运行环境。", 5000);
    } catch (error) {
      console.error("[Smart WorkSpace] focus native launcher failed", error);
      new Notice("无法打开独立专注窗口。请查看开发者控制台中的具体错误。", 5000);
    }
  }

  private async loadFocusTargetGroups(): Promise<FocusTargetGroups> {
    const [todos, projectWorkspace, recentHistory] = await Promise.all([
      legacyDailyTodoFenceEnabled(this.app.vault.adapter) ? Promise.resolve([]) : loadTodayTodos(this.app, this.settings),
      loadProjectWorkspaceData(this.app, this.settings),
      this.focusCoordinator.recentArchivedSources().catch(() => [])
    ]);
    const projects = projectWorkspace.projects.filter((project) => project.lifecycleState !== "completed" && project.lifecycleState !== "abolished");
    const projectNames = new Map(projects.map((project) => [project.stableId, getWorkspaceDisplayName(project.name)]));
    const linkedMetricIds = new Map(projects.map(project => [project.stableId, uniqueFocusMetricId(project.metrics)]));
    const projectMetrics = new Map(projects.map(project => [project.stableId, project.metrics.filter(eligibleFocusMetric)]));
    const todoChoices: FocusTargetChoice[] = todos.flatMap((todo) => {
      if (legacyDailyTodoFenceEnabled(this.app.vault.adapter)) return [];
      const stableId = todo.stableId;
      if (todo.completed || todo.source === "project" || !stableId) return [];
      const linkedProject = todo.linkedProjectId ? projectNames.get(todo.linkedProjectId) : "";
      const metricOptions = todo.linkedProjectId ? projectMetrics.get(todo.linkedProjectId) ?? [] : [];
      const source: FocusSource = {
        kind: "todo",
        todoId: stableId,
        todoPath: todo.file.path,
        projectId: todo.linkedProjectId || undefined,
        metricId: todo.linkedProjectId ? linkedMetricIds.get(todo.linkedProjectId) : undefined,
        todoTitleSnapshot: todo.text,
        estimatedMinutes: todo.estimatedMinutes ?? undefined
      };
      if (metricOptions.length > 1) return metricOptions.map(metric => ({
        id: `todo:${stableId}:metric:${metric.id}`,
        title: `${todo.text} · ${metric.name}`,
        meta: linkedProject ? `今日待办 · ${linkedProject}` : "今日待办",
        source: { ...source, metricId: metric.id },
        subject: todo.text
      }));
      return [{
        id: `todo:${stableId}`, title: todo.text,
        meta: todo.important ? "今日要事" : linkedProject ? `今日待办 · ${linkedProject}` : "今日待办",
        source, subject: todo.text
      }];
    });
    const projectChoices: FocusTargetChoice[] = projects.flatMap(project => {
      const linked = project.metrics.filter(eligibleFocusMetric);
      const title = getWorkspaceDisplayName(project.name);
      if (linked.length > 1) return linked.map(metric => ({
        id: `project:${project.stableId}:metric:${metric.id}`,
        title: `${title} · ${metric.name}`,
        meta: `累计专注 · ${metric.unit}`,
        source: { kind: "project" as const, projectId: project.stableId, metricId: metric.id, projectNameSnapshot: project.name },
        subject: title
      }));
      return [{
        id: `project:${project.stableId}`,
        title,
        meta: "进行中项目",
        source: { kind: "project" as const, projectId: project.stableId, metricId: linkedMetricIds.get(project.stableId), projectNameSnapshot: project.name },
        subject: title
      }];
    });
    const recentIds: string[] = [];
    const allChoices = [...todoChoices, ...projectChoices];
    const sortedRecent = recentHistory;
    for (const session of sortedRecent) {
      const source = session.source;
      const target = allChoices.find(choice => {
        if (source.kind === "todo") return choice.source.kind === "todo"
          && choice.source.todoId === source.todoId && choice.source.metricId === source.metricId;
        return Boolean(source.projectId && choice.source.kind === "project"
          && choice.source.projectId === source.projectId && choice.source.metricId === source.metricId);
      });
      if (target && !recentIds.includes(target.id)) recentIds.push(target.id);
      if (recentIds.length >= 6) break;
    }
    return { todos: todoChoices, projects: projectChoices, recentIds };
  }

  /** One read per session, never polled with the timer. */
  private async getFocusMetricSnapshot(source: FocusSource): Promise<FocusMetricSnapshot | null> {
    if (!source.projectId || !source.metricId) return null;
    const projects = await loadProjects(this.app, this.settings);
    const project = projects.find(item => item.stableId === source.projectId);
    const evaluation = project?.metricEvaluations.find(item => item.metric.id === source.metricId && eligibleFocusMetric(item.metric));
    if (!evaluation) return null;
    const secondsPerUnit = focusMetricUnitSeconds(evaluation.metric.unit);
    if (!secondsPerUnit) return null;
    return {
      projectId: project!.stableId, metricId: evaluation.metric.id,
      name: evaluation.metric.name, unit: evaluation.metric.unit,
      secondsPerUnit, recordedValue: evaluation.value ?? 0,
      target: evaluation.metric.target
    };
  }

  openFocusLauncher(source: FocusSource = { kind: "free" }, subject = "", inApp = false, draftPlan?: import("./focus/types").FocusPlan, targets?: FocusTargetGroups): void {
    if (this.focusCoordinator.reopenPendingCheckpoint()) return;
    if (!inApp && !this.focusController.active && source.kind !== "free" && subject.trim()) {
      const start = (resolved: FocusSource) => {
        void this.focusCoordinator.start(subject, resolved, draftPlan ?? this.focusCoordinator.plan())
          .then((started) => { if (started) this.openFocusLauncher(); })
          .catch((error) => new Notice(error instanceof Error ? error.message : "无法开始专注。"));
      };
      // Fail closed when the project was not yet in route cache. Otherwise a
      // direct Todo/weekly action silently loses a metric on a multi-metric project.
      if (source.projectId && !source.metricId) {
        void this.loadFocusTargetGroups().then(choices => {
          if (this.focusController.active) return;
          const options = focusProjectMetricOptions(choices, source.projectId!);
          if (options.length > 1) {
            this.openFocusLauncher(source, subject, true, draftPlan, choices);
            return;
          }
          start(options.length === 1 ? { ...source, metricId: options[0].source.metricId } : source);
        }).catch(error => new Notice(error instanceof Error ? error.message : "无法核查项目时间指标。"));
        return;
      }
      start(source);
      return;
    }
    if (!inApp && this.focusController.active && this.settings.focusFloatEnabled) {
      void this.focusCoordinator.showDesktop(source, subject, targets).then((shown) => { if (!shown) this.openFocusLauncher(source, subject, true, draftPlan, targets); });
      return;
    }
    const active = this.focusController.active;
    if (active) {
      if (active.recoveryRequired) {
        new Notice("请先在命令面板运行“结束专注”确认中断记录。");
        return;
      }
      this.openFocusActiveModal();
      return;
    }
    new FocusStartModal(this.app, subject, draftPlan ?? this.focusCoordinator.plan(), this.settings.focusDisplayGlyph, { body: this.settings.focusFontCjk, numeric: this.settings.focusFontNumeric, accent: this.settings.accentColor }, source, targets ?? null, async (value) => {
      const started = await this.focusCoordinator.start(value.subject, value.source, value.plan);
      if (!started) throw new Error("已有一条活动专注。");
      if (this.settings.focusFloatEnabled) void this.focusCoordinator.showDesktop();
    }, (el, selected) => this.paintFocusIcon(el, selected)).open();
  }

  private async openActiveFocusContext(): Promise<void> {
    const source = this.focusController.active?.session.source;
    if (!source) return;
    if (source.owner === "workspace-v1") {
      const handler = this.workspaceFocusContextHandler;
      if (handler) { await handler(); return; }
      new Notice("新版任务工作台尚未就绪，无法返回关联事项。");
      return;
    }
    let path = source.todoPath;
    if (!path && source.projectId) {
      const dispatch = await loadProjectDispatchData(this.app, this.settings);
      path = dispatch.projects.find(project => project.stableId === source.projectId)?.file.path;
    }
    if (!path) { new Notice("关联事项已不存在或无法找到。"); return; }
    bringObsidianToFront();
    await this.app.workspace.openLinkText(path, "");
  }

  refreshFocusPresentation(): void {
    this.focusCoordinator.refreshPresentation();
  }

  smartFocusBrowserStatus() { return this.focusCoordinator?.browserStatus ?? "off"; }

  /** Focus host owns device preferences even when the standalone workspace renders the controls. */
  private smartFocusSettingsQueue: Promise<void> = Promise.resolve();
  updateFocusProductSettings(patchSource: SmartFocusProductPatch | (() => SmartFocusProductPatch), beforeSave?: () => void): Promise<void> {
    const operation = this.smartFocusSettingsQueue.then(async () => {
      beforeSave?.();
      const patch = typeof patchSource === "function" ? patchSource() : patchSource;
      const next: SmartFocusProductPatch = {};
      for (const key of SMART_FOCUS_PRODUCT_KEYS) if (Object.hasOwn(patch, key))
        Object.assign(next, { [key]: structuredClone(patch[key]) });
      if (FOCUS_BRIDGE_ONLY_BUILD) {
        await patchFocusHostDeviceSettings(this.app.vault.adapter, next);
        Object.assign(this.settings, next);
      } else {
        const previous: SmartFocusProductPatch = {};
        for (const key of SMART_FOCUS_PRODUCT_KEYS) if (Object.hasOwn(next, key))
          Object.assign(previous, { [key]: structuredClone(this.settings[key]) });
        Object.assign(this.settings, next);
        try { await this.saveSettings(); }
        catch (error) { Object.assign(this.settings, previous); throw error; }
      }
      // An idle, guarded resource deletion changes only the catalog. The next
      // session reads the saved catalog; no foreground tracker or timer window
      // needs to refresh before the settings UI can acknowledge this deletion.
      const idleCatalogDeletion = FOCUS_BRIDGE_ONLY_BUILD && beforeSave && this.focusCoordinator && !this.focusController.active &&
        Object.keys(next).length === 1 && Object.hasOwn(next, "smartFocusCatalog");
      if (!idleCatalogDeletion) this.refreshFocusPresentation();
    });
    this.smartFocusSettingsQueue = operation.catch(() => {});
    return operation;
  }

  get focusPreset() { return this.focusCoordinator.plan(); }
  async setFocusPresetMode(mode: import("./focus/types").FocusMode): Promise<void> {
    await this.focusCoordinator.rememberPlan({ ...this.focusCoordinator.plan(), mode });
    for (const root of this.connectedRoots()) patchTodayFocus(this, root);
  }

  openFocusForTodo(todo: TodayTodo, mode?: import("./focus/types").FocusMode): void {
    const project = this.lastDispatchData?.projects.find(project => project.stableId === todo.linkedProjectId);
    this.openFocusLauncher(
      { kind: "todo", todoId: todo.stableId, todoPath: todo.file.path, projectId: todo.linkedProjectId || undefined,
        metricId: project ? uniqueFocusMetricId(project.metrics) : undefined,
        todoTitleSnapshot: todo.text, estimatedMinutes: todo.estimatedMinutes ?? undefined },
      todo.text,
      false,
      mode ? { ...this.focusPreset, mode } : undefined
    );
  }

  isTodayMainlineTodo(todo: TodayTodo): boolean {
    return matchesMainlineTodo(this.lastDispatchData?.mainline?.ref, todo);
  }

  isTodayMainlineProjectAction(action: TodayProjectAction): boolean {
    return matchesMainlineProjectAction(this.lastDispatchData?.mainline?.ref, action);
  }

  async setTodayMainlineTodo(todo: TodayTodo): Promise<void> {
    const target = mainlineTargetForTodo(todo);
    if (!target) {
      new Notice("该待办缺少稳定标识，暂不能设为今日主线。");
      return;
    }
    await updateDailySidecar(this.app, todayDateOnly(), this.diaryPath(todayDateOnly()), (sidecar) => { sidecar.mainline = target; });
    this.statisticsCache.invalidate(new Set(["mainline"]));
    const dispatch = this.lastDispatchData;
    if (!dispatch) {
      await this.refreshHomepage();
      return;
    }
    const project = todo.linkedProjectId ? dispatch.projects.find((item) => item.stableId === todo.linkedProjectId) : undefined;
    const projection: TodayMainlineProjection = {
      ref: target,
      title: todo.text,
      completed: todo.completed,
      ...(todo.linkedProjectId ? { projectId: todo.linkedProjectId } : {}),
      ...(project ? { projectName: project.name } : {})
    };
    this.lastDispatchData = { ...dispatch, mainline: projection };
    for (const root of this.connectedRoots()) {
      if (root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel !== "dispatch") continue;
      patchTodayMainlineProjection(this, root, this.lastDispatchData);
      patchHeaderContext(root, "主线", projection.projectName ?? projection.title);
    }
    void loadProjectDispatchData(this.app, this.settings).then((fresh) => {
      if (!matchesMainlineTodo(fresh.mainline?.ref, todo)) return;
      this.cacheDispatchData(fresh);
      for (const root of this.connectedRoots()) {
        if (root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel !== "dispatch") continue;
        patchTodayMainlineProjection(this, root, fresh);
        patchHeaderContext(root, "主线", fresh.mainline?.projectName ?? fresh.mainline?.title ?? "");
      }
    }).catch((error) => console.error("[Smart WorkSpace] mainline reconcile failed", error));
  }

  async setTodayMainlineProjectAction(action: TodayProjectAction): Promise<void> {
    const target = mainlineTargetForProjectAction(action);
    await updateDailySidecar(this.app, todayDateOnly(), this.diaryPath(todayDateOnly()), (sidecar) => { sidecar.mainline = target; });
    this.statisticsCache.invalidate(new Set(["mainline"]));
    const dispatch = this.lastDispatchData;
    if (!dispatch) {
      await this.refreshHomepage();
      return;
    }
    const projection: TodayMainlineProjection = {
      ref: target,
      title: action.metricName ?? action.title,
      completed: action.status === "completed",
      projectId: action.projectId,
      projectName: action.projectName
    };
    this.lastDispatchData = { ...dispatch, mainline: projection };
    for (const root of this.connectedRoots()) {
      if (root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel !== "dispatch") continue;
      patchTodayMainlineProjection(this, root, this.lastDispatchData);
      patchHeaderContext(root, "主线", projection.projectName ?? projection.title);
    }
    void loadProjectDispatchData(this.app, this.settings).then((fresh) => {
      if (!matchesMainlineProjectAction(fresh.mainline?.ref, action)) return;
      this.cacheDispatchData(fresh);
      for (const root of this.connectedRoots()) {
        if (root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel !== "dispatch") continue;
        patchTodayMainlineProjection(this, root, fresh);
        patchHeaderContext(root, "主线", fresh.mainline?.projectName ?? fresh.mainline?.title ?? "");
      }
    }).catch((error) => console.error("[Smart WorkSpace] mainline reconcile failed", error));
  }

  async clearTodayMainline(): Promise<void> {
    const date = todayDateOnly();
    await updateDailySidecar(this.app, date, this.diaryPath(date), (sidecar) => { delete sidecar.mainline; });
    this.statisticsCache.invalidate(new Set(["mainline"]));
    const dispatch = this.lastDispatchData;
    if (!dispatch) {
      await this.refreshHomepage();
      return;
    }
    this.lastDispatchData = { ...dispatch, mainline: null };
    for (const root of this.connectedRoots()) {
      if (root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel !== "dispatch") continue;
      patchTodayMainlineProjection(this, root, this.lastDispatchData);
      patchHeaderContext(root, "", "");
    }
    void loadProjectDispatchData(this.app, this.settings).then((fresh) => {
      if (fresh.mainline) return;
      this.cacheDispatchData(fresh);
      for (const root of this.connectedRoots()) {
        if (root.querySelector<HTMLElement>(".smart-workspace-content")?.dataset.smartWorkspaceLevel !== "dispatch") continue;
        patchTodayMainlineProjection(this, root, fresh);
        patchHeaderContext(root, "", "");
      }
    }).catch((error) => console.error("[Smart WorkSpace] mainline reconcile failed", error));
  }

  openFocusForMainline(mainline: TodayMainlineProjection): void {
    if (this.focusController.active) {
      this.openFocusLauncher();
      return;
    }
    const dispatch = this.lastDispatchData;
    if (!dispatch) { this.openFocusLauncher(); return; }
    if (mainline.ref.kind === "todo") {
      const todo = dispatch.todos.find((item) => matchesMainlineTodo(mainline.ref, item));
      if (todo) { this.openFocusForTodo(todo); return; }
    } else {
      const action = dispatch.projectActions.find((item) => matchesMainlineProjectAction(mainline.ref, item));
      if (action) {
        this.openFocusForTodayProjectAction(action);
        return;
      }
    }
    new Notice("今日主线来源已变化，请重新选择。");
  }

  /** A scheduled action preselects its metric, never starts a clock without a chosen plan. */
  openFocusForTodayProjectAction(action: TodayProjectAction): void {
    const project = this.lastDispatchData?.projects.find(item => item.stableId === action.projectId);
    const metricId = project ? focusMetricForProjectAction(project.metrics, action) : (
      action.kind === "metric-quota" ? action.metricId : undefined
    );
    if (action.kind === "metric-quota" && action.metricId && project && !metricId) {
      new Notice("此时间配额尚未开启 Focus 自动累计，请先修改项目指标的记录方式。", 7000);
      return;
    }
    const source: FocusSource = {
      kind: "project", projectId: action.projectId, metricId,
      projectNameSnapshot: action.projectName
    };
    const subject = action.metricName ?? action.title;
    if (!metricId) {
      // Resolve missing metric ownership without accidentally starting a timer.
      void this.loadFocusTargetGroups().then(choices => {
        const options = focusProjectMetricOptions(choices, action.projectId);
        if (action.kind === "metric-quota" && action.metricId) {
          if (!options.some(choice => choice.source.metricId === action.metricId)) {
            new Notice("此配额的时间指标没有启用 Focus 自动累计，请先检查项目指标设置。", 7000);
            return;
          }
          this.openFocusLauncher({ ...source, metricId: action.metricId }, subject, true);
          return;
        }
        const resolved = options.length === 1 ? { ...source, metricId: options[0].source.metricId } : source;
        this.openFocusLauncher(resolved, subject, true, undefined, options.length > 1 ? choices : undefined);
      }).catch(error => new Notice(error instanceof Error ? error.message : "无法核查项目时间指标。"));
      return;
    }
    this.openFocusLauncher(source, subject, true);
  }

  private openFocusForProjectSource(project: ProjectItem, source: FocusSource, subject: string): void {
    if (project.metrics.filter(eligibleFocusMetric).length > 1 && !source.metricId) {
      void this.loadFocusTargetGroups()
        .then(choices => this.openFocusLauncher(source, subject, true, undefined, choices))
        .catch(error => new Notice(error instanceof Error ? error.message : "无法选择项目时间指标。"));
      return;
    }
    this.openFocusLauncher(source, subject);
  }

  openFocusForProject(project: ProjectItem, subject = ""): void {
    this.openFocusForProjectSource(project, { kind: "project", projectId: project.stableId, metricId: uniqueFocusMetricId(project.metrics), projectNameSnapshot: project.name }, subject || project.name);
  }

  openFocusForWeekly(project: ProjectItem, weekStart: string, subject: string): void {
    this.openFocusForProjectSource(project, { kind: "weekly-focus", projectId: project.stableId, metricId: uniqueFocusMetricId(project.metrics), projectNameSnapshot: project.name, weekStart }, subject || project.name);
  }

  endCurrentFocus(): Promise<void> { return this.endFocusSession(); }

  private async endFocusSession(): Promise<void> {
    const active = this.focusController.active;
    if (!active) { new Notice(t("focus.noActiveSession")); return; }
    if (active.recoveryRequired) { this.focusCoordinator.openRecovery(); return; }
    await this.focusCoordinator.end();
  }

  private paintFocusIcon(el: HTMLElement, source: import("./focus/types").FocusSource): void {
    const settings = this.settings;
    el.replaceChildren();
    if (settings.focusIconImage) el.createEl('img', { attr: { src: settings.focusIconImage, alt: '' } });
    else el.textContent = settings.focusDisplayGlyph;
    const projectId = settings.focusIconMode === 'default' ? '' : source.projectId ?? '';
    el.dataset.iconProject = projectId;
    if (projectId) void this.resolveEmbeddedFocusProjectIcon(source).then(svg => {
      if (svg && el.dataset.iconProject === projectId) {
        const icon = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
        el.replaceChildren(el.ownerDocument.importNode(icon, true));
      }
    }).catch(() => {});
  }
  protected async resolveEmbeddedFocusProjectIcon(_source: import("./focus/types").FocusSource): Promise<string | null> { return null; }

  protected openFocusSettings(): void {
    this.settingsTab?.openFocusSettings();
    const setting = (this.app as unknown as { setting?: { open?: () => void; openTabById?: (id: string) => void } }).setting;
    setting?.open?.();
    setting?.openTabById?.(this.manifest.id);
  }

  private openFocusActiveModal(): void {
    const active = this.focusController.active;
    if (!active) { this.openFocusLauncher(); return; }
    const modal = new Modal(this.app);
    modal.onOpen = () => {
      modal.modalEl.addClass("sws-modal-surface");
      modal.contentEl.addClass("smart-workspace-modal", "sws-focus-launcher");
      modal.contentEl.style.setProperty("--sws-focus-font-display", this.settings.focusFontCjk);
      modal.contentEl.style.setProperty("--sws-focus-font-cjk", this.settings.focusFontCjk);
      modal.contentEl.style.setProperty("--sws-focus-font-latin", this.settings.focusFontNumeric);
      modal.contentEl.style.setProperty("--sws-font-numeric", this.settings.focusFontNumeric);
      const heading = modal.contentEl.createEl("h2", { cls: "sws-focus-launch-heading sws-focus-active-heading" });
      this.paintFocusIcon(heading.createSpan({ cls: 'sws-focus-display-glyph', attr: { 'aria-hidden': 'true' } }), active.session.source);
      heading.createSpan({ text: active.session.subject });
      modal.contentEl.createDiv({ text: focusSourcePresentation(active.session.source).label, cls: "sws-focus-source-identity" });
      const visual = focusVisualState(active);
      modal.contentEl.createDiv({ text: visual.label, cls: "sws-focus-state-chip" });
      const clock = modal.contentEl.createDiv({ text: this.focusController.clock, cls: "smart-homepage-muted sws-focus-active-meta" });
      const unsubscribe = this.focusController.subscribe(() => {
        if (!this.focusController.active || this.focusController.active.session.id !== active.session.id || focusVisualState(this.focusController.active).kind !== visual.kind) modal.close();
        else clock.setText(this.focusController.clock);
      });
      modal.onClose = () => { unsubscribe(); modal.contentEl.empty(); };
      const actions = modal.contentEl.createDiv("smart-homepage-settings-modal-actions");
      if (!active.recoveryRequired) actions.createEl("button", { text: "本次智能专注" }).addEventListener("click", () => { modal.close(); this.focusCoordinator.openSmartFocusSessionSettings(); });
      if (visual.targetReached) actions.createEl("button", { text: "继续计时" }).addEventListener("click", () => modal.close());
      else {
        actions.createEl("button", { text: active.phase?.pausedAt ? "继续" : "暂停" }).addEventListener("click", () => void this.focusController.pauseResume().then(() => modal.close()));
        actions.createEl("button", { text: "下一阶段" }).addEventListener("click", () => void this.focusController.nextPhase().then(() => modal.close()));
      }
      actions.createEl("button", { text: "结束并保存", cls: "mod-cta" }).addEventListener("click", () => { modal.close(); void this.endFocusSession(); });
    };
    modal.onClose = () => modal.contentEl.empty();
    modal.open();
  }

  private async isActiveFocusTodoCompleted(): Promise<boolean | undefined> {
    const source = this.focusController.active?.session.source;
    if (!source?.todoId || !source.todoPath) return undefined;
    const todo = await resolveFocusTodo(this.app, this.settings, source);
    return todo?.completed;
  }

  /** FocusController saves the outcome; this boundary applies permitted Todo effects. */
  private async settleFocusSession(session: FocusSession, settlement: NativeCheckpointSettlement): Promise<void> {
    await settleFocusTodoEffects(this.app, this.settings, session, settlement, {
      isTodoLocked: current => this.isTodoLocked(current),
      beginManagedWrite: path => this.beginManagedWrite(path),
      invalidateCalendarData: path => this.invalidateCalendarData(path),
      refresh: async () => {
        this.markWorkspaceCachesDirty(new Set(["diary", "projects", "focus"]));
        await this.refreshHomepage();
      }
    });
  }

  private addCommands(): void {
    this.addCommand({id:"start-focus",name:t("focus.launch"),callback:()=>this.openGenericFocusLauncher()});
    this.addCommand({id:"start-free-focus",name:t("focus.startFree"),callback:()=>this.openFocusLauncher()});
    this.addCommand({id:"open-thought-desktop",name:"打开思论桌面草稿本",callback:()=>void this.openThoughtTitleModal()});
    this.addCommand({id:"end-focus",name:t("focus.endFocus"),callback:()=>void this.endFocusSession()});
    this.addCommand({
      id: "refresh-smart-homepage",
      name: "刷新工作台",
      callback: () => void this.refreshHomepage()
    });

    this.addCommand({
      id: "new-flashnote",
      name: t("flashnote.defaultName"),
      callback: () => void this.openFocusedFlashnoteCapture("", createFlashnotePendingToken(), "command")
    });

    this.addCommand({
      id: "new-today-todo",
      name: "新建今日待办",
      callback: () => this.openTodoModal()
    });
    this.addCommand({
      id: "capture-today-task",
      name: "聚焦今日待办快速输入",
      callback: () => void (async () => {
        await this.openSmartHomepage("keep");
        await this.setWorkspaceLevel("dispatch");
        const view = this.app.workspace.getLeavesOfType(SMART_WORKSPACE_VIEW)[0]?.view;
        const root = view?.containerEl.querySelector<HTMLElement>(".sws-r1-today");
        if (!root) return;
        root.querySelector<HTMLInputElement>(".sws-r1-today-quick-add input")?.focus({ preventScroll: true });
      })()
    });

    this.addCommand({
      id: "new-project",
      name: "新建项目",
      callback: () => this.openProjectCreateModal()
    });

    this.addCommand({
      id: "open-homepage",
      name: "打开工作台",
      callback: () => void this.openSmartHomepage(this.settings.manualOpenMode)
    });

    this.addCommand({
      id: "close-today-projects",
      name: "日终收卷并回写项目",
      callback: () => void this.closeToday()
    });
    this.addCommand({
      id: "backfill-historical-closeout",
      name: "补录历史实录（选择日期）",
      callback: () => this.openHistoricalCloseoutPicker()
    });

    this.addCommand({
      id: "test-system-notification",
      name: "测试系统提醒",
      callback: () => void this.testNotification()
    });

    this.addCommand({
      id: "health-check",
      name: "检查工作台健康状态",
      callback: () => void this.showHealthCheck()
    });

    this.addCommand({
      id: "reconcile-today-daily-tasks",
      name: "补齐今日每日任务",
      callback: () => void this.repairTodayDailyTasks()
    });

  }

  private async showHealthCheck(): Promise<void> {
    const report = await runWorkspaceHealthCheck(this.app, this.settings);
    new HealthCheckModal(this.app, report.findings, () => void this.confirmRepairDuplicateProjectIds(), () => void this.confirmSyncHistoricalProjectCompletions()).open();
    console.debug("[Smart WorkSpace] health check", report);
  }

  private async confirmRepairDuplicateProjectIds(): Promise<void> {
    const projects = await loadProjects(this.app, this.settings);
    const groups = duplicateProjectIdentityGroups(projects);
    if (!groups.length) {
      new Notice("当前没有重复项目 ID。");
      return;
    }
    const details = groups.map((group) => `${group.stableId}\n${group.paths.map((path) => `  · ${path}`).join("\n")}`).join("\n\n");
    new ConfirmActionModal(
      this.app,
      "修复重复项目ID",
      `每组按路径排序，第一项保留旧 ID，其余项目获得新 ID。仅迁移来源路径可明确归属的历史引用；模糊历史不会猜测。\n\n${details}`,
      "确认修复",
      async () => this.repairDuplicateProjectIds(projects, groups.flatMap((group) => group.paths))
    ).open();
  }

  private async confirmSyncHistoricalProjectCompletions(): Promise<void> {
    const dispatch = await loadProjectDispatchData(this.app, this.settings);
    const targets = dispatch.projects.filter((project) => project.historicalCompletionDate && !project.frontmatterCompleted && !project.phaseOneReopenedAt);
    if (!targets.length) {
      new Notice("没有可可靠同步的历史项目结项事实。");
      return;
    }
    new ConfirmActionModal(
      this.app,
      "同步历史结项事实",
      `将 ${targets.length} 个可靠历史结项事件的原日期写回对应项目 frontmatter。重复 ID 或归属模糊的历史不会处理。`,
      "确认同步",
      async () => {
        this.beginManagedWrite(...targets.map((project) => project.file.path));
        const result = await syncHistoricalProjectCompletions(this.app, targets);
        new Notice(`已同步 ${result.synced} 个项目的历史结项事实。`);
        await this.refreshHomepage();
      }
    ).open();
  }

  private async repairDuplicateProjectIds(projects: ProjectItem[], affectedPaths: string[]): Promise<void> {
    this.beginManagedWrite(...affectedPaths, this.settings.journeyFilePath, this.settings.achievementDefinitionPath);
    const result = await repairDuplicateProjectIdentities(this.app, this.settings, projects, () => createProjectStableId());
    const dispatch = await loadProjectDispatchData(this.app, this.settings);
    const affected = new Set(affectedPaths.map(normalizeProjectSourcePath));
    const oldIds = new Set(result.rekeys.map((item) => item.oldId));
    Object.keys(this.feedbackState.projectProgress).forEach((key) => {
      if ([...oldIds].some((id) => key.startsWith(`${id}::path:`))) delete this.feedbackState.projectProgress[key];
    });
    dispatch.projects.filter((project) => affected.has(normalizeProjectSourcePath(project.file.path))).forEach((project) => {
      this.feedbackState.projectProgress[project.runtimeKey] = projectMetricProgress(project) ?? 0;
    });
    const workspace = await loadAchievementWorkspace(this.app, this.settings, dispatch);
    workspace.progress.filter((progress) =>
      progress.definition.category === "project"
      && affected.has(normalizeProjectSourcePath(progress.definition.condition?.sourcePath ?? ""))
      && progress.unlocked
      && !progress.journeyEvent
    ).forEach((progress) => { this.feedbackState.achievementHistoricalUnknown[progress.definition.id] = true; });
    await this.saveSettings();
    const report = await runWorkspaceHealthCheck(this.app, this.settings);
    new HealthCheckModal(this.app, report.findings, () => void this.confirmRepairDuplicateProjectIds(), () => void this.confirmSyncHistoricalProjectCompletions()).open();
    const summary = `已重置 ${result.rekeys.length} 个重复项目 ID；迁移 ${result.migratedJourneyEvents} 条成就历史、${result.migratedCustomAchievements} 个自定义成就，保留 ${result.copiedImageOverrides} 份图片与 ${result.copiedDisplayOverrides} 份展示覆盖。`;
    new Notice(result.ambiguous.length ? `${summary} ${result.ambiguous.length} 条模糊历史未猜测迁移。` : summary, 7000);
    await this.refreshHomepage();
  }

  private async uniqueMarkdownPath(folder: string, baseName: string): Promise<string> {
    const safeBase = baseName.replace(/[\\/:*?"<>|]/g, "-");
    let index = 0;
    while (true) {
      const suffix = index === 0 ? "" : `-${index + 1}`;
      const path = normalizePath(`${folder}/${safeBase}${suffix}.md`);
      if (!this.app.vault.getAbstractFileByPath(path)) return path;
      index++;
    }
  }

  sealImageResourcePath(): string {
    const defaultPath = normalizePath(this.settings.sealImagePath || DEFAULT_SETTINGS.sealImagePath);
    const validSelected = resolveBrandingVaultPath(
      this.settings.brandingMode,
      normalizePath(this.settings.brandingImagePath || ""),
      defaultPath,
      (path) => this.app.vault.getAbstractFileByPath(path) instanceof TFile
    ) ?? normalizePath(`${this.manifest.dir}/assets/smart-workspace-icon.png`);
    return this.versionedBrandingResource(this.app.vault.adapter.getResourcePath(validSelected));
  }

  homepageBrandingResourcePath(): string | null {
    if (this.settings.brandingMode !== "custom") return null;
    const path = normalizePath(this.settings.brandingImagePath || "");
    if (!isBrandingImagePath(path) || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return null;
    return this.versionedBrandingResource(this.app.vault.adapter.getResourcePath(path));
  }

  headerBackgroundResourcePath(): string | null {
    if (this.settings.headerBackgroundMode !== "custom") return null;
    const path = normalizePath(this.settings.headerBackgroundImagePath || "");
    if (!isBrandingImagePath(path) || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return null;
    return this.versionedBrandingResource(this.app.vault.adapter.getResourcePath(path));
  }

  mainlineBackgroundResourcePath(): string | null {
    if (this.settings.mainlineBackgroundMode !== "custom") return null;
    const path = normalizePath(this.settings.mainlineBackgroundImagePath || "");
    if (!isBrandingImagePath(path) || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return null;
    return this.versionedBrandingResource(this.app.vault.adapter.getResourcePath(path));
  }

  weeklyMainlineBackgroundResourcePath(): string | null {
    if (this.settings.weeklyMainlineBackgroundMode !== "custom") return null;
    const path = normalizePath(this.settings.weeklyMainlineBackgroundImagePath || "");
    if (!isBrandingImagePath(path) || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) return null;
    return this.versionedBrandingResource(this.app.vault.adapter.getResourcePath(path));
  }

  private patchBrandingForVaultChange(path: string, oldPath?: string): boolean {
    const currentPath = normalizePath(this.settings.brandingImagePath || "");
    const headerPath = normalizePath(this.settings.headerBackgroundImagePath || "");
    const mainlinePath = normalizePath(this.settings.mainlineBackgroundImagePath || "");
    const weeklyMainlinePath = normalizePath(this.settings.weeklyMainlineBackgroundImagePath || "");
    const normalizedPath = normalizePath(path);
    const normalizedOldPath = oldPath ? normalizePath(oldPath) : "";
    const brandingRelated = Boolean(currentPath) && (normalizedPath === currentPath || normalizedOldPath === currentPath);
    const headerRelated = Boolean(headerPath) && (normalizedPath === headerPath || normalizedOldPath === headerPath);
    const mainlineRelated = Boolean(mainlinePath) && (normalizedPath === mainlinePath || normalizedOldPath === mainlinePath);
    const weeklyMainlineRelated = Boolean(weeklyMainlinePath) && (normalizedPath === weeklyMainlinePath || normalizedOldPath === weeklyMainlinePath);
    if (!brandingRelated && !headerRelated && !mainlineRelated && !weeklyMainlineRelated) return false;

    let changed = false;
    if (brandingRelated && normalizedOldPath === currentPath) {
      if (isBrandingImagePath(normalizedPath)) this.settings.brandingImagePath = normalizedPath;
      else {
        this.settings.brandingImagePath = "";
        this.settings.brandingMode = "default";
      }
      changed = true;
    }
    if (headerRelated && normalizedOldPath === headerPath) {
      if (isBrandingImagePath(normalizedPath)) this.settings.headerBackgroundImagePath = normalizedPath;
      else {
        this.settings.headerBackgroundImagePath = "";
        this.settings.headerBackgroundMode = "hidden";
      }
      changed = true;
    }
    if (mainlineRelated && normalizedOldPath === mainlinePath) {
      if (isBrandingImagePath(normalizedPath)) this.settings.mainlineBackgroundImagePath = normalizedPath;
      else {
        this.settings.mainlineBackgroundImagePath = "";
        this.settings.mainlineBackgroundMode = "hidden";
      }
      changed = true;
    }
    if (weeklyMainlineRelated && normalizedOldPath === weeklyMainlinePath) {
      if (isBrandingImagePath(normalizedPath)) this.settings.weeklyMainlineBackgroundImagePath = normalizedPath;
      else {
        this.settings.weeklyMainlineBackgroundImagePath = "";
        this.settings.weeklyMainlineBackgroundMode = "hidden";
      }
      changed = true;
    }
    if (changed) void this.saveSettings();
    if (headerRelated || mainlineRelated || weeklyMainlineRelated) void this.refreshHomepage();
    else void this.refreshHeaderBranding();
    return true;
  }

  defaultSealImageResourcePath(): string {
    const fallback = normalizePath(`${this.manifest.dir}/assets/smart-workspace-icon.png`);
    return this.app.vault.adapter.getResourcePath(fallback);
  }

  private versionedBrandingResource(resourcePath: string): string {
    if (!this.brandingResourceVersion) return resourcePath;
    const separator = resourcePath.includes("?") ? "&" : "?";
    return `${resourcePath}${separator}sws-brand=${this.brandingResourceVersion}`;
  }

  private notificationImagePaths(): { imagePath?: string; fallbackImagePath?: string } {
    const fallback = normalizePath(`${this.manifest.dir}/assets/smart-workspace-icon.png`);
    const selected = normalizePath(this.settings.notificationImagePath || this.settings.sealImagePath || "");
    const validSelected = selected && isNotificationImagePath(selected) && this.app.vault.getAbstractFileByPath(selected) instanceof TFile
      ? selected
      : "";
    const adapter = this.app.vault.adapter as typeof this.app.vault.adapter & { getBasePath?: () => string };
    const basePath = adapter.getBasePath?.();
    if (basePath) {
      return {
        imagePath: validSelected ? resolveNotificationImagePath(validSelected, fallback, basePath) : undefined,
        fallbackImagePath: resolveNotificationImagePath("", fallback, basePath)
      };
    }
    return {
      imagePath: validSelected ? this.app.vault.adapter.getResourcePath(validSelected) : undefined,
      fallbackImagePath: this.app.vault.adapter.getResourcePath(fallback)
    };
  }

  private flashnoteCaptureImagePath(): string {
    const images = this.notificationImagePaths();
    return images.imagePath ?? images.fallbackImagePath ?? "";
  }

  private async flashnoteCaptureIdentityPaths() {
    const custom = normalizePath(this.settings.quickCaptureIdentityImagePath || "");
    const adapter = this.app.vault.adapter as typeof this.app.vault.adapter & { getBasePath?: () => string };
    const basePath = String(adapter.getBasePath?.() ?? "").replace(/[\\/]+$/, "");
    const pluginDir = String(this.manifest.dir ?? "");
    const bundledRelative = normalizePath(`${pluginDir}/assets/obsidian.png`);
    const bundledPath = quickCaptureBundledIdentityPath(pluginDir, basePath);
    let customExists = false;
    if (isBrandingImagePath(custom)) {
      try {
        // Managed .smart-workspace assets are written through the adapter and
        // may not have a corresponding Obsidian TFile/index entry.
        const exists = await adapter.exists(custom);
        if (exists) {
          const bytes = await adapter.readBinary(custom);
          customExists = bytes.byteLength > 0;
        }
      } catch (error) {
        console.warn("[Smart WorkSpace] custom Quick Capture identity is unreadable", { custom, error });
      }
    }
    let bundledExists = false;
    try {
      const binary = await adapter.readBinary(bundledRelative);
      bundledExists = binary.byteLength > 0;
    } catch (error) {
      console.error("[Smart WorkSpace] bundled Quick Capture identity is unreadable", { bundledRelative, bundledPath, error });
    }
    const customPath = customExists
      ? basePath
        ? `${basePath}\\${custom.replace(/\//g, "\\")}`
        : adapter.getResourcePath(custom)
      : "";
    const resolution = resolveQuickCaptureIdentity({
      mode: this.settings.quickCaptureIdentityMode,
      bundledPath,
      bundledExists,
      customPath,
      customExists
    });
    if ((window as unknown as { SMART_WORKSPACE_DEBUG?: boolean }).SMART_WORKSPACE_DEBUG === true) {
      console.debug("[Smart WorkSpace] quick capture identity resolution", {
        identityMode: this.settings.quickCaptureIdentityMode,
        configuredRelativePath: custom,
        managedExists: customExists,
        primaryPath: resolution.primaryPath,
        fallbackPath: resolution.fallbackPath,
        sourceKind: resolution.sourceKind,
        requestedExists: customExists || (resolution.sourceKind === "bundled" && bundledExists),
        loadedPath: resolution.primaryPath || resolution.fallbackPath,
        finalImageSource: resolution.sourceKind
      });
    }
    if (resolution.sourceKind === "custom-fallback") {
      console.warn("[Smart WorkSpace] custom Quick Capture identity unavailable; bundled fallback selected", { custom, bundledPath });
    }
    return resolution;
  }

  private notificationIdentity(action: SmartNotificationAction) {
    const images = this.notificationImagePaths();
    return {
      appUserModelId: SMART_NOTIFICATION_AUMID,
      appName: normalizeNotificationAppName(this.settings.notificationAppName),
      action,
      ...images,
      launchUri: smartWorkspaceLaunchUri(action, this.app.vault.getName()),
      persistent: action === "flashnote"
    };
  }

  private async loadReviewWizardOptions(): Promise<ReviewWizardOptions> {
    const execution = new Set<string>();
    const effect = new Set<string>();
    const conclusion = new Set<string>();
    const files = this.app.vault.getMarkdownFiles().filter((file) =>
      file.path.startsWith(`${this.settings.reviewFolder.replace(/\/$/, "")}/`) ||
      file.path === "模板文件/审议模板.md" ||
      /^Attachments\/审议模板.*\.md$/.test(file.path)
    );

    for (const file of files) {
      const frontmatter = await this.readFrontmatter(file);
      this.addOption(execution, frontmatter["执行情况"]);
      this.addOption(effect, frontmatter["效果评价"] ?? frontmatter["效果评估"]);
      this.addOption(conclusion, frontmatter["审查结论"]);
    }

    return {
      execution: this.withFallbacks(execution, ["完全落实", "基本落实", "部分落实", "未落实"]),
      effect: this.withFallbacks(effect, ["优秀", "良好", "一般", "不佳", "待观察"]),
      conclusion: this.withFallbacks(conclusion, ["继续执行", "调整执行", "修订决议", "暂停执行", "废止"])
    };
  }

  private async readFrontmatter(file: TFile): Promise<Record<string, unknown>> {
    const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (cached) return cached;

    const content = await this.app.vault.cachedRead(file);
    const match = /^---\n([\s\S]*?)\n---/.exec(content);
    if (!match) return {};
    const frontmatter: Record<string, string> = {};
    for (const line of match[1].split(/\r?\n/)) {
      const field = /^([^:#][^:]*):\s*(.*)$/.exec(line);
      if (field) frontmatter[field[1].trim()] = field[2].trim().replace(/^"(.*)"$/, "$1");
    }
    return frontmatter;
  }

  private addOption(target: Set<string>, value: unknown): void {
    const values = Array.isArray(value) ? value : [value];
    values
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
      .forEach((item) => target.add(item));
  }

  private withFallbacks(values: Set<string>, fallbacks: string[]): string[] {
    fallbacks.forEach((value) => values.add(value));
    return Array.from(values);
  }

  private yamlText(value: string): string {
    return value.replace(/"/g, '\\"');
  }

  private normalizeSettings(settings: SmartHomepageSettings): SmartHomepageSettings {
    settings.schemaVersion = SETTINGS_SCHEMA_VERSION;
    settings.plannerCapacityByWeekday = normalizePlannerCapacityByWeekday(settings.plannerCapacityByWeekday);
    settings.dailyFlowTheme = (["classic", "mist", "dusk", "ice", "silver"].includes(String(settings.dailyFlowTheme))
      ? settings.dailyFlowTheme : DEFAULT_SETTINGS.dailyFlowTheme);
    settings.dailyFlowBoostPercent = this.clampSetting(settings.dailyFlowBoostPercent, 0, 100, DEFAULT_SETTINGS.dailyFlowBoostPercent);
    settings.dailyFlowSpeedCoefficient = this.clampSetting(settings.dailyFlowSpeedCoefficient, 0, 250, DEFAULT_SETTINGS.dailyFlowSpeedCoefficient);
    settings.dailyFlowTrackHeight = this.clampSetting(settings.dailyFlowTrackHeight, 8, 80, DEFAULT_SETTINGS.dailyFlowTrackHeight);
    settings.dailyFlowParticleRadius = Math.round(this.clampSetting(settings.dailyFlowParticleRadius, 0.3, 6, DEFAULT_SETTINGS.dailyFlowParticleRadius) * 10) / 10;
    const rawLayout = (settings as unknown as { moduleLayout?: SmartModuleLayout | LegacySmartModuleLayout }).moduleLayout;
    settings.moduleLayout = normalizeModuleLayout(rawLayout);
    settings.sealImagePath = isNotificationImagePath(String(settings.sealImagePath ?? ""))
      ? normalizePath(String(settings.sealImagePath))
      : DEFAULT_SETTINGS.sealImagePath;
    const rawBrandingMode = String(settings.brandingMode ?? "");
    if (rawBrandingMode === "default" || rawBrandingMode === "custom" || rawBrandingMode === "hidden") {
      settings.brandingMode = rawBrandingMode;
    } else {
      settings.brandingMode = settings.sealImagePath !== DEFAULT_SETTINGS.sealImagePath ? "custom" : "default";
    }
    settings.brandingImagePath = isBrandingImagePath(String(settings.brandingImagePath ?? ""))
      ? normalizePath(String(settings.brandingImagePath))
      : settings.brandingMode === "custom" ? settings.sealImagePath : "";
    settings.headerBackgroundMode = settings.headerBackgroundMode === "custom" ? "custom" : "hidden";
    settings.headerBackgroundImagePath = isBrandingImagePath(String(settings.headerBackgroundImagePath ?? ""))
      ? normalizePath(String(settings.headerBackgroundImagePath))
      : "";
    settings.headerBackgroundTransparency = this.clampSetting(settings.headerBackgroundTransparency, 0, 100, DEFAULT_SETTINGS.headerBackgroundTransparency);
    settings.mainlineBackgroundMode = settings.mainlineBackgroundMode === "custom" ? "custom" : "hidden";
    settings.mainlineBackgroundImagePath = isBrandingImagePath(String(settings.mainlineBackgroundImagePath ?? ""))
      ? normalizePath(String(settings.mainlineBackgroundImagePath))
      : "";
    settings.mainlineBackgroundTransparency = this.clampSetting(settings.mainlineBackgroundTransparency, 0, 100, DEFAULT_SETTINGS.mainlineBackgroundTransparency);
    settings.mainlineBackgroundOverlayStrength = this.clampSetting(settings.mainlineBackgroundOverlayStrength, 0, 100, DEFAULT_SETTINGS.mainlineBackgroundOverlayStrength);
    settings.mainlineBackgroundFit = settings.mainlineBackgroundFit === "contain" ? "contain" : "cover";
    settings.mainlineBackgroundPosition = (["center", "top", "bottom"].includes(String(settings.mainlineBackgroundPosition))
      ? String(settings.mainlineBackgroundPosition)
      : DEFAULT_SETTINGS.mainlineBackgroundPosition) as SmartHomepageSettings["mainlineBackgroundPosition"];
    settings.mainlineBackgroundFocalX = this.clampSetting(settings.mainlineBackgroundFocalX, 0, 100, DEFAULT_SETTINGS.mainlineBackgroundFocalX);
    settings.mainlineBackgroundFocalY = this.clampSetting(settings.mainlineBackgroundFocalY, 0, 100, DEFAULT_SETTINGS.mainlineBackgroundFocalY);
    settings.mainlineBackgroundZoom = this.clampSetting(settings.mainlineBackgroundZoom, 100, 220, DEFAULT_SETTINGS.mainlineBackgroundZoom);
    settings.mainlineBackgroundTextTone = (["auto", "dark", "light"].includes(String(settings.mainlineBackgroundTextTone))
      ? String(settings.mainlineBackgroundTextTone)
      : DEFAULT_SETTINGS.mainlineBackgroundTextTone) as SmartHomepageSettings["mainlineBackgroundTextTone"];
    settings.weeklyMainlineBackgroundMode = settings.weeklyMainlineBackgroundMode === "custom" ? "custom" : "hidden";
    settings.weeklyMainlineBackgroundImagePath = isBrandingImagePath(String(settings.weeklyMainlineBackgroundImagePath ?? ""))
      ? normalizePath(String(settings.weeklyMainlineBackgroundImagePath))
      : "";
    settings.weeklyMainlineBackgroundTransparency = this.clampSetting(settings.weeklyMainlineBackgroundTransparency, 0, 100, DEFAULT_SETTINGS.weeklyMainlineBackgroundTransparency);

    const previewChars = Number(settings.weekRecordPreviewChars);
    settings.weekRecordPreviewChars = Number.isFinite(previewChars)
      ? Math.min(120, Math.max(30, previewChars))
      : DEFAULT_SETTINGS.weekRecordPreviewChars;

    settings.flashnoteReportPhrases = this.normalizePhraseBank(settings.flashnoteReportPhrases, DEFAULT_SETTINGS.flashnoteReportPhrases);
    settings.reviewReportPhrases = this.normalizePhraseBank(settings.reviewReportPhrases, DEFAULT_SETTINGS.reviewReportPhrases);
    settings.todoReportPhrases = this.normalizePhraseBank(settings.todoReportPhrases, DEFAULT_SETTINGS.todoReportPhrases);
    settings.todoReminderChannel = (["system", "email", "both"].includes(String(settings.todoReminderChannel))
      ? String(settings.todoReminderChannel)
      : DEFAULT_SETTINGS.todoReminderChannel) as SmartHomepageSettings["todoReminderChannel"];
    settings.mailProvider = (["qq", "netease163", "netease126", "custom"].includes(String(settings.mailProvider))
      ? String(settings.mailProvider)
      : DEFAULT_SETTINGS.mailProvider) as SmartHomepageSettings["mailProvider"];
    settings.mailSenderAddress = String(settings.mailSenderAddress ?? "").trim();
    settings.mailRecipientAddress = String(settings.mailRecipientAddress ?? "").trim();
    settings.mailSmtpHost = String(settings.mailSmtpHost ?? "").trim();
    settings.mailSmtpPort = this.clampSetting(settings.mailSmtpPort, 1, 65535, DEFAULT_SETTINGS.mailSmtpPort);
    settings.mailSmtpSecurity = settings.mailSmtpSecurity === "starttls" ? "starttls" : "ssl";
    settings.mailSmtpUsername = String(settings.mailSmtpUsername ?? "").trim();
    settings.globalFlashnoteShortcut = normalizeGlobalShortcut(String(settings.globalFlashnoteShortcut ?? "")) ?? "";
    settings.globalFlashnoteShortcutEnabled = settings.globalFlashnoteShortcutEnabled === true && !!settings.globalFlashnoteShortcut;
    settings.globalThoughtShortcutEnabled = settings.globalThoughtShortcutEnabled !== false;
    settings.globalThoughtShortcut = normalizeGlobalShortcut(String(settings.globalThoughtShortcut ?? "")) ?? DEFAULT_SETTINGS.globalThoughtShortcut;
    settings.focusDefaultMode = (["classic", "pomodoro", "stopwatch", "last"].includes(String(settings.focusDefaultMode)) ? settings.focusDefaultMode : DEFAULT_SETTINGS.focusDefaultMode);
    const focusMinutes = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Math.max(1, Math.min(360, Math.round(Number(value)))) : fallback;
    settings.focusClassicMinutes = focusMinutes(settings.focusClassicMinutes, DEFAULT_SETTINGS.focusClassicMinutes);
    settings.focusPomodoroMinutes = focusMinutes(settings.focusPomodoroMinutes, DEFAULT_SETTINGS.focusPomodoroMinutes);
    settings.focusShortBreakMinutes = focusMinutes(settings.focusShortBreakMinutes, DEFAULT_SETTINGS.focusShortBreakMinutes);
    settings.focusLongBreakMinutes = focusMinutes(settings.focusLongBreakMinutes, DEFAULT_SETTINGS.focusLongBreakMinutes);
    settings.focusLongBreakEvery = Math.min(12, focusMinutes(settings.focusLongBreakEvery, DEFAULT_SETTINGS.focusLongBreakEvery));
    settings.focusAutoStartBreak = settings.focusAutoStartBreak === true;
    settings.focusAutoStartNext = settings.focusAutoStartNext === true;
    settings.focusCollectionRewardsEnabled = settings.focusCollectionRewardsEnabled === true;
    settings.globalFocusShortcutEnabled = settings.globalFocusShortcutEnabled !== false;
    settings.globalFocusShortcut = normalizeGlobalShortcut(String(settings.globalFocusShortcut ?? "")) ?? DEFAULT_SETTINGS.globalFocusShortcut;
    settings.focusFloatDensity = (["standard", "compact", "sidebar", "orb"].includes(String(settings.focusFloatDensity))
      ? String(settings.focusFloatDensity)
      : DEFAULT_SETTINGS.focusFloatDensity) as SmartHomepageSettings["focusFloatDensity"];
    settings.focusFloatDefaultDensity = (["standard", "compact", "sidebar", "orb"].includes(String(settings.focusFloatDefaultDensity))
      ? String(settings.focusFloatDefaultDensity)
      : DEFAULT_SETTINGS.focusFloatDefaultDensity) as SmartHomepageSettings["focusFloatDefaultDensity"];
    settings.focusFloatDockSide = settings.focusFloatDockSide === "left" ? "left" : "right";
    settings.focusIconImage = normalizeTimerImage(settings.focusIconImage);
    settings.focusDisplayGlyph = normalizeFocusDisplayGlyph(settings.focusDisplayGlyph);
    settings.focusFontDisplay = normalizeFocusFontFamily(settings.focusFontDisplay, DEFAULT_FOCUS_DISPLAY_FONT);
    settings.focusFontCjk = normalizeFocusFontFamily(settings.focusFontCjk, DEFAULT_FOCUS_CJK_FONT);
    settings.focusFontLatin = normalizeFocusFontFamily(settings.focusFontLatin, DEFAULT_FOCUS_LATIN_FONT);
    settings.focusFontNumeric = normalizeFocusFontFamily(settings.focusFontNumeric, DEFAULT_FOCUS_NUMERIC_FONT);
    settings.focusOrbSize = normalizeFocusOrbSize(settings.focusOrbSize);
    settings.focusOrbFollowTheme = settings.focusOrbFollowTheme === true;
    settings.focusOrbAppearance = normalizeFocusOrbAppearance(settings.focusOrbAppearance);
    settings.flashnoteCaptureTitle = String(settings.flashnoteCaptureTitle ?? DEFAULT_SETTINGS.flashnoteCaptureTitle);
    settings.flashnoteCaptureHint = String(settings.flashnoteCaptureHint ?? DEFAULT_SETTINGS.flashnoteCaptureHint);
    settings.quickCaptureIdentityMode = (["default", "custom", "hidden"].includes(String(settings.quickCaptureIdentityMode))
      ? String(settings.quickCaptureIdentityMode)
      : DEFAULT_SETTINGS.quickCaptureIdentityMode) as SmartHomepageSettings["quickCaptureIdentityMode"];
    settings.quickCaptureIdentityImagePath = isBrandingImagePath(String(settings.quickCaptureIdentityImagePath ?? ""))
      ? normalizePath(String(settings.quickCaptureIdentityImagePath))
      : "";
    settings.quickCaptureOrganizationLabel = String(settings.quickCaptureOrganizationLabel ?? DEFAULT_SETTINGS.quickCaptureOrganizationLabel).trim() || DEFAULT_SETTINGS.quickCaptureOrganizationLabel;
    delete (settings as SmartHomepageSettings & { flashnoteTemplateQuestions?: string[] }).flashnoteTemplateQuestions;
    settings.dailyTodoTemplate = String(settings.dailyTodoTemplate ?? "");
    settings.dailyTaskTemplatePath = normalizePath(String(settings.dailyTaskTemplatePath ?? DEFAULT_SETTINGS.dailyTaskTemplatePath));
    settings.calendarDefaultView = "month";
    settings.calendarShowIsoWeek = Boolean(settings.calendarShowIsoWeek);
    settings.calendarInboxPath = normalizePath(String(settings.calendarInboxPath ?? DEFAULT_SETTINGS.calendarInboxPath).trim() || DEFAULT_SETTINGS.calendarInboxPath);
    settings.calendarShowRoutinePreview = false;
    settings.calendarWeekendEmphasis = normalizeCalendarWeekendEmphasis(settings.calendarWeekendEmphasis);
    settings.calendarMonthRecordPreviewLines = normalizeCalendarMonthRecordPreviewLines(settings.calendarMonthRecordPreviewLines);
    settings.calendarWeekCardWidth = normalizeCalendarWeekCardWidth(settings.calendarWeekCardWidth);
    settings.calendarProjectDeadlinesEnabled = settings.calendarProjectDeadlinesEnabled === true;
    settings.calendarProjectDeadlineIds = Array.isArray(settings.calendarProjectDeadlineIds)
      ? settings.calendarProjectDeadlineIds.map((value) => String(value)).filter(Boolean)
      : [];
    settings.calendarMonthShowKeyEvents = settings.calendarMonthShowKeyEvents !== false;
    settings.calendarReviewDisplayLayers = normalizeCalendarReviewLayers(settings.calendarReviewDisplayLayers);
    settings.calendarMonthShowPastEvents = settings.calendarMonthShowPastEvents === true;
    settings.calendarMonthShowCompletedPastEvents = settings.calendarMonthShowCompletedPastEvents === true;
    settings.calendarWeekPastMode = (["schedule", "record", "future"].includes(String(settings.calendarWeekPastMode))
      ? String(settings.calendarWeekPastMode)
      : DEFAULT_SETTINGS.calendarWeekPastMode) as SmartHomepageSettings["calendarWeekPastMode"];
    settings.opinionFolder = normalizePath(String(settings.opinionFolder ?? DEFAULT_SETTINGS.opinionFolder).trim() || DEFAULT_SETTINGS.opinionFolder);
    settings.notificationAppName = normalizeNotificationAppName(String(settings.notificationAppName ?? DEFAULT_SETTINGS.notificationAppName));
    settings.notificationImagePath = isNotificationImagePath(String(settings.notificationImagePath ?? ""))
      ? normalizePath(String(settings.notificationImagePath))
      : "";
    settings.hideCompletedTodos = Boolean(settings.hideCompletedTodos);
    settings.showQueueDragHandle = settings.showQueueDragHandle === true;
    settings.projectStaleThresholdDays = this.clampSetting(settings.projectStaleThresholdDays, 1, 30, DEFAULT_SETTINGS.projectStaleThresholdDays);
    settings.projectSituationOrder = Array.isArray(settings.projectSituationOrder)
      ? settings.projectSituationOrder.map((value) => String(value)).filter(Boolean)
      : [];
    const progressWeights = settings.todayProgressWeights ?? DEFAULT_SETTINGS.todayProgressWeights;
    settings.todayProgressWeights = {
      keyTasks: this.clampSetting(progressWeights.keyTasks, 0, 100, 40),
      projectPlans: this.clampSetting(progressWeights.projectPlans, 0, 100, 25),
      normalTodos: 0,
      habits: this.clampSetting(progressWeights.habits, 0, 100, 15)
    };
    if (Object.values(settings.todayProgressWeights).every((value) => value === 0)) settings.todayProgressWeights = { ...DEFAULT_SETTINGS.todayProgressWeights };
    settings.headerKicker = String(settings.headerKicker ?? DEFAULT_SETTINGS.headerKicker);
    settings.titlePrimary = String(settings.titlePrimary ?? DEFAULT_SETTINGS.titlePrimary);
    settings.titleSecondary = String(settings.titleSecondary ?? DEFAULT_SETTINGS.titleSecondary);
    settings.headerSubtitle = String(settings.headerSubtitle ?? DEFAULT_SETTINGS.headerSubtitle);
    settings.viewTitle = String(settings.viewTitle ?? DEFAULT_SETTINGS.viewTitle);
    if (settings.titlePrimary === "SMART") settings.titlePrimary = "Smart";
    settings.interfaceDensity = settings.interfaceDensity === "comfortable" ? "comfortable" : "compact";
    if (!["sp", "obsidian", "wenkai"].includes(settings.homepageFontFamily)) {
      settings.homepageFontFamily = DEFAULT_SETTINGS.homepageFontFamily;
    }
    const homepageFontSize = Number(settings.homepageFontSize);
    settings.homepageFontSize = Number.isFinite(homepageFontSize)
      ? Math.min(40, Math.max(10, homepageFontSize))
      : DEFAULT_SETTINGS.homepageFontSize;
    settings.closeoutTitleFontSize = this.clampSetting(settings.closeoutTitleFontSize, 22, 42, DEFAULT_SETTINGS.closeoutTitleFontSize);
    settings.closeoutBodyFontSize = this.clampSetting(settings.closeoutBodyFontSize, 14, 26, DEFAULT_SETTINGS.closeoutBodyFontSize);
    settings.closeoutNavFontSize = this.clampSetting(settings.closeoutNavFontSize, 11, 19, DEFAULT_SETTINGS.closeoutNavFontSize);
    settings.closeoutMaterialTitleFontSize = this.clampSetting(settings.closeoutMaterialTitleFontSize, 12, 23, DEFAULT_SETTINGS.closeoutMaterialTitleFontSize);
    settings.closeoutMaterialMetaFontSize = this.clampSetting(settings.closeoutMaterialMetaFontSize, 10, 19, DEFAULT_SETTINGS.closeoutMaterialMetaFontSize);
    settings.progressRingFontFamily = String(settings.progressRingFontFamily ?? DEFAULT_SETTINGS.progressRingFontFamily).trim() || DEFAULT_SETTINGS.progressRingFontFamily;
    const progressRingFontSize = Number(settings.progressRingFontSize);
    settings.progressRingFontSize = Number.isFinite(progressRingFontSize)
      ? Math.min(50, Math.max(5, progressRingFontSize))
      : DEFAULT_SETTINGS.progressRingFontSize;
    settings.progressDisplay = (["ring", "bar", "number"].includes(settings.progressDisplay)
      ? settings.progressDisplay
      : DEFAULT_SETTINGS.progressDisplay);
    settings.progressRingSize = this.clampSetting(settings.progressRingSize, 32, 72, DEFAULT_SETTINGS.progressRingSize);
    settings.progressRingStroke = this.clampSetting(settings.progressRingStroke, 2, 8, DEFAULT_SETTINGS.progressRingStroke);
    settings.progressAnimationEnabled = settings.progressAnimationEnabled !== false;
    settings.progressAnimationDuration = this.clampSetting(settings.progressAnimationDuration, 0, 600, DEFAULT_SETTINGS.progressAnimationDuration);
    settings.executionCompactThreshold = this.clampSetting(settings.executionCompactThreshold, 1, 20, DEFAULT_SETTINGS.executionCompactThreshold);
    settings.calendarSplitRatio = normalizeCalendarSplitRatio(settings.calendarSplitRatio);
    settings.todayTaskSplit = this.clampSetting(settings.todayTaskSplit, 0.32, 0.55, DEFAULT_SETTINGS.todayTaskSplit);
    settings.reviewSplit = this.clampSetting(settings.reviewSplit, 0.35, 0.7, DEFAULT_SETTINGS.reviewSplit);
    settings.defaultProjectReviewDays = this.clampSetting(settings.defaultProjectReviewDays, 1, 365, DEFAULT_SETTINGS.defaultProjectReviewDays);
    settings.overviewSplit = this.clampSetting(settings.overviewSplit, 0.45, 0.82, DEFAULT_SETTINGS.overviewSplit);
    settings.departmentSidebarWidth = this.clampSetting(settings.departmentSidebarWidth, 150, 320, DEFAULT_SETTINGS.departmentSidebarWidth);
    settings.departmentSidebarExpanded = settings.departmentSidebarExpanded !== false;
    settings.thoughtTitlesExpanded = Boolean(settings.thoughtTitlesExpanded);
    settings.dossierSplit = this.clampSetting(settings.dossierSplit, 0.55, 0.88, DEFAULT_SETTINGS.dossierSplit);
    settings.dossierSidebarExpanded = settings.dossierSidebarExpanded === true;
    settings.projectDataSidebarExpanded = settings.projectDataSidebarExpanded !== false;
    settings.projectGridAutoColumns = settings.projectGridAutoColumns !== false;
    settings.projectGridDensity = ([2, 3, 4, 5, 6].includes(Number(settings.projectGridDensity)) ? Number(settings.projectGridDensity) : 2) as SmartHomepageSettings["projectGridDensity"];
    settings.statisticsMonthHoverTone = (["orange", "purple", "blue", "green", "gray"] as const).includes(settings.statisticsMonthHoverTone) ? settings.statisticsMonthHoverTone : "purple";
    settings.statisticsMonthHoverDelaySeconds = this.clampSetting(settings.statisticsMonthHoverDelaySeconds, 0.5, 3, DEFAULT_SETTINGS.statisticsMonthHoverDelaySeconds);
    settings.modalOpacity = this.clampSetting(settings.modalOpacity, 60, 100, DEFAULT_SETTINGS.modalOpacity);
    settings.dossierTrendEnabled = settings.dossierTrendEnabled !== false;
    settings.recentDossierLimit = this.clampSetting(settings.recentDossierLimit, 3, 12, DEFAULT_SETTINGS.recentDossierLimit);
    settings.projectChartMode = settings.projectChartMode === "compact" || settings.projectChartMode === "emphasis"
      ? settings.projectChartMode
      : "standard";
    settings.projectChartPointSize = this.clampSetting(settings.projectChartPointSize, 2, 8, DEFAULT_SETTINGS.projectChartPointSize);
    settings.projectChartPrimaryLineWidth = this.clampSetting(settings.projectChartPrimaryLineWidth, 1, 5, DEFAULT_SETTINGS.projectChartPrimaryLineWidth);
    settings.projectChartRawStrength = this.clampSetting(settings.projectChartRawStrength, 10, 80, DEFAULT_SETTINGS.projectChartRawStrength);
    settings.projectChartTextSize = this.clampSetting(settings.projectChartTextSize, 11, 22, DEFAULT_SETTINGS.projectChartTextSize);
    settings.projectChartTargetStrength = this.clampSetting(settings.projectChartTargetStrength, 20, 100, DEFAULT_SETTINGS.projectChartTargetStrength);
    settings.accentColor = /^#[0-9a-f]{6}$/i.test(String(settings.accentColor ?? "")) ? String(settings.accentColor) : "";
    settings.railFillColor = /^#[0-9a-f]{6}$/i.test(String(settings.railFillColor ?? "")) ? String(settings.railFillColor) : "";
    settings.weekOverviewDays = ([3, 5, 7].includes(Number(settings.weekOverviewDays))
      ? Number(settings.weekOverviewDays)
      : DEFAULT_SETTINGS.weekOverviewDays) as SmartHomepageSettings["weekOverviewDays"];
    settings.streakRule = {
      version: "grade-v2",
      effectiveFrom: /^\d{4}-\d{2}-\d{2}$/.test(String(settings.streakRule?.effectiveFrom ?? ""))
        ? String(settings.streakRule.effectiveFrom)
        : ""
    };
    settings.showTodayStatusRail = settings.showTodayStatusRail === true;
    settings.showLegacyDailySummaryEntry = settings.showLegacyDailySummaryEntry === true;
    settings.feedbackEnabled = settings.feedbackEnabled !== false;
    settings.guardRequireRecord = settings.guardRequireRecord !== false;
    settings.guardRequireClose = settings.guardRequireClose !== false;
    settings.guardRequireCoreHabit = settings.guardRequireCoreHabit !== false;
    settings.financeGuardContributesToGuard = settings.financeGuardContributesToGuard === true;
    settings.guardCoreHabitId = String(settings.guardCoreHabitId ?? "").trim();
    settings.automaticMilestones = settings.automaticMilestones !== false;
    settings.writeJourney = settings.writeJourney !== false;
    settings.achievementEnabled = settings.achievementEnabled !== false;
    settings.showLockedAchievements = settings.showLockedAchievements !== false;
    settings.journeyFilePath = normalizePath(String(settings.journeyFilePath ?? DEFAULT_SETTINGS.journeyFilePath)).trim() || DEFAULT_SETTINGS.journeyFilePath;
    settings.achievementDefinitionPath = normalizePath(String(settings.achievementDefinitionPath ?? DEFAULT_SETTINGS.achievementDefinitionPath)).trim() || DEFAULT_SETTINGS.achievementDefinitionPath;
    settings.financeRootPath = normalizePath(String(settings.financeRootPath ?? DEFAULT_SETTINGS.financeRootPath)).trim() || DEFAULT_SETTINGS.financeRootPath;
    settings.financeRegistryPath = normalizePath(String(settings.financeRegistryPath ?? `${settings.financeRootPath}/账本.md`).trim() || `${settings.financeRootPath}/账本.md`);
    if (!settings.financeRegistryPath.startsWith(settings.financeRootPath)) settings.financeRegistryPath = normalizePath(`${settings.financeRootPath}/账本.md`);
    settings.financeEnabledDate = /^\d{4}-\d{2}-\d{2}$/.test(String(settings.financeEnabledDate ?? "")) ? String(settings.financeEnabledDate) : "";
    const emergencyTarget = Number(settings.financeEmergencyFundTargetCents);
    settings.financeEmergencyFundTargetCents = Number.isFinite(emergencyTarget) && emergencyTarget >= 0 ? Math.floor(emergencyTarget) : DEFAULT_SETTINGS.financeEmergencyFundTargetCents;
    const budgetWarningThreshold = Number(settings.financeBudgetWarningThreshold);
    settings.financeBudgetWarningThreshold = Number.isFinite(budgetWarningThreshold)
      ? Math.min(100, Math.max(1, Math.floor(budgetWarningThreshold)))
      : DEFAULT_SETTINGS.financeBudgetWarningThreshold;
    settings.financeEmergencyFundAccountIds = Array.isArray(settings.financeEmergencyFundAccountIds)
      ? settings.financeEmergencyFundAccountIds.map((item) => String(item).trim()).filter(Boolean)
      : [...DEFAULT_SETTINGS.financeEmergencyFundAccountIds];
    settings.financeDefaultAccountId = String(settings.financeDefaultAccountId ?? "").trim();
    settings.financeDefaultExpenseCategoryId = String(settings.financeDefaultExpenseCategoryId ?? "").trim();
    settings.financeDefaultIncomeCategoryId = String(settings.financeDefaultIncomeCategoryId ?? "").trim();
    settings.financeLastAccountByCategory = Object.fromEntries(Object.entries(settings.financeLastAccountByCategory ?? {}).map(([key, value]): [string, string] => [key.trim(), propertyText(value).trim()]).filter(([key, value]) => Boolean(key) && Boolean(value)));
    settings.financeLastAccountByType = {
      expense: String(settings.financeLastAccountByType?.expense ?? "").trim(),
      income: String(settings.financeLastAccountByType?.income ?? "").trim(),
      transfer: String(settings.financeLastAccountByType?.transfer ?? "").trim(),
      refund: String(settings.financeLastAccountByType?.refund ?? "").trim()
    };
    settings.feedbackAnimation = (["off", "subtle", "moderate"].includes(settings.feedbackAnimation)
      ? settings.feedbackAnimation
      : DEFAULT_SETTINGS.feedbackAnimation);
    return settings;
  }

  private registerModalOpacity(): void {
    const workspace = this.app.workspace;
    this.modalDocuments.add(workspace.containerEl.ownerDocument);
    this.applyModalOpacity();
    workspace.onLayoutReady(() => {
      if (!this.backgroundTasks.active) return;
      workspace.iterateAllLeaves(leaf => {
        const doc = leaf.getContainer()?.doc;
        if (doc) this.modalDocuments.add(doc);
      });
      this.applyModalOpacity();
    });
    this.registerEvent(workspace.on("window-open", win => {
      this.modalDocuments.add(win.doc);
      win.doc.body.style.setProperty("--sws-modal-opacity", `${this.settings.modalOpacity}%`);
    }));
    this.registerEvent(workspace.on("window-close", win => {
      win.doc.body.style.removeProperty("--sws-modal-opacity");
      this.modalDocuments.delete(win.doc);
    }));
  }

  private applyModalOpacity(): void {
    for (const doc of this.modalDocuments) {
      doc.body.style.setProperty("--sws-modal-opacity", `${this.settings.modalOpacity}%`);
    }
  }

  private clampSetting(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  }

  private normalizePhraseBank(value: unknown, fallback: string[]): string[] {
    const source = Array.isArray(value) ? value : [];
    const clean = source.map((item) => String(item).trim()).filter(Boolean);
    return clean.length > 0 ? clean : [...fallback];
  }
}
