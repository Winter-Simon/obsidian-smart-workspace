import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const { TodoStore, TodoCommandService, TodoQuery, assertState, decodeTodoBase } = await runtime([
  'todo/store',
  'todo/transactions',
  'todo/checkpoint',
]);

function memory(base) {
  let lines = Object.freeze([]);
  const log = {
    readCheckpoint: () => base?.raw,
    readHistory: () => base?.history,
    readAll: async () => lines,
    appendAndRead: async (_, line) => (lines = Object.freeze([...lines, line])),
  };
  const store = new TodoStore(log);
  return { store, svc: new TodoCommandService(store, 'desktop'), q: new TodoQuery(store) };
}
const iso = n => new Date(Date.UTC(2010, 0, n, 12)).toISOString();

test('changing one root on a verified base never iterates unrelated Todo, writer and query tables', async () => {
  const seed = memory();
  for (let i = 0; i < 55; i++) {
    await seed.svc.create('new' + i, { todoId: 'i' + i, title: 'read', scheduledDate: iso(i).slice(0, 10) });
    if (i % 2 === 0) await seed.svc.setCompleted('done' + i, 'i' + i, true, iso(i));
  }
  const m = memory(seed.store.portableCheckpoint('2026-01-01'));
  await m.store.refresh();
  const before = m.store.state;
  const index = m.store.index;
  const originals = [
    before.todos,
    before.orders,
    before.ownership,
    before.heads,
    before.writes,
    before.deletedChildren,
    index.roots,
    index.nodes,
    index.dates,
    index.projects,
    index.progress,
    index.review,
  ];
  const calls = [];
  const cleanup = [];
  for (const [i, table] of originals.entries())
    for (const key of [Symbol.iterator, 'keys', 'values', 'entries', 'forEach']) {
      const fn = table[key];
      table[key] = function (...args) {
        calls.push([i, String(key)]);
        return fn.apply(this, args);
      };
      cleanup.push(() => delete table[key]);
    }
  try {
    await m.svc.patch('title', 'i1', { title: 'changed' }, m.store.revision('i1'));
    await m.svc.cancelCompletion('reopen', 'i0', iso(60));
    await m.svc.setCompleted('close', 'i1', true, iso(61));
    await m.svc.create('more', { todoId: 'new', title: 'new', scheduledDate: '2024-03-12' });
    assert.equal(m.q.get('i1').completed, true);
    assert.equal(m.q.get('i0').completed, false);
    assert.equal(m.q.read({ reviewDate: iso(61).slice(0, 10) }).length, 1);
    assert.deepEqual(calls, []);
  } finally {
    for (const f of cleanup) f();
  }
  assert.equal(before.todos.get('i1').title, 'read');
  assert.equal(before.todos.get('i0').completed, true);
  assert.equal(before.todos.has('new'), false);
  assertState(m.store.state);
  const peer = memory(m.store.portableCheckpoint('2026-01-01'));
  await peer.store.refresh();
  assert.deepEqual(peer.store.snapshot(), m.store.snapshot());
});

test('long incremental edits preserve global insertion order, child identities, and full checkpoint evidence', async () => {
  const m = memory();
  await m.svc.create('root', { todoId: 'a', title: 'a' });
  await m.svc.addChild('sub', 'a', 'a', { todoId: 'child', title: 'Child' }, iso(1));
  await m.svc.create('other', { todoId: 'b', title: 'b' });
  const restored = memory(m.store.portableCheckpoint('2026-03-01'));
  await restored.store.refresh();
  for (let i = 1; i <= 600; i++) {
    await restored.svc.create('p' + i, { todoId: 'p' + i, title: 'task ' + i, scheduledDate: iso(i).slice(0, 10) });
    if (i % 75 === 0) await restored.svc.patch('b' + i, 'b', { description: String(i) });
  }
  await assert.rejects(restored.svc.create('reuse', { todoId: 'child', title: 'colliding id' }));
  await restored.svc.setCompleted('c', 'a', true, iso(10));
  await restored.svc.remove('del', 'p3');
  await restored.svc.restore('restore', 'p3', restored.store.revision('p3'));
  const result = restored.store.portableCheckpoint('2026-03-01');
  const cold = memory(result);
  await cold.store.refresh();
  assert.deepEqual(cold.store.snapshot(), restored.store.snapshot());
  assert.deepEqual(
    cold.store
      .snapshot()
      .slice(0, 5)
      .map(t => t.todoId),
    ['a', 'b', 'p1', 'p2', 'p3']
  );
  const one = decodeTodoBase(restored.store.checkpoint()).state;
  const two = decodeTodoBase(cold.store.checkpoint()).state;
  for (const k of ['todos', 'ownership', 'orders', 'heads', 'writes']) assert.deepEqual(one[k], two[k]);
});
