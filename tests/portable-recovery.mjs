import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import native from 'node:fs';
import { join } from 'node:path';
import { api, pair, open, create, ids, transfer, transport, tree, legacyTree, legacy, habit } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const raw = async (v) =>
  (await fs.readdir(transport(v)))
    .filter((p) => p.endsWith('.sws'))
    .sort()
    .reduce(
      async (prior, name) => Buffer.concat([await prior, await fs.readFile(join(transport(v), name))]),
      Promise.resolve(Buffer.alloc(0))
    );
function interruptRename(t, match, after = false) {
  let hit = false;
  const nativeRename = native.renameSync;
  const handle = t.mock.method(native, 'renameSync', (src, dst) => {
    if (hit || !match(src, dst)) return nativeRename(src, dst);
    hit = true;
    if (after) nativeRename(src, dst);
    throw Object.assign(Error('simulated I/O interruption'), { code: 'EIO' });
  });
  return () => {
    handle.mock.restore();
    assert.equal(hit, true, 'expected interruption point');
  };
}

test(
  'publishing an upgrade before a process exit cannot separate the original preferences and local clock',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    await legacy(a, 'journal-v1');
    const settings = { activeWorkspaceAppearance: { accentColor: '#123456', projectFolder: '材料' } };
    const original = await legacyTree(a);
    const resume = interruptRename(t, (_, dst) => dst === transport(a), true);
    await assert.rejects(open(a, { pluginData: settings }));
    resume();
    const recovered = await open(a);
    assert.deepEqual(ids(recovered), ['a']);
    assert.equal(recovered.pluginData.activeWorkspaceAppearance.accentColor, '#123456');
    assert.equal((await new api.FocusStore(recovered.adapter).active()).session.id, 'active000');
    assert.deepEqual(await legacyTree(a), original);
    await recovered.close();
    await transfer(a, b);
    const other = await open(b);
    assert.equal(await new api.FocusStore(other.adapter).active(), null);
    assert.notEqual(other.pluginData.activeWorkspaceAppearance.accentColor, '#123456');
    assert.equal(other.pluginData.activeWorkspaceAppearance.projectFolder, '材料');
    await other.close();
  }
);

test('a live local lock blocks the writer, a dead owner is recoverable, neither changes data', windows, async (t) => {
  const { a } = await pair(t);
  const first = await open(a, { create: true });
  await create(first, 'a');
  const lock = join(first.workspace.disk.localFolder, 'write.lock');
  await first.close();
  const before = await tree(transport(a));
  await fs.mkdir(lock);
  const owner = join(lock, 'owner.json');
  const set = (pid) => fs.writeFile(owner, api.canonical({ pid, token: '35a1043a-1805-4715-9d22-27a1d37ebb28' }));
  await set(process.pid);
  await assert.rejects(open(a), { code: 'busy' });
  await set(2147483647);
  const recovered = await open(a);
  assert.deepEqual(await tree(transport(a)), before);
  await create(recovered, 'b');
  await recovered.close();
  const again = await open(a);
  assert.deepEqual(ids(again), ['a', 'b']);
  await again.close();
});

for (const boundary of ['tail', 'manifest', 'mirror', 'receipt', 'accepted'])
  test('crash before/after ' + boundary + ' leaves a verified prefix and a resumable handoff', windows, async (t) => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    await create(env, 'a');
    const prior = await tree(transport(a));
    const local = env.workspace.disk.localFolder;
    const resume = interruptRename(
      t,
      (_, dst) => {
        if (boundary === 'tail') return dst === join(transport(a), 'part-000001.sws');
        if (boundary === 'manifest') return dst === join(transport(a), 'manifest.json');
        if (boundary === 'mirror') return dst.startsWith(local) && dst.endsWith('.sws');
        return dst === join(local, 'verified.json');
      },
      boundary === 'accepted'
    );
    await assert.rejects(create(env, 'b'));
    resume();
    await assert.rejects(env.workspace.habits.compareAndWrite(0, habit));
    const received = await tree(transport(a));
    const protectedCopy = env.workspace.exportVerified();
    assert.deepEqual(await tree(protectedCopy), boundary === 'accepted' ? received : prior);
    await env.close();
    if (boundary === 'manifest') {
      await assert.rejects(open(a), { code: 'incomplete' });
      assert.deepEqual(await tree(transport(a)), received);
      await fs.cp(protectedCopy, transport(a), { recursive: true });
    }
    const ready = await open(a);
    const expected = boundary === 'tail' || boundary === 'manifest' ? ['a'] : ['a', 'b'];
    assert.deepEqual(ids(ready), expected);
    await create(ready, 'continued');
    await ready.close();
    await transfer(a, b);
    const last = await open(b);
    assert.deepEqual(ids(last), [...expected, 'continued']);
    await last.close();
  });

test('a staged but unconfirmed longer tail does not prevent restoring the verified version', windows, async (t) => {
  const { a, b } = await pair(t);
  const first = await open(a, { create: true });
  await create(first, 'a');
  await first.close();
  await transfer(a, b);
  const receiving = await open(b);
  const resume = interruptRename(t, (_, dst) => dst === join(receiving.workspace.disk.localFolder, 'verified.json'));
  await assert.rejects(create(receiving, 'b'));
  resume();
  await receiving.close();
  const protectedCopy = api.exportVerified(b.options.vaultRoot);
  assert.deepEqual(await tree(protectedCopy), await tree(transport(a)));
  // No branch has been acknowledged since A. A local staging file cannot
  // select an alternate branch for acceptance, or obstruct restoration of A.
  await transfer(a, b);
  const restored = await open(b);
  restored.workspace.check(true);
  assert.deepEqual(ids(restored), ['a']);
  await restored.close();
});

test(
  'frozen segments, multi-byte splices and changed old parts are checked before subsequent writes',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    const path = '.smart-workspace/project-tasks/large.md';
    const first = '甲'.repeat(200000) + '🚉' + '乙'.repeat(100000);
    await env.adapter.write(path, first);
    const stable = await fs.readFile(join(transport(a), 'part-000001.sws'));
    assert.ok(stable.length === api.PART_BYTES);
    const next = first.replace('🚉', '🚆');
    await env.adapter.write(path, next);
    assert.ok((await raw(a)).length < Buffer.byteLength(first) + 5000);
    assert.deepEqual(await fs.readFile(join(transport(a), 'part-000001.sws')), stable);
    await env.close();
    await transfer(a, b);
    const receiving = await open(b);
    assert.equal(await receiving.adapter.read(path), next);
    receiving.workspace.check(true);
    const part = join(transport(b), 'part-000001.sws');
    const prev = await fs.stat(part);
    stable[410] ^= 1;
    await fs.writeFile(part, stable);
    await fs.utimes(part, prev.atime, prev.mtime);
    const damaged = await tree(transport(b));
    await assert.rejects(create(receiving, 'x'));
    assert.deepEqual(await tree(transport(b)), damaged);
    await receiving.close();
  }
);

for (const published of [false, true])
  test(
    'local preferences agree with the shared settings after interruption, published=' + published,
    windows,
    async (t) => {
      const { a } = await pair(t);
      const options = { activeWorkspaceAppearance: { accentColor: '#112233', projectFolder: 'Books' } };
      const env = await open(a, { create: true, pluginData: options });
      const next = { activeWorkspaceAppearance: { accentColor: '#445566', projectFolder: 'Work' } };
      const resume = interruptRename(
        t,
        (_, dst) => dst === join(transport(a), published ? 'manifest.json' : 'part-000001.sws'),
        published
      );
      assert.throws(() => api.savePreferences(env.workspace, next));
      resume();
      await env.close();
      const reopened = await open(a);
      const appearance = reopened.pluginData.activeWorkspaceAppearance;
      assert.deepEqual(appearance, (published ? next : options).activeWorkspaceAppearance);
      await reopened.close();
    }
  );

test(
  'upgrading while an older producer still changes a source does not publish a mixed snapshot',
  windows,
  async (t) => {
    const { a } = await pair(t);
    await legacy(a, 'journal-v1');
    const read = a.adapter.read.bind(a.adapter);
    let changed = false;
    a.adapter.read = async (path) => {
      if (!changed && /focus\/active-/.test(path)) {
        changed = true;
        await fs.writeFile(a.local(api.HABITS), JSON.stringify({ ...habit, revision: 2, records: [] }));
      }
      return read(path);
    };
    await assert.rejects(open(a), { code: 'changed' });
    assert.ok(changed);
    assert.equal(await a.adapter.exists(api.PORTABLE_ROOT + '/manifest.json'), false);
    const next = await open(a);
    assert.deepEqual((await next.workspace.habits.read()).records, []);
    await next.close();
  }
);

test('previous pause flags cannot stop an otherwise valid handoff', windows, async t => {
  const { a, b } = await pair(t);
  const first = await open(a, { create: true });
  await create(first,'a');
  const ready = await tree(transport(a));
  await fs.writeFile(join(first.workspace.disk.localFolder, 'standby.json'), first.workspace.revision);
  await first.close();
  const same = await open(a);
  assert.deepEqual(ids(same), ['a']);
  assert.deepEqual(await tree(transport(a)), ready);
  await same.close();
  await transfer(a, b);
  const second = await open(b);
  await create(second,'b');
  await second.close();
  await transfer(b,a);
  const back = await open(a);
  assert.deepEqual(ids(back), ['a','b']);
  await back.close();
});

test('visible changes during publication cannot advance the local confirmation', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'a');
  const prior = await tree(transport(a));
  const rename = native.renameSync;
  const handle = t.mock.method(native, 'renameSync', (src, dst) => {
    rename(src, dst);
    if (dst === join(transport(a), 'manifest.json'))
      native.appendFileSync(join(transport(a), 'part-000001.sws'), 'unexpected-transfer');
  });
  await assert.rejects(create(env, 'interrupted'));
  handle.mock.restore();
  assert.deepEqual(await tree(env.workspace.exportVerified()), prior);
  assert.ok((await fs.readFile(join(transport(a), 'part-000001.sws'), 'utf8')).endsWith('unexpected-transfer'));
  await env.close();
});

for(const point of ['archive','old moved','publish']){
  test('2.2 • recovering upgrade after interruption at '+point+' preserves IDs and old bytes',windows,async t=>{
    const {a}=await pair(t);
    await legacy(a,'journal-v1');
    const old=await legacyTree(a);
    const archive=join(api.locations(a.options.vaultRoot).privateRoot,'previous');
    const restore=interruptRename(t,(_,dst)=>dst===(point==='archive'?archive:point==='old moved'?join(archive,'.smart-workspace'):transport(a)),true);
    await assert.rejects(open(a));
    restore();
    const pending=api.readManifest(await fs.readFile(join(archive,'pending.json'),'utf8'));
    const ready=await open(a);
    assert.equal(ready.workspace.id,pending.id);
    assert.equal(ready.workspace.revision,pending.tip);
    assert.deepEqual(ids(ready),['a']);
    assert.deepEqual(await legacyTree(a),old);
    assert.equal(await a.adapter.exists('SW-Sync'),false);
    await assert.rejects(fs.stat(join(archive,'pending.json')),{code:'ENOENT'});
    await ready.close();
  });
}
