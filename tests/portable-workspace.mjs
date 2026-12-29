import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import * as fs from 'node:fs/promises';
import {
  api,
  pair,
  transfer,
  transport,
  tree,
  legacyTree,
  open,
  legacy,
  create,
  ids,
  habit,
  focus,
  writing,
} from './support/portable.mjs';
import { desktopVault } from './support/desktop-vault.mjs';

async function checkTransferredFocus(store, subject) {
  const sessions = await store.history();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].subject, subject);
  const summary = api.buildFocusRangeSummary(sessions, '2026-12-26', '2026-12-28');
  assert.equal(summary.effectiveSeconds, 300);
  assert.equal(summary.sessionCount, 1);
  assert.equal(summary.pomodoroRounds, 0);
  assert.deepEqual(sessions[0].segments, []);
  assert.equal('plan' in sessions[0], false);
}

test('a missing or half delivered workspace is never initialized by startup or retry', async (t) => {
  const { a, b } = await pair(t);
  await assert.rejects(open(b), { code: 'waiting' });
  assert.equal(await b.adapter.exists('SW-Sync'), false);
  assert.equal(await b.adapter.exists('.smart-workspace'), false);
  const source = await open(a, { create: true });
  await create(source, 'a');
  await source.close();
  await fs.mkdir(transport(b), { recursive: true });
  await fs.copyFile(join(transport(a), 'manifest.json'), join(transport(b), 'manifest.json'));
  const partial = await tree(transport(b));
  await assert.rejects(open(b, { create: true }), { code: 'incomplete' });
  assert.deepEqual(await tree(transport(b)), partial);
  await transfer(a, b);
  const ready = await open(b);
  assert.deepEqual(ids(ready), ['a']);
  await ready.close();
});

for (const layout of ['loose', 'journal-v1'])
  test(
    layout + ' · original upgrade → new profile → original → new profile',
    { skip: process.platform !== 'win32' },
    async (t) => {
      const { a, b } = await pair(t);
      await legacy(a, layout);
      const original = await legacyTree(a);
      const settings = {
        activeWorkspaceAppearance: { projectFolder: 'Reading projects', accentColor: '#336699' },
        sw020Reminders: {
          ...api.emptyReminderData(),
          credential: { encryptedSecret: 'SECRET-LOCAL-ONLY', fingerprint: 'local', updatedAt: 3 },
        },
      };
      const first = await open(a, { pluginData: settings });
      const identity = first.workspace.id;
      assert.deepEqual(ids(first), ['a']);
      assert.equal(first.pluginData.activeWorkspaceAppearance.accentColor, '#336699');
      assert.deepEqual(await first.workspace.habits.read(), habit);
      await create(first, 'b');
      await first.close();
      assert.deepEqual(await legacyTree(a), original);
      const raw = Object.values(await tree(transport(a)))
        .map((b64) => Buffer.from(b64, 'base64').toString())
        .join('');
      assert.doesNotMatch(raw, /SECRET-LOCAL-ONLY|active000|fake-device-001|SingleMachineTodo|#336699/);
      await transfer(a, b);
      // Even a mistakenly synchronized old binding and data.json cannot grant machine identity.
      await fs.copyFile(join(a.plugin, 'environment.json'), join(b.plugin, 'environment.json'));
      const second = await open(b, { pluginData: settings });
      assert.equal(second.workspace.id, identity);
      assert.notEqual(second.workspace.deviceId, first.workspace.deviceId);
      assert.equal(second.pluginData.activeWorkspaceAppearance.projectFolder, 'Reading projects');
      assert.notEqual(second.pluginData.activeWorkspaceAppearance.accentColor, '#336699');
      assert.ok(!JSON.stringify(second.pluginData).includes('SECRET-LOCAL-ONLY'));
      assert.deepEqual(ids(second), ['a', 'b']);
      assert.deepEqual(await second.workspace.habits.read(), habit);
      assert.deepEqual(JSON.parse(await second.workspace.writing.loadOrCreate('{}')), writing);
      const store = new api.FocusStore(second.adapter);
      await checkTransferredFocus(store, 'Revised');
      assert.equal(await store.active(), null);
      await store.archive({ ...focus, subject: 'Second edit' });
      await second.workspace.habits.compareAndWrite(1, { ...habit, revision: 2, records: [] });
      const removed = { ...writing, files: [{ ...writing.files[0], removed: true }] };
      await second.workspace.writing.write(JSON.stringify(removed));
      await create(second, 'c');
      await second.close();
      await transfer(b, a);
      const third = await open(a, { pluginData: settings });
      assert.deepEqual(ids(third), ['a', 'b', 'c']);
      assert.equal(third.workspace.id, identity);
      assert.equal(third.workspace.deviceId, first.workspace.deviceId);
      assert.deepEqual((await third.workspace.habits.read()).records, []);
      assert.deepEqual(JSON.parse(await third.workspace.writing.loadOrCreate('{}')), removed);
      const again = new api.FocusStore(third.adapter);
      await checkTransferredFocus(again, 'Second edit');
      await again.remove(focus);
      await create(third, 'd');
      await third.close();
      await transfer(a, b);
      for (let i = 0; i < 2; i++) {
        const prior = await tree(transport(b));
        const last = await open(b);
        assert.deepEqual(ids(last), ['a', 'b', 'c', 'd']);
        assert.deepEqual(await new api.FocusStore(last.adapter).history(), []);
        assert.deepEqual(await tree(transport(b)), prior);
        if (i) await create(last, 'e');
        await last.close();
        if (!i) await transfer(a, b);
      }
      const persisted = await open(b);
      assert.deepEqual(ids(persisted), ['a', 'b', 'c', 'd', 'e']);
      await persisted.close();
      assert.deepEqual(await legacyTree(a), original);
    }
  );

test('a timer paused across midnight keeps exact daily totals after transfer and return', async (t) => {
  const { a, b } = await pair(t);
  const first = await open(a, { create: true });
  const store = new api.FocusStore(first.adapter);
  let now = new Date(2026, 11, 29, 23, 58).getTime();
  const controller = new api.FocusController(store, {}, () => now, () => 'cross-midnight');
  await controller.initialize();
  await controller.start('Reading', { kind: 'project', projectId: 'P' }, { mode: 'stopwatch' }, 'off');
  now += 100_000;
  await controller.pauseResume();
  now += 40_000;
  await controller.pauseResume();
  now += 100_000;
  await controller.heartbeat();
  now += 100_000;
  const session = await controller.end(true);
  await controller.drain();
  assert.equal(session.effectiveFocusSeconds, 300);
  assert.equal(session.pausedSeconds, 40);
  assert.equal(session.segments.length, 1);
  await first.close();

  for (const [from, to, subject] of [[a, b, 'Reading'], [b, a, 'Revised']]) {
    await transfer(from, to);
    const env = await open(to);
    const incoming = new api.FocusStore(env.adapter);
    const rows = await incoming.history();
    assert.deepEqual(rows, [{ ...session, subject }]);
    const summary = api.buildFocusRangeSummary(rows, '2026-12-29', '2026-12-30');
    assert.equal(summary.days.get('2026-12-29'), 100);
    assert.equal(summary.days.get('2026-12-30'), 200);
    assert.equal(summary.effectiveSeconds, 300);
    if (to === b) await incoming.archive({ ...rows[0], subject: 'Revised' });
    await env.close();
  }
});

test('refuse foreign, rolled-back, branched or conflicting copies without changing either history', async (t) => {
  const { a, b, dir } = await pair(t);
  const first = await open(a, { create: true });
  await create(first, 'a');
  await first.close();
  await transfer(a, b);
  const copy = await open(b);
  const before = join(dir, 'before');
  await fs.cp(transport(b), before, { recursive: true });
  await create(copy, 'b');
  await copy.close();
  const good = join(dir, 'confirmed');
  await fs.cp(transport(b), good, { recursive: true });
  const check = async (code) => {
    const received = await tree(transport(b));
    await assert.rejects(open(b), { code });
    assert.deepEqual(await tree(transport(b)), received);
  };
  await fs.cp(before, transport(b), { recursive: true });
  await check('rollback');
  const branch = await open(a);
  await create(branch, 'c');
  await branch.close();
  await transfer(a, b);
  await check('fork');
  const other = await desktopVault(dir, 'third', 'user-C');
  const foreign = await open(other, { create: true });
  await create(foreign, 'different');
  await foreign.close();
  await transfer(other, b);
  await check('foreign');
  await fs.cp(good, transport(b), { recursive: true });
  await fs.writeFile(join(transport(b), 'manifest (conflicted copy).json'), '{}');
  await check('conflict');
  await fs.unlink(join(transport(b), 'manifest (conflicted copy).json'));
  const ready = await open(b);
  assert.deepEqual(ids(ready), ['a', 'b']);
  await ready.close();
});

test('damage during an open session fences every producer and preserves the last good copy', async (t) => {
  const { a, b } = await pair(t);
  const live = await open(a, { create: true });
  await create(live, 'a');
  const before = await tree(transport(a));
  const chunk = (await fs.readdir(transport(a))).find((n) => n !== 'manifest.json');
  const path = join(transport(a), chunk);
  const bytes = await fs.readFile(path);
  bytes[8] ^= 1;
  await fs.writeFile(path, bytes);
  const damaged = await tree(transport(a));
  await assert.rejects(create(live, 'lost'));
  await assert.rejects(live.workspace.habits.compareAndWrite(0, habit));
  await assert.rejects(live.workspace.writing.write(JSON.stringify(writing)));
  await assert.rejects(new api.FocusStore(live.adapter).archive(focus));
  await assert.rejects(live.runtime.materializeTodayRecurrences());
  assert.equal(live.runtime.status, 'error');
  assert.deepEqual(ids(live), ['a']);
  assert.deepEqual(await tree(transport(a)), damaged);
  const backup = await live.workspace.exportVerified();
  assert.deepEqual(await tree(backup), before);
  await live.close();
  await fs.cp(backup, transport(b), { recursive: true });
  const restored = await open(b);
  assert.deepEqual(ids(restored), ['a']);
  await restored.close();
});

for (const [layout, folder] of [
  ['journal-v1', '.smart-workspace/todos/v1'],
  ['loose', 'Smart WorkSpace Data/todos/v1'],
])
  test(
    'read-only validation of the old ' + folder + ' layout and a later change of vault path',
    { skip: process.platform !== 'win32' },
    async (t) => {
      const { a, b, dir } = await pair(t);
      await legacy(a, layout);
      // Move just the synthetic fixture into each historic path.
      const source = a.local('.smart-workspace/todos'),
        saved = a.local('temporary');
      await fs.rename(source, saved);
      await fs.mkdir(join(a.local(folder), '..'), { recursive: true });
      await fs.rename(saved, a.local(folder));
      const before = await tree(a.local(folder));
      const preserved = folder.startsWith('.smart-workspace/')
        ? join(api.locations(a.options.vaultRoot).privateRoot, 'previous', folder) : a.local(folder);
      const env = await open(a);
      assert.deepEqual(ids(env), ['a']);
      assert.deepEqual(await tree(preserved), before);
      await create(env, 'b');
      await env.close();
      const moved = await desktopVault(dir, 'renamed/原工作台', 'user-A');
      await transfer(a, moved);
      await fs.cp(a.plugin, moved.plugin, { recursive: true });
      const same = await open(moved);
      assert.notEqual(same.workspace.deviceId, env.workspace.deviceId);
      await create(same, 'c');
      await same.close();
      await transfer(moved, b);
      const peer = await open(b);
      assert.deepEqual(ids(peer), ['a', 'b', 'c']);
      await peer.close();
      // A copy under a new absolute path is a separate device. Its observed
      // tip protects the returning host even if the entire local folder is replaced.
      const seen = {id:same.workspace.id, tip:same.workspace.revision};
      const anchor = {read:()=>seen, save:()=>assert.fail('unexpected confirmation')};
      await assert.rejects(open(a,{anchor}), {code:'rollback'});
      await transfer(b, a);
      const back = await open(a);
      assert.deepEqual(ids(back), ['a', 'b', 'c']);
      assert.deepEqual(await tree(preserved), before);
      await back.close();
    }
  );

test(
  'copied unprovable legacy data and simultaneous old locations are preserved without adoption',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { a, b } = await pair(t);
    await legacy(a, 'journal-v1');
    await fs.cp(a.local('.smart-workspace'), b.local('.smart-workspace'), { recursive: true });
    await fs.cp(a.plugin, b.plugin, { recursive: true });
    const original = await tree(b.options.vaultRoot);
    await assert.rejects(open(b, { create: true }), { code: 'legacy' });
    assert.deepEqual(await tree(b.options.vaultRoot), original);
    await fs.cp(a.local('.smart-workspace/todos'), a.local('Smart WorkSpace Data/todos/v1'), { recursive: true });
    const conflicting = await tree(a.options.vaultRoot);
    await assert.rejects(open(a), { code: 'legacy' });
    assert.deepEqual(await tree(a.options.vaultRoot), conflicting);
  }
);
