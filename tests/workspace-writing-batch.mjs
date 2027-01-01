import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import fs from 'node:fs/promises';
import { api, pair, open, create, from, transfer, tree, transport } from './support/portable.mjs';

const options = { skip: process.platform !== 'win32' };
function clock() {
  const pending = new Map();
  let now = 0,
    id = 0;
  return {
    setTimeout(fn, ms) {
      pending.set(++id, { at: now + ms, fn });
      return id;
    },
    clearTimeout(key) {
      pending.delete(key);
    },
    async tick(ms) {
      const to = now + ms;
      for (;;) {
        const first = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
        if (!first || first[1].at > to) break;
        pending.delete(first[0]);
        now = first[1].at;
        first[1].fn();
        await new Promise((resolve) => setImmediate(resolve));
      }
      now = to;
    },
  };
}
const item = 'Note.md';
const value = (raw) => JSON.parse(raw).files[0].days[from][0];
const count = async (store, watch, n = 6) => {
  for (let i = 0; i < n; i++) {
    store.record(item, from, 1);
    await watch.tick(500);
  }
};
test('typing for ten minutes saves frequent local counts and coalesces shared publications, including the last keystroke', async () => {
  const watch = clock(),
    service = {
      loadOrCreate: async (s) => s,
      write: async (s) => writes.push(value(s)),
      stage: (s) => stages.push(value(s)),
      writeOnPageHide: () => assert.fail(),
    };
  const writes = [],
    stages = [];
  const store = await api.WritingStore.open(service, from, assert.fail, watch);
  await count(store, watch, 1200);
  await watch.tick(1400);
  assert.ok(stages.length >= 300, stages.length);
  assert.ok(writes.length >= 30 && writes.length <= 55, writes.length);
  assert.equal(writes.at(-1), 1200);
  assert.equal(store.pendingCounts, undefined);
  const total = writes.length + stages.length;
  await watch.tick(1800000);
  assert.equal(writes.length + stages.length, total);
  await store.close();
});
test(
  'an interrupted typing batch survives a cold open, then page hide and close publish the final numbers exactly once',
  options,
  async (t) => {
    const { a } = await pair(t);
    const initial = await open(a, { create: true });
    await create(initial, 'a');
    const before = await tree(transport(a)),
      watch = clock();
    const draft = await api.WritingStore.open(initial.workspace.writing, from, assert.fail, watch);
    await count(draft, watch);
    assert.deepEqual(await tree(transport(a)), before);
    const pending = join(initial.workspace.disk.localRoot, 'writing-pending.json');
    assert.equal(value(JSON.parse(await fs.readFile(pending, 'utf8')).content), 6);
    // Simulate termination before the renderer gets a close event.
    await initial.close();
    const env = await open(a);
    const resumed = clock();
    const current = await api.WritingStore.open(env.workspace.writing, from, assert.fail, resumed);
    assert.equal(value(env.workspace.get(api.WRITING)), 6);
    await assert.rejects(fs.stat(pending), { code: 'ENOENT' });
    await count(current, resumed);
    current.record(item, from, 1);
    current.saveOnPageHide();
    assert.equal(value(env.workspace.get(api.WRITING)), 13);
    await assert.rejects(fs.stat(pending), { code: 'ENOENT' });
    await count(current, resumed);
    await current.close();
    assert.equal(value(env.workspace.get(api.WRITING)), 19);
    await assert.rejects(fs.stat(pending), { code: 'ENOENT' });
    await env.close();
    const cold = await open(a);
    assert.equal(value(cold.workspace.resumeCounts()), 19);
    await cold.close();
  }
);
test(
  'peer counts remain authoritative on reception, unsent local count changes are separately recoverable',
  options,
  async (t) => {
    const { a, b } = await pair(t);
    const x = await open(a, { create: true });
    await create(x, 'a');
    await transfer(a, b);
    const y = await open(b);
    const watch = clock(),
      draft = await api.WritingStore.open(y.workspace.writing, from, assert.fail, watch);
    await count(draft, watch);
    const current = draft.pendingCounts;
    assert.equal(value(current), 6);
    a.activate();
    const other = await api.WritingStore.open(x.workspace.writing, from, assert.fail, watch);
    other.record(item, from, 16);
    await other.close();
    await transfer(a, b);
    b.activate();
    y.workspace.preserveCounts(current);
    await y.receive(() => true);
    draft.receive(y.workspace.resumeCounts(), current);
    assert.equal(value(y.workspace.get(api.WRITING)), 16);
    assert.equal(value(JSON.parse(await fs.readFile(y.workspace.writingRecovery, 'utf8')).content), 6);
    await watch.tick(30000);
    assert.equal(value(y.workspace.get(api.WRITING)), 16);
    await draft.close();
    await y.close();
    a.activate();
    await x.close();
  }
);

test('asynchronous typing stages promptly but never publishes on every short pause, and bounds the longest delay', async () => {
  const watch = clock(),
    stages = [],
    saves = [];
  const store = await api.WritingStore.open(
    {
      asyncMode: true,
      loadOrCreate: async (s) => s,
      stage: (s) => stages.push(value(s)),
      write: async (s) => saves.push(value(s)),
      writeOnPageHide: assert.fail,
    },
    from,
    assert.fail,
    watch
  );
  for (let i = 0; i < 31; i++) {
    store.record(item, from, 1);
    await watch.tick(2000);
    if (i < 29) assert.equal(saves.length, 0);
  }
  assert.ok(stages.length >= 28);
  assert.deepEqual(saves, [30]);
  await watch.tick(8200);
  assert.deepEqual(saves, [30, 31]);
  await watch.tick(60000);
  assert.equal(saves.length, 2);
  await store.close();
});
