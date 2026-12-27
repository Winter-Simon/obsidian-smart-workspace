import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { plannerVisibleDays, plannerStripStart } = await runtime(['render/planner-layout']);

test('Planner fits whole days to the measured viewport and honors preferred widths', () => {
  assert.deepEqual([0, 220, 451.9, 452, 1018, 1278, 1630, 2600].map(w => plannerVisibleDays(w)),
    [1, 1, 1, 2, 4, 5, 7, 7]);
  assert.equal(plannerVisibleDays(1018, 300), 3);
  assert.equal(plannerVisibleDays(1018, 200), 5);
});

test('Planner keeps the strip steady until an edge is crossed, including on reversal', () => {
  let start = 0;
  const starts = [0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0]
    .map(first => start = plannerStripStart(first, 4, start));
  assert.deepEqual(starts, [0, 0, 0, 0, 1, 2, 3, 3, 3, 3, 2, 1, 0]);
  assert.equal(plannerStripStart(30, 4, 0), 30);
  assert.equal(plannerStripStart(12, 4, 30), 12);
});

test('Planner keeps every visible date selectable across resizes and remote jumps', () => {
  let start = 0;
  for (const first of [0, 3, 4, 12, 29, 31, 36, 8, 0]) {
    for (const n of [1, 2, 4, 5, 7, 4, 1]) {
      start = plannerStripStart(first, n, start);
      assert.ok(start >= 0 && start <= first && first + n <= start + 7);
    }
  }
});
