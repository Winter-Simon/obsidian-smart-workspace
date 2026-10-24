import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const todo = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("Today metric quota stays canonical, editable by the original record action, and gains an accessible passive progress line", () => {
  const row = todo.slice(todo.indexOf("function renderProjectActionRow("), todo.indexOf("function projectActionKindLabel("));
  assert.match(row, /const quotaCurrent = action\.kind === "metric-quota" \? Math\.max\(0, action\.todayDelta \?\? 0\) : 0/);
  assert.match(row, /control\.addEventListener\("click", \(\) => plugin\.openTodayProjectMetricRecord\(action\)\)/);
  assert.match(row, /const percent = Math\.min\(100, Math\.max\(0, quotaCurrent \/ quota \* 100\)\)/);
  assert.match(row, /role: "progressbar"/);
  assert.match(row, /"aria-valuemax": String\(quota\)/);
  assert.match(row, /"aria-valuenow": String\(Math\.min\(quota, quotaCurrent\)\)/);
  assert.match(row, /fill\.style\.width = `\$\{percent\}%`/);
  assert.match(row, /if \(quota > 0\)/);
  assert.match(row, /check\.addEventListener\("change",/);
  assert.match(row, /plugin\.completeTodayProjectAction\(action, requested\)/);
  assert.match(row, /plugin\.openFocusForTodayProjectAction\(action\)/);
});

test("Today record chips preserve their canonical metric action and visually distinguish committed records", () => {
  const records = todo.slice(todo.indexOf("function renderTodayRecords("), todo.indexOf("function todayRecordIcon("));
  assert.match(records, /row\.addEventListener\("click", \(\) => plugin\.openTodayProjectMetricRecord\(action\)\)/);
  assert.match(records, /action\.status === "completed"/);
  assert.match(records, /setIcon\(state, "check"\)/);
  assert.match(records, /setIcon\(state, "plus"\)/);
  assert.match(records, /row\.toggleClass\("is-recorded"/);
  assert.doesNotMatch(records, /"维护", cls: "sws-maintenance-label"/);
});

test("Today visual changes are confined to the execution panel, with keyboard and reduced-motion safeguards", () => {
  const ui = css.slice(css.indexOf("/* Today V14.1 — editorial execution list"));
  assert.ok(ui.length > 400);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-project-actions \.sws-today-execution-progress/);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-project-actions \.sws-project-action-quantity-input/);
  assert.match(ui, /\.smart-workspace-dispatch-board \.sws-today-records button\.sws-today-record-chip/);
  assert.match(ui, /button\.sws-project-action-focus:focus-visible/);
  assert.match(ui, /@media \(hover: none\), \(pointer: coarse\)/);
  assert.match(ui, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(ui, /scale\(/);
  assert.doesNotMatch(ui, /translateY\(/);
});
