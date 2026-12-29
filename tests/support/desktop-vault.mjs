import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { runtime } from './runtime.mjs';

export const pluginId = 'smart-workspace-desktop';
export const configDir = '.obsidian';
export const desktopEntries = [
  'dev/desktop-todo-environment', 'render/todo-workspace-presenter', 'todo/project-workspace',
  'todo/windows-machine-identity.mjs', 'todo/file-log', 'todo/fresh-generation',
  'todo/os-confirmation-authority', 'todo/store', 'todo/model',
];
export const desktopAPI = (root = process.cwd()) => runtime(desktopEntries, {}, root);

export async function scratchVault(t) {
  const previous = process.env.LOCALAPPDATA;
  const home = await fs.realpath(tmpdir());
  const scratch = await fs.mkdtemp(path.join(home, 'sw-workspace-'));
  t.after(async () => {
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
    assert.equal(path.dirname(await fs.realpath(scratch)), home);
    await fs.rm(scratch, { recursive: true, force: true });
  });
  return scratch;
}

export async function desktopVault(folder, name = 'vault', profile = 'profile') {
  const vaultRoot = path.join(folder, name);
  const plugin = path.join(vaultRoot, configDir, 'plugins', pluginId);
  await fs.mkdir(plugin, { recursive: true });
  const activate = () => { process.env.LOCALAPPDATA = path.join(folder, profile); };
  activate();
  const adapter = fakeVault(vaultRoot);
  const options = { adapter, vaultRoot, configDir, pluginId };
  return { plugin, adapter, local: p => path.join(vaultRoot, p), activate, options,
    open(api) { activate(); return api.openDesktopTodoEnvironment(options); } };
}

export async function provisionLoose(api, vault) {
  vault.activate();
  const directory = api.singleMachineTodoAuthorityDirectory(vault.options.vaultRoot);
  assert.ok(directory.startsWith(process.env.LOCALAPPDATA + path.sep));
  await makeLoose(api, vault.adapter, vault.options.vaultRoot, directory);
}

function fakeVault(root) {
  const local = name => {
    const absolute = path.resolve(root, name);
    assert.ok(absolute === root || absolute.startsWith(root + path.sep));
    return absolute;
  };
  return {
    exists: name => fs.stat(local(name)).then(() => true, err => {
      if (err.code === 'ENOENT') return false;
      throw err;
    }),
    mkdir: name => fs.mkdir(local(name)),
    read: name => fs.readFile(local(name), 'utf8'),
    write: (name, bytes) => fs.writeFile(local(name), bytes),
    remove: p => fs.unlink(local(p)),
    rename: (from, to) => fs.rename(local(from), local(to)),
    list: async name => {
      const files = [], folders = [];
      for (const entry of await fs.readdir(local(name), { withFileTypes: true })) {
        assert.ok(entry.isDirectory() || entry.isFile());
        (entry.isDirectory() ? folders : files).push(name + '/' + entry.name);
      }
      return { files, folders };
    },
  };
}

// Provision an empty older-format store using the original production helpers.
async function makeLoose(api, adapter, root, directory) {
  const dataDirectory = path.join(root, api.TODO_DATA_ROOT);
  assert.ok(dataDirectory.startsWith(root + path.sep));
  await fs.mkdir(dataDirectory, { recursive: true });
  await fs.mkdir(path.dirname(directory), { recursive: true });
  const generationId = 'local-v1-' + randomUUID().replaceAll('-', '').slice(0, 12);
  await api.publishFreshTodoGeneration(adapter, { generationId });
  const binding = await api.emptyTodoTrustBinding(adapter, generationId, 'local-store-' + randomUUID());
  const local = api.readWindowsMachineFailureDomain();
  await api.provisionOsTodoAuthority({
    dataDirectory, directory, binding, confirmationScope: 'single-machine',
    dataFailureDomainId: local, failureDomainId: local,
  });
}
