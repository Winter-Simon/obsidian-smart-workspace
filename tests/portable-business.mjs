import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { api, pair, open, create, ids, transfer, transport, tree, legacyTree, legacy, focus, from } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };

test(
  'upgrade preserves inherited project and template paths without copying host preferences or credentials',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    await legacy(a, 'journal-v1');
    const resources = [{ id: 'study123', kind: 'site', name: 'Learning', identities: ['example.test'] }];
    const previous = {
      settings: {
        projectFolder: '书库/项目',
        diaryTemplatePath: '旧模板.md',
        projectCoverImageFolder: '图书/封面',
        smartFocusBrowserKey: 'SECRET-HOST',
        smartFocusCatalog: { resources, templates: [] },
        globalFocusShortcut: 'CTRL+Z',
      },
    };
    await write(a, '.obsidian/plugins/smart-workspace/data.json', previous);
    const first = await open(a, { pluginData: { activeWorkspaceAppearance: { diaryTemplatePath: '模板/日记.md' } } });
    assert.equal(first.pluginData.activeWorkspaceAppearance.projectFolder, '书库/项目');
    assert.equal(first.pluginData.activeWorkspaceAppearance.diaryTemplatePath, '模板/日记.md');
    await first.close();
    assert.doesNotMatch(await shared(a), /SECRET-HOST|CTRL\+Z/);
    await transfer(a, b);
    await write(b, '.obsidian/plugins/smart-workspace/data.json', {
      settings: { projectFolder: 'other', smartFocusBrowserKey: 'EXTERNAL' },
    });
    const second = await open(b);
    const appearance = second.pluginData.activeWorkspaceAppearance;
    assert.equal(appearance.projectFolder, '书库/项目');
    assert.equal(appearance.projectCoverImageFolder, '图书/封面');
    assert.equal(appearance.diaryTemplatePath, '模板/日记.md');
    const local = await api.readDeviceSettings(second.adapter);
    assert.deepEqual(local.settings.smartFocusCatalog.resources, resources);
    assert.doesNotMatch(JSON.stringify([local, second.pluginData]), /SECRET-HOST|EXTERNAL|CTRL\+Z/);
    await second.close();
  }
);
const shared = async (vault) =>
  Object.values(await tree(transport(vault)))
    .map((b) => Buffer.from(b, 'base64').toString())
    .join('');
const write = async (v, path, data) => {
  await fs.mkdir(join(v.local(path), '..'), { recursive: true });
  await fs.writeFile(v.local(path), typeof data === 'string' ? data : JSON.stringify(data));
};

test(
  'daily series produce one stable project task per day through two returns and repeated delivery',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const first = await open(a, { create: true, recurrenceToday: () => from });
    await create(first, 'daily');
    await first.runtime.saveRecurrence('daily', { kind: 'daily' }, first.runtime.recurrenceInfo('daily').revision);
    await first.runtime.materializeTodayRecurrences();
    const series = first.runtime.recurrenceInfo('daily').seriesId;
    assert.ok(series);
    await first.close();
    const occurred = new Map();
    for (const [sender, receiver, day] of [
      [a, b, '2026-12-29'],
      [b, a, '2026-12-29'],
      [a, b, '2026-12-30'],
      [b, a, '2026-12-30'],
    ]) {
      await transfer(sender, receiver);
      await transfer(sender, receiver);
      const next = await open(receiver, { recurrenceToday: () => day });
      const prior = next.workspace.revision;
      await Promise.all([next.runtime.materializeTodayRecurrences(), next.runtime.materializeTodayRecurrences()]);
      const rows = next.runtime.query.read({ date: day }).filter((item) => item.occurrence?.seriesId === series);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].projectId, 'P');
      if (occurred.has(day)) {
        assert.equal(rows[0].todoId, occurred.get(day));
        assert.equal(next.workspace.revision, prior);
      }
      occurred.set(day, rows[0].todoId);
      assert.deepEqual(new Set(ids(next)), new Set(['daily', ...occurred.values()]));
      await next.close();
    }
    assert.equal(new Set(occurred.values()).size, 2);
  }
);

test(
  'legacy project sidecar, task archive, links and completion flags survive upgrade and revision journals in both directions',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    await legacy(a, 'journal-v1');
    const source = api.buildProjectMigrationSnapshot('# Reading\n\n- [ ] exercise\n', 'Projects/Book.md', {
      projectId: 'P',
      migrationDate: from,
      frontmatter: { 项目ID: 'P', 项目类型: 'Reading' },
    });
    source.sidecar.migration.status = 'complete';
    source.sidecar.weights = { todos: 0.8, metrics: 0.2 };
    source.sidecar.progressPlan = {
      version: 2,
      members: [
        { kind: 'todo', todoId: 'a', includeInProgress: true, weight: 8, requiredForCompletion: false },
        { kind: 'metric', metricId: 'pages', weight: 0, includeInProgress: false, requiredForCompletion: true },
      ],
    };
    await write(a, source.sidecarPath, source.sidecar);
    await write(a, source.taskPath, source.todoContent);
    const originals = await legacyTree(a);
    const asApp = (env) => ({ vault: { adapter: env.adapter, getAbstractFileByPath: () => null }, metadataCache: {} });
    const first = await open(a);
    api.enableLegacyDailyTodoFence(first.adapter);
    const item = await api.readProjectSidecar(asApp(first), 'P');
    assert.deepEqual(item.progressPlan, source.sidecar.progressPlan);
    assert.deepEqual(item.weights, source.sidecar.weights);
    assert.equal(await api.readProjectTaskContent(asApp(first), item.taskPath), source.todoContent);
    const missing = api.missingSources(
      asApp(first),
      { projects: [] },
      first.workspace,
      first.runtime.query.store.referencedProjectIds()
    );
    for (const absent of ['P', 'Projects/Book.md', 'Notes/A.md']) assert.ok(missing.includes(absent));
    await api.updateProjectSidecar(asApp(first), 'P', (value) => {
      value.weights = { todos: 0.35, metrics: 0.65 };
    });
    await first.close();
    await transfer(a, b);
    const second = await open(b);
    api.enableLegacyDailyTodoFence(second.adapter);
    const received = await api.readProjectSidecar(asApp(second), 'P');
    assert.deepEqual(received.weights, { todos: 0.35, metrics: 0.65 });
    assert.deepEqual(received.progressPlan, source.sidecar.progressPlan);
    await api.updateProjectSidecar(asApp(second), 'P', (value) => {
      value.progressPlan.members[0].requiredForCompletion = true;
    });
    await second.close();
    await transfer(b, a);
    const last = await open(a);
    const saved = await api.readProjectSidecar(asApp(last), 'P');
    assert.equal(saved.progressPlan.members[0].requiredForCompletion, true);
    assert.deepEqual(saved.progressPlan.members[1], source.sidecar.progressPlan.members[1]);
    assert.deepEqual(saved.weights, received.weights);
    assert.equal(await api.readProjectTaskContent(asApp(last), item.taskPath), source.todoContent);
    await last.close();
    assert.deepEqual(await legacyTree(a), originals);
  }
);

test('a receiving vault uses its own config folder for diary paths and verified history', windows, async (t) => {
  const { a, b } = await pair(t);
  await legacy(a, 'journal-v1');
  await write(a, '.obsidian/daily-notes.json', { folder: '日记', format: 'YYYY-MM-DD' });
  const first = await open(a);
  await first.close();
  await transfer(a, b);
  const configDir = '.第二台电脑';
  const pluginFolder = join(configDir, 'plugins', b.options.pluginId);
  await fs.mkdir(b.local(pluginFolder), { recursive: true });
  await write(b, '.obsidian/daily-notes.json', { folder: 'unrelated' });
  const incoming = await open(b, { configDir });
  assert.deepEqual(ids(incoming), ['a']);
  assert.equal((await api.readObsidianDiaryConfig(incoming.adapter, configDir)).folder, '日记');
  assert.equal(await b.adapter.exists(configDir + '/daily-notes.json'), false);
  assert.equal((await api.readObsidianDiaryConfig(b.adapter, '.obsidian')).folder, 'unrelated');
  await incoming.close();
  const history = await api.portableHistory(b.options.vaultRoot, b.adapter, pluginFolder, configDir);
  assert.equal(history.focus.status, 'fulfilled');
  assert.equal(history.habits.status, 'fulfilled');
  assert.equal(api.lastVerified(b.options.vaultRoot), undefined);
  assert.deepEqual(await fs.readdir(b.plugin), []);
  const reopened = await open(b, { configDir });
  assert.deepEqual(ids(reopened), ['a']);
  await reopened.close();
});

test(
  'relative diary fallback and focus projection metadata outlive legacy settings, without a second diary',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    await legacy(a, 'journal-v1');
    const file = '日记/2026-12-27.md',
      before = '# 原文\n敏感正文从不进入机器数据\n',
      after = before + '阅读 5 分钟\n';
    const path = '.smart-workspace/focus/journal/session001.json';
    const snapshot = {
      schemaVersion: 1,
      end: { filePath: file, renderedLine: '阅读 5 分钟', writtenAt: focus.startedAt },
    };
    await write(a, '自定义/' + from + '.md', '完整输入仅留在原文');
    await write(a, file, before);
    await write(a, path, snapshot);
    await write(a, '.smart-workspace/focus/journal/legacy-backups/old.json', { before, after });
    await write(a, '.obsidian/daily-notes.json', {
      folder: '日记',
      format: 'YYYY-MM-DD',
      template: '模板/日记',
      unrelated: 'SECRET',
    });
    const files = await legacyTree(a);
    const first = await open(a, { pluginData: { activeWorkspaceAppearance: { diaryLocation: 'obsidian' } } });
    const pending = JSON.stringify(
      { ...snapshot, end: { ...snapshot.end, pending: { before, after, create: false } } },
      null,
      2
    );
    await first.adapter.write(path, pending);
    assert.equal(await first.adapter.read(path), pending);
    assert.doesNotMatch(await shared(a), /敏感正文|SECRET|完整输入仅留在原文/);
    assert.deepEqual(await legacyTree(a), files);
    await first.close();
    await transfer(a, b);
    const second = await open(b);
    assert.deepEqual(await api.readObsidianDiaryConfig(second.adapter, '.obsidian'), {
      folder: '日记',
      format: 'YYYY-MM-DD',
      template: '模板/日记',
    });
    assert.equal(await b.adapter.exists('.obsidian/daily-notes.json'), false);
    await assert.rejects(second.adapter.read(path));
    await write(b, file, after);
    assert.equal(await second.adapter.read(path), pending);
    await second.adapter.write(path, JSON.stringify(snapshot, null, 2));
    await second.close();
    await transfer(b, a);
    const last = await open(a);
    assert.deepEqual(JSON.parse(await last.adapter.read(path)), snapshot);
    assert.deepEqual(await legacyTree(a), files);
    assert.doesNotMatch(await shared(a), /敏感正文|SECRET/);
    await last.close();
  }
);

test('device-only data and timers do not cross profiles; catalog and recipient receipts do', windows, async (t) => {
  const { a, b } = await pair(t);
  const when = '2026-12-28 11:00';
  const email = 'demo@example.test';
  const key = api.deliveryKey('a', when, email);
  const reminders = api.emptyReminderData();
  reminders.deliveries[key] = {
    key,
    todoId: 'a',
    reminderAt: when,
    version: when,
    recipient: email,
    state: 'sent',
    attemptedAt: 42,
    sentAt: 45,
    attempts: 2,
  };
  reminders.overrides.a = { todoId: 'a', recipients: [email], systemEnabled: true };
  reminders.credential = { encryptedSecret: 'SECRET', fingerprint: 'test', updatedAt: 123 };
  reminders.settings.smtp.host = 'smtp.private.invalid';
  const first = await open(a, { create: true, pluginData: { sw020Reminders: reminders } });
  const resources = [{ id: 'study123', kind: 'site', name: 'Learning', identities: ['example.test'] }];
  await api.patchFocusHostDeviceSettings(first.adapter, {
    smartFocusBrowserKey: 'SECRET',
    globalFocusShortcut: 'CTRL+ALT+Z',
    smartFocusCatalog: { resources, templates: [] },
  });
  const local = new api.FocusStore(first.adapter);
  await local.saveActive({
    schemaVersion: 1,
    session: { ...focus, id: 'activeonly', status: 'active' },
    lastHeartbeatAt: 33,
  });
  assert.equal((await local.active()).session.id, 'activeonly');
  assert.equal((await api.readDeviceSettings(first.adapter)).settings.smartFocusBrowserKey, 'SECRET');
  assert.doesNotMatch(await shared(a), /SECRET|smtp.private|CTRL\+ALT|activeonly/);
  await first.close();
  await transfer(a, b);
  const second = await open(b, { pluginData: { sw020Reminders: reminders } });
  assert.equal(await new api.FocusStore(second.adapter).active(), null);
  const device = await api.readDeviceSettings(second.adapter);
  assert.equal(device.settings.smartFocusBrowserKey, undefined);
  assert.deepEqual(device.settings.smartFocusCatalog.resources, resources);
  const restored = api.normalizeReminderData(second.pluginData.sw020Reminders);
  assert.deepEqual(restored.deliveries[key], reminders.deliveries[key]);
  assert.deepEqual(restored.overrides.a, reminders.overrides.a);
  assert.equal(restored.settings.enabled, false);
  assert.doesNotMatch(JSON.stringify(restored), /SECRET|smtp.private/);
  await second.close();
});

test(
  'notifications use durable receipts once across repeats; a transfer racing the final send blocks notification',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const task = { todoId: 'a', title: '提醒', reminderAt: '2026-12-28 11:00', deleted: false, completed: false };
    let sent = 0;
    function service(env, hook) {
      return new api.TodoReminderService(
        {
          readTodos: () => [task],
          readTodo: () => task,
          now: () => new Date(2026, 11, 28, 11, 0, 3),
          assertAllowed: () => env.workspace.check(),
          persist: async (value) => {
            api.savePreferences(env.workspace, { ...env.pluginData, sw020Reminders: value });
            if (hook) await hook();
          },
          notifySystem: async () => {
            sent++;
            return { system: true };
          },
          send: async () => {
            throw Error('no outside mail transport');
          },
        },
        env.pluginData.sw020Reminders
      );
    }
    const first = await open(a, { create: true });
    const sender = service(first);
    await sender.tick();
    await sender.tick();
    await sender.stop();
    assert.equal(sent, 1);
    await first.close();
    await transfer(a, b);
    const received = await open(b);
    const second = service(received);
    const verified = await tree(transport(b));
    await second.tick();
    await second.stop();
    assert.equal(sent, 1);
    assert.deepEqual(await tree(transport(b)), verified);
    task.todoId = 'b';
    const raced = service(received, () => fs.writeFile(join(transport(b), 'conflict.json'), '{}'));
    await assert.rejects(raced.tick());
    assert.ok(received.workspace.disk.paused);
    assert.equal(sent, 1);
    await raced.stop();
    await received.close();
  }
);

test('a daily revision without a parent and a mismatched sidecar identity cannot be confirmed', windows, async (t) => {
  const { a, b } = await pair(t);
  const old = await open(a, { create: true });
  await create(old, 'a');
  await old.close();
  await transfer(a, b);
  const prior = await open(b);
  const confirmed = prior.workspace.revision;
  await prior.close();
  const original = api.inspectDirectory(a.options.vaultRoot).image;
  for (const [path, value] of [
    [
      '.smart-workspace/daily/changes/' + from + '/aaaaaaaaaaaaaaaa.json',
      {
        schemaVersion: 1,
        id: 'aaaaaaaaaaaaaaaa',
        device: 'a',
        parents: ['missing'],
        before: { date: from },
        after: { date: from, title: '测试' },
      },
    ],
    ['.smart-workspace/projects/P.json', { schemaVersion: 2, projectId: 'Q', bodyPath: 'Projects/Q.md' }],
    [
      '.smart-workspace/focus/sessions/2026-12/session001.json',
      { schemaVersion: 1, session: { ...focus, id: 'wrong-id' } },
    ],
  ]) {
    const { manifest, parts } = api.updateNamed(original, { path, content: JSON.stringify(value) }).next;
    for (const [i, data] of parts.entries()) await fs.writeFile(join(transport(b), manifest.parts[i].path), data);
    await fs.writeFile(join(transport(b), 'manifest.json'), api.seal(manifest));
    assert.equal(api.inspectDirectory(b.options.vaultRoot).image.manifest.tip, manifest.tip);
    const bad = await tree(transport(b));
    await assert.rejects(open(b), { code: 'invalid' });
    assert.deepEqual(await tree(transport(b)), bad);
    assert.equal(api.lastVerified(b.options.vaultRoot).manifest.tip, confirmed);
    for (const p of manifest.parts.slice(original.parts.length)) await fs.unlink(join(transport(b), p.path));
  }
});

test(
  'a focus correction cannot silently change the source ID or turn a closed session back into an active one',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const env = await open(a, { create: true });
    const store = new api.FocusStore(env.adapter);
    await store.archive(focus);
    await env.close();
    await transfer(a, b);
    const known = await open(b);
    const tip = known.workspace.revision;
    await known.close();
    const original = api.inspectDirectory(a.options.vaultRoot).image;
    const source = '.smart-workspace/focus/sessions/2026-12/session001.json';
    const before = JSON.parse(original.state.files.get(source));
    const id = 'test-machine-123456789';
    const file = api.machineJournalFolder(source) + '/' + id + '.json';
    for (const after of [
      { schemaVersion: 1, session: { ...focus, id: 'different' } },
      { schemaVersion: 1, session: { ...focus, status: 'active' } },
      { schemaVersion: 1, deleted: true, id: 'different' },
    ]) {
      const edit = { schemaVersion: 1, before, after, source, id, parents: [] };
      const { manifest, parts } = api.updateNamed(original, { path: file, content: JSON.stringify(edit) }).next;
      for (const [i, data] of parts.entries()) await fs.writeFile(join(transport(b), manifest.parts[i].path), data);
      await fs.writeFile(join(transport(b), 'manifest.json'), api.seal(manifest));
      assert.equal(api.inspectDirectory(b.options.vaultRoot).image.manifest.tip, manifest.tip);
      await assert.rejects(open(b), { code: 'invalid' });
      assert.equal(api.lastVerified(b.options.vaultRoot).manifest.tip, tip);
    }
  }
);
