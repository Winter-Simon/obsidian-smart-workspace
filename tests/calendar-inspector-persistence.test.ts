import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const calendar = readFileSync("src/render/calendar.ts", "utf8");
const thoughtView = readFileSync("src/thoughts/view.ts", "utf8");

test("Calendar Inspector restores all user-adjustable split ratios, including below 60%", () => {
  assert.match(calendar, /const initialRatio = storedRatio === 0\.45 \? 0\.68 : storedRatio/);
  assert.match(calendar, /plugin\.settings\.calendarSplitRatio = Number\(appliedRatio\.toFixed\(3\)\)/);
  assert.match(calendar, /split\.addEventListener\("lostpointercapture", end\)/);
  assert.match(calendar, /content\.style\.setProperty\("--smart-split"/);
});

test("Key events hover preview remains available while the Calendar Inspector is open", () => {
  const start = calendar.indexOf("function attachKeyEventsHoverPreview");
  const end = calendar.indexOf("function dismissCalendarHoverSurfaces", start);
  const hover = calendar.slice(start, end);
  assert.ok(start !== -1 && end > start);
  assert.doesNotMatch(hover, /if \(plugin\.calendarDayInspectorOpen\) return/);
  assert.match(hover, /sws-calendar-key-events-hover-preview/);
  assert.match(hover, /positionPreview\(root, anchor, preview\)/);
});

test("Thought editor exposes confirmable trash, not immediate permanent deletion", () => {
  assert.match(thoughtView, /data-action="delete" role="menuitem"/);
  assert.match(thoughtView, /id="delete-confirm"[^>]*role="dialog"/);
  assert.match(thoughtView, /data-action="delete-submit"/);
  assert.match(thoughtView, /send\('delete'\)/);
});

test("Inspector category menu stays icon-width at constrained side-panel widths", () => {
  const css = readFileSync("styles.css", "utf8");
  assert.match(calendar, /overflow\.setText\("…"\)/);
  assert.doesNotMatch(calendar, /overflow\.setText\(label \? /);
  assert.match(calendar, /overflow\.setAttribute\("aria-label", label \?/);
  assert.match(css, /\.sws-calendar-inspector-tabs button \{\s*box-sizing: border-box;\s*flex: 1 1 0;\s*min-width: 0;/);
  assert.match(css, /\.sws-calendar-inspector-tabs \.sws-calendar-inspector-overflow \{\s*flex: 0 0 34px;\s*width: 34px;\s*max-width: 34px;/);
});
