import { join, sep } from 'node:path';
import * as fs from 'node:fs/promises';
import { desktopVault, scratchVault, provisionLoose, desktopEntries, configDir, pluginId } from './desktop-vault.mjs';
import { runtime } from './runtime.mjs';

const implementation = await runtime(
  [
    ...desktopEntries,
    'dev/portable-environment',
    'portable/format',
    'portable/json-store',
    'portable/observe',
    'portable/directory',
    'habits/model',
    'habits/store',
    'focus/store',
    'focus/controller',
    'focus/statistics',
    'data/machine-sync-store',
    'todo/reminder-config',
    'notes/writing-history',
    'data/device-settings',
    'portable/settings',
    'todo/reminder-service',
    'todo/quantity-metric',
    'todo/project-metric-phase1',
    'settings/obsidian-diary-folder',
    'data/daily-sidecar-journal',
    'data/machine-journal-replay',
    'data/project-storage',
    'data/project-task-store',
    'data/daily-todo-fence',
    'portable/references',
  ],
  {
    normalizePath: (path) => path,
    FileSystemAdapter: class {},
    TFile: class {},
    TFolder: class {},
    parseYaml: JSON.parse,
  }
);
// Only the fixture has a default directory. Running vaults supply their current configDir.
const pluginFolder = join(configDir, 'plugins', pluginId);
export const api = {
  ...implementation,
  locations: (root, folder = pluginFolder) => implementation.locations(root, folder),
  inspectDirectory: (root, folder = pluginFolder, ...args) => implementation.inspectDirectory(root, folder, ...args),
  lastVerified: (root, folder = pluginFolder) => implementation.lastVerified(root, folder),
  exportVerified: (root, folder = pluginFolder) => implementation.exportVerified(root, folder),
};
export const from = '2026-12-28';
export const habit = {
  schemaVersion: 1,
  revision: 1,
  definitions: [
    {
      habitId: 'h1',
      name: 'Read',
      icon: 'book',
      revisions: [
        {
          from,
          goal: { kind: 'quantity', target: 10, unit: 'pages' },
          rule: api.normalizeHabitRule({ kind: 'daily' }, from),
          lifecycle: 'active',
        },
      ],
    },
  ],
  records: [{ habitId: 'h1', date: from, value: 9 }],
};
export const focus = {
  schemaVersion: 1,
  id: 'session001',
  startedAt: Date.parse('2026-12-27T10:00:00Z'),
  endedAt: Date.parse('2026-12-27T10:05:00Z'),
  status: 'completed',
  segments: [],
  subject: 'Original',
  source: { kind: 'todo', todoId: 'a', projectId: 'P' },
  effectiveFocusSeconds: 300,
  journalMode: 'off',
  journal: { startLogged: false, endLogged: false, written: false },
};
export const writing = {
  version: 1,
  from,
  files: [{ path: 'Notes/A.md', removed: false, days: { [from]: [120, 9] } }],
};

export async function pair(t) {
  const dir = await scratchVault(t);
  const a = await desktopVault(dir, 'first', 'user-A');
  const b = await desktopVault(dir, 'second/不同路径', 'user-B');
  return { dir, a, b };
}
export const transport = (v) => v.local('.smart-workspace');
export const transfer = async (a, b) => fs.cp(transport(a), transport(b), { recursive: true, force: true });
export async function tree(root) {
  const files = (await fs.readdir(root, { recursive: true, withFileTypes: true })).filter((d) => d.isFile());
  return Object.fromEntries(
    await Promise.all(
      files.map(async (d) => {
        const path = join(d.parentPath, d.name);
        return [path.slice(root.length + 1), (await fs.readFile(path)).toString('base64')];
      })
    )
  );
}
// Compare original bytes both before upgrade and in the exact local archive.
export async function legacyTree(v) {
  v.activate();
  const archive = join(api.locations(v.options.vaultRoot).privateRoot, 'previous', '.smart-workspace');
  return tree(await fs.stat(archive).then(()=>archive, err=>{
    if(err.code==='ENOENT') return transport(v);
    throw err;
  }));
}
export const open = async (vault, opts = {}) => {
  vault.activate();
  return api.openPortableEnvironment({ ...vault.options, pluginData: {}, ...opts });
};
export const create = async (env, id, projectId = 'P') =>
  env.runtime.submit({
    commandId: 'add-' + id,
    expectedHeads: null,
    request: { kind: 'create', input: { todoId: id, title: 'Task ' + id, scheduledDate: from, projectId } },
  });
export const ids = (env) => env.runtime.read({ kind: 'project', projectId: 'P' }).map((t) => t.todoId);
export async function legacy(v, layout) {
  if (layout === 'loose') await provisionLoose(api, v);
  const { runtime } = await v.open(api);
  await create({ runtime }, 'a');
  await runtime.close();
  await fs.mkdir(v.local('.smart-workspace/habits'), { recursive: true });
  await fs.writeFile(v.local('.smart-workspace/habits/habits.json'), JSON.stringify(habit));
  await fs.writeFile(v.local('.smart-workspace/writing.json'), JSON.stringify(writing));
  const release = api.enableSharedMachineJournal(v.adapter);
  const store = new api.FocusStore(v.adapter, () => 'fake-device-001');
  await store.archive(focus);
  await store.archive({ ...focus, subject: 'Revised' });
  await store.saveActive({
    schemaVersion: 1,
    session: { ...focus, status: 'active', id: 'other-device-active' },
    lastHeartbeatAt: 123,
  });
  await new api.FocusStore(v.adapter).saveActive({
    schemaVersion: 1,
    session: { ...focus, status: 'active', id: 'active000' },
    lastHeartbeatAt: 123,
  });
  release();
}
