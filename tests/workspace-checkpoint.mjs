import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, from } from './support/portable.mjs';

function memory(base, lines = []) {
  let tail = Object.freeze([...lines]);
  const log = {
    readAll: async () => tail,
    readCheckpoint: () => base,
    appendAndRead: async (_id, raw) => (tail = Object.freeze([...tail, raw])),
  };
  return new api.TodoStore(log, { isDateLocked: () => false, compactProjectObservations: true, allowAtomicV5: true });
}
const add = (s, todoId) =>
  s.execute(
    'A',
    'create-' + todoId,
    {
      kind: 'create',
      input: { todoId, title: todoId, projectId: 'P', scheduledDate: from },
    },
    null
  );
const at = '2026-12-28T12:00:00.000Z';
const apply = (s, command, request) => s.execute('A', command, request, s.revision(request.todoId));
const patch = (s, i) => apply(s, 'edit-' + i, { kind: 'patch', todoId: 'a', patch: { title: 'Reading ' + i } });

test('a verified Todo checkpoint can restore deletions and accept edits on another device after two cuts', async () => {
  const s = memory();
  await add(s, 'a');
  await add(s, 'b');
  await apply(s, 'add-child', {
    kind: 'add-child',
    todoId: 'a',
    parentId: 'a',
    child: { todoId: 'child', title: 'Page' },
    at,
  });
  const removed = await apply(s, 'remove-child', { kind: 'remove-child', todoId: 'a', targetId: 'child', at });
  await apply(s, 'delete', { kind: 'delete', todoId: 'b' });
  const cut = s.checkpoint();
  const next = memory(cut);
  await next.refresh();
  assert.deepEqual(next.snapshot(), s.snapshot());
  assert.deepEqual(next.projectOrder('P'), s.projectOrder('P'));
  assert.deepEqual(next.revision('b'), s.revision('b'));
  await next.execute('B', 'restore', { kind: 'restore', todoId: 'b' }, s.revision('b'));
  await next.execute(
    'B',
    'undo',
    { kind: 'restore-child', todoId: 'a', targetId: 'child', removedBy: removed.eventId, at },
    s.revision('a')
  );
  const before = next.revision('a');
  const receipt = await patch(next, 0);
  const reopened = memory(cut, await next.log.readAll());
  await reopened.refresh();
  assert.deepEqual(
    reopened.lookup('a').children.map((t) => t.todoId),
    ['child']
  );
  assert.deepEqual(reopened.dateOrder(from), ['a', 'b']);
  const second = memory(reopened.checkpoint());
  await second.refresh();
  assert.deepEqual(second.snapshot(), next.snapshot());
  assert.deepEqual(
    await second.execute('A', 'edit-0', { kind: 'patch', todoId: 'a', patch: { title: 'Reading 0' } }, before),
    receipt
  );
  await assert.rejects(
    second.execute('A', 'edit-0', { kind: 'patch', todoId: 'a', patch: { title: 'Different' } }, before)
  );
  assert.equal((await second.log.readAll()).length, 0);
  await patch(second, 1);
  assert.equal(second.lookup('a').title, 'Reading 1');
  assert.deepEqual(second.revision('a'), ['A/edit-1']);
});

test('checkpoint loading refuses damaged state and late commands against the wrong base', async () => {
  const a = memory();
  await add(a, 'a');
  const base = a.checkpoint();
  await patch(a, 1);
  const late = (await a.log.readAll()).at(-1);
  await patch(a, 2);
  await assert.rejects(memory(a.checkpoint(), [late]).refresh());
  const damaged = JSON.parse(base);
  damaged.state.todos[0][1].title = 'changed';
  await assert.rejects(memory(JSON.stringify(damaged)).refresh());
  const different = memory();
  await add(different, 'b');
  const original = different.snapshot();
  await assert.rejects(
    different.receivePortable(memory(base).log, () => assert.fail('cannot install unrelated checkpoint'))
  );
  assert.deepEqual(different.snapshot(), original);
});

test('a command from an expired retry window cannot silently apply again', async () => {
  const s = memory();
  await add(s, 'a');
  const old = s.commandId('first');
  const request = { kind: 'patch', todoId: 'a', patch: { title: 'Old edit' } };
  await s.execute('A', old, request, null);
  for (let i = 1; i <= 132; i++) await patch(s, i);
  const restored = memory(s.checkpoint());
  await restored.refresh();
  const before = restored.revision('a');
  await assert.rejects(restored.execute('A', old, request, null));
  assert.deepEqual(restored.revision('a'), before);
  assert.equal(restored.lookup('a').title, 'Reading 132');
  assert.equal(restored.canProveAbsent('A', old), false);
  assert.equal(restored.canProveAbsent('A', 'unscoped-old-command'), false);
  const current = restored.commandId('new');
  assert.equal(restored.canProveAbsent('A', current), true);
  await restored.execute('A', current, request, before);
  assert.equal(restored.canProveAbsent('A', current), false);
});

test('folding an original project task as the first repeating instance never invents a birth or duplicate', async () => {
  const s = memory();
  await s.execute(
    'A',
    'c',
    { kind: 'create', input: { todoId: 'first', title: 'Read', projectId: 'P', scheduledDate: null } },
    null
  );
  const { runtime } = await import('./support/runtime.mjs');
  const { TodoRecurrence, TodoQuery, TodoCommandService } = await runtime(['todo/workspace-recurrence', 'todo/store']);
  const setup = (store) => new TodoRecurrence(new TodoQuery(store), new TodoCommandService(store, 'A'), () => from);
  const repeat = setup(s);
  await repeat.setRule('first', { kind: 'daily' }, repeat.info('first').revision);
  await repeat.materializeToday();
  const restored = memory(s.checkpoint());
  await restored.refresh();
  assert.equal(restored.lookup('first').occurrence.originScheduledDate, from);
  assert.equal((await setup(restored).materializeToday()).length, 0);
  assert.deepEqual(restored.select({}), s.select({}));
});

const id = 'reading';
const definition = api.newProjectMetric({
  metricId: id,
  projectId: 'book',
  name: 'Reading',
  preset: 'quantity',
  unitCode: 'pages',
  validFrom: '2026-01-01',
  at: '2026-01-01T00:00:00.000Z',
  workspaceTimeZone: 'Asia/Shanghai',
  sampling: { kind: 'ad-hoc' },
  window: { kind: 'all-history' },
  aggregate: 'sum',
  minimumCoverage: 0,
  comparator: 'none',
  target: null,
  baseline: null,
  projectPolicy: {
    version: 1,
    preset: 'quantity',
    term: 'independent',
    bucket: 'day',
    state: 'active',
    missing: 'allow',
    statistics: [{ id: 'all', name: 'All', method: 'sum', target: 500, baseline: 0, direction: 'higher' }],
  },
});
const code = (n) => 'entry-' + String(n).padStart(4, '0');
const entry = (n, patch = {}) => {
  const at = new Date(Date.UTC(2026, 0, n, 1)).toISOString();
  return {
    observationId: code(n),
    commandId: code(n),
    metricId: id,
    definitionRevision: 1,
    periodKey: at.slice(0, 10),
    occurredAt: at,
    recordedAt: at,
    value: 20 + (n % 4),
    unitCode: 'pages',
    source: 'manual',
    ...patch,
  };
};
const create = (store) => store.execute('desktop', 'new', { kind: 'metric-create', definition }, null);
function observe(store, n, patch, heads = store.metricRevision(id)) {
  return store.execute(
    'desktop',
    code(n),
    { kind: 'metric-observe', metricId: id, observation: entry(n, patch) },
    heads
  );
}

test('project history, revisions, corrections and compact receipts survive multiple checkpoint generations', async () => {
  let current = memory();
  await create(current);
  const ruleTime = definition.ruleRecordedAt;
  for (let i = 1; i <= 256; i++) {
    const before = current.metricRevision(id);
    const result = await observe(current, i, {}, before);
    if (i === 128 || i === 256) {
      const next = memory(current.checkpoint());
      await next.refresh();
      assert.deepEqual(next.metricLookup(id), current.metricLookup(id));
      assert.deepEqual(await observe(next, i, {}, before), result);
      current = next;
    }
  }
  const first = current.metricLookup(id).observations[0];
  const before = current.metricRevision(id);
  const correction = { periodKey: first.periodKey, correctsObservationId: first.observationId, value: 100 };
  const revised = await observe(current, 257, correction, before);
  assert.equal(JSON.parse((await current.log.readAll()).at(-1)).version, 14);
  const newRule = { ...definition, ruleRevision: 2, ruleRecordedAt: '2026-12-20T10:00:00.000Z', name: 'Reading after' };
  await current.execute(
    'desktop',
    'rule',
    { kind: 'metric-revise', metricId: id, definition: newRule, expectedRevision: 1 },
    current.metricRevision(id)
  );
  const third = memory(current.checkpoint());
  await third.refresh();
  assert.deepEqual(third.metricLookup(id), current.metricLookup(id));
  assert.deepEqual(third.projectMetricDefinitionAt(id, ruleTime), definition);
  assert.deepEqual(third.projectMetricDefinitionAt(id, '2026-12-21T10:00:00.000Z'), newRule);
  await observe(third, 258, {
    definitionRevision: 2,
    value: null,
    retractsObservationId: code(257),
    periodKey: first.periodKey,
  });
  assert.equal(third.metricLookup(id).observations.length, 258);
  const cold = memory(third.checkpoint());
  await cold.refresh();
  assert.deepEqual(cold.metricLookup(id), third.metricLookup(id));
  assert.equal(revised.observations.length, 257);
});

test('deletion undo restores the same time block after a cut and an intervening task edit', async () => {
  const s = memory();
  await add(s, 'a');
  const service = new api.TodoCommandService(s, 'A');
  const block = { startMinute: 60, endMinute: 120, timeZone: 'Asia/Shanghai', updatedAt: at };
  await service.dispatch('block', { kind: 'set-time-block', todoId: 'a', block }, s.revision('a'), undefined, {
    [from]: s.scheduleRevision(from),
  });
  const expected = s.timeBlockLookup('a');
  await add(s, 'b');
  await service.remove('remove', 'a', s.revision('a'));
  const saved = memory(s.checkpoint());
  await saved.refresh();
  await apply(saved, 'rename', { kind: 'patch', todoId: 'b', patch: { title: 'Renamed' } });
  assert.deepEqual(saved.deletedTimeBlockLookup('a'), expected);
  await new api.TodoCommandService(saved, 'B').restore('restore', 'a', saved.revision('a'));
  assert.deepEqual(saved.timeBlockLookup('a'), expected);
  assert.deepEqual(saved.dateOrder(from), ['a', 'b']);
});

test('recent project retries reuse the exact observation prefix without embedding an entire ledger', async () => {
  let s = memory();
  await create(s);
  const receipts = [];
  for (let i = 1; i <= 260; i++) {
    const heads = s.metricRevision(id);
    const result = await observe(s, i, {}, heads);
    if ([150, 221, 259, 260].includes(i)) receipts.push([i, heads, result]);
    if (i === 128) {
      s = memory(s.checkpoint());
      await s.refresh();
    }
  }
  const raw = s.checkpoint();
  const persisted = JSON.parse(raw);
  assert.equal(persisted.state.metrics[0][1].observations.length, 260);
  assert.equal(
    persisted.retries.some((r) => r.receipt?.observations?.length > 0),
    false
  );
  assert.ok(Buffer.byteLength(JSON.stringify(persisted.retries)) < 64 * 1024);
  const writes = persisted.state.writes.filter(([key]) => key.includes('\0observation:'));
  assert.equal(writes.length, 260);
  assert.ok(writes.every(([, entries]) => entries.every(([, value]) => value === null)));
  const after = memory(raw);
  await after.refresh();
  const nextRule = { ...definition, ruleRevision: 2, ruleRecordedAt: '2026-12-20T10:00:00.000Z', name: 'Revised' };
  await after.execute(
    'desktop',
    'rule',
    { kind: 'metric-revise', metricId: id, definition: nextRule, expectedRevision: 1 },
    after.metricRevision(id)
  );
  await observe(after, 261, { definitionRevision: 2, value: 9 });
  const reset = memory(after.checkpoint());
  await reset.refresh();
  for (const [n, heads, result] of receipts) {
    const retry = await observe(reset, n, {}, heads);
    assert.deepEqual(retry, result);
    retry.observations[0].value = 1234;
    assert.equal(reset.metricLookup(id).observations[0].value, 21);
    await assert.rejects(observe(reset, n, { value: 999 }, heads));
  }
  assert.equal((await reset.log.readAll()).length, 0);
  assert.equal(reset.metricLookup(id).observations.length, 261);
});
