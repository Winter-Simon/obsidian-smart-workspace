import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

test('habit check-ins survive an interrupted write and restore from a closed backup', async t => {
  const root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'sws-habit-recovery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bundle = join(root, 'habits.cjs');
  const compiled = await build({
    stdin: { contents: "export { HabitStore } from './src/habits/store'; export { HabitFilePersistence } from './src/habits/file-persistence';", resolveDir: process.cwd() },
    outfile: bundle, bundle: true, platform: 'node', format: 'cjs', write: false,
  });
  await fs.writeFile(bundle, compiled.outputFiles[0].contents);
  const { HabitStore, HabitFilePersistence } = (await import(pathToFileURL(bundle))).default;
  const today = '2026-12-08';
  const openStore = () => new HabitStore(new HabitFilePersistence(root), () => today);
  const store = openStore();
  const id = await store.create({ name: 'Walk', icon: 'footprints', start: today, goal: { kind: 'boolean' }, rule: { kind: 'daily' } });
  await store.setValue(id, today, 1);
  const expected = await store.read();
  assert.equal(expected.records[0].value, 1);
  const dir = join(root, '.smart-workspace', 'habits');
  const file = join(dir, 'habits.json');
  const lock = join(dir, 'write.lock');
  const backup = join(root, 'backup.json');
  await fs.copyFile(file, backup);

  await fs.writeFile(lock, '', { flag: 'wx' });
  await fs.writeFile(join(dir, 'pending-interrupted.json'), '{');
  const reopened = openStore();
  assert.deepEqual(await reopened.read(), expected);
  await assert.rejects(reopened.setValue(id, today, null), /写入正被占用/);
  assert.deepEqual(await fs.readFile(file), await fs.readFile(backup));
  await fs.access(lock);

  // Only the fixture owns this lock. A live vault must establish that no writer remains.
  await fs.unlink(lock);
  await fs.writeFile(file, '{');
  await assert.rejects(openStore().read(), SyntaxError);
  await fs.copyFile(backup, file);
  assert.deepEqual(await openStore().read(), expected);
  await openStore().setValue(id, today, null);
  assert.equal((await openStore().read()).revision, expected.revision + 1);
});
