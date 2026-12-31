import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { api, from, pair, open, transfer, transport } from './support/portable.mjs';

const base = {
  date: from,
  schemaVersion: 2,
  closeSnapshot: { version: 1, completed: 3 },
  closeCorrections: [{ correctedAt: '2026-12-28' }],
  note: '',
};
const path = api.DAILY + '/' + from + '.json';
const file = (id) => api.DAILY + '/changes/' + from + '/' + id + '.json';
const view = async (env) => api.readDailyJournal(env.adapter, from, JSON.parse(await env.adapter.read(path)));
const windows = { skip: process.platform !== 'win32' };
test('a stale daily edit cannot publish an unreadable day after a handoff, independent fields still merge', windows, async (t) => {
  const { a, b } = await pair(t);
  const one = await open(a, { create: true });
  const initial = { ...base, diaryPath: 'Notes/first.md' };
  await api.appendDailyJournal(one.adapter, base, initial, []);
  const read = (env) => api.readDailyJournal(env.adapter, from, null);
  const draft = await read(one);
  await transfer(a, b);
  const two = await open(b);
  const incoming = { ...initial, diaryPath: 'Notes/second.md' };
  await api.appendDailyJournal(two.adapter, draft.state, incoming, draft.heads);
  await transfer(b, a);
  a.activate();
  await one.receive(() => true);
  // The previous draft passed its UI check before the accepted version changed.
  const tip = one.workspace.revision;
  await assert.rejects(
    api.appendDailyJournal(one.adapter, draft.state, { ...initial, diaryPath: 'Notes/stale.md' }, draft.heads),
    { name: 'DailySyncConflictError', field: from + '/diaryPath' }
  );
  assert.equal(one.workspace.revision, tip);
  assert.equal(one.workspace.disk.isCurrent(), true);
  assert.deepEqual((await read(one)).state, incoming);
  await api.appendDailyJournal(one.adapter, draft.state, { ...initial, note: 'independent' }, draft.heads);
  const merged = { ...incoming, note: 'independent' };
  assert.deepEqual((await read(one)).state, merged);
  await one.close();
  const cold = await open(a);
  assert.deepEqual((await read(cold)).state, merged);
  await transfer(a, b);
  b.activate();
  await two.receive(() => true);
  assert.deepEqual((await read(two)).state, merged);
  await two.close();
  a.activate();
  await cold.close();
});

async function old(v) {
  const files = new Map([
    [api.SETTINGS, api.portableSettings({})],
    [path, JSON.stringify(base)],
  ]);
  let before = base,
    parents = [];
  for (let i = 0; i < 50; i++) {
    const id = 'daily-change-' + String(i).padStart(4, '0');
    const after = { ...before, note: '字'.repeat(750) + i };
    files.set(file(id), JSON.stringify({ schemaVersion: 1, id, device: 'QA', parents, before, after }));
    before = after;
    parents = parents.concat(id);
  }
  const image = api.createNamed([], files, null);
  await fs.mkdir(join(transport(v), 'history'), { recursive: true });
  for (const [i, p] of image.manifest.parts.entries()) await fs.writeFile(join(transport(v), p.path), image.parts[i]);
  await fs.writeFile(join(transport(v), 'manifest.json'), api.seal(image.manifest));
  return before;
}
test(
  'daily cuts preserve close and correction records, bound parents, and survive alternating devices',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const before = await old(a);
    const one = await open(a);
    await transfer(a, b);
    const two = await open(b);
    a.activate();
    const first = await view(one);
    assert.deepEqual(first.state, before);
    let next = first;
    for (let i = 1; i <= 6; i++) {
      const edit = { ...next.state, note: '改'.repeat(14000) + i };
      await api.appendDailyJournal(one.adapter, next.state, edit, next.heads);
      next = await view(one);
      assert.deepEqual(next.state, edit);
      assert.ok(next.heads.length <= 3);
    }
    await assert.rejects(
      api.appendDailyJournal(one.adapter, first.state, { ...first.state, note: 'stale' }, first.heads)
    );
    assert.deepEqual((await view(one)).state, next.state);
    await transfer(a, b);
    b.activate();
    await two.receive(() => true);
    assert.deepEqual(await view(two), next);
    const last = { ...next.state, note: 'new edit' };
    await api.appendDailyJournal(two.adapter, next.state, last, next.heads);
    await two.close();
    await transfer(b, a);
    a.activate();
    await one.receive(() => true);
    assert.deepEqual((await view(one)).state, last);
    await one.close();
    const cold = await open(a);
    assert.deepEqual((await view(cold)).state, last);
    await cold.close();
  }
);

const author = '62b45f9d-6bc1-4350-95a6-1ceec067a877';
const journal = (id, before, after, parents = []) => ({
  path: file(id),
  content: JSON.stringify({
    schemaVersion: 1,
    id,
    device: 'QA',
    parents,
    before,
    after,
  }),
});
function compact() {
  const image = api.createNamed(
    [],
    new Map([
      [api.SETTINGS, api.portableSettings({})],
      [path, JSON.stringify(base)],
    ]),
    null
  );
  return api.updateNamed(image, journal('daily-change-0001', base, { ...base, note: '字'.repeat(50000) }), {
    writer: author,
  }).next;
}
test('a folded date cannot silently drop earlier corrections or a confirmed close', () => {
  const first = compact();
  const state = first.state;
  const before = JSON.parse(state.files.get(path));
  const parents = [...state.files.keys()]
    .filter((k) => k.startsWith(api.DAILY + '/changes/'))
    .map((k) => k.split('/').at(-1).slice(0, -5));
  for (const after of [
    { ...before, closeCorrections: [] },
    { ...before, closeSnapshot: null },
  ]) {
    const edit = journal('daily-change-0002', before, after, parents);
    assert.throws(() => {
      const next = api.updateNamed(first, edit, { writer: author }).next;
      api.checkLineage(next.state, state);
    });
  }
  const corrected = {
    ...before,
    closeSnapshot: { ...before.closeSnapshot, completed: 4 },
    closeCorrections: [
      ...before.closeCorrections,
      { correctedAt: '2026-12-29', previousSnapshot: before.closeSnapshot },
    ],
  };
  const ok = api.updateNamed(first, journal('daily-change-0003', before, corrected, parents), {
    writer: author,
  }).next;
  api.checkLineage(ok.state, state);
  assert.deepEqual(JSON.parse(ok.state.files.get(path)), corrected);
});
test('folding refuses loss of a previously unjournaled day, even if extra changes arrive', () => {
  const first = compact();
  const prior = api.createNamed([], new Map([[path, JSON.stringify(base)]]), null).state;
  const header = JSON.parse(first.state.dailyBase);
  header.days[0].state.closeCorrections = [];
  const bad = {
    ...first.state,
    id: prior.id,
    revisions: new Set([prior.tip]),
    dailyBase: JSON.stringify(header),
  };
  assert.throws(() => api.checkLineage(bad, prior), { code: 'fork' });
});
test('a large first change to a journal-only date stays whole and the next change can fold', windows, async (t) => {
  const { a } = await pair(t);
  const env = await open(a, { create: true });
  const next = { ...base, note: '很长的记录'.repeat(16000) };
  await api.appendDailyJournal(env.adapter, base, next, []);
  const first = await api.readDailyJournal(env.adapter, from, null);
  assert.deepEqual(first.state, next);
  const last = { ...next, note: '改' };
  await api.appendDailyJournal(env.adapter, next, last, first.heads);
  assert.deepEqual((await view(env)).state, last);
  await env.close();
  const cold = await open(a);
  assert.deepEqual((await view(cold)).state, last);
  await cold.close();
});

test('daily journal capacity counts the exact encoded row including escaped legacy JSON', () => {
  const first = compact();
  const day = JSON.parse(first.state.files.get(path));
  const parents = [...first.state.files.keys()]
    .filter((k) => k.startsWith(api.DAILY + '/changes/'))
    .map((k) => k.split('/').at(-1).slice(0, -5));
  // Use a compact new day with nonstandard whitespace. The entry retains its
  // original spelling, so JSONL escaping more than doubles this row's size.
  const another = '2026-12-29',
    id = 'daily-change-5678';
  const before = { ...base, date: another },
    after = { ...before, note: '"'.repeat(41000) };
  const edit = {
    path: api.DAILY + '/changes/' + another + '/' + id + '.json',
    content:
      '  ' +
      JSON.stringify({
        schemaVersion: 1,
        id,
        device: 'A',
        parents: [],
        before,
        after,
      }) +
      '  ',
  };
  assert.ok(parents.length && day.note.length);
  const changed = api.updateNamed(first, edit, { writer: author }).next;
  const saved = api.readProjection(api.readStoredManifest(api.seal(changed.manifest)), changed.parts);
  assert.equal(JSON.parse(saved.files.get(api.DAILY + '/' + another + '.json')).note, after.note);
  assert.equal(
    changed.manifest.parts.some((p) => p.path.startsWith('history/daily-')),
    false
  );
});

test('a cold read rejects a daily suffix detached from the folded date or missing confirmed history', () => {
  const first = compact();
  const anchor = [...first.state.files.keys()]
    .find((k) => k.startsWith(api.DAILY + '/changes/'))
    .split('/')
    .at(-1)
    .slice(0, -5);
  const changes = [
    journal('later-change-001', base, { ...base, note: 'stale' }, []),
    journal('later-change-002', base, { ...base, closeSnapshot: null }, [anchor]),
    journal('later-change-003', base, { ...base, closeCorrections: [] }, [anchor]),
    journal('later-change-004', base, { ...base, note: 'missing parent' }, [anchor, 'not-present-12345']),
    journal('later-change-005', base, { ...base, note: 'duplicate parent' }, [anchor, anchor]),
    { path, content: JSON.stringify({ ...base, closeCorrections: [] }) },
  ];
  for (const edit of changes) {
    // Construct a correctly framed and checksummed but semantically invalid
    // remote journal without going through the local writer's admission.
    const next = api.updateNamed(first, edit).next;
    const m = api.readStoredManifest(api.seal(next.manifest));
    assert.throws(() => api.readProjection(m, next.parts), edit.path);
  }
});

test(
  'a short daily suffix rechecks edited dates without replaying years of identical focus data',
  windows,
  async (t) => {
    const { focus } = await import('./support/portable.mjs');
    const { a, b } = await pair(t);
    const one = await open(a, { create: true });
    await new api.FocusStore(one.adapter).archive(focus);
    const large = { ...base, note: '文'.repeat(50000) };
    await api.appendDailyJournal(one.adapter, base, large, []);
    const first = await api.readDailyJournal(one.adapter, from, null);
    await api.appendDailyJournal(one.adapter, large, base, first.heads);
    await transfer(a, b);
    const two = await open(b);
    const focusReplay = t.mock.method(api.FocusStore.prototype, 'history');
    a.activate();
    let prev = await view(one);
    for (let i = 1; i <= 3; i++) {
      const next = { ...base, note: 'change-' + i };
      await api.appendDailyJournal(one.adapter, prev.state, next, prev.heads);
      prev = await view(one);
    }
    await transfer(a, b);
    b.activate();
    await two.receive(() => true);
    assert.deepEqual(await view(two), prev);
    assert.equal(focusReplay.mock.callCount(), 0);
    // A well-formed appended line can still fail domain validation. It must
    // not inherit a successful verdict from previously verified documents.
    const before = two.workspace.revision;
    const image = api.inspectDirectory(b.options.vaultRoot).image;
    const action = journal('daily-malformed-1234', prev.state, { ...prev.state, note: 'bad' }, prev.heads);
    action.content = JSON.stringify({ ...JSON.parse(action.content), device: 123 });
    const broken = api.updateNamed(image, action, { writer: author }).next;
    for (const [i, p] of broken.manifest.parts.entries())
      await fs.writeFile(join(transport(b), p.path), broken.parts[i]);
    await fs.writeFile(join(transport(b), 'manifest.json'), api.seal(broken.manifest));
    await assert.rejects(
      two.receive(() => true),
      { code: 'invalid' }
    );
    assert.equal(two.workspace.revision, before);
    await assert.rejects(open(b), { code: 'invalid' });
    focusReplay.mock.restore();
    await two.close();
    a.activate();
    await one.close();
  }
);

test('adding a large legacy day after a cut cannot rotate a checkpoint header into a history file', () => {
  const before = compact();
  const extra = { ...base, date: '2026-12-29', note: '字'.repeat(50000) };
  const file = api.DAILY + '/' + extra.date + '.json';
  const { next } = api.updateNamed(before, { path: file, content: JSON.stringify(extra) }, { writer: author });
  assert.equal(
    next.manifest.parts.some((p) => p.path.startsWith('history/daily-')),
    false
  );
  const after = api.readProjection(api.readStoredManifest(api.seal(next.manifest)), next.parts);
  api.checkLineage(after, before.state);
  assert.deepEqual(JSON.parse(after.files.get(file)), extra);
  assert.equal(after.files.get(path), before.state.files.get(path));
});
