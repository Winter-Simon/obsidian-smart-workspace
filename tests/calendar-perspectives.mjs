import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const view = await runtime(['render/calendar-week-window', 'render/schedule-summary', 'notes/review-data', 'data/calendar-review']);

test('Month follows the visible days, not the first Thursday or the buffered weeks', () => {
  // 11 days of December and 24 of January, starting on Monday.
  const month = (top, height, previous) => view.calendarVisibleMonth('2026-12-14', top, height, 100, previous);
  assert.equal(month(100, 500, '2026-12'), '2027-01');
  assert.equal(month(0, 500, '2026-12'), '2026-12');
  assert.equal(month(0, 600, '2026-12'), '2027-01');
  // With 18 days to New Year, exactly 36 days are split 18/18.
  for (const last of ['2026-12', '2027-01']) assert.equal(month(0, 3600 / 7, last), last);
  assert.equal(month(6, 500, '2027-01'), '2026-12');
  assert.equal(month(8, 500, '2026-12'), '2027-01');
  assert.equal(view.calendarVisibleMonth('2024-02-26', 50, 100, 100, '2024-02'), '2024-03');
  assert.equal(view.calendarVisibleMonth('2024-02-26', 15, 75, 100, '2024-03'), '2024-02');
});


const reviewLayers = new Set(view.workspaceReviewLayers([...view.calendarReviewPresetLayers('complete')]));
const local = (day, time) => new Date(day + 'T' + time).toISOString();
const completed = (todoId, scheduledDate, completedAt, other = {}) => ({
  todoId, scheduledDate, completedAt, deleted: false, completed: true, title: 'Same title', important: false, projectId: null, ...other,
});
const ids = rows => rows.map(row => row.todoId).sort();
test('Review matches verified daily review by local completion day and ID, independent of the plan', () => {
  const a = '2026-12-31', b = '2027-01-01', c = '2027-01-02';
  const roots = [
    completed('year', a, local(b, '00:00:00'), { important: true, projectId: 'p' }),
    completed('early', c, local(b, '23:59:58'), { projectId: 'p' }),
    completed('inbox', null, local(b, '09:00:00')),
    completed('last', b, local(a, '23:59:59')),
    completed('missing', b, null), completed('invalid', b, 'bad'),
    completed('removed', b, local(b, '00:30:00'), { deleted: true }),
    completed('open', b, null, { completed: false }),
  ];
  let update;
  const daily = new view.ReviewIndex({
    visitRoots: fn => roots.forEach(fn),
    onVerifiedRoot: fn => { update = fn; return () => {}; },
  }, () => {});
  const check = () => {
    const days = view.calendarTaskIndex(roots, 'review');
    for (const date of [a,b,c]) {
      const rows = view.calendarReviewTasks(days.get(date) ?? [], reviewLayers);
      assert.deepEqual(ids(rows), daily.tasks(date).map(t => t.id).sort());
    }
    return days.get(b) ?? [];
  };
  const onNewYear = check();
  assert.deepEqual(ids(view.calendarReviewTasks(onNewYear, reviewLayers)), ['early','inbox','year']);
  for (const [filter, id] of [['important','year'],['completed','inbox'],['project','early'],['unfinished','open']])
    assert.deepEqual(ids(view.calendarReviewTasks(onNewYear, new Set([filter]))), [id]);
  assert.deepEqual(ids(view.calendarTaskIndex(roots,'schedule').get(b)), ['invalid','last','missing','open']);
  assert.equal(roots[2].scheduledDate, null);
  assert.equal(roots[0].scheduledDate, a);
  for (const patch of [{completed:false,completedAt:null}, {completed:true,completedAt:local(c,'01:00:00')}, {deleted:true}]) {
    Object.assign(roots[0], patch); update(roots[0]); check();
  }
  daily.dispose();
});

test('Day preview shows hidden strips first and uses total counts for the entire filtered day', () => {
  const mixed = [
    ...Array.from({length: 8}, (_, i) => ({kind:'todo',todo:{todoId:String(i),completed:i===7}})),
    {kind:'deadline',deadline:{id:'project'}},
  ];
  const summary = view.calendarHoverSummary(mixed,3);
  assert.deepEqual(summary.rows, mixed.slice(3,8));
  assert.equal(summary.remaining,1);
  assert.deepEqual([summary.open,summary.completed,summary.deadlines],[7,1,1]);
  assert.deepEqual(view.calendarHoverSummary(mixed,7).rows, mixed.slice(7));
  assert.deepEqual(view.calendarHoverSummary(mixed.slice(0,2),2).rows, mixed.slice(0,2));
});

test('Explicit today and month navigation reveal the chosen day and keep its month dominant', () => {
  for (const day of ['2026-12-27','2026-12-31','2027-01-01','2024-02-29','2021-02-01','2027-08-01']) {
    for (let rows=3; rows<=6; rows++) {
      const first = view.calendarRevealWeek(day, rows);
      assert.ok(first <= day && view.calendarWeekAt(first, rows) > day);
      assert.equal(view.calendarVisibleMonth(first,0,rows*126,126,''),day.slice(0,7));
    }
  }
});
