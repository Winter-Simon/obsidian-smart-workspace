import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { TodoStore, TodoCommandService, decodeTodoBase, TodoQuery, ReviewIndex } = await runtime([
  'todo/store',
  'todo/checkpoint',
  'notes/review-data',
]);

const today = '2026-12-31';
const iso = date => new Date(date + 'T12:10:00').toISOString();
function memory(snapshot, initial = []) {
  let lines = Object.freeze([...initial]);
  const log = {
    readAll: async () => lines,
    readCheckpoint: () => snapshot?.raw,
    readHistory: () => snapshot?.history,
    appendAndRead: async (_, raw) => (lines = Object.freeze([...lines, raw])),
  };
  const store = new TodoStore(log, {
    isDateLocked: () => false,
    allowAtomicV5: true,
    compactProjectObservations: true,
  });
  return { store, log, cmd: new TodoCommandService(store, 'A'), query: new TodoQuery(store) };
}

async function sample() {
  const m = memory();
  const { cmd, store } = m;
  const actual = ['2023-03-07', null, '2026-12-17', '2026-12-16', '2024-01-01', '2023-04-02'];
  for (const [n, date] of actual.entries()) {
    const id = 'root-' + n;
    await cmd.create('new-' + n, {
      todoId: id,
      title: '待办 ' + n,
      scheduledDate: '2022-12-02',
      projectId: 'book',
      description: '中文📚\n'.repeat(500) + 'marker-' + n,
    });
    if (n === 0) {
      await cmd.addChild('one', id, id, { todoId: 'child-one', title: 'one' }, iso(date));
      await cmd.addChild('two', id, id, { todoId: 'child-two', title: 'two' }, iso(date));
      await cmd.addChild('three', id, id, { todoId: 'child-three', title: 'three' }, iso(date));
      const removed = await cmd.removeChild('remove', id, 'child-three', iso(date));
      m.removal = removed.eventId;
    }
    if (date) await cmd.setCompleted('done-' + n, id, true, iso(date));
  }
  await cmd.create('delete-test', { todoId: 'gone', title: 'gone' });
  await cmd.remove('delete', 'gone');
  return m;
}
const name = y => 'history/todos-' + y + '.json';
const plain = snap => JSON.parse(snap.raw);
const recordIds = page => JSON.parse(page.toString('utf8')).records.map(x => x.todo.todoId);

test('portable snapshot archives complete trees by actual completion year after 14 full days; deletions stay recoverable', async () => {
  const { store, removal } = await sample();
  const cut = store.portableCheckpoint(today);
  assert.deepEqual([...cut.history.keys()].sort(), ['2023', '2024', '2026'].map(name));
  assert.deepEqual(recordIds(cut.history.get(name(2023))), ['root-0', 'root-5']);
  assert.deepEqual(recordIds(cut.history.get(name(2026))), ['root-3']);
  assert.deepEqual(
    plain(cut).state.todos.map(([, t]) => t.todoId),
    ['root-1', 'root-2', 'gone']
  );
  const root = JSON.parse(cut.history.get(name(2023))).records[0];
  assert.deepEqual(
    root.todo.children.map(t => t.todoId),
    ['child-one', 'child-two']
  );
  assert.equal(root.removed[0].child.todoId, 'child-three');
  assert.ok(!cut.raw.includes('marker-0'), 'a full historic description leaked into the active retry log');
  const peer = memory(cut);
  await peer.store.refresh();
  assert.deepEqual(peer.store.snapshot(), store.snapshot());
  assert.deepEqual(peer.store.projectOrder('book'), store.projectOrder('book'));
  assert.deepEqual(peer.store.dateOrder('2022-12-02'), store.dateOrder('2022-12-02'));
  assert.deepEqual(peer.query.node('child-one'), new TodoQuery(store).node('child-one'));
  await peer.cmd.restore('return', 'gone', peer.store.revision('gone'));
  await peer.cmd.restoreChild('restore', 'root-0', 'child-three', removal, iso(today), peer.store.revision('root-0'));
  assert.equal(peer.query.get('root-0').children.length, 3);
  assert.equal(peer.query.get('gone').title, 'gone');
});

test('a historic cancellation is effective in the suffix, persists on reopen and does not regenerate unrelated years', async () => {
  const { store } = await sample();
  const cut = store.portableCheckpoint(today);
  const peer = memory(cut);
  await peer.store.refresh();
  const review = new ReviewIndex(peer.store, () => {});
  assert.equal(review.tasks('2023-03-07').length, 1);
  await peer.cmd.cancelCompletion('clear', 'root-0', iso(today));
  assert.equal(review.tasks('2023-03-07').length, 0);
  assert.equal(peer.query.progress({ projectId: 'book' }).completed, 4);
  assert.equal(peer.query.read({ reviewDate: '2023-03-07' }).length, 0);
  assert.equal(peer.query.read({ date: '2022-12-02' }).length, 6);
  assert.equal((await peer.log.readAll()).length, 1);
  const cold = memory(cut, await peer.log.readAll());
  await cold.store.refresh();
  assert.deepEqual(cold.store.snapshot(), peer.store.snapshot());
  const next = cold.store.portableCheckpoint(today);
  assert.equal(next.history.get(name(2024)), cut.history.get(name(2024)));
  assert.equal(next.history.get(name(2026)), cut.history.get(name(2026)));
  assert.deepEqual(recordIds(next.history.get(name(2023))), ['root-5']);
  const again = memory(next);
  await again.store.refresh();
  assert.deepEqual(again.store.snapshot(), peer.store.snapshot());
  assert.equal(again.query.read().filter(t => t.todoId === 'root-0').length, 1);
  review.dispose();
});

test('annual snapshot rejects missing, edited, extra and substituted files, keeps the last verified state', async () => {
  const { store } = await sample();
  const snap = store.portableCheckpoint(today);
  for (const mutate of [
    h => h.delete(name(2024)),
    h => h.set(name(2024), Buffer.from(h.get(name(2024)).toString().replace('marker-4', 'marker-X'))),
    h => h.set(name(2030), h.get(name(2023))),
    h => h.set(name(2024), h.get(name(2023))),
  ]) {
    const history = new Map(snap.history);
    mutate(history);
    assert.throws(() => decodeTodoBase(snap.raw, history));
  }
  const restored = memory(snap);
  await restored.store.refresh();
  assert.deepEqual(restored.store.snapshot(), store.snapshot());
});

test('calendar splits follow measured UTF-8 bytes and retain whole roots even above a monthly target', async () => {
  const { partitionTodos, readHistory } = await runtime(['todo/archive']);
  const m = memory();
  for (const [n, date] of ['2022-01-01', '2022-01-02', '2022-02-18', '2022-05-01', '2023-09-01'].entries()) {
    const todoId = 't' + n;
    await m.cmd.create('new' + n, { todoId, title: todoId, description: '📖章'.repeat(240) });
    await m.cmd.setCompleted('end' + n, todoId, true, iso(date));
  }
  const parts = partitionTodos(m.store.state, new Map(), today, 2800);
  assert.deepEqual([...parts.history.keys()].sort(), ['2022-01', '2022-02', '2022-Q2', '2023'].map(name));
  assert.deepEqual(
    readHistory(name('2022-01'), parts.history.get(name('2022-01'))).map(x => x.todo.todoId),
    ['t0', 't1']
  );
  assert.ok(parts.history.get(name('2022-01')).length > 2800);
  const next = partitionTodos(m.store.state, parts.history, today, 50000);
  assert.deepEqual([...next.history.keys()].sort(), [...parts.history.keys()].sort());
  for (const [k, bytes] of next.history) assert.equal(bytes, parts.history.get(k));
});

test('an archived project transfer keeps the exact undo writer, adjacency, time block and deleted reservation', async () => {
  const m = memory();
  const day = '2022-05-10';
  const block = { startMinute: 80, endMinute: 130, timeZone: 'Asia/Shanghai', updatedAt: iso(day) };
  for (const id of ['x', 'y'])
    await m.cmd.create('add-' + id, { todoId: id, title: id, scheduledDate: day, projectId: 'from' });
  await m.cmd.setTimeBlock('plan', 'x', block, m.store.revision('x'));
  await m.cmd.setCompleted('finish', 'x', true, iso(day));
  const into = {
    kind: 'project-transfer',
    todoId: 'x',
    sourceProjectId: 'from',
    targetProjectId: 'to',
    targetPosition: 'front',
    sourceOrderRevision: m.store.projectRevision('from'),
    targetOrderRevision: m.store.projectRevision('to'),
    todoRevision: m.store.revision('x'),
    sourceBeforeId: null,
    sourceAfterId: 'y',
  };
  const moved = await m.store.execute('A', 'move', into, null);
  const snap = m.store.portableCheckpoint(today);
  const reloaded = memory(snap);
  await reloaded.store.refresh();
  const s = reloaded.store;
  assert.deepEqual(s.timeBlockLookup('x'), m.store.timeBlockLookup('x'));
  assert.deepEqual(s.projectOrder('to'), ['x']);
  const undo = {
    kind: 'project-undo-transfer',
    todoId: 'x',
    fromProjectId: 'to',
    toProjectId: 'from',
    transferEventId: moved.eventId,
    sourceOrderRevision: s.projectRevision('from'),
    targetOrderRevision: s.projectRevision('to'),
    todoRevision: s.revision('x'),
    placement: { beforeId: 'y' },
  };
  await assert.rejects(s.execute('B', 'stale', { ...undo, transferEventId: 'wrong/id' }, null));
  await s.execute('B', 'back', undo, null);
  assert.deepEqual(s.projectOrder('from'), ['x', 'y']);
  await reloaded.cmd.remove('delete', 'x', s.revision('x'));
  const again = memory(s.portableCheckpoint(today));
  await again.store.refresh();
  assert.equal(again.query.get('x'), null);
  await again.cmd.restore('restore', 'x', again.store.revision('x'));
  assert.deepEqual(again.store.timeBlockLookup('x'), m.store.timeBlockLookup('x'));
  assert.equal(again.query.get('x').projectId, 'from');
  assert.equal(again.store.portableCheckpoint(today).history.size, 1);
});

test('an old completed daily instance, cancellation and materialization cannot duplicate a recurrence slot', async () => {
  const { TodoRecurrence } = await runtime(['todo/workspace-recurrence']);
  const source = memory();
  let from = '2022-05-01';
  const repeat = m => new TodoRecurrence(m.query, m.cmd, () => from);
  await source.cmd.create('root', { todoId: 'read', title: 'Daily', projectId: 'P', scheduledDate: from });
  await repeat(source).setRule('read', { kind: 'daily' }, []);
  from = '2022-05-02';
  const [row] = await repeat(source).materializeToday();
  await source.cmd.setOccurrenceCompleted(
    'done',
    row.todoId,
    true,
    iso(from),
    from,
    row.todoId,
    source.store.revision(row.todoId)
  );
  const snap = source.store.portableCheckpoint(today);
  assert.equal(JSON.parse(snap.history.get(name(2022))).records[0].birth.todoId, row.todoId);
  const peer = memory(snap);
  await peer.store.refresh();
  assert.deepEqual(await repeat(peer).materializeToday(), []);
  assert.equal(peer.query.get(row.todoId).completed, true);
  await peer.cmd.cancelCompletion('cancel', row.todoId, iso(from), row.todoId, peer.store.revision(row.todoId), from);
  const next = memory(peer.store.portableCheckpoint(today));
  await next.store.refresh();
  assert.deepEqual(await repeat(next).materializeToday(), []);
  assert.equal(next.query.get(row.todoId).completed, false);
  assert.equal(next.query.read({ date: from }).length, 1);
});

test('a valid outer checksum cannot hide extra compact fields, unused writers, bad positions or forged retry fields', async () => {
  const { createHash } = await import('node:crypto');
  const snap = (await sample()).store.portableCheckpoint(today);
  for (const [label, mutate] of Object.entries({
    unknown: body => {
      body.extra = 1;
    },
    unused: body => body.events.push('other/writer'),
    badHead: body => body.state.heads[0].push(1),
    extraItem: body => body.state.todos[0].push(null),
    wrongPosition: body => (body.state.todos[0][0] = '1'),
    badRetry: body => {
      body.retries.find(x => x.patch).patch.title = 0;
    },
    invalidReference: body => {
      body.state.heads[0][1][0] = -1;
    },
    extraReference: body => {
      body.state.writes[0].push('ignored');
    },
  })) {
    const { checksum, ...body } = JSON.parse(snap.raw);
    mutate(body);
    const sum = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    assert.throws(
      () => decodeTodoBase(JSON.stringify({ ...body, checksum: sum }) + '\n', snap.history),
      undefined,
      label
    );
  }
});
