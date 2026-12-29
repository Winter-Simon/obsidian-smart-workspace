import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { desktopVault } from './support/desktop-vault.mjs';
import { api, pair, open, create, ids, legacy, legacyTree, tree, transfer, transport } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const root = '.smart-workspace/thought-library';
const file = root + '/aaaa1111.json';
const old = {
  schemaVersion: 1, thoughtId: 'aaaa1111', createdDate: '2026-10-03',
  path: '旧日记/思论库/旧稿.md', projectName: 'retired-only-marker', projectId: 'retired-project',
};
const serialized = JSON.stringify(old);
const notes = { vault: { getAbstractFileByPath: () => null }, metadataCache: {} };
const missing = (env) => api.missingSources(notes, { projects: [] }, env.workspace, []);
async function payload(vault) {
  const dir = transport(vault);
  const names = (await fs.readdir(dir, { recursive: true })).filter(p => /\.jsonl?$/.test(p)).sort();
  assert.ok(names.includes('settings.json'));
  return Buffer.concat(await Promise.all(names.map(p => fs.readFile(join(dir, p)))));
}

for (const layout of ['loose', 'journal-v1']) {
  test('upgrade ignores retired files, leaves originals intact and transfers only current data: ' + layout, windows, async (t) => {
    const { a, b } = await pair(t);
    await legacy(a, layout);
    await fs.mkdir(a.local(root + '/records'), { recursive: true });
    await fs.writeFile(a.local(file), serialized);
    await fs.writeFile(a.local(file + '.bak'), 'retired backup');
    await fs.writeFile(a.local(root + '/records/bbbb2222.json'), layout === 'loose'
      ? JSON.stringify({ ...old, thoughtId: 'bbbb2222', deleted: true })
      : 'unreadable obsolete metadata');
    const originals = await legacyTree(a);
    const first = await open(a);
    assert.equal(first.upgraded, true);
    assert.deepEqual(ids(first), ['a']);
    assert.equal((await new api.FocusStore(first.adapter).history()).length, 1);
    assert.equal(first.workspace.get(file), undefined);
    assert.equal(missing(first).includes(old.path), false);
    assert.doesNotMatch((await payload(a)).toString(), /thought-library|retired-only-marker|旧稿/);
    await first.close();
    await transfer(a, b);
    const other = await open(b);
    await create(other, 'return');
    await other.close();
    await transfer(b, a);
    const last = await open(a);
    assert.deepEqual(new Set(ids(last)), new Set(['a', 'return']));
    await last.close();
    assert.deepEqual(await legacyTree(a), originals);
    assert.equal(await b.adapter.exists(root), false);
  });
}

test('an abandoned folder does not block explicit creation or become a live data store', windows, async (t) => {
  const { a } = await pair(t);
  await fs.mkdir(a.local(root), { recursive: true });
  await fs.writeFile(a.local(file), serialized);
  await assert.rejects(open(a), { code: 'waiting' });
  const env = await open(a, { create: true });
  assert.equal(await env.adapter.exists(file), false);
  assert.deepEqual(await env.adapter.list(root), { files: [], folders: [] });
  await assert.rejects(env.adapter.read(file));
  await assert.rejects(env.adapter.write(file, serialized));
  await assert.rejects(async () => env.adapter.remove(file), { code: 'changed' });
  assert.throws(() => env.workspace.put(file, serialized), { code: 'invalid' });
  assert.equal(Buffer.from((await legacyTree(a))[file.slice('.smart-workspace/'.length).replaceAll('/', '\\')], 'base64').toString(), serialized);
  await create(env, 'active');
  await env.close();
  assert.doesNotMatch((await payload(a)).toString(), /thought-library|retired-only-marker/);
});

// Generate the trial's original v1 wire records independently of today's write allowlist.
async function writeTrial(v, env, ops) {
  const dir = transport(v);
  const commands = await env.runtime.query.store.log.readAll();
  const files = new Map(Array.from(env.workspace.paths(), p => [p, env.workspace.get(p)]));
  const {manifest, parts: source} = api.firstVersion(commands, files, null);
  await fs.mkdir(dir, {recursive:true});
  const lines = [];
  for (const op of ops) {
    const line = JSON.stringify([manifest.tip, op]) + '\n';
    manifest.tip = api.hash(line);
    lines.push(line);
  }
  const parts = api.split(Buffer.concat([...source, Buffer.from(lines.join(''))]));
  manifest.parts = parts.map(api.describe);
  for (const [i, part] of parts.entries()) await fs.writeFile(join(dir, api.partName(i)), part);
  await fs.writeFile(join(dir, 'manifest.json'), api.seal(manifest));
  return manifest;
}

test('previous trial revisions remain verifiable without reactivating links, writes or missing-note warnings', windows, async (t) => {
  const { dir, a, b } = await pair(t);
  const env = await open(await desktopVault(dir, 'source', 'old'), { create: true });
  await create(env, 'active');
  const value = JSON.stringify({ ...old, path: 'Daily/思论库/旧稿.md' });
  const changed = value.replace('旧稿', '旧稿2');
  const manifest = await writeTrial(a, env, [api.change(file, undefined, value), api.change(file, value, changed)]);
  await env.close();
  const original = await tree(transport(a));
  await fs.rename(transport(a), a.local('SW-Sync'));
  const opened = await open(a);
  const live = api.inspectDirectory(a.options.vaultRoot).image;
  assert.equal(live.manifest.format, 2);
  assert.ok(live.state.revisions.has(manifest.tip));
  assert.equal(opened.workspace.get(file), undefined);
  assert.deepEqual(missing(opened), []);
  assert.deepEqual(await tree(join(opened.workspace.disk.localRoot, 'previous-v1', '.smart-workspace')), original);
  assert.doesNotMatch((await payload(a)).toString(), /thought-library|retired-only-marker|旧稿/);
  await opened.close();
  await transfer(a, b);
  const other = await open(b);
  assert.deepEqual(missing(other), []);
  await create(other, 'return');
  await other.close();
  await transfer(b, a);
  const returned = await open(a);
  assert.deepEqual(new Set(ids(returned)), new Set(['active', 'return']));
  assert.equal(returned.workspace.get(file), undefined);
  assert.equal(await a.adapter.exists(root), false);
  await returned.close();
});

test('retired history still checks prior bytes and rejects unknown namespaces', windows, async (t) => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true });
  for (const op of [api.change(file, 'different prior value', serialized),
    api.change(root + '/invalid.json', undefined, serialized),
    api.change(root + '/../aaaa1111.json', undefined, serialized)]) {
    a.activate();
    await writeTrial(b, env, [op]);
    await assert.rejects(open(b), { code: 'invalid' });
    assert.equal(api.lastVerified(b.options.vaultRoot), undefined);
  }
  await env.close();
});

test('old review state, window metadata and Windows path variants stay outside the live adapter', windows, async (t) => {
  const { a } = await pair(t);
  const paths = [file, '.smart-workspace/thought-windows/device/state.json',
    '.smart-workspace/thoughts/old.json', '.smart-workspace/review/thought-materials.json'];
  for (const path of paths) {
    await fs.mkdir(join(a.local(path), '..'), { recursive: true });
    await fs.writeFile(a.local(path), serialized);
  }
  const original = await legacyTree(a);
  const env = await open(a, { create: true });
  try {
    for (const path of paths) {
      for (const variant of [path, path.replaceAll('/', '\\'), './' + path.toUpperCase()]) {
        assert.equal(await env.adapter.exists(variant), false);
        await assert.rejects(env.adapter.read(variant));
        await assert.rejects(env.adapter.write(variant, 'unwanted'));
        await assert.rejects(async () => env.adapter.remove(variant));
      }
    }
    assert.equal(await env.adapter.exists('unrelated.md'), false);
    await env.adapter.write('unrelated.md', 'normal');
    assert.equal(await env.adapter.read('unrelated.md'), 'normal');
  } finally {
    await env.close();
  }
  assert.deepEqual(await legacyTree(a), original);
});
