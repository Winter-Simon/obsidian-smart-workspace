import { bindMachineReceipt } from '../data/machine-sync-store';
import { bindDailyReceipt } from '../data/daily-sidecar-journal';
import { replayDailyChanges, type DailyChange } from '../data/daily-journal-replay';
import type { App, DataAdapter } from 'obsidian';
import { posix } from 'node:path';
import {
  BUSINESS_ROOTS,
  businessFile,
  immutableBusinessFile,
  DAILY,
  DIARY,
  JOURNAL,
  PORTABLE_ROOT,
  TRIAL_ROOT,
  PortableError,
  PROJECTS,
  PROJECTIONS,
  SESSIONS,
} from './format';
import type { PortableWorkspace } from './workspace';
import { EXCHANGE_PATHS } from './shared';
import { machineJournalFolder, replayMachineChanges, type MachineChange } from '../data/machine-journal-replay';
import {
  decodeProjection,
  encodeProjection,
  relativePath,
  validateDiaryFallback,
  validateProjectionRecord,
} from './diary';

const inside = (path: string, root: string) => path === root || path.startsWith(root + '/');
const trial = TRIAL_ROOT.toLowerCase();
// Compare private names using the same separator and case rules as the Windows host.
const storageKey = (path: string) => posix.resolve('/', path.replaceAll('\\', '/')).slice(1).toLowerCase();
// Keep former metadata inert, including when an older caller uses a native path.
const retired = (path: string) => /thought/i.test(path) &&
  /^\.smart-workspace\/(?:(?:thought-library|thought-windows|thoughts)(?:\/|$)|review\/thought-materials\.json$)/.test(storageKey(path));
function reserved(path: string): boolean {
  const key = storageKey(path);
  return inside(key, PORTABLE_ROOT) || inside(key, trial) || inside(key, EXCHANGE_PATHS.visible.toLowerCase());
}
const managed = (path: string) => retired(path) || path === '.smart-workspace/focus' ||
  path === '.smart-workspace/sync' || BUSINESS_ROOTS.some((root) => inside(path, root));
// These old API paths describe one device's caches, never a business event.
function privatePath(path: string, workspace: PortableWorkspace): string | undefined {
  if (!/^\.smart-workspace\/(?:(?:device-state|telemetry)(?:\/[a-z0-9.-]+)?|project-progress-snapshots\.json)$/i.test(path) ||
      storageKey(path) !== path.toLowerCase()) return;
  return workspace.disk.localVaultPath + '/' + path.slice(PORTABLE_ROOT.length + 1);
}
const active = (path: string) => /^\.smart-workspace\/focus\/active-[a-z0-9-]+\.json$/i.test(path);
const writes = new Set([
  'write',
  'append',
  'process',
  'writeBinary',
  'appendBinary',
  'mkdir',
  'trashSystem',
  'trashLocal',
  'rmdir',
  'remove',
  'rename',
  'copy',
  'create',
  'createBinary',
  'createFolder',
  'modify',
  'modifyBinary',
  'delete',
  'trash',
  'renameFile',
  'trashFile',
  'processFrontMatter',
  'createNewMarkdownFile',
]);

export function validateBusinessEntry(path: string, raw: string, workspace: Pick<PortableWorkspace,'get'>): void {
  if (!businessFile(path)) throw new PortableError('invalid');
  if (path.endsWith('.md')) return;
  const data = JSON.parse(raw) as Record<string, unknown>;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new PortableError('invalid');
  if (path === DIARY) validateDiaryFallback(raw);
  if (inside(path, PROJECTIONS)) validateProjectionRecord(raw);
  if (inside(path, PROJECTS)) {
    const weights = data.weights as Record<string, unknown> | undefined;
    if (
      (data.schemaVersion !== 1 && data.schemaVersion !== 2) ||
      !data.projectId ||
      typeof data.projectId !== 'string' ||
      path !== PROJECTS + '/' + data.projectId.replace(/[^A-Za-z0-9._-]/g, '-') + '.json' ||
      !relativePath(data.bodyPath) ||
      !relativePath(data.taskPath) ||
      !Array.isArray(data.metrics) ||
      !Array.isArray(data.records) ||
      !Array.isArray(data.events) ||
      !Array.isArray(data.featuredMetricIds) ||
      !Number.isFinite(weights?.metrics) ||
      !Number.isFinite(weights?.todos)
    )
      throw new PortableError('invalid');
  }
  if (inside(path, DAILY)) {
    if (inside(path, DAILY + '/changes')) {
      const { before, after } = data as Partial<DailyChange<{ date: string }>>;
      if (
        data.schemaVersion !== 1 ||
        typeof data.device !== 'string' ||
        !data.device ||
        !Array.isArray(data.parents) ||
        typeof data.id !== 'string' || !data.id ||
        typeof before?.date !== 'string' || !before.date ||
        before.date !== after?.date ||
        path !== DAILY + '/changes/' + before.date + '/' + data.id + '.json'
      )
        throw new PortableError('invalid');
    } else if ((data.schemaVersion !== 1 && data.schemaVersion !== 2) ||
      typeof data.date !== 'string' || path !== DAILY + '/' + data.date + '.json')
      throw new PortableError('invalid');
  }
  if (inside(path, JOURNAL)) {
    if (
      data.schemaVersion !== 1 ||
      typeof data.source !== 'string' ||
      !businessFile(data.source) ||
      !(inside(data.source, SESSIONS) || inside(data.source, PROJECTS)) ||
      !workspace.get(data.source) ||
      !Array.isArray(data.parents) ||
      !data.before ||
      !data.after ||
      typeof data.id !== 'string' ||
      path !== machineJournalFolder(data.source) + '/' + data.id + '.json'
    )
      throw new PortableError('invalid');
    // A revision is bound to one baseline. Checking only the projected value
    // would let a later correction mask an earlier identity change.
    validateBusinessEntry(data.source, JSON.stringify(data.before), workspace);
    validateBusinessEntry(data.source, JSON.stringify(data.after), workspace);
  }
  if (inside(path, SESSIONS)) {
    if (data.schemaVersion !== 1) throw new PortableError('invalid');
    if (Array.isArray(data.sessions)) {
      if (
        path.slice(SESSIONS.length + 1).includes('/') ||
        data.sessions.some((row: { status?: string }) => !['completed', 'discarded'].includes(row?.status ?? ''))
      )
        throw new PortableError('invalid');
    } else {
      const session = data.session as { id?: unknown; status?: unknown } | undefined;
      const id = data.deleted === true ? data.id : session?.id;
      if (
        typeof id !== 'string' ||
        !path.endsWith('/' + id + '.json') ||
        (data.deleted === true
          ? data.session !== undefined
          : data.deleted || (session?.status !== 'completed' && session?.status !== 'discarded'))
      )
        throw new PortableError('invalid');
    }
  }
}

/** Host methods must keep their native receiver. Only this plugin gets a
 * facade; the user's Vault and third-party synchronization adapters are never patched. */
function scoped<T extends object>(
  target: T,
  overrides: Record<string, unknown>,
  guard: (name: string, args: unknown[]) => void
): T {
  const methods = new Map<PropertyKey, unknown>();
  return new Proxy(target, {
    get(object, key) {
      if (typeof key === 'string' && Object.hasOwn(overrides, key)) return overrides[key];
      const fn = Reflect.get(object, key, object);
      if (typeof fn !== 'function' || key === 'constructor') return fn;
      if (!methods.has(key))
        methods.set(key, (...args: unknown[]): unknown => {
          if (typeof key === 'string' && writes.has(key)) guard(key, args);
          return Reflect.apply(fn as (...values: unknown[]) => unknown, object, args);
        });
      return methods.get(key);
    },
  });
}

export function portableAdapter(host: DataAdapter, workspace: PortableWorkspace, configDir: string): DataAdapter {
  const diaryPath = configDir + '/daily-notes.json';
  // A history query lists one directory per month/day. Walking every
  // virtual file for each of those directories makes long histories quadratic.
  type Listing = { files: Set<string>; folders: Set<string> };
  const directories = new Map<string, Listing>();
  function folder(path: string): Listing {
    const known = directories.get(path);
    if (known) return known;
    const listing: Listing = { files: new Set(), folders: new Set() };
    directories.set(path, listing);
    const at = path.lastIndexOf('/');
    if (at > 0) folder(path.slice(0, at)).folders.add(path);
    return listing;
  }
  function remember(path: string) {
    folder(path.slice(0, path.lastIndexOf('/'))).files.add(path);
  }
  let lastFiles: object | undefined;
  let indexed = 0;
  function refreshDirectories() {
    const files = workspace.filesIdentity;
    // In-place additions may also come from a store that bypasses the
    // adapter. A receive or a compaction replaces the map, even at equal size.
    if (lastFiles === files && indexed === workspace.fileCount) return;
    directories.clear();
    folder('.smart-workspace/focus');
    folder('.smart-workspace/sync');
    for (const path of workspace.paths()) remember(path);
    indexed = workspace.fileCount;
    lastFiles = files;
  }
  // A handoff can invalidate the caller's draft at the last await before write.
  // Replay only the affected journal in cold-open order. Reject a conflict
  // before the disk writer is entered so the verified workspace stays usable.
  function pendingJournal<T>(path: string, raw: string): T[] {
    const dir = path.slice(0, path.lastIndexOf('/'));
    refreshDirectories();
    const names = new Set(directories.get(dir)?.files);
    names.add(path);
    return [...names].sort().map((name) => JSON.parse(name === path ? raw : workspace.get(name)!) as T);
  }
  function checkJournalAppend(path: string, raw: string) {
    if (inside(path, DAILY + '/changes')) {
      const date = posix.basename(posix.dirname(path));
      const seed = workspace.get(DAILY + '/' + date + '.json');
      const changes = pendingJournal<DailyChange<{ date: string }>>(path, raw);
      replayDailyChanges(date, seed === undefined ? null : JSON.parse(seed), changes);
    } else if (inside(path, JOURNAL)) {
      const { source } = JSON.parse(raw) as MachineChange<object>;
      const changes = pendingJournal<MachineChange<object>>(path, raw);
      replayMachineChanges(source, JSON.parse(workspace.get(source)!), changes);
    }
  }
  const guard = (name: string, args: unknown[]) => {
    workspace.check();
    for (const path of args.slice(0, name === 'rename' || name === 'copy' ? 2 : 1)) {
      if (typeof path === 'string' && (managed(path) || reserved(path)))
        throw new PortableError('changed');
    }
  };
  const adapter = scoped(
    host,
    {
      async exists(path: string) {
        if (path === PORTABLE_ROOT) return true;
        if (path === diaryPath && workspace.get(DIARY) !== undefined) return true;
        const local = privatePath(path, workspace);
        if (local) return host.exists(local);
        if (active(path)) return workspace.disk.readPrivate('active.json') !== undefined;
        if (managed(path)) refreshDirectories();
        return managed(path) ? workspace.get(path) !== undefined || directories.has(path) : host.exists(path);
      },
      async list(path: string) {
        const local = privatePath(path, workspace);
        if (local) {
          const listing = await host.list(local);
          const restore = (name: string) => path + '/' + posix.basename(name);
          return { files: listing.files.map(restore), folders: listing.folders.map(restore) };
        }
        if (!managed(path)) return host.list(path);
        refreshDirectories();
        const children = directories.get(path);
        return children
          ? { files: [...children.files].sort(), folders: [...children.folders].sort() }
          : { files: [], folders: [] };
      },
      async read(path: string) {
        if (path === diaryPath && workspace.get(DIARY) !== undefined && !(await host.exists(path)))
          return workspace.get(DIARY)!;
        if (active(path)) return workspace.disk.readPrivate('active.json') ?? 'null';
        if (!managed(path)) return host.read(privatePath(path, workspace) ?? path);
        const value = workspace.get(path);
        if (value === undefined) throw new PortableError('incomplete');
        return inside(path, PROJECTIONS) ? decodeProjection(value, host) : value;
      },
      async stat(path: string) {
        if (!managed(path)) return host.stat(privatePath(path, workspace) ?? path);
        refreshDirectories();
        const value = workspace.get(path);
        return value === undefined && !directories.has(path)
          ? null
          : {
              type: value === undefined ? 'folder' : 'file',
              ctime: 0,
              mtime: 0,
              size: value === undefined ? 0 : Buffer.byteLength(value),
            };
      },
      async mkdir(path: string) {
        if (retired(path)) throw new PortableError('invalid');
        const local = privatePath(path, workspace);
        if (local) { workspace.check(); return host.mkdir(local); }
        if (!managed(path)) {
          guard('mkdir', [path]);
          return host.mkdir(path);
        }
        workspace.check();
        refreshDirectories();
        folder(path);
      },
      async append(path: string, raw: string, options?: Parameters<DataAdapter['append']>[2]) {
        const local = privatePath(path, workspace);
        if (!local) guard('append', [path]);
        else workspace.check();
        return host.append(local ?? path, raw, options);
      },
      async remove(path: string) {
        const local = privatePath(path, workspace);
        if (!local) guard('remove', [path]);
        else workspace.check();
        return host.remove(local ?? path);
      },
      async write(path: string, raw: string, options?: unknown) {
        const local = privatePath(path, workspace);
        if (local) { workspace.check(); return host.write(local, raw, options as Parameters<DataAdapter['write']>[2]); }
        if (active(path)) {
          workspace.disk.savePrivate('active.json', raw);
          return;
        }
        if (!managed(path)) {
          guard('write', [path]);
          return host.write(path, raw, options as Parameters<DataAdapter['write']>[2]);
        }
        if (inside(path, PROJECTIONS)) raw = encodeProjection(raw);
        validateBusinessEntry(path, raw, workspace);
        // Session baselines and machine revisions are immutable. Corrections
        // and deletions also enter via the journal with their original identities.
        if (
          immutableBusinessFile(path) &&
          workspace.get(path) !== undefined &&
          workspace.get(path) !== raw
        )
          throw new PortableError('conflict');
        checkJournalAppend(path, raw);
        const current = lastFiles === workspace.filesIdentity && indexed === workspace.fileCount;
        workspace.put(path, raw);
        if (current && lastFiles === workspace.filesIdentity) {
          remember(path);
          indexed = workspace.fileCount;
        }
      },
    },
    guard
  );
  bindMachineReceipt(adapter,(path,content) => workspace.confirmsCorrection(path,content));
  bindDailyReceipt(adapter,(path,content) => workspace.confirmsDaily(path,content));
  return adapter;
}

export function portableApp(host: App, adapter: DataAdapter, workspace: PortableWorkspace): App {
  const check = () => workspace.check();
  const vault = scoped(host.vault, { adapter }, check);
  const fileManager = host.fileManager && scoped(host.fileManager, {}, check);
  return scoped(host, { vault, fileManager }, check);
}
