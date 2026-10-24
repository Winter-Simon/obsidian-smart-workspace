import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("0.22.0 first UI primitives centralize icon buttons, status badges and modal actions", () => {
  const primitives = source("../src/ui/primitives.ts");
  const shared = source("../src/render/shared.ts");
  const feedback = source("../src/actions/feedback-modals.ts");
  const styles = source("../styles.css");

  assert.match(primitives, /export function createIconButton/);
  assert.match(primitives, /export function createStatusBadge/);
  assert.match(primitives, /export function addModalActions/);
  assert.match(primitives, /aria-label/);

  assert.match(shared, /createIconButton\(parent/);
  assert.match(shared, /createStatusBadge\(heading/);
  assert.ok((feedback.match(/addModalActions\(this\.contentEl/g) ?? []).length >= 2);

  assert.match(styles, /--sws-icon-button-size: 34px/);
  assert.match(styles, /\.sws-icon-button,\s*\.smart-homepage-icon-button/);
  assert.match(styles, /\.sws-status-badge,\s*\.smart-homepage-pill/);
  assert.match(styles, /\.sws-modal-actions \.setting-item-control/);

  assert.match(primitives, /export function addSettingIconButton/);
  assert.match(primitives, /export function createToolbar/);
  assert.match(primitives, /export function createButton/);
  assert.match(primitives, /export function createWorkspaceTabs/);
  assert.match(primitives, /export function createWorkspaceHeader/);
  assert.match(primitives, /export function createSegmentedControl/);
  assert.match(primitives, /export function createModalHeader/);
  assert.match(primitives, /export function createModalSection/);
  assert.match(primitives, /export function createModalNotice/);
  assert.match(primitives, /role\", \"tablist/);
  assert.match(primitives, /aria-selected/);
  assert.match(primitives, /ArrowLeft/);
  assert.doesNotMatch(primitives, /event\.target instanceof HTMLButtonElement/);
  assert.match(primitives, /enabled\.forEach\(\(button\) => \{ button\.tabIndex = -1; \}\)/);
});

test("0.22.0 second UI migration covers Settings, small Modals and ordinary toolbars", () => {
  const primitives = source("../src/ui/primitives.ts");
  const settings = source("../src/settings/tab.ts");
  const thought = source("../src/actions/thought-title-modal.ts");
  const diary = source("../src/actions/diary-capture-modal.ts");
  const statistics = source("../src/render/statistics.ts");
  const styles = source("../styles.css");

  assert.match(primitives, /extraSettingsEl\.setAttr\("aria-label", options\.label\)/);
  assert.ok((settings.match(/addSettingIconButton\(/g) ?? []).length >= 7);
  assert.doesNotMatch(settings, /\.addExtraButton\(/);
  assert.match(thought, /addModalActions\(this\.contentEl/);
  assert.match(diary, /addModalActions\(this\.contentEl/);
  assert.ok((statistics.match(/createToolbar\(parent/g) ?? []).length >= 2);
  assert.match(statistics, /sws-statistics-trend-ranges/);
  assert.match(styles, /\.sws-toolbar\s*\{/);
  assert.match(styles, /\.sws-setting-icon-button:focus-visible/);
});

test("0.22.0 third UI migration reuses Button and Toolbar without forcing a Panel abstraction", () => {
  const primitives = source("../src/ui/primitives.ts");
  const review = source("../src/render/review.ts");
  const statistics = source("../src/render/statistics.ts");
  const projects = source("../src/render/projects.ts");
  const inventory = source("../docs/engineering/UI_INVENTORY_0220.md");
  const styles = source("../styles.css");

  assert.match(primitives, /export function createButton/);
  assert.match(primitives, /aria-pressed/);
  assert.ok((review.match(/createButton\(/g) ?? []).length >= 6);
  assert.ok((review.match(/createToolbar\(/g) ?? []).length >= 2);
  assert.match(review, /createWorkspaceTabs\(workspace/);
  assert.match(review, /createWorkspaceHeader\(workspace/);
  assert.match(review, /createStatusBadge\(/);
  assert.ok((statistics.match(/createButton\(/g) ?? []).length >= 8);
  assert.match(statistics, /createWorkspaceTabs\(shell/);
  assert.match(statistics, /createWorkspaceHeader\(shell/);
  assert.match(statistics, /label: "统计视图"/);
  assert.ok((projects.match(/createButton\(/g) ?? []).length >= 4);
  assert.ok((projects.match(/createIconButton\(/g) ?? []).length >= 3);
  assert.ok((projects.match(/createToolbar\(/g) ?? []).length >= 2);
  assert.match(projects, /createWorkspaceHeader\(workspace/);
  assert.match(inventory, /本批不新增 `Panel` primitive/);
  assert.doesNotMatch(primitives, /createPanel/);
  assert.match(styles, /\.sws-button:focus-visible/);
  assert.match(styles, /\.sws-workspace-tabs\s*\{/);
  assert.match(styles, /\.sws-workspace-header\s*\{/);
  assert.match(styles, /\.sws-workspace-header-actions\s*\{/);
  assert.match(styles, /\.sws-workspace-tab\.is-active/);
  assert.doesNotMatch(styles, /\.sws-statistics-tabs button\.is-active/);
  assert.doesNotMatch(styles, /\.smart-dossier-tabs > button\.is-active/);
});

test("0.22.0 fourth UI migration covers Dossier Journey primary nav and decision actions", () => {
  const dossier = source("../src/render/dossier.ts");
  const journey = source("../src/render/journey.ts");
  const header = source("../src/render/header.ts");
  const decisions = source("../src/render/modules/decisions.ts");
  const workspace = source("../src/render/workspace.ts");

  assert.ok((dossier.match(/createButton\(/g) ?? []).length >= 14);
  assert.doesNotMatch(dossier, /打开待办原文|打开待办/);
  assert.ok((dossier.match(/createToolbar\(/g) ?? []).length >= 5);
  assert.match(dossier, /createWorkspaceTabs\(tabRow/);
  assert.match(dossier, /smart-dossier-header sws-workspace-header/);
  assert.match(dossier, /label: "档案视图操作"/);
  assert.ok((journey.match(/createButton\(/g) ?? []).length >= 10);
  assert.ok((journey.match(/createToolbar\(/g) ?? []).length >= 4);
  assert.match(header, /createButton\(nav/);
  assert.ok((decisions.match(/createButton\(/g) ?? []).length >= 3);
  assert.ok((decisions.match(/createIconButton\(/g) ?? []).length >= 1);
  assert.ok((decisions.match(/createToolbar\(/g) ?? []).length >= 1);
  assert.ok((decisions.match(/createStatusBadge\(/g) ?? []).length >= 2);
  assert.doesNotMatch(workspace, /createButton\(strip, \{ text: "成就"/);
  assert.match(workspace, /createButton\(strip, \{ text: "收卷"/);
  assert.match(workspace, /function renderCloseAction[\s\S]*setIcon\(button, closed \? "check-check" : "stamp"\)/);
});

test("0.22.0 modal actions and focus tokens form a shared interaction baseline", () => {
  const primitives = source("../src/ui/primitives.ts");
  const modals = source("../src/actions/modals.ts");
  const habits = source("../src/actions/habit-modals.ts");
  const projectReview = source("../src/actions/project-review-modal.ts");
  const calendarPeriod = source("../src/actions/calendar-period-modal.ts");
  const styles = source("../styles.css");

  assert.match(primitives, /warning\?: boolean/);
  assert.match(primitives, /button\.setWarning\(\)/);
  assert.ok((modals.match(/addModalActions\(/g) ?? []).length >= 15);
  assert.ok((habits.match(/addModalActions\(/g) ?? []).length >= 3);
  assert.ok((projectReview.match(/addModalActions\(/g) ?? []).length >= 2);
  assert.match(projectReview, /createButton\(footer/);
  assert.match(calendarPeriod, /createToolbar\(this\.contentEl, \{ label: "年份导航"/);
  assert.match(styles, /--sws-focus-ring-width: 2px/);
  assert.match(styles, /--sws-disabled-alpha: 0\.45/);
  assert.match(styles, /\.smart-homepage-icon-button:focus-visible/);
});

test("Today top chrome keeps mainline and settlement state without a standalone diary entry rail", () => {
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-mainline-rail\s*\{[\s\S]*?border-inline-start:\s*2px[\s\S]*?background:\s*var\(--sws-surface-accent-soft\)[\s\S]*?box-shadow:\s*none/);
  assert.match(styles, /\.sws-today-status-rail\s*\{[^}]*border-radius:\s*0[^}]*background:\s*transparent[^}]*box-shadow:\s*none/);
  const workspace = source("../src/render/workspace.ts");
  assert.doesNotMatch(workspace, /renderDiaryStatusBar/);
  assert.doesNotMatch(styles, /\.sws-project-overview-column/);
});

test("Calendar is a month workspace while Week remains an independent dominant work surface", () => {
  const primitives = source("../src/ui/primitives.ts");
  const calendar = source("../src/render/calendar.ts");
  const styles = source("../styles.css");
  assert.match(primitives, /createSegmentedControl/);
  assert.match(calendar, /plugin\.calendarView = "month"/);
  assert.doesNotMatch(calendar, /createSegmentedControl\(primary/);
  assert.doesNotMatch(calendar, /label: "日历显示模式"/);
  assert.match(calendar, /cls: "sws-header-calendar-display"/);
  assert.doesNotMatch(calendar, /text: "显示", cls: "sws-calendar-filter-label"/);
  assert.match(styles, /\.sws-calendar-view-switch,[\s\S]*?display:\s*none\s*!important/);
  assert.match(styles, /\.sws-calendar-display-filters\s*\{/);
  assert.doesNotMatch(calendar, /text: "本周主线"/);
  assert.doesNotMatch(calendar, /weeklyMainlineBackgroundResourcePath\(\)/);
  assert.match(calendar, /text: "本周节点"/);
  assert.match(calendar, /text: "本周一句话"/);
  assert.match(calendar, /const snapshot = await ensureWeekWorkspaceSnapshot\(plugin, true\)/);
  assert.match(calendar, /weekWorkspaceCacheStatus/);
  assert.match(calendar, /prefetchWeekWorkspaceData/);
  assert.match(styles, /\.sws-week-workbench-side \.sws-week-card \{[^}]*border: 1px solid var\(--sws-card-border\)[^}]*border-radius: var\(--sws-radius-panel\)[^}]*background: var\(--sws-surface\)/s);  assert.match(styles, /\.smart-homepage-root button,[\s\S]*?\.smart-workspace-modal button \{ box-shadow: none !important; \}/);
});

test("Complex modals share header, section, notice and footer anatomy without a form framework", () => {
  const primitives = source("../src/ui/primitives.ts");
  const weekly = source("../src/actions/weekly-focus-modal.ts");
  const projectReview = source("../src/actions/project-review-modal.ts");
  const modals = source("../src/actions/modals.ts");
  const habits = source("../src/actions/habit-modals.ts");
  const styles = source("../styles.css");
  assert.match(primitives, /createModalHeader/);
  assert.match(primitives, /createModalSection/);
  assert.match(primitives, /createModalNotice/);
  assert.match(primitives, /row\.settingEl\.addClass\("sws-modal-footer"\)/);
  assert.match(weekly, /createModalHeader\(this\.contentEl/);
  assert.match(weekly, /createModalNotice\(body/);
  assert.match(weekly, /addModalActions\(this\.contentEl/);
  assert.match(projectReview, /createModalSection\(this\.contentEl/);
  assert.match(modals, /createModalHeader\(this\.contentEl/);
  assert.match(habits, /createModalSection\(body/);
  assert.match(styles, /\.sws-modal-header\s*\{/);
  assert.match(styles, /\.sws-modal-section\s*\{/);
  assert.match(styles, /\.sws-modal-footer\s*\{/);
});

test("Inspector and Focus align to shared surface tokens without changing interaction ownership", () => {
  const styles = source("../styles.css");
  const focusNative = source("../src/focus/desktop-view.ts");
  assert.match(styles, /--sws-elevation-raised:\s*var\(--shadow-s\)/);
  assert.match(styles, /--sws-elevation-overlay:\s*var\(--shadow-l\)/);
  assert.match(styles, /\.sws-calendar-day-inspector\s*\{[^}]*box-shadow:\s*0 12px 34px[^}]*animation:\s*none/);
  assert.match(styles, /\.sws-calendar-content\.is-inspector-pinned > \.sws-calendar-day-inspector/);
  assert.match(styles, /\.sws-calendar-inspector-tabs \[aria-pressed="true"\]\s*\{[^}]*border-bottom-color:\s*var\(--interactive-accent\)[^}]*background:\s*transparent/);
  assert.match(styles, /\.sws-focus-launcher \.sws-focus-mode-tabs button\.is-active\s*\{[^}]*background:\s*var\(--sws-focus-selected\)[^}]*box-shadow:\s*none/);
  assert.match(focusNative, /--r-sm:5px;--r-md:8px;--r-lg:12px;--motion-fast:100ms;--motion-base:140ms/);
  assert.match(focusNative, /\.mode-tab\[aria-pressed=true\]\{color:var\(--text\);background:var\(--surface\);box-shadow:none\}/); assert.match(focusNative, /\.btn\.primary\{box-shadow:none\}[\s\S]*\.action-btn\.primary:hover\{[^}]*box-shadow:none[^}]*transform:none/);
});
