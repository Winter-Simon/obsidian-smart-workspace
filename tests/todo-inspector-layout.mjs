import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const { todoInspectorLayout } = await runtime(['render/todo-inspector-layout']);

test('A compact task list still fits beside a 300px inspector with both Obsidian docks open', () => {
  for (const width of [624, 640, 704, 727.5, 728]) {
    const { narrow, maxWidth } = todoInspectorLayout(width, false);
    assert.equal(narrow, false);
    assert.equal(maxWidth, 300);
    assert.ok(width - 24 - maxWidth >= 300);
  }
  for (const width of [480, 623.75]) assert.equal(todoInspectorLayout(width, false).narrow, true);
});

test('Wider task surfaces restore the full list and the preferred inspector width', () => {
  const sizes = [1024, 784.5, 704, 480, 704, 784.5, 1024].map(width => todoInspectorLayout(width, false));
  const widths = preferred => sizes.map(size => size.narrow ? null : Math.min(preferred, size.maxWidth));
  assert.deepEqual(widths(400), [400, 356, 300, null, 300, 356, 400]);
  assert.deepEqual(widths(320), [320, 320, 300, null, 300, 320, 320]);
  assert.equal(sizes[0].maxWidth, 530);
});

test('Calendar keeps its own day pane breakpoint and width range', () => {
  for (const [width, maxWidth] of [[255, 300], [324, 300], [480, 456], [553.5, 529], [554, 530]]) {
    assert.deepEqual(todoInspectorLayout(width, true), { narrow: true, maxWidth });
  }
  for (const width of [624, 704, 819.5, 820, 1024]) {
    assert.deepEqual(todoInspectorLayout(width, true), { narrow: width < 820, maxWidth: 530 });
  }
});
