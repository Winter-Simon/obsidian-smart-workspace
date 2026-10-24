import assert from "node:assert/strict";
import test from "node:test";
import {
  FOCUS_REWARD_LEDGER_PATH,
  FOCUS_REWARD_POLICY_VERSION,
  FocusRewardStore,
  focusTomatoesForEffectiveSeconds,
  focusTomatoesForSession,
  summarizeFocusRewardLedger
} from "../src/focus/rewards.ts";
import { DEFAULT_FOCUS_PLAN, type FocusSession } from "../src/focus/types.ts";

class MemoryAdapter {
  files = new Map<string, string>();
  folders = new Set<string>();
  async exists(path: string) { return this.files.has(path) || this.folders.has(path); }
  async read(path: string) {
    const value = this.files.get(path);
    if (value === undefined) throw new Error("missing");
    return value;
  }
  async write(path: string, value: string) { this.files.set(path, value); }
  async mkdir(path: string) { this.folders.add(path); }
}

const session = (id: string, seconds: number, status: FocusSession["status"] = "completed"): FocusSession => ({
  schemaVersion: 1,
  id,
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_000_000 + seconds * 1000,
  status,
  subject: "测试",
  source: { kind: "free" },
  plan: { ...DEFAULT_FOCUS_PLAN },
  segments: [],
  effectiveFocusSeconds: seconds,
  breakSeconds: 0,
  pausedSeconds: 0,
  pauseCount: 0,
  note: "",
  journal: { startLogged: true, endLogged: true }
});

test("Focus tomato v1 uses effective focus time with a three-tomato cap", () => {
  assert.equal(focusTomatoesForEffectiveSeconds(0), 0);
  assert.equal(focusTomatoesForEffectiveSeconds(24 * 60 + 59), 0);
  assert.equal(focusTomatoesForEffectiveSeconds(25 * 60), 1);
  assert.equal(focusTomatoesForEffectiveSeconds(39 * 60 + 59), 1);
  assert.equal(focusTomatoesForEffectiveSeconds(40 * 60), 2);
  assert.equal(focusTomatoesForEffectiveSeconds(69 * 60 + 59), 2);
  assert.equal(focusTomatoesForEffectiveSeconds(70 * 60), 3);
  assert.equal(focusTomatoesForEffectiveSeconds(8 * 60 * 60), 3);
  assert.equal(focusTomatoesForEffectiveSeconds(Number.NaN), 0);
});

test("only completed Focus sessions are eligible for tomatoes", () => {
  assert.equal(focusTomatoesForSession(session("completed", 25 * 60)), 1);
  assert.equal(focusTomatoesForSession(session("discarded", 90 * 60, "discarded")), 0);
  assert.equal(focusTomatoesForSession(session("short", 20 * 60)), 0);
});

test("reward ledger reconciles idempotent credits and reversals from Focus history", async () => {
  const adapter = new MemoryAdapter();
  const store = new FocusRewardStore(adapter);
  const first = session("focus-25", 25 * 60);
  const second = session("focus-50", 50 * 60);
  const short = session("focus-10", 10 * 60);

  const initial = await store.reconcile([first, second, short], 1_800_000_000_000);
  assert.deepEqual(initial.map((entry) => [entry.kind, entry.sessionId, entry.tomatoes]), [
    ["credit", "focus-25", 1],
    ["credit", "focus-50", 2]
  ]);
  assert.ok(adapter.files.has(FOCUS_REWARD_LEDGER_PATH));
  assert.equal(initial[0].policyVersion, FOCUS_REWARD_POLICY_VERSION);

  assert.deepEqual(await store.reconcile([first, second, short], 1_800_000_100_000), [], "retries must not double-credit");

  const afterRemoval = await store.reconcile([second, short], 1_800_000_200_000);
  assert.deepEqual(afterRemoval.map((entry) => [entry.kind, entry.sessionId, entry.tomatoes]), [
    ["revoke", "focus-25", 1]
  ]);
  assert.deepEqual(await store.reconcile([second, short], 1_800_000_300_000), [], "retries must not double-revoke");

  assert.deepEqual(await store.summary(), {
    earnedTomatoes: 3,
    revokedTomatoes: 1,
    balance: 2,
    creditEvents: 2,
    revokeEvents: 1,
    creditsByAmount: { 1: 1, 2: 1, 3: 0 }
  });
});

test("reward ledger ignores Focus sessions that ended before the activation boundary", async () => {
  const adapter = new MemoryAdapter();
  const store = new FocusRewardStore(adapter);
  const before = session("before-activation", 25 * 60);
  const after = session("after-activation", 50 * 60);
  const activation = 1_700_000_000_000 + 30 * 60 * 1000;
  const additions = await store.reconcile([before, after], 1_800_000_000_000, activation);
  assert.deepEqual(additions.map((entry) => [entry.sessionId, entry.tomatoes]), [["after-activation", 2]]);
  assert.equal((await store.summary()).balance, 2);
});

test("reward summary remains a pure projection of ledger entries", () => {
  assert.deepEqual(summarizeFocusRewardLedger([
    { schemaVersion: 1, id: "c1", kind: "credit", sessionId: "a", tomatoes: 3, policyVersion: "v", createdAt: 1 },
    { schemaVersion: 1, id: "r1", kind: "revoke", sessionId: "a", tomatoes: 3, policyVersion: "v", createdAt: 2 }
  ]), {
    earnedTomatoes: 3,
    revokedTomatoes: 3,
    balance: 0,
    creditEvents: 1,
    revokeEvents: 1,
    creditsByAmount: { 1: 0, 2: 0, 3: 1 }
  });
});
