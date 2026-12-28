import { STATISTICS_DEFAULTS, type StatisticsAppearance } from './statistics-appearance';
import { normalizeCalendarReviewLayers, type CalendarReviewLayer } from "../data/calendar-review";
import { DEFAULT_FOCUS_ORB_APPEARANCE, FOCUS_ORB_DEFAULT_SIZE, normalizeFocusOrbAppearance, normalizeFocusOrbSize, type FocusOrbAppearance } from "../focus/orb-appearance";
import { FOCUS_TIMER_DIMENSIONS, normalizeFocusTimerDimension } from "../focus/timer-window-size";
import { DEFAULT_FOCUS_NUMERIC_FONT, normalizeFocusFontFamily, resolveFocusNumericFont } from "../focus/display";
import { normalizeSmartFocusCatalog, type SmartFocusCatalog } from "../focus/smart-focus-catalog";

export type SmartOpenMode = "replace-all" | "replace-current" | "keep";
export type SmartSealPosition = "right" | "below" | "hidden";
export type SmartBrandingMode = "default" | "custom" | "hidden";
export type SmartWeekOverviewDays = 3 | 5 | 7;
export type SmartInterfaceDensity = "compact" | "comfortable";
export type SmartProgressDisplay = "ring" | "bar" | "number";
export type SmartFeedbackAnimation = "off" | "subtle" | "moderate";
export type SmartDailyFlowTheme = "classic" | "mist" | "dusk" | "ice" | "silver";
export type SmartCalendarDefaultView = "month" | "week" | "list";
export type SmartCalendarWeekPastMode = "schedule" | "record" | "future";
export type SmartCalendarThoughtExpansion = "collapsed" | "first" | "all";
export type SmartStreakRuleVersion = "legacy-guard" | "grade-v2";
export interface SmartStreakRuleState {
  version: "grade-v2";
  /** First date governed by grade-v2. Empty only during the one-time 0.18.7 migration. */
  effectiveFrom: string;
}
export type SmartQuickCaptureIdentityMode = "default" | "custom" | "hidden";
export type SmartModuleId = "project-progress" | "due-decisions" | "today-todos";
export type SmartModuleSpan = 4 | 6 | 8 | 12;
export type SmartFinanceQuickType = "expense" | "income" | "transfer" | "refund";
export type SmartProjectChartMode = "compact" | "standard" | "emphasis";
export const PROJECT_OVERVIEW_LAYOUTS = ['focus', 'cards', 'list'] as const;
export type ProjectOverviewLayout = typeof PROJECT_OVERVIEW_LAYOUTS[number];
export function isProjectOverviewLayout(value: unknown): value is ProjectOverviewLayout {
  return PROJECT_OVERVIEW_LAYOUTS.some(layout => layout === value);
}
export const PROJECT_PRIORITY_LIMIT = 4;
export interface ProjectPriority {
  mode: 'due' | 'custom';
  ids: string[];
}
export function normalizeProjectPriority(value: unknown): ProjectPriority {
  const ids: string[] = [];
  if (!value || typeof value !== 'object' || !('ids' in value) || !Array.isArray(value.ids)) return {mode:'due', ids};
  for (const id of value.ids) {
    if (typeof id === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(id) && !ids.includes(id)) ids.push(id);
    if (ids.length === PROJECT_PRIORITY_LIMIT) break;
  }
  return { mode: ids.length && 'mode' in value && value.mode === 'custom' ? 'custom' : 'due', ids };
}
export interface ProjectTone {
  mode: 'default' | 'theme' | 'custom';
  /** Remember the last custom swatch even when a different mode is active. */
  color: string;
}
/** Preserve a live CSS reference, including the desktop default's dark variant. */
export function workspaceAccent(color: string): string {
  return color === DEFAULT_SETTINGS.accentColor ? `var(--sws-default-blue, ${color})` : color;
}
export function normalizeProjectTone(raw: unknown): ProjectTone {
  const { mode, color } = (raw ?? {}) as Partial<ProjectTone>;
  if (mode === 'default' || mode === 'theme' || mode === 'custom') {
    if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) return { mode, color: color.toLowerCase() };
    if (mode === 'theme') return { ...DEFAULT_SETTINGS.projectTone, mode };
  }
  return { ...DEFAULT_SETTINGS.projectTone };
}
export const PROJECT_OVERVIEW_KEYS = ['projectOverviewLayout', 'projectPriority', 'projectGridAutoColumns', 'projectGridDensity', 'projectTone'] as const;
export type OverviewPreferences = Pick<SmartHomepageSettings, typeof PROJECT_OVERVIEW_KEYS[number]>;
export type SmartProjectGridDensity = 2 | 3 | 4 | 5 | 6;
export type SmartStatisticsMonthHoverTone = "orange" | "purple" | "blue" | "green" | "gray";
export type SmartFocusDefaultMode = "classic" | "pomodoro" | "stopwatch" | "last";
export type SmartFocusFloatDensity = "standard" | "compact" | "sidebar" | "orb";
export type SmartFocusMiniDensity = Exclude<SmartFocusFloatDensity, "standard">;
export type SmartFocusDockSide = "left" | "right";
export type SmartHeaderBackgroundMode = "hidden" | "custom";
export type SmartMainlineBackgroundFit = "cover" | "contain";
export type SmartMainlineBackgroundPosition = "center" | "top" | "bottom";
export type SmartMainlineBackgroundTextTone = "auto" | "dark" | "light";
export type SmartTodoReminderChannel = "system" | "email" | "both";
export type SmartMailProvider = "qq" | "netease163" | "netease126" | "custom";
export type SmartMailSecurity = "ssl" | "starttls";
export type CalendarColorKey = "keyEvent" | "normal" | "important" | "projectDeadline" | "routine" | "reviewProject" | "reviewCompleted" | "reviewUnfinished";
export type CalendarColorPreferences = Record<CalendarColorKey, string>;
export const DEFAULT_CALENDAR_COLORS: CalendarColorPreferences = {
  keyEvent: "#4d7afe", normal: "#8f9399", important: "#dcb732", projectDeadline: "#ff2e2e", routine: "#6d8875",
  reviewProject: "#7b96b4", reviewCompleted: "#8f9399", reviewUnfinished: "#9299a3"
};
export function normalizeCalendarColors(value: unknown): CalendarColorPreferences {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(DEFAULT_CALENDAR_COLORS).map(([key, fallback]) =>
    [key, typeof source[key] === "string" && /^#[0-9a-f]{6}$/i.test(source[key]) ? source[key] : fallback]
  )) as CalendarColorPreferences;
}

export type LightSurfaceColorKey = "canvas" | "surface" | "secondary";
export type LightSurfaceColorPreferences = Record<LightSurfaceColorKey, string>;
export const DEFAULT_LIGHT_SURFACE_COLORS: LightSurfaceColorPreferences = {
  canvas: "#ffffff",
  surface: "#fcfcfc",
  secondary: "#eeecec"
};
export function normalizeLightSurfaceColors(value: unknown): LightSurfaceColorPreferences {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(DEFAULT_LIGHT_SURFACE_COLORS).map(([key, fallback]) =>
    [key, typeof source[key] === "string" && /^#[0-9a-f]{6}$/i.test(source[key]) ? source[key] : fallback]
  )) as LightSurfaceColorPreferences;
}

export interface SmartModuleLayoutItem {
  id: SmartModuleId;
  order: number;
  span: SmartModuleSpan;
  visible: boolean;
}

export type SmartModuleLayout = SmartModuleLayoutItem[];

export interface LegacySmartModuleLayout {
  top?: SmartModuleId[];
  left?: SmartModuleId[];
  right?: SmartModuleId[];
  bottom?: SmartModuleId[];
}

export const SETTINGS_SCHEMA_VERSION = 48;

export type PlannerWeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type PlannerCapacityByWeekday = Record<PlannerWeekdayKey, number>;
export const DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY: PlannerCapacityByWeekday = {
  mon: 480, tue: 480, wed: 480, thu: 480, fri: 480, sat: 480, sun: 480
};
export const PLANNER_COLUMN_WIDTHS = [0, 180, 220, 240, 280, 320, 360, 400, 440, 480] as const;
export type PlannerColumnWidth = (typeof PLANNER_COLUMN_WIDTHS)[number];
export function normalizePlannerColumnWidth(value: unknown): PlannerColumnWidth {
  return PLANNER_COLUMN_WIDTHS.find(width => width === value) ?? 0;
}
/** Older full records contain the same 480 for untouched days. A sparse
 * override, a non-default value, or an explicit day list is affirmative. */
export function plannerCapacityDays(value: unknown, explicit?: unknown): PlannerWeekdayKey[] {
  const keys = Object.keys(DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY) as PlannerWeekdayKey[];
  if (Array.isArray(explicit)) return keys.filter(key => explicit.includes(key));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const source = value as Record<string, unknown>;
  const sparse = !keys.every(key => key in source);
  return keys.filter(key => {
    const raw = source[key];
    return (typeof raw === 'number' || typeof raw === 'string' && raw.trim() !== '') &&
      Number.isFinite(Number(raw)) && (sparse || Number(raw) !== DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY[key]);
  });
}

export function normalizePlannerCapacityByWeekday(value: unknown): PlannerCapacityByWeekday {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const keys: PlannerWeekdayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  return Object.fromEntries(keys.map(key => {
    const raw = source[key];
    const numeric = raw === undefined || raw === null || raw === '' ? DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY[key] : Number(raw);
    const safe = Number.isFinite(numeric) ? numeric : DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY[key];
    return [key, Math.round(Math.max(0, Math.min(1440, safe)) / 15) * 15];
  })) as PlannerCapacityByWeekday;
}

export interface SmartHomepageSettings extends StatisticsAppearance {
  schemaVersion: number;
  diaryFolder: string;
  diaryLocation?: import('../notes/diary-write').DiaryLocation;
  diaryConfirmation?: import('../notes/diary-write').DiaryConfirmation;
  diaryTemplatePath: string;
  dailyTaskTemplatePath: string;
  projectFolder: string;
  projectCoverImageFolder: string;
  decisionFolder: string;
  reviewFolder: string;
  opinionFolder: string;
  todoHeading: string;
  calendarDefaultView: SmartCalendarDefaultView;
  calendarShowIsoWeek: boolean;
  calendarInboxPath: string;
  calendarShowRoutinePreview: boolean;
  calendarThoughtDefaultExpansion: SmartCalendarThoughtExpansion;
  calendarWeekendEmphasis: number;
  calendarSplitRatio: number;
  calendarMonthShowKeyEvents: boolean;
  calendarHideOtherRecipients: boolean;
  calendarReviewDisplayLayers: CalendarReviewLayer[];
  calendarMonthShowPastEvents: boolean;
  /** Include completed todos only in visible past Month Overview schedules. */
  calendarMonthShowCompletedPastEvents: boolean;
  /** Number of compact record-preview lines shown in Month Overview (1–6). */
  calendarMonthRecordPreviewLines: number;
  calendarWeekPastMode: SmartCalendarWeekPastMode;
  calendarWeekCardWidth: number;
  calendarProjectDeadlinesEnabled: boolean;
  calendarProjectDeadlineIds: string[];
  calendarColors: CalendarColorPreferences;
  /** Daily Planner capacity in minutes, independently configurable for each weekday. */
  plannerCapacityByWeekday: PlannerCapacityByWeekday;
  plannerCapacityDays?: PlannerWeekdayKey[];
  plannerColumnWidth: PlannerColumnWidth;
  plannerQueueCollapsed: boolean;
  /** @deprecated 0.18 migration compatibility only; renderers use explicit month/week state. */
  calendarHidePastTaskMarkers: boolean;
  flashnoteHeadings: string[];
  recordHeadings: string[];
  thoughtHeadings: string[];
  defaultExpandedProjectTypes: string[];
  defaultReviewDays: number;
  defaultProjectReviewDays: number;
  openOnStartup: boolean;
  openWhenEmpty: boolean;
  startupOpenMode: SmartOpenMode;
  manualOpenMode: SmartOpenMode;
  moduleLayout: SmartModuleLayout;
  flashnoteReminderEnabled: boolean;
  flashnoteReminderMinutes: number;
  flashnoteReminderText: string;
  flashnoteFilename: string;
  flashnoteTimeStyle: 'bold' | 'plain' | 'none';
  flashnoteEnabled: boolean;
  flashnoteDisplayName: string;
  flashnoteCaptureTitle: string;
  flashnoteCaptureHint: string;
  quickCaptureIdentityMode: SmartQuickCaptureIdentityMode;
  quickCaptureIdentityImagePath: string;
  quickCaptureOrganizationLabel: string;
  globalFlashnoteShortcutEnabled: boolean;
  globalFlashnoteShortcut: string;
  globalThoughtShortcutEnabled: boolean;
  globalThoughtShortcut: string;
  focusDefaultMode: SmartFocusDefaultMode;
  focusClassicMinutes: number;
  focusPomodoroMinutes: number;
  focusShortBreakMinutes: number;
  focusLongBreakMinutes: number;
  focusLongBreakEvery: number;
  focusAutoStartBreak: boolean;
  focusAutoStartNext: boolean;
  focusStopwatchStandMinutes: number;
  focusStopwatchRestMinutes: number;
  focusStopwatchReferenceMinutes: number;
  focusJournalMode: "off" | "simple" | "segmented" | "detailed";
  focusJournalRule?: import('../focus/journal-rule').FocusJournalRule;
  smartFocusEnabled: boolean;
  smartFocusAllowedApps: string[];
  smartFocusAllowedSites: string[];
  smartFocusDeniedApps: string[];
  smartFocusDeniedSites: string[];
  smartFocusCatalog: SmartFocusCatalog;
  smartFocusGraceMs: number;
  smartFocusBrowserKey: string;
  focusCollectionRewardsEnabled: boolean;
  globalFocusShortcutEnabled: boolean;
  globalFocusShortcut: string;
  focusFloatEnabled: boolean;
  focusFloatTopmost: boolean;
  focusFloatRememberPosition: boolean;
  focusFloatPosition?: { x: number; y: number };
  focusFloatDensity: SmartFocusFloatDensity;
  focusFloatDefaultDensity: SmartFocusFloatDensity;
  /** Last explicitly chosen mini layout; automatic expansion must not overwrite it. */
  focusFloatLastMiniDensity: SmartFocusMiniDensity;
  focusFloatDockSide: SmartFocusDockSide;
  focusOrbSize: number;
  focusCompactWidth: number;
  focusSidebarHeight: number;
  focusOrbFollowTheme: boolean;
  focusOrbAppearance: FocusOrbAppearance;
  focusIconMode: 'project' | 'default';
  focusIconImage: string;
  focusDisplayGlyph: string;
  focusFontDisplay: string;
  focusFontCjk: string;
  focusFontLatin: string;
  /** Unified numeric face shared by every Focus surface. */
  focusFontNumeric: string;
  reviewReminderEnabled: boolean;
  reviewReminderTime: string;
  reviewReminderText: string;
  useSystemNotifications: boolean;
  notificationAppName: string;
  notificationImagePath: string;
  reviewReminderOncePerDay: boolean;
  reportAddress: string;
  flashnoteReportPhrases: string[];
  reviewReportPhrases: string[];
  todoReportPhrases: string[];
  todoReminderEnabled: boolean;
  todoReminderChannel: SmartTodoReminderChannel;
  mailProvider: SmartMailProvider;
  mailSenderAddress: string;
  mailRecipientAddress: string;
  mailSmtpHost: string;
  mailSmtpPort: number;
  mailSmtpSecurity: SmartMailSecurity;
  mailSmtpUsername: string;
  dailyTodoTemplate: string;
  hideCompletedTodos: boolean;
  showQueueDragHandle: boolean;
  projectStaleThresholdDays: number;
  projectSituationOrder: string[];
  todayProgressWeights: { keyTasks: number; projectPlans: number; normalTodos: number; habits: number };
  headerKicker: string;
  titlePrimary: string;
  titleSecondary: string;
  headerSubtitle: string;
  viewTitle: string;
  smartTitleFontFamily: string;
  smartWordmarkFontFamily: string;
  homepageFontFamily: "sp" | "obsidian" | "wenkai";
  workspaceUiFontFamily?: string;
  homepageFontSize: number;
  closeoutTitleFontSize: number;
  closeoutBodyFontSize: number;
  closeoutNavFontSize: number;
  closeoutMaterialTitleFontSize: number;
  closeoutMaterialMetaFontSize: number;
  lightSurfaceColors: LightSurfaceColorPreferences;
  progressRingFontFamily: string;
  progressRingFontSize: number;
  progressDisplay: SmartProgressDisplay;
  progressRingSize: number;
  progressRingStroke: number;
  progressAnimationEnabled: boolean;
  progressAnimationDuration: number;
  executionCompactThreshold: number;
  todayTaskSplit: number;
  reviewSplit: number;
  overviewSplit: number;
  departmentSidebarWidth: number;
  departmentSidebarExpanded: boolean;
  thoughtTitlesExpanded: boolean;
  dossierSplit: number;
  dossierSidebarExpanded: boolean;
  projectDataSidebarExpanded: boolean;
  projectOverviewLayout: ProjectOverviewLayout;
  projectPriority: ProjectPriority;
  projectTone: ProjectTone;
  projectGridAutoColumns: boolean;
  projectContextFontSize: number;
  projectGridDensity: SmartProjectGridDensity;
  statisticsMonthHoverTone: SmartStatisticsMonthHoverTone;
  statisticsMonthHoverDelaySeconds: number;
  modalOpacity: number;
  noteIncludePaste: boolean;
  habitAllowBackfill: boolean;
  dossierTrendEnabled: boolean;
  recentDossierLimit: number;
  projectChartMode: SmartProjectChartMode;
  projectChartPointSize: number;
  projectChartPrimaryLineWidth: number;
  projectChartRawStrength: number;
  projectChartTextSize: number;
  projectChartTargetStrength: number;
  interfaceDensity: SmartInterfaceDensity;
  showScrollbars: boolean;
  quantityTodoIcon: 'growth' | 'ruler' | 'gauge';
  accentColor: string;
  recordZeroColor: string;
  railFillColor: string;
  uiLanguage: import('../i18n/language').UiLanguage;
  workspacePageOrder: string[];
  workspaceRibbonEnabled: boolean;
  workspaceRibbonMode: 'single' | 'all' | 'custom' | 'hidden';
  workspaceRibbonPages: string[];
  workspaceFloatEnabled: boolean;
  workspaceFloatPinned: boolean;
  hideMainWorkspaceRail: boolean;
  sealImagePath: string;
  sealPosition: SmartSealPosition;
  brandingMode: SmartBrandingMode;
  brandingImagePath: string;
  headerBackgroundMode: SmartHeaderBackgroundMode;
  headerBackgroundImagePath: string;
  headerBackgroundTransparency: number;
  mainlineBackgroundMode: SmartHeaderBackgroundMode;
  mainlineBackgroundImagePath: string;
  mainlineBackgroundTransparency: number;
  mainlineBackgroundOverlayStrength: number;
  mainlineBackgroundFit: SmartMainlineBackgroundFit;
  mainlineBackgroundPosition: SmartMainlineBackgroundPosition;
  mainlineBackgroundFocalX: number;
  mainlineBackgroundFocalY: number;
  mainlineBackgroundZoom: number;
  mainlineBackgroundTextTone: SmartMainlineBackgroundTextTone;
  weeklyMainlineBackgroundMode: SmartHeaderBackgroundMode;
  weeklyMainlineBackgroundImagePath: string;
  weeklyMainlineBackgroundTransparency: number;
  weeklyMainlineBackgroundOverlayStrength: number;
  weeklyMainlineBackgroundFit: SmartMainlineBackgroundFit;
  weeklyMainlineBackgroundPosition: SmartMainlineBackgroundPosition;
  weeklyMainlineBackgroundFocalX: number;
  weeklyMainlineBackgroundFocalY: number;
  weeklyMainlineBackgroundZoom: number;
  weeklyMainlineBackgroundTextTone: SmartMainlineBackgroundTextTone;
  weekPreviewLines: number;
  weekRecordPreviewChars: number;
  weekOverviewDays: SmartWeekOverviewDays;
  streakRule: SmartStreakRuleState;
  feedbackEnabled: boolean;
  showTodayStatusRail: boolean;
  showLegacyDailySummaryEntry: boolean;
  dailyFlowTheme: SmartDailyFlowTheme;
  dailyFlowBoostPercent: number;
  dailyFlowSpeedCoefficient: number;
  dailyFlowTrackHeight: number;
  dailyFlowParticleRadius: number;
  guardRequireRecord: boolean;
  guardRequireClose: boolean;
  guardRequireCoreHabit: boolean;
  financeGuardContributesToGuard: boolean;
  guardCoreHabitId: string;
  automaticMilestones: boolean;
  writeJourney: boolean;
  achievementEnabled: boolean;
  showLockedAchievements: boolean;
  achievementDefinitionPath: string;
  journeyFilePath: string;
  feedbackAnimation: SmartFeedbackAnimation;
  interactionTraceEnabled: boolean;
  financeRootPath: string;
  financeRegistryPath: string;
  financeEnabledDate: string;
  financeEmergencyFundTargetCents: number;
  financeBudgetWarningThreshold: number;
  financeEmergencyFundAccountIds: string[];
  financeDefaultAccountId: string;
  financeDefaultExpenseCategoryId: string;
  financeDefaultIncomeCategoryId: string;
  financeLastAccountByCategory: Record<string, string>;
  financeLastAccountByType: Record<SmartFinanceQuickType, string>;
}

export const MODULE_LABELS: Record<SmartModuleId, string> = {
  "project-progress": "项目监察",
  "due-decisions": "审议提请",
  "today-todos": "今日待办"
};

export const MODULE_IDS: SmartModuleId[] = ["project-progress", "today-todos", "due-decisions"];

export const DEFAULT_MODULE_LAYOUT: SmartModuleLayout = [
  { id: "project-progress", order: 0, span: 8, visible: true },
  { id: "today-todos", order: 1, span: 4, visible: true },
  { id: "due-decisions", order: 2, span: 8, visible: true },
];

/** Keep the 0.18 on-disk flag readable by older versions after saving or importing. */
export function normalizeLegacyCalendarSettings(raw: { calendarHidePastTaskMarkers?: unknown } = {}) {
  return { calendarHidePastTaskMarkers: raw.calendarHidePastTaskMarkers !== false };
}

export const DEFAULT_SETTINGS: SmartHomepageSettings = {
  ...STATISTICS_DEFAULTS,
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  diaryFolder: "Daily",
  diaryTemplatePath: "Templates/Daily.md",
  dailyTaskTemplatePath: "Templates/Todos.md",
  projectFolder: "Projects",
  projectCoverImageFolder: "Attachments/Smart WorkSpace",
  decisionFolder: "Decisions",
  reviewFolder: "Reviews",
  opinionFolder: "Archive",
  todoHeading: "# 2 待办",
  calendarDefaultView: "month",
  calendarShowIsoWeek: false,
  calendarInboxPath: "Smart WorkSpace/待办箱.md",
  calendarShowRoutinePreview: false,
  calendarThoughtDefaultExpansion: "collapsed",
  calendarWeekendEmphasis: 10,
  calendarSplitRatio: 0.45,
  calendarMonthShowKeyEvents: true,
  calendarHideOtherRecipients: false,
  calendarReviewDisplayLayers: normalizeCalendarReviewLayers(undefined),
  calendarMonthShowPastEvents: false,
  calendarMonthShowCompletedPastEvents: false,
  calendarMonthRecordPreviewLines: 2,
  calendarWeekPastMode: "record",
  calendarWeekCardWidth: 360,
  calendarProjectDeadlinesEnabled: true,
  calendarProjectDeadlineIds: [],
  calendarColors: { ...DEFAULT_CALENDAR_COLORS },
  plannerCapacityByWeekday: { ...DEFAULT_PLANNER_CAPACITY_BY_WEEKDAY },
  plannerColumnWidth: 0,
  plannerQueueCollapsed: false,
  ...normalizeLegacyCalendarSettings(),
  flashnoteHeadings: ["# 闪念", "# 3 浮记", "# 2 浮记", "# 4 浮记"],
  recordHeadings: ["# 1 实录"],
  thoughtHeadings: ["# 4 思论", "# 3 思论"],
  defaultExpandedProjectTypes: ["阅读"],
  defaultReviewDays: 30,
  defaultProjectReviewDays: 7,
  openOnStartup: true,
  openWhenEmpty: true,
  startupOpenMode: "keep",
  manualOpenMode: "keep",
  moduleLayout: DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item })),
  flashnoteReminderEnabled: true,
  flashnoteReminderMinutes: 90,
  flashnoteReminderText: "请记录此刻所行所思。",
  flashnoteFilename: "{date}.md",
  flashnoteTimeStyle: "bold",
  flashnoteEnabled: true,
  flashnoteDisplayName: "闪念",
  flashnoteCaptureTitle: "闪念提醒",
  flashnoteCaptureHint: "此刻所行所思……",
  quickCaptureIdentityMode: "default",
  quickCaptureIdentityImagePath: "",
  quickCaptureOrganizationLabel: "",
  globalFlashnoteShortcutEnabled: false,
  globalFlashnoteShortcut: "",
  globalThoughtShortcutEnabled: true,
  globalThoughtShortcut: "Alt+Shift+W",
  focusDefaultMode: "last",
  focusClassicMinutes: 25,
  focusPomodoroMinutes: 25,
  focusShortBreakMinutes: 5,
  focusLongBreakMinutes: 15,
  focusLongBreakEvery: 2,
  focusAutoStartBreak: false,
  focusAutoStartNext: false,
  focusStopwatchStandMinutes: 45,
  focusStopwatchRestMinutes: 90,
  focusStopwatchReferenceMinutes: 25,
  focusJournalMode: "segmented",
  // Undefined marks a legacy preference. Presence in the schema preserves an explicit rule on reload.
  focusJournalRule: undefined,
  smartFocusEnabled: false,
  smartFocusAllowedApps: [],
  smartFocusAllowedSites: [],
  smartFocusDeniedApps: [],
  smartFocusDeniedSites: [],
  smartFocusCatalog: { resources: [], templates: [] },
  smartFocusGraceMs: 10000,
  smartFocusBrowserKey: "",
  focusCollectionRewardsEnabled: false,
  globalFocusShortcutEnabled: true,
  globalFocusShortcut: "Alt+L",
  focusFloatEnabled: true,
  focusFloatTopmost: true,
  focusFloatRememberPosition: true,
  focusFloatPosition: undefined,
  focusFloatDensity: "standard",
  focusFloatDefaultDensity: "compact",
  focusFloatLastMiniDensity: "compact",
  focusFloatDockSide: "right",
  focusOrbSize: FOCUS_ORB_DEFAULT_SIZE,
  focusCompactWidth: FOCUS_TIMER_DIMENSIONS.focusCompactWidth.initial,
  focusSidebarHeight: FOCUS_TIMER_DIMENSIONS.focusSidebarHeight.initial,
  focusOrbFollowTheme: false,
  focusOrbAppearance: { ...DEFAULT_FOCUS_ORB_APPEARANCE },
  focusIconMode: 'project',
  focusIconImage: '',
  focusDisplayGlyph: "🍅",
  focusFontDisplay: '"霞鹭文楷", "LXGW WenKai", "霞鹜文楷", STKaiti, KaiTi, serif',
  focusFontCjk: '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  focusFontLatin: '"Segoe UI Variable", "Segoe UI", Inter, system-ui, sans-serif',
  focusFontNumeric: DEFAULT_FOCUS_NUMERIC_FONT,
  reviewReminderEnabled: true,
  reviewReminderTime: "20:30",
  reviewReminderText: "今天有事项待复核。",
  useSystemNotifications: true,
  notificationAppName: "Obsidian",
  notificationImagePath: "",
  reviewReminderOncePerDay: true,
  reportAddress: "你好",
  flashnoteReportPhrases: ["记下此刻的想法。"],
  reviewReportPhrases: ["有事项待复核。"],
  todoReportPhrases: ["待办提醒时间到了。"],
  todoReminderEnabled: true,
  todoReminderChannel: "system",
  mailProvider: "qq",
  mailSenderAddress: "",
  mailRecipientAddress: "",
  mailSmtpHost: "",
  mailSmtpPort: 465,
  mailSmtpSecurity: "ssl",
  mailSmtpUsername: "",
  dailyTodoTemplate: "",
  hideCompletedTodos: false,
  showQueueDragHandle: false,
  projectStaleThresholdDays: 5,
  projectSituationOrder: [],
  todayProgressWeights: { keyTasks: 40, projectPlans: 25, normalTodos: 0, habits: 15 },
  headerKicker: "工作台",
  titlePrimary: "Smart",
  titleSecondary: "WorkSpace",
  headerSubtitle: "今日行动、提请审议与日历安排。",
  viewTitle: "Smart WorkSpace",
  smartTitleFontFamily: "\"霞鹭文楷\", \"LXGW WenKai\", \"霞鹜文楷\", KaiTi, serif",
  smartWordmarkFontFamily: "\"Times New Roman\", Times, serif",
  homepageFontFamily: "obsidian",
  workspaceUiFontFamily: undefined,
  homepageFontSize: 17,
  closeoutTitleFontSize: 29,
  closeoutBodyFontSize: 18,
  closeoutNavFontSize: 14,
  closeoutMaterialTitleFontSize: 16,
  closeoutMaterialMetaFontSize: 14,
  lightSurfaceColors: { ...DEFAULT_LIGHT_SURFACE_COLORS },
  progressRingFontFamily: "\"Times New Roman\", Times, serif",
  progressRingFontSize: 14,
  progressDisplay: "ring",
  progressRingSize: 44,
  progressRingStroke: 3,
  progressAnimationEnabled: true,
  progressAnimationDuration: 200,
  executionCompactThreshold: 5,
  todayTaskSplit: 0.4,
  reviewSplit: 0.52,
  overviewSplit: 0.64,
  departmentSidebarWidth: 210,
  departmentSidebarExpanded: true,
  thoughtTitlesExpanded: false,
  dossierSplit: 0.74,
  dossierSidebarExpanded: false,
  projectDataSidebarExpanded: true,
  projectOverviewLayout: 'focus',
  projectPriority: { mode: 'due', ids: [] },
  projectTone: { mode: 'default', color: '#2c7887' },
  projectGridAutoColumns: true,
  projectContextFontSize: 16,
  projectGridDensity: 2,
  statisticsMonthHoverTone: "purple",
  statisticsMonthHoverDelaySeconds: 1,
  modalOpacity: 100,
  noteIncludePaste: false,
  habitAllowBackfill: false,
  dossierTrendEnabled: true,
  recentDossierLimit: 8,
  projectChartMode: "standard",
  projectChartPointSize: 4,
  projectChartPrimaryLineWidth: 2.6,
  projectChartRawStrength: 42,
  projectChartTextSize: 15,
  projectChartTargetStrength: 72,
  interfaceDensity: "compact",
  showScrollbars: false,
  quantityTodoIcon: "growth",
  accentColor: "#140bc0",
  recordZeroColor: "#ba7832",
  railFillColor: "",
  uiLanguage: 'zh-CN',
  workspacePageOrder: [],
  workspaceRibbonEnabled: true,
  workspaceRibbonMode: 'single',
  workspaceRibbonPages: ['dispatch'],
  workspaceFloatEnabled: false,
  workspaceFloatPinned: false,
  hideMainWorkspaceRail: true,
  sealImagePath: "",
  sealPosition: "right",
  brandingMode: "default",
  brandingImagePath: "",
  headerBackgroundMode: "hidden",
  headerBackgroundImagePath: "",
  headerBackgroundTransparency: 78,
  mainlineBackgroundMode: "hidden",
  mainlineBackgroundImagePath: "",
  mainlineBackgroundTransparency: 10,
  mainlineBackgroundOverlayStrength: 42,
  mainlineBackgroundFit: "cover",
  mainlineBackgroundPosition: "center",
  mainlineBackgroundFocalX: 50,
  mainlineBackgroundFocalY: 50,
  mainlineBackgroundZoom: 100,
  mainlineBackgroundTextTone: "auto",
  weeklyMainlineBackgroundMode: "hidden",
  weeklyMainlineBackgroundImagePath: "",
  weeklyMainlineBackgroundTransparency: 12,
  weeklyMainlineBackgroundOverlayStrength: 42,
  weeklyMainlineBackgroundFit: "cover",
  weeklyMainlineBackgroundPosition: "center",
  weeklyMainlineBackgroundFocalX: 50,
  weeklyMainlineBackgroundFocalY: 50,
  weeklyMainlineBackgroundZoom: 100,
  weeklyMainlineBackgroundTextTone: "auto",
  weekPreviewLines: 3,
  weekRecordPreviewChars: 70,
  weekOverviewDays: 7,
  streakRule: { version: "grade-v2", effectiveFrom: "" },
  feedbackEnabled: true,
  showTodayStatusRail: false,
  showLegacyDailySummaryEntry: false,
  dailyFlowTheme: "classic",
  dailyFlowBoostPercent: 18,
  dailyFlowSpeedCoefficient: 95,
  dailyFlowTrackHeight: 20,
  dailyFlowParticleRadius: 3,
  guardRequireRecord: true,
  guardRequireClose: true,
  guardRequireCoreHabit: true,
  financeGuardContributesToGuard: false,
  guardCoreHabitId: "",
  automaticMilestones: true,
  writeJourney: true,
  achievementEnabled: true,
  showLockedAchievements: true,
  achievementDefinitionPath: "Smart WorkSpace/成就.md",
  journeyFilePath: "Smart WorkSpace/历程.md",
  feedbackAnimation: "moderate",
  interactionTraceEnabled: false,
  financeRootPath: "Smart WorkSpace/财政",
  financeRegistryPath: "Smart WorkSpace/财政/账本.md",
  financeEnabledDate: "",
  financeEmergencyFundTargetCents: 500000,
  financeBudgetWarningThreshold: 80,
  financeEmergencyFundAccountIds: [],
  financeDefaultAccountId: "",
  financeDefaultExpenseCategoryId: "",
  financeDefaultIncomeCategoryId: "",
  financeLastAccountByCategory: {},
  financeLastAccountByType: {
    expense: "",
    income: "",
    transfer: "",
    refund: ""
  }
};

export function cloneDefaultSettings(): SmartHomepageSettings {
  return {
    ...DEFAULT_SETTINGS,
    workspacePageOrder: [],
    workspaceRibbonPages: [...DEFAULT_SETTINGS.workspaceRibbonPages],
    moduleLayout: DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item })),
    flashnoteHeadings: [...DEFAULT_SETTINGS.flashnoteHeadings],
    recordHeadings: [...DEFAULT_SETTINGS.recordHeadings],
    thoughtHeadings: [...DEFAULT_SETTINGS.thoughtHeadings],
    defaultExpandedProjectTypes: [...DEFAULT_SETTINGS.defaultExpandedProjectTypes],
    flashnoteReportPhrases: [...DEFAULT_SETTINGS.flashnoteReportPhrases],
    reviewReportPhrases: [...DEFAULT_SETTINGS.reviewReportPhrases],
    todoReportPhrases: [...DEFAULT_SETTINGS.todoReportPhrases],
    financeEmergencyFundAccountIds: [...DEFAULT_SETTINGS.financeEmergencyFundAccountIds],
    financeLastAccountByCategory: { ...DEFAULT_SETTINGS.financeLastAccountByCategory },
    financeLastAccountByType: { ...DEFAULT_SETTINGS.financeLastAccountByType }
    ,calendarProjectDeadlineIds: [...DEFAULT_SETTINGS.calendarProjectDeadlineIds]
    ,calendarColors: { ...DEFAULT_SETTINGS.calendarColors }
    ,lightSurfaceColors: { ...DEFAULT_SETTINGS.lightSurfaceColors }
    ,calendarReviewDisplayLayers: [...DEFAULT_SETTINGS.calendarReviewDisplayLayers]
    ,todayProgressWeights: { ...DEFAULT_SETTINGS.todayProgressWeights }
    ,projectSituationOrder: [...DEFAULT_SETTINGS.projectSituationOrder]
    ,streakRule: { ...DEFAULT_SETTINGS.streakRule }
  };
}

export function normalizeCalendarSplitRatio(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1
    ? Math.min(0.9, Math.max(0.1, parsed))
    : DEFAULT_SETTINGS.calendarSplitRatio;
}

export function normalizeCalendarWeekendEmphasis(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(20, Math.max(0, Math.round(parsed)))
    : DEFAULT_SETTINGS.calendarWeekendEmphasis;
}

export function normalizeCalendarWeekCardWidth(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(520, Math.max(300, Math.round(parsed / 10) * 10))
    : DEFAULT_SETTINGS.calendarWeekCardWidth;
}

export function normalizeCalendarMonthRecordPreviewLines(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(6, Math.max(1, Math.round(parsed)))
    : DEFAULT_SETTINGS.calendarMonthRecordPreviewLines;
}

export function normalizeHeaderBackgroundTransparency(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(100, Math.max(0, Math.round(parsed)))
    : DEFAULT_SETTINGS.headerBackgroundTransparency;
}

export function normalizeMainlineBackgroundTransparency(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(100, Math.max(0, Math.round(parsed)))
    : DEFAULT_SETTINGS.mainlineBackgroundTransparency;
}

export function normalizeMainlineBackgroundOverlayStrength(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(100, Math.max(0, Math.round(parsed)))
    : DEFAULT_SETTINGS.mainlineBackgroundOverlayStrength;
}

export function normalizeMainlineBackgroundFocalPoint(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(100, Math.max(0, Math.round(parsed)))
    : fallback;
}

export function normalizeMainlineBackgroundZoom(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(220, Math.max(100, Math.round(parsed)))
    : DEFAULT_SETTINGS.mainlineBackgroundZoom;
}

function normalizeLegacyHeaderBackgroundOpacity(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.min(100, Math.max(0, Math.round(parsed)))
    : 22;
}

export function migrateSettingsData(raw: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const original = { ...(raw ?? {}) };
  const migrated = { ...original };
  let version = Number(migrated.schemaVersion) || 0;
  if (version < 1) {
    delete migrated.exportImagePath;
    delete migrated.dossierEditorHeight;
    version = 1;
  }
  if (version < 2) {
    delete migrated.useSealAsTaskbarIcon;
    delete migrated.sealText;
    delete migrated.notificationTimeoutType;
    version = 2;
  }
  if (version < 3) version = 3;
  if (version < 4) version = 4;
  if (version < 5) version = 5;
  if (version < 6) version = 6;
  if (version < 7) version = 7;
  if (version < 8) version = 8;
  if (version < 9) version = 9;
  if (version < 10) {
    if (migrated.todoHeading === undefined || migrated.todoHeading === "# 待办") migrated.todoHeading = DEFAULT_SETTINGS.todoHeading;
    if (isSameStringList(migrated.recordHeadings, ["# 实录"])) migrated.recordHeadings = DEFAULT_SETTINGS.recordHeadings;
    if (isSameStringList(migrated.flashnoteHeadings, ["# 2 浮记", "# 3 浮记", "# 4 浮记"])) migrated.flashnoteHeadings = DEFAULT_SETTINGS.flashnoteHeadings;
    if (isSameStringList(migrated.thoughtHeadings, ["# 3 思论"])) migrated.thoughtHeadings = DEFAULT_SETTINGS.thoughtHeadings;
    if (migrated.todayTaskSplit === undefined || migrated.todayTaskSplit === 0.5 || migrated.todayTaskSplit === 0.68) migrated.todayTaskSplit = DEFAULT_SETTINGS.todayTaskSplit;
    if (migrated.calendarHidePastTaskMarkers === undefined) migrated.calendarHidePastTaskMarkers = true;
    version = 10;
  }
  if (version < 11) {
    if (migrated.calendarWeekendEmphasis === undefined) migrated.calendarWeekendEmphasis = DEFAULT_SETTINGS.calendarWeekendEmphasis;
    version = 11;
  }
  if (version < 12) version = 12;
  if (version < 13) {
    if (migrated.showQueueDragHandle === undefined) migrated.showQueueDragHandle = DEFAULT_SETTINGS.showQueueDragHandle;
    version = 13;
  }
  if (version < 14) {
    if (migrated.flashnoteCaptureTitle === undefined) migrated.flashnoteCaptureTitle = DEFAULT_SETTINGS.flashnoteCaptureTitle;
    version = 14;
  }
  if (version < 15) {
    if (migrated.projectDataSidebarExpanded === undefined) migrated.projectDataSidebarExpanded = DEFAULT_SETTINGS.projectDataSidebarExpanded;
    if (migrated.projectChartMode === undefined) migrated.projectChartMode = DEFAULT_SETTINGS.projectChartMode;
    if (migrated.projectChartPointSize === undefined) migrated.projectChartPointSize = DEFAULT_SETTINGS.projectChartPointSize;
    if (migrated.projectChartPrimaryLineWidth === undefined) migrated.projectChartPrimaryLineWidth = DEFAULT_SETTINGS.projectChartPrimaryLineWidth;
    if (migrated.projectChartRawStrength === undefined) migrated.projectChartRawStrength = DEFAULT_SETTINGS.projectChartRawStrength;
    if (migrated.projectChartTextSize === undefined) migrated.projectChartTextSize = DEFAULT_SETTINGS.projectChartTextSize;
    if (migrated.projectChartTargetStrength === undefined) migrated.projectChartTargetStrength = DEFAULT_SETTINGS.projectChartTargetStrength;
    version = 15;
  }
  if (version < 16) {
    if (migrated.defaultProjectReviewDays === undefined) migrated.defaultProjectReviewDays = DEFAULT_SETTINGS.defaultProjectReviewDays;
    if (migrated.projectGridDensity === undefined) migrated.projectGridDensity = DEFAULT_SETTINGS.projectGridDensity;
    delete migrated.dispatchPrimaryOrder;
    version = 16;
  }
  if (version < 17) {
    if (migrated.projectGridAutoColumns === undefined) migrated.projectGridAutoColumns = true;
    if (migrated.statisticsMonthHoverTone === undefined) migrated.statisticsMonthHoverTone = DEFAULT_SETTINGS.statisticsMonthHoverTone;
    version = 17;
  }
  if (version < 18) {
    if (migrated.statisticsMonthHoverDelaySeconds === undefined) migrated.statisticsMonthHoverDelaySeconds = DEFAULT_SETTINGS.statisticsMonthHoverDelaySeconds;
    version = 18;
  }
  if (version < 19) {
    if (migrated.modalOpacity === undefined) migrated.modalOpacity = DEFAULT_SETTINGS.modalOpacity;
    version = 19;
  }
  if (version < 20) {
    if (migrated.projectCoverImageFolder === undefined) migrated.projectCoverImageFolder = DEFAULT_SETTINGS.projectCoverImageFolder;
    version = 20;
  }
  if (version < 21) {
    if (migrated.calendarDefaultView === "overview") migrated.calendarDefaultView = "month";
    if (migrated.calendarMonthShowPastEvents === undefined) {
      migrated.calendarMonthShowPastEvents = migrated.calendarHidePastTaskMarkers === undefined
        ? DEFAULT_SETTINGS.calendarMonthShowPastEvents
        : migrated.calendarHidePastTaskMarkers !== true;
    }
    if (migrated.calendarWeekPastMode !== "schedule" && migrated.calendarWeekPastMode !== "record" && migrated.calendarWeekPastMode !== "future") {
      migrated.calendarWeekPastMode = migrated.calendarHidePastTaskMarkers === true ? "record" : "schedule";
    }
    if (migrated.quickCaptureIdentityMode !== "default" && migrated.quickCaptureIdentityMode !== "custom" && migrated.quickCaptureIdentityMode !== "hidden") migrated.quickCaptureIdentityMode = DEFAULT_SETTINGS.quickCaptureIdentityMode;
    if (migrated.quickCaptureIdentityImagePath === undefined) migrated.quickCaptureIdentityImagePath = DEFAULT_SETTINGS.quickCaptureIdentityImagePath;
    if (migrated.quickCaptureOrganizationLabel === undefined) migrated.quickCaptureOrganizationLabel = DEFAULT_SETTINGS.quickCaptureOrganizationLabel;
    version = 21;
  }
  if (version < 22) {
    if (migrated.calendarWeekCardWidth === undefined) migrated.calendarWeekCardWidth = DEFAULT_SETTINGS.calendarWeekCardWidth;
    // effectiveFrom needs today's finalized state, which the pure settings
    // migration cannot inspect. Startup resolves and persists the empty marker.
    migrated.streakRule = { version: "grade-v2", effectiveFrom: "" };
    version = 22;
  }
  if (version < 23) {
    if (migrated.calendarProjectDeadlinesEnabled === undefined) migrated.calendarProjectDeadlinesEnabled = DEFAULT_SETTINGS.calendarProjectDeadlinesEnabled;
    if (!Array.isArray(migrated.calendarProjectDeadlineIds)) migrated.calendarProjectDeadlineIds = [...DEFAULT_SETTINGS.calendarProjectDeadlineIds];
    if (migrated.opinionFolder === undefined) migrated.opinionFolder = DEFAULT_SETTINGS.opinionFolder;
    version = 23;
  }
  if (version < 24) {
    if (migrated.calendarMonthRecordPreviewLines === undefined) migrated.calendarMonthRecordPreviewLines = DEFAULT_SETTINGS.calendarMonthRecordPreviewLines;
    version = 24;
  }
  if (version < 25) {
    migrated.calendarMonthShowCompletedPastEvents = migrated.calendarMonthShowCompletedPastEvents === true;
    version = 25;
  }
  if (version < 26) {
    // Week now has one fixed seven-day execution mode. Keep retired values in
    // the persisted shape so old settings files remain harmlessly readable.
    version = 26;
  }
  if (version < 27) {
    if (migrated.focusDisplayGlyph === undefined) migrated.focusDisplayGlyph = DEFAULT_SETTINGS.focusDisplayGlyph;
    version = 27;
  }
  if (version < 28) {
    if (migrated.focusFontCjk === undefined) migrated.focusFontCjk = DEFAULT_SETTINGS.focusFontCjk;
    if (migrated.focusFontLatin === undefined) migrated.focusFontLatin = DEFAULT_SETTINGS.focusFontLatin;
    version = 28;
  }
  if (version < 29) {
    // Preserve the pre-split CJK choice as the title/brand face so existing
    // users do not lose their current visual identity after the migration.
    if (migrated.focusFontDisplay === undefined) {
      migrated.focusFontDisplay = typeof migrated.focusFontCjk === "string" && migrated.focusFontCjk.trim()
        ? migrated.focusFontCjk
        : DEFAULT_SETTINGS.focusFontDisplay;
    }
    version = 29;
  }
  if (version < 30) {
    if (migrated.todoReminderChannel === undefined) migrated.todoReminderChannel = DEFAULT_SETTINGS.todoReminderChannel;
    if (migrated.mailProvider === undefined) migrated.mailProvider = DEFAULT_SETTINGS.mailProvider;
    if (migrated.mailSenderAddress === undefined) migrated.mailSenderAddress = DEFAULT_SETTINGS.mailSenderAddress;
    if (migrated.mailRecipientAddress === undefined) migrated.mailRecipientAddress = DEFAULT_SETTINGS.mailRecipientAddress;
    if (migrated.mailSmtpHost === undefined) migrated.mailSmtpHost = DEFAULT_SETTINGS.mailSmtpHost;
    if (migrated.mailSmtpPort === undefined) migrated.mailSmtpPort = DEFAULT_SETTINGS.mailSmtpPort;
    if (migrated.mailSmtpSecurity === undefined) migrated.mailSmtpSecurity = DEFAULT_SETTINGS.mailSmtpSecurity;
    if (migrated.mailSmtpUsername === undefined) migrated.mailSmtpUsername = DEFAULT_SETTINGS.mailSmtpUsername;
    version = 30;
  }
  if (version < 31) {
    if (migrated.focusFloatDensity === undefined) migrated.focusFloatDensity = DEFAULT_SETTINGS.focusFloatDensity;
    if (migrated.focusFloatDockSide === undefined) migrated.focusFloatDockSide = DEFAULT_SETTINGS.focusFloatDockSide;
    if (migrated.headerBackgroundMode === undefined) migrated.headerBackgroundMode = DEFAULT_SETTINGS.headerBackgroundMode;
    if (migrated.headerBackgroundImagePath === undefined) migrated.headerBackgroundImagePath = DEFAULT_SETTINGS.headerBackgroundImagePath;
    version = 31;
  }
  if (version < 32) {
    migrated.headerBackgroundOpacity = normalizeLegacyHeaderBackgroundOpacity(migrated.headerBackgroundOpacity);
    version = 32;
  }
  if (version < 33) {
    if (migrated.headerBackgroundTransparency === undefined) {
      migrated.headerBackgroundTransparency = 100 - normalizeLegacyHeaderBackgroundOpacity(migrated.headerBackgroundOpacity);
    }
    delete migrated.headerBackgroundOpacity;
    version = 33;
  }
  if (version < 34) {
    if (migrated.interactionTraceEnabled === undefined) migrated.interactionTraceEnabled = DEFAULT_SETTINGS.interactionTraceEnabled;
    version = 34;
  }
  if (version < 35) {
    if (migrated.focusCollectionRewardsEnabled === undefined) migrated.focusCollectionRewardsEnabled = DEFAULT_SETTINGS.focusCollectionRewardsEnabled;
    version = 35;
  }
  if (version < 36) {
    if (migrated.mainlineBackgroundMode === undefined) migrated.mainlineBackgroundMode = DEFAULT_SETTINGS.mainlineBackgroundMode;
    if (migrated.mainlineBackgroundImagePath === undefined) migrated.mainlineBackgroundImagePath = DEFAULT_SETTINGS.mainlineBackgroundImagePath;
    if (migrated.mainlineBackgroundTransparency === undefined) migrated.mainlineBackgroundTransparency = DEFAULT_SETTINGS.mainlineBackgroundTransparency;
    if (migrated.mainlineBackgroundOverlayStrength === undefined) migrated.mainlineBackgroundOverlayStrength = DEFAULT_SETTINGS.mainlineBackgroundOverlayStrength;
    if (migrated.mainlineBackgroundFit === undefined) migrated.mainlineBackgroundFit = DEFAULT_SETTINGS.mainlineBackgroundFit;
    if (migrated.mainlineBackgroundPosition === undefined) migrated.mainlineBackgroundPosition = DEFAULT_SETTINGS.mainlineBackgroundPosition;
    version = 36;
  }
  if (version < 37) {
    if (migrated.mainlineBackgroundFocalX === undefined) migrated.mainlineBackgroundFocalX = DEFAULT_SETTINGS.mainlineBackgroundFocalX;
    if (migrated.mainlineBackgroundFocalY === undefined) migrated.mainlineBackgroundFocalY = DEFAULT_SETTINGS.mainlineBackgroundFocalY;
    if (migrated.mainlineBackgroundZoom === undefined) migrated.mainlineBackgroundZoom = DEFAULT_SETTINGS.mainlineBackgroundZoom;
    version = 37;
  }
  if (version < 38) {
    if (migrated.calendarMonthShowKeyEvents === undefined) migrated.calendarMonthShowKeyEvents = DEFAULT_SETTINGS.calendarMonthShowKeyEvents;
    migrated.calendarDefaultView = "month";
    version = 38;
  }
  if (version < 39) {
    if (migrated.calendarThoughtDefaultExpansion === undefined) migrated.calendarThoughtDefaultExpansion = DEFAULT_SETTINGS.calendarThoughtDefaultExpansion;
    version = 39;
  }
  if (version < 40) {
    if (migrated.weeklyMainlineBackgroundMode === undefined) migrated.weeklyMainlineBackgroundMode = DEFAULT_SETTINGS.weeklyMainlineBackgroundMode;
    if (migrated.weeklyMainlineBackgroundImagePath === undefined) migrated.weeklyMainlineBackgroundImagePath = DEFAULT_SETTINGS.weeklyMainlineBackgroundImagePath;
    if (migrated.weeklyMainlineBackgroundTransparency === undefined) migrated.weeklyMainlineBackgroundTransparency = DEFAULT_SETTINGS.weeklyMainlineBackgroundTransparency;
    version = 40;
  }
  if (version < 41) {
    migrated.weeklyMainlineBackgroundOverlayStrength ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundOverlayStrength;
    migrated.weeklyMainlineBackgroundFit ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundFit;
    migrated.weeklyMainlineBackgroundPosition ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundPosition;
    migrated.weeklyMainlineBackgroundFocalX ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundFocalX;
    migrated.weeklyMainlineBackgroundFocalY ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundFocalY;
    migrated.weeklyMainlineBackgroundZoom ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundZoom;
    migrated.weeklyMainlineBackgroundTextTone ??= DEFAULT_SETTINGS.weeklyMainlineBackgroundTextTone;
    version = 41;
  }
  if (version < 42) {
    migrated.smartWordmarkFontFamily ??= DEFAULT_SETTINGS.smartWordmarkFontFamily;
    version = 42;
  }
  if (version < 43) {
    migrated.railFillColor ??= DEFAULT_SETTINGS.railFillColor;
    version = 43;
  }
  if (version < 44) {
    migrated.hideMainWorkspaceRail ??= DEFAULT_SETTINGS.hideMainWorkspaceRail;
    version = 44;
  }
  if (version < 45) {
    const saved = migrated.focusFloatDensity;
    const initial = migrated.focusFloatDefaultDensity;
    migrated.focusFloatLastMiniDensity = ["compact", "sidebar", "orb"].includes(String(saved)) ? saved
      : ["compact", "sidebar", "orb"].includes(String(initial)) ? initial : "compact";
    version = 45;
  }
  if (version < 46) {
    migrated.focusStopwatchReferenceMinutes ??= DEFAULT_SETTINGS.focusStopwatchReferenceMinutes;
    version = 46;
  }
  if (version < 47) {
    migrated.plannerCapacityByWeekday ??= DEFAULT_SETTINGS.plannerCapacityByWeekday;
    version = 47;
  }
  if (version < 48) {
    migrated.focusFontNumeric = resolveFocusNumericFont({
      focusFontNumeric: original.focusFontNumeric,
      focusOrbAppearance: original.focusOrbAppearance,
      focusFontLatin: original.focusFontLatin,
    });
    version = 48;
  }
  // Existing saved configurations did not have a separate startup presentation.
  migrated.focusFloatDefaultDensity ??= DEFAULT_SETTINGS.focusFloatDefaultDensity;
  if (!["off","simple","segmented","detailed"].includes(String(migrated.focusJournalMode))) migrated.focusJournalMode = DEFAULT_SETTINGS.focusJournalMode;
  migrated.smartFocusEnabled = migrated.smartFocusEnabled === true;
  migrated.smartFocusAllowedApps = Array.isArray(migrated.smartFocusAllowedApps) ? migrated.smartFocusAllowedApps.filter((v): v is string => typeof v === "string").slice(0, 256) : [];
  migrated.smartFocusAllowedSites = Array.isArray(migrated.smartFocusAllowedSites) ? migrated.smartFocusAllowedSites.filter((v): v is string => typeof v === "string").slice(0, 256) : [];
  migrated.smartFocusDeniedApps = Array.isArray(migrated.smartFocusDeniedApps) ? migrated.smartFocusDeniedApps.filter((v): v is string => typeof v === "string").slice(0, 256) : [];
  migrated.smartFocusDeniedSites = Array.isArray(migrated.smartFocusDeniedSites) ? migrated.smartFocusDeniedSites.filter((v): v is string => typeof v === "string").slice(0, 256) : [];
  migrated.smartFocusCatalog = normalizeSmartFocusCatalog(migrated.smartFocusCatalog);
  migrated.smartFocusGraceMs = typeof migrated.smartFocusGraceMs === "number" && Number.isFinite(migrated.smartFocusGraceMs) ? Math.min(60000, Math.max(0, Math.round(migrated.smartFocusGraceMs))) : 10000;
  migrated.smartFocusBrowserKey = typeof migrated.smartFocusBrowserKey === "string" && /^[a-f0-9]{64}$/.test(migrated.smartFocusBrowserKey) ? migrated.smartFocusBrowserKey : "";
  const referenceMinutes = Number(migrated.focusStopwatchReferenceMinutes);
  migrated.focusStopwatchReferenceMinutes = Number.isFinite(referenceMinutes)
    ? Math.min(360, Math.max(1, Math.round(referenceMinutes))) : DEFAULT_SETTINGS.focusStopwatchReferenceMinutes;
  if (!["compact", "sidebar", "orb"].includes(String(migrated.focusFloatLastMiniDensity)))
    migrated.focusFloatLastMiniDensity = DEFAULT_SETTINGS.focusFloatLastMiniDensity;
  if (migrated.mainlineBackgroundTextTone === undefined) migrated.mainlineBackgroundTextTone = DEFAULT_SETTINGS.mainlineBackgroundTextTone;
  if (migrated.showQueueDragHandle === undefined) migrated.showQueueDragHandle = DEFAULT_SETTINGS.showQueueDragHandle;
  if (migrated.projectStaleThresholdDays === undefined) migrated.projectStaleThresholdDays = DEFAULT_SETTINGS.projectStaleThresholdDays;
  if (!Array.isArray(migrated.projectSituationOrder)) migrated.projectSituationOrder = [];
  migrated.calendarMonthShowKeyEvents = migrated.calendarMonthShowKeyEvents !== false;
  migrated.calendarThoughtDefaultExpansion = (["collapsed", "first", "all"].includes(String(migrated.calendarThoughtDefaultExpansion))
    ? String(migrated.calendarThoughtDefaultExpansion)
    : DEFAULT_SETTINGS.calendarThoughtDefaultExpansion);
  migrated.calendarReviewDisplayLayers = normalizeCalendarReviewLayers(migrated.calendarReviewDisplayLayers);
  migrated.calendarProjectDeadlinesEnabled = migrated.calendarProjectDeadlinesEnabled !== false;
  if (!Array.isArray(migrated.calendarProjectDeadlineIds)) migrated.calendarProjectDeadlineIds = [];
  migrated.calendarMonthRecordPreviewLines = normalizeCalendarMonthRecordPreviewLines(migrated.calendarMonthRecordPreviewLines);
  migrated.headerBackgroundTransparency = normalizeHeaderBackgroundTransparency(migrated.headerBackgroundTransparency);
  migrated.mainlineBackgroundTransparency = normalizeMainlineBackgroundTransparency(migrated.mainlineBackgroundTransparency);
  migrated.mainlineBackgroundOverlayStrength = normalizeMainlineBackgroundOverlayStrength(migrated.mainlineBackgroundOverlayStrength);
  migrated.mainlineBackgroundFocalX = normalizeMainlineBackgroundFocalPoint(migrated.mainlineBackgroundFocalX, DEFAULT_SETTINGS.mainlineBackgroundFocalX);
  migrated.mainlineBackgroundFocalY = normalizeMainlineBackgroundFocalPoint(migrated.mainlineBackgroundFocalY, DEFAULT_SETTINGS.mainlineBackgroundFocalY);
  migrated.mainlineBackgroundZoom = normalizeMainlineBackgroundZoom(migrated.mainlineBackgroundZoom);
  migrated.mainlineBackgroundTextTone = (["auto", "dark", "light"].includes(String(migrated.mainlineBackgroundTextTone))
    ? String(migrated.mainlineBackgroundTextTone)
    : DEFAULT_SETTINGS.mainlineBackgroundTextTone);
  migrated.weeklyMainlineBackgroundMode = migrated.weeklyMainlineBackgroundMode === "custom" ? "custom" : "hidden";
  if (typeof migrated.weeklyMainlineBackgroundImagePath !== "string") migrated.weeklyMainlineBackgroundImagePath = "";
  const weeklyTransparency = Number(migrated.weeklyMainlineBackgroundTransparency);
  migrated.weeklyMainlineBackgroundTransparency = Number.isFinite(weeklyTransparency)
    ? Math.min(100, Math.max(0, weeklyTransparency))
    : DEFAULT_SETTINGS.weeklyMainlineBackgroundTransparency;
  migrated.weeklyMainlineBackgroundOverlayStrength = normalizeMainlineBackgroundOverlayStrength(migrated.weeklyMainlineBackgroundOverlayStrength);
  migrated.weeklyMainlineBackgroundFit = migrated.weeklyMainlineBackgroundFit === "contain" ? "contain" : "cover";
  migrated.weeklyMainlineBackgroundPosition = (["center", "top", "bottom"].includes(String(migrated.weeklyMainlineBackgroundPosition))
    ? String(migrated.weeklyMainlineBackgroundPosition)
    : DEFAULT_SETTINGS.weeklyMainlineBackgroundPosition);
  migrated.weeklyMainlineBackgroundFocalX = normalizeMainlineBackgroundFocalPoint(migrated.weeklyMainlineBackgroundFocalX, DEFAULT_SETTINGS.weeklyMainlineBackgroundFocalX);
  migrated.weeklyMainlineBackgroundFocalY = normalizeMainlineBackgroundFocalPoint(migrated.weeklyMainlineBackgroundFocalY, DEFAULT_SETTINGS.weeklyMainlineBackgroundFocalY);
  migrated.weeklyMainlineBackgroundZoom = normalizeMainlineBackgroundZoom(migrated.weeklyMainlineBackgroundZoom);
  migrated.weeklyMainlineBackgroundTextTone = (["auto", "dark", "light"].includes(String(migrated.weeklyMainlineBackgroundTextTone))
    ? String(migrated.weeklyMainlineBackgroundTextTone)
    : DEFAULT_SETTINGS.weeklyMainlineBackgroundTextTone);
  migrated.calendarProjectDeadlineIds = (migrated.calendarProjectDeadlineIds as unknown[]).map(String).filter(Boolean);
  migrated.focusOrbSize = normalizeFocusOrbSize(migrated.focusOrbSize);
  migrated.focusCompactWidth = normalizeFocusTimerDimension("focusCompactWidth", migrated.focusCompactWidth);
  migrated.focusSidebarHeight = normalizeFocusTimerDimension("focusSidebarHeight", migrated.focusSidebarHeight);
  migrated.focusOrbFollowTheme = migrated.focusOrbFollowTheme === true;
  migrated.focusOrbAppearance = normalizeFocusOrbAppearance(migrated.focusOrbAppearance);
  migrated.focusFontNumeric = normalizeFocusFontFamily(migrated.focusFontNumeric, DEFAULT_FOCUS_NUMERIC_FONT);
  migrated.calendarColors = normalizeCalendarColors(migrated.calendarColors);
  migrated.plannerCapacityByWeekday = normalizePlannerCapacityByWeekday(migrated.plannerCapacityByWeekday);
  migrated.plannerColumnWidth = normalizePlannerColumnWidth(migrated.plannerColumnWidth);
  migrated.lightSurfaceColors = normalizeLightSurfaceColors(migrated.lightSurfaceColors);
  migrated.railFillColor = typeof migrated.railFillColor === "string" && /^#[0-9a-f]{6}$/i.test(migrated.railFillColor)
    ? migrated.railFillColor
    : "";
  if (migrated.projectTone !== undefined) migrated.projectTone = normalizeProjectTone(migrated.projectTone);
  migrated.hideMainWorkspaceRail = migrated.hideMainWorkspaceRail === true;
  if (typeof migrated.opinionFolder !== "string") migrated.opinionFolder = DEFAULT_SETTINGS.opinionFolder;
  migrated.schemaVersion = SETTINGS_SCHEMA_VERSION;
  Object.assign(migrated, normalizeLegacyCalendarSettings(migrated));
  const allowed = new Set(Object.keys(DEFAULT_SETTINGS));
  return Object.fromEntries(Object.entries(migrated).filter(([key]) => allowed.has(key)));
}

function isSameStringList(value: unknown, expected: string[]): boolean {
  return Array.isArray(value) &&
    value.length === expected.length &&
    value.every((item, index) => String(item) === expected[index]);
}

export function normalizeModuleLayout(raw: SmartModuleLayout | LegacySmartModuleLayout | undefined): SmartModuleLayout {
  const validModules = new Set<SmartModuleId>(MODULE_IDS);
  if (Array.isArray(raw)) {
    const orderedRaw = [...raw].sort((a, b) => Number(a.order) - Number(b.order));
    const isInitialV07Layout = orderedRaw.length === 4 &&
      orderedRaw.map((item) => item.id).join(",") === "project-progress,today-todos,due-decisions,weekly-overview" &&
      orderedRaw.map((item) => item.span).join(",") === "8,4,6,12" &&
      orderedRaw.every((item) => item.visible !== false);
    if (isInitialV07Layout) return DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item }));
    const seen = new Set<SmartModuleId>();
    const normalized = raw
      .filter((item): item is SmartModuleLayoutItem => Boolean(item) && validModules.has(item.id) && !seen.has(item.id) && Boolean(seen.add(item.id)))
      .map((item, order) => ({
        id: item.id,
        order,
        span: normalizeModuleSpan(item.span),
        visible: item.visible !== false
      }));
    for (const defaultItem of DEFAULT_MODULE_LAYOUT) {
      if (!seen.has(defaultItem.id)) normalized.push({ ...defaultItem, order: normalized.length, visible: false });
    }
    return normalized.length > 0 ? normalized : DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item }));
  }

  if (raw && typeof raw === "object") {
    const legacyTop = Array.isArray(raw.top) ? raw.top.map(String) : [];
    const legacyLeft = Array.isArray(raw.left) ? raw.left.map(String) : [];
    const legacyRight = Array.isArray(raw.right) ? raw.right.map(String) : [];
    const legacyBottom = Array.isArray(raw.bottom) ? raw.bottom.map(String) : [];
    const legacyDefault = legacyTop.length === 0 && legacyLeft.join(",") === "project-progress,due-decisions" && legacyRight.join(",") === "today-todos" && legacyBottom.join(",") === "weekly-overview";
    const legacyOldDefault = legacyTop.join(",") === "weekly-overview" && legacyLeft.join(",") === "project-progress,due-decisions" && legacyRight.join(",") === "today-todos";
    if (legacyDefault || legacyOldDefault) return DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item }));
    const clean = (items: unknown): SmartModuleId[] => Array.isArray(items)
      ? items.filter((item): item is SmartModuleId => validModules.has(item as SmartModuleId))
      : [];
    const top = clean(raw.top);
    const left = clean(raw.left);
    const right = clean(raw.right);
    const bottom = clean(raw.bottom);
    const isKnownDefault = top.length === 0 && left.join(",") === "project-progress,due-decisions" && right.join(",") === "today-todos" && bottom.join(",") === "weekly-overview";
    const isOldDefault = top.join(",") === "weekly-overview" && left.join(",") === "project-progress,due-decisions" && right.join(",") === "today-todos";
    if (isKnownDefault || isOldDefault) return DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item }));

    const placement: Array<[SmartModuleId, SmartModuleSpan]> = [
      ...top.map((id) => [id, 12] as [SmartModuleId, SmartModuleSpan]),
      ...left.map((id) => [id, 8] as [SmartModuleId, SmartModuleSpan]),
      ...right.map((id) => [id, 4] as [SmartModuleId, SmartModuleSpan]),
      ...bottom.map((id) => [id, 12] as [SmartModuleId, SmartModuleSpan])
    ];
    const seen = new Set<SmartModuleId>();
    const migrated = placement
      .filter(([id]) => !seen.has(id) && Boolean(seen.add(id)))
      .map(([id, span], order) => ({ id, order, span, visible: true }));
    MODULE_IDS.filter((id) => !seen.has(id)).forEach((id) => migrated.push({ id, order: migrated.length, span: 6, visible: false }));
    if (migrated.length > 0) return migrated;
  }
  return DEFAULT_MODULE_LAYOUT.map((item) => ({ ...item }));
}

function normalizeModuleSpan(value: unknown): SmartModuleSpan {
  const parsed = Number(value);
  return ([4, 6, 8, 12] as number[]).includes(parsed) ? parsed as SmartModuleSpan : 6;
}
