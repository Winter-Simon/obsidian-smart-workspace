import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { FOCUS_FLOAT_HTML } from "../src/focus/desktop-view.ts";
import { dueStopwatchReminder, stopwatchTrace } from "../src/focus/time-trace.ts";

test("unbounded stopwatch time trace retains accumulated count after forty minutes", () => {
  assert.deepEqual(stopwatchTrace(0), { completed: 0, partial: 0, slots: [0, 0, 0, 0] });
  assert.equal(stopwatchTrace(39 * 60).completed, 3);
  assert.deepEqual(stopwatchTrace(40 * 60).slots, [1, 1, 1, 1]);
  assert.equal(stopwatchTrace(40 * 60).completed, 4);
  assert.deepEqual(stopwatchTrace(41 * 60).slots, [1, 1, 1, 0.1]);
  assert.equal(stopwatchTrace(85 * 60).completed, 8);
  assert.deepEqual(stopwatchTrace(85 * 60).slots, [1, 1, 1, 0.5]);
  assert.equal(stopwatchTrace(240 * 60).completed, 24);
  assert.deepEqual(stopwatchTrace(240 * 60).slots, [1, 1, 1, 1]);
  assert.equal(stopwatchTrace(-60).completed, 0);
});

test("native Focus renderer script parses and has all required trace/reminder DOM anchors", () => {
  const script = FOCUS_FLOAT_HTML.split("<script>")[1]?.split("</script>")[0];
  assert.ok(script, "desktop HTML must contain a script");
  assert.doesNotThrow(() => new Script(script), "inline native renderer JavaScript must compile");
  for (const id of ["progress","progress-fill","compact-progress","sidebar-progress","compact-trace-count","sidebar-trace-count","compact-pause","focus-reminder","reminder-primary","reminder-heading"]) {
    assert.match(FOCUS_FLOAT_HTML, new RegExp('id="' + id + '"'));
  }
});

test("stopwatch reminder thresholds are effective-focus thresholds and rest has priority", () => {
  assert.equal(dueStopwatchReminder(44 * 60, undefined, 45, 90), null);
  assert.equal(dueStopwatchReminder(45 * 60, undefined, 45, 90), "stand");
  assert.equal(dueStopwatchReminder(90 * 60, undefined, 45, 90), "rest");
  assert.equal(dueStopwatchReminder(90 * 60, { nextStandSeconds: 100 * 60, nextRestSeconds: 110 * 60 }, 45, 90), null);
  assert.equal(dueStopwatchReminder(200 * 60, undefined, 0, 0), null);
});
