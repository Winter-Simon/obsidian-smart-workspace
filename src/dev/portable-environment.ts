import type { DataAdapter } from 'obsidian';
import { join, resolve } from 'node:path';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { readDeviceSettings } from '../data/device-settings';
import { replayDailyChanges, type DailyChange } from '../data/daily-journal-replay';
import { enableSharedMachineJournal, readSyncedMachineStore } from '../data/machine-sync-store';
import { FocusStore } from '../focus/store';
import { HabitFilePersistence } from '../habits/file-persistence';
import { decodeWritingHistory } from '../notes/writing-history';
import { desktopDefaults } from '../settings/desktop-startup';
import { readFocusSettingsFallback } from '../settings/focus-settings-fallback';
import { TodoWorkspaceRuntime } from '../todo/workspace-runtime';
import { LEGACY_TODO_DATA_ROOT, TODO_DATA_ROOT } from '../todo/storage-paths';
import {
  openDesktopTodoEnvironment,
  singleMachineTodoAuthorityDirectory,
  singleMachineTodoPluginId,
} from './desktop-todo-environment';
import { portableAdapter, validateBusinessEntry } from '../portable/adapter';
import { diaryFallback, encodeProjection } from '../portable/diary';
import { inspectDirectory, lastVerified, type Image } from '../portable/directory';
import {
  BUSINESS_ROOTS,
  businessFile,
  CATALOG,
  DAILY,
  DIARY,
  firstVersion,
  HABITS,
  hash,
  JOURNAL,
  PortableError,
  PROJECTIONS,
  SESSIONS,
  SETTINGS,
  text,
  THOUGHTS,
  WRITING,
} from '../portable/format';
import {
  attachDevice,
  initialCatalog,
  loadPreferences,
  localSettings,
  portableCatalog,
  portableSettings,
  validateSettings,
  withInheritedPaths,
} from '../portable/settings';
import { PortableWorkspace } from '../portable/workspace';
import type { UiLanguage } from '../i18n/language';
import type { RecoveryHistory } from './recovery-history';

interface Options {
  adapter: DataAdapter;
  vaultRoot: string;
  configDir: string;
  pluginId: string;
  pluginData: Record<string, unknown>;
  language?: UiLanguage;
  create?: boolean;
  resume?: boolean;
  recurrenceToday?: () => string;
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
async function regular(path: string, folder: boolean): Promise<void> {
  const info = await lstat(path);
  if (
    info.isSymbolicLink() ||
    (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
    resolve(await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()
  )
    throw new PortableError('legacy');
}

/** Old bytes are only promoted after the original machine's authority,
 * physical evidence and immutable command replay agree. No rebinding by path. */
async function verifiedLegacy(options: Options) {
  const env = await openDesktopTodoEnvironment({ ...options, inspection: true });
  try {
    const commands = await env.runtime.query.store.log.readAll();
    return { commands, legacy: hash(env.generationId) };
  } finally {
    await env.runtime.close();
  }
}

async function readLegacyFiles(options: Options): Promise<Map<string, string>> {
  const root = options.vaultRoot;
  // Resolve old host defaults on the verified original machine only. The
  // normal fallback saver must not mutate the old plugin during inspection.
  const fallback = await readFocusSettingsFallback(
    options.pluginData,
    options.adapter,
    options.configDir,
    async () => {}
  );
  const device = await readDeviceSettings(options.adapter);
  const pluginData = withInheritedPaths({ ...options.pluginData, focusSettingsFallback: fallback }, device);
  const files = await initialFiles({ ...options, pluginData });
  const habits = await new HabitFilePersistence(root).inspect();
  for (const name of ['.smart-workspace/habits', '.sws-habits-v1']) {
    if ((await exists(join(root, name))) && (await readdir(join(root, name))).some((file) => file !== 'habits.json'))
      throw new PortableError('conflict');
  }
  if (habits) files.set(HABITS, JSON.stringify(habits));
  async function collect(path: string): Promise<void> {
    if (path === PROJECTIONS + '/legacy-backups') return;
    const absolute = join(root, path);
    if (!(await exists(absolute))) return;
    const info = await lstat(absolute);
    await regular(absolute, info.isDirectory());
    if (info.isDirectory()) {
      for (const name of await readdir(absolute)) await collect(path + '/' + name);
    } else {
      if (path.startsWith(THOUGHTS + '/')) {
        path = path.replace(THOUGHTS + '/records/', THOUGHTS + '/');
        if (path.endsWith('.json.bak') && businessFile(path.slice(0, -4)) && (await exists(absolute.slice(0, -4))))
          return;
      }
      if (!businessFile(path) || files.has(path)) throw new PortableError('conflict');
      const raw = text(await readFile(absolute));
      if (path.startsWith(JOURNAL + '/')) {
        const source = JSON.parse(raw).source;
        // Omit unrelated machine-only journals, never a referenced revision.
        if (typeof source !== 'string') throw new PortableError('invalid');
        if (!businessFile(source)) {
          if (BUSINESS_ROOTS.some((dir) => source.startsWith(dir + '/'))) throw new PortableError('invalid');
          return;
        }
      }
      files.set(path, path.startsWith(PROJECTIONS + '/') ? encodeProjection(raw) : raw);
    }
  }
  await collect(WRITING);
  for (const dir of BUSINESS_ROOTS) await collect(dir);
  const catalog = initialCatalog(pluginData, device);
  if (catalog !== undefined) files.set(CATALOG, catalog);
  return files;
}

async function initialFiles(options: Options): Promise<Map<string, string>> {
  const files = new Map([[SETTINGS, portableSettings(options.pluginData)]]);
  // Missing host configuration on the other device must not redirect daily
  // notes to the vault root. An invalid local configuration is still handled
  // by the existing diary settings UI and never copied verbatim.
  const diary = await diaryFallback(options.adapter, options.configDir).catch(() => undefined);
  if (diary !== undefined) files.set(DIARY, diary);
  return files;
}

async function validateProjection(workspace: PortableWorkspace, adapter: DataAdapter): Promise<void> {
  try {
    const settings = workspace.get(SETTINGS);
    if (!settings) throw new PortableError('invalid');
    validateSettings(settings);
    const writing = workspace.get(WRITING);
    if (writing !== undefined) decodeWritingHistory(writing);
    const catalog = workspace.get(CATALOG);
    if (catalog !== undefined && catalog !== portableCatalog(JSON.parse(catalog))) throw new PortableError('invalid');
    await workspace.habits.read();
    const sources = new Set<string>();
    type Day = { date: string };
    const days = new Map<string, DailyChange<Day>[]>();
    for (const path of [...workspace.paths()].sort()) {
      const raw = workspace.get(path)!;
      validateBusinessEntry(path, raw, workspace);
      if (path.startsWith(JOURNAL + '/')) sources.add(JSON.parse(raw).source);
      if (path.startsWith(DAILY + '/changes/')) {
        const change: DailyChange<Day> = JSON.parse(raw);
        const date = change.before.date;
        if (!days.has(date)) days.set(date, []);
        days.get(date)!.push(change);
      }
    }
    for (const [date, changes] of days) {
      const legacy = workspace.get(DAILY + '/' + date + '.json');
      replayDailyChanges(date, legacy ? JSON.parse(legacy) : null, changes);
    }
    await new FocusStore(adapter).history(true);
    for (const source of sources)
      if (!source.startsWith(SESSIONS + '/')) {
        const projected = await readSyncedMachineStore(adapter, source, JSON.parse(workspace.get(source)!));
        validateBusinessEntry(source, JSON.stringify(projected), workspace);
      }
  } catch (error) {
    if (error instanceof PortableError) throw error;
    throw new PortableError('invalid', error);
  }
}

async function selectImage(options: Options, incoming?: Image, known = false): Promise<Image> {
  const root = options.vaultRoot;
  if (incoming && known) return incoming;
  const previous = await exists(singleMachineTodoAuthorityDirectory(root));
  if (incoming && !previous) return incoming;
  if (previous) {
    try {
      const { commands, legacy } = await verifiedLegacy(options);
      if (incoming) {
        if (incoming.state.legacy !== legacy) throw new PortableError('foreign');
        const received = new Set(incoming.state.commands);
        if (commands.some((raw) => !received.has(raw))) throw new PortableError('fork');
        return incoming;
      }
      const files = await readLegacyFiles(options);
      return firstVersion(commands, files, legacy);
    } catch (error) {
      if (error instanceof PortableError) throw error;
      throw new PortableError('legacy', error);
    }
  }
  // A copied old binding is not a new local authority. Wait for the verified
  // handoff instead of silently republishing a partial legacy directory.
  for (const path of [
    TODO_DATA_ROOT,
    LEGACY_TODO_DATA_ROOT,
    HABITS,
    WRITING,
    '.sws-habits-v1',
    ...BUSINESS_ROOTS,
    options.configDir + '/plugins/' + options.pluginId + '/environment.json',
  ]) {
    if (await exists(join(root, path))) throw new PortableError('legacy');
  }
  if (!options.create) throw new PortableError('waiting');
  return firstVersion([], await initialFiles(options), null);
}

export async function openPortableEnvironment(options: Options) {
  if (
    process.platform !== 'win32' ||
    options.pluginId !== singleMachineTodoPluginId ||
    !options.configDir ||
    options.configDir.split(/[\\/]/).some((part) => !part || part === '.' || part === '..' || part.includes(':'))
  )
    throw new PortableError('invalid');
  const root = resolve(options.vaultRoot);
  await regular(join(root, options.configDir, 'plugins', options.pluginId), true);
  const pending = inspectDirectory(root, options.resume);
  const image = await selectImage(options, pending.image, pending.known);
  const workspace = new PortableWorkspace(image.state, pending.deviceId);
  const adapter = portableAdapter(options.adapter, workspace, options.configDir);
  const release = enableSharedMachineJournal(adapter);
  let runtime: TodoWorkspaceRuntime | undefined;
  try {
    await validateProjection(workspace, adapter);
    runtime = await TodoWorkspaceRuntime.openPortable(workspace.log, pending.deviceId, options.recurrenceToday);
    const upgrading = !pending.image && !!image.state.legacy;
    const device = upgrading ? await readDeviceSettings(options.adapter) : null;
    const active = upgrading ? await new FocusStore(options.adapter).active() : null;
    if (upgrading) {
      // A running old writer or a sync tool may have changed a source during
      // domain replay. Require a second verified pass over all original facts.
      const { commands, legacy } = await verifiedLegacy(options);
      const files = await readLegacyFiles(options);
      const originals = new Set(image.state.commands);
      if (
        legacy !== image.state.legacy ||
        commands.length !== originals.size ||
        commands.some((raw) => !originals.has(raw)) ||
        files.size !== image.state.files.size ||
        [...files].some(([path, raw]) => image.state.files.get(path) !== raw)
      )
        throw new PortableError('changed');
    }
    workspace.attach(
      pending.accept(
        image,
        pending.image
          ? undefined
          : {
              'preferences.json': JSON.stringify(localSettings(options.pluginData)),
              'device.json': device ? JSON.stringify(device) : undefined,
              'active.json': active ? JSON.stringify(active) : undefined,
            }
      )
    );
    attachDevice(adapter, workspace);
    const initial = pending.image ? desktopDefaults(options.language ?? 'zh-CN') : options.pluginData;
    const pluginData = loadPreferences(workspace, initial);
    const owner = runtime;
    return {
      root,
      workspace,
      runtime,
      adapter,
      pluginData,
      upgraded: upgrading,
      relocated: pending.relocating,
      async close() {
        try {
          await owner.close();
        } finally {
          release();
          workspace.close();
        }
      },
    };
  } catch (error) {
    await runtime?.close();
    release();
    workspace.close();
    throw error;
  }
}

export async function portableHistory(root: string, source: DataAdapter): Promise<RecoveryHistory | undefined> {
  const image = lastVerified(root);
  if (!image) return;
  const workspace = new PortableWorkspace(image.state, 'read-only');
  const adapter = portableAdapter(source, workspace);
  const release = enableSharedMachineJournal(adapter);
  try {
    const [habits, focus] = await Promise.allSettled([
      workspace.habits.read() as ReturnType<HabitFilePersistence['inspect']>,
      new FocusStore(adapter).history(),
    ]);
    return { habits, focus };
  } finally {
    release();
  }
}
