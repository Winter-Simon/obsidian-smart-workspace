import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { plannerVisibleDays, plannerRange } = await runtime(['render/planner-layout']);

test('Planner fits whole days to the measured viewport and honors preferred widths', () => {
  assert.deepEqual([0, 220, 451.9, 452, 1018, 1278, 1630, 2600].map(w => plannerVisibleDays(w)),
    [1, 1, 1, 2, 4, 5, 7, 7]);
  assert.equal(plannerVisibleDays(1018, 300), 3);
  assert.equal(plannerVisibleDays(1018, 200), 5);
});
test('Planner header follows visible columns when folding and resizing the queue', () => {
  assert.deepEqual([280, 790, 1018, 790].map(width =>
    plannerRange('2026-12-30', plannerVisibleDays(width)).label),
    ['12/30', '12/30 — 01/01', '12/30 — 01/02', '12/30 — 01/01']);
  assert.equal(plannerRange('2026-12-30', 4).title, '2026-12-30 — 2027-01-02');
});

test('Planner range handles one day, leap days and a full seven-day viewport', () => {
  assert.deepEqual(plannerRange('2028-02-29', 1), { label: '02/29', title: '2028-02-29' });
  assert.equal(plannerRange('2028-02-28', 2).label, '02/28 — 02/29');
  assert.equal(plannerRange('2028-02-28', 7).label, '02/28 — 03/05');
});
