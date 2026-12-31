import assert from 'node:assert/strict';
import { test } from 'node:test';
import timers from 'node:timers';
import native from 'node:fs';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { api, pair, open, transfer, transport, tree } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const load = (v, name) => fs.readFile(join(transport(v), name), 'utf8');
const manifest = async v => JSON.parse(await load(v, 'manifest.json'));
const page = y => 'history/todos-' + y + '.json';
let id = 0;
const put = (env, request) =>
  env.runtime.submit({
    commandId: env.runtime.commandId('op' + ++id),
    request,
    expectedHeads: request.todoId ? env.runtime.revision(request.todoId) : null,
  });
const add = (env, todoId, description = '') =>
  put(env, {
    kind: 'create',
    input: {
      todoId,
      title: 'Markdown ' + todoId,
      description,
      scheduledDate: '2019-01-10',
      projectId: 'read',
    },
  });
const done = (env, todoId, y) =>
  put(env, { kind: 'complete', todoId, targetId: todoId, completed: true, at: y + '-05-01T10:00:00.000Z' });
const clear = (env, todoId) =>
  put(env, { kind: 'cancel-completion', todoId, targetId: todoId, at: '2026-12-28T12:00:00.000Z' });
async function setup(a) {
  const env = await open(a, { create: true });
  await add(env, 'a', '早年记录📚\n序号一');
  await put(env, {
    kind: 'add-child',
    todoId: 'a',
    parentId: 'a',
    child: { todoId: 'aa', title: '章节' },
    at: '2020-04-30T05:00:00.000Z',
  });
  await done(env, 'a', 2020);
  await add(env, 'b');
  await done(env, 'b', 2021);
  return env;
}
const firstCut = async a => {
  const env = await setup(a);
  await add(env, 'big', '汉'.repeat(25000));
  assert.ok((await manifest(a)).parts.some(p => p.path === page(2020)));
  return env;
};

test(
  'an actual journal cut publishes plain years, a receiver refuses partial transfers and restores one edited item',
  windows,
  async t => {
    const { a, b } = await pair(t);
    const first = await firstCut(a);
    const expected = first.runtime.query.store.snapshot();
    const original = await tree(transport(a));
    await transfer(a, b);
    const second = await open(b);
    assert.deepEqual(second.runtime.query.store.snapshot(), expected);
    assert.deepEqual(await tree(transport(b)), original);
    await clear(second, 'a');
    await add(second, 'next', '文'.repeat(26000));
    assert.equal(second.runtime.query.get('a').completed, false);
    assert.equal(second.runtime.query.read().length, 4);
    assert.equal(await load(b, page(2021)), await load(a, page(2021)));
    await transfer(b, a);
    a.activate();
    const year = await load(a, page(2021));
    await fs.writeFile(join(transport(a), page(2021)), year.slice(0, -1));
    await assert.rejects(first.receive(() => true));
    assert.deepEqual(first.runtime.query.store.snapshot(), expected);
    await fs.writeFile(join(transport(a), page(2021)), year);
    await first.receive(() => true);
    assert.deepEqual(first.runtime.query.store.snapshot(), second.runtime.query.store.snapshot());
    await first.close();
    const reopened = await open(a);
    assert.equal(reopened.runtime.query.read({ reviewDate: '2020-05-01' }).length, 0);
    assert.deepEqual(reopened.runtime.query.store.snapshot(), second.runtime.query.store.snapshot());
    await reopened.close();
    await second.close();
  }
);

test(
  'idle maintenance requires a local write, never publishes a reader change and only rewrites the affected year',
  windows,
  async t => {
    const { a, b } = await pair(t);
    const env = await setup(a);
    assert.equal(await env.runtime.maintainHistory(), true);
    const before = await manifest(a);
    const preserved = await fs.stat(join(transport(a), page(2021)), { bigint: true });
    assert.equal(await env.runtime.maintainHistory(), false);
    assert.equal((await manifest(a)).tip, before.tip);
    await transfer(a, b);
    const peer = await open(b);
    assert.equal(await peer.runtime.maintainHistory(), false);
    assert.deepEqual(await tree(transport(a)), await tree(transport(b)));
    a.activate();
    await clear(env, 'a');
    assert.equal(env.runtime.query.get('a').completed, false);
    assert.equal(await load(a, page(2020)), await load(b, page(2020)));
    const changed = await manifest(a);
    assert.deepEqual(
      changed.parts.filter(p => before.parts.find(q => q.path === p.path)?.sha256 !== p.sha256).map(p => p.path),
      ['todos.jsonl']
    );
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.equal(await peer.runtime.maintainHistory(), false);
    assert.equal(peer.runtime.query.get('a').completed, false);
    a.activate();
    assert.equal(await env.runtime.maintainHistory(), true);
    await assert.rejects(load(a, page(2020)), { code: 'ENOENT' });
    assert.equal((await fs.stat(join(transport(a), page(2021)), { bigint: true })).mtimeNs, preserved.mtimeNs);
    await done(env, 'a', 2020);
    assert.equal(await env.runtime.maintainHistory(), true);
    assert.ok((await manifest(a)).proof.retired.every(p => p.path !== page(2020)));
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.deepEqual(env.runtime.query.store.snapshot(), peer.runtime.query.store.snapshot());
    await peer.close();
    await env.close();
    const cold = await open(b);
    assert.deepEqual(
      cold.runtime.query.read({ reviewDate: '2020-05-01' }).map(t => t.todoId),
      ['a']
    );
    await cold.close();
  }
);

test('closing or suspending a writer prevents scheduled history maintenance', windows, async t => {
  const { a } = await pair(t);
  const env = await setup(a);
  const before = await tree(transport(a));
  env.runtime.pauseWrites();
  assert.equal(await env.runtime.maintainHistory(), false);
  await env.close();
  assert.equal(await env.runtime.maintainHistory(), false);
  assert.deepEqual(await tree(transport(a)), before);
});

const indexName = 'todo-history-index.json';
test(
  'the disposable local date/byte index is bound to verified archive bytes and can be rebuilt offline',
  windows,
  async t => {
    const { a, b } = await pair(t);
    let env = await setup(a);
    await env.runtime.maintainHistory();
    const folder = env.workspace.disk.localFolder;
    const file = join(folder, indexName);
    const original = await tree(transport(a));
    const data = env.runtime.query.store.snapshot();
    const raw = await fs.readFile(file, 'utf8');
    const index = JSON.parse(raw);
    assert.equal(index.id, env.workspace.id);
    assert.ok(raw.includes('2019-01-10') && raw.includes('2020-05-01'));
    assert.ok(!raw.includes('早年记录') && !raw.includes('Markdown'));
    assert.deepEqual(
      Object.keys(original).filter(p => p.includes('index')),
      []
    );
    await env.close();
    env = await open(a);
    const [root] = env.runtime.query.store.state.todos.values();
    assert.equal(typeof Object.getOwnPropertyDescriptor(root, 'description').get, 'function');
    assert.equal(typeof Object.getOwnPropertyDescriptor(root, 'completionUndo').get, 'function');
    assert.equal(env.runtime.query.progress({ projectId: 'read' }).completed, 2);
    assert.equal(env.runtime.query.read({ reviewDate: '2020-05-01' })[0].description, '早年记录📚\n序号一');
    assert.deepEqual(env.runtime.query.store.snapshot(), data);
    await env.close();
    for (const bad of [null, '{', '{}', raw.replace('2020-05-01', '2023-12-12'), raw.replace(index.id, 'other')]) {
      if (bad === null) await fs.unlink(file);
      else await fs.writeFile(file, bad);
      env = await open(a);
      assert.deepEqual(env.runtime.query.store.snapshot(), data);
      assert.equal(await fs.readFile(file, 'utf8'), raw);
      await env.close();
      assert.deepEqual(await tree(transport(a)), original);
    }
    await fs.unlink(file);
    await fs.mkdir(file);
    env = await open(a);
    assert.deepEqual(env.runtime.query.store.snapshot(), data);
    await clear(env, 'a');
    await env.close();
    await transfer(a, b);
    const peer = await open(b);
    assert.equal(peer.runtime.query.get('a').completed, false);
    assert.equal(peer.runtime.query.get('b').completed, true);
    await peer.close();
  }
);

test(
  'a large live snapshot can accept a burst of large lines before one idle checkpoint; hard limits still hold',
  windows,
  async t => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    await add(env, 'wide', '图'.repeat(390000));
    await add(env, 'test');
    const initial = await manifest(a);
    const base = initial.parts.find(p => p.path === 'todos.json');
    assert.ok(base.bytes > 1024 * 1024);
    const patch = description => put(env, { kind: 'patch', todoId: 'test', patch: { description } });
    await patch('读'.repeat(24000));
    await patch('short');
    await patch('again');
    const burst = await manifest(a);
    assert.equal(burst.parts.find(p => p.path === 'todos.json').sha256, base.sha256);
    assert.ok(burst.parts.find(p => p.path === 'todos.jsonl').bytes > 128 * 1024);
    await transfer(a, b);
    const peer = await open(b);
    assert.equal(peer.runtime.query.get('test').description, 'again');
    assert.equal(await peer.runtime.maintainHistory(), false);
    a.activate();
    assert.equal(await env.runtime.maintainHistory(), true);
    const clean = await manifest(a);
    assert.ok(clean.parts.find(p => p.path === 'todos.jsonl').bytes < 100);
    await patch('读'.repeat(360000));
    await patch('final');
    const after = await manifest(a);
    assert.notEqual(
      after.parts.find(p => p.path === 'todos.json').sha256,
      clean.parts.find(p => p.path === 'todos.json').sha256
    );
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.deepEqual(peer.runtime.query.store.snapshot(), env.runtime.query.store.snapshot());
    await peer.close();
    await env.close();
  }
);

test(
  'repeated edits on a large base fold to one bounded, replaceable JSONL head with no rewrite of other roots',
  windows,
  async t => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    await add(env, 'small', 'old');
    await add(env, 'wide', '量'.repeat(375000));
    const patch = description => put(env, { kind: 'patch', todoId: 'small', patch: { description } });
    await patch('first');
    const base = await load(a, 'todos.json');
    assert.ok(Buffer.byteLength(base) > 1024 * 1024);
    const ts = await fs.stat(join(transport(a), 'todos.json'), { bigint: true });
    await transfer(a, b);
    const peer = await open(b);
    for (let n = 1; n <= 3; n++) {
      a.activate();
      await patch('春'.repeat(22500));
      await patch('small ' + n);
      const cmd = {
        commandId: env.runtime.commandId('retry' + n),
        expectedHeads: env.runtime.revision('small'),
        request: { kind: 'patch', todoId: 'small', patch: { title: 'after ' + n } },
      };
      const receipt = await env.runtime.submit(cmd);
      assert.equal(await env.runtime.maintainHistory(), true);
      assert.equal((await fs.stat(join(transport(a), 'todos.json'), { bigint: true })).mtimeNs, ts.mtimeNs);
      assert.ok(base === (await load(a, 'todos.json')));
      const tail = await load(a, 'todos.jsonl');
      assert.ok(Buffer.byteLength(tail) < 128 * 1024);
      assert.equal(tail.trim().split('\n').length, 1);
      const header = JSON.parse(tail);
      assert.equal(header.changes, 1);
      assert.equal(header.base, api.hash(base));
      assert.equal(header.roots.length, 1);
      assert.equal(header.roots[0].todoId, 'small');
      const tip = env.workspace.revision;
      assert.deepEqual(await env.runtime.submit(cmd), receipt);
      assert.equal(env.workspace.revision, tip);
      await transfer(a, b);
      b.activate();
      await peer.receive(() => true);
      assert.equal(peer.runtime.query.get('small').description, 'small ' + n);
      assert.equal(peer.runtime.query.get('small').title, 'after ' + n);
      assert.deepEqual(peer.runtime.revision('small'), env.runtime.revision('small'));
    }
    await env.close();
    let cold = await open(a);
    assert.deepEqual(cold.runtime.query.store.snapshot(), peer.runtime.query.store.snapshot());
    await done(cold, 'small', 2021);
    assert.equal(await cold.runtime.maintainHistory(), true);
    assert.equal(JSON.parse(await load(a, 'todos.jsonl')).changes, undefined);
    assert.equal(JSON.parse(await load(a, page(2021))).records[0].todo.title, 'after 3');
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.deepEqual(peer.runtime.query.store.snapshot(), cold.runtime.query.store.snapshot());
    await peer.close();
    await cold.close();
  }
);

for (const phase of ['create-year', 'change-year', 'publish-manifest', 'local-receipt', 'retire-year']) {
  test(
    'an interrupted archive at ' + phase + ' recovers the entire accepted prefix without a duplicate',
    windows,
    async t => {
      const { a, b } = await pair(t);
      const env = await setup(a);
      if (phase !== 'create-year') {
        assert.equal(await env.runtime.maintainHistory(), true);
        if (phase === 'change-year')
          await put(env, { kind: 'patch', todoId: 'a', patch: { title: 'updated in 2020' } });
        else await clear(env, 'a');
      }
      const expected = env.runtime.query.store.snapshot();
      const heads = env.runtime.revision('a');
      const file = join(transport(a), page(2020));
      const target =
        phase === 'publish-manifest'
          ? join(transport(a), 'manifest.json')
          : phase === 'local-receipt'
            ? join(env.workspace.disk.localFolder, 'verified.json')
            : file;
      const method = phase === 'create-year' ? 'openSync' : phase === 'retire-year' ? 'unlinkSync' : 'renameSync';
      const original = native[method];
      let injected = false;
      const fault = t.mock.method(native, method, (...args) => {
        if (
          !injected &&
          String(args[method === 'renameSync' ? 1 : 0]) === target &&
          (method !== 'openSync' || args[1] === 'wx')
        ) {
          injected = true;
          throw Object.assign(Error('simulated disk full'), { code: 'ENOSPC' });
        }
        return original(...args);
      });
      try {
        await env.runtime.maintainHistory().catch(() => {});
      } finally {
        fault.mock.restore();
      }
      assert.equal(injected, true);
      await env.close();
      const cold = await open(a);
      assert.deepEqual(cold.runtime.query.store.snapshot(), expected);
      assert.deepEqual(cold.runtime.revision('a'), heads);
      assert.equal(cold.runtime.query.read().length, 2);
      await add(cold, 'after');
      await cold.runtime.maintainHistory();
      await transfer(a, b);
      const peer = await open(b);
      assert.deepEqual(peer.runtime.query.store.snapshot(), cold.runtime.query.store.snapshot());
      assert.equal(peer.runtime.query.read().length, 3);
      await peer.close();
      await cold.close();
    }
  );
}

test(
  'one oversized command after an idle incremental header does not rotate the header as a legacy command',
  windows,
  async t => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    await add(env, 'target');
    await add(env, 'base', '长'.repeat(370000));
    const patch = description => put(env, { kind: 'patch', todoId: 'target', patch: { description } });
    await patch('读'.repeat(22500));
    await patch('short');
    assert.equal(await env.runtime.maintainHistory(), true);
    const delta = await load(a, 'todos.jsonl');
    assert.equal(JSON.parse(delta).changes, 1);
    await transfer(a, b);
    const peer = await open(b);
    a.activate();
    const jumbo = '测'.repeat(400000);
    await patch(jumbo);
    assert.equal(env.runtime.query.get('target').description, jumbo);
    assert.ok((await load(a, 'todos.jsonl')).startsWith(delta));
    assert.ok(!(await manifest(a)).parts.some(p => p.path.endsWith('.jsonl') && p.path.startsWith('history/')));
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.equal(peer.runtime.query.get('target').description, jumbo);
    a.activate();
    await patch('small again');
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.deepEqual(peer.runtime.query.store.snapshot(), env.runtime.query.store.snapshot());
    await peer.close();
    await env.close();
  }
);

test('idle work does not outlive loss of focus or a sleep/resume gap', windows, async t => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await add(env, 'old');
  const original = timers.setTimeout;
  const scheduled = [];
  const timer = t.mock.method(timers, 'setTimeout', (handler, ms, ...args) => {
    if (ms < 2000 || ms > 60000) return original(handler, ms, ...args);
    scheduled.push({ handler, ms });
    return { unref() {} };
  });
  try {
    await done(env, 'old', 2017);
    const start = await tree(transport(a));
    const first = scheduled.at(-1);
    assert.ok(first.ms <= 10000);
    env.runtime.cancelMaintenance();
    first.handler();
    await env.runtime.refresh();
    assert.deepEqual(await tree(transport(a)), start);
    await add(env, 'second');
    const stale = scheduled.at(-1);
    const clock = t.mock.method(Date, 'now', () => new Date().getTime() + 600000);
    const before = await tree(transport(a));
    stale.handler();
    await env.runtime.refresh();
    clock.mock.restore();
    assert.deepEqual(await tree(transport(a)), before);
    await add(env, 'third');
    const fresh = scheduled.at(-1);
    env.runtime.allowMaintenance = () => false;
    fresh.handler();
    await env.runtime.refresh();
    assert.ok(!(await manifest(a)).parts.some(p => p.path === page(2017)));
    env.runtime.allowMaintenance = () => true;
    await add(env, 'fourth');
    scheduled.at(-1).handler();
    await env.runtime.refresh();
    assert.equal(JSON.parse(await load(a, page(2017))).records[0].todo.todoId, 'old');
    assert.equal(env.runtime.query.read().length, 4);
  } finally {
    timer.mock.restore();
    await env.close();
  }
});
