import assert from "node:assert/strict";
import test from "node:test";
import { FocusController } from "../src/focus/controller.ts";
import { FocusStore } from "../src/focus/store.ts";
import { localDeviceKey } from "../src/data/sync-device.ts";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";
import { parseTodoLine, serializeTodoLine } from "../src/data/todo-line.ts";

class MemoryAdapter {
  files = new Map<string, string>();
  folders = new Set<string>();
  async exists(path: string) { return this.files.has(path) || this.folders.has(path); }
  async read(path: string) { const value = this.files.get(path); if (value === undefined) throw new Error("missing"); return value; }
  async write(path: string, value: string) { this.files.set(path, value); }
  async mkdir(path: string) { this.folders.add(path); }
  async list(path: string) { return { files: [...this.files].map(([file]) => file).filter(file => file.startsWith(`${path}/`)), folders: [] }; }
}

test("Focus persists timestamp truth, excludes pause, and keeps one active session", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "focus-test");
  await controller.initialize();
  assert.equal(controller.lifecycle, "idle");
  assert.equal(await controller.start("写测试", { kind: "free" }, DEFAULT_FOCUS_PLAN), true);
  assert.equal(controller.lifecycle, "running");
  assert.deepEqual(Object.keys(JSON.parse(adapter.files.get(`.smart-workspace/focus/active-${localDeviceKey()}.json`)!)).sort(), ["lastHeartbeatAt", "phase", "recoveryRequired", "schemaVersion", "session"]);
  assert.equal(await controller.start("第二条", { kind: "free" }, DEFAULT_FOCUS_PLAN), false);
  now += 10_000; await controller.pauseResume(); assert.equal(controller.lifecycle, "paused");
  assert.doesNotMatch(controller.clock, /Ⅱ/, "paused state belongs in the status chip, not the clock text");
  now += 20_000; await controller.pauseResume(); assert.equal(controller.lifecycle, "running");
  now += 60_000;
  const ended = await controller.end(true);
  assert.equal(ended?.effectiveFocusSeconds, 70);
  assert.equal(ended?.pausedSeconds, 20);
  assert.equal((await new FocusStore(adapter).history()).length, 1);
});

test("Focus archives exact project and metric attribution with effective duration", async () => {
  let now = new Date(2026, 9, 12, 9).getTime();
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "focus-project-linked");
  await controller.initialize();
  await controller.start("角动量理论", { kind: "project", projectId: "quantum-2", metricId: "study-hours" }, DEFAULT_FOCUS_PLAN);
  now += 90_000;
  const finished = await controller.end(true);
  assert.equal(finished?.status, "completed");
  const history = await new FocusStore(adapter).history();
  assert.equal(history.length, 1);
  assert.equal(history[0].source.projectId, "quantum-2");
  assert.equal(history[0].source.metricId, "study-hours");
  assert.equal(history[0].effectiveFocusSeconds, 90);
});

test("screen-off pauses once, excludes sleep duration, and only resumes the matching session after explicit approval", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "screen-pause");
  await controller.initialize();
  assert.equal(await controller.pauseForScreenOff(), null);
  await controller.start("专注待熄屏", { kind: "free" }, DEFAULT_FOCUS_PLAN);
  now += 15_000;
  assert.equal(await controller.pauseForScreenOff(), "screen-pause");
  assert.equal(controller.lifecycle, "paused");
  assert.equal(await controller.pauseForScreenOff(), null, "duplicate lock/suspend must not resume");
  now += 3_600_000;
  await controller.heartbeat();
  assert.equal(controller.lifecycle, "paused", "offline gap must not trigger recovery for a paused timer");
  assert.equal(controller.seconds, 15);
  assert.equal(await controller.resumeAfterScreenOn("other-session"), false);
  assert.equal(controller.lifecycle, "paused");
  assert.equal(await controller.resumeAfterScreenOn("screen-pause"), true);
  now += 15_000;
  const done = await controller.end(true);
  assert.equal(done?.effectiveFocusSeconds, 30);
  assert.equal(done?.pausedSeconds, 3600);
  assert.equal(await controller.resumeAfterScreenOn("screen-pause"), false);
});

test("manual pause is not owned by screen-off handling", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "manual-pause");
  await controller.initialize();
  await controller.start("手动暂停", { kind: "free" }, DEFAULT_FOCUS_PLAN);
  await controller.pauseResume();
  now += 300_000;
  assert.equal(await controller.pauseForScreenOff(), null);
  assert.equal(controller.lifecycle, "paused");
  assert.equal(await controller.resumeAfterScreenOn("manual-pause"), true, "manual resume is still available");
});

test("stopwatch stand/rest reminders persist, snooze ten effective minutes, and exclude paused and break time", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const plan = { ...DEFAULT_FOCUS_PLAN, mode: "stopwatch" as const };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "reminder-session");
  await controller.initialize();
  await controller.start("正向计时测试", { kind: "free" }, plan);
  // Keep heartbeat gaps realistic (< 120 s); large unobserved gaps require recovery.
  const advance = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) { now += 60_000; await controller.heartbeat(); }
  };
  await advance(44);
  assert.equal(await controller.claimStopwatchReminder(45, 90), null);
  await advance(1);
  const first = await controller.claimStopwatchReminder(45, 90);
  assert.equal(first?.kind, "stand");
  assert.equal(await controller.claimStopwatchReminder(45, 90), null, "claim persisted, no duplicate delivery");
  assert.equal((await new FocusStore(adapter).active())?.stopwatchReminders?.nextStandSeconds, 90 * 60);
  assert.equal(await controller.snoozeStopwatchReminder("wrong", "stand"), false);
  assert.equal(await controller.snoozeStopwatchReminder("reminder-session", "stand"), true);
  assert.equal((await new FocusStore(adapter).active())?.stopwatchReminders?.nextStandSeconds, 55 * 60);
  await controller.pauseResume();
  now += 3_600_000;
  await controller.heartbeat();
  assert.equal(controller.seconds, 45 * 60, "pause must not advance effective focus time or reminder threshold");
  assert.equal(await controller.claimStopwatchReminder(45, 90), null);
  await controller.pauseResume();
  await advance(10);
  assert.equal((await controller.claimStopwatchReminder(45, 90))?.kind, "stand");
  await controller.nextPhase();
  await advance(5);
  assert.equal(controller.seconds, 55 * 60, "break time must not increase stopwatch trace and reminders");
  assert.equal(await controller.claimStopwatchReminder(45, 90), null);
  await controller.nextPhase();
  assert.equal(controller.clock, "55:00", "returning from a break must preserve cumulative stopwatch time");
  await advance(35);
  assert.equal(controller.clock, "90:00");
  assert.equal((await controller.claimStopwatchReminder(45, 90))?.kind, "rest");
  assert.equal(await controller.claimStopwatchReminder(45, 90), null, "rest suppresses simultaneous stand notice");

  const restarted = new FocusController(new FocusStore(adapter), journal, () => now, () => "unused");
  await restarted.initialize();
  await restarted.recover("pause-gap");
  assert.equal(await restarted.claimStopwatchReminder(45, 90), null, "reload must retain acknowledged thresholds");
});

test("Focus restart requires recovery and can continue along the previous timer", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const first = new FocusController(new FocusStore(adapter), journal, () => now, () => "restart-focus");
  await first.initialize();
  await first.start("重启前番茄钟", { kind: "free" }, DEFAULT_FOCUS_PLAN);
  now += 90_000;
  await first.heartbeat();
  const lastHeartbeat = now;
  now += 60_000;

  const restarted = new FocusController(new FocusStore(adapter), journal, () => now, () => "unused");
  await restarted.initialize();
  assert.equal(restarted.active?.recoveryRequired, true);
  assert.equal(restarted.lifecycle, "recovering");
  assert.equal((await new FocusStore(adapter).active())?.lastHeartbeatAt, lastHeartbeat);
  assert.deepEqual(await new FocusStore(adapter).history(), []);

  await restarted.recover("count-gap");
  assert.equal(restarted.lifecycle, "running");
  assert.equal(restarted.active?.recoveryRequired, false);
  assert.equal(restarted.active?.lastHeartbeatAt, now);
  now += 30_000;
  const ended = await restarted.end(true);
  assert.equal(ended?.effectiveFocusSeconds, 180);
});

test("Focus recovery preserves a pre-existing pause and can end exactly at the last heartbeat", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const first = new FocusController(new FocusStore(adapter), journal, () => now, () => "paused-restart");
  await first.initialize();
  await first.start("暂停后重启", { kind: "free" }, DEFAULT_FOCUS_PLAN);
  now += 70_000; await first.heartbeat();
  await first.pauseResume();
  assert.equal(first.lifecycle, "paused");
  const lastHeartbeat = first.active!.lastHeartbeatAt;
  now += 60_000;

  const restarted = new FocusController(new FocusStore(adapter), journal, () => now, () => "unused");
  await restarted.initialize();
  assert.equal(restarted.lifecycle, "recovering");
  await restarted.recover("count-gap");
  assert.equal(restarted.lifecycle, "paused");
  await restarted.pauseResume();
  assert.equal(restarted.lifecycle, "running");

  const second = new FocusController(new FocusStore(adapter), journal, () => now, () => "unused-2");
  await second.initialize();
  assert.equal(second.lifecycle, "recovering");
  await second.recover("end-at-heartbeat");
  assert.equal(second.lifecycle, "idle");
  const history = await new FocusStore(adapter).history();
  assert.equal(history.length, 1);
  assert.equal(history[0].endedAt, now);
  assert.ok(history[0].effectiveFocusSeconds >= 70);
  assert.ok(lastHeartbeat <= history[0].endedAt!);
});

test("Pomodoro break completion enters awaiting and nextPhase resumes running", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "awaiting-focus");
  await controller.initialize();
  await controller.start("等待下一轮", { kind: "free" }, { ...DEFAULT_FOCUS_PLAN, mode: "pomodoro", focusMinutes: 1, shortBreakMinutes: 1, autoStartBreak: true, autoStartNextFocus: false });
  now += 60_000; await controller.heartbeat();
  assert.equal(controller.lifecycle, "running");
  assert.equal(controller.active?.phase?.kind, "short-break");
  now += 60_000; await controller.heartbeat();
  assert.equal(controller.lifecycle, "awaiting");
  assert.equal(controller.active?.phase, null);
  assert.equal(controller.clock, "", "awaiting between phases must not project a fake break clock");
  await controller.nextPhase();
  assert.equal(controller.lifecycle, "running");
  assert.equal(controller.active?.phase?.kind, "focus");
  await controller.end(true);
});

test("routine heartbeat ticks update the clock without persisting active.json every second", async () => {
  let now = 1_700_000_000_000;
  class CountingAdapter extends MemoryAdapter {
    writes = 0;
    override async write(path: string, value: string) { this.writes++; await super.write(path, value); }
  }
  const adapter = new CountingAdapter();
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "light-heartbeat");
  await controller.initialize();
  await controller.start("低开销番茄钟", { kind: "free" }, { ...DEFAULT_FOCUS_PLAN, mode: "pomodoro" });
  const baselineWrites = adapter.writes;
  for (let i = 0; i < 4; i++) { now += 1_000; await controller.heartbeat(); }
  assert.equal(adapter.writes, baselineWrites, "sub-5s ticks should stay in memory only");
  now += 1_000; await controller.heartbeat();
  assert.equal(adapter.writes, baselineWrites + 1, "5s checkpoint remains durable for recovery");
  assert.equal(controller.active?.lastHeartbeatAt, now);
});

test("Focus initialize accepts a legacy finishing checkpoint from 0.21.3 and clears it safely", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  const store = new FocusStore(adapter);
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => {} };
  const first = new FocusController(store, journal, () => now, () => "legacy-finishing");
  await first.initialize();
  await first.start("旧版结束检查点", { kind: "free" }, DEFAULT_FOCUS_PLAN);
  now += 70_000; await first.heartbeat();
  const persisted = (await store.active())!;
  persisted.session.effectiveFocusSeconds = 70;
  persisted.session.endedAt = now;
  persisted.session.status = "completed";
  persisted.phase = null;
  persisted.recoveryRequired = true;
  await store.saveActive(persisted);

  const restarted = new FocusController(store, journal, () => now, () => "unused");
  await restarted.initialize();
  assert.equal(restarted.lifecycle, "idle");
  assert.equal(await store.active(), null);
  assert.equal((await store.history()).length, 1);
});

test("Focus shorter than one minute is discarded and never enters history data", async () => {
  let now = 1_700_000_000_000;
  const adapter = new MemoryAdapter();
  let removals = 0;
  const journal = { project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }), remove: async () => { removals++; } };
  const controller = new FocusController(new FocusStore(adapter), journal, () => now, () => "short-focus");
  await controller.initialize();
  await controller.start("误触专注", { kind: "free" }, DEFAULT_FOCUS_PLAN);
  now += 59_000;
  const ended = await controller.end(true);
  assert.equal(ended?.status, "discarded");
  assert.equal(ended?.effectiveFocusSeconds, 59);
  assert.deepEqual(await new FocusStore(adapter).history(true), []);
  assert.equal(removals, 1);
});

test("Todo project relation and estimate round-trip without changing visible task text", () => {
  const parsed = parseTodoLine("- [ ] 整理大纲 <!-- sws-project-ref:project-1 --> <!-- sws-estimate-minutes:60 --> <!-- author: note -->")!;
  assert.equal(parsed.text, "整理大纲");
  assert.equal(parsed.linkedProjectId, "project-1");
  assert.equal(parsed.estimatedMinutes, 60);
  const line = serializeTodoLine(parsed);
  assert.match(line, /sws-project-ref:project-1/);
  assert.match(line, /sws-estimate-minutes:60/);
  assert.match(line, /author: note/);
});
