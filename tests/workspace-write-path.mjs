import assert from 'node:assert/strict';
import { test } from 'node:test';
import native from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { api, pair, open, create, ids, tree, transport, transfer, habit, writing, focus } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const temporary = async (folder) =>
  (await fs.readdir(folder, { recursive: true })).filter((path) => path.includes('.sw-write-'));

for (const failAt of [1, 2, 3, 4]) {
  test('a failed flush at step ' + failAt + ' leaves the previous workspace ready for a peer', windows, async (t) => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    await create(env, 'keep');
    const original = await tree(transport(a));
    const { fsyncSync } = native;
    let flushed = 0;
    const stub = t.mock.method(native, 'fsyncSync', (fd) => {
      if (++flushed === failAt) throw Object.assign(Error('simulated full disk'), { code: 'ENOSPC' });
      fsyncSync(fd);
    });
    await assert.rejects(create(env, 'unconfirmed'));
    stub.mock.restore();
    assert.equal(flushed, failAt);
    assert.deepEqual(await tree(transport(a)), original, 'no partial or unconfirmed handoff');
    assert.deepEqual(await temporary(a.plugin), []);
    assert.deepEqual(await tree(env.workspace.exportVerified()), original);
    await env.close();
    await transfer(a, b);
    const peer = await open(b);
    assert.deepEqual(ids(peer), ['keep']);
    await peer.close();
    const resumed = await open(a);
    await create(resumed, 'continued');
    assert.deepEqual(ids(resumed), ['keep', 'continued']);
    await resumed.close();
  });
}

test('a different file changed during preparation blocks publication and leaves the last local copy intact', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'keep');
  const original = await tree(transport(a));
  const file = join(transport(a), 'settings.json');
  const prior = native.statSync(file);
  const changed = native.readFileSync(file);
  changed[1] ^= 1;
  const { fsyncSync } = native;
  let flushed = 0;
  const stub = t.mock.method(native, 'fsyncSync', (fd) => {
    fsyncSync(fd);
    if (++flushed === 3) {
      native.writeFileSync(file, changed);
      native.utimesSync(file, prior.atime, prior.mtime);
    }
  });
  await assert.rejects(create(env, 'stale'));
  stub.mock.restore();
  assert.ok(flushed >= 3);
  assert.deepEqual(await tree(transport(a)), { ...original, 'settings.json': changed.toString('base64') });
  assert.deepEqual(await tree(env.workspace.exportVerified()), original);
  assert.deepEqual(await temporary(a.plugin), []);
  await env.close();
});

// Some adapters report no stable file number and have coarse timestamps.
function hideFileIds(t) {
  for (const key of ['fstatSync', 'lstatSync']) {
    const originalStat = native[key];
    t.mock.method(native, key, (...args) => {
      const info = originalStat(...args);
      if (args[1]?.bigint) info.ino = info.mtimeNs = info.ctimeNs = 0n;
      return info;
    });
  }
}

test('an unknown file identity cannot authorize cached bytes', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'keep');
  hideFileIds(t);
  env.workspace.check(true);
  const path = join(transport(a), 'todos.jsonl');
  const bad = await fs.readFile(path);
  bad[1] ^= 1;
  await fs.writeFile(path, bad);
  assert.throws(() => env.workspace.check(), { code: 'changed' });
  t.mock.restoreAll();
  await env.close();
});

for (const scenario of ['own file', 'replacement', 'unknown file id']) {
  test('a failed first creation cleans up only its own bytes: ' + scenario, windows, async (t) => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    await create(env, 'keep');
    const original = await tree(transport(a));
    const { openSync, fsyncSync, closeSync } = native;
    const file = join(transport(a), 'habits.json');
    let victim, failed = false, replacement;
    if (scenario === 'unknown file id') hideFileIds(t);
    t.mock.method(native, 'openSync', (path, flags, ...rest) => {
      const fd = openSync(path, flags, ...rest);
      if (path === file && flags === 'wx') victim = fd;
      return fd;
    });
    t.mock.method(native, 'fsyncSync', (fd) => {
      if (fd !== victim) return fsyncSync(fd);
      failed = true;
      throw Object.assign(Error('simulated first write failure'), { code: 'EIO' });
    });
    t.mock.method(native, 'closeSync', (fd) => {
      closeSync(fd);
      if (fd !== victim || !failed || scenario === 'own file') return;
      victim = undefined;
      // Another writer can install identical bytes under a different file identity.
      replacement = native.readFileSync(file);
      const incoming = join(a.plugin, 'incoming.json');
      native.writeFileSync(incoming, replacement);
      native.renameSync(incoming, file);
    });
    await assert.rejects(env.workspace.habits.compareAndWrite(0, habit));
    t.mock.restoreAll();
    assert.equal(failed, true);
    if (scenario !== 'own file') {
      assert.ok(replacement);
      assert.deepEqual(await fs.readFile(file), replacement);
      assert.deepEqual(await tree(env.workspace.exportVerified()), original);
      await env.close();
      return;
    }
    assert.deepEqual(await tree(transport(a)), original);
    await env.close();
    await transfer(a, b);
    const peer = await open(b);
    assert.equal(await peer.workspace.habits.read(), null);
    assert.deepEqual(ids(peer), ['keep']);
    await peer.close();
  });
}

test('a failed group of incoming recovery files leaves no unconfirmed copies and can be retried', windows, async (t) => {
  const { a, b } = await pair(t);
  const source = await open(a, { create: true });
  await create(source, 'keep');
  await transfer(a, b);
  const peer = await open(b);
  const local = peer.workspace.disk.localFolder;
  await peer.close();
  const before = await tree(local);
  a.activate();
  await create(source, 'more');
  await source.workspace.habits.compareAndWrite(0, habit);
  await source.workspace.writing.write(JSON.stringify(writing));
  await new api.FocusStore(source.adapter).archive(focus);
  const target = source.workspace.revision;
  await source.close();
  await transfer(a, b);
  const { fsyncSync } = native;
  let flushed = 0;
  const stub = t.mock.method(native, 'fsyncSync', (fd) => {
    if (++flushed === 3) throw Error('simulated failed third flush on receiver');
    fsyncSync(fd);
  });
  await assert.rejects(open(b));
  stub.mock.restore();
  assert.equal(flushed, 3);
  assert.deepEqual(await tree(local), before);
  assert.deepEqual(await temporary(b.plugin), []);
  const retry = await open(b);
  assert.equal(retry.workspace.revision, target);
  assert.deepEqual(ids(retry), ['keep', 'more']);
  assert.deepEqual(await tree(retry.workspace.exportVerified()), await tree(transport(a)));
  await retry.close();
});

test('accepting or reopening a workspace seeds only the files actually checked under the lock', windows, async (t) => {
  const { a, b } = await pair(t);
  const source = await open(a, { create: true });
  await create(source, 'kept');
  await source.workspace.writing.write(JSON.stringify(writing));
  await source.close();
  await transfer(a, b);
  for (const phase of ['initial receive', 'reopen']) {
    const session = await open(b);
    const local = session.workspace.disk.localFolder;
    const shared = transport(b);
    const meta = JSON.parse(await fs.readFile(join(shared, 'manifest.json')));
    const reads = [];
    const { openSync } = native;
    const stub = t.mock.method(native, 'openSync', (path, flags, ...args) => {
      if (flags === 'r') reads.push(path);
      return openSync(path, flags, ...args);
    });
    session.workspace.check();
    const ordinary = reads.splice(0);
    session.workspace.check(true);
    stub.mock.restore();
    for (const path of [join(local, 'verified.json'), join(shared, 'manifest.json')]) {
      assert.ok(ordinary.includes(path));
      assert.ok(reads.includes(path));
    }
    for (const entry of meta.parts) {
      const path = join(shared, entry.path);
      const mirror = join(local, 'verified-' + entry.sha256 + (entry.path.endsWith('.jsonl') ? '.jsonl' : '.json'));
      assert.ok(!ordinary.includes(path) && !ordinary.includes(mirror), phase + ' reread ' + entry.path);
      assert.ok(reads.includes(path) && reads.includes(mirror), 'full check must reread ' + entry.path);
    }
    await session.close();
  }
});

test('replacing a recovery copy right after reopening is detected on the first ordinary check', windows, async (t) => {
  const { a } = await pair(t);
  const source = await open(a, { create: true });
  await create(source, 'keep');
  await source.close();
  const session = await open(a);
  const folder = session.workspace.disk.localFolder;
  const mirror = join(folder, (await fs.readdir(folder)).find((name) => /^verified-.*\.jsonl$/.test(name)));
  const old = await fs.stat(mirror);
  const bytes = await fs.readFile(mirror);
  bytes[1] ^= 1;
  const other = join(folder, 'replacement');
  await fs.writeFile(other, bytes);
  await fs.utimes(other, old.atime, old.mtime);
  await fs.rename(other, mirror);
  assert.throws(() => session.workspace.check(), { code: 'local' });
  await session.close();
});

test('a warm inbox save verifies each changed document once without repeated directory resolution', windows, async (t) => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'first', null);
  const { openSync, renameSync, fsyncSync } = native;
  const sequence = [];
  t.mock.method(native, 'fsyncSync', (fd) => {
    fsyncSync(fd);
    sequence.push('flush');
  });
  const resolvePath = native.realpathSync.native;
  const published = new Map();
  let opens = 0, resolutions = 0;
  t.mock.method(native.realpathSync, 'native', (...args) => {
    resolutions++;
    return resolvePath(...args);
  });
  t.mock.method(native, 'renameSync', (src, dst) => {
    renameSync(src, dst);
    if (!src.includes('.sw-write-')) return;
    if (dst.endsWith('.jsonl')) published.set(dst, 0);
    sequence.push(dst);
  });
  t.mock.method(native, 'openSync', (file, flags, ...args) => {
    if (flags === 'r') {
      opens++;
      if (published.has(file)) published.set(file, published.get(file) + 1);
    }
    return openSync(file, flags, ...args);
  });
  await create(env, 'second', null);
  t.mock.restoreAll();
  assert.equal(published.size, 2, 'both shared document and local recovery copy');
  assert.deepEqual([...published.values()], [1, 1]);
  const local = env.workspace.disk.localFolder;
  const mirror = [...published.keys()].find((path) => path.startsWith(join(local, 'verified-')));
  assert.ok(mirror);
  assert.deepEqual(sequence, [
    'flush', 'flush', 'flush', 'flush',
    join(transport(a), 'todos.jsonl'), join(transport(a), 'manifest.json'),
    mirror, join(local, 'verified.json'),
  ]);
  assert.ok(opens <= 18, 'read opens: ' + opens);
  assert.ok(resolutions <= 24, 'directory resolutions: ' + resolutions);
  env.workspace.check(true);
  await env.close();
  await transfer(a, b);
  const other = await open(b);
  assert.deepEqual(other.runtime.query.read().map(task => task.todoId).sort(), ['first', 'second']);
  await other.close();
});

test('same-length edits after the document readback prevent confirmation even with restored mtime', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  await create(env, 'first');
  const saved = await tree(transport(a));
  const { renameSync } = native;
  let injected = false;
  const stub = t.mock.method(native, 'renameSync', (src, dst) => {
    renameSync(src, dst);
    if (dst !== join(transport(a), 'manifest.json')) return;
    const path = join(transport(a), 'todos.jsonl');
    const old = native.statSync(path);
    const bytes = native.readFileSync(path);
    bytes[1] ^= 1;
    native.writeFileSync(path, bytes);
    native.utimesSync(path, old.atime, old.mtime);
    injected = true;
  });
  await assert.rejects(create(env, 'edited'));
  stub.mock.restore();
  assert.equal(injected, true);
  assert.deepEqual(await tree(env.workspace.exportVerified()), saved);
  await env.close();
});

for (const fault of ['shortened', 'replaced']) {
  test('a ' + fault + ' recovery stage does not change any shared file or delete another writer’s file', windows, async (t) => {
    const { a } = await pair(t);
    const env = await open(a, { create: true });
    await create(env, 'first');
    const original = await tree(transport(a));
    const { openSync, closeSync } = native;
    let stages = 0, victim, injected = false;
    t.mock.method(native, 'openSync', (file, flags, ...args) => {
      const fd = openSync(file, flags, ...args);
      if (file.includes('.sw-write-') && flags === 'wx+' && ++stages === 3) victim = { file, fd };
      return fd;
    });
    t.mock.method(native, 'closeSync', (fd) => {
      closeSync(fd);
      if (victim?.fd === fd && !injected) {
        injected = true;
        if (fault === 'shortened') native.truncateSync(victim.file, 1);
        else {
          const other = join(a.plugin, 'other.tmp');
          native.copyFileSync(victim.file, other);
          native.renameSync(other, victim.file);
        }
      }
    });
    await assert.rejects(create(env, 'interrupted'));
    t.mock.restoreAll();
    assert.equal(injected, true);
    assert.deepEqual(await tree(transport(a)), original);
    assert.deepEqual(await tree(env.workspace.exportVerified()), original);
    const leftovers = await temporary(a.plugin);
    if (fault === 'shortened') assert.deepEqual(leftovers, []);
    else assert.deepEqual(leftovers.map((p) => join(a.plugin, p)), [victim.file]);
    await env.close();
  });
}

for (const format of [2, 3]) {
  test('a failed second recovery batch preserves the previous receipt and retries all remaining files, v' + format, windows, async (t) => {
    const { a, b } = await pair(t);
    const source = await open(a, { create: true });
    await create(source, 'keep');
    let image = format === 2
      ? api.createNamed(await source.workspace.log.readAll(),
          new Map(Array.from(source.workspace.paths(), (p) => [p, source.workspace.get(p)])), null)
      : api.inspectDirectory(a.options.vaultRoot).image;
    assert.equal(image.manifest.format, format);
    await source.close();
    await transfer(a, b);
    if (format === 2) await fs.writeFile(join(transport(b), 'manifest.json'), api.seal(image.manifest));
    const peer = await open(b);
    const local = peer.workspace.disk.localFolder;
    const original = await tree(transport(b));
    const receipt = await fs.readFile(join(local, 'verified.json'));
    await peer.close();

    // Old clients created revision files. New clients reach the same recovery
    // boundary with distinct real records, even when no operation log grows.
    a.activate();
    if (format === 2) {
      for (let i = 1; i <= 13 * 128; i++) {
        const content = JSON.stringify({ ...writing, files: [{ ...writing.files[0], days: { [writing.from]: [i, 0] } }] });
        image = api.updateNamed(image, { path: api.WRITING, content }).next;
      }
    } else {
      const files = Array.from({ length: 14500 }, (_, i) => ({ ...writing.files[0], path: 'Notes/' + i + '.md' }));
      image = api.updateNamed(image, { path: api.WRITING, content: JSON.stringify({ ...writing, files }) }).next;
      assert.ok(image.manifest.parts.filter((p) => p.path.startsWith('history/writing-')).length >= 13);
    }
    await fs.mkdir(join(transport(a), 'history'), { recursive: true });
    for (const [i, bytes] of image.parts.entries()) await fs.writeFile(join(transport(a), api.member(image.manifest, i)), bytes);
    await fs.writeFile(join(transport(a), 'manifest.json'), api.seal(image.manifest));
    await transfer(a, b);
    const { fsyncSync, renameSync } = native;
    let flushed = 0, installed = 0;
    t.mock.method(native, 'renameSync', (src, dst) => {
      renameSync(src, dst);
      if (dst.startsWith(join(local, 'verified-'))) installed++;
    });
    t.mock.method(native, 'fsyncSync', (fd) => {
      if (++flushed === 14) throw Error('simulated failure during the second batch');
      fsyncSync(fd);
    });
    await assert.rejects(open(b));
    t.mock.restoreAll();
    assert.equal(flushed, 14);
    assert.equal(installed, 12);
    assert.deepEqual(await temporary(b.plugin), []);
    assert.deepEqual(await fs.readFile(join(local, 'verified.json')), receipt);
    assert.deepEqual(await tree(api.exportVerified(b.options.vaultRoot)), original);
    const retry = await open(b);
    assert.equal(retry.workspace.revision, image.manifest.tip);
    assert.deepEqual(ids(retry), ['keep']);
    assert.deepEqual(await tree(retry.workspace.exportVerified()), await tree(transport(a)));
    await retry.close();
  });
}
