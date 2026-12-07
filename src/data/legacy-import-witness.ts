import { createHash } from 'node:crypto';
import type { DataAdapter } from 'obsidian';
import { listMachineJournalPaths } from './machine-sync-store';
import { machineJournalFolder } from './machine-journal-replay';
export interface LegacyImportScope { backupFolder: string; storePath: string; label: string; }
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const folder = (source: string, scope: LegacyImportScope) => `${scope.backupFolder}/imports/${hash(source)}`;
const observedImports = new WeakMap<object, Set<string>>();
interface Witness { version: 1; sourcePath: string; sourceSha256: string; backupPath: string; files: Array<{ path: string; sha256: string }>; }
/** Import evidence only; never a second business fact store or an active Todo source. */
export async function readLegacyImportWitness(adapter: DataAdapter, source: string, scope: LegacyImportScope): Promise<string | null> {
  const dir = folder(source, scope), sourceKey = JSON.stringify([scope.storePath, scope.backupFolder, source]);
  if (!await adapter.exists(dir)) {
    if (observedImports.get(adapter)?.has(sourceKey)) throw new Error(`Previously verified ${scope.label} import evidence is missing`);
    return null;
  }
  let fingerprint: string | undefined, backup: string | null = null;
  for (const path of (await adapter.list(dir)).files.sort()) {
    if (!path.startsWith(dir + '/') || !/^complete-[a-f0-9]{64}\.json$/.test(path.slice(dir.length + 1))) throw new Error(`Unexpected ${scope.label} import evidence`);
    const raw = await adapter.read(path), proof = JSON.parse(raw) as Witness;
    if (path !== `${dir}/complete-${hash(raw)}.json` || proof.version !== 1 || proof.sourcePath !== source || !/^[a-f0-9]{64}$/.test(proof.sourceSha256)
      || typeof proof.backupPath !== 'string' || !proof.backupPath.startsWith(scope.backupFolder + '/') || proof.backupPath.split('/').some(part => !part || part === '..' || part === '.') || !Array.isArray(proof.files))
      throw new Error(`Invalid ${scope.label} import evidence`);
    if (fingerprint && fingerprint !== proof.sourceSha256) throw new Error(`Conflicting ${scope.label} import snapshots`);
    fingerprint = proof.sourceSha256;
    const namespace = machineJournalFolder(scope.storePath);
    for (const file of proof.files) {
      const allowed = file.path === proof.backupPath || file.path === scope.storePath || (file.path.startsWith(namespace + '/') && /^[a-z0-9-]{12,100}\.json$/i.test(file.path.slice(namespace.length + 1)));
      if (!allowed || !/^[a-f0-9]{64}$/.test(file.sha256) || !await adapter.exists(file.path) || hash(await adapter.read(file.path)) !== file.sha256)
        throw new Error(`${scope.label} import evidence is missing or changed; await complete sync`);
    }
    if (!proof.files.some(file => file.path === proof.backupPath && file.sha256 === proof.sourceSha256)) throw new Error(`${scope.label} import backup is unbound`);
    backup = proof.backupPath;
  }
  if (backup) {
    const known = observedImports.get(adapter) ?? new Set<string>(); known.add(sourceKey); observedImports.set(adapter, known);
  } else if (observedImports.get(adapter)?.has(sourceKey)) throw new Error(`Previously verified ${scope.label} import evidence is missing`);
  return backup;
}
export async function publishLegacyImportWitness(adapter: DataAdapter, source: string, sourceRaw: string, backupPath: string, scope: LegacyImportScope): Promise<void> {
  const paths = [backupPath, ...await listMachineJournalPaths(adapter, scope.storePath)];
  if (await adapter.exists(scope.storePath)) paths.push(scope.storePath);
  const files: Witness['files'] = [];
  for (const path of [...new Set(paths)].sort()) files.push({ path, sha256: hash(await adapter.read(path)) });
  const proof: Witness = { version: 1, sourcePath: source, sourceSha256: hash(sourceRaw), backupPath, files };
  const raw = JSON.stringify(proof), dir = folder(source, scope);
  for (const path of [scope.backupFolder + '/imports', dir]) if (!await adapter.exists(path)) await adapter.mkdir(path);
  const path = `${dir}/complete-${hash(raw)}.json`;
  if (await adapter.exists(path)) { if (await adapter.read(path) !== raw) throw new Error(`Conflicting ${scope.label} import evidence bytes`); }
  else await adapter.write(path, raw);
  await readLegacyImportWitness(adapter, source, scope);
}
