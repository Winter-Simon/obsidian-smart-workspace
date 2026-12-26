import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const { bindDeferredWidth, bindDeferredRatio, queueAutoScrollVelocity, dragScrollStep, queueDropPlan,
  queueInsertionIndex, TodoQueryIndex, newTodo } = await runtime([
  'render/deferred-width', 'render/queue-live-drag', 'todo/query-index', 'todo/model',
]);

// Manually tick the window to cover several pointer messages per paint and
// pointerup before a pending paint, independent of the test machine's speed.
function surface() {
  const view = new EventTarget();
  const frames = new Map(), attrs = new Map(), classes = new Set();
  let next = 0, capture;
  view.requestAnimationFrame = fn => { frames.set(++next, fn); return next; };
  view.cancelAnimationFrame = id => frames.delete(id);
  const handle = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: view }, isConnected: true,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
    setAttribute: (name, value) => attrs.set(name, value),
    setPointerCapture: id => { capture = id; },
    hasPointerCapture: id => capture === id,
    releasePointerCapture: () => { capture = undefined; },
  });
  const send = (type, x, extra = {}, target = handle) => target.dispatchEvent(Object.assign(
    new Event(type, { cancelable: true }), { button: 0, isPrimary: true, clientX: x, pointerId: 7 }, extra));
  const tick = () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(fn => fn());
  };
  return { handle, view, attrs, classes, send, tick, frames };
}

test('Inspector paints the latest width once per frame and commits the release coordinate once', () => {
  const { handle, send, tick, attrs, frames, classes } = surface();
  const writes = [], values = [];
  let reads = 0;
  bindDeferredWidth(handle, {
    right: true, bounds() { reads++; return { width: 340, min: 300, max: 530 }; },
    preview: n => values.push(n), commit: n => writes.push(n), restore: () => assert.fail(),
  });
  send('pointerdown', 500);
  send('pointermove', 476);
  send('pointermove', 460);
  send('pointermove', 360, { pointerId: 8 });
  assert.equal(frames.size, 1);
  tick();
  send('focus');
  assert.equal(attrs.get('aria-valuenow'), '380');
  send('pointermove', 110);
  tick();
  send('pointermove', 430);
  send('pointerup', 419);
  tick();
  assert.deepEqual(values, [380, 530]);
  assert.deepEqual(writes, [421]);
  assert.equal(reads, 1);
  assert.equal(attrs.get('aria-valuenow'), '421');
  assert.equal(classes.size, 0);
});

test('Interrupted resizes restore the displayed width and leave no pending paint or write', () => {
  for (const reason of ['pointercancel', 'lostpointercapture', 'Escape', 'blur', 'resize', 'dispose', 'detached', 'unchanged']) {
    const { handle, view, attrs, classes, send, tick, frames } = surface();
    let value = 375, restores = 0;
    const cancel = bindDeferredWidth(handle, {
      bounds: () => ({ width: 375, min: 300, max: 530 }),
      preview: n => { value = n; }, commit: () => assert.fail(reason),
      restore: () => { value = 375; restores++; },
    });
    send('pointerdown', 100);
    send('pointermove', 120);
    tick();
    assert.equal(value, 395);
    send('pointermove', 170);
    if (reason === 'dispose') cancel();
    else if (reason === 'unchanged') send('pointerup', 100);
    else if (reason === 'detached') { handle.isConnected = false; tick(); }
    else if (reason === 'Escape') send('keydown', 0, { key: reason }, view);
    else if (['blur', 'resize'].includes(reason)) send(reason, 0, {}, view);
    else send(reason, 0);
    send('pointerup', 180);
    tick();
    assert.equal(value, 375, reason);
    assert.equal(restores, 1);
    assert.equal(attrs.get('aria-valuenow'), '375');
    assert.equal(frames.size + classes.size, 0);
  }
});

test('Percentage splits share the same bounds for keyboard, pointer and accessibility values', () => {
  const { handle, attrs, send, tick } = surface();
  const writes = [], paint = new Map();
  let ratio = .4;
  bindDeferredRatio(handle, { clientWidth: 1000, style: { setProperty: (k, v) => paint.set(k, v) } },
    () => ({ ratio, lo: .3, hi: .7 }), next => { ratio = next; writes.push(next); });
  send('keydown', 0, { key: 'ArrowRight' });
  assert.equal(attrs.get('aria-valuenow'), '42');
  send('pointerdown', 420);
  send('pointermove', 580);
  tick();
  assert.ok(Math.abs(parseFloat(paint.get('--smart-split')) - 58) < .001);
  send('pointerup', 870);
  send('keydown', 0, { key: 'Home' });
  handle.inert = true;
  send('keydown', 0, { key: 'End' });
  assert.deepEqual(writes, [.42, .7, .3]);
  assert.equal(attrs.get('aria-valuemin'), '30');
  assert.equal(attrs.get('aria-valuemax'), '70');
});

test('Card auto-scroll travels at the same speed at 60, 90, 120 and 144 Hz without a catch-up jump', () => {
  const speed = queueAutoScrollVelocity(472, 0, 500);
  assert.equal(speed, 9);
  for (const hz of [60, 90, 120, 144]) {
    const step = dragScrollStep(speed, 1000 / hz);
    assert.ok(Math.abs(step * hz - 540) < .001);
    assert.equal(dragScrollStep(-speed, 1000 / hz), -step);
  }
  assert.equal(dragScrollStep(speed, 250), dragScrollStep(speed, 32));
  assert.equal(dragScrollStep(speed, -1), 0);
  assert.equal(queueAutoScrollVelocity(200, 0, 500), 0);
});

test('Every drag destination persists the previewed order, including a move to the last row', () => {
  const rows = ['a', 'b', 'c', 'd'];
  const centers = [18, 59, 130, 203];
  for (const from of rows.keys()) for (const to of rows.keys()) {
    const slot = queueInsertionIndex(centers[to], centers, from);
    const plan = queueDropPlan(rows, from, slot);
    if (from === to) { assert.equal(plan, null); continue; }
    const preview = rows.slice();
    preview.splice(to, 0, ...preview.splice(from, 1));
    const saved = rows.filter(id => id !== rows[from]);
    saved.splice(saved.indexOf(plan.target) + Number(plan.placement === 'after'), 0, rows[from]);
    assert.deepEqual(saved, preview);
  }
});

test('Today counts completed roots separately from weighted quantity and child progress', () => {
  const date = '2026-12-26';
  let index = new TodoQueryIndex();
  const add = (todoId, patch) => {
    const task = newTodo({ todoId, title: todoId, scheduledDate: date, ...patch });
    index = index.withChange(null, task, []);
    return task;
  };
  assert.deepEqual(index.summarize({ date }), { counted: 0, completed: 0, totalWeight: 0, completedWeight: 0, progress: 0 });
  for (let i = 0; i < 7; i++) add('root-' + i, { completed: i < 3 });
  const half = add('half', { quantity: { current: 1, total: 2, unit: 'pages' } });
  add('other-day', { scheduledDate: '2026-12-27', completed: true });
  const today = index.summarize({ date });
  assert.deepEqual([today.completed, today.counted, Math.round(today.progress * 100)], [3, 8, 44]);
  const whole = newTodo({ ...half, quantity: { ...half.quantity, current: 2 } });
  index = index.withChange(half, whole, []);
  assert.equal(index.summarize({ date }).completed, 4);
  const child = (todoId, weight, completed) => ({
    todoId, title: todoId, weight, completed, completedAt: null, quantity: null, children: [],
  });
  add('family', { projectId: 'album', weight: 2, children: [child('cover', 1, true), child('copy', 3, false)] });
  assert.deepEqual(index.summarize({ date, projectId: 'album' }),
    { counted: 1, completed: 0, totalWeight: 2, completedWeight: .5, progress: .25 });
  assert.equal(index.summarize({ date }).progress, .45);
});
