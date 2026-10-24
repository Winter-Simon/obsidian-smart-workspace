import { focusVisualState, completedFocusRounds } from "../src/focus/presentation.ts";
import { visibleWorkspaceLevel } from "../src/data/navigation.ts";
import { focusTimeline, projectFocusReport } from "../src/focus/report.ts";
import { calculateProjectOverallProgress, parseProjectTodoMarkdown } from "../src/data/project-progress.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { FocusController } from "../src/focus/controller.ts";
import { FocusStore } from "../src/focus/store.ts";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";
import { executionTotals, matchesFocusMainline } from "../src/focus/execution.ts";
import { focusPlanSummary } from "../src/focus/launch-model.ts";
import { formatDate } from "../src/utils/date.ts";

class Adapter {
  files = new Map<string, string>();
  folders = new Set<string>();
  async exists(p: string) { return this.files.has(p) || this.folders.has(p); }
  async read(p: string) { return this.files.get(p)!; }
  async write(p: string, v: string) { this.files.set(p, v); }
  async mkdir(p: string) { this.folders.add(p); }
  async list(p: string) { return { files: [...this.files.keys()].filter(f => f.startsWith(p + "/")), folders: [] }; }
}
async function fixture(autoStartBreak = false) {
  let now = new Date(2026, 8, 27, 10).getTime();
  const adapter = new Adapter();
  const store = new FocusStore(adapter);
  const journal = { project: async (s: any) => ({ startLogged: true, endLogged: s.endedAt !== null }), remove: async () => {} };
  const controller = new FocusController(store, journal, () => now, () => "round-session");
  await controller.initialize();
  await controller.start("推导", { kind: "project", projectId: "p" }, { ...DEFAULT_FOCUS_PLAN, mode: "pomodoro", focusMinutes: 1, shortBreakMinutes: 1, autoStartBreak });
  return { controller, store, journal, advance: async (ms: number) => { now += ms; await controller.heartbeat(); }, now: () => now };
}

test("Slice A: current preset retains all mode parameters and Free Focus never matches a mainline", async () => {
  assert.match(focusPlanSummary({ ...DEFAULT_FOCUS_PLAN, mode: "pomodoro", focusMinutes: 50 }), /^轮次 · 50 \/ 5/);
  assert.match(focusPlanSummary({ ...DEFAULT_FOCUS_PLAN, mode: "stopwatch" }), /正向/);
  const f = await fixture();
  const session = f.controller.active!.session;
  assert.equal(matchesFocusMainline(session, { projectId: "p" }), true);
  assert.equal(matchesFocusMainline({ ...session, source: { kind: "free", projectId: "p" } }, { projectId: "p" }), false);
  assert.equal(matchesFocusMainline({ ...session, source: { kind: "todo", todoId: "other", projectId: "p" } }, { todoId: "selected", projectId: "p" }), false);
  await f.advance(30_000);
  const active = f.controller.active!;
  const before = structuredClone(active);
  const totals = executionTotals([], active, formatDate(new Date(f.now())), { projectId: "p" }, f.now());
  assert.equal(totals.today.effectiveSeconds, 30);
  assert.equal(totals.mainline.effectiveSeconds, 30);
  assert.equal(totals.today.pomodoroRounds, 0);
  assert.deepEqual(active, before);
});

test("Slice B: every completed round emits once, wait is not work, break and continue are durable", async () => {
  const f = await fixture();
  const events: string[] = [];
  f.controller.subscribe(e => events.push(e));
  await f.advance(60_000);
  const first = f.controller.active!.session.segments[0]!;
  assert.equal(f.controller.lifecycle, "awaiting");
  assert.equal(first.actualSeconds, 60);
  assert.equal(events.filter(e => e === "round-complete").length, 1);
  assert.equal(events.includes("focus-target"), false);
  await f.advance(30_000);
  assert.equal(f.controller.seconds, 60);
  assert.equal(await f.controller.checkpoint("round-session", first.endedAt, "break", "得到第一式"), true);
  assert.equal(f.controller.active?.phase?.kind, "short-break");
  await f.advance(60_000);
  assert.equal(f.controller.lifecycle, "awaiting");
  await f.controller.nextPhase();
  await f.advance(60_000);
  const second = f.controller.active!.session.segments.filter(s => s.kind === "focus").at(-1)!;
  assert.equal(events.filter(e => e === "round-complete").length, 2);
  assert.equal(await f.controller.checkpoint("round-session", first.endedAt, "continue"), false);
  assert.equal(await f.controller.checkpoint("round-session", second.endedAt, "continue", "得到第二式"), true);
  assert.equal(f.controller.active?.phase?.kind, "focus");
  const ended = await f.controller.end(true, "下一步验证");
  assert.match(ended!.note, /第 1 轮 · 得到第一式/);
  assert.match(ended!.note, /第 2 轮 · 得到第二式/);
  assert.match(ended!.note, /下一步验证/);
  assert.equal(ended!.effectiveFocusSeconds, 120);
});

test("Slice B: auto break is not restarted, note retry is idempotent, recovery keeps output", async () => {
  const f = await fixture(true);
  await f.advance(60_000);
  const boundary = f.controller.active!.session.segments[0]!.endedAt;
  const started = f.controller.active!.phase!.startedAt;
  await f.advance(10_000);
  await f.controller.checkpoint("round-session", boundary, "break", "轮次产出");
  await f.controller.checkpoint("round-session", boundary, "note", "轮次产出");
  assert.equal(f.controller.active!.phase!.startedAt, started);
  assert.equal(f.controller.active!.session.note.split("轮次产出").length, 2);
  const recovered = new FocusController(f.store, f.journal, f.now);
  await recovered.initialize();
  await recovered.recover("pause-gap");
  assert.match(recovered.active!.session.note, /轮次产出/);
});

test("Slice B: paused time is excluded and midnight totals use canonical interval splitting", async () => {
  const f = await fixture();
  await f.advance(20_000);
  await f.controller.pauseResume();
  await f.advance(30_000);
  await f.controller.pauseResume();
  await f.advance(40_000);
  assert.equal(f.controller.active!.session.segments[0]!.actualSeconds, 60);
  const active = f.controller.active!;
  const original = active.session.segments[0]!;
  const boundary = new Date(2026, 8, 27).getTime();
  const segment = { ...original, startedAt: boundary - 30_000, endedAt: boundary + 30_000, pauses: [], actualSeconds: 60 };
  const completed = { ...active.session, status: "completed" as const, segments: [segment], endedAt: segment.endedAt };
  assert.equal(executionTotals([completed], null, "2026-09-27", null).today.effectiveSeconds, 30);
});

test("Slice C/D: reports use committed attributed facts and do not mutate Project outcomes", async () => {
  const f = await fixture();
  await f.advance(60_000);
  const boundary = f.controller.active!.session.segments[0]!.endedAt;
  await f.controller.checkpoint("round-session", boundary, "end", "完成推导");
  const history = await f.store.history();
  const other = { ...history[0]!, id: "other", source: { kind: "free" as const } };
  const incomplete = { ...history[0]!, id: "active", status: "active" as const };
  const sessions = [...history, other, incomplete];
  const before = structuredClone(sessions);
  const report = projectFocusReport(sessions, "p", "2026-09-27");
  assert.equal(report.summary.week.effectiveSeconds, 60);
  assert.equal(report.recent.length, 1);
  assert.match(report.recent[0]!.session.note, /完成推导/);
  assert.equal(projectFocusReport(sessions, "", "2026-09-27").recent.length, 0);
  assert.equal(focusTimeline(sessions, "2026-09-27").length, 2);
  assert.equal(focusTimeline(sessions, "2026-09-28").length, 0);
  assert.deepEqual(sessions, before);
  const outcome = calculateProjectOverallProgress([], parseProjectTodoMarkdown("- [ ] 待完成成果"));
  assert.equal(outcome.value, 0);
  assert.equal(outcome.completionEligible, false);
});

test("Slice B: end is atomic, stale checkpoint cannot end a newly started session", async () => {
  const f = await fixture();
  await f.advance(60_000);
  const endedAt = f.controller.active!.session.segments[0]!.endedAt;
  assert.equal(await f.controller.checkpoint("wrong-id", endedAt, "end", "错轮"), false);
  assert.equal(f.controller.lifecycle, "awaiting");
  await f.controller.checkpoint("round-session", endedAt, "end", "第一行\n第二行", { todoCompletedAtEnd: true });
  assert.equal(f.controller.lifecycle, "idle");
  const history = await f.store.history();
  assert.equal(history[0]!.source.todoCompletedAtEnd, true);
  assert.equal(history[0]!.note, "第 1 轮 · 第一行 · 第二行");
});


test("completion projection separates target, committed round, break and recovery", async () => {
  const f = await fixture();
  assert.equal(focusVisualState(f.controller.active).kind, "running");
  await f.advance(60_000);
  assert.equal(focusVisualState(f.controller.active).kind, "round-completed");
  assert.equal(focusVisualState(f.controller.active).completedSeconds, 60);
  assert.equal(completedFocusRounds(f.controller.active!.session), 1);
  const round = f.controller.active!.session.segments.at(-1)!;
  await f.controller.checkpoint(f.controller.active!.session.id, round.endedAt, "break");
  assert.equal(focusVisualState(f.controller.active).kind, "break");
  await f.controller.pauseResume();
  assert.equal(focusVisualState(f.controller.active).kind, "paused");
  const state = structuredClone(f.controller.active!);
  state.recoveryRequired = true;
  assert.equal(focusVisualState(state).kind, "recovering");
  state.recoveryRequired = false;
  state.session.plan.mode = "classic";
  state.phase!.kind = "focus";
  state.phase!.pausedAt = null;
  state.phase!.notified = true;
  assert.equal(focusVisualState(state).kind, "target-reached");
  assert.equal(focusVisualState(state).roundCompleted, false);
  assert.equal(focusVisualState(state).icon, "timer");
});

test("retired Collection navigation always degrades to Today even with old enabled settings", () => {
  for (const enabled of [false, undefined, true]) {
    assert.equal(visibleWorkspaceLevel("collection", enabled), "dispatch");
    for (const route of ["dispatch", "projects", "calendar", "statistics", "dossiers"]) assert.equal(visibleWorkspaceLevel(route, enabled), route);
  }
  assert.equal(visibleWorkspaceLevel(visibleWorkspaceLevel("collection", true), false), "dispatch");
});
