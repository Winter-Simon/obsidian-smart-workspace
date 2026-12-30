import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import native from 'node:fs';
import { join } from 'node:path';
import { desktopVault } from './support/desktop-vault.mjs';
import { api, pair, open, create, from, transfer, transport, tree, writing } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const fields = () => new Map([[api.SETTINGS, api.portableSettings({})]]);
const count = (n) => JSON.stringify({ ...writing, files: [{ ...writing.files[0], days: { [from]: [n, 0] } }] });
async function seed(vault) {
  let lines = Object.freeze([]);
  const s = new api.TodoStore({
    readAll: async () => lines,
    appendAndRead: async (_id, raw) => (lines = Object.freeze([...lines, raw])),
  });
  await s.execute(
    'test',
    'c',
    { kind: 'create', input: { todoId: 'a', title: 'a', scheduledDate: from, projectId: 'P' } },
    null
  );
  for (let i = 0; i < 145; i++)
    await s.execute(
      'test',
      'e' + i,
      { kind: 'patch', todoId: 'a', patch: { description: '文'.repeat(155) + i } },
      s.revision('a')
    );
  const { manifest, parts } = api.createNamed(lines, fields(), null);
  await fs.mkdir(join(transport(vault), 'history'), { recursive: true });
  for (const [i, part] of manifest.parts.entries()) await fs.writeFile(join(transport(vault), part.path), parts[i]);
  await fs.writeFile(join(transport(vault), 'manifest.json'), api.seal(manifest));
  return manifest;
}
const manifest = async (v) => JSON.parse(await fs.readFile(join(transport(v), 'manifest.json'), 'utf8'));
const edit = (env, n, width = 0) =>
  env.runtime.submit({
    commandId: 'title' + n,
    expectedHeads: env.runtime.revision('a'),
    request: { kind: 'patch', todoId: 'a', patch: { description: '长'.repeat(width) + n } },
  });

test(
  'a v2 reader can be offline over multiple automatic cuts, resume and return to the original writer',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const initial = await seed(a);
    const one = await open(a);
    await transfer(a, b);
    const two = await open(b);
    assert.equal(two.workspace.revision, initial.tip);
    const oldTree = await tree(transport(b));
    a.activate();
    await edit(one, 1);
    const upgraded = await manifest(a);
    assert.equal(upgraded.format, 3);
    assert.equal(upgraded.id, initial.id);
    assert.ok(upgraded.parts.some((p) => p.path === 'todos.json'));
    assert.equal(
      upgraded.parts.some((p) => p.path.startsWith('history/todos-')),
      false
    );
    assert.deepEqual(await tree(join(one.workspace.disk.localFolder, 'previous-v2')), oldTree);
    for (let i = 2; i <= 8; i++) await edit(one, i, 26000);
    const newer = await manifest(a);
    assert.notEqual(
      newer.parts.find((p) => p.path === 'todos.json').sha256,
      upgraded.parts.find((p) => p.path === 'todos.json').sha256
    );
    const selected = one.runtime.query.get('a');
    const after = await tree(transport(a));
    assert.ok(!Object.keys(after).some((k) => k.startsWith('history')));
    await transfer(a, b);
    b.activate();
    const required = join(transport(b), 'todos.json'),
      buf = await fs.readFile(required);
    await fs.writeFile(required, buf.subarray(0, -10));
    await assert.rejects(two.receive(() => true));
    assert.equal(two.workspace.revision, initial.tip);
    assert.deepEqual(await tree(two.workspace.exportVerified()), oldTree);
    await fs.writeFile(required, buf);
    await two.receive(() => true);
    assert.deepEqual(await tree(join(two.workspace.disk.localFolder, 'previous-v2')), oldTree);
    assert.deepEqual(two.runtime.query.get('a'), selected);
    await two.receive(() => true);
    await create(two, 'b');
    await two.close();
    await transfer(b, a);
    a.activate();
    await one.receive(() => true);
    assert.deepEqual(one.runtime.query.get('a'), selected);
    assert.equal(one.runtime.query.get('b').title, 'Task b');
    await one.close();
    const cold = await open(a);
    assert.deepEqual(cold.runtime.query.get('a'), selected);
    assert.equal(cold.runtime.query.read().length, 2);
    await cold.close();
  }
);

test('unchanged daily writing totals no longer generate permanent revision files after a cut', () => {
  let image = api.createNamed([], fields(), null);
  const writer = '62b45f9d-6bc1-4350-95a6-1ceec067a877';
  for (let n = 1; n <= 2400; n++) {
    image = api.updateNamed(image, { path: api.WRITING, content: count(n) }, { writer }).next;
    assert.equal(
      image.manifest.parts.some((p) => p.path.startsWith('history/')),
      false,
      'revision ' + n
    );
    if (n === 128) assert.equal(image.manifest.format, 3);
  }
  assert.deepEqual(image.manifest.proof.retired, []);
  assert.equal(image.manifest.format, 3);
  assert.ok(image.manifest.parts.length <= 3);
  assert.ok(image.manifest.recent.length <= 256);
  const state = api.readProjection(api.readStoredManifest(api.seal(image.manifest)), image.parts);
  assert.equal(state.files.get(api.WRITING), count(2400));
  assert.ok(state.revisions.size <= 768);
});

for (const phase of ['snapshot', 'manifest', 'receipt', 'retire'])
  test('a cut interrupted at ' + phase + ' preserves the verified state and can reopen', windows, async (t) => {
    const { a } = await pair(t);
    const initial = await seed(a);
    const env = await open(a);
    const old = env.runtime.query.get('a');
    const target = phase === 'retire' ? 'unlinkSync' : phase === 'snapshot' ? 'openSync' : 'renameSync';
    let injected = false;
    const orig = native[target];
    const fault = t.mock.method(native, target, (...args) => {
      const path = String(args[target === 'renameSync' ? 1 : 0]);
      if (
        !injected &&
        (phase === 'retire'
          ? path.startsWith(join(transport(a), 'history', 'todos-'))
          : phase === 'receipt'
            ? path === join(env.workspace.disk.localFolder, 'verified.json')
            : phase === 'snapshot'
              ? path === join(transport(a), 'todos.json') && args[1] === 'wx'
              : path === join(transport(a), 'manifest.json'))
      ) {
        injected = true;
        throw Object.assign(Error('simulated disk interruption'), { code: 'ENOSPC' });
      }
      return orig(...args);
    });
    await edit(env, 1234).catch(() => {});
    fault.mock.restore();
    assert.equal(injected, true);
    await env.close();
    const cold = await open(a);
    const saved = cold.runtime.query.get('a');
    if (cold.workspace.revision === initial.tip) assert.deepEqual(saved, old);
    else assert.equal(saved.description, '1234');
    assert.equal(cold.runtime.query.read().length, 1);
    await edit(cold, 5678);
    await cold.close();
    const check = await open(a);
    assert.equal(check.runtime.query.get('a').description, '5678');
    await check.close();
  });

test('a previous writer returns beyond the entire recent proof window, while a genuine fork is blocked', async () => {
  const a = '2f2b7729-90d5-43e6-96dc-ddf526d5f8d1';
  const b = '9d22207f-1d09-45fc-86ed-9c20a26c3e2d';
  const write = (image, n, writer) => api.updateNamed(image, { path: api.WRITING, content: count(n) }, { writer }).next;
  const checked = (img) => api.readProjection(api.readStoredManifest(api.seal(img.manifest)), img.parts);
  let img = api.createNamed([], fields(), null);
  for (let n = 1; n <= 500; n++) img = write(img, n, a);
  const old = checked(img);
  const branch = checked(write(img, 3000, a));
  for (let n = 501; n <= 1800; n++) img = write(img, n, b);
  const next = checked(img);
  assert.ok(!img.manifest.recent.includes(old.tip));
  assert.doesNotThrow(() => api.checkLineage(next, old));
  assert.throws(() => api.checkLineage(next, branch), { code: 'fork' });
  assert.throws(() => api.checkLineage(old, next), { code: 'rollback' });
  assert.doesNotThrow(() => api.checkLineage(checked(write(img, 1801, a)), next));
});

test('a cold receiver will not sign off a checkpoint that omits a previously confirmed root', windows, async (t) => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'original');
  await env.close();
  await transfer(a, b);
  const old = await open(b);
  await old.close();
  const original = api.inspectDirectory(b.options.vaultRoot).image;
  const mock = await seed({ local: (path) => a.local('other/' + path) });
  assert.equal(mock.format, 2);
  const fake = api.inspectDirectory(a.local('other')).image;
  const lines = fake.state.commands.slice();
  const store = new api.TodoStore({
    readAll: async () => Object.freeze(lines.slice()),
    append: async (_id, raw) => lines.push(raw),
  });
  await store.refresh();
  const raw = store.checkpoint();
  const writer = '62b45f9d-6bc1-4350-95a6-1ceec067a877';
  const m = {
    ...fake,
    manifest: { ...fake.manifest, id: original.manifest.id, tip: original.manifest.tip },
    state: {
      ...fake.state,
      id: original.state.id,
      tip: original.state.tip,
      revisions: original.state.revisions,
    },
  };
  await store.execute('test', 'next', { kind: 'patch', todoId: 'a', patch: { title: 'New' } }, store.revision('a'));
  const n = api.updateNamed(m, { todo: lines.at(-1) }, { writer, checkpoint: () => raw }).next;
  assert.throws(() => api.checkLineage(n.state, original.state), { code: 'fork' });
});

test('a legacy paired device change is settled before its confirmed tip leaves the window', windows, async (t) => {
  const { a } = await pair(t);
  const start = await open(a, { create: true });
  await create(start, 'original');
  const folder = start.workspace.disk.localFolder;
  const initial = api.inspectDirectory(a.options.vaultRoot).image;
  await start.close();
  const before = JSON.stringify({ device: 'earlier' });
  const after = JSON.stringify({ device: 'paired' });
  await fs.writeFile(
    join(folder, 'device.json'),
    JSON.stringify({ swPrivateChange: 1, tip: initial.manifest.tip, before, after })
  );
  const writer = '19c3f14e-2bb3-4a68-86ee-848ef7a81511';
  let image = initial;
  for (let n = 1; n <= 500; n++)
    image = api.updateNamed(image, { path: api.WRITING, content: count(n) }, { writer }).next;
  await fs.mkdir(join(transport(a), 'history'), { recursive: true });
  for (const [i, p] of image.manifest.parts.entries()) await fs.writeFile(join(transport(a), p.path), image.parts[i]);
  await fs.writeFile(join(transport(a), 'manifest.json'), api.seal(image.manifest));
  const cold = await open(a);
  assert.equal(cold.workspace.disk.readPrivate('device.json'), after);
  assert.equal(await fs.readFile(join(folder, 'device.json'), 'utf8'), after);
  await cold.close();
});

test('an interrupted cut must not touch any mixed directory containing an unrelated extra file', windows, async (t) => {
  const { a } = await pair(t);
  await seed(a);
  const env = await open(a);
  const orig = native.renameSync;
  let once = true;
  const inject = t.mock.method(native, 'renameSync', (...args) => {
    if (once && args[1] === join(transport(a), 'manifest.json')) {
      once = false;
      throw Error('stopped just before publication');
    }
    return orig(...args);
  });
  await assert.rejects(edit(env, 1));
  inject.mock.restore();
  assert.equal(once, false);
  await env.close();
  const extra = join(transport(a), 'todos-copy.json');
  await fs.writeFile(extra, 'unrelated');
  const preserved = await tree(transport(a));
  await assert.rejects(open(a));
  assert.deepEqual(Object.keys(await tree(transport(a))).sort(), Object.keys(preserved).sort());
  assert.deepEqual(await tree(transport(a)), preserved);
  await fs.unlink(extra);
  const cold = await open(a);
  assert.equal(cold.runtime.query.read().length, 1);
  await cold.close();
});

test('a second 2.1.x todo folder blocks live and cold writes without losing the confirmed workspace', windows, async (t) => {
  const { a, b, dir } = await pair(t);
  const legacy = await b.open(api);
  await create(legacy, 'old-only');
  await legacy.runtime.close();
  await seed(a);
  const live = await open(a);
  await edit(live, 1);
  const confirmed = await tree(transport(a));
  const revision = live.workspace.revision;
  const tasks = live.runtime.query.read();
  assert.ok(confirmed['todos.json']);

  // A 2.1.x receiver can create its own todos/ alongside the new files.
  // The sync client can send that tree back even while this device is open.
  await fs.cp(join(transport(b), 'todos'), join(transport(a), 'todos'), { recursive: true });
  const mixed = await tree(transport(a));
  await assert.rejects(live.receive(() => true), { code: 'conflict' });
  assert.equal(live.workspace.revision, revision);
  await assert.rejects(edit(live, 2));
  await live.close();
  await assert.rejects(open(a), { code: 'conflict' });
  assert.deepEqual(await tree(transport(a)), mixed);

  const copy = api.exportVerified(a.options.vaultRoot);
  assert.deepEqual(await tree(copy), confirmed);
  const fresh = await desktopVault(dir, 'recovered', 'clean-user');
  await fs.cp(copy, transport(fresh), { recursive: true });
  const restored = await open(fresh);
  assert.equal(restored.workspace.revision, revision);
  assert.deepEqual(restored.runtime.query.read(), tasks);
  await edit(restored, 3);
  await restored.close();
  const reopened = await open(fresh);
  assert.equal(reopened.runtime.query.get('a').description, '3');
  assert.deepEqual(await tree(transport(a)), mixed);
  await reopened.close();
});

test('unproven old read-only devices cannot sign off a new branch after the proof window', () => {
  const writer = '19c3f14e-2bb3-4a68-86ee-848ef7a81511';
  let image = api.createNamed([], fields(), null);
  const advance = (n) => (image = api.updateNamed(image, { path: api.WRITING, content: count(n) }, { writer }).next);
  for (let n = 1; n <= 450; n++) advance(n);
  const reader = api.readProjection(image.manifest, image.parts);
  for (let n = 451; n <= 980; n++) advance(n);
  const current = api.readProjection(image.manifest, image.parts);
  assert.throws(() => api.checkLineage(current, reader), { code: 'fork' });
});

test('two independent edits queued across a cut each commit once and return stable receipts', windows, async (t) => {
  const { a } = await pair(t);
  await seed(a);
  const env = await open(a);
  const commands = ['x', 'y'].map((id) => ({
    commandId: env.runtime.commandId('pending-' + id),
    expectedHeads: null,
    request: {
      kind: 'create',
      input: { todoId: id, title: 'queue ' + id, scheduledDate: from, projectId: 'P' },
    },
  }));
  const receipts = await Promise.all(commands.map((c) => env.runtime.submit(c)));
  for (const [i, command] of commands.entries()) assert.deepEqual(await env.runtime.submit(command), receipts[i]);
  await env.close();
  const cold = await open(a);
  assert.deepEqual(
    cold.runtime.query
      .read()
      .map((t) => t.todoId)
      .sort(),
    ['a', 'x', 'y']
  );
  await cold.close();
});

test('a cut can be interrupted after receipt, then a checked newer peer can take over', windows, async (t) => {
  const { a, b } = await pair(t);
  await seed(a);
  const env = await open(a);
  const orig = native.unlinkSync;
  let once = true;
  const inject = t.mock.method(native, 'unlinkSync', (...args) => {
    if (once && String(args[0]).endsWith('checkpoint-pending.json')) {
      once = false;
      throw Error('stopped after receipt');
    }
    return orig(...args);
  });
  await edit(env, 1).catch(() => {});
  inject.mock.restore();
  assert.equal(once, false);
  await env.close();
  await transfer(a, b);
  const peer = await open(b);
  assert.equal(peer.runtime.query.get('a').description, '1');
  await edit(peer, 2);
  await peer.close();
  await transfer(b, a);
  const cold = await open(a);
  assert.equal(cold.runtime.query.get('a').description, '2');
  assert.equal((await fs.readdir(cold.workspace.disk.localFolder)).includes('checkpoint-pending.json'), false);
  await cold.close();
});

test(
  'a failed v2 archive write keeps the original live and does not accumulate failed local copies',
  windows,
  async (t) => {
    const { a } = await pair(t);
    await seed(a);
    const before = await tree(transport(a));
    const env = await open(a),
      folder = env.workspace.disk.localFolder;
    const original = native.openSync;
    let used = false;
    const inject = t.mock.method(native, 'openSync', (...args) => {
      const path = String(args[0]);
      if (path.startsWith(join(folder, 'retain-')) && path.endsWith('manifest.json') && args[1] === 'wx') {
        used = true;
        throw Object.assign(Error('full'), { code: 'ENOSPC' });
      }
      return original(...args);
    });
    await assert.rejects(edit(env, 1));
    inject.mock.restore();
    assert.equal(used, true);
    assert.deepEqual(await tree(transport(a)), before);
    assert.deepEqual(
      (await fs.readdir(folder)).filter((name) => name.startsWith('retain-')),
      []
    );
    await env.close();
    const retry = await open(a);
    await edit(retry, 2);
    assert.deepEqual(await tree(join(folder, 'previous-v2')), before);
    await retry.close();
  }
);

test(
  'a new task does not replay identical already verified focus documents, but a focus change is always checked',
  windows,
  async (t) => {
    const { focus } = await import('./support/portable.mjs');
    const { a, b } = await pair(t);
    const one = await open(a, { create: true });
    const sessions = new api.FocusStore(one.adapter);
    await sessions.archive(focus);
    await transfer(a, b);
    const two = await open(b);
    a.activate();
    await create(one, 'new1');
    await transfer(a, b);
    b.activate();
    const history = t.mock.method(api.FocusStore.prototype, 'history');
    await two.receive(() => true);
    assert.equal(history.mock.callCount(), 0);
    assert.equal(two.runtime.query.get('new1').title, 'Task new1');
    a.activate();
    await sessions.archive({ ...focus, subject: 'updated' });
    await transfer(a, b);
    b.activate();
    await two.receive(() => true);
    assert.ok(history.mock.callCount() >= 1);
    history.mock.restore();
    assert.equal((await new api.FocusStore(two.adapter).history())[0].subject, 'updated');
    await two.close();
    a.activate();
    await one.close();
  }
);

test('exact-byte reuse cannot leak a mutable prior map, conceal changed bytes, or skip a visiting reader', () => {
  const image = api.createNamed([], fields(), null);
  const expected = image.state.files.get(api.SETTINGS);
  image.state.files.set(api.SETTINGS, '{}');
  image.state.files.set('extra', '{}');
  const decoded = api.readProjection(image.manifest, image.parts, undefined, image.state);
  assert.equal(decoded.files.get(api.SETTINGS), expected);
  assert.equal(decoded.files.has('extra'), false);
  assert.notEqual(decoded.files, image.state.files);
  const visited = [];
  api.readProjection(image.manifest, image.parts, (k, v) => visited.push([k, v]), decoded);
  assert.deepEqual(visited, [[api.SETTINGS, expected]]);
  const corrupt = image.parts.map((p) => Buffer.from(p));
  corrupt[0][1] ^= 1;
  assert.throws(() => api.readProjection(image.manifest, corrupt, undefined, decoded), {
    code: 'incomplete',
  });
});

test(
  'new deferred vaults keep fixed names through repeated cuts, an oversized row and a handoff',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const first = await open(a, { create: true, deferCreation: true });
    assert.equal(first.workspace.disk.provisional, true);
    await create(first, 'a');
    const seed = await manifest(a);
    assert.equal(seed.format, 3);
    const names = new Set(seed.parts.map((p) => p.path));
    await transfer(a, b);
    const peer = await open(b);
    a.activate();
    let cuts = 0,
      prior;
    const check = async () => {
      const m = await manifest(a);
      assert.deepEqual(m.proof.retired, []);
      const snap = m.parts.find((p) => p.path === 'todos.json');
      if (snap && snap.sha256 !== prior) {
        cuts++;
        prior = snap.sha256;
        names.add('todos.json');
      }
      assert.deepEqual(new Set(m.parts.map((p) => p.path)), names);
      return m;
    };
    for (let i = 1; i <= 136; i++) {
      await first.runtime.submit({
        commandId: 'toggle-' + i,
        expectedHeads: first.runtime.revision('a'),
        request: {
          kind: i % 2 ? 'complete' : 'cancel-completion',
          todoId: 'a',
          targetId: 'a',
          ...(i % 2 ? { completed: true } : {}),
          at: new Date(Date.UTC(2026, 11, 28, 13, 0, i)).toISOString(),
        },
      });
      await check();
    }
    assert.ok(cuts >= 1);
    await edit(first, 1, 50000);
    const large = await check();
    assert.ok(large.parts.find((p) => p.path === 'todos.jsonl').bytes > api.JOURNAL_BYTES);
    assert.equal((await first.workspace.log.readAll()).length, 1);
    await edit(first, 2);
    await check();
    assert.ok(cuts >= 3);
    assert.equal(first.runtime.query.get('a').completed, false);
    const records = await fs.readdir(first.workspace.disk.localFolder);
    assert.equal(
      records.some((p) => p.startsWith('previous-') || p.endsWith('-pending.json')),
      false
    );
    assert.equal(records.filter((p) => p.startsWith('verified-')).length, names.size);
    assert.deepEqual(new Set(Object.keys(await tree(transport(a)))), new Set([...names, 'manifest.json']));
    await transfer(a, b);
    b.activate();
    await peer.receive(() => true);
    assert.deepEqual(peer.runtime.query.get('a'), first.runtime.query.get('a'));
    await edit(peer, 3);
    await peer.close();
    await transfer(b, a);
    a.activate();
    await first.receive(() => true);
    assert.equal(first.runtime.query.get('a').description, '3');
    await first.close();
    const cold = await open(a);
    assert.equal(cold.runtime.query.get('a').description, '3');
    assert.equal(cold.runtime.query.read().length, 1);
    await cold.close();
  }
);
