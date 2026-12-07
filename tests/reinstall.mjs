import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const sandbox = await fs.mkdtemp(join(tmpdir(), 'sws-reinstall-'));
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
  await reinstall.runtime.close();
  await fs.rename(binding, join(sandbox, 'second-binding'));
  const recovered = await start();
  assert.equal(recovered.runtime.query.read()[0].title, 'Example');
  assert.equal(await fs.readFile(binding, 'utf8'), original);
  await recovered.runtime.close();
  await fs.rename(data, join(sandbox, 'confirmed-data'));
  await assert.rejects(start, /已有待办写入/);
  assert.equal(await adapter.exists('.smart-workspace/todos'), false);
  console.log('PASS fresh install, empty reinstall, confirmed history replay, refusal with missing history');
} finally {
  process.env.LOCALAPPDATA = profile;
  await fs.rm(sandbox, { recursive: true, force: true });
}
