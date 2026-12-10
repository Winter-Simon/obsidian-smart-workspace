import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

  // Terminate a separate writer at both sides of the atomic replace. Its finally block never runs.
  const worker = join(root, 'writer.cjs');
  await fs.writeFile(worker, `
    const [bundle, root, id, day, phase] = process.argv.slice(2);
    const fs = require('node:fs/promises');
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (phase === 'before') process.exit(73);
      await rename(from, to);
      process.exit(73);
    };
    const { HabitFilePersistence, HabitStore } = require(bundle);
    new HabitStore(new HabitFilePersistence(root), () => day).setValue(id, day, null)
      .catch(error => { console.error(error); process.exitCode = 1; });
  `);
  for (const phase of ['before', 'after']) {
    const child = spawnSync(process.execPath, [worker, bundle, root, id, today, phase], { encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 73, child.stderr);
    const reopened = openStore();
    const observed = await reopened.read();
    assert.deepEqual(observed, phase === 'before' ? expected : { ...expected, records: [], revision: expected.revision + 1 });
    await assert.rejects(reopened.setValue(id, today, null), /写入正被占用/);
    await fs.access(lock);
    // The child has exited and only this synthetic fixture owns the lock.
    await fs.unlink(lock);
    await fs.copyFile(backup, file);
  }
  await fs.writeFile(file, '{');
  await assert.rejects(openStore().read(), SyntaxError);
  await fs.copyFile(backup, file);
  assert.deepEqual(await openStore().read(), expected);
  await openStore().setValue(id, today, null);
  assert.equal((await openStore().read()).revision, expected.revision + 1);
});
