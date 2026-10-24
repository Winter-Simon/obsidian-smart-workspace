import assert from "node:assert/strict";
import test from "node:test";
import { assertFocusRuntimeInvariant, assertFocusRuntimeTransition, canFocusRuntimeTransition, focusRuntimeKind } from "../src/focus/runtime-state.ts";
import { DEFAULT_FOCUS_PLAN, type ActiveFocusState } from "../src/focus/types.ts";

const active = (overrides: Partial<ActiveFocusState> = {}): ActiveFocusState => ({
  schemaVersion: 1,
  session: {
    schemaVersion: 1, id: "runtime", startedAt: 1_000, endedAt: null, status: "active", subject: "测试",
    source: { kind: "free" }, plan: DEFAULT_FOCUS_PLAN, segments: [], effectiveFocusSeconds: 0, breakSeconds: 0,
    pausedSeconds: 0, pauseCount: 0, note: "", journal: { startLogged: false, endLogged: false }
  },
  phase: { kind: "focus", startedAt: 1_000, plannedSeconds: 1_500, pauses: [], pausedAt: null, notified: false },
  lastHeartbeatAt: 1_000,
  recoveryRequired: false,
  ...overrides
});

test("runtime lifecycle is projected from persisted v1 state without adding schema fields", () => {
  assert.equal(focusRuntimeKind(null), "idle");
  assert.equal(focusRuntimeKind(active()), "running");
  assert.equal(focusRuntimeKind(active({ phase: { ...active().phase!, pausedAt: 1_100 } })), "paused");
  assert.equal(focusRuntimeKind(active({ phase: null })), "awaiting");
  assert.equal(focusRuntimeKind(active({ recoveryRequired: true })), "recovering");
  const finishing = active();
  finishing.phase = null; finishing.session.endedAt = 2_000; finishing.session.status = "completed";
  assert.equal(focusRuntimeKind(finishing), "finishing");
  assert.deepEqual(Object.keys(active()).sort(), ["lastHeartbeatAt", "phase", "recoveryRequired", "schemaVersion", "session"]);
});

test("runtime transition table rejects lifecycle resurrection", () => {
  for (const [from, to] of [["idle", "running"], ["running", "paused"], ["paused", "running"], ["running", "recovering"], ["recovering", "running"], ["recovering", "finishing"], ["finishing", "idle"]] as const) {
    assert.equal(canFocusRuntimeTransition(from, to), true);
    assert.doesNotThrow(() => assertFocusRuntimeTransition(from, to));
  }
  assert.equal(canFocusRuntimeTransition("finishing", "running"), false);
  assert.throws(() => assertFocusRuntimeTransition("finishing", "running"), /非法专注生命周期转换/);
  assert.throws(() => assertFocusRuntimeTransition("idle", "recovering"), /非法专注生命周期转换/);
});

test("runtime invariants reject impossible persisted combinations", () => {
  const endedActive = active(); endedActive.phase = null; endedActive.session.endedAt = 2_000;
  assert.throws(() => assertFocusRuntimeInvariant(endedActive), /仍标记为 active/);
  const legacyFinishing = active(); legacyFinishing.phase = null; legacyFinishing.session.endedAt = 2_000; legacyFinishing.session.status = "completed"; legacyFinishing.recoveryRequired = true;
  assert.equal(focusRuntimeKind(legacyFinishing), "finishing");
  assert.doesNotThrow(() => assertFocusRuntimeInvariant(legacyFinishing));
  const badHeartbeat = active({ lastHeartbeatAt: 999 });
  assert.throws(() => assertFocusRuntimeInvariant(badHeartbeat), /心跳早于会话开始时间/);
});
