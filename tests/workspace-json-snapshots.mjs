import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { api, pair, open, transfer, transport, tree, habit, writing } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const date = (i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
const habits = {
  ...habit,
  records: Array.from({ length: 5900 }, (_, i) => ({ habitId: 'h1', date: date(i), value: 9 })),
};
const counts = {
  ...writing,
  files: Array.from({ length: 3900 }, (_, i) => ({
    path: '长程试验/笔记 🖊 ' + i + '.md',
    removed: false,
    days: { [date(i)]: [i, 7] },
  })),
};

function dataFiles(image, name) {
  return image.manifest.parts
    .map((p, i) => ({ ...p, data: image.parts[i] }))
    .filter((p) => p.path === name + '.json' || p.path.startsWith('history/' + name + '-'));
}
const baseFiles = () => new Map([[api.SETTINGS, api.portableSettings({})]]);
const project = (image) => api.readProjection(image.manifest, image.parts);
const diff = (a, b) =>
  Object.keys(b)
    .filter((k) => a[k] !== b[k])
    .sort();

for (const [name, logical, field, source] of [
  ['habits', api.HABITS, 'records', habits],
  ['writing', api.WRITING, 'files', counts],
]) {
  test('large ' + name + ' snapshots use JSON arrays of complete rows with stable historical boundaries', () => {
    const docs = baseFiles();
    const raw = JSON.stringify(source);
    docs.set(logical, raw);
    const image = api.createNamed([], docs, null);
    const chunks = dataFiles(image, name);
    assert.ok(chunks.length >= 3);
    for (const part of chunks) {
      assert.ok(part.bytes <= api.JOURNAL_BYTES);
      const data = JSON.parse(part.data);
      if (part.path.startsWith('history/'))
        assert(Array.isArray(data) && data[0][name === 'habits' ? 'habitId' : 'path']);
      else assert.ok(Array.isArray(data[field]));
    }
    assert.equal(project(image).files.get(logical), raw);
    const edited = structuredClone(source);
    if (name === 'writing') edited.files[1].path = '另一个目录/第 2 篇.md';
    else {
      edited.revision++;
      edited.records.splice(1, 1);
    }
    const { next, changed } = api.updateNamed(image, { path: logical, content: JSON.stringify(edited) });
    assert.equal(project(next).files.get(logical), JSON.stringify(edited));
    assert.deepEqual(
      changed.map((i) => next.manifest.parts[i].path).sort(),
      ['history/' + name + '-1.json', ...(name === 'habits' ? ['habits.json'] : [])].sort()
    );
    assert.ok(changed.reduce((n, i) => n + next.parts[i].length, 0) < api.JOURNAL_BYTES * 1.6);
    const bad = structuredClone(image.manifest);
    bad.parts.find((p) => p.path === 'history/' + name + '-1.json').path = 'history/' + name + '-999.json';
    assert.throws(() => api.readProjection(bad, image.parts), { code: 'invalid' });
  });
}

test(
  'large counts and check-ins survive historical edits, append, removal and two-way delivery without rewriting the whole collection',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const x = await open(a, { create: true });
    await x.workspace.habits.compareAndWrite(0, habits);
    await x.workspace.writing.write(JSON.stringify(counts));
    await x.close();
    const before = await tree(transport(a));
    await transfer(a, b);
    const y = await open(b);
    assert.deepEqual(await y.workspace.habits.read(), habits);
    assert.deepEqual(JSON.parse(y.workspace.get(api.WRITING)), counts);
    const updated = structuredClone(habits);
    updated.revision++;
    updated.records.at(-1).value = 11;
    await y.workspace.habits.compareAndWrite(1, updated);
    const a1 = await tree(transport(b));
    assert.deepEqual(diff(before, a1), ['habits.json', 'manifest.json']);
    const data = structuredClone(counts);
    data.files.push({ path: '最新.md', removed: false, days: { [date(4100)]: [7, 0] } });
    await y.workspace.writing.write(JSON.stringify(data));
    const a2 = await tree(transport(b));
    assert.deepEqual(diff(a1, a2), ['manifest.json', 'writing.json']);
    await y.close();
    await transfer(b, a);
    const back = await open(a);
    assert.deepEqual(await back.workspace.habits.read(), updated);
    assert.deepEqual(JSON.parse(back.workspace.get(api.WRITING)), data);
    const change = { ...updated, revision: 3, records: updated.records.slice(-4) };
    await back.workspace.habits.compareAndWrite(2, change);
    await back.close();
    await transfer(a, b);
    const small = await open(b);
    assert.deepEqual(await small.workspace.habits.read(), change);
    assert.deepEqual(await tree(small.workspace.exportVerified()), await tree(transport(b)));
    await small.close();
    const first = join(transport(b), 'history', 'writing-1.json');
    await fs.appendFile(first, ' ');
    await assert.rejects(open(b), { code: 'incomplete' });
  }
);

test('unusual legacy JSON spacing and one oversized note keep their original bytes', () => {
  const files = baseFiles();
  files.set(api.WRITING, JSON.stringify(counts, null, 2) + '\r\n');
  const legacy = api.createNamed([], files, null);
  assert.equal(project(legacy).files.get(api.WRITING), files.get(api.WRITING));
  const huge = JSON.stringify({
    ...writing,
    files: [{ ...writing.files[0], path: '甲'.repeat(60000) + '.md' }],
  });
  const next = api.updateNamed(legacy, { path: api.WRITING, content: huge }).next;
  assert.equal(project(next).files.get(api.WRITING), huge);
  assert.deepEqual(
    dataFiles(next, 'writing').map((p) => p.path),
    ['writing.json']
  );
});

test('replacing or restoring check-ins reuses empty pages instead of accumulating files', () => {
  const docs = baseFiles();
  docs.set(api.HABITS, JSON.stringify(habits));
  let image = api.createNamed([], docs, null);
  const names = dataFiles(image, 'habits').map((p) => p.path);
  for (let i = 0; i < 8; i++) {
    for (const records of [[], habits.records]) {
      const raw = JSON.stringify({ ...habits, revision: i * 2 + (records.length ? 3 : 2), records });
      const { next, changed } = api.updateNamed(image, { path: api.HABITS, content: raw });
      assert.equal(new Set(changed).size, changed.length);
      assert.deepEqual(
        dataFiles(next, 'habits').map((p) => p.path),
        names
      );
      assert.equal(project(next).files.get(api.HABITS), raw);
      image = next;
    }
  }
});
