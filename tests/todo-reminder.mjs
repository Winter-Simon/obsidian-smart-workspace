import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const { initialTodoReminder, isFutureTodoReminder, defaultQuickCaptureTodoReminder } =
  await runtime(['data/todo-reminder']);

test('New reminders take the local event day, including across months and years', () => {
  const now = new Date(2026, 11, 26, 16, 24);
  for (const date of ['2026-12-26', '2026-12-27', '2027-01-01', '2028-02-29']) {
    assert.deepEqual(initialTodoReminder(now, date), { date, time: '17:00' });
  }
});

test('An explicit future reminder survives reopening even when it precedes the event', () => {
  const now = new Date(2026, 11, 26, 16, 24);
  assert.deepEqual(initialTodoReminder(now, '2027-01-01', '2026-12-30 08:15'),
    { date: '2026-12-30', time: '08:15' });
  assert.deepEqual(initialTodoReminder(now, null, '2027-01-02 10:35'),
    { date: '2027-01-02', time: '10:35' });
  for (const stale of ['2026-12-26 16:24', '2026-12-24 15:00', '2027-02-29 09:30']) {
    assert.deepEqual(initialTodoReminder(now, '2027-01-01', stale), { date: '2027-01-01', time: '17:00' });
  }
});

test('A past or missing event date never produces an expired reminder', () => {
  const now = new Date(2026, 11, 26, 16, 0);
  for (const date of [null, '2026-12-23', '2027-02-29']) {
    assert.deepEqual(initialTodoReminder(now, date), { date: '2026-12-26', time: '17:00' });
  }
  assert.equal(isFutureTodoReminder('2026-12-26 16:00', now), false);
  assert.equal(isFutureTodoReminder('2026-12-26 16:01', now), true);
});

test('Midnight rollover keeps later event days and the independent quick capture delay', () => {
  const now = new Date(2026, 11, 31, 23, 40);
  for (const date of [null, '2026-12-31', '2027-01-01']) {
    assert.deepEqual(initialTodoReminder(now, date), { date: '2027-01-01', time: '00:00' });
  }
  assert.deepEqual(initialTodoReminder(now, '2027-01-05'), { date: '2027-01-05', time: '00:00' });
  assert.deepEqual(defaultQuickCaptureTodoReminder(now), { date: '2027-01-01', time: '00:10' });
});
