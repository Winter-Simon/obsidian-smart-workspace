import { lstat, mkdir, open, readFile, readdir, realpath, rename } from 'node:fs/promises';
import { readFile as readNativeFile, realpath as resolvePhysicalPath } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readWindowsMachineFailureDomain } from '../todo/windows-machine-identity.mjs';
import { promisify } from 'node:util';
import { canonical } from '../todo/model';
import { TodoFileLog, TODO_DATA_ROOT, emptyTodoTrustBinding, type TodoFileAdapter } from '../todo/file-log';
import { LEGACY_TODO_DATA_ROOT, migrateTodoPaths, VERSIONED_TODO_DATA_ROOT } from '../todo/storage-paths';
import { publishFreshTodoGeneration } from '../todo/fresh-generation';
import { openEvidenceJournal, JOURNAL_DIRECTORY } from '../todo/evidence-journal';
import { readEvidenceInParallel } from '../todo/evidence-io';
import { OsTodoConfirmationAuthority, provisionOsTodoAuthority } from '../todo/os-confirmation-authority';
import { TodoWorkspaceRuntime } from '../todo/workspace-runtime';
import { validateAuthorityIdentity, type TodoAuthorityIdentity } from '../todo/confirmation-authority';

export const singleMachineTodoPluginId = 'smart-workspace-desktop';
const nativeRealpath = promisify(resolvePhysicalPath.native);
const readEvidenceBytes = promisify(readNativeFile);
const evidenceGroupName = /^[a-f0-9]{64}$/;
const evidenceFileName = /^[a-f0-9]{64}\.json$/;



interface Configuration {
  evidenceLayout?: 'journal-v1';
  version: 1;
  mode: 'single-machine';
  vaultRoot: string;
  pluginId: typeof singleMachineTodoPluginId;
  generationId: string;
  deviceId: string;
  identity: TodoAuthorityIdentity;
}


function samePath(a: string, b: string): boolean {
  return resolve(a).toLocaleLowerCase() === resolve(b).toLocaleLowerCase();
}

async function pathStat(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function assertNoLinkedPath(root: string, target: string, expected: 'directory' | 'file' | null = null): Promise<void> {
  const rel = relative(root, target);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    throw Error('Vault path escaped its exact Vault root');
  let current = root;
  const parts = rel.split(sep);
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    const stat = await pathStat(current);
    if (!stat) break;
    if (stat.isSymbolicLink()) throw Error('Linked vault path refused');
    if (index < parts.length - 1 && !stat.isDirectory()) throw Error('Vault path component is not a directory');
    if (index === parts.length - 1 && expected === 'directory' && !stat.isDirectory()) throw Error('Expected vault directory');
    if (index === parts.length - 1 && expected === 'file' && !stat.isFile()) throw Error('Expected vault file');
  }
}

async function ensureAdapterDirectory(adapter: TodoFileAdapter, root: string, relativePath: string): Promise<void> {
  const parts = relativePath.split('/');
  let current = '';
  for (const part of parts) {
    current = current ? current + '/' + part : part;
    const absolute = join(root, ...current.split('/'));
    await assertNoLinkedPath(root, absolute);
    if (!await adapter.exists(current)) {
      try { await adapter.mkdir(current); }
      catch (error) { if (!await adapter.exists(current)) throw error; }
    }
    await assertNoLinkedPath(root, absolute, 'directory');
    if (!await adapter.exists(current)) throw Error('Vault directory creation was not observable');
  }
}

async function writeSynced(path: string, raw: string): Promise<void> {
  const handle = await open(path, 'wx');
  try { await handle.writeFile(raw, 'utf8'); await handle.sync(); }
  finally { await handle.close(); }
}

/** Read evidence directly from a previously verified local Vault root.
 * TodoFileLog still checks the manifest, every evidence byte and the authority. */
export function localEvidenceReader(root: string, writer: TodoFileAdapter, source = TODO_DATA_ROOT): TodoFileAdapter {
  if (![TODO_DATA_ROOT, VERSIONED_TODO_DATA_ROOT, LEGACY_TODO_DATA_ROOT].includes(source))
    throw Error('Unknown Todo evidence root');
  const physical = (path: string) => {
    if (path !== TODO_DATA_ROOT && !path.startsWith(TODO_DATA_ROOT + '/')) throw Error('Unexpected Todo namespace');
    return source + path.slice(TODO_DATA_ROOT.length);
  };
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  async function evidencePath(path: string): Promise<string> {
    if (!path.startsWith(TODO_DATA_ROOT + '/') || (/[\\:]/.test(path) || path.includes("\0")) ||
        path.split('/').some(segment => segment === '' || segment === '.' || segment === '..'))
      throw Error('Vault evidence path escaped the isolated Todo namespace');
    const target = resolve(root, physical(path));
    if (!samePath(await nativeRealpath(target), target)) throw Error('Linked vault evidence path refused');
    return target;
  }
  return {
    localEvidenceReads: true,
    exists: path => writer.exists(physical(path)),
    mkdir: writer.mkdir.bind(writer),
    write: writer.write.bind(writer),
    rename: writer.rename.bind(writer),
    async read(path) {
      return utf8.decode(await readEvidenceBytes(await evidencePath(path)));
    },
    async list(path) {
      const entries = await readdir(await evidencePath(path), { withFileTypes: true });
      const files: string[] = [], folders: string[] = [];
      for (const entry of entries) {
        if (entry.isFile()) files.push(path + '/' + entry.name);
        else if (entry.isDirectory()) folders.push(path + '/' + entry.name);
        else throw Error('Unsupported or linked vault evidence member');
      }
      return { files, folders };
    },
    async listEvidenceFiles(path) {
      // At most eight group scans per tree; FileLog reads three trees concurrently.
      const absolute = await evidencePath(path);
      const groups = await readdir(absolute, { withFileTypes: true });
      const unexpected = () => Error('Unexpected, nested or linked Todo evidence member');
      if (groups.some(entry => !entry.isDirectory() || !evidenceGroupName.test(entry.name))) throw unexpected();
      const files = await readEvidenceInParallel(groups, async group => {
        const folder = `${path}/${group.name}`;
        // Reject links in the directory entries and verify each file's physical path again in read().
        const entries = await readdir(join(absolute, group.name), { withFileTypes: true });
        return entries.map(entry => {
          if (!entry.isFile() || !evidenceFileName.test(entry.name)) throw unexpected();
          return `${folder}/${entry.name}`;
        });
      });
      return files.flat();
    },
  };
}

function configuration(value: unknown, root: string, profile: ReturnType<typeof storageProfile>): Configuration {
  const config = value as Configuration;
  validateAuthorityIdentity(config?.identity);
  if (!config || config.version !== 1 || config.mode !== profile.mode || !samePath(config.vaultRoot, root) ||
      config.pluginId !== profile.pluginId || config.deviceId !== profile.deviceId ||
      typeof config.generationId !== 'string' || config.generationId !== config.identity.binding.generationId ||
      config.identity.failureDomainId !== profile.failureDomainId || !config.identity.binding.storeId ||
      canonical(config) !== canonical({
        version: 1, mode: profile.mode, vaultRoot: root, pluginId: profile.pluginId, generationId: config.generationId,
        ...(profile.mode === 'single-machine' && config.evidenceLayout === 'journal-v1' ? {evidenceLayout: config.evidenceLayout} : {}),
        deviceId: profile.deviceId, identity: config.identity
      })) throw Error('Invalid or mismatched vault environment identity');
  return config;
}

export function singleMachineTodoAuthorityDirectory(root: string): string {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA)
    throw Error('Single-machine Todo storage requires the local Windows profile');
  const key = createHash('sha256').update(resolve(root).toLowerCase()).digest('hex');
  return join(process.env.LOCALAPPDATA, 'SmartWorkSpace', 'SingleMachineTodo', key);
}

function storageProfile(root: string) {
  const localDomain = readWindowsMachineFailureDomain();
  return { mode: 'single-machine' as const, pluginId: singleMachineTodoPluginId as typeof singleMachineTodoPluginId, deviceId: localDomain,
    dataFailureDomainId: localDomain, failureDomainId: localDomain,
    authorityDirectory: singleMachineTodoAuthorityDirectory(root) };
}

/** The normal legacy startup flattens old paths in place. An upgrade instead
 * selects one source and presents its original bytes to the same verifier. */
async function inspectionRoot(root: string): Promise<string> {
  const candidates: string[] = [];
  for (const path of [TODO_DATA_ROOT, VERSIONED_TODO_DATA_ROOT, LEGACY_TODO_DATA_ROOT]) {
    const folder = join(root,path);
    await assertNoLinkedPath(root,folder,'directory');
    if (!await pathStat(folder)) continue;
    const names = await readdir(folder);
    if (names.some(name => path !== TODO_DATA_ROOT || name !== 'v1')) candidates.push(path);
  }
  if (candidates.length !== 1) throw Error('Missing or conflicting legacy Todo locations');
  return candidates[0];
}

export async function openDesktopTodoEnvironment(options: {
  adapter: TodoFileAdapter;
  vaultRoot: string;
  configDir: string;
  pluginId: string;
  /** Portable upgrade reads an existing confirmed store without initializing one. */
  inspection?: boolean;
}) {
  const root = resolve(options.vaultRoot);
  const rootStat = await pathStat(root);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink() || !samePath(await realpath(root), root))
    throw Error('Vault root must be a real, non-linked directory');

  const profile = storageProfile(root);
  if (options.pluginId !== profile.pluginId) throw Error('Unknown Todo plugin identity is not allowlisted for this storage policy');
  const pluginDirectory = resolve(root, options.configDir, 'plugins', profile.pluginId);
  await assertNoLinkedPath(root, pluginDirectory, 'directory');
  if (!await pathStat(pluginDirectory)) throw Error('Vault candidate plugin directory is missing');
  const source = options.inspection ? await inspectionRoot(root) : TODO_DATA_ROOT;
  const dataDirectory = join(root,source);
  const authorityDirectory = profile.authorityDirectory;
  const authorityParent = resolve(authorityDirectory, '..');
  const authorityRoot = resolve(process.env.LOCALAPPDATA!);
  const environmentPath = join(pluginDirectory, 'environment.json');
  await assertNoLinkedPath(root, dataDirectory, 'directory');
  await assertNoLinkedPath(authorityRoot, authorityDirectory, 'directory');
  await assertNoLinkedPath(root, environmentPath, 'file');

  if (!options.inspection) await migrateTodoPaths(root, async () => {
    const config = configuration(JSON.parse(await readFile(environmentPath, 'utf8')), root, profile);
    const identityPath = join(authorityDirectory, 'identity.json');
    await assertNoLinkedPath(authorityRoot, identityPath, 'file');
    if (canonical(JSON.parse(await readFile(identityPath, 'utf8'))) !== canonical(config.identity))
      throw Error('Todo migration requires the matching local authority');
    return config.generationId;
  });
  const dataExists = await options.adapter.exists(source);
  const hasData = dataExists && (await readdir(dataDirectory)).length > 0;
  const authorityExists = Boolean(await pathStat(authorityDirectory));
  const environmentExists = Boolean(await pathStat(environmentPath));
  if (options.inspection && (!hasData || !authorityExists))
    throw Error('Legacy upgrade requires a complete locally verified workspace');
  let config: Configuration;
  let created = false;
  if (environmentExists) {
    const raw = await readFile(environmentPath, 'utf8');
    config = configuration(JSON.parse(raw), root, profile);
    if (raw !== canonical(config)) throw Error('Noncanonical vault environment identity');
  } else if (authorityExists) {
    const identityPath = join(authorityDirectory, 'identity.json');
    await assertNoLinkedPath(authorityRoot, identityPath, 'file');
    const identity: unknown = JSON.parse(await readFile(identityPath, 'utf8'));
    validateAuthorityIdentity(identity);
    const useJournal = !hasData || Boolean(await pathStat(join(dataDirectory, JOURNAL_DIRECTORY)));
    config = configuration({
      ...(useJournal ? { evidenceLayout: 'journal-v1' } : {}),
      version: 1, mode: profile.mode, vaultRoot: root, pluginId: profile.pluginId,
      generationId: identity.binding.generationId, deviceId: profile.deviceId, identity
    }, root, profile);
  } else {
    if (hasData) throw Error('库中已有待办数据，但缺少本机确认记录，请恢复对应备份。');
    await mkdir(authorityParent, { recursive: true });
    await assertNoLinkedPath(authorityRoot, authorityParent, 'directory');
    await ensureAdapterDirectory(options.adapter, root, TODO_DATA_ROOT);
    const generationId = 'local-v1-' + randomUUID().replace(/-/g, '').slice(0, 12);
    await publishFreshTodoGeneration(options.adapter, { generationId });
    const binding = await emptyTodoTrustBinding(options.adapter, generationId, 'local-store-' + randomUUID());
    const authority = await provisionOsTodoAuthority({
      dataDirectory, directory: authorityDirectory, dataFailureDomainId: profile.dataFailureDomainId,
      failureDomainId: profile.failureDomainId, binding, confirmationScope: 'single-machine'
    });
    await mkdir(join(dataDirectory, JOURNAL_DIRECTORY));
    config = { evidenceLayout: 'journal-v1', version: 1, mode: profile.mode, vaultRoot: root,
      pluginId: profile.pluginId, generationId, deviceId: profile.deviceId, identity: authority.identity };
    created = true;
  }

  if (!created && !hasData) {
    // The vault root exists even after removing an empty store. Check the original
    // authority before creating any files in the vault.
    await assertNoLinkedPath(authorityRoot, join(authorityDirectory, 'identity.json'), 'file');
    await assertNoLinkedPath(authorityRoot, join(authorityDirectory, 'state.json'), 'file');
    const previous = await new OsTodoConfirmationAuthority(root, authorityDirectory, config.identity).read();
    if (previous.sequence !== 0) throw Error('本机记录显示已有待办写入，但库中缺少待办数据，请恢复对应备份。');
    await ensureAdapterDirectory(options.adapter, root, TODO_DATA_ROOT);
    await publishFreshTodoGeneration(options.adapter, { generationId: config.generationId });
    const verified = await emptyTodoTrustBinding(options.adapter, config.generationId, config.identity.binding.storeId);
    if (canonical(verified) !== canonical(config.identity.binding)) throw Error('待办初始版本与本机确认记录不符。');
    if (config.evidenceLayout) await ensureAdapterDirectory(options.adapter, root, TODO_DATA_ROOT + '/' + JOURNAL_DIRECTORY);
  }
  await assertNoLinkedPath(root, dataDirectory, 'directory');
  await assertNoLinkedPath(authorityRoot, authorityDirectory, 'directory');
  await assertNoLinkedPath(authorityRoot, join(authorityDirectory, 'identity.json'), 'file');
  await assertNoLinkedPath(authorityRoot, join(authorityDirectory, 'state.json'), 'file');
  const authority = new OsTodoConfirmationAuthority(dataDirectory, authorityDirectory, config.identity);
  const evidence = localEvidenceReader(root, options.adapter, source);
  const journalDirectory = join(dataDirectory,JOURNAL_DIRECTORY);
  await assertNoLinkedPath(root, journalDirectory, 'directory');
  if (config.evidenceLayout) evidence.journal = openEvidenceJournal(journalDirectory);
  else if (await pathStat(journalDirectory)) throw Error('Unexpected evidence journal in loose environment');
  const localFile = async (path: string) => {
    if (!path.startsWith(TODO_DATA_ROOT + '/') || (/[\\:]/.test(path) || path.includes("\0")) ||
        path.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
      throw Error('Todo write escaped its namespace');
    }
    const file = resolve(root, path);
    await assertNoLinkedPath(root, file, 'file');
    return file;
  };
  evidence.write = async (path, value) => writeSynced(await localFile(path), value);
  evidence.rename = async (from, to) => rename(await localFile(from), await localFile(to));
  if (options.inspection) {
    const blocked = async (): Promise<never> => { throw Error('Read-only legacy inspection'); };
    evidence.mkdir = evidence.write = evidence.rename = blocked;
    if (evidence.journal) evidence.journal.publish = blocked;
  }
  const log = new TodoFileLog(evidence, config.generationId, {
    storeId: config.identity.binding.storeId, dataFailureDomainId: profile.dataFailureDomainId, authority,
    confirmationScope: 'single-machine'
  });
  const runtime = await TodoWorkspaceRuntime.open({ mode: 'single-machine',
    log, deviceId: profile.deviceId });
  // Publish the recovered binding only after replay agrees with the machine's evidence.
  if (!environmentExists && !options.inspection) {
    try { await writeSynced(environmentPath, canonical(config)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' ||
          await readFile(environmentPath, 'utf8') !== canonical(config)) throw error;
    }
  }
  return { root, generationId: config.generationId, created, runtime };
}
