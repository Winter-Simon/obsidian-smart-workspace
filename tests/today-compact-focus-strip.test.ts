import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const view = readFileSync("src/render/workspace.ts", "utf8");
const css = readFileSync("styles.css", "utf8");
test("today no longer creates a standalone active Focus strip or launcher button",()=>{
  assert.doesNotMatch(view,/sws-current-focus|sws-current-focus-copy|sws-current-focus-dot/);
  assert.doesNotMatch(view,/createButton\(current, \{ text: "打开专注"/);
  assert.doesNotMatch(css,/sws-current-focus|Today — compact running-focus summary/);
});
test("today retains the existing mainline Focus controls, lifecycle and timer projection",()=>{
  assert.match(view,/const footer = rail\.createDiv\("sws-mainline-footer"\)/);
  assert.match(view,/footer\.createDiv\("sws-mainline-live"\)/);
  assert.match(view,/plugin\.openFocusForMainline\(data\.mainline!\)/);
  assert.match(view,/plugin\.endCurrentFocus\(\)/);
  assert.match(view,/export function patchTodayFocus\(/);
  assert.match(view,/renderLive\(live, matches, totals\.mainline\.effectiveSeconds\)/);
  assert.match(view,/plugin\.focusController\.clock/);
  assert.match(view,/export function refreshTodayFocusHistory\(/);
});
test("removing the strip does not remove the Today execution dashboard",()=>{
  assert.match(view,/const main = parent\.createDiv\("sws-dispatch-main-content"\)/);
  assert.match(view,/renderFeedbackStrip\(plugin, parent, data\.report, data\.gapHistory \?\? \[\]\)/);
  assert.match(view,/renderDispatchModule\(plugin, grid, "today-todos", data\)/);
});
