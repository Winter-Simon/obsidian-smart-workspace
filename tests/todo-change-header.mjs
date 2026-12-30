import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const {
  TodoStore,
  TodoCommandService,
  admittedTodoBase,
  decodeTodoBase,
  fingerprint,
  requireCoveredCommands,
  MAX_CHANGE_BYTES,
} = await runtime(['todo/store', 'todo/checkpoint', 'todo/changes']);

const today = '2026-12-31';
function open(snapshot) {
  let commands = Object.freeze([]);
  const log = {
    readAll: async () => commands,
    readHistory: () => snapshot?.history,
    readChanges: () => snapshot?.delta,
    readCheckpoint: () => snapshot?.raw,
    appendAndRead: async (_id, line) => (commands = Object.freeze([...commands, line])),
  };
  const store = new TodoStore(log);
  return { store, cmd: new TodoCommandService(store, 'device'), log };
}
async function seed(n = 1) {
  const { store, cmd } = open();
  for (let i = 0; i < n; i++)
    await cmd.create('new' + i, { todoId: 't' + i, title: 'before ' + i, scheduledDate: '2021-01-01' });
  await cmd.create('huge', { todoId: 'huge', title: 'untouched', description: '读'.repeat(360000) });
  return store.portableCheckpoint(today);
}
function reseal(delta, mutate) {
  const { checksum, ...body } = JSON.parse(delta);
  mutate(body);
  return JSON.stringify({ ...body, checksum: fingerprint(JSON.stringify(body)) }) + '\n';
}
test('a change header cannot redirect a root, conceal its writer, or be applied to another base', async () => {
  const base = await seed();
  const { store, cmd, log } = open(base);
  await store.refresh();
  await cmd.patch('title', 't0', { title: 'kept' });
  const next = store.portableCheckpoint(today);
  const delta = next.delta;
  assert.ok(delta && delta.length < MAX_CHANGE_BYTES);
  const get = d => admittedTodoBase(base.raw, base.history, d);
  const before = get();
  assert.equal(get(delta).state.todos.get('t0').title, 'kept');
  for (const change of [
    h => (h.base = '0'.repeat(64)),
    h => h.count--,
    h => (h.roots = []),
    h => h.roots.push(h.roots[0]),
    h => (h.roots[0].fields.projectId = 'bad'),
    h => h.roots[0].absent.push('title'),
    h => (h.roots[0].writers = []),
    h => (h.roots[0].writers[0][0] = 'scheduledDate'),
    h => (h.roots[0].revision = 'broken'),
    h => h.retries.push(h.retries[0]),
    h => (h.roots[0].fields.title = 'x'.repeat(MAX_CHANGE_BYTES)),
    h => (h.roots[0].todoId = 'not-present'),
  ])
    assert.throws(() => get(reseal(delta, change)));
  assert.throws(() => get(delta.replace('kept', 'lost')));
  assert.throws(() => get(delta.trim()));
  assert.equal(get(delta).state.todos.get('t0').title, 'kept');
  assert.equal(before.state.todos.get('t0').title, 'before 0');
  const prior = await log.readAll();
  requireCoveredCommands(base.raw, prior, base.raw, base.history, base.history, undefined, delta);
  assert.throws(() =>
    requireCoveredCommands(base.raw, prior, base.raw, base.history, base.history, undefined, undefined)
  );
  assert.throws(() => requireCoveredCommands(base.raw, [], base.raw, base.history, base.history, delta, undefined));
});

test('128 different simple edits stay bounded and the next root causes a full, equivalent checkpoint', async () => {
  const base = await seed(129);
  const { store, cmd } = open(base);
  await store.refresh();
  for (let i = 0; i < 128; i++) await cmd.patch('edit' + i, 't' + i, { title: 'updated ' + i });
  const cut = store.portableCheckpoint(today);
  assert.equal(JSON.parse(cut.delta).roots.length, 128);
  assert.equal(cut.raw, base.raw);
  const peer = open(cut);
  await peer.store.refresh();
  assert.deepEqual(peer.store.snapshot(), store.snapshot());
  await peer.cmd.patch('last', 't128', { title: 'last' });
  const full = peer.store.portableCheckpoint(today);
  assert.notEqual(full.raw, base.raw);
  assert.equal(full.delta, undefined);
  const cold = open(full);
  await cold.store.refresh();
  assert.deepEqual(cold.store.snapshot(), peer.store.snapshot());
  assert.equal(cold.store.lookup('t128').title, 'last');
});

test('large RC2 bases remain readable, upgrade once, and repeated completion/cancel retains exact current heads and receipts', async () => {
  const a = open(await seed());
  await a.store.refresh();
  const rc2 = { raw: a.store.checkpoint(), history: new Map() };
  assert.equal(JSON.parse(rc2.raw).format, 1);
  const upgraded = open(rc2);
  await upgraded.store.refresh();
  await upgraded.cmd.patch('upgrade', 't0', { title: 'upgraded' });
  const base = upgraded.store.portableCheckpoint(today);
  assert.equal(JSON.parse(base.raw).format, 2);
  const sizes = [];
  let snap = base;
  for (let j = 0; j < 12; j++) {
    const { store, cmd } = open(snap);
    await store.refresh();
    for (let i = 0; i < 24; i++) {
      const n = j * 24 + i,
        at = new Date(Date.UTC(2026, 11, 30, 2, 0, n)).toISOString();
      if (i % 2) await cmd.cancelCompletion('cancel' + n, 't0', at);
      else await cmd.setCompleted('done' + n, 't0', true, at);
    }
    snap = store.portableCheckpoint(today);
    assert.equal(snap.raw, base.raw);
    const h = JSON.parse(snap.delta);
    assert.equal(h.roots.length, 1);
    assert.equal(h.roots[0].revision, store.revision('t0')[0]);
    assert.equal(h.retries.length, Math.min(h.count, 128));
    assert.equal(h.roots[0].fields.completed, undefined);
    const bytes = Buffer.byteLength(snap.delta);
    assert.ok(bytes <= MAX_CHANGE_BYTES);
    sizes.push(bytes);
    const cold = open(snap);
    await cold.store.refresh();
    assert.equal(cold.store.lookup('t0').completed, false);
    assert.deepEqual(cold.store.revision('t0'), store.revision('t0'));
    const prior = decodeTodoBase(store.checkpoint()),
      restored = decodeTodoBase(cold.store.checkpoint());
    assert.deepEqual(restored.state.writes, prior.state.writes);
    assert.deepEqual(restored.retries, prior.retries);
  }
  assert.ok(Math.max(...sizes.slice(6)) - Math.min(...sizes.slice(6)) < 1024);
});
