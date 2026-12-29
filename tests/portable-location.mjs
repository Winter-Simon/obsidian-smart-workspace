import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import native from 'node:fs';
import { join } from 'node:path';
import { pluginHarness } from './support/desktop-plugin.mjs';
import { api, pair, open, create, ids, tree, transfer } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const hidden = (v) => v.local('.smart-workspace');
const trial = (v) => v.local('SW-Sync');

test('new and exported workspaces occupy only the root, preserving prior unrelated files locally', windows, async (t) => {
  const { a, b } = await pair(t);
  await assert.rejects(open(b), { code: 'waiting' });
  assert.equal(await b.adapter.exists('.smart-workspace'), false);
  const sibling = a.local('.smart-workspace/sync/history.txt');
  await fs.mkdir(a.local('.smart-workspace/sync'), { recursive: true });
  await fs.writeFile(sibling, 'unrelated');
  const first = await open(a, { create: true });
  await create(first, 'a');
  assert.equal(await a.adapter.exists('SW-Sync'), false);
  assert.deepEqual((await fs.readdir(hidden(a))).sort(), ['manifest.json', 'settings.json', 'todos.jsonl']);
  const preserved = join(api.locations(a.options.vaultRoot).privateRoot,'previous','.smart-workspace/sync/history.txt');
  assert.equal(await fs.readFile(preserved, 'utf8'), 'unrelated');
  const copy = first.workspace.exportVerified();
  assert.ok(copy.endsWith('.smart-workspace'));
  assert.deepEqual(await tree(copy), await tree(hidden(a)));
  await first.close();
  await transfer(a, b);
  const received = await open(b);
  assert.deepEqual(ids(received), ['a']);
  assert.equal(await b.adapter.exists('.smart-workspace/sync'), false);
  await received.close();
});

test('a junction in place of the shared parent never receives data or blocks verified recovery', windows, async (t) => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'a');
  const saved = await tree(hidden(a));
  await env.close();
  await fs.rename(a.local('.smart-workspace'), a.local('original'));
  for (const v of [a, b]) {
    await fs.mkdir(v.local('elsewhere'));
    await fs.symlink(v.local('elsewhere'), v.local('.smart-workspace'), 'junction');
    await assert.rejects(open(v, { create: true }), { code: 'invalid' });
    assert.deepEqual(await fs.readdir(v.local('elsewhere')), []);
  }
  a.activate();
  assert.deepEqual(await tree(api.exportVerified(a.options.vaultRoot)), saved);
});

async function trialWorkspace(v) {
  const env = await open(v, { create: true, pluginData: { activeWorkspaceAppearance: { accentColor: '#557788' } } });
  await create(env, 'a');
  const { id, deviceId, revision } = env.workspace;
  await env.close();
  await fs.rename(hidden(v), trial(v));
  return { id, deviceId, revision };
}

test('the earlier trial moves in one rename after replay, preserving profile, files and return handoff', windows, async (t) => {
  const { a, b } = await pair(t);
  const original = await trialWorkspace(a);
  const before = await tree(trial(a));
  const inode = (await fs.stat(trial(a), { bigint: true })).ino;
  const binding = api.locations(a.options.vaultRoot).index;
  const index = await fs.readFile(binding, 'utf8');
  assert.equal(JSON.parse(index).checksum, api.hash('SW-Sync/v1/' + original.id));
  await fs.cp(trial(a), trial(b), { recursive: true });
  const same = await open(a);
  assert.equal(same.relocated, true);
  assert.equal(same.workspace.deviceId, original.deviceId);
  assert.equal(same.workspace.revision, original.revision);
  assert.equal(same.pluginData.activeWorkspaceAppearance.accentColor, '#557788');
  assert.equal(await fs.readFile(binding, 'utf8'), index);
  assert.equal((await fs.stat(hidden(a), { bigint: true })).ino, inode);
  assert.deepEqual(await tree(hidden(a)), before);
  assert.equal(await a.adapter.exists('SW-Sync'), false);
  await same.close();
  const other = await open(b);
  assert.equal(other.workspace.id, original.id);
  assert.notEqual(other.workspace.deviceId, original.deviceId);
  assert.notEqual(other.pluginData.activeWorkspaceAppearance.accentColor, '#557788');
  assert.deepEqual(await tree(hidden(b)), before);
  assert.equal(await b.adapter.exists('SW-Sync'), false);
  await create(other, 'b');
  await other.close();
  await transfer(b, a);
  const back = await open(a);
  assert.equal(back.relocated, false);
  assert.deepEqual(ids(back), ['a', 'b']);
  await back.close();
});

test('an existing portable subfolder upgrades without changing its history or leaking unrelated files', windows, async t => {
  const { a } = await pair(t);
  const original = await trialWorkspace(a);
  const before = await tree(trial(a));
  await fs.mkdir(hidden(a));
  await fs.rename(trial(a), a.local('.smart-workspace/portable'));
  await fs.writeFile(a.local('.smart-workspace/weekly-focus.json'),'old');
  const env = await open(a);
  assert.equal(env.relocated,true);
  assert.equal(env.workspace.deviceId,original.deviceId);
  assert.equal(env.workspace.revision,original.revision);
  assert.deepEqual(await tree(hidden(a)),before);
  const previous = join(api.locations(a.options.vaultRoot).privateRoot,'previous','.smart-workspace');
  assert.equal(await fs.readFile(join(previous,'weekly-focus.json'),'utf8'),'old');
  assert.deepEqual(await tree(join(previous,'portable')),before);
  await env.close();
});

test('neither a half transfer nor a sealed but unusable trial is promoted', windows, async (t) => {
  const { b } = await pair(t);
  await fs.mkdir(trial(b));
  const bad = api.firstVersion([], new Map(), null); // no required settings
  await fs.writeFile(join(trial(b), 'manifest.json'), api.seal(bad.manifest));
  for (const code of ['incomplete', 'invalid']) {
    if (code === 'invalid') await fs.writeFile(join(trial(b), api.partName(0)), bad.parts[0]);
    const before = await tree(trial(b));
    await assert.rejects(open(b, { create: true }), { code });
    assert.deepEqual(await tree(trial(b)), before);
    assert.equal(await b.adapter.exists('.smart-workspace'), false);
    assert.equal(api.lastVerified(b.options.vaultRoot), undefined);
  }
});

for (const after of [false, true])
  test('an interrupted trial relocation can restart, rename completed=' + after, windows, async (t) => {
    const { a } = await pair(t);
    const original = await trialWorkspace(a);
    const bytes = await tree(trial(a));
    const rename = native.renameSync;
    let hit = false;
    const handle = t.mock.method(native, 'renameSync', (src, dst) => {
      if (src !== trial(a) || dst !== hidden(a)) return rename(src, dst);
      hit = true;
      if (after) rename(src, dst);
      throw Object.assign(Error('simulated interruption'), { code: 'EIO' });
    });
    await assert.rejects(open(a));
    handle.mock.restore();
    assert.ok(hit);
    assert.deepEqual(await tree(after ? hidden(a) : trial(a)), bytes);
    assert.deepEqual(await tree(api.exportVerified(a.options.vaultRoot)), bytes);
    const recovered = await open(a);
    assert.equal(recovered.workspace.deviceId, original.deviceId);
    assert.deepEqual(ids(recovered), ['a']);
    assert.deepEqual(await tree(hidden(a)), bytes);
    await recovered.close();
  });

for (const change of ['new-folder', 'part', 'other-version'])
  test('a trial changed during validation is left at its source: ' + change, windows, async (t) => {
    const { a, b } = await pair(t);
    const original = await trialWorkspace(a);
    const pending = api.inspectDirectory(a.options.vaultRoot);
    if (change === 'part') await fs.appendFile(join(trial(a), 'todos.jsonl'), 'different');
    if (change === 'new-folder') await fs.mkdir(hidden(a));
    if (change === 'other-version') {
      await trialWorkspace(b);
      await fs.cp(trial(b), trial(a), { recursive: true });
      a.activate();
    }
    const before = await tree(a.options.vaultRoot);
    assert.throws(() => pending.accept(pending.image));
    assert.deepEqual(await tree(a.options.vaultRoot), before);
    assert.equal(await a.adapter.exists('SW-Sync'), true);
    assert.equal(api.lastVerified(a.options.vaultRoot).manifest.tip, original.revision);
  });

test('both locations block startup and active producers, even for identical copies', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'a');
  const verified = await tree(hidden(a));
  await fs.cp(hidden(a), trial(a), { recursive: true });
  await assert.rejects(create(env, 'blocked'));
  assert.equal(env.workspace.disk.paused.code, 'locations');
  assert.deepEqual(await tree(env.workspace.exportVerified()), verified);
  await env.close();
  await assert.rejects(open(a, { create: true, resume: true }), { code: 'locations' });
  assert.deepEqual(await tree(hidden(a)), verified);
  assert.deepEqual(await tree(trial(a)), verified);
});

test('a trial arriving just before first publication stops creation of a competing workspace', windows, async (t) => {
  const { a, b } = await pair(t);
  await trialWorkspace(a);
  b.activate();
  const pending = api.inspectDirectory(b.options.vaultRoot);
  await fs.cp(trial(a), trial(b), { recursive: true });
  assert.throws(() => pending.accept(api.firstVersion([], new Map(), null)), { code: 'changed' });
  assert.equal(await b.adapter.exists('.smart-workspace/manifest.json'), false);
  const received = await open(b);
  assert.deepEqual(ids(received), ['a']);
  await received.close();
});

test('the workspace adapter cannot move its parent or write to either transfer location', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  const before = await tree(hidden(a));
  for (const name of ['.smart-workspace', 'SW-Sync', '.smart-workspace/portable', '.smart-workspace/PORTABLE/']) {
    await assert.rejects(async () => env.adapter.rename(name, 'moved'), { code: 'changed' });
    await assert.rejects(async () => env.adapter.rename('unrelated', name), { code: 'changed' });
  }
  for (const name of ['SW-Sync/file', '.smart-workspace/portable/manifest.json', '.smart-workspace\\portable\\file'])
    await assert.rejects(env.adapter.write(name, 'unexpected'), { code: 'changed' });
  assert.deepEqual(await tree(hidden(a)), before);
  await assert.rejects(env.adapter.write('.smart-workspace/other.json', '{}'), {code:'changed'});
  await env.close();
});

test('startup skips copied plugin preferences when a trial folder is still arriving', windows, async (t) => {
  const { b } = await pair(t);
  await fs.mkdir(trial(b));
  const host = await pluginHarness(b);
  let loads = 0;
  host.plugin.loadData = async () => {
    loads++;
    throw Error('foreign settings');
  };
  await host.plugin.onload();
  try {
    assert.equal(loads, 0);
    assert.equal(host.plugin.recoveryReason.code, 'incomplete');
    assert.equal(host.plugin.runtime, undefined);
    assert.equal(await b.adapter.exists('.smart-workspace'), false);
  } finally {
    host.plugin.onunload();
    await host.plugin.backgroundShutdown;
  }
});

test('a returning trial copy must extend the original profile history before relocation', windows, async (t) => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'a');
  await fs.cp(hidden(a), trial(b), { recursive: true });
  await create(env, 'b');
  const verified = await tree(hidden(a));
  await env.close();
  await fs.rename(hidden(a), a.local('saved'));
  await fs.cp(trial(b), trial(a), { recursive: true });
  await assert.rejects(open(a, { resume: true }), { code: 'rollback' });
  assert.equal(await a.adapter.exists('.smart-workspace/manifest.json'), false);
  assert.deepEqual(await tree(trial(a)), await tree(trial(b)));
  assert.deepEqual(await tree(api.exportVerified(a.options.vaultRoot)), verified);
});

test('the receiver cannot confirm a trial modified immediately after the move', windows, async (t) => {
  const { a, b } = await pair(t);
  await trialWorkspace(a);
  await fs.cp(trial(a), trial(b), { recursive: true });
  const rename = native.renameSync;
  const handle = t.mock.method(native, 'renameSync', (src, dst) => {
    rename(src, dst);
    if (src === trial(b) && dst === hidden(b)) native.appendFileSync(join(dst, 'todos.jsonl'), 'changed');
  });
  await assert.rejects(open(b), { code: 'incomplete' });
  handle.mock.restore();
  assert.equal(api.lastVerified(b.options.vaultRoot), undefined);
  assert.equal(await b.adapter.exists('SW-Sync'), false);
  await fs.cp(trial(a), hidden(b), { recursive: true });
  const recovered = await open(b);
  assert.deepEqual(ids(recovered), ['a']);
  await recovered.close();
});
