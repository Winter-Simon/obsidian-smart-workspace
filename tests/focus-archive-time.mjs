import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const api = await runtime([
  'focus/statistics', 'focus/time-projection', 'focus/report', 'focus/presentation', 'focus/workspace-bridge',
  'render/v1-insights', 'todo/project-focus-metric', 'data/project-focus-time', 'utils/date',
]);
const date = '2026-12-29';
const at = new Date(2026, 11, 29, 15, 18, 2).getTime();
// The original two-device sample carried an exact total, without a plan or any phase entries.
const sample = {
  schemaVersion: 1, id: 'qafocus001', status: 'completed', startedAt: at, endedAt: at + 300_000,
  segments: [], effectiveFocusSeconds: 300, subject: '阅读专注（修订）',
  source: { kind: 'todo', projectId: 'P', todoId: 'qa-a' },
};

async function bridgeFor(t, sessions) {
  const bridge = new api.FocusWorkspaceBridge({
    controller: { lifecycle: 'idle', active: null, clock: '', seconds: 0 },
    subscribe: () => () => {},
    history: async () => sessions,
  });
  t.after(() => bridge.dispose());
  await bridge.initialize();
  return bridge;
}

test('the five-minute portable sample agrees in project, day, timeline and range views without changing history', async t => {
  const bridge = await bridgeFor(t, [sample, sample]);
  const bounds = { start: date, end: date };
  assert.equal(bridge.confirmedProjectFocusSeconds('P'), 300);
  const history = bridge.confirmedHistory(bounds);
  assert.deepEqual(history.sessions, [sample]);
  const index = api.indexStatisticsFocus(history.sessions, bounds);
  assert.equal(index.valueAt(date), 300);
  assert.equal(index.recordsByDay.get(date).length, 1);
  assert.equal(api.todayFocusSeconds(history, new Date(at)), 300);
  assert.equal(api.focusTimeline(history.sessions, date)[0].seconds, 300);
  assert.equal(api.taskFocusTimeline(history.sessions, new Date(at)).blocks.length, 1);
  const range = api.buildFocusRangeSummary([sample, sample], date, date, true);
  assert.equal(range.effectiveSeconds, 300);
  assert.equal(range.sessionCount, 1);
  assert.equal(range.pomodoroRounds, 0);
  assert.equal(range.sources[0].effectiveSeconds, 300);
  assert.equal(api.buildFocusStatisticsSummary([sample], date).today.effectiveSeconds, 300);
  assert.deepEqual(await bridge.readHistory(), [sample, sample]);
  assert.deepEqual(sample.segments, []);
  assert.equal('plan' in sample, false);
});

test('missing plans never imply a completed pomodoro and derived intervals are not recorded rounds', () => {
  const pomodoro = { ...sample, plan: { mode: 'pomodoro' } };
  for (const session of [sample, pomodoro]) {
    assert.equal(api.completedFocusRounds(session), 0);
    assert.equal(api.buildFocusRangeSummary([session], date, date).pomodoroRounds, 0);
  }
  const completed = { ...pomodoro, segments: [
    { kind: 'focus', startedAt: at, endedAt: at + 300_000, pauses: [], actualSeconds: 300, plannedSeconds: 300 },
  ] };
  assert.equal(api.completedFocusRounds(completed), 1);
  assert.equal(api.buildFocusRangeSummary([completed], date, date).pomodoroRounds, 1);
});

test('an exact span crossing local midnight contributes only its overlap, even on an exclusive boundary', async t => {
  const midnight = new Date(2026, 11, 30).getTime();
  const cross = { ...sample, startedAt: midnight - 90_000, endedAt: midnight + 210_000 };
  const endsAt = { ...sample, id: 'endsAt', startedAt: midnight - 300_000, endedAt: midnight };
  const bridge = await bridgeFor(t, [cross, endsAt]);
  const tomorrow = '2026-12-30';
  const day = bridge.confirmedHistory({ start: tomorrow, end: tomorrow });
  assert.deepEqual(day.sessions.map(s => s.id), [cross.id]);
  assert.equal(api.todayFocusSeconds(day, new Date(midnight)), 210);
  assert.equal(api.focusEffectiveSecondsForDate(cross, date), 90);
  assert.equal(api.focusEffectiveSecondsForDate(cross, tomorrow), 210);
  assert.deepEqual(bridge.confirmedHistory({ start: '2026-12-31', end: '2026-12-31' }).sessions, []);
});

test('unknown, contradictory and unconfirmed intervals never generate time or overwrite recorded pauses', async t => {
  const invalid = [
    { endedAt: null }, { startedAt: NaN }, { endedAt: at }, { endedAt: at - 10 },
    { endedAt: at + 300_001 }, { effectiveFocusSeconds: 100 }, { effectiveFocusSeconds: Infinity },
    { breakSeconds: 60 }, { pausedSeconds: 3 }, { pauseCount: 1 },
    { interruptions: [{ start: at, end: at + 1000, reason: 'unknown' }] },
    { status: 'active' }, { status: 'discarded' },
    { segments: [{ kind: 'short-break', startedAt: at, endedAt: at + 300_000, pauses: [] }] },
  ].map((patch, id) => ({ ...sample, ...patch, id: String(id) }));
  const bridge = await bridgeFor(t, invalid);
  assert.deepEqual(bridge.confirmedHistory({ start: date, end: date }).sessions, []);
  assert.equal(api.buildFocusDailySummary(invalid, date, date).days.size, 0);
  assert.equal(api.taskFocusTimeline(invalid, new Date(at)), null);
  const archived = { ...sample, segments: [
    { kind: 'focus', startedAt: at, endedAt: at + 300_000, pauses: [{ start: at, end: at + 40_000 }] },
  ] };
  assert.equal(api.focusEffectiveSecondsForDate(archived, date), 260);
  assert.equal(api.todayFocusSeconds({status: 'ready', sessions: [archived]}, new Date(at)), 260);
});

test('linked project time still requires a binding and merges overlapping device intervals', () => {
  const start = Date.UTC(2026, 11, 29, 4);
  const span = { ...sample, startedAt: start, endedAt: start + 300_000, source: { ...sample.source, metricId: 'duration' } };
  const overlap = { ...span, id: 'second', startedAt: start + 60_000, endedAt: start + 360_000 };
  const metric = { metricId: 'duration', owner: {kind: 'project', projectId: 'P'}, sourceMode: 'focus',
    measurement: 'duration', unitCode: 's', workspaceTimeZone: 'Asia/Shanghai', ruleRevision: 1 };
  assert.deepEqual(api.focusMetricObservations(metric, [sample]), []);
  assert.deepEqual(api.focusMetricObservations(metric, [{ ...span, source: { ...span.source, projectId: 'other' } }]), []);
  assert.equal(api.projectFocusSeconds([span, overlap], 'P'), 360);
  assert.deepEqual(api.focusMetricObservations(metric, [span, overlap]).map(r => r.value), [360]);
  const legacy = { id: 'duration', unit: 'min', focusAutoTrack: true, dataKind: 'record', aggregate: 'sum',
    window: {kind: 'all-history'}, comparator: '>=', sustain: 1 };
  assert.deepEqual(api.linkedFocusMetricRecords('P', [legacy], [span, overlap]).map(r => r.value), [6]);
});

test('newly received focus history replaces a populated view cache without resetting the engine', async t => {
  let sessions = [sample];
  const bridge = new api.FocusWorkspaceBridge({
    controller: { lifecycle: 'idle', active: null, clock: '', seconds: 0 },
    subscribe: () => () => {}, history: async () => sessions,
  });
  t.after(() => bridge.dispose());
  await bridge.initialize();
  assert.equal(bridge.confirmedProjectFocusSeconds('P'), 300);
  sessions = [];
  await bridge.initialize(true);
  // Existing views use null to distinguish a project with no history.
  assert.equal(bridge.confirmedProjectFocusSeconds('P'), null);
  assert.deepEqual(await bridge.readHistory(), []);
});
