import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const sandbox = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'sws-reinstall-'));
const profile = process.env.LOCALAPPDATA;
try {
  const bundle = join(sandbox, 'environment.cjs');
  const compiled = await build({ write: false, entryPoints: ['src/dev/desktop-todo-environment.ts'], outfile: bundle,
    bundle: true, format: 'cjs', platform: 'node' });
  await fs.writeFile(bundle, compiled.outputFiles[0].contents);
  const { openDesktopTodoEnvironment } = (await import(pathToFileURL(bundle))).default;
  process.env.LOCALAPPDATA = join(sandbox, 'profile');
  const root = join(sandbox, 'vault');
  const pluginId = 'smart-workspace-desktop';
  const configDir = '.obsidian';
  const plugin = join(root, configDir, 'plugins', pluginId);
  const binding = join(plugin, 'environment.json');
  const data = join(root, '.smart-workspace', 'todos');
  await fs.mkdir(plugin, { recursive: true });
  const adapter = {
    exists: path => fs.stat(join(root, path)).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; }),
    mkdir: path => fs.mkdir(join(root, path)),
    read: path => fs.readFile(join(root, path), 'utf8'),
    write: (path, bytes) => fs.writeFile(join(root, path), bytes),
    rename: (from, to) => fs.rename(join(root, from), join(root, to)),
    list: async path => {
      const entries = await fs.readdir(join(root, path), { withFileTypes: true });
      return { files: entries.filter(x => x.isFile()).map(x => path + '/' + x.name),
        folders: entries.filter(x => x.isDirectory()).map(x => path + '/' + x.name) };
    },
  };
  const start = () => openDesktopTodoEnvironment({ vaultRoot: root, adapter, pluginId, configDir });
  const first = await start();
  const original = await fs.readFile(binding, 'utf8');
  await first.runtime.close();
  await fs.rename(binding, join(sandbox, 'original-binding'));
  await fs.rename(data, join(sandbox, 'original-empty-data'));
  const reinstall = await start();
  assert.equal(await fs.readFile(binding, 'utf8'), original);
  assert.equal(reinstall.runtime.query.read().length, 0);
  await reinstall.runtime.submit({ commandId: 'example', expectedHeads: null,
    request: { kind: 'create', input: { todoId: 'example', title: 'Example', scheduledDate: null, projectId: null } } });
  await reinstall.runtime.submit({ commandId: 'example-complete', expectedHeads: reinstall.runtime.revision('example'),
    request: { kind: 'complete', todoId: 'example', targetId: 'example', completed: true, at: new Date().toISOString() } });
  const expected = structuredClone(reinstall.runtime.query.read());
  assert.equal(expected[0].completed, true);
  await reinstall.runtime.close();
  const confirmations = join(process.env.LOCALAPPDATA, 'SmartWorkSpace', 'SingleMachineTodo');
  const backup = join(sandbox, 'backup');
  await fs.mkdir(backup);
  await fs.cp(root, join(backup, 'vault'), { recursive: true });
  await fs.cp(confirmations, join(backup, 'confirmations'), { recursive: true });
  await fs.rename(root, join(sandbox, 'pre-restore-vault'));
  await fs.rename(confirmations, join(sandbox, 'pre-restore-confirmations'));
  await fs.cp(join(backup, 'vault'), root, { recursive: true });
  await fs.cp(join(backup, 'confirmations'), confirmations, { recursive: true });
  const restored = await start();
  assert.deepEqual(restored.runtime.query.read(), expected);
  await restored.runtime.close();
  // A partial sync must never replace already confirmed tasks with an empty vault.
  const generationRoot = join(data, 'generations');
  const [generation] = await fs.readdir(generationRoot);
  const directory = join(generationRoot, generation);
  const manifestName = (await fs.readdir(directory)).find(name => name.startsWith('complete-'));
  assert.ok(manifestName);
  const manifestPath = join(directory, manifestName);
  const savedManifest = await fs.readFile(manifestPath);
  const conflictPath = join(directory, 'sync-conflict.json');
  await fs.writeFile(conflictPath, '{}');
  await assert.rejects(start, /sync conflict/i);
  assert.deepEqual(await fs.readFile(manifestPath), savedManifest);
  await fs.unlink(conflictPath);
  await fs.appendFile(manifestPath, ' ');
  await assert.rejects(start, /checksum mismatch/i);
  await fs.copyFile(join(backup, 'vault', '.smart-workspace', 'todos', 'generations', generation, manifestName), manifestPath);
  const repaired = await start();
  assert.deepEqual(repaired.runtime.query.read(), expected);
  await repaired.runtime.close();
  await fs.rename(binding, join(sandbox, 'second-binding'));
  const recovered = await start();
  assert.equal(recovered.runtime.query.read()[0].title, 'Example');
  assert.equal(await fs.readFile(binding, 'utf8'), original);
  await recovered.runtime.close();
  await fs.rename(data, join(sandbox, 'confirmed-data'));
  await assert.rejects(start, /已有待办写入/);
  assert.equal(await adapter.exists('.smart-workspace/todos'), false);
  console.log('PASS fresh install, empty reinstall, full backup restore with completion, confirmed history replay, refusal with missing history');
} finally {
  process.env.LOCALAPPDATA = profile;
  await fs.rm(sandbox, { recursive: true, force: true });
}
