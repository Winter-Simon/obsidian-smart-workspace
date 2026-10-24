import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

const homepage = readFileSync("src/render/homepage.ts", "utf8");
const calendar = readFileSync("src/render/calendar.ts", "utf8");
const styles = readFileSync("styles.css", "utf8");

test("0.18.1 Quick Capture uses one visible placeholder owner and a separated auto-sized primary button", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$inputOverlay\.Children\.Add\(\$box\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$inputOverlay\.Children\.Add\(\$hint\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$hint\.IsHitTestVisible=\$false/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /placeholderActive|setPlaceholder|\$box\.Text=\[string\]\$value/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$bc\.Width='Auto'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$submitButton\.HorizontalAlignment='Right'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$primaryBorderFactory\.SetValue\(\[Windows\.Controls\.Border\]::BorderThicknessProperty/);
});

test("0.19.2 Calendar presentation toggle switches persistent sibling surfaces instantly", () => {
  assert.doesNotMatch(homepage, /handoffCalendarPresentation\(current, next/);
  assert.doesNotMatch(homepage, /sws-calendar-presentation-stack/);
  assert.match(calendar, /const surface = stage\.createDiv/);
  assert.doesNotMatch(calendar, /const agendaSurface = stage\.createDiv/);
  assert.match(calendar, /patchDayInspector/);
  assert.match(calendar, /role: "complementary"/);
  assert.match(calendar, /calendarDayInspectorOpen/);
  assert.match(styles, /\.sws-calendar-surface\.is-inactive\s*\{[\s\S]*display:\s*none/);
  assert.doesNotMatch(styles, /\.sws-calendar-stage\.is-transitioning/);
  assert.doesNotMatch(styles, /data-calendar-transition-from=/);
});

test("month past-event preference keeps the Inspector history projection with recovery-only actions", () => {
  assert.match(calendar, /if \(plugin\.calendarView === "month"\)/);
  assert.match(calendar, /if \(agendaMode && historyReadOnly\) renderCalendarHistoryActions\(plugin, panel, visible, date\)/);
  assert.doesNotMatch(calendar, /function renderCalendarHistoryReadOnly/);
  assert.doesNotMatch(calendar, /sws-calendar-past-events-controls|showPastAgenda|togglePastAgenda/);
  assert.doesNotMatch(styles, /\.sws-calendar-past-events-controls\s*\{|\.sws-calendar-past-events-toggle\s*\{/);
});
