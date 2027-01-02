import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import {
  pair,
  create,
  ids,
  open,
  from,
  tree,
  transport,
  habit,
  writing,
  focus,
  api,
} from './support/portable.mjs';
import { desktopVault } from './support/desktop-vault.mjs';
import { pluginHarness } from './support/desktop-plugin.mjs';

const test = (name, body) => nodeTest(name, { skip: process.platform !== 'win32' }, body);
const hidden = '.smart-workspace/async';
const visible = 'Smart Workspace Sync';
const exchange = (v) => v.local(hidden);
const legacyFiles = async (v) =>
  Object.fromEntries(Object.entries(await tree(transport(v))).filter(([path]) => !path.startsWith('async' + sep)));
const copy = (a, b) => fs.cp(exchange(a), exchange(b), { recursive: true, force: true });
async function connected(t, seed) {
  const { dir, a, b } = await pair(t);
  const initial = await open(a, { create: true, recurrenceToday: () => from });
  await create(initial, 'root');
  if (seed) await seed(initial);
  const ticket = await initial.enableAsyncSync();
  await initial.close();
  const A = await open(a);
  await copy(a, b);
  const B = await open(b, { asyncJoin: ticket });
  t.after(async () => {
    await A.close();
    await B.close();
  });
  return { dir, a, b, A, B, ticket };
}
async function deliver(source, target, a, b) {
  source.exchange.flush();
  await copy(a, b);
  await target.receive(() => true);
}

test('a future exchange format keeps writes paused across cached scans until the unknown file is gone', async (t) => {
  const { b, B } = await connected(t);
  const dir = join(exchange(b), 'control');
  const ack = join(dir, 'ack-' + B.exchange.deviceId + '.json');
  const future = join(dir, 'later-format.json');
  const raw = JSON.stringify({ ...JSON.parse(await fs.readFile(ack, 'utf8')), format: 5 });
  await fs.writeFile(future, raw);
  for (let i = 0; i < 3; i++) {
    await B.receive(() => true);
    assert.ok(B.exchange.status.suspended, 'scan ' + (i + 1));
    assert.equal(await fs.readFile(future, 'utf8'), raw);
  }
  await assert.rejects(() => create(B, 'blocked'));
  await fs.unlink(future);
  await B.receive(() => true);
  assert.equal(B.exchange.status.suspended, false);
  await create(B, 'resumed');
  assert.deepEqual(ids(B).sort(), ['resumed', 'root']);
});

test('enabling async keeps every shared file under .smart-workspace by default, including recovery', async (t) => {
  const { a, b } = await pair(t);
  const source = await open(a, { create: true });
  t.after(() => source.close());
  await create(source, 'root');
  const before = await fs.readdir(a.options.vaultRoot);
  const ticket = await source.enableAsyncSync();
  await source.close();
  assert.deepEqual(await fs.readdir(a.options.vaultRoot), before);
  assert.ok((await fs.stat(join(exchange(a), 'workspace.json'))).isFile());
  await fs.cp(transport(a), transport(b), { recursive: true });
  const B = await open(b, { asyncJoin: ticket });
  t.after(() => B.close());
  await create(B, 'hidden-edit');
  B.exchange.flush();
  assert.equal(B.exchange.status.pending, 0);
  assert.equal(B.exchange.status.path, hidden);
  assert.equal((await dataFiles(b)).length, 1);
  const backup = B.exchange.exportVerified();
  assert.ok((await fs.stat(join(backup, hidden, 'workspace.json'))).isFile());
  assert.ok((await fs.readFile(join(backup, 'RECOVERY.txt'), 'utf8')).includes('.smart-workspace'));
  for (const folder of [a.options.vaultRoot, b.options.vaultRoot, backup])
    await assert.rejects(fs.stat(join(folder, visible)), { code: 'ENOENT' });
});

test('visible compatibility mode keeps the previous location across enrollment, restart, editing and recovery', async (t) => {
  const { dir, a, b } = await pair(t);
  const source = await open(a, { create: true });
  await create(source, 'root');
  await fs.cp(transport(a), transport(b), { recursive: true });
  const original = await open(b);
  const ticket = await source.enableAsyncSync('visible');
  await source.close();
  await fs.cp(a.local(visible), b.local(visible), { recursive: true });
  assert.equal(original.workspace.disk.isCurrent(), false);
  await assert.rejects(() => create(original, 'unsafe'));
  await original.close();
  const A = await open(a);
  const B = await open(b, { asyncJoin: ticket });
  t.after(() => A.close());
  await create(B, 'on-b');
  await B.close();
  const again = await open(b);
  t.after(() => again.close());
  assert.equal(again.exchange.status.path, visible);
  assert.equal(A.exchange.status.path, visible);
  await fs.cp(b.local(visible), a.local(visible), { recursive: true });
  await A.receive(() => true);
  assert.deepEqual(ids(A).sort(), ['on-b', 'root']);
  const backup = A.exchange.exportVerified();
  const code = (await fs.readFile(join(backup, 'RECOVERY.txt'), 'utf8')).match(/[0-9a-f]{12}/)[0];
  const c = await desktopVault(dir, 'recovered-visible', 'user-C');
  await fs.cp(join(backup, visible), c.local(visible), { recursive: true });
  const restored = await open(c, { asyncJoin: code });
  t.after(() => restored.close());
  assert.deepEqual(ids(restored), ids(A));
  assert.equal(restored.exchange.status.path, visible);
  for (const v of [a, b, c]) await assert.rejects(fs.stat(exchange(v)), { code: 'ENOENT' });
});

test('the file explorer only hides an identified sync folder and honors a local display preference before enrollment', async (t) => {
  const { a, b } = await pair(t);
  const source = await open(a, { create: true });
  await create(source, 'root');
  await source.enableAsyncSync('visible');
  await source.close();
  await fs.mkdir(b.local(visible));
  await fs.writeFile(b.local(visible + '/personal.md'), 'My notes');
  const inspect = async (show, expected) => {
    b.activate();
    const { plugin } = await pluginHarness(b);
    const classes = new Set();
    const classList = {
      toggle(name, on) {
        if (on) classes.add(name);
        else classes.delete(name);
      },
    };
    const explorer = { view: { containerEl: { classList } } };
    plugin.app.workspace.getLeavesOfType = (type) => (type === 'file-explorer' ? [explorer] : []);
    plugin.app.loadLocalStorage = (key) => (key === 'smart-workspace-desktop:show-sync-folder' ? show : null);
    const before = await tree(b.options.vaultRoot);
    try {
      await plugin.onload();
      assert.equal(classes.has('sws-hide-sync-folder'), expected);
    } finally {
      plugin.onunload();
      await plugin.backgroundShutdown;
    }
    assert.equal(classes.has('sws-hide-sync-folder'), false);
    assert.deepEqual(await tree(b.options.vaultRoot), before);
  };
  await inspect(null, false);
  await fs.rename(b.local(visible), b.local('personal-folder'));
  await fs.cp(a.local(visible), b.local(visible), { recursive: true });
  await inspect(null, true);
  await inspect(true, false);
});

test('a second exchange blocks sending and first enrollment without touching either copy or losing pending work', async (t) => {
  const { dir, a, b, A, B } = await connected(t);
  const third = await desktopVault(dir, 'ambiguous', 'user-C');
  const ticket = A.exchange.invitation();
  await copy(a, third);
  await fs.cp(exchange(a), third.local(visible), { recursive: true });
  const before = await tree(third.options.vaultRoot);
  await assert.rejects(() => open(third, { asyncJoin: ticket }), rejected('exchangePath'));
  assert.deepEqual(await tree(third.options.vaultRoot), before);
  await create(A, 'pending');
  await fs.cp(exchange(a), a.local(visible), { recursive: true });
  const original = await tree(exchange(a));
  A.exchange.flush();
  assert.ok(A.exchange.status.pathConflict && A.exchange.status.suspended);
  assert.equal(A.exchange.status.pending, 1);
  assert.throws(() => A.exchange.invitation());
  assert.throws(() => A.exchange.repair());
  assert.deepEqual(await tree(exchange(a)), original);
  assert.deepEqual(await tree(a.local(visible)), original);
  await A.close();
  const paused = await open(a);
  t.after(() => paused.close());
  assert.ok(paused.exchange.status.suspended && paused.exchange.status.pathConflict);
  assert.ok((await fs.stat(join(paused.exchange.exportVerified(), hidden, 'workspace.json'))).isFile());
  await fs.rename(a.local(visible), a.local('other-copy'));
  await paused.receive(() => true);
  assert.equal(paused.exchange.status.suspended, false);
  await deliver(paused, B, a, b);
  assert.deepEqual(ids(B).sort(), ['pending', 'root']);
});

test('a misplaced exchange cannot change the selected path on a new or previously enrolled PC', async (t) => {
  const { dir, a, b, A, B } = await connected(t);
  const third = await desktopVault(dir, 'misplaced', 'user-C');
  const ticket = A.exchange.invitation();
  await fs.cp(exchange(a), third.local(visible), { recursive: true });
  await assert.rejects(() => open(third, { asyncJoin: ticket }), rejected('exchangePath'));
  await assert.rejects(fs.stat(transport(third)), { code: 'ENOENT' });
  await fs.rename(exchange(b), b.local(visible));
  await B.receive(() => true);
  assert.ok(B.exchange.status.suspended && B.exchange.status.pathConflict);
  assert.equal(B.exchange.status.path, hidden);
  await assert.rejects(() => create(B, 'wrong-path'));
  await fs.rename(b.local(visible), exchange(b));
  await B.receive(() => true);
  assert.equal(B.exchange.status.suspended, false);
  await create(B, 'back');
  await deliver(B, A, b, a);
  assert.ok(get(A, 'back'));
});

test('a junction in place of the nested sync directory cannot redirect a first enrollment', async (t) => {
  const { a, b } = await pair(t);
  const source = await open(a, { create: true });
  await create(source, 'root');
  const code = await source.enableAsyncSync();
  await source.close();
  const before = await tree(exchange(a));
  await fs.mkdir(transport(b));
  await fs.symlink(exchange(a), exchange(b), 'junction');
  await assert.rejects(() => open(b, { asyncJoin: code }), rejected('invalid'));
  assert.deepEqual(await tree(exchange(a)), before);
  assert.deepEqual(await fs.readdir(transport(b)), ['async']);
});

test('two enrolled Windows workspaces add same-day tasks offline, converge and can keep editing after a restart', async (t) => {
  const { a, b, A, B } = await connected(t);
  const legacy = await legacyFiles(a);
  await create(A, 'a');
  await create(B, 'b');
  assert.deepEqual(ids(A), ['root', 'a']);
  assert.deepEqual(ids(B), ['root', 'b']);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.deepEqual(ids(A), ids(B));
  assert.deepEqual(ids(A).sort(), ['a', 'b', 'root']);
  assert.deepEqual(A.runtime.query.store.dateOrder(from), B.runtime.query.store.dateOrder(from));
  assert.deepEqual(await legacyFiles(a), legacy);
  await A.close();
  await B.close();
  const again = await open(b);
  try {
    assert.deepEqual(ids(again).sort(), ['a', 'b', 'root']);
    await create(again, 'after');
    assert.deepEqual(ids(again).sort(), ['a', 'after', 'b', 'root']);
  } finally {
    await again.close();
  }
});

const get = (env, id = 'root') => env.runtime.query.get(id);
const edit = (env, commandId, request, id = 'root') =>
  env.runtime.submit({
    commandId,
    request: { todoId: id, ...request },
    expectedHeads: env.runtime.query.store.revision(id),
  });
const move = (env, date, id = 'day') => edit(env, id, { kind: 'schedule', date });
const changeTitle = (env, title, id = 'name') => edit(env, id, { kind: 'patch', patch: { title } });
const wed = '2026-12-30',
  fri = '2027-01-01',
  sat = '2027-01-02';
const choose = async (env, conflict, value) => {
  const item = conflict.candidates.find((x) => x.value === value);
  assert.ok(item, JSON.stringify(conflict));
  await env.receive(() => true, { id: conflict.id, selected: item.id });
};

test('concurrent task fields merge, a sequential edit supersedes the observed date', async (t) => {
  const { a, b, A, B } = await connected(t);
  await changeTitle(A, '实验数据');
  await move(B, wed);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const env of [A, B]) {
    assert.deepEqual(env.exchange.status.conflicts, []);
    assert.equal(get(env).scheduledDate, wed);
    assert.equal(get(env).title, '实验数据');
  }
  await move(A, fri, 'move-newer');
  await deliver(A, B, a, b);
  assert.equal(get(B).scheduledDate, fri);
  assert.deepEqual(B.exchange.status.conflicts, []);
});

const remind = (e, value, id = 'remind') => edit(e, id, { kind: 'patch', patch: { reminderAt: value } });
const onArrival = async (t, reverse, seed) => {
  const { a, b, A, B } = await connected(t, seed);
  const earlier = A.exchange.deviceId < B.exchange.deviceId;
  return earlier === reverse ? { a: b, b: a, A: B, B: A } : { a, b, A, B };
};
const reschedule = (e, kind) => {
  if (kind === 'schedule') return move(e, fri);
  if (kind === 'patch') return edit(e, 'move', { kind, patch: { scheduledDate: fri, important: true } });
  return e.runtime.submit({
    commandId: 'arrange',
    request: {
      kind, todoId: 'root', date: fri,
      block: { startMinute: 720, endMinute: 780, timeZone: 'Asia/Shanghai', updatedAt: at },
    },
    expectedHeads: e.runtime.query.store.revision('root'),
    expectedOrderHeads: { ['date:' + from]: e.runtime.query.store.dateRevision(from), ['date:' + fri]: [] },
    expectedScheduleHeads: { [from]: [], [fri]: [] },
  });
};
for (const reverse of [false, true]) {
  for (const kind of ['schedule', 'patch', 'arrange']) {
    test(`concurrent ${kind} preserves an explicitly changed reminder date (move first: ${!reverse})`, async (t) => {
      const { a, b, A, B } = await onArrival(t, reverse, (e) => remind(e, from + ' 09:00', 'initial'));
      await reschedule(A, kind);
      await remind(B, wed + ' 10:00');
      await deliver(A, B, a, b);
      await deliver(B, A, b, a);
      for (const e of [A, B]) {
        assert.deepEqual(e.exchange.status.conflicts, []);
        assert.equal(e.exchange.status.damaged, 0);
        assert.equal(get(e).scheduledDate, fri);
        assert.equal(get(e).reminderAt, wed + ' 10:00');
        if (kind === 'patch') assert.equal(get(e).important, true);
        if (kind === 'arrange') assert.equal(e.runtime.query.timeBlocks().length, 1);
      }
      await changeTitle(A, 'after');
      await deliver(A, B, a, b);
      await B.close();
      const again = await open(b);
      t.after(() => again.close());
      assert.equal(get(again).reminderAt, wed + ' 10:00');
      assert.equal(get(again).title, 'after');
    });
  }
  test(`concurrent time-only reminder and date move pause until a decision (move first: ${!reverse})`, async (t) => {
    const { a, b, A, B } = await onArrival(t, reverse, (e) => remind(e, from + ' 09:00', 'initial'));
    await move(A, fri);
    await remind(B, from + ' 10:00');
    await deliver(B, A, b, a);
    await deliver(A, B, a, b);
    const [issue] = A.exchange.status.conflicts;
    assert.ok(issue);
    assert.deepEqual(issue.candidates.map((x) => x.value).sort(), [from + ' 10:00', fri + ' 10:00']);
    for (const e of [A, B]) {
      assert.deepEqual(e.exchange.status.conflicts, [issue]);
      assert.equal(e.exchange.canNotify('root', false), false);
      assert.equal(e.exchange.canNotify('root', true), false);
      assert.equal(get(e).scheduledDate, fri);
    }
    await assert.rejects(() => move(B, sat, 'blocked'));
    await assert.rejects(() => remind(B, wed + ' 11:00', 'blocked-reminder'));
    await changeTitle(B, 'after');
    const selected = (reverse ? from : fri) + ' 10:00';
    await choose(B, issue, selected);
    await deliver(B, A, b, a);
    await A.close();
    const again = await open(a);
    t.after(() => again.close());
    for (const e of [again, B]) {
      assert.deepEqual(e.exchange.status.conflicts, []);
      assert.equal(e.exchange.status.damaged, 0);
      assert.equal(e.exchange.canNotify('root', false), true);
      assert.equal(get(e).title, 'after');
      assert.equal(get(e).scheduledDate, fri);
      assert.equal(get(e).reminderAt, selected);
    }
  });
}

test('a concurrent reminder and removal of the task date cannot leave an invalid replay', async (t) => {
  const { a, b, A, B } = await onArrival(t, true);
  await move(A, null);
  await remind(B, wed + ' 10:00');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.equal(A.exchange.status.damaged, 0);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  await choose(A, issue, 'Unscheduled / 未安排');
  await deliver(A, B, a, b);
  assert.equal(get(B).reminderAt, '');
  assert.equal(get(B).scheduledDate, null);
});

for (const reverse of [false, true]) {
  test(`a discarded reminder stays cleared after a new date is scheduled (move first: ${!reverse})`, async (t) => {
    const { a, b, A, B } = await onArrival(t, reverse);
    await move(A, null);
    await remind(B, wed + ' 10:00');
    await deliver(A, B, a, b);
    await choose(B, B.exchange.status.conflicts[0], 'Unscheduled / 未安排');
    await deliver(B, A, b, a);
    await move(A, sat, 'again');
    await create(B, 'trigger');
    await deliver(A, B, a, b);
    await deliver(B, A, b, a);
    for (const e of [A, B]) {
      assert.equal(e.exchange.status.damaged, 0);
      assert.deepEqual(e.exchange.status.conflicts, []);
      assert.equal(get(e).scheduledDate, sat);
      assert.equal(get(e).reminderAt, '');
      assert.ok(get(e, 'trigger'));
    }
  });
  test(`removing the date also dismisses superseded drafts of an offline reminder (move first: ${!reverse})`, async (t) => {
    const { a, b, A, B } = await onArrival(t, reverse);
    await move(A, null);
    await remind(B, from + ' 09:00', 'draft');
    await remind(B, wed + ' 10:00');
    await deliver(A, B, a, b);
    const [issue] = B.exchange.status.conflicts;
    assert.equal(B.exchange.status.damaged, 0);
    assert.deepEqual(issue.candidates.map((c) => c.value).sort(), [wed + ' 10:00', 'Unscheduled / 未安排']);
    await choose(B, issue, 'Unscheduled / 未安排');
    await deliver(B, A, b, a);
    await create(A, 'trigger');
    await deliver(A, B, a, b);
    for (const e of [A, B]) {
      assert.equal(e.exchange.status.damaged, 0);
      assert.deepEqual(e.exchange.status.conflicts, []);
      assert.equal(get(e).scheduledDate, null);
      assert.equal(get(e).reminderAt, '');
      assert.ok(get(e, 'trigger'));
    }
  });
  for (const follow of ['remind', 'reschedule']) {
    test(`keeping an offline reminder still wins after a later ${follow} (move first: ${!reverse})`, async (t) => {
      const { a, b, A, B } = await onArrival(t, reverse);
      await move(A, null);
      await remind(B, wed + ' 10:00');
      await deliver(A, B, a, b);
      await choose(B, B.exchange.status.conflicts[0], wed + ' 10:00');
      await deliver(B, A, b, a);
      assert.equal(get(A).scheduledDate, from);
      if (follow === 'remind') await remind(A, sat + ' 11:00', 'again');
      else await move(A, sat, 'again');
      await create(B, 'trigger');
      await deliver(B, A, b, a);
      await deliver(A, B, a, b);
      for (const e of [A, B]) {
        assert.equal(e.exchange.status.damaged, 0);
        assert.deepEqual(e.exchange.status.conflicts, []);
        assert.equal(get(e).scheduledDate, follow === 'remind' ? from : sat);
        assert.equal(get(e).reminderAt, sat + (follow === 'remind' ? ' 11:00' : ' 10:00'));
        assert.ok(get(e, 'trigger'));
      }
    });
  }
}

for (const keep of [true, false]) {
  test(`clearing a reminder then removing the date can be reviewed against an offline edit (keep: ${keep})`, async (t) => {
    const { a, b, A, B } = await connected(t, (e) => remind(e, from + ' 09:00', 'initial'));
    await remind(A, '');
    await move(A, null);
    await remind(B, wed + ' 10:00');
    await deliver(B, A, b, a);
    await deliver(A, B, a, b);
    const [issue] = B.exchange.status.conflicts;
    assert.equal(A.exchange.status.damaged, 0);
    assert.equal(B.exchange.status.damaged, 0);
    assert.ok(issue);
    assert.deepEqual(A.exchange.status.conflicts, [issue]);
    assert.equal(A.exchange.canNotify('root', false), false);
    const choice = issue.candidates.find((c) => keep ? c.value.includes('10:00') : !c.value.includes('10:00'));
    await choose(B, issue, choice.value);
    await deliver(B, A, b, a);
    await create(A, 'later');
    await deliver(A, B, a, b);
    for (const e of [A, B]) {
      assert.ok(get(e, 'later'));
      assert.deepEqual(e.exchange.status.conflicts, []);
      assert.equal(get(e).scheduledDate, keep ? from : null);
      assert.equal(get(e).reminderAt, keep ? wed + ' 10:00' : '');
    }
  });
}

test('a decision covers only seen dates, survives restarts and can meet a third late device', async (t) => {
  const { dir, a, b, A, B } = await connected(t);
  const c = await desktopVault(dir, 'third', 'user-C');
  const ticket = A.exchange.invitation();
  await copy(a, c);
  const C = await open(c, { asyncJoin: ticket });
  t.after(() => C.close());
  await move(A, wed);
  await move(B, fri);
  await move(C, sat);
  await changeTitle(A, '整理低温数据');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = B.exchange.status.conflicts;
  assert.ok(issue);
  assert.deepEqual(A.exchange.status.conflicts, [issue]);
  assert.equal(get(A).scheduledDate, null);
  assert.equal(get(B).title, '整理低温数据');
  await create(A, 'unrelated');
  await choose(B, issue, fri);
  assert.equal(get(B).scheduledDate, fri);
  await deliver(B, A, b, a);
  assert.equal(get(A).scheduledDate, fri);
  assert.deepEqual(A.exchange.status.conflicts, []);
  await deliver(C, A, c, a);
  const [again] = A.exchange.status.conflicts;
  assert.deepEqual(again.candidates.map((x) => x.value).sort(), [fri, sat]);
  await choose(A, again, sat);
  await assert.rejects(() => choose(A, issue, wed));
  await deliver(A, B, a, b);
  await deliver(B, C, b, c);
  for (const env of [A, B, C]) {
    assert.equal(get(env).scheduledDate, sat);
    assert.ok(get(env, 'unrelated'));
    assert.deepEqual(env.exchange.status.conflicts, []);
  }
  await B.close();
  const reopened = await open(b);
  try {
    assert.equal(get(reopened).scheduledDate, sat);
  } finally {
    await reopened.close();
  }
});

const withCounters = async (initial) => {
  await initial.workspace.habits.compareAndWrite(0, structuredClone(habit));
  await initial.workspace.writing.write(JSON.stringify(writing));
};
const count = (e, typed, pasted) => {
  const next = structuredClone(writing);
  next.files[0].days[from] = [typed, pasted];
  return e.workspace.writing.write(JSON.stringify(next));
};
const setHabit = (e, n) => {
  const next = structuredClone(habit);
  next.revision++;
  next.records[0].value = n;
  return e.workspace.habits.compareAndWrite(1, next);
};
test('typed and pasted deltas add once, identical habit totals only count once', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  await count(A, 240, 14);
  await count(B, 200, 10);
  await setHabit(A, 10);
  await setHabit(B, 10);
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.deepEqual(JSON.parse(e.workspace.get(api.WRITING)).files[0].days[from], [320, 15]);
    assert.equal((await e.workspace.habits.read()).records[0].value, 10);
    assert.deepEqual(e.exchange.status.conflicts, []);
  }
});
test('conflicting habit totals remain selectable and cannot block ordinary tasks', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  await setHabit(A, 10);
  await setHabit(B, 15);
  await deliver(A, B, a, b);
  await create(B, 'other');
  const [conflict] = B.exchange.status.conflicts;
  assert.ok(conflict);
  await choose(B, conflict, '15');
  await deliver(B, A, b, a);
  assert.equal((await A.workspace.habits.read()).records[0].value, 15);
  assert.deepEqual(A.exchange.status.conflicts, []);
});

const habitStore = (e, date = wed) => new api.HabitStore(e.workspace.habits, () => date);
const hours = { kind: 'quantity', target: 2, unit: 'hours' };
const daily = { kind: 'daily' };
for (const change of ['unit', 'paused', 'archived', 'weekly', 'boolean']) {
  test(`a check-in keeps its original unit and active day across a concurrent habit change (${change})`, async (t) => {
    const { a, b, A, B } = await connected(t, withCounters);
    const store = habitStore(A);
    if (change === 'paused' || change === 'archived') await store.setLifecycle('h1', change);
    else if (change === 'weekly') await store.revise('h1', habit.definitions[0].revisions[0].goal, { kind: 'weekly', weekdays: [1] });
    else await store.revise('h1', change === 'boolean' ? { kind: 'boolean' } : hours, daily);
    await habitStore(B).setValue('h1', wed, 7);
    await deliver(A, B, a, b);
    await deliver(B, A, b, a);
    const check = async (e) => {
      assert.equal(e.exchange.status.damaged, 0);
      assert.deepEqual(e.exchange.status.conflicts, []);
      const view = await habitStore(e).read(), def = view.definitions[0];
      const recorded = api.habitRevisionOn(def, wed), later = api.habitRevisionOn(def, '2026-12-31');
      assert.equal(view.records.find((r) => r.date === wed)?.value, 7);
      assert.equal(recorded.goal.unit, 'pages');
      assert.equal(recorded.lifecycle, 'active');
      assert.equal(recorded.rule.kind, 'daily');
      if (change === 'unit') assert.deepEqual(later.goal, hours);
      else if (change === 'weekly') assert.equal(later.rule.kind, 'weekly');
      else if (change === 'boolean') assert.equal(later.goal.kind, 'boolean');
      else assert.equal(later.lifecycle, change);
    };
    await check(A);
    await check(B);
    await create(B, 'later');
    await deliver(B, A, b, a);
    await A.close();
    const again = await open(a);
    t.after(() => again.close());
    assert.ok(get(again, 'later'));
    await check(again);
  });
}

test('equal habit totals in different units require a choice that binds value and unit together', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  await habitStore(A).revise('h1', hours, daily);
  await habitStore(A).setValue('h1', wed, 7);
  await habitStore(B).setValue('h1', wed, 7);
  await deliver(A, B, a, b);
  const [issue] = B.exchange.status.conflicts;
  assert.ok(issue?.scope.startsWith('habit/day/'));
  assert.deepEqual(issue.candidates.map((c) => c.value).sort(), ['7 hours', '7 pages']);
  await assert.rejects(() => habitStore(B).setValue('h1', wed, 2), { code: 'review' });
  await choose(B, issue, '7 pages');
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.deepEqual(e.exchange.status.conflicts, []);
    const view = await habitStore(e).read();
    assert.equal(api.habitRevisionOn(view.definitions[0], wed).goal.unit, 'pages');
    assert.equal(view.records.find((r) => r.date === wed).value, 7);
  }
});

test('same-day completions within seconds count once, with both originals retained', async (t) => {
  const { a, b, A, B } = await connected(t);
  const done = (env, s) =>
    edit(env, 'done', {
      kind: 'complete',
      completed: true,
      targetId: 'root',
      at: '2026-12-29T03:00:' + s + '.000Z',
    });
  await done(A, '06');
  await done(B, '01');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.deepEqual(e.exchange.status.conflicts, []);
    assert.equal(get(e).completedAt, '2026-12-29T03:00:01.000Z');
  }
});

test('a deletion never silently discards work made by an offline peer', async (t) => {
  const { a, b, A, B } = await connected(t);
  await edit(A, 'remove', { kind: 'delete' });
  await changeTitle(B, 'still needed');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.deepEqual(B.exchange.status.conflicts, [issue]);
  await choose(A, issue, 'Keep edits / 保留修改');
  await deliver(A, B, a, b);
  assert.equal(get(B).title, 'still needed');
  assert.ok(!get(B).deleted);
});

test('parallel title decisions preserve unaffected properties, disagreeing decisions are themselves new candidates', async (t) => {
  const { a, b, A, B } = await connected(t);
  await edit(A, 'two', { kind: 'patch', patch: { title: 'left', important: true } });
  await changeTitle(B, 'right');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.equal(get(B).important, true);
  await choose(A, issue, 'left');
  await choose(B, issue, 'right');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [again] = B.exchange.status.conflicts;
  assert.notEqual(again.id, issue.id);
  await choose(B, again, 'right');
  await deliver(B, A, b, a);
  assert.equal(get(A).title, 'right');
  assert.equal(get(A).important, true);
  assert.deepEqual(A.exchange.status.conflicts, []);
});

async function dataFiles(v, section = 'changes') {
  const dir = join(exchange(v), section);
  return (await fs.readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath, d.name));
}
const rejected = (code) => (e) => e?.code === code;
test('a partial first handoff never initializes a second workspace, and late-operation gaps do not lock unrelated local work', async (t) => {
  const { a, b } = await pair(t);
  const base = await open(a, { create: true });
  await create(base, 'root');
  const code = await base.enableAsyncSync();
  await base.close();
  const A = await open(a);
  t.after(() => A.close());
  await copy(a, b);
  await assert.rejects(() => open(b, { create: true }), rejected('join'));
  await assert.rejects(() => open(b, { asyncJoin: '000000000000' }), rejected('incomplete'));
  const [part] = await dataFiles(b, 'base');
  const ok = await fs.readFile(part);
  await fs.writeFile(part, ok.subarray(0, 50));
  await assert.rejects(() => open(b, { asyncJoin: code }), rejected('incomplete'));
  await fs.writeFile(part, ok);
  const B = await open(b, { asyncJoin: code });
  t.after(() => B.close());
  await create(A, 'first');
  A.exchange.flush();
  const [file] = await dataFiles(a);
  await create(A, 'second');
  A.exchange.flush();
  await copy(a, b);
  const path = join(exchange(b), file.slice(exchange(a).length));
  await fs.writeFile(path, '{"broken"');
  await B.receive(() => true);
  assert.ok(B.exchange.status.missing > 0);
  assert.ok(B.exchange.status.damaged > 0);
  assert.deepEqual(ids(B), ['root']);
  await create(B, 'third');
  await fs.copyFile(file, path.replace('.json', '-renamed.json'));
  await B.receive(() => true);
  assert.deepEqual(ids(B).sort(), ['first', 'root', 'second', 'third']);
  await deliver(B, A, b, a);
  assert.deepEqual(ids(A), ids(B));
});
test('enrolled device keeps editing when its exchange folder is disconnected and publishes its private backlog after restart', async (t) => {
  const { a, b, A, B } = await connected(t);
  await fs.rename(exchange(b), b.local('disconnected'));
  await create(B, 'offline');
  B.exchange.flush();
  assert.equal(B.exchange.status.pending, 1);
  await B.close();
  const offline = await open(b);
  t.after(() => offline.close());
  assert.deepEqual(ids(offline), ['root', 'offline']);
  await changeTitle(offline, 'offline title');
  await fs.rename(b.local('disconnected'), exchange(b));
  await deliver(offline, A, b, a);
  assert.equal(get(A).title, 'offline title');
  assert.ok(get(A, 'offline'));
  await deliver(A, offline, a, b);
  assert.ok(offline.exchange.status.peers.some((p) => p.received === 2));
});
test('old reader is fenced, legacy originals remain, local mail settings never enter exchange, joining requires a verified handoff', async (t) => {
  const { a, b } = await pair(t);
  const initial = await open(a, {
    create: true,
    pluginData: { activeWorkspaceAppearance: { uiLanguage: 'zh-CN' }, privateKey: 'VERY_PRIVATE' },
  });
  await create(initial, 'first');
  const before = await tree(transport(a));
  const code = await initial.enableAsyncSync();
  await initial.close();
  const after = await tree(transport(a));
  for (const [path, raw] of Object.entries(before)) assert.equal(after[path], raw);
  assert.throws(() => api.inspectDirectory(a.options.vaultRoot));
  await copy(a, b);
  const enrolled = await open(b, { asyncJoin: code });
  try {
    assert.throws(() => api.inspectDirectory(b.options.vaultRoot));
    assert.equal(enrolled.pluginData.privateKey, undefined);
    for (const file of await dataFiles(a, 'base')) {
      assert.ok(
        !Buffer.from(JSON.parse(await fs.readFile(file, 'utf8')).data, 'base64')
          .toString()
          .includes('VERY_PRIVATE')
      );
    }
  } finally {
    await enrolled.close();
  }
});
test('a pre-existing independent workspace cannot be enrolled over its own local data', async (t) => {
  const { a, b } = await pair(t);
  const A = await open(a, { create: true }),
    B = await open(b, { create: true });
  await create(A, 'a');
  await create(B, 'b');
  const old = await legacyFiles(b);
  const code = await A.enableAsyncSync();
  await A.close();
  await B.close();
  await copy(a, b);
  await assert.rejects(() => open(b, { asyncJoin: code }), rejected('fork'));
  assert.deepEqual(await legacyFiles(b), old);
});
test('a background receipt cannot commit past a local edit, and an old modal cannot overwrite the newly displayed date', async (t) => {
  const { a, b, A, B } = await connected(t);
  const old = B.runtime.query.store.revision('root');
  await move(A, wed);
  A.exchange.flush();
  await copy(a, b);
  let calls = 0;
  await assert.rejects(() => B.receive(() => ++calls === 1), rejected('busy'));
  assert.equal(get(B).scheduledDate, from);
  assert.equal(B.workspace.disk.isCurrent(), false);
  await B.receive(() => true);
  await assert.rejects(() =>
    B.runtime.submit({
      commandId: 'old',
      expectedHeads: old,
      request: { kind: 'schedule', todoId: 'root', date: fri },
    })
  );
  assert.equal(get(B).scheduledDate, wed);
});

test('joining cannot strand a loose legacy database, a divergent extra file or staged local writing', async (t) => {
  const { dir, a, A } = await connected(t);
  for (const [i, mode] of ['loose', 'extra', 'staged', 'timer'].entries()) {
    const v = await desktopVault(dir, 'old' + i, 'old-' + i);
    const code = A.exchange.invitation();
    await copy(a, v);
    if (mode === 'loose') {
      await fs.mkdir(v.local('Smart WorkSpace Data/todos/v1'), { recursive: true });
      await fs.writeFile(v.local('Smart WorkSpace Data/todos/v1/first.json'), '{}');
    } else if (mode === 'extra') {
      await fs.cp(transport(a), transport(v), { recursive: true });
      await fs.writeFile(v.local('.smart-workspace/todos (conflict).jsonl'), 'unexpected');
    } else {
      v.activate();
      const root = api.locations(v.options.vaultRoot).privateRoot;
      await fs.mkdir(join(root, A.workspace.id), { recursive: true });
      if (mode === 'staged') await fs.writeFile(join(root, 'writing-pending.json'), '{}');
      else await fs.writeFile(join(root, A.workspace.id, 'active.json'), '{"session":{"status":"active"}}');
    }
    const before = await tree(v.options.vaultRoot);
    await assert.rejects(
      () => open(v, { asyncJoin: code }),
      (e) => ['legacy', 'busy', 'conflict', 'incomplete', 'local'].includes(e.code),
      mode
    );
    assert.deepEqual(await tree(v.options.vaultRoot), before);
  }
});
test('a sequential device with an open workspace must stop as soon as the hidden exchange arrives, even without the guard', async (t) => {
  const { a, b } = await pair(t);
  const A = await open(a, { create: true });
  await create(A, 'root');
  await fs.cp(transport(a), transport(b), { recursive: true });
  const B = await open(b);
  t.after(() => B.close());
  const ticket = await A.enableAsyncSync();
  await A.close();
  await copy(a, b);
  assert.equal(B.workspace.disk.isCurrent(), false);
  await assert.rejects(() => create(B, 'not-safe'));
  await B.close();
  const joined = await open(b, { asyncJoin: ticket });
  t.after(() => joined.close());
  assert.deepEqual(ids(joined), ['root']);
});
test('a corrupted duplicate cannot hide a valid renamed repair, missing published history is never mass-recreated', async (t) => {
  const { a, b, A, B } = await connected(t);
  await create(A, 'hello');
  A.exchange.flush();
  await copy(a, b);
  const [original] = await dataFiles(b);
  const f = JSON.parse(await fs.readFile(original, 'utf8'));
  await fs.writeFile(join(exchange(b), '000-corrupt.json'), JSON.stringify({ ...f, data: 'YWJj' }));
  await B.receive(() => true);
  assert.ok(get(B, 'hello'));
  assert.ok(B.exchange.status.damaged);
  await fs.unlink((await dataFiles(a))[0]);
  await A.receive(() => true);
  assert.equal((await dataFiles(a)).length, 0);
  assert.ok(A.exchange.status.missing > 0);
  A.exchange.repair();
  assert.equal((await dataFiles(a, 'repair')).length, 1);
});
test('an exported directory has its own code and can rebuild the complete workspace in isolation', async (t) => {
  const { dir, a, b, A, B } = await connected(t, withCounters);
  await create(A, 'one');
  await create(B, 'two');
  await deliver(A, B, a, b);
  const backup = await B.workspace.exportVerified();
  const code = (await fs.readFile(join(backup, 'RECOVERY.txt'), 'utf8')).match(/[0-9a-f]{12}/)?.[0];
  assert.ok(code);
  const other = await desktopVault(dir, 'restore', 'restore-account');
  await fs.cp(join(backup, hidden), exchange(other), { recursive: true });
  const recovered = await open(other, { asyncJoin: code });
  t.after(() => recovered.close());
  assert.deepEqual(ids(recovered), ids(B));
  assert.deepEqual(await recovered.workspace.habits.read(), habit);
  assert.equal(recovered.workspace.get(api.WRITING), B.workspace.get(api.WRITING));
});

test('a packed range keeps small originals until a peer has validated that exact pack and can rebuild it independently', async (t) => {
  const { dir, a, b, A, B } = await connected(t, withCounters);
  const c = await desktopVault(dir, 'offline-third', 'offline-C');
  const ticket = A.exchange.invitation();
  await copy(a, c);
  const C = await open(c, { asyncJoin: ticket });
  t.after(() => C.close());
  await deliver(C, A, c, a);
  await deliver(B, A, b, a);
  for (let i = 1; i <= 256; i++) await count(A, 120 + i, 9);
  A.exchange.flush();
  await A.receive(() => true);
  const initial = await dataFiles(a);
  assert.ok(initial.length >= 8);
  assert.ok((await dataFiles(a, 'packs')).length > 0);
  await copy(a, b);
  for (const f of await dataFiles(b, 'packs')) await fs.unlink(f);
  await B.receive(() => true);
  assert.deepEqual(JSON.parse(B.workspace.get(api.WRITING)).files[0].days[from], [376, 9]);
  await deliver(B, A, b, a);
  assert.equal(
    (await dataFiles(a)).length,
    initial.length,
    'plain progress cannot substitute for pack verification'
  );
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.equal((await dataFiles(a)).length, initial.length, 'offline device has no pack receipt');
  assert.equal(A.exchange.status.cleanup, undefined);
  const [peerPack] = await dataFiles(b, 'packs');
  const verifiedPack = await fs.readFile(peerPack);
  await fs.unlink(peerPack);
  await B.receive(() => true);
  assert.equal(B.exchange.status.orphaned, false, 'the receipt can withdraw an absent replacement');
  const peerReceipt = join(exchange(b), 'control', 'ack-' + B.exchange.deviceId + '.json');
  const currentPacks = async () =>
    JSON.parse(Buffer.from(JSON.parse(await fs.readFile(peerReceipt, 'utf8')).data, 'base64')).packs;
  assert.deepEqual(await currentPacks(), []);
  await fs.writeFile(peerPack, verifiedPack);
  await B.receive(() => true);
  assert.equal((await currentPacks()).length, 1);
  await A.close();
  const reopened = await open(a);
  t.after(() => reopened.close());
  await deliver(reopened, C, a, c);
  assert.equal(
    (await fs.readdir(join(C.exchange.localFolder, 'records'))).length,
    1,
    'complete pages received as one range need a single durable write'
  );
  await deliver(C, reopened, c, a);
  await reopened.receive(() => true);
  assert.equal((await dataFiles(a)).length, initial.length, 'no automatic cloud deletions');
  const plan = reopened.exchange.status.cleanup;
  assert.equal(plan.files, initial.length);
  assert.throws(() => reopened.exchange.cleanup('stale'), { code: 'changed' });
  assert.equal((await dataFiles(a)).length, initial.length);
  const [packPath] = await dataFiles(a, 'packs');
  const originalPack = await fs.readFile(packPath);
  await fs.writeFile(packPath, originalPack.subarray(0, 50));
  assert.throws(() => reopened.exchange.cleanup(plan.key));
  assert.equal((await dataFiles(a)).length, initial.length, 'a torn replacement must never authorize cleanup');
  await fs.writeFile(packPath, originalPack);
  const providerCopy = join(exchange(a), 'changes', 'provider-copy', basename(initial[0]));
  await fs.mkdir(join(exchange(a), 'changes', 'provider-copy'));
  await fs.copyFile(initial[0], providerCopy);
  const copyBytes = await fs.readFile(providerCopy);
  await reopened.receive(() => true);
  const approved = reopened.exchange.status.cleanup;
  assert.equal(approved.files, initial.length);
  assert.equal(reopened.exchange.cleanup(approved.key), initial.length);
  assert.equal(reopened.exchange.status.cleanup, undefined);
  assert.throws(() => reopened.exchange.cleanup(approved.key), { code: 'changed' });
  assert.deepEqual(await dataFiles(a), [providerCopy], 'never remove a copy from another directory');
  assert.deepEqual(await fs.readFile(providerCopy), copyBytes);
  await fs.unlink(providerCopy);
  assert.deepEqual(JSON.parse(C.workspace.get(api.WRITING)).files[0].days[from], [376, 9]);
  const v = await desktopVault(dir, 'from-pack-only', 'user-4');
  const code = reopened.exchange.invitation();
  await copy(a, v);
  const restored = await open(v, { asyncJoin: code });
  t.after(() => restored.close());
  assert.equal((await fs.readdir(join(restored.exchange.localFolder, 'records'))).length, 1);
  assert.deepEqual(restored.workspace.get(api.WRITING), reopened.workspace.get(api.WRITING));
  const idle = await tree(exchange(v));
  await restored.receive(() => true);
  await restored.receive(() => true);
  assert.deepEqual(await tree(exchange(v)), idle, 'receipts must not bounce');
  await count(reopened, 390, 9);
  await deliver(reopened, restored, a, v);
  await restored.close();
  const again = await open(v);
  t.after(() => again.close());
  assert.deepEqual(JSON.parse(again.workspace.get(api.WRITING)).files[0].days[from], [390, 9]);
});
test('missing last packet is discoverable through a progress notice and an explicitly retransmitted copy', async (t) => {
  const { a, b, A, B } = await connected(t);
  await deliver(B, A, b, a);
  await create(A, 'last');
  A.exchange.flush();
  await A.receive(() => true);
  await copy(a, b);
  for (const path of await dataFiles(b)) await fs.unlink(path);
  await B.receive(() => true);
  assert.ok(B.exchange.status.missing > 0);
  assert.equal(get(B, 'last'), null);
  A.exchange.repair();
  const retry = await dataFiles(a, 'repair');
  assert.equal(retry.length, 1);
  A.exchange.repair();
  assert.equal((await dataFiles(a, 'repair')).length, 1);
  await fs.cp(join(exchange(a), 'repair'), join(exchange(b), 'repair'), { recursive: true });
  await B.receive(() => true);
  assert.ok(get(B, 'last'));
  assert.equal(B.exchange.status.missing, 0);
});

const at = '2026-12-28T12:00:00.000Z';
const block = (env, id, startMinute, endMinute, revision = '') =>
  env.runtime.submit({
    commandId: 'block-' + id + revision,
    request: {
      kind: 'set-time-block',
      todoId: id,
      block: { startMinute, endMinute, timeZone: 'Asia/Shanghai', updatedAt: at },
    },
    expectedHeads: env.runtime.query.store.revision(id),
    expectedScheduleHeads: { [from]: env.runtime.query.store.scheduleRevision(from) },
  });
const child = (e, id) =>
  edit(e, 'child-' + id, { kind: 'add-child', parentId: 'root', child: { todoId: id, title: id }, at });
test('two different tasks in overlapping time blocks remain visible, choosing a time slot leaves its other task intact', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => create(e, 'next'));
  await block(A, 'root', 60, 120);
  await block(B, 'next', 90, 150);
  await create(B, 'third');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.deepEqual(issue, B.exchange.status.conflicts[0]);
  assert.deepEqual(issue.subjects.slice().sort(), ['next', 'root']);
  for (const e of [A, B]) {
    assert.ok(get(e, 'third'));
    assert.ok(get(e, 'next'));
    assert.ok(get(e));
    assert.ok(!e.runtime.query.store.timeBlockLookup('root'));
    assert.ok(!e.runtime.query.store.timeBlockLookup('next'));
  }
  const which = issue.candidates.find((x) => x.value.includes('Task root'));
  assert.ok(which);
  await choose(A, issue, which.value);
  await deliver(A, B, a, b);
  assert.equal(B.runtime.query.store.timeBlockLookup('root').startMinute, 60);
  assert.ok(!B.runtime.query.store.timeBlockLookup('next'));
  assert.deepEqual(B.exchange.status.conflicts, []);
});
test('when two devices add children they both survive, including a subsequent rename and new edit', async (t) => {
  const { a, b, A, B } = await connected(t);
  await child(A, 'alice');
  await child(B, 'bob');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.deepEqual(
    get(A)
      .children.map((c) => c.todoId)
      .sort(),
    ['alice', 'bob']
  );
  await changeTitle(B, 'new parent');
  await deliver(B, A, b, a);
  assert.deepEqual(get(A), get(B));
});
test('a parent deleted concurrently with a new child can be confirmed deleted and restored without orphaning that child', async (t) => {
  const { a, b, A, B } = await connected(t);
  await edit(A, 'delete', { kind: 'delete' });
  await child(B, 'keepchild');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.deepEqual(
    get(B).children.map((c) => c.todoId),
    ['keepchild']
  );
  await choose(A, issue, 'Delete / 删除');
  await deliver(A, B, a, b);
  await edit(B, 'restore', { kind: 'restore' });
  await deliver(B, A, b, a);
  assert.equal(get(A).deleted, false);
  assert.deepEqual(
    get(A).children.map((c) => c.todoId),
    ['keepchild']
  );
});
for (const target of ['root', 'child']) {
  for (const split of ['together', 'undecided', 'Keep edits / 保留修改', 'Delete / 删除']) {
    test(`undoing a ${target} deletion retains offline edits across delivery and restart (${split})`, async (t) => {
      const part = target === 'child';
      const { a, b, A, B } = await connected(t, part ? (e) => child(e, 'part') : undefined);
      const removed = await edit(A, 'remove', part ? { kind: 'remove-child', targetId: 'part', at } : { kind: 'delete' });
      if (part) await edit(B, 'rename', { kind: 'edit-child', targetId: 'part', patch: { title: 'offline' } });
      else await changeTitle(B, 'offline');
      if (split !== 'together') {
        await deliver(A, B, a, b);
        const [issue] = B.exchange.status.conflicts;
        assert.ok(issue?.scope.endsWith('/delete-edit'));
        if (split !== 'undecided') await choose(B, issue, split);
      }
      await edit(A, 'undo', part
        ? { kind: 'restore-child', targetId: 'part', removedBy: removed.eventId, at }
        : { kind: 'restore' });
      await deliver(B, A, b, a);
      await deliver(A, B, a, b);
      const check = (e) => {
        assert.equal(e.exchange.status.damaged, 0);
        assert.deepEqual(e.exchange.status.conflicts, []);
        assert.equal(get(e).deleted, false);
        assert.equal((part ? get(e).children[0] : get(e)).title, 'offline');
      };
      check(A);
      check(B);
      await A.close();
      await B.close();
      const x = await open(a), y = await open(b);
      t.after(() => x.close());
      t.after(() => y.close());
      await create(x, 'later-A');
      await create(y, 'later-B');
      await deliver(x, y, a, b);
      await deliver(y, x, b, a);
      check(x);
      check(y);
      assert.ok(get(x, 'later-B') && get(y, 'later-A'));
    });
  }
}

test('a single undo after two offline deletions leaves one live task through the next merge', async (t) => {
  const { a, b, A, B } = await connected(t);
  await edit(A, 'remove-a', { kind: 'delete' });
  await edit(B, 'remove-b', { kind: 'delete' });
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  assert.equal(get(A), null);
  assert.equal(get(B), null);
  await edit(A, 'undo', { kind: 'restore' });
  await create(B, 'unrelated');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.equal(e.exchange.status.damaged, 0);
    assert.deepEqual(e.exchange.status.conflicts, []);
    assert.equal(get(e).deleted, false);
    assert.ok(get(e, 'unrelated'));
  }
});

test('undoing an earlier deletion cannot cancel a later deletion against a concurrent edit', async (t) => {
  const { a, b, A, B } = await connected(t);
  await edit(A, 'first', { kind: 'delete' });
  await edit(A, 'undo', { kind: 'restore' });
  await edit(A, 'again', { kind: 'delete' });
  await changeTitle(B, 'offline');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.equal(issue.scope, 'todo/root/delete-edit');
  await choose(A, issue, 'Delete / 删除');
  await deliver(A, B, a, b);
  assert.equal(get(B), null);
  await edit(B, 'restore-again', { kind: 'restore' });
  await deliver(B, A, b, a);
  assert.equal(get(A).title, 'offline');
  assert.equal(get(A).deleted, false);
  assert.equal(A.exchange.status.damaged, 0);
});

test('a conflicted date in a mixed patch cannot erase the title, and normal form saves cannot resolve it implicitly', async (t) => {
  const { a, b, A, B } = await connected(t);
  await edit(A, 'mixed', { kind: 'patch', patch: { scheduledDate: wed, title: 'new title' } });
  await move(B, fri);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [conflict] = A.exchange.status.conflicts;
  assert.ok(conflict);
  assert.equal(get(B).title, 'new title');
  await assert.rejects(() => move(B, sat, 'blocked'));
  await edit(B, 'unrelated-edit', { kind: 'patch', patch: { important: true } });
  await choose(B, conflict, wed);
  await deliver(B, A, b, a);
  assert.equal(get(A).scheduledDate, wed);
  assert.equal(get(A).title, 'new title');
  assert.equal(get(A).important, true);
  await move(A, sat, 'after');
  await deliver(A, B, a, b);
  assert.equal(get(B).scheduledDate, sat);
});
test('a normal habit save cannot overwrite a contested day, but a different day is still editable', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  await setHabit(A, 10);
  await setHabit(B, 15);
  await deliver(A, B, a, b);
  const snapshot = await B.workspace.habits.read();
  const record = async (date) => {
    const next = structuredClone(snapshot);
    next.revision++;
    next.records.push({ habitId: 'h1', date, value: 30 });
    await B.workspace.habits.compareAndWrite(snapshot.revision, next);
  };
  await assert.rejects(() => record(from));
  await record(fri);
  const [issue] = B.exchange.status.conflicts;
  await choose(B, issue, '15');
  await deliver(B, A, b, a);
  assert.deepEqual((await A.workspace.habits.read()).records.map((x) => x.value).sort(), [15, 30]);
});
test('a decreasing writing counter is rejected before it can invalidate a later two-device merge', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  await assert.rejects(() => count(A, 119, 9));
  await count(A, 130, 9);
  await count(B, 140, 9);
  await deliver(A, B, a, b);
  assert.deepEqual(JSON.parse(B.workspace.get(api.WRITING)).files[0].days[from], [150, 9]);
});

const dayBase = { date: from, schemaVersion: 2, note: '', diaryPath: '', closeSnapshot: null };
const dayView = async (e) =>
  api.readDailyJournal(e.adapter, from, JSON.parse(e.workspace.get(api.DAILY + '/' + from + '.json') ?? 'null'));
const editDay = async (e, update) => {
  const v = await dayView(e),
    before = v?.state ?? dayBase;
  return api.appendDailyJournal(e.adapter, before, { ...before, ...update }, v?.heads ?? []);
};
test('concurrent daily close snapshots are a single choice while other daily fields and unrelated tasks merge', async (t) => {
  const { a, b, A, B } = await connected(t);
  const left = { version: 1, total: 7, completed: 4 },
    right = { version: 1, total: 9, completed: 5 };
  await editDay(A, { note: 'from A', closeSnapshot: left });
  await editDay(B, { diaryPath: 'Notes/check.md', closeSnapshot: right });
  await create(A, 'regular');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.ok(get(B, 'regular'));
  assert.equal(A.exchange.status.conflicts.length, 1);
  const [issue] = A.exchange.status.conflicts;
  assert.deepEqual(issue, B.exchange.status.conflicts[0]);
  assert.equal((await dayView(A)).state.note, 'from A');
  assert.equal((await dayView(A)).state.diaryPath, 'Notes/check.md');
  await assert.rejects(() => editDay(B, { closeSnapshot: { version: 1, total: 6, completed: 2 } }));
  await choose(A, issue, issue.candidates.find((c) => c.value.includes('9')).value);
  await deliver(A, B, a, b);
  assert.deepEqual((await dayView(B)).state.closeSnapshot, right);
  await editDay(B, { note: 'later' });
  await deliver(B, A, b, a);
  await A.close();
  const again = await open(a);
  t.after(() => again.close());
  assert.equal((await dayView(again)).state.note, 'later');
  assert.deepEqual((await dayView(again)).state.closeSnapshot, right);
});
test('concurrent revisions of a focus session preserve both alternatives and accept subsequent edits', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => new api.FocusStore(e.adapter).archive(focus));
  const f = (e) => new api.FocusStore(e.adapter);
  const revise = async (e, subject) => f(e).archive({ ...focus, subject });
  await revise(A, 'lab');
  await revise(B, 'office');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = B.exchange.status.conflicts;
  assert.ok(issue);
  await choose(B, issue, 'office');
  await deliver(B, A, b, a);
  assert.equal((await f(A).history())[0].subject, 'office');
  await revise(A, 'later');
  await deliver(A, B, a, b);
  assert.equal((await f(B).history())[0].subject, 'later');
  assert.deepEqual(B.exchange.status.conflicts, []);
});
test('two daily instances generated while offline share one occurrence, grouped by the date, including subsequent completion', async (t) => {
  const { a, b, A, B } = await connected(t, async (e) => {
    await e.runtime.saveRecurrence('root', { kind: 'daily' }, e.runtime.recurrenceInfo('root').revision);
  });
  await A.close();
  await B.close();
  const next = async (v) => {
    const e = await open(v, { recurrenceToday: () => fri });
    t.after(() => e.close());
    return e;
  };
  const x = await next(a),
    y = await next(b);
  await x.runtime.materializeTodayRecurrences();
  await y.runtime.materializeTodayRecurrences();
  assert.equal(x.runtime.query.read({ date: fri }).length, 1, 'offline instance');
  await deliver(x, y, a, b);
  await deliver(y, x, b, a);
  const rows = x.runtime.query.read({ date: fri }).filter((i) => i.occurrence);
  assert.equal(rows.length, 1);
  assert.equal(y.runtime.query.read({ date: fri }).length, 1);
  assert.deepEqual(x.exchange.status.conflicts, []);
  const id = rows[0].todoId;
  await edit(
    y,
    'complete-instance',
    { kind: 'complete', completed: true, targetId: id, on: fri, at: fri + 'T07:00:00.000Z' },
    id
  );
  await deliver(y, x, b, a);
  assert.equal(get(x, id).completed, true);
});
test('two separate overlapping focus intervals leave only the intersection to review', async (t) => {
  const { a, b, A, B } = await connected(t);
  const s = (e) => new api.FocusStore(e.adapter);
  const total = async (e) => (await s(e).history()).reduce((n, x) => n + x.effectiveFocusSeconds, 0);
  await s(A).archive(focus);
  const delta = 180 * 1000;
  await s(B).archive({
    ...focus,
    id: 'session002',
    subject: 'Second',
    startedAt: focus.startedAt + delta,
    endedAt: focus.endedAt + delta,
  });
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.equal(await total(A), 360);
  assert.equal(await total(B), 360);
  await choose(A, issue, issue.candidates[0].value);
  await deliver(A, B, a, b);
  assert.equal(await total(A), 480);
  assert.equal(await total(B), 480);
  assert.deepEqual(B.exchange.status.conflicts, []);
});

test('plain title disagreement can leave the starting value intact without losing either command', async (t) => {
  const { a, b, A, B } = await connected(t);
  await changeTitle(A, '1');
  await changeTitle(B, '2');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = B.exchange.status.conflicts;
  assert.equal(get(B).title, 'Task root');
  assert.ok(issue);
  await choose(A, issue, '2');
  await deliver(A, B, a, b);
  await changeTitle(B, '3', 'post-title');
  await deliver(B, A, b, a);
  assert.equal(get(A).title, '3');
});
test('after each device creates and later renames its own note, path reuse and repeat delivery do not mix counts', async (t) => {
  const { a, b, A, B } = await connected(t);
  const save = async (e, f) => {
    const store = await api.WritingStore.open(e.workspace.writing, from, assert.fail, globalThis);
    f(store);
    await store.close();
  };
  await save(A, (s) => s.record('Z.md', from, 12));
  await save(B, (s) => s.record('A.md', from, 6, true));
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  await save(A, (s) => {
    s.move('Z.md', 'ZZ.md');
    s.record('ZZ.md', from, 20);
  });
  await save(B, (s) => {
    s.move('A.md', 'AA.md');
    s.record('Z.md', from, 3, true);
  });
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  await save(A, (s) => {
    s.move('ZZ.md', null);
    s.record('ZZ.md', from, 5);
  });
  await save(B, (s) => s.record('AA.md', from, 8));
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const counts = (e) =>
    JSON.parse(e.workspace.get(api.WRITING))
      .files.map((n) => [n.path, n.removed, ...n.days[from]])
      .sort();
  assert.deepEqual(counts(A), counts(B));
  assert.deepEqual(
    counts(A),
    [
      ['AA.md', false, 8, 6],
      ['ZZ.md', false, 5, 0],
      ['ZZ.md', true, 32, 3],
    ].sort()
  );
});

import { runtime as loadRuntime } from './support/runtime.mjs';
import { randomUUID } from 'node:crypto';
const asyncApi = await loadRuntime(['portable/async/protocol', 'portable/async/exchange']);
const publishExtra = (vault, env, actor, change, seen = {}) => {
  const wire = new asyncApi.ExchangeFiles(vault.options.vaultRoot, env.exchange.localFolder);
  const h = wire.head(),
    entry = asyncApi.issue(h.generation, actor, seen, change);
  wire.publish({ type: 'batch', entries: [entry] }, h);
  return entry;
};
const fakeFile = (path, insert) => ({ kind: 'file', path, previous: null, prefix: 0, suffix: 0, insert });
test('a structurally intact invalid business change is isolated with its dependents, unrelated arrivals remain usable', async (t) => {
  const { a, b, A, B } = await connected(t);
  const id = randomUUID();
  const broken = publishExtra(b, B, id, fakeFile(api.WRITING, '{"version":1,"files":false}'));
  publishExtra(b, B, id, fakeFile(api.DAILY + '/' + from + '.json', '{}'), { [id]: [1, broken.digest] });
  publishExtra(
    b,
    B,
    randomUUID(),
    fakeFile(api.SESSIONS + '/2026-12/notvalid.json', '{"session":{"id":"notvalid"}}')
  );
  await create(A, 'working');
  await deliver(A, B, a, b);
  assert.ok(get(B, 'working'));
  assert.equal(B.workspace.get(api.WRITING), undefined);
  assert.ok(B.exchange.status.damaged >= 2);
  assert.equal(B.exchange.status.suspended, false);
  await create(B, 'more');
  await deliver(B, A, b, a);
  assert.ok(get(A, 'more'));
  assert.ok(A.exchange.status.damaged >= 2);
});
test('a duplicate device identity or rolled-back private cursor must not reissue the same position', async (t) => {
  const { a, A } = await connected(t);
  const file = join(A.exchange.localFolder, 'cursor.json');
  const initial = await fs.readFile(file);
  await create(A, 'written');
  A.exchange.flush();
  await A.close();
  const now = await fs.readFile(file);
  await fs.writeFile(file, initial);
  await assert.rejects(() => open(a), rejected('rollback'));
  await fs.writeFile(file, now);
  await fs.unlink(file);
  await assert.rejects(
    () => open(a),
    (e) => ['rollback', 'local'].includes(e.code)
  );
  await assert.rejects(() => fs.stat(file), { code: 'ENOENT' });
});
test('an identity fork remains fenced after a conflicting copy disappears, and permits exporting the verified branch', async (t) => {
  const { a, A } = await connected(t);
  const fake = publishExtra(a, A, A.exchange.deviceId, fakeFile(api.WRITING, JSON.stringify(writing)));
  await A.receive(() => true);
  assert.equal(A.exchange.status.suspended, true);
  await fs.unlink((await dataFiles(a))[0]);
  await A.receive(() => true);
  assert.equal(A.exchange.status.suspended, true);
  await assert.rejects(() => create(A, 'no-duplicate'));
  const backup = A.workspace.exportVerified();
  assert.ok((await tree(backup))['RECOVERY.txt']);
  await A.close();
  const again = await open(a);
  t.after(() => again.close());
  assert.equal(again.exchange.status.suspended, true);
  assert.equal(again.exchange.status.own, 0);
});
test('separate fragments, reversed delivery and a late duplicate yield the exact original long multi-byte document', async (t) => {
  const { a, b } = await pair(t);
  const initial = await open(a, { create: true });
  await create(initial, 'big');
  const note = '很长的复核资料'.repeat(80000);
  await editDay(initial, { note });
  const code = await initial.enableAsyncSync();
  await initial.close();
  await copy(a, b);
  const parts = await dataFiles(b, 'base');
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok((await fs.stat(part)).size < 4 * 1024 * 1024);
  const path = parts[0],
    raw = await fs.readFile(path);
  await fs.unlink(path);
  await assert.rejects(() => open(b, { asyncJoin: code }), rejected('incomplete'));
  await fs.writeFile(path.replace('.json', ' (conflict note).json'), raw);
  const B = await open(b, { asyncJoin: code });
  t.after(() => B.close());
  assert.equal((await dayView(B)).state.note, note);
  await fs.writeFile(path, raw);
  await B.receive(() => true);
  assert.equal(B.exchange.status.damaged, 0);
});

test('only the initiating PC sends task mail, local system receipts stay independent and a missing delivery suspends mail', async (t) => {
  const { a, b, A, B } = await connected(t);
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  const task = {
    todoId: 'root',
    title: 'Read',
    reminderAt: '2026-12-28 11:00',
    deleted: false,
    completed: false,
  };
  const counts = { mail: [], desktop: [] };
  function service(env, name) {
    const reminders = api.emptyReminderData();
    reminders.settings.enabled = true;
    reminders.settings.systemNotificationsEnabled = true;
    reminders.settings.defaultRecipients = ['only@example.test'];
    Object.assign(reminders.settings.smtp, {
      provider: 'custom',
      username: 'only@example.test',
      host: 'smtp.example.test',
      from: 'only@example.test',
      security: 'ssl',
      port: 465,
    });
    const existing = api.loadPreferences(env.workspace, {}).sw020Reminders;
    return new api.TodoReminderService(
      {
        canDeliver: (id, channel) => env.exchange.canNotify(id, channel === 'mail'),
        ownsMail: () => env.exchange.owner,
        readTodos: () => [task],
        readTodo: () => task,
        projectName: () => 'Project',
        now: () => new Date(2026, 11, 28, 11, 0, 2),
        assertAllowed: () => env.workspace.check(),
        credential: () => 'synthetic-only',
        credentialStatus: () => null,
        persist: async (value) => api.savePreferences(env.workspace, { ...env.pluginData, sw020Reminders: value }),
        notifySystem: async () => {
          counts.desktop.push(name);
          return { system: true };
        },
        send: async () => {
          counts.mail.push(name);
          return { state: 'sent' };
        },
      },
      {
        ...reminders,
        overrides: existing.overrides,
        deliveries: existing.deliveries,
        systemDeliveries: existing.systemDeliveries,
      }
    );
  }
  const one = service(A, 'first'),
    two = service(B, 'second');
  t.after(() => Promise.all([one.stop(), two.stop()]));
  await two.tick();
  await one.tick();
  await two.tick();
  await one.tick();
  assert.deepEqual(counts, { mail: ['first'], desktop: ['second', 'first'] });
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.deepEqual(JSON.parse(A.workspace.get(api.SETTINGS)).reminders.systemDeliveries, {});
  const after = service(A, 'reloaded');
  await after.tick();
  await after.stop();
  assert.deepEqual(counts, { mail: ['first'], desktop: ['second', 'first'] });
  await fs.rename(exchange(a), a.local('exchange-offline'));
  await A.receive(() => true);
  assert.equal(A.exchange.canNotify('root', true), false);
  assert.equal(A.exchange.canNotify('root', false), true);
});
test('a settings conflict protects only the disputed field and keeps delivery credentials private', async (t) => {
  const { a, b, A, B } = await connected(t);
  const save = (e, patch) => {
    const before = api.loadPreferences(e.workspace, {});
    api.savePreferences(e.workspace, {
      ...before,
      activeWorkspaceAppearance: { ...before.activeWorkspaceAppearance, ...patch },
    });
  };
  save(A, { projectFolder: 'Lab-A', diaryTemplatePath: 'Diary.md' });
  save(B, { projectFolder: 'Lab-B' });
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.throws(() => save(A, { projectFolder: 'other' }));
  save(A, { flashnoteFilename: 'Quick.md' });
  await choose(A, issue, 'Lab-B');
  await deliver(A, B, a, b);
  const settings = api.loadPreferences(B.workspace, {}).activeWorkspaceAppearance;
  assert.equal(settings.diaryTemplatePath, 'Diary.md');
  assert.equal(settings.projectFolder, 'Lab-B');
  assert.equal(settings.flashnoteFilename, 'Quick.md');
});

test('late older receipts stay bounded even if a file transport delivers old metadata again', async (t) => {
  const { a, b, A, B } = await connected(t);
  for (let i = 0; i < 5; i++) {
    await changeTitle(A, 'a' + i, 'round-' + i);
    await edit(B, 'round-' + i, { kind: 'patch', patch: { description: 'notes-' + i } });
    A.exchange.flush();
    B.exchange.flush();
    await copy(a, b);
    await copy(b, a);
    await A.receive(() => true);
    await B.receive(() => true);
  }
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  await A.receive(() => true);
  await B.receive(() => true);
  for (const v of [a, b]) {
    assert.ok((await dataFiles(v, 'control')).length <= 3, 'one invitation and one live receipt per peer');
  }
  assert.equal(get(A).title, 'a4');
  assert.equal(get(B).description, 'notes-4');
});

test('long alternating edits use cache-independent results and corrupted materialized views rebuild from the ledger', async (t) => {
  const { a, b, A, B } = await connected(t);
  for (let i = 0; i < 32; i++) await changeTitle(A, 'title-' + i, 'title-' + i);
  await edit(B, 'draft', { kind: 'patch', patch: { description: 'offline' } });
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  await A.close();
  const file = join(A.exchange.localFolder, 'view.json');
  const cache = await fs.readFile(file, 'utf8');
  assert.ok(cache.length > 0);
  const warm = await open(a);
  assert.deepEqual(get(warm), get(B));
  await warm.close();
  await fs.writeFile(file, '{"interrupted":');
  const cold = await open(a);
  t.after(() => cold.close());
  assert.deepEqual(get(cold), get(B));
  await move(B, fri);
  await deliver(B, cold, b, a);
  assert.equal(get(cold).scheduledDate, fri);
  const snapshot = cold.exchange.invitation();
  assert.equal(snapshot.length, 12);
});

test('activation waits for the local focus timer and accepts a normally stopped timer without sharing it', async (t) => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true });
  t.after(() => env.close());
  await create(env, 'root');
  const timer = new api.FocusStore(env.adapter);
  await timer.saveActive({
    schemaVersion: 1,
    session: { ...focus, status: 'active', endedAt: null },
    lastHeartbeatAt: 1,
  });
  await assert.rejects(() => env.enableAsyncSync(), rejected('busy'));
  await assert.rejects(() => fs.stat(exchange(a)), { code: 'ENOENT' });
  await timer.saveActive(null);
  const code = await env.enableAsyncSync();
  await env.close();
  await copy(a, b);
  const peer = await open(b, { asyncJoin: code });
  t.after(() => peer.close());
  assert.equal(await new api.FocusStore(peer.adapter).active(), null);
});
test('a sequential checkpoint and archived completed item remain restorable after switching modes', async (t) => {
  const { a, b } = await pair(t);
  const initial = await open(a, { create: true });
  t.after(() => initial.close());
  await create(initial, 'root');
  await edit(initial, 'done-archived', {
    kind: 'complete',
    completed: true,
    targetId: 'root',
    at: '2021-01-19T12:00:00.000Z',
  });
  for (let i = 0; i < 96; i++) await create(initial, 'many' + i);
  const history = initial.runtime.query.store.portableCheckpoint('2026-12-28');
  assert.ok(history.history.size > 0);
  const log = initial.workspace.log;
  if (log.pendingMaintenance) log.maintain(log.pendingMaintenance, () => history);
  const code = await initial.enableAsyncSync();
  await initial.close();
  const A = await open(a);
  t.after(() => A.close());
  await copy(a, b);
  const B = await open(b, { asyncJoin: code });
  t.after(() => B.close());
  assert.equal(ids(B).length, 97);
  assert.ok(get(B).completed);
  await edit(B, 'reopen', { kind: 'cancel-completion', targetId: 'root', at });
  await create(A, 'new');
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  assert.equal(get(A).completed, false);
  assert.equal(ids(A).length, 98);
  assert.deepEqual(ids(A), ids(B));
});

test('loss of the local confirmation write during receive stops further edits and the committed prefix recovers after restart', async (t) => {
  const { a, b, A, B } = await connected(t);
  await B.close();
  let saved,
    fail = false;
  const anchor = {
    read: () => saved,
    save: (v) => {
      if (fail) throw Error('simulated local interruption');
      saved = v;
    },
  };
  const live = await open(b, { anchor });
  t.after(() => live.close());
  await create(A, 'received');
  A.exchange.flush();
  await copy(a, b);
  fail = true;
  await assert.rejects(() => live.receive(() => true));
  assert.ok(live.exchange.paused);
  await assert.rejects(() => create(live, 'unsafe'));
  fail = false;
  await live.close();
  const recovered = await open(b, { anchor });
  t.after(() => recovered.close());
  assert.ok(get(recovered, 'received'));
  assert.equal(get(recovered, 'unsafe'), null);
  await create(recovered, 'ok');
  assert.ok(get(recovered, 'ok'));
});
test('a local write between trial and installation retries the arrival without losing staged writing', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  await move(A, fri);
  A.exchange.flush();
  await copy(a, b);
  let calls = 0;
  const changed = structuredClone(writing);
  changed.files[0].days[from] = [160, 10];
  await assert.rejects(
    () =>
      B.receive(() => {
        if (++calls === 2) B.workspace.writing.writeOnPageHide(JSON.stringify(changed));
        return true;
      }),
    rejected('busy')
  );
  assert.ok(!B.exchange.paused);
  await B.receive(() => true);
  assert.equal(get(B).scheduledDate, fri);
  assert.deepEqual(JSON.parse(B.workspace.get(api.WRITING)), changed);
});
test('acknowledgment-only arrivals do not force a fresh publication of unfinished typing', async (t) => {
  const { a, b, A, B } = await connected(t);
  await copy(b, a);
  assert.equal(A.exchange.pollTransport(), false);
  await create(B, 'pending');
  B.exchange.flush();
  await copy(b, a);
  assert.equal(A.exchange.pollTransport(), true);
  assert.equal(get(A, 'pending'), null);
  await A.receive(() => true);
  assert.ok(get(A, 'pending'));
});

test('renaming a new note and immediately reusing its original path keeps separate counters across a late peer', async (t) => {
  const { a, b, A, B } = await connected(t);
  const tracker = (e) => api.WritingStore.open(e.workspace.writing, from, assert.fail, globalThis);
  const x = await tracker(A),
    y = await tracker(B);
  x.record('Original.md', from, 50);
  x.move('Original.md', 'Renamed.md');
  x.record('Original.md', from, 6);
  y.record('Other.md', from, 90);
  await x.close();
  await y.close();
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const counts = (e) =>
    Object.fromEntries(JSON.parse(e.workspace.get(api.WRITING)).files.map((f) => [f.path, f.days[from][0]]));
  assert.deepEqual(counts(A), { 'Original.md': 6, 'Renamed.md': 50, 'Other.md': 90 });
  assert.deepEqual(counts(A), counts(B));
  const z = await tracker(B);
  z.record('Renamed.md', from, 3);
  await z.close();
  await create(A, 'different');
  await deliver(B, A, b, a);
  assert.deepEqual(counts(A), { 'Original.md': 6, 'Renamed.md': 53, 'Other.md': 90 });
});
async function writingConflict(t) {
  const pair = await connected(t, async (e) => {
    const v = structuredClone(writing);
    v.files.push({ path: 'Notes/B.md', removed: false, days: { [from]: [12, 2] } });
    await e.workspace.writing.write(JSON.stringify(v));
  });
  const { a, b, A, B } = pair;
  for (const [e, path] of [[A, 'Notes/A.md'], [B, 'Notes/B.md']]) {
    const writer = await api.WritingStore.open(e.workspace.writing, from, assert.fail, globalThis);
    writer.move(path, 'Notes/X.md');
    await writer.close();
  }
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  return pair;
}

for (const action of ['rename', 'delete']) {
  for (const other of [false, true]) {
    test(`a pending writing ${action} allows export and review, even after changing owner: ${other}`, async (t) => {
      const { a, b, A, B } = await writingConflict(t);
      const { plugin } = await pluginHarness(b);
      const warnings = [];
      const start = (e) => api.WritingStore.open(e.workspace.writing, from, () => warnings.push('failed'), globalThis);
      let local = B, writer = await start(B);
      const [issue] = B.exchange.status.conflicts;
      assert.equal(issue.scope, 'writing/owner/Notes/X.md');
      const visible = writer.history.files.findIndex((f) => !f.removed);
      const index = other ? 1 - visible : visible;
      const winner = issue.candidates.find((c) => c.value.startsWith(index ? 'Notes/B.md' : 'Notes/A.md'));
      const target = action === 'rename' ? 'Notes/Final.md' : null;
      writer.move('Notes/X.md', target);
      if (target) writer.record(target, from, 3);
      writer.record('Notes/Other.md', from, 4, true);
      await writer.savePending();
      const pending = join(B.exchange.localFolder, 'counts.json');
      assert.ok((await fs.stat(pending)).size);
      if (other) {
        await writer.close();
        await B.close();
        local = await open(b);
        t.after(() => local.close());
        writer = await start(local);
        assert.equal(writer.history.files.at(-1).days[from][1], 4);
      }
      plugin.hostApp = plugin.app;
      plugin.portable = local;
      plugin.runtime = local.runtime;
      plugin.writingStore = writer;
      plugin.openSyncDialog();
      const ui = plugin.syncDialog.actions;
      const dir = await ui.recover();
      const saved = JSON.parse(await fs.readFile(join(dir, 'PENDING-WRITING.json'), 'utf8'));
      assert.equal(JSON.parse(saved.content).files.at(-1).days[from][1], 4);
      assert.ok((await fs.readFile(join(dir, 'RECOVERY.txt'), 'utf8')).includes('PENDING-WRITING.json'));
      assert.equal(local.exchange.status.conflicts.length, 1);
      await ui.repair();
      await ui.check({ id: issue.id, selected: winner.id });
      assert.deepEqual(warnings, []);
      assert.deepEqual(local.exchange.status.conflicts, []);
      assert.equal(local.workspace.writingRecovery, undefined);
      await assert.rejects(fs.stat(pending), { code: 'ENOENT' });
      await writer.close();
      await deliver(local, A, b, a);
      await local.close();
      const again = await open(b);
      t.after(() => again.close());
      for (const e of [A, again]) {
        const files = JSON.parse(e.workspace.get(api.WRITING)).files;
        assert.equal(files[index].path, target ?? 'Notes/X.md');
        assert.equal(files[index].removed, !target);
        assert.equal(files[1 - index].removed, true);
        assert.equal(files[index].days[from][0], (index ? 12 : 120) + (target ? 3 : 0));
        assert.equal(files.find((f) => f.path === 'Notes/Other.md').days[from][1], 4);
        assert.equal(files.reduce((n, f) => n + f.days[from][0], 0), target ? 135 : 132);
      }
    });
  }
}

test('typing during an owner dispute follows the chosen note across a restart at the decision boundary', async (t) => {
  const { a, b, A, B } = await writingConflict(t);
  const writer = await api.WritingStore.open(B.workspace.writing, from, assert.fail, globalThis);
  const visible = writer.history.files.findIndex((f) => !f.removed);
  writer.record('Notes/X.md', from, 6);
  writer.record('Notes/X.md', from, 3, true);
  await writer.close();
  const [issue] = B.exchange.status.conflicts;
  const other = issue.candidates.find((c) => c.value.startsWith(visible ? 'Notes/A.md' : 'Notes/B.md'));
  await choose(B, issue, other.value);
  // Stop after storing the decision, before the writing store can reload.
  await B.close();
  const again = await open(b);
  t.after(() => again.close());
  const resumed = await api.WritingStore.open(again.workspace.writing, from, assert.fail, globalThis);
  await resumed.close();
  await deliver(again, A, b, a);
  for (const e of [A, again]) {
    const files = JSON.parse(e.workspace.get(api.WRITING)).files;
    assert.deepEqual(files[1 - visible].days[from], visible ? [126, 12] : [18, 5]);
    assert.deepEqual(files[visible].days[from], visible ? [12, 2] : [120, 9]);
    assert.equal(files[1 - visible].removed, false);
    assert.deepEqual(e.exchange.status.conflicts, []);
  }
  // A shutdown after commit but before cleanup must not count the batch twice.
  const staged = join(again.exchange.localFolder, 'counts.json');
  const content = again.workspace.get(api.WRITING);
  await fs.writeFile(staged, JSON.stringify({ from: api.hash('earlier'), content }));
  assert.equal(again.workspace.resumeCounts(), content);
  assert.equal(again.workspace.writingRecovery, undefined);
  await assert.rejects(fs.stat(staged), { code: 'ENOENT' });
});

test('a newly occupied rename destination keeps the pending counts in a separate recovery file', async (t) => {
  const { a, b, A, B } = await writingConflict(t);
  const local = await api.WritingStore.open(B.workspace.writing, from, assert.fail, globalThis);
  local.move('Notes/X.md', 'Notes/Final.md');
  local.record('Notes/Final.md', from, 4);
  await local.close();
  const [issue] = A.exchange.status.conflicts;
  await choose(A, issue, issue.candidates[0].value);
  const other = await api.WritingStore.open(A.workspace.writing, from, assert.fail, globalThis);
  other.record('Notes/Final.md', from, 13);
  await other.close();
  await deliver(A, B, a, b);
  const content = B.workspace.resumeCounts();
  assert.equal(content, A.workspace.get(api.WRITING));
  assert.equal(JSON.parse(content).files.at(-1).days[from][0], 13);
  const recovery = B.workspace.writingRecovery;
  assert.match(basename(recovery), /^counts-recovery-.*\.json$/);
  const saved = JSON.parse(await fs.readFile(recovery, 'utf8'));
  assert.deepEqual(JSON.parse(saved.content), local.history);
  await assert.rejects(fs.stat(join(B.exchange.localFolder, 'counts.json')), { code: 'ENOENT' });
  await create(B, 'later');
  await deliver(B, A, b, a);
  assert.ok(get(A, 'later'));
});

test('a failed local stage still rejects a protected path write', async (t) => {
  const { B } = await writingConflict(t);
  const before = B.workspace.get(api.WRITING);
  const next = JSON.parse(before);
  next.files.find((f) => !f.removed).path = 'Renamed.md';
  await fs.mkdir(join(B.exchange.localFolder, 'counts.json'));
  await assert.rejects(() => B.workspace.writing.write(JSON.stringify(next)));
  assert.equal(B.workspace.get(api.WRITING), before);
  assert.equal(B.exchange.status.conflicts.length, 1);
});

test('two simultaneous renames of different tracked notes to the same path preserve both histories and a single live owner', async (t) => {
  const { a, b, A, B } = await connected(t, async (e) => {
    const v = structuredClone(writing);
    v.files.push({ path: 'Notes/B.md', removed: false, days: { [from]: [12, 2] } });
    await e.workspace.writing.write(JSON.stringify(v));
  });
  const rename = async (e, before) => {
    const s = await api.WritingStore.open(e.workspace.writing, from, assert.fail, globalThis);
    s.move(before, 'Notes/X.md');
    await s.close();
  };
  await rename(A, 'Notes/A.md');
  await rename(B, 'Notes/B.md');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = B.exchange.status.conflicts;
  assert.ok(issue);
  await choose(B, issue, issue.candidates[0].value);
  await deliver(B, A, b, a);
  const result = JSON.parse(A.workspace.get(api.WRITING));
  assert.equal(result.files.length, 2);
  assert.equal(result.files.filter((f) => !f.removed && f.path === 'Notes/X.md').length, 1);
  assert.equal(
    result.files.reduce((n, f) => n + f.days[from][0], 0),
    132
  );
  const continued = await api.WritingStore.open(A.workspace.writing, from, assert.fail, globalThis);
  continued.move('Notes/X.md', 'Final.md');
  continued.record('Final.md', from, 2);
  await continued.close();
  await create(B, 'independent');
  await deliver(A, B, a, b);
  const final = JSON.parse(B.workspace.get(api.WRITING));
  assert.deepEqual(
    final.files.filter((f) => !f.removed).map((f) => f.path),
    ['Final.md']
  );
  assert.equal(
    final.files.reduce((n, f) => n + f.days[from][0], 0),
    134
  );
});

test('moving the chosen reservation after review must not revive the discarded slot on a later branch join', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => create(e, 'next'));
  await block(A, 'root', 60, 120);
  await block(B, 'next', 90, 150);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  await choose(A, issue, issue.candidates.find((x) => x.value.includes('Task root')).value);
  await deliver(A, B, a, b);
  await block(A, 'root', 300, 405, '-new');
  await create(B, 'third');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const env of [A, B]) {
    assert.deepEqual(env.exchange.status.conflicts, []);
    assert.equal(env.runtime.query.store.timeBlockLookup('root').startMinute, 300);
    assert.ok(!env.runtime.query.store.timeBlockLookup('next'));
  }
  await block(B, 'next', 30, 70, '-again');
  await create(A, 'fourth');
  await deliver(B, A, b, a);
  assert.equal(A.runtime.query.store.timeBlockLookup('next').startMinute, 30);
});
test('parallel first edits of one file and a later third device survive a cached restart without changing identity', async (t) => {
  const { dir, a, b, A, B } = await connected(t);
  const write = async (e, name, n) => {
    const s = await api.WritingStore.open(e.workspace.writing, from, assert.fail, globalThis);
    s.record(name, from, n);
    await s.close();
  };
  await write(A, 'Multi.md', 3);
  await write(B, 'Multi.md', 7);
  for (let i = 0; i < 30; i++) await changeTitle(A, 'warm-' + i, 'warm-' + i);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  await B.close();
  const file = join(B.exchange.localFolder, 'view.json');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).value.noteIds.length, 1);
  const live = await open(b);
  t.after(() => live.close());
  const c = await desktopVault(dir, 'third', 'user-C');
  const ticket = A.exchange.invitation();
  await copy(a, c);
  const C = await open(c, { asyncJoin: ticket });
  t.after(() => C.close());
  await write(live, 'Multi.md', 5);
  await write(C, 'Multi.md', 9);
  await deliver(live, A, b, a);
  await deliver(C, A, c, a);
  await deliver(A, live, a, b);
  await deliver(A, C, a, c);
  for (const e of [live, A, C]) {
    const stats = JSON.parse(e.workspace.get(api.WRITING));
    assert.equal(stats.files.length, 1);
    assert.equal(stats.files[0].days[from][0], 24);
  }
});

test('a valid envelope with a malformed focus record or invalid catalog cannot stop independent verified changes', async (t) => {
  const { a, b, A, B } = await connected(t);
  const session = api.SESSIONS + '/2026-12/badfocus.json';
  publishExtra(
    b,
    B,
    randomUUID(),
    fakeFile(session, JSON.stringify({ schemaVersion: 1, session: { id: 'badfocus', status: 'completed' } }))
  );
  assert.equal(B.workspace.get(api.CATALOG), undefined);
  publishExtra(b, B, randomUUID(), fakeFile(api.CATALOG, '{}'));
  await create(A, 'ordinary');
  await deliver(A, B, a, b);
  assert.equal(B.workspace.get(session), undefined);
  assert.equal(B.workspace.get(api.CATALOG), undefined);
  assert.ok(B.exchange.status.damaged >= 2);
  assert.ok(get(B, 'ordinary'));
  await create(B, 'next');
  await deliver(B, A, b, a);
  assert.ok(get(A, 'next'));
  assert.ok(!A.exchange.status.suspended);
});
test('successful arrivals keep the local disk failure handler attached to the live workspace', async (t) => {
  const { a, b, A, B } = await connected(t);
  const hook = () => {};
  B.exchange.onPause = hook;
  await create(A, 'received-one');
  await deliver(A, B, a, b);
  assert.equal(B.exchange.onPause, hook);
  await create(A, 'received-more');
  await deliver(A, B, a, b);
  assert.equal(B.exchange.onPause, hook);
});

const transferTask = (env, to) => {
  const store = env.runtime.query.store,
    source = get(env).projectId,
    order = store.projectOrder(source),
    at = order.indexOf('root');
  return env.runtime.submit({
    commandId: 'move-to-' + to,
    expectedHeads: null,
    request: {
      kind: 'project-transfer',
      todoId: 'root',
      sourceProjectId: source,
      targetProjectId: to,
      targetPosition: 'front',
      sourceOrderRevision: store.projectRevision(source),
      targetOrderRevision: store.projectRevision(to),
      todoRevision: store.revision('root'),
      sourceBeforeId: order[at - 1] ?? null,
      sourceAfterId: order[at + 1] ?? null,
    },
  });
};
const orderProject = async (env, projectId, ids) =>
  env.runtime.submit({
    commandId: 'list-' + projectId,
    expectedHeads: null,
    request: {
      kind: 'project-reorder',
      projectId,
      ids,
      expectedRevision: env.runtime.query.store.projectRevision(projectId),
    },
  });
test('project transfer while a peer reorders other tasks keeps each membership exactly once', async (t) => {
  const { a, b, A, B } = await connected(t, async (e) => {
    await create(e, 'p2');
    await create(e, 'p3');
    await create(e, 'q1', 'Q');
  });
  await transferTask(A, 'Q');
  await orderProject(B, 'P', ['root', 'p3', 'p2']);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.deepEqual(ids(e), ['p3', 'p2']);
    assert.deepEqual(e.runtime.query.store.projectOrder('Q'), ['root', 'q1']);
    assert.equal(get(e).projectId, 'Q');
    assert.ok(!e.exchange.status.damaged);
  }
});
test('transfers of the same task to different projects remain selectable after independent edits', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => create(e, 'p2'));
  await transferTask(A, 'Q');
  await transferTask(B, 'R');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  await changeTitle(A, 'New title');
  await choose(B, issue, 'Q');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.deepEqual(ids(e), ['p2']);
    assert.deepEqual(e.runtime.query.store.projectOrder('Q'), ['root']);
    assert.deepEqual(e.runtime.query.store.projectOrder('R'), []);
    assert.equal(get(e).title, 'New title');
    assert.ok(!e.exchange.status.damaged);
  }
});
const metricId = 'pages';
const metricRule = api.newProjectMetric({
  metricId,
  projectId: 'P',
  name: 'Reading',
  preset: 'quantity',
  unitCode: 'pages',
  validFrom: '2026-01-01',
  at: '2026-01-01T00:00:00.000Z',
  workspaceTimeZone: 'Asia/Shanghai',
  sampling: { kind: 'ad-hoc' },
  window: { kind: 'all-history' },
  aggregate: 'sum',
  minimumCoverage: 0,
  comparator: 'none',
  target: null,
  baseline: null,
  projectPolicy: {
    version: 1,
    preset: 'quantity',
    term: 'independent',
    bucket: 'day',
    state: 'active',
    missing: 'allow',
    statistics: [{ id: 'all', name: 'All', method: 'sum', target: 500, baseline: 0, direction: 'higher' }],
  },
});
const observeMetric = (e, n, patch = {}) => {
  const when = new Date(Date.UTC(2026, 0, n, 1)).toISOString();
  const commandId = 'entry-' + n;
  return e.runtime.recordMetric(commandId, metricId, {
    observationId: commandId,
    commandId,
    metricId,
    definitionRevision: 1,
    periodKey: when.slice(0, 10),
    occurredAt: when,
    recordedAt: when,
    value: n,
    unitCode: 'pages',
    source: 'manual',
    ...patch,
  });
};
const seedMetric = async (e) => {
  await e.runtime.createMetric('new', metricRule);
  await observeMetric(e, 1);
};
const measure = (e) => e.runtime.metricEvaluation(metricId, { asOf: '2026-12-27' }).value;
const reviseMetric = (e, name) =>
  e.runtime.reviseMetric(
    'revise-' + name,
    metricId,
    { ...metricRule, ruleRevision: 2, ruleRecordedAt: '2026-01-04T00:00:00.000Z', name },
    1
  );
test('concurrent independent project samples total once even after a late duplicate and a cold restart', async (t) => {
  const { a, b, A, B } = await connected(t, seedMetric);
  await observeMetric(A, 2);
  await observeMetric(B, 3);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  assert.equal(measure(A), 6);
  assert.equal(measure(B), 6);
  assert.ok(!A.exchange.status.damaged);
  await A.close();
  const cold = await open(a);
  t.after(() => cold.close());
  assert.equal(measure(cold), 6);
});
test('two corrections of the same observation are one question; later samples and the chosen correction survive', async (t) => {
  const { a, b, A, B } = await connected(t, seedMetric);
  const correction = { periodKey: '2026-01-01', correctsObservationId: 'entry-1' };
  await observeMetric(A, 2, correction);
  await observeMetric(B, 3, correction);
  await observeMetric(A, 4);
  await create(B, 'more');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.ok(get(A, 'more'));
  assert.equal(measure(B), 5);
  await choose(B, issue, issue.candidates.find((x) => x.value.includes('entry-2')).value);
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  for (const e of [A, B]) {
    assert.equal(measure(e), 6);
    assert.deepEqual(e.exchange.status.conflicts, []);
    assert.ok(!e.exchange.status.damaged);
  }
});
test('a daily metric reading that uses the prior definition is retained across an independent rule revision', async (t) => {
  const { a, b, A, B } = await connected(t, seedMetric);
  await reviseMetric(A, 'New');
  await observeMetric(B, 2);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.equal(measure(e), 3);
    assert.equal(e.runtime.query.metric(metricId).definition.name, 'New');
    assert.equal(e.runtime.query.metric(metricId).observations[1].definitionRevision, 1);
    assert.ok(!e.exchange.status.damaged);
  }
});
test('two different revisions of one metric can be resolved without dropping unrelated readings', async (t) => {
  const { a, b, A, B } = await connected(t, seedMetric);
  await reviseMetric(A, 'Alpha');
  await reviseMetric(B, 'Beta');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  await choose(B, issue, issue.candidates.find((x) => x.value.includes('Alpha')).value);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.equal(measure(e), 1);
    assert.equal(e.runtime.query.metric(metricId).definition.name, 'Alpha');
  }
});

test('async samples keep the single-observation storage format and return the original receipt after concurrent readings', async (t) => {
  const { a, b, A, B } = await connected(t, seedMetric);
  const oldHeads = A.runtime.query.store.metricRevision(metricId);
  const first = await observeMetric(A, 2);
  for (let n = 3; n < 17; n++) await observeMetric(A, n);
  const rows = await A.workspace.log.readAll();
  assert.ok(
    rows.every((s) => Buffer.byteLength(s) < 1500 && !JSON.parse(s).metric),
    'a sample must not embed old observations'
  );
  await observeMetric(B, 17);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.equal(measure(A), 153);
  assert.equal(measure(B), 153);
  await A.close();
  const cold = await open(a);
  t.after(() => cold.close());
  const command = JSON.parse(rows[0]).request;
  assert.deepEqual(
    await cold.runtime.recordMetric(command.observation.commandId, metricId, command.observation, oldHeads),
    first
  );
  await observeMetric(cold, 18);
  await deliver(cold, B, a, b);
  assert.equal(measure(B), 171);
});
test('conflicting repeat rule changes can be selected and continue generating only a single daily instance', async (t) => {
  const { a, b, A, B } = await connected(t, async (e) => {
    await e.runtime.saveRecurrence('root', { kind: 'daily' }, e.runtime.recurrenceInfo('root').revision);
  });
  await A.close();
  await B.close();
  const next = async (v) => {
    const e = await open(v, { recurrenceToday: () => from });
    t.after(() => e.close());
    return e;
  };
  const x = await next(a),
    y = await next(b);
  const revise = async (e, draft) =>
    e.runtime.saveRecurrence('root', draft, e.runtime.recurrenceInfo('root').revision);
  await revise(x, { kind: 'workdays' });
  await revise(y, { kind: 'interval-days', interval: 2 });
  await deliver(x, y, a, b);
  await deliver(y, x, b, a);
  const [issue] = x.exchange.status.conflicts;
  assert.ok(issue);
  await choose(x, issue, issue.candidates.find((c) => c.value.includes('workdays')).value);
  await create(y, 'side');
  await deliver(x, y, a, b);
  await deliver(y, x, b, a);
  for (const e of [x, y]) {
    assert.deepEqual(e.exchange.status.conflicts, []);
    assert.ok(!e.exchange.status.damaged);
    assert.match(JSON.stringify(e.runtime.recurrenceInfo('root')), /workdays/);
  }
});
test('pauses in a cross-midnight focus session do not compete for the other device’s active minutes', async (t) => {
  const { a, b, A, B } = await connected(t);
  const start = Date.parse('2026-12-27T23:58:00+08:00'),
    end = start + 360000;
  const session = {
    ...focus,
    startedAt: start,
    endedAt: end,
    effectiveFocusSeconds: 240,
    segments: [
      {
        kind: 'focus',
        startedAt: start,
        endedAt: end,
        plannedSeconds: 360,
        actualSeconds: 240,
        pauses: [{ start: start + 60000, end: start + 180000 }],
      },
    ],
  };
  const s = (e) => new api.FocusStore(e.adapter);
  await s(A).archive(session);
  await s(B).archive({
    ...focus,
    id: 'second000',
    subject: 'second',
    startedAt: start + 60000,
    endedAt: start + 240000,
    effectiveFocusSeconds: 180,
  });
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.match(issue.label, /60 s/);
  const total = async (e) => (await s(e).history()).reduce((n, x) => n + x.effectiveFocusSeconds, 0);
  assert.equal(await total(A), 300);
  await choose(A, issue, issue.candidates.find((x) => x.value.includes('second')).value);
  await deliver(A, B, a, b);
  assert.equal(await total(B), 360);
});

test('a late count on a verified mixed history skips old daily snapshots and agrees with cold replay', async (t) => {
  const { dir, a, b, A, B } = await connected(t, withCounters);
  await create(A, 'on-a');
  await create(B, 'on-b');
  await setHabit(A, 8);
  for (let i = 1; i <= 34; i++) await count(A, 120 + i, 9);
  await deliver(A, B, a, b);
  await B.close();
  const warm = await open(b);
  t.after(() => warm.close());
  await create(warm, 'local-after-reopen');
  await count(A, 160, 9);
  A.exchange.flush();
  await copy(a, b);
  const earlier = structuredClone(writing);
  earlier.files[0].days[from] = [127, 9];
  const raw = JSON.stringify(earlier);
  const parse = JSON.parse;
  let rereads = 0;
  const stub = t.mock.method(JSON, 'parse', (value, ...args) => {
    if (value === raw) rereads++;
    return parse(value, ...args);
  });
  try {
    await warm.receive(() => true);
  } finally {
    stub.mock.restore();
  }
  assert.equal(rereads, 0, 'no replay of an unrelated old day for a single later count');
  const total = warm.workspace.get(api.WRITING);
  assert.deepEqual(JSON.parse(total).files[0].days[from], [160, 9]);
  const expected = ids(warm);
  const ticket = warm.exchange.invitation();
  const backup = await desktopVault(dir, 'late-copy', 'late-profile');
  await copy(b, backup);
  const verified = await open(backup, { asyncJoin: ticket });
  t.after(() => verified.close());
  assert.equal(verified.workspace.get(api.WRITING), total);
  assert.deepEqual(ids(verified), expected);
  assert.equal((await verified.workspace.habits.read()).records[0].value, 8);
});

test('cached writer branches extend additive edits identically to a complete replay, and abandon reuse on a rename', async (t) => {
  const { a, b, A, B } = await connected(t, withCounters);
  for (let i = 1; i <= 32; i++) await count(A, 120 + i, 9);
  await count(B, 120, 16);
  await deliver(A, B, a, b);
  await B.close();
  const path = join(B.exchange.localFolder, 'view.json');
  const cache = JSON.parse(await fs.readFile(path, 'utf8')).value;
  assert.equal(cache.writers.length, 2);
  const live = await open(b);
  const local = JSON.parse(live.workspace.get(api.WRITING));
  local.files[0].days[from][1] += 4;
  await live.workspace.writing.write(JSON.stringify(local));
  await count(A, 162, 9);
  await deliver(A, live, a, b);
  const raw = live.workspace.get(api.WRITING);
  assert.deepEqual(JSON.parse(raw).files[0].days[from], [162, 20]);
  const ticket = live.exchange.invitation();
  assert.equal(ticket.length, 12);
  await live.close();
  await fs.unlink(path);
  const cold = await open(b);
  t.after(() => cold.close());
  assert.equal(cold.workspace.get(api.WRITING), raw);
  const tracker = await api.WritingStore.open(A.workspace.writing, from, assert.fail, globalThis);
  tracker.move('Notes/A.md', 'Renamed.md');
  tracker.record('Renamed.md', from, 5);
  await tracker.close();
  await deliver(A, cold, a, b);
  await deliver(cold, A, b, a);
  assert.deepEqual(JSON.parse(cold.workspace.get(api.WRITING)).files[0], {
    path: 'Renamed.md',
    removed: false,
    days: { [from]: [167, 20] },
  });
  assert.equal(A.workspace.get(api.WRITING), cold.workspace.get(api.WRITING));
});

test('the review panel describes completion, corrections and repeat rules in both languages and leaves user text unchanged', async () => {
  const ui = await loadRuntime(['dev/workspace-sync', 'i18n/language'], { Modal: class {} });
  const label = (scope, value) => ui.describeChoice({ scope }, JSON.stringify(value));
  const rule = {
    schedule: { revisions: [{ effectiveFrom: '2027-01-01', rule: { kind: 'interval-days', interval: 3 } }] },
  };
  ui.setUiLanguage('zh-CN');
  assert.match(label('todo/root/result/root', { completed: true, day: from, minutes: 12 }), /已完成.*12 分钟/);
  assert.equal(label('todo/root/result/root', { completed: false, day: null, minutes: null }), '未完成');
  assert.equal(
    label('metric/pages/correction/o1', { value: 35, unitCode: 'pages', periodKey: from }),
    from + ' · 35 pages'
  );
  assert.match(label('repeat/series:r', rule), /每 3 天/);
  assert.equal(ui.describeChoice({ scope: 'todo/root/existence' }, 'restore'), '恢复待办');
  assert.equal(ui.describeChoice({ scope: 'todo/root/child/part' }, 'remove-child'), '删除子待办');
  assert.equal(ui.describeChoice({ scope: 'todo/root/title' }, 'restore'), 'restore');
  assert.equal(ui.describeChoice({ scope: 'todo/root/title' }, '{"completed":true}'), '{"completed":true}');
  assert.match(ui.subject({ scope: 'writing/owner/Notes/X.md', label: 'Notes/X.md' }), /Notes\/X.md.*归属/);
  ui.setUiLanguage('en');
  assert.match(label('repeat/series:r', rule), /Every 3 days/);
  assert.equal(ui.describeChoice({ scope: 'todo/root/existence' }, 'delete'), 'Delete task');
  assert.equal(ui.describeChoice({ scope: 'todo/root/child/part' }, 'restore-child'), 'Restore child task');
  assert.equal(
    label('metric/pages/correction/o1', { retractsObservationId: 'o1', value: null, periodKey: from }),
    from + ' · Retract'
  );
  assert.equal(label('todo/root/result/root', { completed: false }), 'Incomplete');
});

test('full forms sent by two devices never replay unchanged fields over another device’s edits', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => child(e, 'part'));
  await edit(A, 'title-form', {
    kind: 'patch',
    patch: { title: 'Newest', description: '', important: false },
  });
  await edit(B, 'body-form', {
    kind: 'patch',
    patch: { title: 'Task root', description: 'Updated', important: true },
  });
  await edit(A, 'child-form-A', {
    kind: 'edit-child',
    targetId: 'part',
    patch: { title: 'New part', weight: get(A).children[0].weight },
  });
  await edit(B, 'child-form-B', {
    kind: 'edit-child',
    targetId: 'part',
    patch: { title: 'part', weight: 2 },
  });
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  for (const e of [A, B]) {
    assert.equal(get(e).title, 'Newest');
    assert.equal(get(e).description, 'Updated');
    assert.equal(get(e).important, true);
    assert.equal(get(e).children[0].title, 'New part');
    assert.equal(get(e).children[0].weight, 2);
    assert.deepEqual(e.exchange.status.conflicts, []);
    assert.equal(e.exchange.status.damaged, 0);
  }
});
test('removing a child while another device edits it offers review and keeps the edited child restorable', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => child(e, 'part'));
  const removed = await edit(A, 'remove-part', { kind: 'remove-child', targetId: 'part', at });
  await edit(B, 'rename-part', { kind: 'edit-child', targetId: 'part', patch: { title: 'Revised' } });
  await create(A, 'unrelated-A');
  await create(B, 'unrelated-B');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [issue] = A.exchange.status.conflicts;
  assert.ok(issue);
  assert.deepEqual(B.exchange.status.conflicts, [issue]);
  assert.equal(get(A).children[0].title, 'Revised');
  assert.ok(get(B, 'unrelated-A'));
  assert.ok(get(A, 'unrelated-B'));
  await choose(A, issue, 'Delete / 删除');
  await deliver(A, B, a, b);
  assert.equal(get(B).children.length, 0);
  await edit(B, 'restore-part', { kind: 'restore-child', targetId: 'part', removedBy: removed.eventId, at });
  await deliver(B, A, b, a);
  assert.equal(get(A).children[0].title, 'Revised');
  assert.ok(!A.exchange.status.damaged);
});

test('booking a new slot while two older times are held for review cannot create a silent overlap when one is accepted', async (t) => {
  const { a, b, A, B } = await connected(t, async (e) => {
    await create(e, 'second');
    await create(e, 'third');
  });
  await block(A, 'root', 60, 120);
  await block(B, 'second', 90, 150);
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [original] = A.exchange.status.conflicts;
  await block(B, 'third', 70, 89);
  await choose(A, original, original.candidates.find((c) => c.value.includes('Task root')).value);
  await deliver(B, A, b, a);
  await deliver(A, B, a, b);
  assert.equal(A.runtime.query.timeBlockConflicts().length, 0);
  const [next] = A.exchange.status.conflicts;
  assert.ok(next);
  assert.deepEqual(next.subjects, ['root', 'third']);
  assert.deepEqual(B.exchange.status.conflicts, [next]);
  await choose(B, next, next.candidates.find((x) => x.value.includes('Task third')).value);
  await deliver(B, A, b, a);
  assert.deepEqual(
    A.runtime.query.timeBlocks().map((row) => row.todoId),
    ['third']
  );
  assert.equal(A.exchange.status.damaged, 0);
});
test('editing a separate daily field while the close snapshot is disputed does not vote for either snapshot', async (t) => {
  const { a, b, A, B } = await connected(t);
  await editDay(A, { closeSnapshot: { version: 1, total: 3, completed: 1 } });
  await editDay(B, { closeSnapshot: { version: 1, total: 4, completed: 2 } });
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [question] = A.exchange.status.conflicts;
  assert.ok(question);
  await editDay(A, { note: 'Take readings' });
  await create(B, 'other');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  assert.deepEqual(B.exchange.status.conflicts, [question]);
  assert.equal((await dayView(B)).state.note, 'Take readings');
  await choose(B, question, question.candidates.find((c) => c.value.includes('"total":4')).value);
  await deliver(B, A, b, a);
  assert.equal((await dayView(A)).state.closeSnapshot.total, 4);
  assert.equal((await dayView(A)).state.note, 'Take readings');
});

test('an unexpected legacy writer is detected even when the exchange folder is unchanged and cannot invite another PC', async (t) => {
  const { a, A } = await connected(t);
  await A.receive(() => true);
  await A.receive(() => true);
  const manifest = join(transport(a), 'manifest.json'),
    original = await fs.readFile(manifest);
  assert.equal(A.exchange.isCurrent(), true);
  await fs.writeFile(manifest, Buffer.concat([original, Buffer.from(' ')]));
  assert.equal(A.exchange.isCurrent(), false);
  await A.receive(() => true);
  assert.equal(A.exchange.status.suspended, true);
  assert.throws(() => A.exchange.invitation());
  await assert.rejects(() => create(A, 'unsafe'));
  await fs.writeFile(manifest, original);
  await A.receive(() => true);
  assert.equal(A.exchange.status.suspended, false);
  await create(A, 'safe');
});
test('an already confirmed device identity fork prevents normal invitations even when the extra packet is removed', async (t) => {
  const { a, A } = await connected(t);
  publishExtra(a, A, A.exchange.deviceId, fakeFile(api.WRITING, JSON.stringify(writing)));
  await A.receive(() => true);
  assert.equal(A.exchange.status.suspended, true);
  await fs.unlink((await dataFiles(a))[0]);
  await A.receive(() => true);
  assert.throws(() => A.exchange.invitation());
  const recovery = A.exchange.exportVerified();
  assert.ok(await fs.stat(join(recovery, 'RECOVERY.txt')));
});

test('two PCs starting different repeat rules for the first time keep the original task and offer a single choice', async (t) => {
  const { a, b, A, B } = await connected(t);
  const set = (e, rule) => e.runtime.saveRecurrence('root', rule, e.runtime.recurrenceInfo('root').revision);
  await set(A, { kind: 'workdays' });
  await set(B, { kind: 'interval-days', interval: 2 });
  await create(B, 'unrelated');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  const [conflict] = A.exchange.status.conflicts;
  assert.ok(conflict);
  assert.ok(get(A, 'unrelated'));
  assert.deepEqual(B.exchange.status.conflicts, [conflict]);
  await choose(B, conflict, conflict.candidates.find((c) => c.value.includes('workdays')).value);
  await deliver(B, A, b, a);
  assert.match(JSON.stringify(A.runtime.recurrenceInfo('root')), /workdays/);
  assert.ok(!A.exchange.status.damaged);
});
test('an unresolved repeat rule holds only that series when the next day starts', async (t) => {
  const { a, b, A, B } = await connected(t, async (e) => {
    await create(e, 'second');
    for (const id of ['root', 'second'])
      await e.runtime.saveRecurrence(id, { kind: 'daily' }, e.runtime.recurrenceInfo(id).revision);
  });
  await A.close();
  await B.close();
  let today = from;
  const next = async (v) => {
    const e = await open(v, { recurrenceToday: () => today });
    t.after(() => e.close());
    return e;
  };
  const x = await next(a),
    y = await next(b);
  const change = (e, draft) => e.runtime.saveRecurrence('root', draft, e.runtime.recurrenceInfo('root').revision);
  await change(x, { kind: 'workdays' });
  await change(y, null);
  await deliver(x, y, a, b);
  await deliver(y, x, b, a);
  const [question] = x.exchange.status.conflicts;
  assert.ok(question);
  today = fri;
  await x.runtime.materializeTodayRecurrences();
  assert.deepEqual(
    x.runtime.query.read({ date: today }).map((t) => t.title),
    ['Task second']
  );
  await choose(x, question, question.candidates.find((c) => c.value.includes('workdays')).value);
  await x.runtime.materializeTodayRecurrences();
  await deliver(x, y, a, b);
  for (const e of [x, y])
    assert.deepEqual(
      e.runtime.query
        .read({ date: today })
        .map((t) => t.title)
        .sort(),
      ['Task root', 'Task second']
    );
});

test('a clashing task identity cannot make a failed checkpoint erase local work or stall other device arrivals', async (t) => {
  const { dir, a, b, A, B } = await connected(t);
  const c = await desktopVault(dir, 'independent', 'user-C');
  const code = A.exchange.invitation();
  await copy(a, c);
  const C = await open(c, { asyncJoin: code });
  t.after(() => C.close());
  const task = (e, title) =>
    e.runtime.submit({
      commandId: 'duplicate-create',
      expectedHeads: null,
      request: { kind: 'create', input: { todoId: 'collision', title, projectId: 'P', scheduledDate: from } },
    });
  await task(A, 'Remote');
  await task(B, 'Local');
  await create(C, 'independent');
  A.exchange.flush();
  C.exchange.flush();
  await copy(a, b);
  await copy(c, b);
  await B.receive(() => true);
  assert.equal(get(B, 'collision').title, 'Local');
  assert.ok(get(B, 'independent'));
  assert.ok(B.exchange.status.damaged > 0 && !B.exchange.status.suspended);
  await create(B, 'after');
  assert.ok(get(B, 'after'));
});

test('a review names the current task and child even after the first scheduling event has gone stale', async (t) => {
  const { a, b, A, B } = await connected(t, (e) => child(e, 'part'));
  const ui = await loadRuntime(['dev/workspace-sync', 'i18n/language'], { Modal: class {} });
  ui.setUiLanguage('zh-CN');
  await move(B, fri, 'first-day');
  await changeTitle(A, '整理低温电阻数据');
  await deliver(A, B, a, b);
  await deliver(B, A, b, a);
  await move(A, wed, 'second-day');
  await move(B, sat, 'third-day');
  await deliver(A, B, a, b);
  const [issue] = B.exchange.status.conflicts;
  assert.equal(ui.subject(issue, get(B)), '整理低温电阻数据 · 安排日期或时间');
  await changeTitle(B, '复核实测结果', 'later-title');
  assert.equal(ui.subject(issue, get(B)), '复核实测结果 · 安排日期或时间');
  const field = { ...issue, scope: 'todo/root/part/title', label: '旧标题 · part/title' };
  assert.equal(ui.subject(field, get(B)), '复核实测结果 › part · 标题');
  ui.setUiLanguage('en');
  assert.equal(ui.subject(field, get(B)), '复核实测结果 › part · Title');
});

test('an older host watermark can prove its exact committed prefix across several later local and remote saves', async (t) => {
  const { a, b, A, B } = await connected(t);
  await A.close();
  let saved;
  const anchor = { read: () => structuredClone(saved), save: (v) => (saved = structuredClone(v)) };
  const live = await open(a, { anchor });
  t.after(() => live.close());
  await create(live, 'local-base');
  await create(B, 'peer-base');
  await deliver(B, live, b, a);
  const earlier = structuredClone(saved);
  await create(live, 'later-1');
  await create(live, 'later-2');
  await create(B, 'peer-late');
  await deliver(B, live, b, a);
  await create(live, 'later-3');
  const end = structuredClone(saved);
  await live.close();
  saved = earlier;
  const recovered = await open(a, { anchor });
  t.after(() => recovered.close());
  assert.deepEqual(saved, end);
  assert.deepEqual(ids(recovered).sort(), [
    'later-1',
    'later-2',
    'later-3',
    'local-base',
    'peer-base',
    'peer-late',
    'root',
  ]);
  await recovered.close();
  for (const change of [
    (v) => (v.replica.actor = B.exchange.deviceId),
    (v) => (v.replica.generation = B.exchange.deviceId),
    (v) => (v.replica.seen[B.exchange.deviceId][1] = 'a'.repeat(64)),
    (v) => (v.tip = 'a'.repeat(64)),
  ]) {
    saved = structuredClone(earlier);
    change(saved);
    await assert.rejects(() => open(a, { anchor }), rejected('rollback'));
  }
});

test('a rollback of all private records is rejected even when the host remembers a valid later prefix', async (t) => {
  const { a, A } = await connected(t);
  await A.close();
  let saved;
  const anchor = { read: () => saved, save: (v) => (saved = structuredClone(v)) };
  const active = await open(a, { anchor });
  t.after(() => active.close());
  const folder = active.exchange.localFolder;
  const initial = await fs.readFile(join(folder, 'cursor.json'));
  await create(active, 'after');
  await active.close();
  const tip = saved.tip;
  await fs.writeFile(join(folder, 'cursor.json'), initial);
  await fs.unlink(join(folder, 'published.json'));
  await assert.rejects(() => open(a, { anchor }), rejected('rollback'));
  assert.equal(saved.tip, tip);
});

test('two newly arrived versions of the same unseen remote position cannot silently resolve when one disappears', async (t) => {
  const { a, A } = await connected(t);
  const foreign = randomUUID();
  const v1 = publishExtra(a, A, foreign, fakeFile(api.WRITING, JSON.stringify(writing)));
  const changed = structuredClone(writing);
  changed.files[0].days[from][0] += 100;
  const v2 = publishExtra(a, A, foreign, fakeFile(api.WRITING, JSON.stringify(changed)));
  await A.receive(() => true);
  assert.equal(A.exchange.status.suspended, true);
  assert.equal(A.workspace.get(api.WRITING), undefined);
  const proof = await fs.readFile(join(A.exchange.localFolder, 'fenced.json'), 'utf8');
  assert.ok(proof.includes(v1.digest) && proof.includes(v2.digest));
  await fs.unlink((await dataFiles(a))[0]);
  await A.close();
  const again = await open(a);
  t.after(() => again.close());
  await again.receive(() => true);
  assert.equal(again.exchange.status.suspended, true);
  assert.equal(again.workspace.get(api.WRITING), undefined);
  assert.throws(() => again.exchange.invitation());
  assert.throws(() => again.exchange.repair());
  assert.ok((await tree(again.workspace.exportVerified()))['RECOVERY.txt']);
});

test('recovery files remain copyable by Windows tools in a 110-character vault path', async (t) => {
  const { dir, b } = await pair(t);
  const a = await desktopVault(dir, 'v'.repeat(Math.max(1, 109 - dir.length)), 'long-path');
  const initial = await open(a, { create: true });
  await create(initial, 'root');
  await initial.enableAsyncSync();
  await initial.close();
  const live = await open(a);
  t.after(() => live.close());
  await changeTitle(live, '恢复测试');
  const backup = live.exchange.exportVerified();
  const all = Object.keys(await tree(backup)).map((path) => join(backup, path));
  const longest = Math.max(...all.map((path) => path.length - a.options.vaultRoot.length));
  assert.ok(longest + 110 < 260, 'Longest recovery file would need ' + (longest + 110) + ' characters');
  const code = (await fs.readFile(join(backup, 'RECOVERY.txt'), 'utf8')).match(/[0-9a-f]{12}/)[0];
  await fs.cp(join(backup, hidden), exchange(b), { recursive: true });
  const restored = await open(b, { asyncJoin: code });
  t.after(() => restored.close());
  assert.equal(get(restored).title, '恢复测试');
  await changeTitle(restored, '继续编辑', 'edit-again');
  assert.equal(get(restored).title, '继续编辑');
});
