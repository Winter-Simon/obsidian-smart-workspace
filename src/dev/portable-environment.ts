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
import { captureArtwork, inspectDirectory, lastVerified, type Image, type LocalAnchor } from '../portable/directory';
import { commandDigest, confirmDocuments, documentValidation, createNamed, importDigest, readProjection, updateNamed } from '../portable/json-store';
import {
  BUSINESS_ROOTS,
  businessFile,
  CATALOG,
  checkLineage,
  DAILY,
  DIARY,
  HABITS,
  hash,
  JOURNAL,
  PortableError,
  PROJECTIONS,
  SESSIONS,
  SETTINGS,
  text,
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
import { locations } from '../portable/directory';
import { openExchange, startExchange } from '../portable/async/directory';
import type { ExchangeLocation } from '../portable/shared';
import type { Choice } from '../portable/async/protocol';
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
  deferCreation?: boolean;
  anchor?: LocalAnchor;
  recurrenceToday?: () => string;
  asyncJoin?: string;
  /** Last synchronous consent check before creating a ledger and publishing a receipt. */
  beforeJoin?: () => void;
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

async function readLegacyFiles(options: Options) {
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
  const appearance = pluginData.activeWorkspaceAppearance as Record<string, unknown>;
  const artwork = captureArtwork(root, options.configDir, appearance.quickCaptureIdentityImagePath);
  if (artwork) {
    appearance.quickCaptureIdentityImagePath = artwork.target;
    const local = structuredClone(pluginData.focusSettingsFallback) as { settings?: Record<string, unknown> } | null;
    if (local?.settings?.quickCaptureIdentityImagePath === artwork.source)
      local.settings.quickCaptureIdentityImagePath = artwork.target;
    pluginData.focusSettingsFallback = local;
  }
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
      if (!businessFile(path) || files.has(path)) throw new PortableError('conflict');
      const raw = text(await readFile(absolute));
      if (path.startsWith(JOURNAL + '/')) {
        const { source } = JSON.parse(raw) as { source?: unknown };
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
  return { files, pluginData, artwork };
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
  const check = documentValidation(workspace.filesIdentity);
  if (check === 'none') return;
  try {
    if (check === 'all') {
      const settings = workspace.get(SETTINGS);
      if (!settings) throw new PortableError('invalid');
      validateSettings(settings);
      const writing = workspace.get(WRITING);
      if (writing !== undefined) decodeWritingHistory(writing);
      const catalog = workspace.get(CATALOG);
      if (catalog !== undefined && catalog !== portableCatalog(JSON.parse(catalog))) throw new PortableError('invalid');
      await workspace.habits.read();
    }
    const sources = new Set<string>();
    type Day = { date: string };
    const days = new Map<string, DailyChange<Day>[]>();
    // For a strictly appended daily suffix replay each affected date,
    // including its previous changes and root. Other bytes were verified.
    const changesRoot = DAILY + '/changes/';
    const paths = [...workspace.paths()];
    const pending = check === 'all' ? paths : paths.filter((path) =>
      path.startsWith(changesRoot) && check.has(path.slice(changesRoot.length, changesRoot.length + 10)));
    for (const path of pending.sort()) {
      const raw = workspace.get(path)!;
      validateBusinessEntry(path, raw, workspace);
      if (path.startsWith(JOURNAL + '/')) sources.add((JSON.parse(raw) as { source: string }).source);
      if (path.startsWith(DAILY + '/changes/')) {
        const change = JSON.parse(raw) as DailyChange<Day>;
        const date = change.before.date;
        if (!days.has(date)) days.set(date, []);
        days.get(date)!.push(change);
      }
    }
    for (const [date, changes] of days) {
      const legacy = workspace.get(DAILY + '/' + date + '.json');
      replayDailyChanges(date, legacy ? JSON.parse(legacy) : null, changes);
    }
    if (check === 'all') await new FocusStore(adapter).history(true);
    for (const source of sources)
      if (!source.startsWith(SESSIONS + '/')) {
        const projected = await readSyncedMachineStore(adapter, source, JSON.parse(workspace.get(source)!) as object);
        validateBusinessEntry(source, JSON.stringify(projected), workspace);
      }
    confirmDocuments(workspace.filesIdentity);
  } catch (error) {
    if (error instanceof PortableError) throw error;
    throw new PortableError('invalid', error);
  }
}

// An original machine can still contain the old tree next to its trial
// package. A matching Todo generation does not establish what happened to
// habits, writing, focus or projects. Every local business file must be
// represented in the package, possibly as an earlier revision.
async function verifyLegacyContent(options: Options, incoming: Image) {
  const { files } = await readLegacyFiles(options);
  if (incoming.manifest.format !== 1 && incoming.manifest.imported === importDigest(files)) return;
  const unmatched = new Map<string, string>();
  for (const [path, value] of files) {
    if (path === SETTINGS || path === DIARY || path === CATALOG) continue;
    if (incoming.state.files.get(path) !== value) unmatched.set(path, value);
  }
  if (!unmatched.size) return;
  readProjection(incoming.manifest, incoming.parts, (path, value) => {
    if (unmatched.get(path) === value) unmatched.delete(path);
  });
  if (unmatched.size) throw new PortableError('fork');
}

const legacyDataPaths = [TODO_DATA_ROOT, LEGACY_TODO_DATA_ROOT, HABITS, WRITING, '.sws-habits-v1', ...BUSINESS_ROOTS];

async function selectImage(options: Options, incoming?: Image, known = false): Promise<Image> {
  const root = options.vaultRoot;
  const previous = await exists(singleMachineTodoAuthorityDirectory(root));
  if (incoming) {
    // A copied subset can contain history without its Todo folder. It must
    // receive the same proof as the full tree before we move anything.
    const legacyPresent = (await Promise.all(legacyDataPaths.map(path => exists(join(root, path))))).some(Boolean);
    if (legacyPresent && !previous) throw new PortableError('legacy');
    if (!legacyPresent && (known || !previous)) return incoming;
  }
  if (previous) {
    try {
      const { commands, legacy } = await verifiedLegacy(options);
      if (incoming) {
        if (incoming.state.legacy !== legacy) throw new PortableError('foreign');
        const received = new Set(incoming.state.commands);
        if (!(incoming.manifest.format === 3 && incoming.manifest.proof?.importedCommands === commandDigest(commands)) &&
          commands.some((raw) => !received.has(raw))) throw new PortableError('fork');
        await verifyLegacyContent(options, incoming);
        return incoming;
      }
      const { files, artwork } = await readLegacyFiles(options);
      return Object.assign(createNamed(commands, files, legacy), { artworkDigest: artwork?.digest });
    } catch (error) {
      if (error instanceof PortableError) throw error;
      throw new PortableError('legacy', error);
    }
  }
  // A copied old binding is not a new local authority. Wait for the verified
  // handoff instead of silently republishing a partial legacy directory.
  for (const path of [
    ...legacyDataPaths,
    options.configDir + '/plugins/' + options.pluginId + '/environment.json',
  ]) {
    if (await exists(join(root, path))) throw new PortableError('legacy');
  }
  if (!options.create) throw new PortableError('waiting');
  return createNamed([], await initialFiles(options), null);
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
  const loc = locations(root, join(options.configDir, 'plugins', options.pluginId));
  const exchanging = openExchange(loc, options.asyncJoin, options.anchor);
  if (exchanging) {
    const pending = exchanging.view.state;
    const workspace = new PortableWorkspace(pending, exchanging.actor, true);
    const adapter = portableAdapter(options.adapter, workspace, options.configDir);
    const release = enableSharedMachineJournal(adapter);
    let runtime: TodoWorkspaceRuntime | undefined;
    try {
      await validateProjection(workspace, adapter);
      runtime = await TodoWorkspaceRuntime.openPortable(
        workspace.log,
        workspace.deviceId,
        options.recurrenceToday
      );
      if (options.asyncJoin) options.beforeJoin?.();
      const exchange = exchanging.disk();
      workspace.attach(exchange);
      attachDevice(adapter, workspace);
      const initial = desktopDefaults(options.language ?? 'zh-CN');
      const pluginData = loadPreferences(workspace, initial);
      const owner = runtime;
      return {
        root,
        workspace,
        runtime,
        adapter,
        pluginData,
        exchange,
        upgraded: false,
        received: !!options.asyncJoin,
        relocated: false,
        async enableAsyncSync() {
          return exchange.invitation();
        },
        async receive(canSwitch: () => boolean, choice?: Choice) {
          if (!canSwitch()) throw new PortableError('busy');
          const next = await exchange.prepare(choice, async (candidate) => {
            const probe = new PortableWorkspace(candidate, workspace.deviceId, true);
            const inspecting = portableAdapter(options.adapter, probe, options.configDir);
            const finish = enableSharedMachineJournal(inspecting);
            try {
              await validateProjection(probe, inspecting);
              owner.query.store.inspectReplicaCheckpoint(probe.log, exchange.retainedFacts());
            } finally {
              finish();
              probe.close();
            }
          });
          if (!next) return loadPreferences(workspace, initial);
          const probe = new PortableWorkspace(next, workspace.deviceId, true);
          try {
            await owner.receiveVerified(probe.log, () => {
              if (!canSwitch()) throw new PortableError('busy');
              workspace.receive(next, () => exchange.install(next));
            });
          } finally {
            probe.close();
          }
          return loadPreferences(workspace, initial);
        },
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
  const pending = inspectDirectory(root, join(options.configDir, 'plugins', options.pluginId), options.anchor);
  // A flat package has already passed the directory's strict member check.
  // Installation receipts from 2.1.x may outlive the plug-in and its archive.
  const direct = pending.image && !pending.relocating && !pending.resumingLegacy;
  let image = direct ? pending.image! : await selectImage(options, pending.image, pending.known);
  // Finalize the in-memory seed before a new workspace can be published.
  // Receiving an existing v2 directory must remain read-only until a user edit.
  if (!pending.image && !image.state.legacy)
    image = updateNamed(image, undefined, { writer: pending.deviceId }).next;
  let workspace = new PortableWorkspace(image.state, pending.deviceId);
  let adapter = portableAdapter(options.adapter, workspace, options.configDir);
  let release = enableSharedMachineJournal(adapter);
  let runtime: TodoWorkspaceRuntime | undefined;
  try {
    await validateProjection(workspace, adapter);
    runtime = await TodoWorkspaceRuntime.openPortable(workspace.log, pending.deviceId, options.recurrenceToday);
    const upgrading = (!pending.image || pending.resumingLegacy) && !!image.state.legacy;
    const device = upgrading ? await readDeviceSettings<{settings?:Record<string,unknown>}>(options.adapter) : null;
    let seedData = options.pluginData;
    const active = upgrading ? await new FocusStore(options.adapter).active() : null;
    if (upgrading) {
      // A running old writer or a sync tool may have changed a source during
      // domain replay. Require a second verified pass over all original facts.
      const { commands, legacy } = await verifiedLegacy(options);
      const { files, pluginData, artwork } = await readLegacyFiles(options);
      const originals = new Set(image.state.commands);
      const restored = pending.resumingLegacy && image.manifest.format === 3 && image.manifest.proof?.importedCommands;
      const changed = restored ? restored !== commandDigest(commands) ||
        image.manifest.format !== 3 || image.manifest.imported !== importDigest(files) :
        commands.length !== originals.size || commands.some(raw => !originals.has(raw)) ||
        files.size !== image.state.files.size || [...files].some(([path,raw]) => image.state.files.get(path) !== raw);
      if (
        legacy !== image.state.legacy ||
        ('artworkDigest' in image && artwork?.digest !== image.artworkDigest) ||
        changed
      )
        throw new PortableError('changed');
      if (artwork) {
        artwork.install();
        if (device?.settings?.quickCaptureIdentityImagePath === artwork.source)
          device.settings.quickCaptureIdentityImagePath = artwork.target;
      }
      seedData = pluginData;
      if (!pending.image) {
        // The original 2.1.x tree is already archived by publish(). Never first
        // install a large transitional log and then sync it a second time.
        const before = runtime.query.store;
        const {next,cut} = updateNamed(image,undefined,{writer:pending.deviceId,checkpoint:()=>before.portableCheckpoint()});
        if (cut) {
          checkLineage(next.state,image.state);
          await runtime.close();
          release();
          workspace.close();
          image = next;
          workspace = new PortableWorkspace(next.state,pending.deviceId);
          adapter = portableAdapter(options.adapter,workspace,options.configDir);
          release = enableSharedMachineJournal(adapter);
          await validateProjection(workspace,adapter);
          runtime = await TodoWorkspaceRuntime.openPortable(workspace.log,pending.deviceId,options.recurrenceToday);
          if (JSON.stringify(before.snapshot()) !== JSON.stringify(runtime.query.store.snapshot()) ||
              JSON.stringify(before.uncertainProjectOrders()) !== JSON.stringify(runtime.uncertainProjectOrders()))
            throw new PortableError('changed');
        }
      }
    }
    // A legacy writer could have advanced while the trial projection was
    // being validated. Recheck both stores before moving either old root.
    if (pending.relocating && pending.image) await selectImage(options, pending.image, pending.known);
    const provisional = options.deferCreation && !pending.image && !upgrading;
    workspace.attach(
      provisional ? pending.defer(image) : pending.accept(
        image,
        pending.image
          ? undefined
          : {
              'preferences.json': JSON.stringify(localSettings(seedData)),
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
      exchange: undefined,
      async enableAsyncSync(location: ExchangeLocation = 'hidden') {
        await owner.refresh();
        const disk = workspace.disk;
        if (disk.asyncMode) throw new PortableError('changed');
        disk.beginExchange(location);
        const todo = disk.snapshotForExchange().state;
        const base = todo.todoBase || todo.commands.length ? owner.query.store.checkpoint() : null;
        const code = startExchange(loc, disk, base, options.anchor, location);
        owner.pauseWrites();
        return code;
      },
      root,
      workspace,
      runtime,
      adapter,
      pluginData,
      upgraded: upgrading,
      received: !!pending.image && !pending.known,
      relocated: pending.relocating,
      async receive(canSwitch: () => boolean) {
        const disk = workspace.disk;
        if(disk.asyncMode)throw new PortableError('changed');
        const pending = disk.inspectReceived();
        const next = pending.image;
        if (!next) throw new PortableError('missing');
        if (pending.deviceId !== workspace.deviceId) throw new PortableError('local');
        const probe = new PortableWorkspace(next.state, pending.deviceId);
        const inspecting = portableAdapter(options.adapter, probe, options.configDir);
        const finish = enableSharedMachineJournal(inspecting);
        try {
          await validateProjection(probe, inspecting);
          if (pending.relocating) await selectImage(options, next, pending.known);
          if (!canSwitch()) throw new PortableError('busy');
          await owner.receiveVerified(probe.log, () => {
            if (!canSwitch()) throw new PortableError('busy');
            workspace.receive(next.state, () => pending.accept(next, disk.initialProfile()));
          });
        } finally {
          finish();
          probe.close();
        }
        return loadPreferences(workspace, initial);
      },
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

export async function portableHistory(root: string, source: DataAdapter, pluginFolder: string, configDir: string): Promise<RecoveryHistory | undefined> {
  const image = lastVerified(root, pluginFolder);
  if (!image) return;
  const workspace = new PortableWorkspace(image.state, 'read-only');
  const adapter = portableAdapter(source, workspace, configDir);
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
