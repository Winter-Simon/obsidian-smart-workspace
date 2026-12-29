import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join, dirname } from 'node:path';
import {
  api,
  pair,
  open,
  create,
  transfer,
  transport,
  tree,
  habit,
  focus,
  writing,
  ids,
} from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const read = (v, name) => fs.readFile(join(transport(v), name), 'utf8');
const json = async (v, name) => JSON.parse(await read(v, name));
async function rows(v, name) {
  const raw = await read(v, name);
  assert.equal(raw.endsWith('\n'), true);
  return raw
    .slice(0, -1)
    .split('\n')
    .map((line) => JSON.parse(line));
}

test(
  'a fresh workspace stores complete, independently readable business records and reopens on a clean peer',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const one = await open(a, { create: true });
    await create(one, 'chapter1');
    await one.workspace.habits.compareAndWrite(0, habit);
    await one.workspace.writing.write(JSON.stringify(writing));
    await new api.FocusStore(one.adapter).archive(focus);
    await one.close();
    const files = Object.keys(await tree(transport(a)));
    assert.ok(
      files.every((name) => /\.jsonl?$/.test(name)),
      files.join(',')
    );
    assert.equal((await json(a, 'manifest.json')).format, 2);
    assert.deepEqual((await json(a, 'habits.json')).records, habit.records);
    assert.deepEqual(await json(a, 'writing.json'), writing);
    assert.ok((await json(a, 'settings.json')).paths);
    assert.equal((await rows(a, 'todos.jsonl'))[0].after.title, 'Task chapter1');
    assert.ok((await rows(a, 'focus.jsonl')).some((r) => r.value?.session?.effectiveFocusSeconds === 300));
    const before = await tree(transport(a));
    await transfer(a, b);
    const other = await open(b);
    assert.deepEqual(ids(other), ['chapter1']);
    assert.equal((await new api.FocusStore(other.adapter).history())[0].subject, focus.subject);
    await create(other, 'chapter2');
    await other.close();
    const after = await tree(transport(b));
    assert.deepEqual(
      Object.keys(after)
        .filter((k) => before[k] !== after[k])
        .sort(),
      ['manifest.json', 'todos.jsonl']
    );
    await transfer(b, a);
    const returned = await open(a);
    assert.deepEqual(ids(returned), ['chapter1', 'chapter2']);
    await returned.close();
  }
);

test('a line boundary closes history without splitting unicode or rewriting sealed files', windows, async (t) => {
  const { a, b } = await pair(t);
  const x = await open(a, { create: true });
  const edit = (i) =>
    x.runtime.submit({
      commandId: 'edit' + i,
      expectedHeads: x.runtime.revision('t'),
      request: { kind: 'patch', todoId: 't', patch: { description: '书📖'.repeat(360) + i } },
    });
  await create(x, 't');
  for (let i = 0; i < 34; i++) await edit(i);
  const files = await fs.readdir(join(transport(a), 'history'));
  assert.ok(files.some((name) => name.startsWith('todos-')));
  const old = await tree(join(transport(a), 'history'));
  await edit(34);
  await x.close();
  const now = await tree(join(transport(a), 'history'));
  for (const [name, data] of Object.entries(old)) assert.equal(now[name], data);
  const sealed = Object.keys(now)
    .filter((name) => name.startsWith('todos-'))
    .map((name) => 'history/' + name);
  const all = await Promise.all([...sealed, 'todos.jsonl'].map((name) => rows(a, name)));
  assert.equal(all.flat().length, 36);
  await transfer(a, b);
  const y = await open(b);
  assert.equal(y.runtime.query.get('t').description, '书📖'.repeat(360) + 34);
  await y.close();
});

test(
  'v1 data from the original hidden root keeps its identity and can still be recovered after conversion',
  windows,
  async (t) => {
    const { a, b } = await pair(t);
    const first = await open(a, { create: true });
    await create(first, 'old');
    const commands = await first.runtime.query.store.log.readAll();
    const files = new Map(Array.from(first.workspace.paths(), (p) => [p, first.workspace.get(p)]));
    const old = api.firstVersion(commands, files, null);
    await first.close();
    await fs.mkdir(transport(b));
    for (const [i, buf] of old.parts.entries()) await fs.writeFile(join(transport(b), api.partName(i)), buf);
    await fs.writeFile(join(transport(b), 'manifest.json'), api.seal(old.manifest));
    const original = await tree(transport(b));
    const current = await open(b);
    assert.equal(current.workspace.id, old.manifest.id);
    assert.deepEqual(ids(current), ['old']);
    assert.equal((await json(b, 'manifest.json')).format, 2);
    assert.deepEqual(
      await tree(join(current.workspace.disk.localRoot, 'previous-v1', '.smart-workspace')),
      original
    );
    await create(current, 'after');
    await current.close();
    const again = await open(b);
    assert.deepEqual(ids(again), ['old', 'after']);
    await again.close();
  }
);
