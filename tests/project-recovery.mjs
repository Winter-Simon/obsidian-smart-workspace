import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

test('interrupted legacy migration resumes once and protects edits', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sws-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stub = join(root, 'obsidian.cjs');
  // The fixture uses only simple, unquoted frontmatter keys and a POSIX-style vault path.
  await writeFile(stub, `module.exports = new Proxy({
    normalizePath: path => path,
    parseYaml: raw => Object.fromEntries(raw.split('\\n').filter(line => line.includes(':')).map(line => {
      const split = line.indexOf(':'); return [line.slice(0, split), line.slice(split + 1).trim()];
    })),
  }, { get: (target, key) => target[key] ?? class {} });`);
  const bundle = join(root, 'migration.cjs');
  const compiled = await build({ write: false, stdin: { contents: "export {ensureProjectStorageMigration} from './src/data/project-storage'; export {enableLegacyDailyTodoFence} from './src/data/daily-todo-fence';", resolveDir: process.cwd() },
    alias: { obsidian: stub }, outfile: bundle, bundle: true, format: 'cjs', platform: 'node' });
  await writeFile(bundle, compiled.outputFiles[0].contents);
  const { ensureProjectStorageMigration, enableLegacyDailyTodoFence } = createRequire(import.meta.url)(bundle);
  const file = { path: 'Projects/Example.md' };
  const original = '# Example\n\nProject notes.\n';
  for (const boundary of ['backup', 'sidecar', 'tasks', 'body']) {
    const entries = new Map([[file.path, original]]);
    let interrupt = true;
    const trip = name => { if (interrupt && boundary === name) { interrupt = false; throw Error('interrupted'); } };
    const adapter = {
      exists: async p => entries.has(p), read: async p => { assert.ok(entries.has(p)); return entries.get(p); },
      mkdir: async p => entries.set(p, null),
      list: async p => ({ files: [...entries.keys()].filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/') && entries.get(k) !== null), folders: [] }),
      write: async (p, value) => {
        entries.set(p, value);
        trip(p.endsWith('.json') ? 'sidecar' : p.includes('backups/') ? 'backup' : 'tasks');
      },
    };
    const app = { vault: { adapter, read: f => adapter.read(f.path), process: async (f, edit) => {
      entries.set(f.path, edit(entries.get(f.path))); trip('body');
    } } };
    const run = () => ensureProjectStorageMigration(app, { projectFolder: 'Projects', defaultProjectReviewDays: 7 }, file, entries.get(file.path));
    await assert.rejects(run, /interrupted/);
    const before = new Map(entries);
    if (boundary !== 'body') {
      entries.set(file.path, original + 'External edit.');
      const edited = new Map(entries);
      await assert.rejects(run, /changed|conflict/i);
      assert.deepEqual(entries, edited);
      entries.set(file.path, original);
    }
    const result = await run();
    assert.equal(entries.get(result.snapshot.backupPath), original);
    assert.ok(before.has(result.snapshot.backupPath));
    assert.equal([...entries.keys()].filter(k => k.endsWith('.json')).length, 1);
    assert.equal(JSON.parse(entries.get(result.snapshot.sidecarPath)).migration.status, 'complete');
    assert.equal((await run()).changed, false);
    enableLegacyDailyTodoFence(adapter);
    assert.equal((await run()).changed, false);
    entries.set(file.path, original);
    const preserved = new Map(entries);
    await assert.rejects(run, /blocked/);
    assert.deepEqual(entries, preserved);
  }
});
