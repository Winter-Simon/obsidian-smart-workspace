import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { api, focus, pair, open, transfer, transport, tree } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const source = api.PROJECTS + '/P.json';
const project = {
  schemaVersion: 2,
  projectId: 'P',
  bodyPath: 'Notes/P.md',
  taskPath: 'Notes/P-tasks.md',
  metrics: [],
  records: [],
  events: [],
  featuredMetricIds: [],
  weights: { todos: 50, metrics: 50 },
  reviewPolicy: { intervalDays: 7, lastReviewedDate: null },
};
const baseline = async (env) => JSON.parse(await env.adapter.read(source));
const read = async (env) => api.readSyncedMachineStore(env.adapter, source, await baseline(env));
const change = async (env, value) => {
  const original = await read(env);
  original.reviewPolicy.intervalDays = value;
  const next = await api.writeSyncedMachineStore(env.adapter, source, original, () => baseline(env));
  assert.equal(next.reviewPolicy.intervalDays, value);
};
const count = (env) => [...env.workspace.paths()].filter((k) => k.startsWith(api.JOURNAL + '/')).length;

for (const action of ['edit', 'delete', 'project']) {
  test('a handoff just before publication rejects conflicting history for ' + action, windows, async (t) => {
    const { a, b } = await pair(t);
    const first = await open(a, { create: true });
    await new api.FocusStore(first.adapter).archive(focus);
    await first.adapter.write(source, JSON.stringify(project));
    await transfer(a, b);
    const other = await open(b);
    await new api.FocusStore(other.adapter).archive({ ...focus, subject: 'received' });
    await change(other, 12);
    a.activate();

    // The editor has already read and validated its draft. Deliver the peer's
    // version at the last await before the adapter publishes the revision.
    let accepted;
    const adapter = new Proxy(first.adapter, {
      get(target, key) {
        if (key !== 'write') return target[key];
        return async (path, raw) => {
          if (path.startsWith(api.JOURNAL + '/') && !accepted) {
            await transfer(b, a);
            await first.receive(() => true);
            accepted = await tree(transport(a));
          }
          return target.write(path, raw);
        };
      },
    });
    const release = api.enableSharedMachineJournal(adapter);
    const writer = new api.FocusStore(adapter);
    try {
      const edit = action === 'project' ? change({ adapter }, 21)
        : action === 'delete' ? writer.remove(focus) : writer.archive({ ...focus, subject: 'stale' });
      await assert.rejects(edit, { name: 'DailySyncConflictError' });
      assert.ok(accepted);
      assert.equal(first.workspace.revision, other.workspace.revision);
      assert.equal(first.workspace.disk.isCurrent(), true);
      assert.equal(first.runtime.status, 'verified');
      assert.deepEqual(await tree(transport(a)), accepted);
    } finally {
      release();
      await first.close();
      await other.close();
    }
    a.activate();
    const cold = await open(a);
    assert.equal((await new api.FocusStore(cold.adapter).history())[0].subject, 'received');
    assert.equal((await read(cold)).reviewPolicy.intervalDays, 12);
    await change(cold, 13);
    await cold.close();
    await transfer(a, b);
    b.activate();
    const returned = await open(b);
    assert.equal((await read(returned)).reviewPolicy.intervalDays, 13);
    await returned.close();
  });
}

test('an early project correction merges independent fields and rejects missing parents before publication', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await env.adapter.write(source, JSON.stringify(project));
  const stale = await read(env);
  await change(env, 14);
  stale.weights = { todos: 35, metrics: 65 };
  await api.writeSyncedMachineStore(env.adapter, source, stale, () => baseline(env));
  const before = await tree(transport(a));
  const id = 'early-orphan-0001';
  await assert.rejects(env.adapter.write(api.machineJournalFolder(source) + '/' + id + '.json',
    JSON.stringify({ schemaVersion: 1, id, source, parents: ['unknown'], before: project, after: project })));
  assert.deepEqual(await tree(transport(a)), before);
  await env.close();
  const cold = await open(a);
  const current = await read(cold);
  assert.equal(current.reviewPolicy.intervalDays, 14);
  assert.deepEqual(current.weights, stale.weights);
  await cold.close();
});

test(
  'repeated corrections stay bounded per source, retain the closed session and support return edits',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const first = await open(a, { create: true });
    const store = new api.FocusStore(first.adapter);
    await store.archive(focus);
    await first.adapter.write(source, JSON.stringify(project));
    const stale = await read(first);
    await transfer(a, b);
    const other = await open(b);
    a.activate();
    let prior;
    for (let i = 0; i < 14; i++) {
      await store.archive({ ...focus, subject: 'reading ' + i });
      await change(first, i + 1);
      if (i === 8) prior = await tree(transport(a));
    }
    const after = await tree(transport(a));
    assert.ok(count(first) <= 12);
    assert.deepEqual(
      (await store.history()).map((x) => [x.id, x.subject, x.effectiveFocusSeconds]),
      [['session001', 'reading 13', 300]]
    );
    assert.deepEqual(await baseline(first), project);
    assert.equal((await read(first)).reviewPolicy.intervalDays, 14);
    assert.equal(Object.keys(after).length, Object.keys(prior).length);
    assert.ok(JSON.stringify(after).length - JSON.stringify(prior).length < 4096);
    await transfer(a, b);
    b.activate();
    await other.receive(() => true);
    assert.equal((await read(other)).reviewPolicy.intervalDays, 14);
    const receiver = new api.FocusStore(other.adapter);
    assert.equal((await receiver.history())[0].subject, 'reading 13');
    await receiver.remove(focus);
    assert.deepEqual(await receiver.history(), []);
    await change(other, 16);
    await other.close();
    await transfer(b, a);
    a.activate();
    await first.receive(() => true);
    assert.deepEqual(await store.history(), []);
    assert.equal((await read(first)).reviewPolicy.intervalDays, 16);
    stale.reviewPolicy.intervalDays = 17;
    await assert.rejects(api.writeSyncedMachineStore(first.adapter, source, stale, () => baseline(first)));
    assert.equal((await read(first)).reviewPolicy.intervalDays, 16);
    await first.close();
    const cold = await open(a);
    assert.deepEqual(await new api.FocusStore(cold.adapter).history(), []);
    assert.equal((await read(cold)).reviewPolicy.intervalDays, 16);
    assert.ok(count(cold) <= 12);
    await cold.close();
  }
);

test('a stale source cannot insert a new independent correction after a cut', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await env.adapter.write(source, JSON.stringify(project));
  for (let i = 0; i < 7; i++) await change(env, i + 1);
  const id = 'late-obsolete-event-0001',
    path = api.machineJournalFolder(source) + '/' + id + '.json';
  const before = await tree(transport(a));
  await assert.rejects(
    env.adapter.write(
      path,
      JSON.stringify({
        schemaVersion: 1,
        id,
        parents: [],
        source,
        before: project,
        after: { ...project, reviewPolicy: { ...project.reviewPolicy, intervalDays: 23 } },
      })
    )
  );
  assert.deepEqual(await tree(transport(a)), before);
  await env.close();
});

test('repeated edits of the same focus projection do not archive intermediate document copies', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  const path = api.PROJECTIONS + '/test-session.json';
  const value = (i) =>
    JSON.stringify(
      { schemaVersion: 1, start: { filePath: 'Notes/Today.md', writtenAt: i, renderedLine: 'x'.repeat(10000) + i } },
      null,
      2
    );
  for (let i = 0; i < 18; i++) await env.adapter.write(path, value(i));
  assert.equal(await env.adapter.read(path), value(17));
  await env.close();
  const cold = await open(a);
  assert.equal(await cold.adapter.read(path), value(17));
  const manifest = JSON.parse(await fs.readFile(join(transport(a), 'manifest.json'), 'utf8'));
  assert.ok(manifest.parts.reduce((n, p) => n + p.bytes, 0) < 45000);
  await cold.close();
});

test(
  'listing a loaded workspace indexes each directory once and retains changes, without exposing mutable arrays',
  windows,
  async (t) => {
    const { a } = await pair(t);
    const env = await open(a, { create: true });
    const store = new api.FocusStore(env.adapter);
    await store.archive(focus);
    const spy = t.mock.method(env.workspace, 'paths');
    const folder = api.SESSIONS + '/2026-12';
    const first = await env.adapter.list(folder);
    assert.equal(first.files.length, 1);
    first.files.length = 0;
    for (let i = 0; i < 25; i++) assert.equal((await env.adapter.list(folder)).files.length, 1);
    assert.ok(spy.mock.callCount() <= 2);
    await store.archive({ ...focus, id: 'session002' });
    assert.equal((await env.adapter.list(folder)).files.length, 2);
    await env.adapter.mkdir(api.PROJECTS);
    await env.adapter.write(source, JSON.stringify(project));
    assert.deepEqual((await env.adapter.list(api.PROJECTS)).files, [source]);
    const months = await env.adapter.list(api.SESSIONS);
    assert.deepEqual(months.folders, [folder]);
    months.folders.length = 0;
    assert.deepEqual((await env.adapter.list(api.SESSIONS)).folders, [folder]);
    const direct = api.PROJECTS + '/other.json';
    env.workspace.put(direct, JSON.stringify({ ...project, projectId: 'other' }));
    assert.deepEqual((await env.adapter.list(api.PROJECTS)).files, [source, direct]);
    spy.mock.restore();
    await env.close();
  }
);
