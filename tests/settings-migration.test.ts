import test from "node:test";
import assert from "node:assert/strict";
import { cloneDefaultSettings, DEFAULT_MODULE_LAYOUT, migrateSettingsData, normalizeCalendarMonthRecordPreviewLines, normalizeCalendarSplitRatio, normalizeHeaderBackgroundTransparency, normalizeModuleLayout, SETTINGS_SCHEMA_VERSION } from "../src/settings/model.ts";
import type { SmartModuleLayout } from "../src/settings/model.ts";

test("设置迁移按版本清理废弃字段并保留反馈设置", () => {
  const migrated = migrateSettingsData({ schemaVersion: 0, diaryFolder: "日记", useSealAsTaskbarIcon: true, notificationTimeoutType: "long", feedbackEnabled: true, journeyFilePath: "历程.md", unknownLegacyField: "旧值" });
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.diaryFolder, "日记");
  assert.equal("useSealAsTaskbarIcon" in migrated, false);
  assert.equal("notificationTimeoutType" in migrated, false);
  assert.equal(migrated.feedbackEnabled, true);
  assert.equal(migrated.journeyFilePath, "历程.md");
  assert.equal("unknownLegacyField" in migrated, false);
});

test("0.12.8 浮记小窗标题默认迁移且主动空值不会回填", () => {
  assert.equal(cloneDefaultSettings().flashnoteCaptureTitle, "有奏报来呈奏");
  assert.equal(migrateSettingsData({ schemaVersion: 13 }).flashnoteCaptureTitle, "有奏报来呈奏");
  assert.equal(migrateSettingsData({ schemaVersion: SETTINGS_SCHEMA_VERSION, flashnoteCaptureTitle: "" }).flashnoteCaptureTitle, "");
});

test("日历分隔比例默认45%，有效偏好保留且损坏值回退", () => {
  assert.equal(cloneDefaultSettings().calendarSplitRatio, 0.45);
  assert.equal(normalizeCalendarSplitRatio(0.38), 0.38);
  assert.equal(normalizeCalendarSplitRatio(undefined), 0.45);
  assert.equal(normalizeCalendarSplitRatio(Number.NaN), 0.45);
  assert.equal(normalizeCalendarSplitRatio(0), 0.45);
  assert.equal(normalizeCalendarSplitRatio(1), 0.45);
  assert.equal(migrateSettingsData({ schemaVersion: SETTINGS_SCHEMA_VERSION, calendarSplitRatio: 0.38 }).calendarSplitRatio, 0.38);
});

test("思论默认展开方式提供稳定默认值并保留合法偏好", () => {
  assert.equal(cloneDefaultSettings().calendarThoughtDefaultExpansion, "collapsed");
  assert.equal(migrateSettingsData({ schemaVersion: 38 }).calendarThoughtDefaultExpansion, "collapsed");
  assert.equal(migrateSettingsData({ schemaVersion: SETTINGS_SCHEMA_VERSION, calendarThoughtDefaultExpansion: "first" }).calendarThoughtDefaultExpansion, "first");
  assert.equal(migrateSettingsData({ schemaVersion: SETTINGS_SCHEMA_VERSION, calendarThoughtDefaultExpansion: "all" }).calendarThoughtDefaultExpansion, "all");
  assert.equal(migrateSettingsData({ schemaVersion: SETTINGS_SCHEMA_VERSION, calendarThoughtDefaultExpansion: "broken" }).calendarThoughtDefaultExpansion, "collapsed");
});

test("月视图实录预览行数默认两行，迁移与归一化限制为1到6", () => {
  assert.equal(cloneDefaultSettings().calendarMonthRecordPreviewLines, 2);
  assert.equal(normalizeCalendarMonthRecordPreviewLines(1), 1);
  assert.equal(normalizeCalendarMonthRecordPreviewLines(2), 2);
  assert.equal(normalizeCalendarMonthRecordPreviewLines(6), 6);
  assert.equal(normalizeCalendarMonthRecordPreviewLines(0), 1);
  assert.equal(normalizeCalendarMonthRecordPreviewLines(7), 6);
  assert.equal(normalizeCalendarMonthRecordPreviewLines("broken"), 2);
  assert.equal(migrateSettingsData({ schemaVersion: 23 }).calendarMonthRecordPreviewLines, 2);
  assert.equal(migrateSettingsData({ schemaVersion: 25, calendarMonthRecordPreviewLines: 0 }).calendarMonthRecordPreviewLines, 1);
});

test("财政预算提醒阈值默认80%", () => {
  assert.equal(cloneDefaultSettings().financeBudgetWarningThreshold, 80);
  assert.equal(cloneDefaultSettings().financeGuardContributesToGuard, false);
});

test("0.5.0 结构迁移使用标准日记标题和今日奏办 40/60", () => {
  const defaults = cloneDefaultSettings();
  assert.equal(SETTINGS_SCHEMA_VERSION, 44);
  assert.equal(defaults.interactionTraceEnabled, true);
  assert.equal(defaults.focusCollectionRewardsEnabled, false);
  assert.equal(defaults.smartWordmarkFontFamily, "\"Times New Roman\", Times, serif");
  assert.equal(defaults.railFillColor, "");
  assert.equal(defaults.hideMainWorkspaceRail, true);
  assert.equal(defaults.mainlineBackgroundMode, "hidden");
  assert.equal(defaults.mainlineBackgroundImagePath, "");
  assert.equal(defaults.mainlineBackgroundTransparency, 10);
  assert.equal(defaults.mainlineBackgroundOverlayStrength, 42);
  assert.equal(defaults.mainlineBackgroundFit, "cover");
  assert.equal(defaults.mainlineBackgroundPosition, "center");
  assert.equal(defaults.mainlineBackgroundFocalX, 50);
  assert.equal(defaults.mainlineBackgroundFocalY, 50);
  assert.equal(defaults.mainlineBackgroundZoom, 100);
  assert.equal(defaults.mainlineBackgroundTextTone, "auto");
  assert.equal(defaults.weeklyMainlineBackgroundMode, "hidden");
  assert.equal(defaults.weeklyMainlineBackgroundImagePath, "");
  assert.equal(defaults.weeklyMainlineBackgroundTransparency, 12);
  assert.equal(defaults.weeklyMainlineBackgroundOverlayStrength, 42);
  assert.equal(defaults.weeklyMainlineBackgroundFit, "cover");
  assert.equal(defaults.weeklyMainlineBackgroundPosition, "center");
  assert.equal(defaults.weeklyMainlineBackgroundFocalX, 50);
  assert.equal(defaults.weeklyMainlineBackgroundFocalY, 50);
  assert.equal(defaults.weeklyMainlineBackgroundZoom, 100);
  assert.equal(defaults.weeklyMainlineBackgroundTextTone, "auto");
  assert.equal(defaults.todoHeading, "# 2 待办");
  assert.deepEqual(defaults.recordHeadings, ["# 1 实录"]);
  assert.deepEqual(defaults.flashnoteHeadings, ["# 3 浮记", "# 2 浮记", "# 4 浮记"]);
  assert.deepEqual(defaults.thoughtHeadings, ["# 4 思论", "# 3 思论"]);
  assert.equal(defaults.todayTaskSplit, 0.4);
  assert.equal(defaults.calendarHidePastTaskMarkers, true);
  assert.equal(defaults.calendarWeekendEmphasis, 10);
  const migrated = migrateSettingsData({
    schemaVersion: 9,
    todoHeading: "# 待办",
    recordHeadings: ["# 实录"],
    flashnoteHeadings: ["# 2 浮记", "# 3 浮记", "# 4 浮记"],
    thoughtHeadings: ["# 3 思论"],
    todayTaskSplit: 0.5
  });
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.interactionTraceEnabled, true);
  assert.equal(migrated.focusCollectionRewardsEnabled, false);
  assert.equal(migrated.smartWordmarkFontFamily, "\"Times New Roman\", Times, serif");
  assert.equal(migrated.railFillColor, "");
  assert.equal(migrated.hideMainWorkspaceRail, true);
  assert.equal(migrated.mainlineBackgroundMode, "hidden");
  assert.equal(migrated.mainlineBackgroundImagePath, "");
  assert.equal(migrated.mainlineBackgroundTransparency, 10);
  assert.equal(migrated.mainlineBackgroundOverlayStrength, 42);
  assert.equal(migrated.mainlineBackgroundFit, "cover");
  assert.equal(migrated.mainlineBackgroundPosition, "center");
  assert.equal(migrated.mainlineBackgroundFocalX, 50);
  assert.equal(migrated.mainlineBackgroundFocalY, 50);
  assert.equal(migrated.mainlineBackgroundZoom, 100);
  assert.equal(migrated.mainlineBackgroundTextTone, "auto");
  assert.equal(migrated.weeklyMainlineBackgroundMode, "hidden");
  assert.equal(migrated.weeklyMainlineBackgroundImagePath, "");
  assert.equal(migrated.weeklyMainlineBackgroundTransparency, 12);
  assert.equal(migrated.weeklyMainlineBackgroundOverlayStrength, 42);
  assert.equal(migrated.weeklyMainlineBackgroundFit, "cover");
  assert.equal(migrated.weeklyMainlineBackgroundPosition, "center");
  assert.equal(migrated.weeklyMainlineBackgroundFocalX, 50);
  assert.equal(migrated.weeklyMainlineBackgroundFocalY, 50);
  assert.equal(migrated.weeklyMainlineBackgroundZoom, 100);
  assert.equal(migrated.weeklyMainlineBackgroundTextTone, "auto");
  assert.equal(migrated.dispatchPrimaryOrder, undefined);
  assert.equal(migrated.todoHeading, "# 2 待办");
  assert.deepEqual(migrated.flashnoteHeadings, ["# 3 浮记", "# 2 浮记", "# 4 浮记"]);
  assert.equal(migrated.todayTaskSplit, 0.4);
  assert.equal(migrated.calendarHidePastTaskMarkers, true);
  assert.equal(migrated.calendarMonthShowKeyEvents, true);
  assert.equal(migrated.calendarMonthShowPastEvents, false);
  assert.equal(migrated.calendarWeekPastMode, "record");
  assert.equal(migrated.quickCaptureIdentityMode, "default");
  assert.equal(migrated.quickCaptureIdentityImagePath, "");
  assert.equal(migrated.quickCaptureOrganizationLabel, "个人工作区");
  assert.equal(migrated.calendarWeekendEmphasis, 10);
});

test("0.23 collection reward experiment migrates default-off without overriding an explicit choice", () => {
  assert.equal(migrateSettingsData({ schemaVersion: 34 }).focusCollectionRewardsEnabled, false);
  assert.equal(migrateSettingsData({ schemaVersion: 34, focusCollectionRewardsEnabled: true }).focusCollectionRewardsEnabled, true);
});

test("0.13.3 项目数据视图偏好获得稳定默认值", () => {
  const migrated = migrateSettingsData({ schemaVersion: 14 });
  assert.equal(migrated.projectDataSidebarExpanded, true);
  assert.equal(migrated.projectChartMode, "standard");
  assert.equal(migrated.projectChartPointSize, 4);
  assert.equal(migrated.projectChartPrimaryLineWidth, 2.6);
  assert.equal(migrated.projectChartRawStrength, 42);
  assert.equal(migrated.projectChartTextSize, 15);
  assert.equal(migrated.projectChartTargetStrength, 72);
});

test("0.14.1 项目列数与统计悬浮色调迁移幂等", () => {
  const migrated = migrateSettingsData({ schemaVersion: 15, dispatchPrimaryOrder: "review-first" });
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.defaultProjectReviewDays, 7);
  assert.equal(migrated.projectGridDensity, 2);
  assert.equal(migrated.projectGridAutoColumns, true);
  assert.equal(migrated.statisticsMonthHoverTone, "purple");
  assert.equal(migrated.statisticsMonthHoverDelaySeconds, 1);
  assert.equal(migrated.dispatchPrimaryOrder, undefined);
  assert.deepEqual(migrateSettingsData(migrated), migrated);
});

test("0.14.3 弹窗不透明度默认 100 且迁移幂等", () => {
  const migrated = migrateSettingsData({ schemaVersion: 18 });
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.modalOpacity, 100);
  assert.equal(cloneDefaultSettings().modalOpacity, 100);
  assert.deepEqual(migrateSettingsData(migrated), migrated);
});

test("0.23 题头背景透明度使用 0=原图、100=完全透明并兼容旧不透明度设置", () => {
  assert.equal(cloneDefaultSettings().headerBackgroundTransparency, 78);
  assert.equal(normalizeHeaderBackgroundTransparency(undefined), 78);
  assert.equal(normalizeHeaderBackgroundTransparency(-5), 0);
  assert.equal(normalizeHeaderBackgroundTransparency(64.4), 64);
  assert.equal(normalizeHeaderBackgroundTransparency(140), 100);
  assert.equal(migrateSettingsData({ schemaVersion: 31 }).headerBackgroundTransparency, 78);
  assert.equal(migrateSettingsData({ schemaVersion: 32, headerBackgroundOpacity: 100 }).headerBackgroundTransparency, 0);
  assert.equal(migrateSettingsData({ schemaVersion: 32, headerBackgroundOpacity: 0 }).headerBackgroundTransparency, 100);
});

test("0.14.4 项目封面图片目录默认值迁移且可覆盖", () => {
  const migrated = migrateSettingsData({ schemaVersion: 19 });
  assert.equal(migrated.schemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(migrated.projectCoverImageFolder, "示例素材/Smart WorkSpace");
  assert.equal(migrateSettingsData({ schemaVersion: 20, projectCoverImageFolder: "Assets/Covers" }).projectCoverImageFolder, "Assets/Covers");
});

test("旧版默认四区布局迁移为 0.7 默认布局", () => {
  const migrated = normalizeModuleLayout({
    top: [],
    left: ["project-progress", "due-decisions"],
    right: ["today-todos"],
    bottom: ["weekly-overview"]
  });
  assert.deepEqual(migrated, DEFAULT_MODULE_LAYOUT);
  assert.equal(migrated.some((item) => String(item.id) === "weekly-overview"), false);
});

test("自定义旧布局保留顺序、区域宽度和隐藏模块", () => {
  const migrated = normalizeModuleLayout({
    top: ["today-todos"],
    left: ["project-progress"],
    right: [],
    bottom: []
  });
  assert.deepEqual(migrated.slice(0, 3).map(({ id, span, visible }) => ({ id, span, visible })), [
    { id: "today-todos", span: 12, visible: true },
    { id: "project-progress", span: 8, visible: true },
    { id: "due-decisions", span: 6, visible: false }
  ]);
  assert.equal(migrated.find((item) => item.id === "due-decisions")?.visible, false);
});

test("新布局去重、修复非法宽度并补齐缺失模块", () => {
  const damaged = [
    { id: "today-todos", order: 8, span: 99, visible: true },
    { id: "today-todos", order: 9, span: 4, visible: true },
    { id: "due-decisions", order: 1, span: 4, visible: true }
  ] as unknown as SmartModuleLayout;
  const normalized = normalizeModuleLayout(damaged);
  assert.equal(normalized.filter((item) => item.id === "today-todos").length, 1);
  assert.equal(normalized.find((item) => item.id === "today-todos")?.span, 6);
  assert.equal(normalized.find((item) => item.id === "due-decisions")?.span, 4);
  assert.equal(normalized.find((item) => item.id === "project-progress")?.visible, false);
  assert.deepEqual(normalized.map((item) => item.order), [0, 1, 2]);
});

test("0.7.0 初始布局自动修正审议部宽度", () => {
  const migrated = normalizeModuleLayout([
    { id: "project-progress", order: 0, span: 8, visible: true },
    { id: "today-todos", order: 1, span: 4, visible: true },
    { id: "due-decisions", order: 2, span: 6, visible: true },
    { id: "due-decisions", order: 2, span: 6, visible: true }
  ]);
  assert.equal(migrated.find((item) => item.id === "due-decisions")?.span, 6);
});
