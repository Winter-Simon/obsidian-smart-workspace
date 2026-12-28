import type { SmartHomepageSettings } from "./model";

export type SettingsCategoryId = "common" | "workflow" | "focus" | "appearance" | "system";
export type LegacySettingsCategory = "home" | "appearance" | "data" | "reports" | "advanced" | "workspace" | "internal";
export type SettingExposure = "setting-tab" | "workspace-control" | "automatic" | "legacy";

export interface SettingsCategoryDefinition {
  id: SettingsCategoryId;
  label: string;
  description: string;
}

export interface SettingPlacement {
  legacyCategory: LegacySettingsCategory;
  category: SettingsCategoryId;
  section: string;
  exposure: SettingExposure;
  note?: string;
}

export interface SettingsSearchDocument {
  name: string;
  description: string;
  path: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDefinition[] = [
  { id: "common", label: "常用", description: "启动方式、全局快捷键与最常用入口。" },
  { id: "appearance", label: "外观", description: "字体、背景、颜色与界面表现。" },
  { id: "workflow", label: "工作流", description: "今日、日历、项目、审议和统计的行为规则。" },
  { id: "focus", label: "Focus", description: "专注模式、轮次、浮窗与显示。" },
  { id: "system", label: "系统", description: "提醒、数据位置、邮件与维护。" }
] as const;

type PresentationCategoryId = SettingsCategoryId
  | "shortcuts" | "general" | "today" | "calendar" | "planner" | "projects" | "review" | "statistics" | "notifications" | "advanced"
  | "workspace" | "data";

function presentationCategory(category: PresentationCategoryId, section: string): SettingsCategoryId {
  if (["opening", "shortcuts", "help-rules", "global-flashnote-shortcut", "global-focus-shortcut", "global-thought-shortcut"].includes(section)) return "common";
  if (section === "focus") return "focus";
  if (["heading", "typography", "navigation-layout", "surface-colors", "progress-style", "branding", "popup-style", "calendar-colors"].includes(section)) return "appearance";
  if (["calendar-data", "today-paths", "project-paths", "review-paths", "diary-structure", "flashnote-capture-window", "flashnote-reminders", "review-reminders", "todo-reminders", "email-reminders", "notification-tone", "system-notifications", "maintenance", "compatibility"].includes(section)) return "system";
  if (category === "focus") return "focus";
  return "workflow";
}

const tab = (
  legacyCategory: LegacySettingsCategory,
  category: PresentationCategoryId,
  section: string
): SettingPlacement => ({ legacyCategory, category: presentationCategory(category, section), section, exposure: "setting-tab" });

const managed = (
  legacyCategory: LegacySettingsCategory,
  category: PresentationCategoryId,
  section: string,
  exposure: Exclude<SettingExposure, "setting-tab">,
  note: string
): SettingPlacement => ({ legacyCategory, category: presentationCategory(category, section), section, exposure, note });

/**
 * Every persisted key has one explicit presentation owner. Search labels and
 * descriptions are deliberately not duplicated here: the search index reads
 * them from the rendered Setting rows that this map validates at runtime.
 */
export const SETTING_PLACEMENTS: Record<keyof SmartHomepageSettings, SettingPlacement> = {
  schemaVersion: managed("internal", "advanced", "compatibility", "automatic", "由迁移层维护，不提供手动编辑。"),

  diaryFolder: tab("data", "today", "today-paths"),
  diaryTemplatePath: tab("data", "today", "today-paths"),
  dailyTaskTemplatePath: tab("data", "today", "today-paths"),
  projectFolder: tab("data", "projects", "project-paths"),
  projectCoverImageFolder: tab("data", "projects", "project-paths"),
  decisionFolder: tab("data", "review", "review-paths"),
  reviewFolder: tab("data", "review", "review-paths"),
  opinionFolder: tab("data", "review", "review-paths"),
  todoHeading: tab("data", "data", "diary-structure"),
  calendarDefaultView: managed("workspace", "calendar", "calendar", "legacy", "Calendar 固定为月历；周执行由一级“本周”页面承接，清单模式已退出 UI。"),
  calendarShowIsoWeek: tab("data", "calendar", "calendar"),
  calendarInboxPath: tab("data", "calendar", "calendar-data"),
  calendarShowRoutinePreview: managed("workspace", "calendar", "calendar", "legacy", "日历不再展示每日模板/习惯型重复待办；该键仅保留旧 data.json 兼容。"),
  calendarThoughtDefaultExpansion: tab("data", "calendar", "calendar"),
  calendarWeekendEmphasis: tab("data", "calendar", "calendar"),
  calendarSplitRatio: managed("appearance", "calendar", "calendar", "workspace-control", "兼容保留旧分隔比例；日详情固定栏使用约 70/30 布局。"),
  calendarHideOtherRecipients: managed("workspace", "calendar", "calendar", "workspace-control", "在日历显示菜单中过滤提醒他人的待办。"),
  calendarMonthShowKeyEvents: managed("workspace", "calendar", "calendar", "workspace-control", "由月历顶部“显示”过滤条直接切换。"),
  calendarReviewDisplayLayers: managed("workspace", "calendar", "calendar", "workspace-control", "由回顾视角“显示”菜单选择预设和细项。"),
  calendarMonthShowPastEvents: managed("workspace", "calendar", "calendar", "workspace-control", "由月历顶部“显示”过滤条直接切换。"),
  calendarMonthShowCompletedPastEvents: managed("workspace", "calendar", "calendar", "workspace-control", "由月视图工具栏直接切换。"),
  calendarMonthRecordPreviewLines: managed("workspace", "calendar", "calendar", "legacy", "旧月历实录预览行数仅保留配置兼容；Month 已改为关键事件历史扫描，不再提供此项设置。"),
  calendarWeekPastMode: managed("workspace", "calendar", "calendar", "workspace-control", "已由固定 7 日周执行视图接管；旧值仅为兼容历史设置，不再参与运行时。"),
  calendarWeekCardWidth: managed("workspace", "calendar", "calendar", "workspace-control", "已由固定 7 日周执行视图接管；旧值仅为兼容历史设置，不再参与运行时。"),
  calendarProjectDeadlinesEnabled: tab("workspace", "calendar", "calendar"),
  calendarProjectDeadlineIds: managed("workspace", "advanced", "compatibility", "legacy", "旧逐项目筛选仅保留配置兼容；日历现在投影所有项目截止日期。"),
  calendarColors: tab("appearance", "appearance", "calendar-colors"),
  plannerCapacityDays: tab("workspace", "planner", "planner-capacity"),
  plannerCapacityByWeekday: tab("workspace", "planner", "planner-capacity"),
  plannerColumnWidth: managed("workspace", "planner", "planner-capacity", "workspace-control", "由新工作台的规划表设置管理。"),
  plannerQueueCollapsed: managed("workspace", "planner", "planner-capacity", "workspace-control", "由规划表待安排栏直接切换。"),
  calendarHidePastTaskMarkers: managed("workspace", "calendar", "calendar", "workspace-control", "由日历工具栏直接切换。"),
  flashnoteHeadings: tab("data", "data", "diary-structure"),
  recordHeadings: tab("data", "data", "diary-structure"),
  thoughtHeadings: tab("data", "data", "diary-structure"),
  defaultExpandedProjectTypes: managed("data", "projects", "project-defaults", "legacy", "旧项目类型展开偏好已无对应运行时对象，仅保留历史设置兼容。"),
  defaultReviewDays: tab("data", "review", "review-defaults"),
  defaultProjectReviewDays: tab("data", "projects", "project-defaults"),

  noteIncludePaste: managed("data", "data", "maintenance", "workspace-control", "在数据与备份中管理输入字数的统计范围。"),
  habitAllowBackfill: managed("workspace", "general", "opening", "workspace-control", "由单插件工作台常用设置统一管理全部习惯的历史打卡权限。"),
  openOnStartup: tab("home", "general", "opening"),
  openWhenEmpty: tab("home", "general", "opening"),
  startupOpenMode: tab("home", "general", "opening"),
  manualOpenMode: tab("home", "general", "opening"),
  moduleLayout: managed("home", "advanced", "compatibility", "legacy", "保留旧布局兼容；当前调度模块使用既定布局。"),

  flashnoteReminderEnabled: tab("reports", "notifications", "flashnote-reminders"),
  flashnoteReminderMinutes: tab("reports", "notifications", "flashnote-reminders"),
  flashnoteReminderText: tab("reports", "notifications", "flashnote-reminders"),
  flashnoteFilename: tab("data", "data", "diary-structure"),
  flashnoteTimeStyle: tab("data", "data", "diary-structure"),
  flashnoteEnabled: tab("reports", "notifications", "flashnote-capture-window"),
  flashnoteDisplayName: tab("reports", "notifications", "flashnote-capture-window"),
  flashnoteCaptureTitle: tab("reports", "notifications", "flashnote-capture-window"),
  flashnoteCaptureHint: tab("reports", "notifications", "flashnote-capture-window"),
  quickCaptureIdentityMode: tab("reports", "notifications", "flashnote-capture-window"),
  quickCaptureIdentityImagePath: tab("reports", "notifications", "flashnote-capture-window"),
  quickCaptureOrganizationLabel: tab("reports", "notifications", "flashnote-capture-window"),
  globalFlashnoteShortcutEnabled: tab("reports", "shortcuts", "global-flashnote-shortcut"),
  globalFlashnoteShortcut: tab("reports", "shortcuts", "global-flashnote-shortcut"),
  globalThoughtShortcutEnabled: tab("reports", "shortcuts", "global-thought-shortcut"),
  globalThoughtShortcut: tab("reports", "shortcuts", "global-thought-shortcut"),
  focusDefaultMode: tab("reports", "focus", "focus"),
  focusClassicMinutes: tab("reports", "focus", "focus"),
  focusPomodoroMinutes: tab("reports", "focus", "focus"),
  focusShortBreakMinutes: tab("reports", "focus", "focus"),
  focusLongBreakMinutes: tab("reports", "focus", "focus"),
  focusLongBreakEvery: tab("reports", "focus", "focus"),
  focusAutoStartBreak: tab("reports", "focus", "focus"),
  focusAutoStartNext: tab("reports", "focus", "focus"),
  focusStopwatchStandMinutes: tab("reports", "focus", "focus"),
  focusStopwatchRestMinutes: tab("reports", "focus", "focus"),
  focusStopwatchReferenceMinutes: tab("reports", "focus", "focus"),
  focusJournalMode: tab("reports", "focus", "focus"),
  diaryLocation: tab("reports", "focus", "focus"),
  diaryConfirmation: tab("reports", "focus", "focus"),
  focusJournalRule: tab("reports", "focus", "focus"),
  smartFocusEnabled: tab("reports", "focus", "focus"),
  smartFocusAllowedApps: managed("reports", "focus", "focus", "legacy", "旧名单在资源管理器内作为标签显示，可移除。"),
  smartFocusAllowedSites: managed("reports", "focus", "focus", "legacy", "旧名单在资源管理器内作为标签显示，可移除。"),
  smartFocusDeniedApps: managed("reports", "focus", "focus", "legacy", "旧名单在资源管理器内作为标签显示，可移除。"),
  smartFocusDeniedSites: managed("reports", "focus", "focus", "legacy", "旧名单在资源管理器内作为标签显示，可移除。"),
  smartFocusCatalog: tab("reports", "focus", "focus"),
  smartFocusGraceMs: tab("reports", "focus", "focus"),
  smartFocusBrowserKey: tab("reports", "focus", "focus"),
  focusCollectionRewardsEnabled: managed("reports", "focus", "compatibility", "legacy", "收集工作区已退出；保留历史开关值仅用于读取旧配置，不再提供开启入口。"),
  globalFocusShortcutEnabled: tab("reports", "shortcuts", "global-focus-shortcut"),
  globalFocusShortcut: tab("reports", "shortcuts", "global-focus-shortcut"),
  focusFloatEnabled: tab("reports", "focus", "focus"),
  focusFloatTopmost: tab("reports", "focus", "focus"),
  focusFloatRememberPosition: tab("reports", "focus", "focus"),
  focusFloatPosition: managed("internal", "focus", "focus", "automatic", "由桌面浮窗记住有效位置。"),
  focusFloatDensity: tab("reports", "focus", "focus"),
  focusFloatLastMiniDensity: managed("internal", "focus", "focus", "automatic", "仅在主动选择缩略形态时更新；展开不会覆盖。"),
  focusFloatDefaultDensity: tab("reports", "focus", "focus"),
  focusFloatDockSide: tab("reports", "focus", "focus"),
  focusOrbSize: tab("reports", "focus", "focus"),
  focusCompactWidth: tab("reports", "focus", "focus"),
  focusSidebarHeight: tab("reports", "focus", "focus"),
  focusOrbFollowTheme: tab("reports", "focus", "focus"),
  focusOrbAppearance: tab("reports", "focus", "focus"),
  focusIconMode: tab("reports", "focus", "focus"),
  focusIconImage: tab("reports", "focus", "focus"),
  focusDisplayGlyph: tab("reports", "focus", "focus"),
  focusFontDisplay: tab("reports", "focus", "focus"),
  focusFontCjk: tab("reports", "focus", "focus"),
  focusFontLatin: tab("reports", "focus", "focus"),
  focusFontNumeric: tab("reports", "focus", "focus"),
  reviewReminderEnabled: tab("reports", "notifications", "review-reminders"),
  reviewReminderTime: tab("reports", "notifications", "review-reminders"),
  reviewReminderText: tab("reports", "notifications", "review-reminders"),
  useSystemNotifications: tab("advanced", "notifications", "system-notifications"),
  notificationAppName: tab("advanced", "notifications", "system-notifications"),
  notificationImagePath: tab("advanced", "notifications", "system-notifications"),
  reviewReminderOncePerDay: tab("reports", "notifications", "review-reminders"),
  reportAddress: tab("reports", "notifications", "notification-tone"),
  flashnoteReportPhrases: tab("reports", "notifications", "flashnote-reminders"),
  reviewReportPhrases: tab("reports", "notifications", "review-reminders"),
  todoReportPhrases: tab("reports", "notifications", "todo-reminders"),
  todoReminderEnabled: tab("reports", "notifications", "todo-reminders"),
  todoReminderChannel: tab("reports", "notifications", "todo-reminders"),
  mailProvider: tab("reports", "notifications", "email-reminders"),
  mailSenderAddress: tab("reports", "notifications", "email-reminders"),
  mailRecipientAddress: tab("reports", "notifications", "email-reminders"),
  mailSmtpHost: tab("reports", "notifications", "email-reminders"),
  mailSmtpPort: tab("reports", "notifications", "email-reminders"),
  mailSmtpSecurity: tab("reports", "notifications", "email-reminders"),
  mailSmtpUsername: tab("reports", "notifications", "email-reminders"),

  dailyTodoTemplate: managed("internal", "advanced", "compatibility", "legacy", "旧版内嵌模板迁移后清空，仅保留兼容读取。"),
  hideCompletedTodos: tab("home", "today", "behavior"),
  showQueueDragHandle: tab("home", "today", "behavior"),
  projectStaleThresholdDays: managed("internal", "advanced", "compatibility", "automatic", "旧 Project Situation 提醒阈值；0.13.0 不再呈现。"),
  projectSituationOrder: managed("home", "advanced", "compatibility", "automatic", "项目态势手动顺序由界面维护。"),
  todayProgressWeights: tab("advanced", "today", "progress-rules"),

  headerKicker: managed("appearance", "appearance", "heading", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  titlePrimary: managed("appearance", "appearance", "heading", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  titleSecondary: managed("appearance", "appearance", "heading", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  headerSubtitle: managed("appearance", "appearance", "heading", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  viewTitle: tab("appearance", "appearance", "heading"),
  smartTitleFontFamily: tab("appearance", "appearance", "typography"),
  smartWordmarkFontFamily: tab("appearance", "appearance", "typography"),
  homepageFontFamily: tab("appearance", "appearance", "typography"),
  workspaceUiFontFamily: managed("appearance", "appearance", "typography", "workspace-control", "由新工作台的外观设置管理。"),
  homepageFontSize: tab("appearance", "appearance", "typography"),
  closeoutTitleFontSize: tab("appearance", "appearance", "typography"),
  closeoutBodyFontSize: tab("appearance", "appearance", "typography"),
  closeoutNavFontSize: tab("appearance", "appearance", "typography"),
  closeoutMaterialTitleFontSize: tab("appearance", "appearance", "typography"),
  closeoutMaterialMetaFontSize: tab("appearance", "appearance", "typography"),
  lightSurfaceColors: tab("appearance", "appearance", "surface-colors"),
  progressRingFontFamily: tab("appearance", "appearance", "progress-style"),
  progressRingFontSize: tab("appearance", "appearance", "progress-style"),
  progressDisplay: tab("appearance", "appearance", "progress-style"),
  progressRingSize: tab("appearance", "appearance", "progress-style"),
  progressRingStroke: tab("appearance", "appearance", "progress-style"),
  progressAnimationEnabled: tab("appearance", "appearance", "progress-style"),
  progressAnimationDuration: tab("appearance", "appearance", "progress-style"),
  dailyFlowTheme: tab("appearance", "appearance", "progress-style"),
  dailyFlowBoostPercent: tab("appearance", "appearance", "progress-style"),
  dailyFlowSpeedCoefficient: tab("appearance", "appearance", "progress-style"),
  dailyFlowTrackHeight: tab("appearance", "appearance", "progress-style"),
  dailyFlowParticleRadius: tab("appearance", "appearance", "progress-style"),

  executionCompactThreshold: tab("appearance", "today", "dispatch-layout"),
  todayTaskSplit: tab("appearance", "today", "dispatch-layout"),
  reviewSplit: tab("appearance", "review", "review-layout"),
  overviewSplit: managed("appearance", "advanced", "compatibility", "legacy", "旧概览分栏值仍可读取，当前统计概览由容器自适应。"),
  departmentSidebarWidth: managed("internal", "advanced", "compatibility", "automatic", "Department shell 已退役。"),
  departmentSidebarExpanded: managed("internal", "advanced", "compatibility", "automatic", "Department shell 已退役。"),
  thoughtTitlesExpanded: managed("internal", "advanced", "compatibility", "automatic", "旧 Department 展开状态；0.13.0 不再呈现。"),
  dossierSplit: tab("appearance", "workspace", "dossier-layout"),
  dossierSidebarExpanded: tab("appearance", "workspace", "dossier-layout"),
  projectDataSidebarExpanded: tab("appearance", "workspace", "dossier-layout"),
  projectOverviewLayout: managed("appearance", "workspace", "dossier-layout", "workspace-control", "由项目设置和总览快捷入口调整。"),
  projectPriority: managed("appearance", "workspace", "dossier-layout", "workspace-control", "由项目设置和总览快捷入口调整。"),
  projectTone: managed("appearance", "workspace", "dossier-layout", "workspace-control", "项目页配色由项目设置、总览和详情菜单共用。"),
  projectGridAutoColumns: managed("appearance", "workspace", "dossier-layout", "workspace-control", "由项目页的视图设置调整。"),
  projectContextFontSize: managed("appearance", "projects", "typography", "workspace-control", "由独立工作台设置的项目页调整。"),
  projectGridDensity: managed("appearance", "workspace", "dossier-layout", "workspace-control", "由项目页的视图设置调整。"),
  statisticsMonthHoverTone: tab("appearance", "statistics", "statistics-display"),
  statisticsMonthHoverDelaySeconds: tab("appearance", "statistics", "statistics-display"),
  modalOpacity: tab("appearance", "appearance", "popup-style"),
  dossierTrendEnabled: tab("appearance", "workspace", "dossier-layout"),
  recentDossierLimit: tab("appearance", "workspace", "dossier-layout"),
  projectChartMode: tab("appearance", "projects", "project-data-chart"),
  projectChartPointSize: tab("appearance", "projects", "project-data-chart"),
  projectChartPrimaryLineWidth: tab("appearance", "projects", "project-data-chart"),
  projectChartRawStrength: tab("appearance", "projects", "project-data-chart"),
  projectChartTextSize: tab("appearance", "projects", "project-data-chart"),
  projectChartTargetStrength: tab("appearance", "projects", "project-data-chart"),

  interfaceDensity: tab("home", "appearance", "typography"),
  showScrollbars: tab("home", "appearance", "typography"),
  statisticsLineWidth: tab("home", "appearance", "typography"),
  statisticsNodeDiameter: tab("home", "appearance", "typography"),
  statisticsRingWidth: tab("home", "appearance", "typography"),
  quantityTodoIcon: managed("appearance", "appearance", "layout", "workspace-control",
    "由统一 Smart WorkSpace 外观设置中的数量待办图标选项管理。"),
  recordZeroColor: managed("appearance", "appearance", "branding", "workspace-control", "由新工作台的外观设置调整项目记录的零值标记色。"),
  accentColor: tab("appearance", "appearance", "branding"),
  railFillColor: tab("appearance", "appearance", "branding"),
  uiLanguage: managed("home", "common", "opening", "workspace-control", "由工作台设置的通用页调整界面语言。"),
  workspacePageOrder: tab("appearance", "appearance", "navigation-layout"),
  workspaceRibbonEnabled: tab("appearance", "appearance", "navigation-layout"),
  workspaceRibbonMode: tab("appearance", "appearance", "navigation-layout"),
  workspaceRibbonPages: tab("appearance", "appearance", "navigation-layout"),
  workspaceFloatEnabled: tab("appearance", "appearance", "navigation-layout"),
  workspaceFloatPinned: tab("appearance", "appearance", "navigation-layout"),
  hideMainWorkspaceRail: tab("appearance", "appearance", "navigation-layout"),
  sealImagePath: managed("appearance", "advanced", "compatibility", "legacy", "旧印章路径作为默认标识和通知图片回退。"),
  sealPosition: managed("appearance", "appearance", "branding", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  brandingMode: managed("appearance", "appearance", "branding", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  brandingImagePath: managed("appearance", "appearance", "branding", "legacy", "紧凑题头不再展示装饰署名、印章或分段标题；历史值仅兼容保留。"),
  headerBackgroundMode: tab("appearance", "appearance", "branding"),
  headerBackgroundImagePath: tab("appearance", "appearance", "branding"),
  headerBackgroundTransparency: tab("appearance", "appearance", "branding"),
  mainlineBackgroundMode: tab("appearance", "appearance", "branding"),
  mainlineBackgroundImagePath: tab("appearance", "appearance", "branding"),
  mainlineBackgroundTransparency: tab("appearance", "appearance", "branding"),
  mainlineBackgroundOverlayStrength: tab("appearance", "appearance", "branding"),
  mainlineBackgroundFit: tab("appearance", "appearance", "branding"),
  mainlineBackgroundPosition: tab("appearance", "appearance", "branding"),
  mainlineBackgroundFocalX: tab("appearance", "appearance", "branding"),
  mainlineBackgroundFocalY: tab("appearance", "appearance", "branding"),
  mainlineBackgroundZoom: tab("appearance", "appearance", "branding"),
  mainlineBackgroundTextTone: tab("appearance", "appearance", "branding"),
  weeklyMainlineBackgroundMode: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundImagePath: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundTransparency: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundOverlayStrength: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundFit: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundPosition: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundFocalX: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundFocalY: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundZoom: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),
  weeklyMainlineBackgroundTextTone: managed("appearance", "appearance", "branding", "legacy", "本周主线 UI 已移除；旧配置仅保留数据兼容。"),

  weekPreviewLines: managed("internal", "advanced", "compatibility", "legacy", "保留旧周览预览行数。"),
  weekRecordPreviewChars: managed("internal", "advanced", "compatibility", "legacy", "保留旧周览实录截断长度。"),
  weekOverviewDays: managed("home", "advanced", "compatibility", "legacy", "保留旧周览天数。"),
  streakRule: managed("internal", "advanced", "compatibility", "automatic", "保存 Streak 新规则首次生效日期，防止追溯改写已结算历史。"),

  feedbackEnabled: tab("advanced", "statistics", "feedback"),
  showTodayStatusRail: tab("workspace", "today", "dispatch-layout"),
  showLegacyDailySummaryEntry: tab("workspace", "today", "dispatch-layout"),
  guardRequireRecord: tab("advanced", "today", "guard-rules"),
  guardRequireClose: tab("advanced", "today", "guard-rules"),
  guardRequireCoreHabit: managed("internal", "advanced", "compatibility", "legacy", "SW-044：旧核心习惯条件已退役；只保留历史配置读取。"),
  financeGuardContributesToGuard: managed("internal", "advanced", "compatibility", "automatic", "0.13 起忽略，仅为旧设置兼容保留。"),
  guardCoreHabitId: managed("internal", "advanced", "compatibility", "legacy", "SW-044：旧核心习惯条件已退役；只保留历史配置读取。"),
  automaticMilestones: managed("advanced", "advanced", "compatibility", "legacy", "旧项目百分比里程碑开关仅保留兼容读取，0.9.0 不再生成或展示百分比阶段。"),
  writeJourney: tab("advanced", "statistics", "feedback"),
  achievementEnabled: tab("advanced", "statistics", "feedback"),
  showLockedAchievements: tab("advanced", "statistics", "feedback"),
  achievementDefinitionPath: managed("internal", "advanced", "compatibility", "automatic", "旧成就 Markdown 仅作为一次性迁移来源；成就定义和展示元数据现存于 .smart-workspace/achievements/store.json。"),
  journeyFilePath: managed("internal", "advanced", "compatibility", "automatic", "旧历程 Markdown 仅作为一次性迁移来源；机器事件现存于 .smart-workspace/events/journey.jsonl。"),
  feedbackAnimation: tab("advanced", "statistics", "feedback"),
  interactionTraceEnabled: tab("advanced", "advanced", "maintenance"),

  financeRootPath: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役；保留旧路径以避免触碰用户文件。"),
  financeRegistryPath: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役；保留旧路径以避免触碰用户文件。"),
  financeEnabledDate: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeEmergencyFundTargetCents: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeBudgetWarningThreshold: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeEmergencyFundAccountIds: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeDefaultAccountId: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeDefaultExpenseCategoryId: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeDefaultIncomeCategoryId: managed("internal", "advanced", "compatibility", "automatic", "Finance 已退役。"),
  financeLastAccountByCategory: managed("internal", "advanced", "compatibility", "automatic", "记住分类最近使用账户。"),
  financeLastAccountByType: managed("internal", "advanced", "compatibility", "automatic", "记住交易类型最近使用账户。")
};

export function settingsCategory(category: SettingsCategoryId): SettingsCategoryDefinition {
  return SETTINGS_CATEGORIES.find((item) => item.id === category) ?? SETTINGS_CATEGORIES[0];
}

export function settingsTabKeys(): (keyof SmartHomepageSettings)[] {
  return (Object.keys(SETTING_PLACEMENTS) as (keyof SmartHomepageSettings)[])
    .filter((key) => SETTING_PLACEMENTS[key].exposure === "setting-tab");
}

export function matchesSettingsSearch(entry: SettingsSearchDocument, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return true;
  return `${entry.name} ${entry.description} ${entry.path}`.toLocaleLowerCase().includes(normalized);
}
