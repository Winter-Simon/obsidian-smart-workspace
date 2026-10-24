import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("workspace tabs keep light tactile feedback without returning to segmented boxes", () => {
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-workspace-tab\.is-active[\s\S]*?border-bottom-color:\s*var\(--interactive-accent\)/);
  assert.match(styles, /\.smart-homepage-root \.sws-workspace-tabs > button\.sws-workspace-tab[\s\S]*?border-radius:\s*var\(--sws-radius-sm\) var\(--sws-radius-sm\) 0 0/);
  assert.match(styles, /button\.sws-workspace-tab:hover[\s\S]*?sws-surface-hover/);
  assert.match(styles, /button\.sws-workspace-tab:active[\s\S]*?translateY\(1px\)/);
  assert.match(styles, /button\.sws-workspace-tab\.is-active[\s\S]*?interactive-accent\) 8%/);
});

test("project cards no longer expose a standalone play/focus button and cover fills the two-row header", () => {
  const projects = source("../src/render/projects.ts");
  const styles = source("../styles.css");
  assert.doesNotMatch(projects, /sws-project-focus-action/);
  assert.doesNotMatch(projects, /text:\s*"▶"/);
  assert.doesNotMatch(styles, /\.sws-project-focus-action/);
  assert.match(styles, /\.sws-project-cover\s*\{[\s\S]*?grid-row:\s*1 \/ span 2/);
  assert.match(styles, /\.sws-project-card-countdown\s*\{[^}]*grid-column:\s*2[^}]*grid-row:\s*2/);
  assert.match(styles, /\.sws-project-weekly-focus-controls\s*\{[^}]*grid-column:\s*3[^}]*grid-row:\s*2/);
});

test("generic start focus uses the detached native launcher and keeps lightweight association choices", () => {
  const main = source("../src/main.ts");
  const coordinator = source("../src/focus/coordinator.ts");
  const modal = source("../src/actions/focus-modal.ts");
  const desktop = source("../src/focus/desktop-view.ts");
  const float = source("../src/focus/desktop-float.ts");
  const header = source("../src/render/header.ts");
  const styles = source("../styles.css");
  assert.match(main, /openGenericFocusLauncher\(\): void/);
  assert.doesNotMatch(main, /new FocusTargetModal/);
  assert.doesNotMatch(modal, /class FocusTargetModal/);
  assert.doesNotMatch(styles, /\.sws-focus-target-modal/);
  assert.match(main, /loadTodayTodos\(this\.app, this\.settings\)/);
  assert.match(main, /loadProjectWorkspaceData\(this\.app, this\.settings\)/);
  assert.match(main, /private async loadFocusTargetGroups\(\): Promise<FocusTargetGroups>/);
  assert.match(main, /return \{ todos: todoChoices, projects: projectChoices, recentIds \}/);
  assert.match(main, /focusCoordinator\.showDesktop\(\{ kind: "free" \}, "", targets, true\)/);
  const detached = main.slice(main.indexOf("private async openGenericFocusDesktopLauncher()"), main.indexOf("private async loadFocusTargetGroups()"));
  assert.match(detached, /try \{ targets = await this\.loadFocusTargetGroups\(\); \}/);
  assert.match(detached, /focus target suggestions unavailable/);
  assert.match(detached, /关联项目或今日待办暂不可读取，先打开自由专注窗口/);
  assert.match(detached, /focusCoordinator\.showDesktop/);
  assert.ok(detached.indexOf("focus target suggestions unavailable") < detached.indexOf("focusCoordinator.showDesktop"),
    "target read failures are reported before the native-window attempt");

  assert.match(main, /id:"start-focus",name:"开始专注",callback:\(\)=>this\.openGenericFocusLauncher\(\)/);
  assert.match(main, /id:"start-free-focus",name:"开始自由专注",callback:\(\)=>this\.openFocusLauncher\(\)/);
  assert.match(main, /openFocusForTodo[\s\S]*?this\.openFocusLauncher\(/);
  // Scheduled quota play binds an explicit metric directly; generic project entry remains ambiguous.
  const today = source("../src/render/modules/todos.ts");
  assert.match(today, /onClick: \(\) => plugin\.openFocusForTodayProjectAction\(action\)/);
  assert.match(main, /openFocusForTodayProjectAction\(action: TodayProjectAction\)/);
  assert.match(main, /focusMetricForProjectAction\(project\.metrics, action\)/);
  const scheduled = main.slice(main.indexOf("openFocusForTodayProjectAction(action: TodayProjectAction)"), main.indexOf("private openFocusForProjectSource(", main.indexOf("openFocusForTodayProjectAction(action: TodayProjectAction)")));
  assert.match(scheduled, /this\.openFocusLauncher\(source, subject, true\)/);
  assert.match(scheduled, /this\.openFocusLauncher\(resolved, subject, true/);
  assert.match(scheduled, /action\.kind === "metric-quota" && action\.metricId && project && !metricId/);
  assert.match(scheduled, /此时间配额尚未开启 Focus 自动累计/);
  assert.match(scheduled, /options\.some\(choice => choice\.source\.metricId === action\.metricId\)/);
  assert.match(scheduled, /此配额的时间指标没有启用 Focus 自动累计/);
  assert.match(scheduled, /this\.openFocusLauncher\(\{ \.\.\.source, metricId: action\.metricId \}, subject, true\)/);
  assert.doesNotMatch(scheduled, /focusCoordinator\.start\(/);
  assert.match(modal, /this\.plan = \{ \.\.\.plan \}/);
  assert.match(modal, /this\.renderSourceControl\(content, subject\)/);
  assert.match(modal, /this\.submit\(start\)/);
  assert.match(modal, /"chevron-right"/);
  assert.doesNotMatch(modal, /text: "›", cls: "sws-focus-picker-chevron"/);
  assert.match(desktop, /className='launch-source-chevron';arrow\.innerHTML='<svg/);
  assert.match(styles, /\.sws-focus-picker-chevron svg \{ width: 15px/);

  assert.match(styles, /\.sws-focus-picker-results \.sws-focus-source-option \{ min-height: 48px/);

  assert.match(coordinator, /statusEl\.addEventListener\("click", \(\) => this\.host\.openGenericLauncher\(\)\)/);
  assert.match(header, /addAction\("focus", "timer", "开始专注", \(\) => plugin\.openGenericFocusLauncher\(\)\)/);
  assert.doesNotMatch(modal, /createEl\("select"/);
  assert.doesNotMatch(desktop, /<select id="launch-source-select"/);
  assert.match(modal, /sws-focus-source-trigger/);
  assert.match(modal, /sws-focus-source-popover/);
  assert.match(modal, /const panel = content\.createDiv\("sws-focus-source-popover sws-focus-picker-compact"\)/);
  assert.doesNotMatch(modal, /doc\.body\.createDiv\("sws-focus-source-popover"\)/);
  assert.match(modal, /setAttr\("role", "listbox"\)/);
  assert.match(modal, /role: "option"/);
  assert.match(modal, /el\.addEventListener\("click", \(\) => choose\(id\)\)/);
  assert.match(desktop, /option\.onclick=\(\)=>chooseSource\(id\)/);
  assert.match(styles, /\.sws-focus-source-row \{[^}]*margin-block-end: 6px;[^}]*padding-block: 2px 8px/s);
  assert.match(modal, /ArrowDown/);
  assert.match(modal, /ArrowUp/);
  assert.match(modal, /Escape/);
  assert.match(desktop, /id="launch-source-trigger"/);
  assert.match(desktop, /id="launch-source-popover"/);
  assert.match(desktop, /id="launch-source-search"/);
  assert.match(desktop, /id="launch-source-tabs"/);
  assert.match(desktop, /id="launch-source-results"/);
  assert.match(modal, /focusPickerProjects\(groups\.projects\)/);
  assert.match(modal, /sws-focus-picker-results/);
  assert.match(desktop, /launch-source-option/);
  assert.match(desktop, /sourceTab===\x27recent\x27\?recent:targetGroups\.todos/);
  assert.match(desktop, /groupedProjects\(\)/);
  assert.match(desktop, /source:draft\.source/);
  assert.match(float, /targets: active \? null : this\.targets/);
  assert.match(float, /focusSourceFromCommand\(command\.source, this\.draft\.source\)/);
});

test("focus timing uses compact steppers and Today streak reference stays inside the progress track", () => {
  const modal = source("../src/actions/focus-modal.ts");
  const workspace = source("../src/render/workspace.ts");
  const styles = source("../styles.css");
  assert.match(modal, /sws-focus-stepper-button/);
  assert.match(modal, /field\.label.*减少/);
  assert.match(modal, /field\.label.*增加/);
  assert.match(modal, /commit\(Number\(input\.value\) - 1\)/);
  assert.match(modal, /commit\(Number\(input\.value\) \+ 1\)/);
  assert.match(styles, /\.sws-focus-timing-fields\.is-single\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  assert.match(styles, /\.sws-focus-stepper-button\s*\{[^}]*width:\s*32px/s);
  assert.match(modal, /const timing = content\.createDiv\("sws-focus-timing"\)/);
  assert.match(workspace, /sws-streak-reference/);
  const streak = styles.match(/\.sws-streak-reference\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(streak, /height:\s*70%/);
  assert.doesNotMatch(streak, /top:\s*-3px|bottom:\s*-3px/);
});
