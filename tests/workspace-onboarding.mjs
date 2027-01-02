import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import * as fs from 'node:fs/promises';
import { create, ids, open, pair, tree, transport, transfer } from './support/portable.mjs';
import { desktopVault } from './support/desktop-vault.mjs';
import { pluginHarness } from './support/desktop-plugin.mjs';
import { runtime } from './support/runtime.mjs';

const test = (name, body) => nodeTest(name, { skip: process.platform !== 'win32' }, body);
const hidden = '.smart-workspace/async';
const standard = 'Smart Workspace Sync';
const absent = (path) => assert.rejects(fs.stat(path), { code: 'ENOENT' });
const copy = (a, b, path = hidden) => fs.cp(a.local(path), b.local(path), { recursive: true });
const read = (e) => e.receive(() => true);
const ui = await runtime(['dev/workspace-sync', 'i18n/language'], { Modal: class {} });
ui.setUiLanguage('zh-CN');
async function connect(t, mode = 'hidden') {
  const all = await pair(t);
  const { a, b } = all;
  const source = await open(a, { create: true });
  await create(source, 'root');
  const code = await source.enableAsyncSync(mode);
  await source.close();
  const path = mode === 'hidden' ? hidden : standard;
  await copy(a, b, path);
  const A = await open(a),
    B = await open(b, { asyncJoin: code });
  t.after(async () => {
    await A.close();
    await B.close();
  });
  return { ...all, A, B, path };
}

test('a personal folder with the reserved name never forces enrollment, becomes a destination or blocks hidden sync', async (t) => {
  const { a, b } = await pair(t);
  const start = await open(a, { create: true });
  await create(start, 'existing');
  await start.close();
  const personal = a.local(standard);
  await fs.mkdir(personal);
  await fs.writeFile(join(personal, 'notes.md'), 'My personal notes');
  await fs.mkdir(join(personal, 'base'));
  await fs.writeFile(join(personal, 'base', 'readme.json'), '{}');
  await fs.writeFile(join(personal, 'workspace.json'), '{"name":"personal","format":4}');
  const before = await tree(personal);
  const e = await open(a);
  t.after(() => e.close());
  assert.deepEqual(ids(e), ['existing']);
  await create(e, 'another');
  await assert.rejects(() => e.enableAsyncSync('visible'), { code: 'occupied' });
  assert.ok(e.workspace.disk.isCurrent());
  const key = await e.enableAsyncSync();
  await e.close();
  await copy(a, b);
  const B = await open(b, { asyncJoin: key });
  t.after(() => B.close());
  assert.deepEqual(ids(B).sort(), ['another', 'existing']);
  assert.deepEqual(await tree(personal), before);
});

test('only an incomplete SW header fences an active vault when an unrelated document uses format and generation', async (t) => {
  const { a } = await pair(t);
  const folder = a.local(standard);
  await fs.mkdir(folder);
  const header = join(folder, 'workspace.json');
  await fs.writeFile(header, '{"format":4,"generation":"personal","owner":"me"}');
  const current = await open(a, { create: true });
  t.after(() => current.close());
  await create(current, 'mine');
  assert.ok(current.workspace.disk.isCurrent());
  await fs.writeFile(header, '{"format":4,"generation":"f64a17a');
  assert.equal(current.workspace.disk.isCurrent(), false);
  await assert.rejects(() => create(current, 'unsafe'));
});

test('an unrelated broken JSON document does not claim an empty vault, but a lone SW receipt fences it', async (t) => {
  const { a, b } = await pair(t);
  const folder = b.local(standard);
  await fs.mkdir(folder);
  await fs.writeFile(join(folder, 'workspace.json'), '{');
  const existing = await open(b, { create: true });
  t.after(() => existing.close());
  await create(existing, 'mine');
  const A = await open(a, { create: true });
  await create(A, 'root');
  await A.enableAsyncSync('visible');
  await A.close();
  const owner = await open(a);
  t.after(() => owner.close());
  await create(owner, 'later');
  owner.exchange.flush();
  await read(owner);
  const receipt = 'ack-' + owner.exchange.deviceId + '.json';
  await fs.mkdir(join(folder, 'control'));
  await fs.copyFile(a.local(standard + '/control/' + receipt), join(folder, 'control', receipt));
  assert.equal(existing.workspace.disk.isCurrent(), false);
  await assert.rejects(() => create(existing, 'unsafe'));
});

test('only a verified current peer frontier can confirm delivery, a missing receipt is restored without edits', async (t) => {
  const { a, b, A, B, path } = await connect(t);
  for (let i = 0; i < 3; i++) {
    await copy(b, a);
    await read(A);
    await copy(a, b);
    await read(B);
  }
  await create(A, 'progress');
  A.exchange.flush();
  await copy(a, b);
  await read(B);
  await copy(b, a);
  await read(A);
  const ack = path + '/control/ack-' + B.exchange.deviceId + '.json';
  const previous = await fs.readFile(b.local(ack));
  assert.equal(A.exchange.status.peers[0].received, 1);
  await fs.writeFile(a.local(ack), previous.subarray(0, 25));
  await read(A);
  assert.equal(A.exchange.status.peers[0].received, 0);
  assert.ok(A.exchange.status.damaged);
  await fs.unlink(b.local(ack));
  await read(B);
  assert.deepEqual(await fs.readFile(b.local(ack)), previous);
  await copy(b, a);
  await read(A);
  assert.equal(A.exchange.status.peers[0].received, 1);
  assert.equal(A.exchange.status.damaged, 0);
});

test('manual repair preserves a torn local receipt and supplies an independently readable replacement once', async (t) => {
  const { a, b, A, B, path } = await connect(t);
  const ack = path + '/control/ack-' + B.exchange.deviceId + '.json';
  const damaged = Buffer.from('{"truncated":');
  await fs.writeFile(b.local(ack), damaged);
  await create(B, 'progress');
  B.exchange.flush();
  await read(B);
  assert.ok(B.exchange.status.damaged);
  B.exchange.repair();
  const before = await tree(b.local(path));
  B.exchange.repair();
  assert.deepEqual(await tree(b.local(path)), before);
  assert.deepEqual(await fs.readFile(b.local(ack)), damaged);
  await copy(b, a);
  await read(A);
  assert.ok(A.exchange.status.peers.some((p) => p.actor === B.exchange.deviceId));
  assert.ok(ids(A).includes('progress'));
  const repairs = Object.keys(before).filter((k) => k.startsWith('repair'));
  const packets = await Promise.all(
    repairs.map(async (k) =>
      JSON.parse(Buffer.from(JSON.parse(await fs.readFile(b.local(path + '/' + k), 'utf8')).data, 'base64'))
    )
  );
  assert.equal(packets.filter((x) => x.type === 'receipt').length, 1);
});

test('an empty ordinary directory cannot be commandeered, real fragments fence a running sequential instance before the header arrives', async (t) => {
  const { a, b } = await pair(t);
  const start = await open(a, { create: true });
  await create(start, 'one');
  await transfer(a, b);
  await fs.mkdir(b.local(standard));
  const sequential = await open(b);
  t.after(() => sequential.close());
  await assert.rejects(() => sequential.enableAsyncSync('visible'), { code: 'occupied' });
  const key = await start.enableAsyncSync('visible');
  await start.close();
  await copy(a, b, standard + '/base');
  assert.equal(sequential.workspace.disk.isCurrent(), false);
  await assert.rejects(() => create(sequential, 'late'));
  await sequential.close();
  await assert.rejects(
    () => open(b, { create: true }),
    (e) => ['join', 'incomplete'].includes(e.code)
  );
  await assert.rejects(() => open(b, { asyncJoin: key }), { code: 'incomplete' });
  await copy(a, b, standard);
  const joined = await open(b, { asyncJoin: key });
  t.after(() => joined.close());
  assert.deepEqual(ids(joined), ['one']);
});

test('a new device that has no files must choose a path before a restored view can write a first task', async (t) => {
  const { b } = await pair(t);
  const { plugin, commands } = await pluginHarness(b);
  await plugin.onload();
  t.after(async () => {
    plugin.onunload();
    await plugin.backgroundShutdown;
  });
  const calls = [];
  plugin.openSyncDialog = () => calls.push('choose');
  const openEntry = commands.get('open-workspace');
  await openEntry.callback();
  assert.deepEqual(calls, ['choose']);
  assert.equal(plugin.portable, undefined);
  assert.equal(plugin.recoveryReason.code, 'waiting');
  await absent(transport(b));
  assert.deepEqual(await fs.readdir(b.plugin), []);
});

// Exercise the real modal handlers and enrollment against a slow disk.
// Only the Obsidian DOM and the boundary after successful enrollment are stubbed.
function joinControls(dialog, code) {
  const nodes = [];
  const doc = {
    createElement(tag) {
      const node = { tag, ownerDocument: doc, append() {}, setAttribute(k, v) { this[k] = v; }, click() { this.work = this.onclick(); } };
      nodes.push(node);
      return node;
    },
  };
  dialog.contentEl = {
    ownerDocument: doc, append() {}, replaceChildren() { nodes.length = 0; },
    querySelector(selector) {
      if (selector.includes('.sws-sync-message[role=status]'))
        return nodes.find((el) => el.className === 'sws-sync-message' && el.role === 'status');
      return null;
    },
  };
  dialog.close = () => dialog.onClose();
  dialog.draw();
  const text = nodes.find((el) => el.type === 'text');
  const check = nodes.find((el) => el.type === 'checkbox');
  const button = nodes.find((el) => el.tag === 'button' && el.className === 'mod-cta');
  text.value = code;
  text.oninput();
  check.checked = true;
  check.onchange();
  return { text, check, button, nodes };
}

nodeTest('successful enrollment keeps the open dialog live for the first peer receipt', async () => {
  let active = false;
  const peer = { actor: 'peer', verified: false, received: 0 };
  const dialog = new ui.WorkspaceSyncModal({}, {
    mode: () => active ? 'active' : 'join',
    status: () => ({ actor: 'this-pc', own: 0, conflicts: [], peers: [peer], path: hidden }),
    join: async (code, attempt) => {
      assert.equal(attempt.current(), true);
      attempt.saving();
      active = true;
    },
  });
  const { button, nodes } = joinControls(dialog, '0123456789ab');
  button.click();
  await button.work;
  const title = () => nodes.find((node) => node.tag === 'h3')?.textContent;
  assert.equal(title(), '等待双向确认');
  peer.verified = true;
  dialog.refresh();
  assert.equal(title(), '双向传输已验证');
});

for (const mode of ['queued', 'close', 'code', 'consent', 'unload', 'committed', 'retry', 'close-retry']) {
  test('a device joins only with current consent and shutdown drains the attempt: ' + mode, async (t) => {
    const { a, b } = await pair(t);
    const seed = await open(a, { create: true });
    await create(seed, 'root');
    let code = await seed.enableAsyncSync();
    await seed.close();
    await copy(a, b);
    if (mode.endsWith('retry')) {
      const sender = await open(a);
      code = await sender.exchange.invitation();
      await sender.close();
    }
    b.activate();
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    let armed = false;
    const { plugin } = await pluginHarness(b, {
      ...fs,
      async lstat(path, ...args) {
        if (armed && path === b.plugin) {
          armed = false;
          entered.resolve();
          await release.promise;
        }
        return fs.lstat(path, ...args);
      },
    });
    plugin.startFocusRuntime = async () => {
      if (mode === 'committed') {
        entered.resolve();
        await release.promise;
      }
      plugin.onunload();
    };
    await plugin.onload();
    plugin.observer.close();
    plugin.observer = undefined;
    plugin.openSyncDialog();
    const modal = plugin.syncDialog;
    const { text, check, button } = joinControls(modal, code);
    t.after(async () => {
      release.resolve();
      await button.work;
      plugin.onunload();
      await plugin.backgroundShutdown;
    });
    if (mode.endsWith('retry')) {
      button.click();
      await button.work;
      assert.equal(typeof modal.retryJoin, 'function');
      await copy(a, b);
      armed = true;
      modal.refresh(true);
    } else {
      if (mode === 'queued') plugin.checking = release.promise;
      else if (mode !== 'committed') armed = true;
      button.click();
    }
    if (mode !== 'queued') await Promise.race([entered.promise, button.work.then(() => assert.fail('join ended early'))]);
    if (mode === 'code') {
      text.value = '';
      text.oninput();
      text.value = code;
      text.oninput();
    } else if (mode === 'consent') {
      check.checked = false;
      check.onchange();
      check.checked = true;
      check.onchange();
    } else if (mode === 'unload' || mode === 'committed') {
      if (mode === 'committed') assert.ok(text.disabled && check.disabled);
      plugin.onunload();
      let done = false;
      void plugin.backgroundShutdown.then(() => { done = true; });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(done, false, 'shutdown must not finish before the in-flight join settles');
    } else if (mode !== 'retry') modal.close();
    release.resolve();
    await button.work;
    if (!plugin.stopping) assert.equal(plugin.recoveryReason?.code, 'join', 'cancelled attempts remain joinable');
    if (mode === 'code' || mode === 'consent') {
      assert.equal(button.disabled, false);
      assert.equal(modal.retryJoin, undefined);
      modal.refresh(true);
      await button.work;
    }
    plugin.onunload();
    await plugin.backgroundShutdown;
    const committed = mode === 'committed' || mode === 'retry';
    const ledger = (await fs.readdir(b.plugin, { recursive: true })).some((f) => f.endsWith('cursor.json'));
    assert.equal(ledger, committed);
    const receipts = (await fs.readdir(b.local(hidden + '/control'))).filter((f) => f.startsWith('ack-'));
    assert.equal(receipts.length, committed ? 1 : 0);
    if (!committed) await assert.rejects(() => open(b), { code: 'join' });
    else {
      const again = await open(b);
      assert.deepEqual(ids(again), ['root']);
      await again.close();
    }
  });
}

test('an explicitly started empty workspace can issue a handoff without a dummy task, and will not overwrite a late source', async (t) => {
  const { a, b } = await pair(t);
  const A = await open(a, { create: true, deferCreation: true });
  const B = await open(b, { create: true, deferCreation: true });
  t.after(async () => {
    await A.close();
    await B.close();
  });
  await absent(transport(a));
  const key = await A.enableAsyncSync();
  await A.close();
  await copy(a, b);
  const incoming = await tree(transport(b));
  await assert.rejects(() => B.enableAsyncSync());
  assert.deepEqual(await tree(transport(b)), incoming);
  await B.close();
  const joined = await open(b, { asyncJoin: key });
  t.after(() => joined.close());
  assert.deepEqual(ids(joined), []);
  await create(joined, 'real-first');
  joined.exchange.flush();
  const again = await open(a);
  t.after(() => again.close());
  await copy(b, a);
  await read(again);
  assert.deepEqual(ids(again), ['real-first']);
});

for (const mode of ['hidden', 'visible'])
  test('automatic round trip requires distinct receipts with no dummy edits in ' + mode + ' mode', async (t) => {
    const { a, b, A, B, path } = await connect(t, mode);
    const ok = (env) => env.exchange.status.peers.filter((p) => p.verified).length;
    assert.equal(ok(A), 0);
    assert.equal(ok(B), 0);
    assert.match(ui.statusText(A.exchange.status), /等待/);
    assert.match(ui.statusText(B.exchange.status), /等待|核对/);
    for (let i = 0; i < 3; i++) {
      await copy(a, b, path);
      await read(B);
    }
    assert.equal(ok(B), 0, 'one way transport must not confirm B');
    await copy(b, a, path);
    await read(A);
    assert.equal(ok(A), 0, 'A has not yet seen a returned receipt');
    await copy(a, b, path);
    await read(B);
    assert.equal(ok(B), 1);
    await copy(b, a, path);
    await read(A);
    assert.equal(ok(A), 1);
    for (const env of [A, B]) {
      assert.equal(env.exchange.status.own, 0);
      assert.deepEqual(ids(env), ['root']);
      assert.match(ui.statusText(env.exchange.status), /双向/);
    }
    await absent(a.local(path + '/changes'));
    await absent(b.local(path + '/changes'));
    for (let i = 0; i < 2; i++) {
      await copy(a, b, path);
      await read(B);
      await copy(b, a, path);
      await read(A);
    }
    const stable = await tree(a.local(path));
    for (let i = 0; i < 3; i++) {
      await copy(a, b, path);
      await read(B);
      await copy(b, a, path);
      await read(A);
    }
    assert.deepEqual(await tree(a.local(path)), stable);
    await B.close();
    const again = await open(b);
    t.after(() => again.close());
    assert.equal(ok(again), 1);
    await create(again, 'real');
    assert.match(ui.statusText(again.exchange.status), /待发送/);
    again.exchange.flush();
    assert.doesNotMatch(ui.statusText(again.exchange.status), /已知设备已接收/);
    await copy(b, a, path);
    await read(A);
    await copy(a, b, path);
    await read(again);
    assert.match(ui.statusText(again.exchange.status), /已知设备已接收/);
  });

test('a third PC does not inherit the earlier pair’s completed round trip', async (t) => {
  const { dir, a, b, A, B } = await connect(t);
  for (let i = 0; i < 3; i++) {
    await copy(b, a);
    await read(A);
    await copy(a, b);
    await read(B);
  }
  const c = await desktopVault(dir, 'third', 'new-profile');
  const code = A.exchange.invitation();
  await copy(a, c);
  const C = await open(c, { asyncJoin: code });
  t.after(() => C.close());
  await read(C);
  assert.ok(C.exchange.status.peers.length >= 2);
  assert.ok(C.exchange.status.peers.every((p) => p.verified === false));
  await copy(c, a);
  await read(A);
  await copy(a, c);
  await read(C);
  const checked = C.exchange.status.peers.filter((p) => p.verified);
  assert.deepEqual(
    checked.map((p) => p.actor),
    [A.exchange.deviceId]
  );
  assert.equal(C.exchange.status.own, 0);
});

test('the join exchange and daily acks never ask a file provider to delete control files', async (t) => {
  const { a, b, A, B, path } = await connect(t);
  const folder = (v) => v.local(path + '/control');
  const files = async (v) => (await fs.readdir(folder(v))).sort();
  const first = await files(b);
  for (let i = 0; i < 3; i++) {
    await copy(b, a);
    await read(A);
    await copy(a, b);
    await read(B);
  }
  const settled = await files(b);
  assert.ok(
    first.every((f) => settled.includes(f)),
    'initial receipt should keep its filename'
  );
  assert.equal(settled.length, 3);
  const before = await tree(folder(b));
  await create(B, 'edit');
  B.exchange.flush();
  await read(B);
  const after = await tree(folder(b));
  assert.deepEqual(await files(b), settled);
  assert.equal(settled.filter((name) => before[name] !== after[name]).length, 1);
  await copy(b, a);
  await read(A);
  await copy(a, b);
  await read(B);
  assert.deepEqual(await files(a), settled);
  assert.deepEqual(await files(b), settled);
  assert.equal(B.exchange.status.peers[0].received, 1);
});
