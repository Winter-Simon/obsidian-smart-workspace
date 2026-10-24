import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const module = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

const section = module.slice(module.indexOf("function renderProjectActions("), module.indexOf("let closeProjectDispatchPicker:"));
const rows = module.slice(module.indexOf("function renderProjectActionRow("), module.indexOf("function projectActionKindLabel("));
const ui = css.slice(css.indexOf("/* Today V15 — execution surface."));

test("Today completion summary is compact and uses real actions (including collapsed completed), not pending dispatch count", () => {
  assert.match(section, /const completedCount = actions\.filter\(\(action\) => action\.status === "completed"\)\.length/);
  assert.doesNotMatch(section, /sws-today-execution-overall/);
  assert.match(section, /const done = section\.querySelectorAll\("\.sws-project-action-row\.is-complete"\)\.length/);
  assert.match(section, /const count = Math\.min\(actions\.length, done\)/);
  assert.match(section, /if \(!actions\.length\) executionSummary\.hidden = true;/);
  assert.match(section, /renderConsecutiveProjectActions\(plugin, section, active, readonly, updateExecutionProgress\)/);
  assert.match(section, /renderConsecutiveProjectActions\(plugin, disclosure, completed, readonly, updateExecutionProgress\)/);
  assert.match(section, /\$\{pendingDispatchCount\} 个项目待调度/);
});

test("Today execution rows render source/title/result as independent visual layers and preserve canonical actions", () => {
  assert.match(rows, /const source = text\.createDiv\("sws-today-action-source"\)/);
  assert.match(rows, /if \(!inProjectGroup\) source\.createSpan\(\{ text: action\.projectName/);
  assert.match(rows, /if \(inProjectGroup\) source\.addClass\("is-group-kind"\)/);
  assert.match(rows, /text: projectActionKindLabel\(action\.kind\), cls: "sws-today-action-type"/);
  assert.match(rows, /heading\.createSpan\(\{ text: action\.metricName \?\? action\.title, cls: "sws-project-action-title" \}\)/);
  assert.match(rows, /cls: "sws-today-action-result"/);
  assert.match(rows, /text: action\.status === "completed" \? "已完成" : ""/);
  assert.match(rows, /void plugin\.completeTodayProjectAction\(action, requested\)\.catch/);
  assert.match(rows, /onStatusChanged\?\.\(\)/);
  assert.match(rows, /check\.checked = !requested/);
  assert.match(rows, /plugin\.openFocusForTodayProjectAction\(action\)/);
  assert.match(rows, /const detail = text\.createDiv\("sws-today-action-detail"\)/);
  assert.match(rows, /const quantity = detail\.createDiv\("sws-project-action-quantity-input"\)/);
  assert.match(rows, /const progress = detail\.createDiv/);
  assert.doesNotMatch(rows, /action\.title\s*=|action\.projectName\s*=/);
});

test("Today execution design stays scoped and respects accessibility, responsive state, and reduced motion", () => {
  assert.ok(ui.length > 2000);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-project-actions \.sws-today-action-source/);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-project-actions \.sws-today-action-result/);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-project-actions \.sws-project-action-row\.is-complete::before/);
  assert.doesNotMatch(ui, /\.sws-today-execution-overall/);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-project-actions \.sws-today-action-detail/);
  assert.match(ui, /@container smart-homepage-page \(max-width: 900px\)/);
  assert.match(ui, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(ui, /\.sws-today-execution-summary\[hidden\]/);
  assert.match(ui, /min-height: 61px/);
  assert.match(ui, /padding: 7px 5px 7px 12px/);
  assert.match(ui, /:is\(:hover,:focus-visible,:has\(:focus-visible\)\)::before/);
  assert.doesNotMatch(ui, /:focus-within\)::before/);
  assert.match(ui, /\.sws-today-project-run-header/);
  assert.match(ui, /\.sws-today-project-run \.sws-project-action-row/);
  assert.match(ui, /min-height: 45px/);
  assert.match(ui, /\.sws-today-action-source\.is-group-kind/);
  assert.match(ui, /\.sws-today-action-result \{[\s\S]*?flex: 0 0 36px/);
  assert.match(ui, /transition: opacity 170ms ease/);
  assert.match(ui, /@media \(hover: none\)/);
  assert.doesNotMatch(ui, /translateY\(|scale\(/);
});
test("group headers replace metadata only for adjacent multi-item runs and preserve original row operations", () => {
  const grouped = module.slice(module.indexOf("function renderConsecutiveProjectActions("), module.indexOf("function renderProjectActionRow("));
  assert.match(grouped, /consecutiveTodayProjectActionRuns\(actions\)/);
  assert.match(grouped, /if \(run\.actions\.length === 1\)/);
  assert.match(grouped, /renderProjectActionRow\(plugin, parent, run\.actions\[0\]/);
  assert.match(grouped, /const group = parent\.createDiv\("sws-today-project-run"\)/);
  assert.match(grouped, /role: "heading", "aria-level": "3"/);
  assert.match(grouped, /run\.commonKind/);
  assert.match(grouped, /true, Boolean\(run\.commonKind\)/);
  assert.match(rows, /if \(!inProjectGroup \|\| !kindShownInGroupHeader\)/);
  assert.match(rows, /plugin\.openFocusForTodayProjectAction\(action\)/);
});
