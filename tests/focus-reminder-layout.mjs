import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/focus/timer-window-size.ts'],
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { focusReminderBounds } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

test('A narrow stopwatch makes room for English actions and the whole measured reminder', () => {
  const timer = { width: 220, height: 48 };
  const short = focusReminderBounds(timer, 'en', 104.2);
  const long = focusReminderBounds(timer, 'en', 163.6);
  assert.ok(short.width >= 300 && long.width === short.width);
  assert.ok(short.height >= 153 && long.height >= 212 && long.height > short.height);
  assert.deepEqual(timer, { width: 220, height: 48 });
});

test('A wide timer keeps its width and a missing renderer measurement has a safe fallback', () => {
  const wide = { width: 380, height: 168 };
  assert.equal(focusReminderBounds(wide, 'zh-CN', 130).width, 380);
  for (const value of [undefined, NaN, 0, -1, Infinity]) {
    const size = focusReminderBounds(wide, 'en', value);
    assert.ok(Number.isFinite(size.height) && size.height >= wide.height + 120);
  }
});
