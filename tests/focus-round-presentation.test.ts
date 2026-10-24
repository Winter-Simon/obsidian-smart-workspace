import test from "node:test";
import assert from "node:assert/strict";
import { focusRoundNumber } from "../src/focus/time.ts";
import { DEFAULT_FOCUS_PLAN, type ActiveFocusState, type FocusSegment } from "../src/focus/types.ts";

function segment(kind: "focus" | "short-break" | "long-break", start: number): FocusSegment {
  return { kind, startedAt: start, endedAt: start + 60_000, plannedSeconds: 60, actualSeconds: 60, pauses: [] };
}

function active(segments: FocusSegment[], phase: ActiveFocusState["phase"], mode: "pomodoro" | "classic" = "pomodoro"): ActiveFocusState {
  return {
    schemaVersion: 1,
    session: {
      schemaVersion: 1,
      id: "round-test",
      startedAt: 1,
      endedAt: null,
      status: "active",
      subject: "示例项目Ⅱ",
      source: { kind: "free" },
      plan: { ...DEFAULT_FOCUS_PLAN, mode },
      segments,
      effectiveFocusSeconds: 0,
      breakSeconds: 0,
      pausedSeconds: 0,
      pauseCount: 0,
      note: "",
      journal: { startLogged: true, endLogged: false }
    },
    phase,
    lastHeartbeatAt: 1,
    recoveryRequired: false
  };
}

test("Pomodoro round number is derived only from segments and current phase", () => {
  assert.equal(focusRoundNumber(active([], { kind: "focus", startedAt: 1, plannedSeconds: 60, pauses: [], pausedAt: null, notified: false })), 1);
  assert.equal(focusRoundNumber(active([segment("focus", 1)], { kind: "short-break", startedAt: 61_000, plannedSeconds: 60, pauses: [], pausedAt: null, notified: false })), 1);
  assert.equal(focusRoundNumber(active([segment("focus", 1), segment("short-break", 61_000)], null)), 2);
  assert.equal(focusRoundNumber(active([segment("focus", 1), segment("short-break", 61_000)], { kind: "focus", startedAt: 121_000, plannedSeconds: 60, pauses: [], pausedAt: null, notified: false })), 2);
  assert.equal(focusRoundNumber(active([], { kind: "focus", startedAt: 1, plannedSeconds: 60, pauses: [], pausedAt: null, notified: false }, "classic")), null);
});
