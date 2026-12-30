import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import native from 'node:fs';
import timers from 'node:timers';
import { dirname, join } from 'node:path';
import { api, pair, open, create, ids, tree, transport, transfer, writing, focus } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const files = () => new Map([[api.SETTINGS, api.portableSettings({})]]);
async function install(dir, { manifest, parts }) {
  await fs.mkdir(dir, { recursive: true });
  for (const [i, bytes] of parts.entries()) {
    const dest = join(dir, api.member(manifest, i));
    await fs.mkdir(dirname(dest), { recursive: true });
    await fs.writeFile(dest, bytes);
  }
  await fs.writeFile(join(dir, 'manifest.json'), api.seal(manifest));
}
const count = (i) =>
  JSON.stringify({ ...writing, files: [{ ...writing.files[0], days: { [writing.from]: [i, 0] } }] });
function revisions(size) {
  let image = api.createNamed([], files(), null);
  for (let i = 0; i < size; i++) image = api.updateNamed(image, { path: api.WRITING, content: count(i) }).next;
  return image;
}

test('revision history rolls over twice, authenticates its earlier versions and retains the last committed value', () => {
  let image = api.createNamed([], files(), null);
  const tips = [image.manifest.tip];
  let first;
  for (let i = 1; i <= 265; i++) {
    const { next, changed } = api.updateNamed(image, { path: api.WRITING, content: count(i) });
    image = next;
    tips.push(next.manifest.tip);
    assert.equal(next.manifest.recent.length, i % 128);
    if (i === 128) first = next.parts[changed[0]];
    if (i >= 128)
      assert.equal(
        next.parts[next.manifest.parts.findIndex((p) => p.path === 'history/revisions-1-128.jsonl')],
        first
      );
    if ([127, 128, 129, 256, 265].includes(i)) {
      const { manifest, parts } = image;
      const projected = api.readProjection(api.readStoredManifest(api.seal(manifest)), parts);
      assert.deepEqual([...projected.revisions], tips);
      assert.equal(projected.files.get(api.WRITING), count(i));
    }
  }
  const { manifest, parts } = image;
  const at = manifest.parts.findIndex((p) => p.path === 'history/revisions-129-256.jsonl');
  const tampered = parts.slice();
  tampered[at] = Buffer.from(tampered[at]);
  tampered[at][22] ^= 1;
  assert.throws(() => api.readProjection(manifest, tampered), { code: 'incomplete' });
  const renamed = structuredClone(manifest);
  renamed.parts[at].path = 'history/revisions-130-257.jsonl';
  assert.throws(() => api.readProjection(renamed, parts), { code: 'invalid' });
  for (const path of [
    'history/../settings.json',
    'history\\todos-1-9.jsonl',
    'C:/data.json',
    'history/todos-01-8.jsonl',
    'local/active.json',
    'settings.json.',
    'settings (conflict).json',
    'HABITS.JSON',
    'history/legacy-1-2.jsonl:stream',
  ]) {
    const invalid = structuredClone(manifest);
    invalid.parts[at].path = path;
    assert.throws(() => api.readStoredManifest(api.seal(invalid)), { code: 'invalid' });
  }
});

test(
  'new revision archives received last wake the same open workspace even after a dropped in-place event',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const initial = revisions(127);
    await install(transport(a), initial);
    await transfer(a, b);
    const receiver = await open(b);
    // Simulate a transfer from an old v2 client which still seals this file.
    const rolled = api.updateNamed(initial, { path: api.WRITING, content: count(127) }).next;
    await install(transport(a), rolled);
    const source = await open(a);
    assert.equal(source.workspace.revision, rolled.manifest.tip);
    await transfer(a, b);
    const file = 'history/revisions-1-128.jsonl',
      damaged = join(transport(b), file);
    const correct = await fs.readFile(damaged);
    await fs.writeFile(damaged, Buffer.alloc(correct.length, 49));
    b.activate();
    await assert.rejects(
      receiver.receive(() => true),
      { code: 'incomplete' }
    );
    assert.equal(receiver.workspace.revision, initial.manifest.tip);
    assert.equal(receiver.workspace.get(api.WRITING), count(126));
    let tick,
      waiting = true;
    const watchers = [];
    t.mock.method(native, 'watch', (folder) => {
      watchers.push(folder);
      return { on() {}, close() {} };
    });
    t.mock.method(timers, 'setInterval', (fn) => {
      tick = fn;
      return { unref() {} };
    });
    const observer = api.observeWorkspace(
      b.options.vaultRoot,
      async () => {
        await receiver.receive(() => true);
        waiting = false;
      },
      () => waiting
    );
    t.after(() => observer.close());
    assert(watchers.includes(dirname(damaged)));
    await fs.writeFile(damaged, correct);
    tick();
    const end = Date.now() + 3000;
    while (waiting && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
    observer.close();
    assert.equal(waiting, false);
    assert.equal(receiver.workspace.revision, source.workspace.revision);
    assert.equal(receiver.workspace.get(api.WRITING), count(127));
    await create(receiver, 'back');
    await transfer(b, a);
    a.activate();
    await source.receive(() => true);
    assert.deepEqual(ids(source), ['back']);
    await source.close();
    await receiver.close();
  }
);

for (const place of ['root', 'portable', 'SW-Sync'])
  for (const phase of ['archived', 'old moved', 'published', 'confirmed']) {
    test(
      'v1 interruption ' +
        place +
        ' / ' +
        phase +
        ' resumes with a byte-identical old package and the same workspace',
      windows,
      async (t) => {
        const { a } = await pair(t);
        a.activate();
        const dir =
          place === 'root'
            ? transport(a)
            : place === 'portable'
              ? a.local(api.PREVIEW_ROOT)
              : a.local(api.TRIAL_ROOT);
        const legacy = api.firstVersion([], files(), null);
        await install(dir, legacy);
        const original = await tree(dir);
        const privateRoot = api.locations(a.options.vaultRoot).privateRoot;
        const archive = join(privateRoot, 'previous-v1'),
          old = join(archive, api.PORTABLE_ROOT);
        let hit = false;
        const rename = native.renameSync;
        const handle = t.mock.method(native, 'renameSync', (src, dest) => {
          rename(src, dest);
          const match =
            phase === 'archived'
              ? dest === archive
              : phase === 'old moved'
                ? dest === old
                : phase === 'published'
                  ? src === join(archive, 'next')
                  : dest === join(privateRoot, legacy.manifest.id, 'verified.json');
          if (!match || hit) return;
          hit = true;
          throw Object.assign(Error('Simulated interrupted conversion'), { code: 'EIO' });
        });
        await assert.rejects(open(a));
        handle.mock.restore();
        assert.ok(hit);
        const pending = JSON.parse(await fs.readFile(join(archive, 'pending.json'), 'utf8'));
        const finish = await open(a);
        assert.equal(finish.workspace.id, legacy.manifest.id);
        assert.equal(finish.workspace.revision, pending.tip);
        assert.deepEqual(await tree(old), original);
        assert.ok(api.inspectDirectory(a.options.vaultRoot).image.state.revisions.has(legacy.manifest.tip));
        await assert.rejects(fs.stat(join(archive, 'pending.json')), { code: 'ENOENT' });
        assert.ok(Object.keys(await tree(transport(a))).every((name) => /\.jsonl?$/.test(name)));
        await create(finish, 'saved');
        await finish.close();
        const again = await open(a);
        assert.deepEqual(ids(again), ['saved']);
        await again.close();
      }
    );
  }

test(
  'history may not redirect outside the shared directory or conceal an extra conflicted file',
  windows,
  async (t) => {
    const { a } = await pair(t);
    await install(transport(a), revisions(131));
    const session = await open(a);
    const verified = await tree(transport(a));
    const history = join(transport(a), 'history'),
      extra = join(history, 'revisions-1-128 (conflict).jsonl');
    await fs.writeFile(extra, '[]\n');
    await assert.rejects(create(session, 'unexpected'));
    assert.deepEqual(await tree(session.workspace.exportVerified()), verified);
    await session.close();
    await assert.rejects(open(a), { code: 'conflict' });
    await fs.unlink(extra);
    const elsewhere = a.local('original-history');
    await fs.rename(history, elsewhere);
    await fs.symlink(elsewhere, history, 'junction');
    await assert.rejects(open(a), { code: 'invalid' });
    assert.deepEqual(await tree(api.exportVerified(a.options.vaultRoot)), verified);
  }
);

test('a valid hash on a later entry cannot silently replace a session baseline or a daily revision', () => {
  const base = files();
  const path = api.SESSIONS + '/2026-12/session001.json';
  const day = api.DAILY + '/changes/2026-12-28/123456789012.json';
  base.set(path, JSON.stringify({ schemaVersion: 1, session: focus }));
  base.set(day, JSON.stringify({ schemaVersion: 1, id: '123456789012' }));
  const image = api.createNamed([], base, null);
  for (const p of [path, day]) {
    const content = JSON.stringify({ ...JSON.parse(base.get(p)), deleted: true });
    assert.throws(() => api.updateNamed(image, { path: p, content }), { code: 'conflict' });
    const stream = p === day ? 'daily.jsonl' : 'focus.jsonl';
    const ix = image.manifest.parts.findIndex((x) => x.path === stream);
    const data = Buffer.concat([image.parts[ix], image.parts[ix]]);
    const parts = image.parts.slice();
    parts[ix] = data;
    const m = structuredClone(image.manifest);
    m.parts[ix] = { path: stream, ...api.describe(data) };
    const root = api.hash(
      JSON.stringify([m.format, m.id, m.legacy, m.imported, m.parts.map((p) => [p.path, p.sha256, p.bytes])])
    );
    m.tip = api.hash('\n' + root);
    assert.throws(() => api.readProjection(m, parts), { code: 'invalid' });
  }
});

test('a descendant proof alone cannot remove an already accepted business fact', windows, async (t) => {
  const { a, b } = await pair(t);
  const first = await open(a, { create: true });
  await create(first, 'existing');
  await new api.FocusStore(first.adapter).archive(focus);
  // Start with a v2 package, so a v2 descendant must fail on the missing
  // facts themselves rather than simply being rejected as a format rollback.
  const old = api.createNamed(
    await first.workspace.log.readAll(),
    new Map(Array.from(first.workspace.paths(), (p) => [p, first.workspace.get(p)])),
    null
  );
  await first.close();
  await install(transport(b), old);
  const reader = await open(b),
    prior = api.lastVerified(b.options.vaultRoot);
  const confirmed = await tree(transport(b));
  for (const drop of ['todos', 'focus']) {
    const next = api.createNamed(
      drop === 'todos' ? [] : prior.state.commands,
      drop === 'focus' ? files() : prior.state.files,
      null,
      prior.state
    );
    const was = b.local('snapshot-' + drop);
    await fs.rename(transport(b), was);
    await install(transport(b), next);
    await assert.rejects(
      reader.receive(() => true),
      { code: 'fork' }
    );
    await assert.rejects(open(b), { code: 'fork' });
    assert.deepEqual(ids(reader), ['existing']);
    assert.deepEqual(await tree(reader.workspace.exportVerified()), confirmed);
    await fs.rename(transport(b), b.local('held-' + drop));
    await fs.rename(was, transport(b));
  }
  await reader.close();
});

test(
  'a hot receiver proves only the incoming command delta, retaining the previous selection on a late cancellation',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const writer = await open(a, { create: true });
    await create(writer, 'one');
    await transfer(a, b);
    const reader = await open(b),
      initial = reader.workspace.revision;
    await create(writer, 'two');
    await transfer(a, b);
    const history = [];
    const refresh = api.TodoStore.prototype.refresh;
    t.mock.method(api.TodoStore.prototype, 'refresh', async function (...args) {
      const result = await refresh.apply(this, args);
      history.push(this.refreshStats());
      return result;
    });
    let calls = 0;
    await assert.rejects(
      reader.receive(() => ++calls === 1),
      { code: 'busy' }
    );
    assert.deepEqual(ids(reader), ['one']);
    assert.equal(reader.workspace.revision, initial);
    assert.equal(api.lastVerified(b.options.vaultRoot).manifest.tip, initial);
    await reader.receive(() => true);
    assert.deepEqual(ids(reader), ['one', 'two']);
    assert.equal(reader.workspace.revision, writer.workspace.revision);
    assert.equal(reader.runtime.query.store.refreshStats().appliedCommands, 1);
    assert(!history.some((x) => x.appliedCommands > 1), 'live receive cold-replayed previously accepted commands');
    await reader.close();
    await writer.close();
  }
);

test(
  'independent upgrades of one v1 workspace produce the same files and accept the next handoff',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const old = api.firstVersion([], files(), null);
    await install(transport(a), old);
    await install(transport(b), old);
    const one = await open(a),
      two = await open(b);
    assert.notEqual(one.workspace.deviceId, two.workspace.deviceId);
    assert.equal(one.workspace.revision, two.workspace.revision);
    assert.deepEqual(await tree(transport(a)), await tree(transport(b)));
    await create(two, 'first-on-peer');
    await transfer(b, a);
    a.activate();
    await one.receive(() => true);
    assert.deepEqual(ids(one), ['first-on-peer']);
    await one.close();
    await two.close();
  }
);

test('the admission lock rechecks old private files after asynchronous business validation', windows, async (t) => {
  const { a } = await pair(t);
  const first = await open(a, { create: true });
  await create(first, 'guard');
  const local = first.workspace.disk.localFolder;
  await first.close();
  const candidate = api.inspectDirectory(a.options.vaultRoot);
  const member = candidate.image.manifest.parts.find((p) => p.path === 'todos.jsonl');
  const file = join(local, 'verified-' + member.sha256 + '.jsonl'),
    old = await fs.stat(file);
  const content = await fs.readFile(file);
  content[content.length - 2] ^= 1;
  await fs.writeFile(file, content);
  await fs.utimes(file, old.atime, old.mtime);
  const before = await tree(transport(a));
  assert.throws(() => candidate.accept(candidate.image), { code: 'local' });
  assert.deepEqual(await tree(transport(a)), before);
});

test('a confirmed document write flushes and reads each stage without reopening it and verifies each published file', windows, async t => {
  const { a } = await pair(t);
  const env = await open(a, {create:true});
  await env.workspace.writing.write(count(1));
  const stages = new Map(), published = new Map();
  const { openSync, fsyncSync, readSync, closeSync, renameSync } = native;
  let opened = 0, flushed = 0, bytesRead = 0, repeated = 0;
  t.mock.method(native, 'openSync', (path, flags, ...rest) => {
    const fd = openSync(path, flags, ...rest);
    if (path.includes('.sw-write-')) {
      if (flags === 'r') repeated++;
      else { opened++; stages.set(fd, false); }
    }
    if (published.has(path) && flags === 'r') published.set(path, true);
    return fd;
  });
  t.mock.method(native, 'fsyncSync', fd => {
    fsyncSync(fd);
    if (stages.has(fd)) { flushed++; stages.set(fd, true); }
  });
  t.mock.method(native, 'readSync', (fd, buf, offset, length, pos) => {
    if (!stages.has(fd)) return readSync(fd, buf, offset, length, pos);
    assert.equal(stages.get(fd), true);
    // A successful read need not fill the buffer.
    const n = readSync(fd, buf, offset, Math.min(length, 37), pos);
    bytesRead += n;
    return n;
  });
  t.mock.method(native, 'closeSync', fd => { stages.delete(fd); return closeSync(fd); });
  t.mock.method(native, 'renameSync', (src, dst) => {
    renameSync(src, dst);
    if (src.includes('.sw-write-')) published.set(dst, false);
  });
  await env.workspace.writing.write(count(2));
  assert.equal(opened, 4);
  assert.equal(flushed, opened);
  assert.equal(stages.size, 0);
  assert.equal(published.size, opened);
  assert.ok([...published.values()].every(Boolean));
  assert.equal(repeated, 0);
  assert.equal(bytesRead, [...published.keys()].reduce((n, name) => n + native.statSync(name).size, 0));
  t.mock.restoreAll();
  await env.close();
  const again = await open(a);
  assert.deepEqual(JSON.parse(again.workspace.get(api.WRITING)), JSON.parse(count(2)));
  await again.close();
});

for (const fault of ['flush', 'early EOF', 'altered', 'substituted', 'truncated']) {
  test('staged replacement keeps the accepted document on fault: ' + fault, windows, async t => {
    const { a } = await pair(t);
    const env = await open(a, {create:true});
    await env.workspace.writing.write(count(1));
    const original = await tree(transport(a));
    const { openSync, fsyncSync, readSync, closeSync } = native;
    let stage, file, injected = false;
    t.mock.method(native, 'openSync', (path, flags, ...rest) => {
      const fd = openSync(path, flags, ...rest);
      if (!file && path.includes('.sw-write-')) { stage = fd; file = path; }
      return fd;
    });
    t.mock.method(native, 'fsyncSync', fd => {
      if (fd === stage && fault === 'flush') { injected = true; throw Error('simulated flush failure'); }
      return fsyncSync(fd);
    });
    t.mock.method(native, 'readSync', (fd, buf, ...rest) => {
      if (fd === stage && fault === 'early EOF') { injected = true; return 0; }
      const n = readSync(fd, buf, ...rest);
      if (fd === stage && fault === 'altered' && n && !injected) { injected = true; buf[0] ^= 1; }
      return n;
    });
    t.mock.method(native, 'closeSync', fd => {
      closeSync(fd);
      if (fd === stage) {
        stage = undefined;
        if (fault === 'truncated' && !injected) {
          injected = true;
          native.truncateSync(file, 1);
        }
        if (fault === 'substituted' && !injected) {
          injected = true;
          native.renameSync(file, file + '.old');
          native.writeFileSync(file, Buffer.alloc(native.statSync(file + '.old').size, 65), {flag:'wx'});
        }
      }
    });
    await assert.rejects(env.workspace.writing.write(count(2)));
    t.mock.restoreAll();
    assert.equal(injected, true);
    assert.deepEqual(await tree(transport(a)), original);
    await env.close();
    const again = await open(a);
    assert.deepEqual(JSON.parse(again.workspace.get(api.WRITING)), JSON.parse(count(1)));
    await again.close();
  });
}

test('readback after publication still detects a changed destination and keeps the local recovery copy', windows, async t => {
  const { a } = await pair(t);
  const env = await open(a, {create:true});
  await env.workspace.writing.write(count(1));
  const original = await tree(transport(a));
  const { renameSync } = native;
  let changed = false;
  const handle = t.mock.method(native, 'renameSync', (src, dst) => {
    renameSync(src, dst);
    if (dst === join(transport(a), 'writing.json') && !changed) {
      changed = true;
      native.writeFileSync(dst, count(3));
    }
  });
  await assert.rejects(env.workspace.writing.write(count(2)));
  handle.mock.restore();
  assert.equal(changed, true);
  assert.equal((await tree(transport(a)))['manifest.json'], original['manifest.json']);
  assert.deepEqual(await tree(env.workspace.exportVerified()), original);
  await env.close();
});
