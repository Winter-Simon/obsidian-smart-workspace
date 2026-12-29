import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';
const { TodoStore, TodoQueryIndex, newTodo, assertState, emptyState, orderKey } = await runtime([
  'todo/store',
  'todo/model',
  'todo/transactions',
  'todo/query-index',
  'todo/order',
]);
const date = '2026-12-27';
const log = () => {
  const lines = [];
  return {
    lines,
    readAll: async () => Object.freeze(lines.slice()),
    append: async (_id, raw) => {
      lines.push(raw);
    },
  };
};
test('order checks on a large snapshot reject duplicates, missing scopes, foreign IDs and omitted membership', () => {
  const state = emptyState();
  for (let i = 0; i < 30; i++) {
    const todoId = 't' + i;
    state.todos.set(todoId, newTodo({ todoId, title: 'Task ' + i, scheduledDate: date, projectId: null }));
  }
  const key = orderKey({ date });
  const ids = [...state.todos.keys()].reverse();
  state.orders.set(key, ids);
  assert.doesNotThrow(() => assertState(state));
  for (const bad of [ids.slice(1), ids.concat('x'), ['x', ...ids.slice(1)], [ids[1], ...ids.slice(1)], [], null]) {
    if (bad) state.orders.set(key, bad);
    else state.orders.delete(key);
    assert.throws(() => assertState(state), /membership/);
  }
});
test('bulk replay builds one final query index with the same results as incremental edits and publishes no failed batch', async (t) => {
  const events = log(),
    writer = new TodoStore(events);
  const append = async (cmd, request) =>
    writer.execute('x', cmd, request, request.kind === 'create' ? null : writer.revision(request.todoId));
  for (let n = 0; n < 12; n++) {
    const todoId = 't' + n;
    await append('initial' + n, {
      kind: 'create',
      input: { todoId, title: 'Task', scheduledDate: n % 2 ? date : null, projectId: n % 3 ? 'P' : null },
    });
  }
  const bulk = log();
  bulk.lines.push(...events.lines);
  const reader = new TodoStore(bulk);
  await reader.refresh();
  const snapshot = reader.select({}),
    changes = [];
  reader.onVerifiedRoot((row) => changes.push(row.todoId));
  const previous = events.lines.length;
  for (let n = 0; n < 44; n++) {
    const todoId = 't' + (n % 12);
    await append('update' + String(n).padStart(3, '0'), {
      kind: 'patch',
      todoId,
      patch: { title: 'New ' + n, description: '记录 ' + n },
    });
  }
  await append('transfer', { kind: 'patch', todoId: 't5', patch: { projectId: 'Q' } });
  const invalid = JSON.parse(events.lines.at(-1));
  invalid.commandId = 'alien';
  bulk.lines.push(...events.lines.slice(previous), JSON.stringify(invalid));
  await assert.rejects(reader.refresh());
  assert.deepEqual(reader.select({}), snapshot);
  assert.deepEqual(changes, []);
  bulk.lines.pop();
  const priorHeads = reader.revision('t1');
  const priorCommands = reader.refreshStats().sourceCommands;
  await assert.rejects(
    reader.receivePortable(bulk, () => {
      throw new Error('Mock transfer interruption');
    }),
    /interruption/
  );
  assert.deepEqual(reader.select({}), snapshot);
  assert.deepEqual(reader.revision('t1'), priorHeads);
  assert.equal(reader.refreshStats().sourceCommands, priorCommands);
  assert.deepEqual(changes, []);
  const update = t.mock.method(TodoQueryIndex.prototype, 'withChange');
  await reader.refresh();
  assert.ok(update.mock.callCount() <= 1, 'rebuilt a complete query index per historical edit');
  assert.equal(new Set(changes).size, 12);
  for (const filter of [
    {},
    { date },
    { date: null },
    { projectId: 'P' },
    { projectId: 'Q' },
    { date, projectId: 'P' },
  ]) {
    assert.deepEqual(reader.select(filter), writer.select(filter));
    assert.deepEqual(reader.summarize(filter), writer.summarize(filter));
  }
  assert.deepEqual(reader.projectOrder('Q'), writer.projectOrder('Q'));
  for (const row of snapshot) assert.deepEqual(reader.locate(row.todoId), writer.locate(row.todoId));
  const verified = reader.select({});
  await append('zEdit', { kind: 'patch', todoId: 't1', patch: { title: 'newest' } });
  bulk.lines.push(events.lines.at(-1));
  await reader.refresh();
  assert.notDeepEqual(reader.select({}), verified);
  assert.deepEqual(reader.select({}), writer.select({}));
});

test('reopening two independent histories visits each preceding command once per unbroken chain', async () => {
  const events = log(), writer = new TodoStore(events);
  for (const [todoId, scheduledDate] of [['a', '2026-12-27'], ['b', '2026-12-28']]) {
    await writer.execute('writer', todoId + '999', {
      kind: 'create', input: { todoId, title: 'Initial', projectId: null, scheduledDate },
    }, null);
    for (let i = 1; i <= 64; i++) {
      await writer.execute('writer', todoId + (999 - i), {
        kind: 'patch', todoId, patch: { title: 'Revision ' + i },
      }, writer.revision(todoId));
    }
  }
  const replica = log(), reader = new TodoStore(replica);
  replica.lines.push(...events.lines.slice().reverse());
  await reader.refresh();
  assert.deepEqual(reader.select({}), writer.select({}));
  for (const id of ['a', 'b']) assert.deepEqual(reader.revision(id), writer.revision(id));
  const stats = reader.refreshStats();
  assert.equal(stats.appliedCommands, 130);
  assert.ok(stats.ancestorVisits <= stats.appliedCommands, 'revisited earlier history ' + stats.ancestorVisits + ' times');
  await reader.refresh();
  assert.equal(reader.refreshStats().ancestorVisits, 0);
});
