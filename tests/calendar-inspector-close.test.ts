import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("pinned Inspector 关闭时无需布局测量，动效完成后恢复焦点", async () => {
  const calendar = await readFile(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const patchStart = calendar.indexOf("async function patchDayInspector");
  const start = calendar.indexOf("if (!plugin.calendarDayInspectorOpen)", patchStart);
  const end = calendar.indexOf("dismissCalendarHoverSurfaces(workspace)", start);
  const close = calendar.slice(start, end);
  assert.doesNotMatch(close, /getBoundingClientRect\(\)/);
  assert.doesNotMatch(close, /closing\.style\.position = "absolute"/);
  assert.match(close, /inspectorCloseGeneration/);
  assert.match(close, /closing\.remove\(\)/);
  assert.ok(close.indexOf('content.removeClass("is-inspector-pinned")') < close.indexOf("window.setTimeout(finish, 145)"));
  assert.match(close, /const focusSelector = `\.sws-calendar-overview-day/);
  assert.match(close, /focusTarget\.focus\(\{ preventScroll: true \}\)/);
  assert.match(close, /state\.overviewCapacity\?\.reconcile\(\)/);
  assert.match(close, /settledFocusTarget\.focus\(\{ preventScroll: true \}\)/);
  assert.ok(close.indexOf("focusTarget.focus") < close.indexOf("closing.remove()"));
  assert.ok(close.indexOf("state.overviewCapacity?.reconcile()") < close.indexOf("settledFocusTarget.focus"));
  assert.match(close, /closing\.addClass\("is-closing"\)/);
  assert.match(close, /if \(reducedMotion\) finish\(\)/);
});

test("Escape is document-scoped for an open Calendar Inspector and closes inner edit state first", async () => {
  const calendar = await readFile(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const keyHandler = calendar.slice(calendar.indexOf("function dismissInspectorInnerLayer"), calendar.indexOf("/** One panel instance", calendar.indexOf("function dismissInspectorInnerLayer")));
  assert.match(keyHandler, /workspace\.ownerDocument/);
  assert.match(keyHandler, /ownerDocument\.addEventListener\("keydown", onKeyDown, true\)/);
  assert.match(keyHandler, /event\.key !== "Escape"/);
  assert.doesNotMatch(keyHandler, /event\.defaultPrevented/);
  assert.match(keyHandler, /workspace\.querySelector\("\.sws-calendar-day-inspector"\)/);
  assert.match(keyHandler, /data-inspector-edit-cancel/);
  assert.match(keyHandler, /dismissInspectorInnerLayer\(workspace\)/);
  assert.match(keyHandler, /closeCalendarInspector\(plugin, workspace, state\)/);
  assert.doesNotMatch(keyHandler, /is-inspector-pinned|clientWidth/);
});

test("Inspector 用短 opacity/位移动效，reduced motion 静态切换", async () => {
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /sws-calendar-day-inspector\.is-opening\s*\{\s*animation:\s*sws-inspector-soft-open 180ms/);
  assert.match(css, /sws-calendar-day-inspector\.is-closing\s*\{\s*animation:\s*sws-inspector-soft-close 140ms/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.sws-calendar-day-inspector\.is-opening/);
  assert.doesNotMatch(css, /\.sws-calendar-overview-grid\s*\{[^}]*animation:/);
});
