import {
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { knownTips } from './lineage';
import { EXCHANGE_DIR, EXCHANGE_HEADER, EXCHANGE_PATHS, EXCHANGE_SECTIONS, type ExchangeLocation } from './shared';
import type { Frontier } from './async/protocol';
import { JOURNAL_BYTES } from './snapshot-pages';
import { canonical } from '../todo/model';
import { archiveIndex, useArchiveIndex } from '../todo/archive';
import { normalizeDiaryFolder } from '../settings/diary-folder';
import { isBrandingImagePath } from '../data/branding';
import { readWindowsMachineFailureDomain } from '../todo/windows-machine-identity.mjs';
import {
  checkLineage,
  hash,
  PORTABLE_ROOT,
  PREVIEW_ROOT,
  TRIAL_ROOT,
  PortableError,
  seal,
  text,
  workspaceId,
} from './format';
import {
  createNamed,
  member,
  namedMember,
  readProjection,
  readStoredManifest as readManifest,
  updateNamed,
  type Image,
  type Writer,
  type Mutation,
  type StoredManifest as Manifest,
} from './json-store';

export type { Image } from './json-store';
type Local = { folder: string; deviceId: string; image: Image; receipt: string };
type TransferPaths = { root: string; live: string; preview: string; trial: string };
type Profile = { privateRoot: string; index: string };
type Locations = TransferPaths & Profile & { plugin: string; deviceKey: string; preferences: string };
type LocalRecord = Record<string, unknown>;
type CutRecord = { from: string; to: string };
export type PrivateFile = 'preferences.json' | 'device.json' | 'active.json';
export type PairedWrite = { name: Exclude<PrivateFile, 'active.json'>; raw: string };
export type ProfileSeed = Partial<Record<PrivateFile, string>>;
const MANIFEST = 'manifest.json';
const RECEIPT = 'verified.json';
const OLD_PAUSE = 'standby.json';
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function stat(path: string) {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    if (!absent(error)) throw error;
  }
}
function checkDir(path: string, known?: Stamp): Stamp {
  const info = stat(path);
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new PortableError('invalid');
  if (known?.ino) {
    if (known.dev !== info.dev || known.ino !== info.ino) throw new PortableError('changed');
  } else if (relative(path, realpathSync.native(path))) throw new PortableError('invalid');
  return info;
}
function mkdir(path: string): void {
  if (!stat(path)) {
    try {
      mkdirSync(path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  checkDir(path);
}
function realFile(path: string) {
  const info = stat(path);
  if (!info?.isFile() || info.isSymbolicLink() || info.nlink !== 1n) throw new PortableError('invalid');
  return info;
}
// A cache belongs to one inspection only. Re-check the real file identity
// at admission, and reread whenever the bytes might have changed. Manifests,
// receipts and the final shared-folder verification are never cached.
type CheckedFile = { stamp: Stamp; bytes: Buffer };
type Inspection = Map<string, CheckedFile>;
function read(path: string, inspection?: Inspection): Buffer {
  const info = realFile(path);
  const previous = inspection?.get(path);
  if (previous && sameFile(previous.stamp, info)) return previous.bytes;
  const result = readStamped(path, info);
  inspection?.set(path, result);
  return result.bytes;
}
function readStamped(path: string, info = realFile(path)): CheckedFile {
  const fd = openSync(path, 'r');
  try {
    const file = fstatSync(fd, { bigint: true });
    if (!file.isFile() || file.dev !== info.dev || file.ino !== info.ino || file.nlink !== 1n)
      throw new PortableError('changed');
    const bytes = readFileSync(fd);
    const end = realFile(path);
    if (
      file.ino !== end.ino ||
      file.dev !== end.dev ||
      file.ctimeNs !== end.ctimeNs ||
      file.mtimeNs !== end.mtimeNs ||
      BigInt(bytes.length) !== end.size
    )
      throw new PortableError('changed');
    return { stamp: end, bytes };
  } finally {
    closeSync(fd);
  }
}
function writeExclusive(path: string, value: string | Buffer): void {
  const fd = openSync(path, 'wx');
  let failed: Stamp | undefined;
  try {
    try {
      writeFileSync(fd, value);
      fsyncSync(fd);
    } catch (error) {
      failed = fstatSync(fd, { bigint: true });
      throw error;
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    // An orphaned, unlisted document blocks a later handoff. Remove only
    // our own failed creation, never a replacement delivered by another writer.
    if (failed?.ino) {
      try {
        checkDir(dirname(path));
        const { bytes, stamp } = readStamped(path);
        if (
          failed.dev === stamp.dev && failed.ino === stamp.ino && failed.size === stamp.size &&
          Buffer.from(value).subarray(0, bytes.length).equals(bytes) && sameFile(stamp, realFile(path))
        ) unlinkSync(path);
      } catch {
        // If ownership is uncertain, retain the file and the original error.
      }
    }
    throw error;
  }
}
function fresh(path: string, value: string | Buffer): void {
  writeExclusive(path, value);
  if (!read(path).equals(Buffer.from(value))) throw new PortableError('changed');
}

// Read a staged replacement back through its exclusive handle after the
// flush. Each final pathname is still opened and verified after the rename.
function prepareReplacement(fd: number, value: Buffer): Stamp {
  writeFileSync(fd, value);
  fsyncSync(fd);
  const stamp = fstatSync(fd, { bigint: true });
  if (!stamp.isFile() || stamp.nlink !== 1n || stamp.size !== BigInt(value.length)) throw new PortableError('changed');
  const bytes = Buffer.allocUnsafe(Math.min(value.length, 64 * 1024));
  for (let offset = 0; offset < value.length;) {
    const count = readSync(fd, bytes, 0, Math.min(bytes.length, value.length - offset), offset);
    if (!count || !bytes.subarray(0, count).equals(value.subarray(offset, offset + count)))
      throw new PortableError('changed');
    offset += count;
  }
  return stamp;
}

type PreparedFile = CheckedFile & { temp: string };

/** Flush the replacements together, outside the transfer directory. Publication
 * still proceeds one file at a time and verifies every final pathname. */
class Replacements {
  private readonly pending = new Map<string, PreparedFile>();
  private directory?: Stamp;
  constructor(private readonly staging: string) {}

  prepare(path: string, bytes: Buffer): void {
    const existing = this.pending.get(path);
    if (existing) {
      if (!existing.bytes.equals(bytes)) throw new PortableError('changed');
      return;
    }
    // Pin just this private staging directory for a synchronous batch.
    // lstat precedes each creation. Resolve the full path again at publication.
    this.directory = checkDir(this.staging, this.directory);
    const temp = join(this.staging, '.sw-write-' + randomUUID() + '.tmp');
    const fd = openSync(temp, 'wx+');
    try {
      // Register ownership even if a short write or flush fails.
      const file: PreparedFile = { temp, stamp: fstatSync(fd, { bigint: true }), bytes };
      this.pending.set(path, file);
      file.stamp = prepareReplacement(fd, bytes);
    } finally {
      closeSync(fd);
    }
  }

  private checkStage({ temp, stamp, bytes }: PreparedFile): void {
    const current = realFile(temp);
    // Some file systems finalize timestamps at close. Verify the bytes again
    // if the stamp changed, and never install a substituted file.
    if (stamp.dev !== current.dev || stamp.ino !== current.ino ||
        (!sameFile(stamp, current) && !read(temp).equals(bytes))) throw new PortableError('changed');
  }

  checkPrepared(): void {
    for (const file of this.pending.values()) this.checkStage(file);
  }

  install(path: string, previous: Buffer | undefined, next: Buffer, stamps?: Map<string, Stamp>): void {
    this.publish(path, previous, next);
    const { stamp, bytes } = readStamped(path);
    if (!bytes.equals(next)) throw new PortableError('changed');
    stamps?.set(path, stamp);
  }

  // Manifest publication is followed directly by verifyLive, which reads
  // the final manifest and checks the entire new set of shared members.
  publish(path: string, previous: Buffer | undefined, next: Buffer): void {
    this.prepare(path, next);
    const file = this.pending.get(path)!;
    checkDir(this.staging);
    this.checkStage(file);
    if (dirname(path) !== this.staging) checkDir(dirname(path));
    if (previous === undefined ? stat(path) : !read(path).equals(previous)) throw new PortableError('changed');
    renameSync(file.temp, path);
    this.pending.delete(path);
  }

  discard(): void {
    for (const { temp, stamp } of this.pending.values()) {
      if (!stamp.ino) continue;
      try {
        checkDir(this.staging);
        const current = realFile(temp);
        if (current.dev === stamp.dev && current.ino === stamp.ino) unlinkSync(temp);
      } catch {
        // A missing or inaccessible temporary file cannot select a revision.
      }
    }
  }
}

function withReplacements<T>(folder: string, work: (files: Replacements) => T): T {
  const files = new Replacements(folder);
  try {
    return work(files);
  } finally {
    files.discard();
  }
}

function replace(folder: string, name: string, previous: Buffer | undefined, next: Buffer, staging = dirname(folder)): void {
  withReplacements(staging, (files) => files.install(join(folder, name), previous, next));
}
// Prepare a normal vault attachment without changing a legacy source. The
// caller repeats inspection and only publishes after validating all domains.
export function captureArtwork(root: string, configDir: string, path: unknown) {
  if (typeof path !== 'string' || !/^\.smart-workspace\/assets\/quick-capture\/[^/]+$/i.test(path) ||
      !isBrandingImagePath(path) || normalizeDiaryFolder(path) !== path) return;
  const source = join(root, path);
  // A missing decorative image must not block the entire workspace. Keep
  // the old reference in the archive and reserve an ordinary attachment path.
  const bytes = stat(source) ? read(source) : undefined;
  if (bytes) checkDir(dirname(source));
  const digest = hash(bytes ?? path);
  const app = join(root, configDir, 'app.json');
  let folder: string | undefined;
  if (stat(app)) {
    try { folder = normalizeDiaryFolder((JSON.parse(text(read(app))) as LocalRecord).attachmentFolderPath); }
    catch { /* The user's attachment setting is optional. */ }
  }
  if (!folder || folder.split('/').some(item => item.startsWith('.') || /[ .]$/.test(item)) ||
      folder.toLowerCase().split('/')[0] === TRIAL_ROOT.toLowerCase()) folder = 'Attachments';
  const parts = [...folder.split('/'), 'Smart WorkSpace'];
  const suffix = path.slice(path.lastIndexOf('.')).toLowerCase();
  const parent = join(root, ...parts);
  let name = 'identity' + suffix;
  for (let i = 0; i < 100; i++) {
    const candidate = join(parent, name);
    if (!stat(candidate) || (bytes && read(candidate).equals(bytes))) {
      const target = [...parts, name].join('/');
      return {
        source: path, target, digest,
        install() {
          if (!bytes) {
            if (stat(source) || stat(candidate)) throw new PortableError('changed');
            return;
          }
          checkDir(dirname(source));
          if (!read(source).equals(bytes)) throw new PortableError('changed');
          let current = root;
          for (const part of parts) { current = join(current, part); mkdir(current); }
          if (!stat(candidate)) fresh(candidate, bytes);
          if (!read(candidate).equals(bytes)) throw new PortableError('changed');
        },
      };
    }
    name = 'identity-' + digest.slice(0, 12) + (i ? '-' + i : '') + suffix;
  }
  throw new PortableError('conflict');
}

function sameOrInside(parent: string, path: string): boolean {
  const r = relative(parent, path);
  return !r || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep));
}
function transferPaths(root: string): TransferPaths {
  return { root, live: join(root, PORTABLE_ROOT), preview: join(root, PREVIEW_ROOT), trial: join(root, TRIAL_ROOT) };
}

// A user may already have a folder with this display name. Never claim it on
// the name alone. Fragments can precede the header on a receiving computer.
export function hasStandardExchange(root: string): boolean {
  const folder = join(root, EXCHANGE_PATHS.visible);
  const entry = stat(folder);
  if (!entry) return false;
  if (entry.isSymbolicLink()) throw new PortableError('invalid');
  if (!entry.isDirectory()) return false;
  const header = join(folder, EXCHANGE_HEADER);
  if (stat(header)) {
    const stamp = realFile(header);
    if (stamp.size < 4096n) {
      const raw = read(header).toString('utf8');
      try {
        const h = JSON.parse(raw) as LocalRecord | null;
        const hasSeed = typeof h?.seed === 'string' && /^[a-f0-9]{64}$/.test(h.seed);
        if (h?.format === 4 && hasSeed) return true;
        workspaceId(h?.generation);
        if (h?.format === 4 || hasSeed) return true;
      } catch (error) {
        // Only a parse error can be a truncated header. A complete, unrelated
        // document may use the same keys with a non-workspace generation.
        if (error instanceof SyntaxError && /^\s*\{\s*"format"\s*:\s*4\s*,\s*"generation"\s*:/.test(raw)) return true;
      }
    }
  }
  for (const name of EXCHANGE_SECTIONS) {
    const section = join(folder, name);
    if (!stat(section)?.isDirectory()) continue;
    checkDir(section);
    const entries = opendirSync(section);
    try {
      for (let item = entries.readSync(); item; item = entries.readSync()) {
        if (item.isDirectory() && /^(?:[a-f0-9]{8}-[a-f0-9]{3}-\d+)$/i.test(item.name)) return true;
        if (!item.isFile()) continue;
        if (/^(?:[a-f0-9-]{12}-)?[a-f0-9]{32}-\d+.*\.json$/i.test(item.name)) return true;
        if (name === 'control' && /^ack-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}.*\.json$/i.test(item.name)) return true;
        // Recovery exports have short numbered names. Distinguish them from
        // ordinary files such as base/readme.json by their envelope.
        if (name === 'base' && /^r[0-9][0-9a-z]*\.json$/i.test(item.name)) {
          const path = join(section, item.name);
          if (realFile(path).size > 3n * 1024n * 1024n) continue;
          try {
            const fragment = JSON.parse(text(read(path)));
            workspaceId(fragment?.generation);
            if (fragment.format === 4 && /^[a-f0-9]{64}$/.test(fragment.id)) return true;
          } catch { /* A recovery header or additional pieces may arrive later. */ }
        }
      }
    } finally {
      entries.closeSync();
    }
  }
  return false;
}

// Discover without creating a receiving folder. Keep this check separate from
// local recovery, which must also work when the vault contains invalid links.
function sourceFolder({ root, live, preview, trial }: TransferPaths): string | undefined {
  checkDir(root);
  if (hasStandardExchange(root)) throw new PortableError('switch');
  const earlier = !!stat(trial);
  if (!stat(live)) return earlier ? trial : undefined;
  checkDir(live);
  if (stat(join(live, EXCHANGE_DIR))) throw new PortableError('switch');
  const nested = !!stat(preview);
  const direct = !!stat(join(live, MANIFEST)) || readdirSync(live).some(name =>
    /^(?:part-|manifest[ .(])|\.sws$/i.test(name) || name === 'history' ||
    (namedMember(name) && name !== 'writing.json'));
  if ((earlier && (direct || nested)) || (nested && direct)) throw new PortableError('locations');
  if (direct) return live;
  if (nested) return preview;
  return earlier ? trial : undefined;
}
// Never fall back to a different directory just because a sync client
// temporarily removed the expected one. A second copy needs human review.
export function findExchange(root: string): ExchangeLocation | undefined {
  const live = join(root, PORTABLE_ROOT);
  const visible = hasStandardExchange(root);
  if (stat(live)) {
    checkDir(live);
    if (stat(join(live, EXCHANGE_DIR))) {
      if (visible) throw new PortableError('exchangePath');
      return 'hidden';
    }
  }
  return visible ? 'visible' : undefined;
}
function requireSource(paths: TransferPaths, expected: string | undefined): void {
  if (sourceFolder(paths) !== expected) throw new PortableError('changed');
}

// A copied plug-in folder cannot supply another machine's identity or preferences.
// The key is local to one machine, account and absolute vault path. It never
// enters the shared stream. Only old installs are read from the Windows profile.
let machine: string | undefined;
export function locations(vault: string, pluginFolder: string): Locations {
  const root = resolve(vault);
  checkDir(root);
  if (pluginFolder.split(/[\\/]/).some(p => !p || p === '..' || p === '.' || p.includes(':')))
    throw new PortableError('local');
  const plugin = join(root, pluginFolder);
  if (sameOrInside(join(root, PORTABLE_ROOT), plugin)) throw new PortableError('local');
  const account = (process.env.LOCALAPPDATA || process.env.USERPROFILE || '').toLowerCase();
  machine ??= readWindowsMachineFailureDomain();
  const deviceKey = hash(canonical([machine, account, plugin.toLowerCase()])).slice(0, 24);
  const privateRoot = join(plugin, 'local', deviceKey);
  for (const dir of [plugin, dirname(privateRoot), privateRoot]) if (stat(dir)) checkDir(dir);
  return { ...transferPaths(root), plugin, deviceKey, privateRoot, index: join(privateRoot, 'workspace.json'),
    preferences: join(plugin, 'data.json') };
}
function oldProfile(root: string): Profile | undefined {
  if (!process.env.LOCALAPPDATA || !isAbsolute(process.env.LOCALAPPDATA)) return;
  const privateRoot = join(process.env.LOCALAPPDATA, 'SmartWorkSpace', 'PortableV1');
  if (!stat(privateRoot)) return;
  if (sameOrInside(root, privateRoot) || sameOrInside(privateRoot, root)) throw new PortableError('local');
  checkDir(privateRoot);
  return { privateRoot, index: join(privateRoot, 'vault-' + hash(root.toLowerCase()) + '.json') };
}
function preparePrivate(loc: Locations): void {
  checkDir(loc.plugin);
  mkdir(dirname(loc.privateRoot));
  mkdir(loc.privateRoot);
}
// The original profile checksum domain is part of the v1 format, independent of the folder name.
function indexValue(id: string): string {
  return canonical({ id, version: 1, checksum: hash('SW-Sync/v1/' + id) });
}
function indexId(loc: Profile): string | undefined {
  if (!stat(loc.index)) return;
  try {
    const raw = text(read(loc.index)),
      { id } = JSON.parse(raw) as LocalRecord;
    workspaceId(id);
    if (raw !== indexValue(id)) throw Error('Invalid workspace binding');
    return id;
  } catch (error) {
    throw new PortableError('local', error);
  }
}

const TODO_HINT = 'todo-history-index.json';
function warmHistory(image: Image, prior: Local) {
  const checked = prior.image.state.todoHistory;
  const pages = image.state.todoHistory;
  if (!checked?.size || !pages?.size) return;
  try {
    const file = join(prior.folder,TODO_HINT);
    if (stat(file)) useArchiveIndex(image.manifest.id,pages,checked,text(read(file)));
  } catch { /* A cache cannot prevent opening a valid workspace. */ }
}
function saveHistoryIndex(local: Local) {
  const {folder,image} = local;
  try {
    const path = join(folder,TODO_HINT);
    const previous = stat(path) ? read(path) : undefined;
    const pages=image.state.todoHistory;
    if (!previous && !pages?.size) return;
    const raw = archiveIndex(image.manifest.id,pages ?? new Map());
    if (!raw) return;
    const next = Buffer.from(raw);
    if (!previous?.equals(next)) replace(folder,TODO_HINT,previous,next,folder);
  } catch { /* It is safe to rebuild this derivative at the next admission. */ }
}

function receiptFor(deviceId: string, manifest: Manifest, verified = seal(manifest)): string {
  return canonical({ deviceId, verified, checksum: hash(deviceId + '\n' + verified) });
}
// Only the receipt selects the local image. In particular, staging a longer
// tail cannot invalidate the previous receipt, even across a power failure.
function mirrorName(manifest: Manifest, index: number): string {
  if (manifest.format !== 1) {
    const p = manifest.parts[index];
    return 'verified-' + p.sha256 + (p.path.endsWith('.jsonl') ? '.jsonl' : '.json');
  }
  return 'verified-' + index + '-' + manifest.parts[index].sha256 + '.sws';
}
function loadLocal(
  loc: Profile,
  id: string,
  required: boolean,
  checked?: Image,
  inspection?: Inspection
): Local | undefined {
  workspaceId(id);
  const folder = join(loc.privateRoot, id);
  try {
    if (stat(folder)) checkDir(folder);
    if (!required && !stat(join(folder, RECEIPT))) return;
    checkDir(folder);
    const receipt = text(read(join(folder, RECEIPT)));
    const { deviceId, verified } = JSON.parse(receipt) as LocalRecord;
    if (typeof verified !== 'string') throw new PortableError('local');
    workspaceId(deviceId);
    const manifest = readManifest(verified);
    if (manifest.id !== id || receipt !== receiptFor(deviceId, manifest)) throw Error('Bad confirmation record');
    const parts = manifest.parts.map((_, i) => read(join(folder, mirrorName(manifest, i)), inspection));
    // When the manifest and every byte match an already validated image,
    // replaying thousands of commands a second time proves nothing more.
    if (checked && checked.state.tip === checked.manifest.tip && verified === seal(checked.manifest)) {
      if (parts.some((part, i) => !part.equals(checked.parts[i]))) throw new PortableError('local');
      return { folder, deviceId, receipt, image: checked };
    }
    return { folder, deviceId, receipt, image: { manifest, parts, state: readProjection(manifest, parts) } };
  } catch (error) {
    throw new PortableError('local', error);
  }
}

// Call only after checkDir(folder) or requireSource(paths, paths.live).
function assertMembers(folder: string, manifest: Manifest, staged?: ReadonlySet<string>, allowAsync = false): void {
  const expected = new Set([MANIFEST, ...manifest.parts.map((_, i) => member(manifest, i))]);
  const retired = manifest.format === 3 ? new Map(manifest.proof!.retired.map(p => [p.path,p])) : undefined;
  function scan(dir: string, prefix: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (allowAsync && !prefix && entry.name === EXCHANGE_DIR) {
        checkDir(join(dir, entry.name));
        continue;
      }
      if (!prefix && entry.name === 'history' && manifest.format !== 1) {
        const history = join(dir, entry.name);
        checkDir(history);
        scan(history, 'history/');
        continue;
      }
      const name = prefix + entry.name;
      // A sync service may deliver deletes long after the new manifest.
      // Only bytes explicitly covered by this cut can be ignored.
      if (entry.isFile() && staged?.has(name)) continue;
      const old = retired?.get(name);
      if (old && entry.isFile()) {
        const bytes = read(join(dir, entry.name));
        if (bytes.length === old.bytes && hash(bytes) === old.sha256) continue;
      }
      if (!entry.isFile() || !expected.delete(name))
        throw new PortableError(/^part-\d+\.sws$/.test(name) || namedMember(name) ? 'incomplete' : 'conflict');
    }
  }
  scan(folder, '');
  if (expected.size) throw new PortableError('incomplete');
}
function incoming(folder: string, prior?: Image): Image {
  checkDir(folder);
  const file = join(folder, MANIFEST);
  if (!stat(file)) throw new PortableError('incomplete');
  const raw = read(file),
    manifest = readManifest(text(raw));
  assertMembers(folder, manifest);
  const parts = manifest.parts.map((_, i) => read(join(folder, member(manifest, i))));
  const state = readProjection(manifest, parts, undefined, prior?.state);
  if (!read(file).equals(raw)) throw new PortableError('changed');
  return { manifest, parts, state };
}
function verifyIncoming(folder: string, candidate: Image, stamps?: Map<string, Stamp>): void {
  const { manifest, parts } = candidate;
  checkDir(folder);
  assertMembers(folder, manifest);
  const raw = Buffer.from(seal(manifest));
  const check = () => {
    if (!read(join(folder, MANIFEST)).equals(raw)) throw new PortableError('changed');
  };
  check();
  for (let i = 0; i < parts.length; i++) {
    const path = join(folder, member(manifest, i));
    const checked = readStamped(path);
    if (!checked.bytes.equals(parts[i])) throw new PortableError('incomplete');
    stamps?.set(path, checked.stamp);
  }
  check();
}

function writeImage(folder: string, image: Image): void {
  mkdirSync(folder);
  if (image.manifest.format !== 1 && image.manifest.parts.some((p) => p.path.startsWith('history/')))
    mkdirSync(join(folder, 'history'));
  // This entire folder is private until verifyIncoming has read every byte
  // and checked the manifest on both sides of the read.
  image.parts.forEach((bytes, i) => writeExclusive(join(folder, member(image.manifest, i)), bytes));
  writeExclusive(join(folder, MANIFEST), seal(image.manifest));
  verifyIncoming(folder, image);
}

function legacyArchive(loc: Locations) {
  return join(loc.privateRoot, 'previous');
}
function staged(loc: Locations) {
  const archive = legacyArchive(loc);
  const original = join(archive, PORTABLE_ROOT);
  if (!stat(archive)) return;
  checkDir(archive);
  const moved = !!stat(original);
  if (moved) checkDir(original);
  const marker = join(archive, 'pending.json');
  if (!stat(marker)) return;
  const manifest = readManifest(text(read(marker)));
  const next = join(archive, 'next');
  if (stat(next)) checkDir(next);
  return { manifest, next, marker, moved };
}

// Preserve the exact previous tree (including unknown files) locally, never
// mix it with the transferable package. The old tree is only moved after
// writing and verifying the entire new one. The marker bridges both renames.
function publish(loc: Locations, source: string | undefined, image: Image): void {
  if (!stat(loc.live)) {
    if (source === loc.trial) {
      verifyIncoming(source, image);
      requireSource(loc, source);
      renameSync(source, loc.live);
    } else {
      const stage = join(loc.privateRoot, 'prepare-' + randomUUID());
      writeImage(stage, image);
      requireSource(loc, undefined);
      if (stat(loc.live)) throw new PortableError('changed');
      renameSync(stage, loc.live);
    }
    return;
  }
  if (source) verifyIncoming(source, image);
  const archive = legacyArchive(loc);
  const pending = staged(loc);
  if (!pending) {
    if (stat(archive)) throw new PortableError('local');
    const stage = join(loc.privateRoot, 'prepare-' + randomUUID());
    mkdirSync(stage);
    if (source !== loc.trial) writeImage(join(stage, 'next'), image);
    fresh(join(stage, 'pending.json'), seal(image.manifest));
    for (const name of ['data.json', 'environment.json']) {
      const path = join(loc.plugin, name);
      if (stat(path)) fresh(join(stage, name), read(path));
    }
    renameSync(stage, archive);
  } else {
    if (pending.moved || seal(pending.manifest) !== seal(image.manifest)) throw new PortableError('changed');
    if (source !== loc.trial) verifyIncoming(pending.next, image);
  }
  for (const name of ['data.json', 'environment.json']) {
    const path = join(loc.plugin, name), prior = join(archive, name);
    if (stat(path) ? !stat(prior) || !read(prior).equals(read(path)) : stat(prior)) throw new PortableError('changed');
  }
  requireSource(loc, source);
  if (source) verifyIncoming(source, image);
  renameSync(loc.live, join(archive, PORTABLE_ROOT));
  if (stat(loc.live) || (source !== loc.trial && stat(loc.trial))) throw new PortableError('changed');
  renameSync(source === loc.trial ? source : join(archive, 'next'), loc.live);
}

function retireDeadOwner(lock: string): void {
  checkDir(lock);
  const raw = text(read(join(lock, 'owner.json')));
  const { pid, token } = JSON.parse(raw) as LocalRecord;
  workspaceId(token);
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff || canonical({ pid, token }) !== raw)
    throw new PortableError('busy');
  try {
    // Signal 0 only checks existence. A live or inaccessible PID is never reclaimed.
    process.kill(pid, 0);
    throw new PortableError('busy');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
  // A second reclaimer cannot replace this nonempty directory. Keeping its
  // original owner record also avoids mistaking a new writer for the dead one.
  renameSync(lock, join(dirname(lock), 'interrupted-' + token));
}

function withAdmission<T>(folder: string, work: () => T): T {
  checkDir(folder);
  const lock = join(folder, 'write.lock');
  const token = randomUUID(),
    stage = join(folder, 'claim-' + token);
  const owner = canonical({ pid: process.pid, token });
  // Publish a complete, nonempty lock in one rename. There is no empty-file
  // window where a crash would leave an ownerless lock.
  try {
    if (stat(lock)) retireDeadOwner(lock);
    mkdirSync(stage);
    writeFileSync(join(stage, 'owner.json'), owner, { flag: 'wx' });
    renameSync(stage, lock);
  } catch (error) {
    throw new PortableError('busy', error);
  }
  try {
    return work();
  } finally {
    checkDir(lock);
    if (text(read(join(lock, 'owner.json'))) === owner) {
      renameSync(lock, stage);
      unlinkSync(join(stage, 'owner.json'));
      rmdirSync(stage);
    }
  }
}
// Limit outstanding private staging files on first receipt of long histories.
const MIRROR_BATCH = 12;
function prepareMirrors(folder: string, image: Image, indices: readonly number[], files: Replacements): void {
  for (const i of indices) {
    const path = join(folder, mirrorName(image.manifest, i));
    if (!stat(path)) files.prepare(path, image.parts[i]);
    else if (!read(path).equals(image.parts[i])) throw new PortableError('local');
  }
}

function confirm(
  folder: string,
  deviceId: string,
  next: Image,
  stamps: Map<string, Stamp>,
  previous?: Local,
  changed?: readonly number[],
  prepared?: { files: Replacements; receipt: string }
): Local {
  const receipt = prepared?.receipt ?? receiptFor(deviceId, next.manifest);
  const receiptPath = join(folder, RECEIPT);
  const install = (files: Replacements) => {
    const indices = changed ?? [...next.parts.keys()];
    for (let start = 0; start < indices.length; start += MIRROR_BATCH) {
      const group = indices.slice(start, start + MIRROR_BATCH);
      if (!prepared) {
        prepareMirrors(folder, next, group, files);
        if (start + group.length === indices.length) files.prepare(receiptPath, Buffer.from(receipt));
        files.checkPrepared();
      }
      for (const i of group) {
        const path = join(folder, mirrorName(next.manifest, i));
        if (!stat(path)) files.install(path, undefined, next.parts[i], stamps);
        else {
          const checked = readStamped(path);
          if (!checked.bytes.equals(next.parts[i])) throw new PortableError('local');
          stamps.set(path, checked.stamp);
        }
      }
    }
    files.install(receiptPath, previous && Buffer.from(previous.receipt), Buffer.from(receipt));
  };
  if (prepared) install(prepared.files);
  else withReplacements(folder, install);
  // Content-addressed mirrors may be shared by a newly closed archive and
  // the previous live journal. Retire a mirror only after the new receipt
  // has been durably written and no verified file refers to those bytes.
  if (previous && previous.image.manifest.format !== 1) {
    const old = previous.image;
    const keep = new Set(next.parts.map((_, i) => mirrorName(next.manifest, i)));
    for (const i of old.parts.keys()) {
      if (i >= old.parts.length) continue;
      const name = mirrorName(old.manifest, i);
      if (keep.has(name)) continue;
      const path = join(folder, name);
      stamps.delete(path);
      try {
        if (read(path).equals(old.parts[i])) unlinkSync(path);
      } catch {
        /* A leftover private part cannot change the committed receipt. */
      }
    }
  }
  return { folder, deviceId, receipt, image: next };
}

// v1 may already have a previous/ archive from a 2.1.x upgrade. Never
// reuse or replace it. This marker is independent of the older cutover.
function conversionPaths(loc: Locations) {
  const archive = join(loc.privateRoot, 'previous-v1');
  if (stat(archive)) checkDir(archive);
  return {
    archive,
    original: join(archive, PORTABLE_ROOT),
    marker: join(archive, 'pending.json'),
    next: join(archive, 'next'),
  };
}
function convertV1(loc: Locations, source: Image): Image {
  const path = conversionPaths(loc);
  const prior = source.state;
  const candidate = createNamed(prior.commands, prior.files, prior.legacy, prior);
  const expected = seal(candidate.manifest);
  if (!stat(path.archive)) {
    verifyIncoming(loc.live, source);
    const stage = join(loc.privateRoot, 'prepare-' + randomUUID());
    mkdirSync(stage);
    writeImage(join(stage, 'next'), candidate);
    fresh(join(stage, 'pending.json'), expected);
    renameSync(stage, path.archive);
  }
  if (!stat(path.marker) || text(read(path.marker)) !== expected) throw new PortableError('changed');
  verifyIncoming(path.next, candidate);
  if (!stat(path.original)) {
    requireSource(loc, loc.live);
    verifyIncoming(loc.live, source);
    renameSync(loc.live, path.original);
  }
  verifyIncoming(path.original, source);
  requireSource(loc, undefined);
  if (stat(loc.live)) throw new PortableError('changed');
  renameSync(path.next, loc.live);
  return candidate;
}

const CUT = 'checkpoint-pending.json';

// A cut has two commit records. Until manifest publication, the old local
// receipt owns the recovery bytes. After publication, open follows the new
// manifest through the usual validation and confirmation path.
function cutRecord(before: Manifest, after: Manifest) {
  const from = seal(before), to = seal(after);
  return canonical({ from, to, checksum: hash(from + to) });
}
function retainOriginal(folder: string, current: Image) {
  if (current.manifest.format !== 2) return;
  const archive = join(folder, 'previous-v2');
  if (stat(archive)) {
    const saved = incoming(archive);
    if (saved.manifest.format !== 2 || saved.manifest.id !== current.manifest.id) throw new PortableError('local');
    checkLineage(current.state, saved.state);
    return;
  }
  const dir = join(folder, 'retain-' + randomUUID());
  const directory = checkDir(folder);
  if (stat(dir)) throw new PortableError('changed');
  try {
    writeImage(dir, current);
    checkDir(folder, directory);
    if (stat(archive)) throw new PortableError('changed');
    renameSync(dir, archive);
  } catch (error) {
    // A failed first archive (especially a full disk) must not leave a
    // complete second copy on every retry. Remove only exact staged bytes.
    try {
      checkDir(folder, directory);
      const identity = checkDir(dir);
      const discard = (name: string, expected: Buffer) => {
        const path = join(dir, name);
        if (!stat(path)) return;
        checkDir(dir, identity);
        checkDir(dirname(path));
        const { bytes, stamp } = readStamped(path);
        if (bytes.equals(expected) && sameFile(stamp, realFile(path))) unlinkSync(path);
      };
      current.parts.forEach((data,i) => discard(member(current.manifest,i), data));
      discard(MANIFEST, Buffer.from(seal(current.manifest)));
      const history = join(dir, 'history');
      if (stat(history)) { checkDir(history); rmdirSync(history); }
      checkDir(dir, identity);
      rmdirSync(dir);
    } catch { /* An unexpected file or directory must be left intact. */ }
    throw error;
  }
}
function finishCut(loc: Locations, folder: string, image: Image) {
  const marker = join(folder, CUT);
  if (!stat(marker)) return;
  const bytes = read(marker);
  const { from, to } = JSON.parse(text(bytes)) as CutRecord;
  const prior = readManifest(from), published = readManifest(to);
  const m = image.manifest, expected = seal(m);
  if (prior.format === 1 || m.format !== 3 || prior.id !== m.id || published.format !== 3 ||
      published.id !== m.id || published.recent.at(-1) !== prior.tip || !image.state.revisions.has(published.tip) ||
      text(bytes) !== cutRecord(prior, published)) throw new PortableError('local');
  const receipt = text(read(join(folder, RECEIPT)));
  if ((JSON.parse(receipt) as LocalRecord).verified !== expected || text(read(join(loc.live, MANIFEST))) !== expected)
    throw new PortableError('local');
  const history = join(loc.live,'history');
  if (stat(history)) {
    const directory = checkDir(history);
    const retired = new Map(m.proof!.retired.map(p => [p.path, p]));
    // The old receipts remain available for validating late-arriving
    // files. Only collect members of this very transition.
    for (const item of prior.parts) {
      if (!item.path.startsWith('history/')) continue;
      const proof = retired.get(item.path);
      if (!proof || proof.sha256 !== item.sha256 || proof.bytes !== item.bytes) continue;
      const path = join(loc.live, item.path);
      if (!stat(path)) continue;
      checkDir(history, directory);
      const old = readStamped(path);
      if (old.bytes.length !== item.bytes || hash(old.bytes) !== item.sha256 ||
          text(read(join(loc.live, MANIFEST))) !== expected || !sameFile(old.stamp, realFile(path)))
        throw new PortableError('changed');
      unlinkSync(path);
    }
  }
  if (!read(marker).equals(bytes)) throw new PortableError('local');
  unlinkSync(marker);
}
function resumeCut(loc: Locations, id: string) {
  const folder = join(loc.privateRoot, id), marker = join(folder, CUT);
  if (!stat(marker)) return;
  withAdmission(folder, () => {
    requireSource(loc, loc.live);
    const directory = checkDir(loc.live);
    const bytes = read(marker);
    const { from, to } = JSON.parse(text(bytes)) as CutRecord;
    const old = readManifest(from), next = readManifest(to);
    if (old.format === 1 || next.format !== 3 || old.id !== id || next.id !== id ||
        text(bytes) !== cutRecord(old,next) || next.recent.at(-1) !== old.tip)
      throw new PortableError('local');
    const liveManifest = join(loc.live,MANIFEST);
    const current = text(read(liveManifest));
    if (current === to) return;
    const prior = loadLocal(loc, id, true)!;
    if (current !== from) {
      // A peer may already have received the publication and continued.
      // Never roll it back to our interrupted commit. Normal admission
      // verifies all bytes and business facts before finishCut runs.
      const received = readManifest(current);
      if (received.format !== 3 || received.id !== id || !knownTips(received).has(next.tip))
        throw new PortableError('changed');
      return;
    }
    if (seal(prior.image.manifest) !== from) throw new PortableError('changed');
    // Never restore onto a third version. Each modified member must be the
    // exact staged successor and still belong to the same interrupted cut.
    const restores: (()=>void)[] = [];
    const existing = new Set(old.parts.map(p => p.path));
    const added = new Set(next.parts.filter(p => !existing.has(p.path)).map(p => p.path));
    const checked = new Set<string>();
    assertMembers(loc.live, old, added);
    for (const part of next.parts) {
      const i = old.parts.findIndex(p => p.path === part.path);
      if (i >= 0 && old.parts[i].sha256 === part.sha256) continue;
      const path = join(loc.live, part.path);
      if (i < 0 && !stat(path)) continue;
      checkDir(dirname(path));
      const file = readStamped(path);
      checked.add(part.path);
      if (i >= 0 && file.bytes.equals(prior.image.parts[i])) continue;
      if (file.bytes.length !== part.bytes || hash(file.bytes) !== part.sha256) throw new PortableError('changed');
      restores.push(() => {
        requireSource(loc,loc.live);
        checkDir(loc.live, directory);
        checkDir(dirname(path));
        if (text(read(liveManifest)) !== from || !sameFile(file.stamp, realFile(path))) throw new PortableError('changed');
        if (i < 0) unlinkSync(path);
        else replace(dirname(path),basename(path),file.bytes,prior.image.parts[i], folder);
      });
    }
    for (const [i, part] of old.parts.entries()) {
      if (checked.has(part.path)) continue;
      const path = join(loc.live, part.path);
      checkDir(dirname(path));
      if (!read(path).equals(prior.image.parts[i])) throw new PortableError('changed');
    }
    assertMembers(loc.live, old, added);
    for (const restore of restores) restore();
    verifyIncoming(loc.live,prior.image);
    if (!read(marker).equals(bytes)) throw new PortableError('local');
    unlinkSync(marker);
  });
}

function settleConfirmedPairs(loc: Locations, folder: string, state: Image['state']) {
  for (const name of ['device.json', 'preferences.json'] as const) {
    const path = join(folder, name);
    if (!stat(path)) continue;
    const bytes = read(path);
    let entry: LocalRecord;
    try { entry = JSON.parse(text(bytes)) as LocalRecord; }
    catch { continue; } // Preserve the existing damaged-preferences recovery path.
    if (entry?.swPrivateChange !== 1 || typeof entry.tip !== 'string' || !state.revisions.has(entry.tip)) continue;
    if (typeof entry.after !== 'string' || (entry.before !== null && typeof entry.before !== 'string'))
      throw new PortableError('local');
    const value: unknown = JSON.parse(entry.after);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PortableError('local');
    if (name === 'preferences.json') {
      const old = stat(loc.preferences) ? read(loc.preferences) : undefined;
      const next = Buffer.from(JSON.stringify({ ...value, swLocalDevice: loc.deviceKey }, null, 2));
      if (!old?.equals(next)) replace(loc.plugin, 'data.json', old, next, folder);
    }
    replace(folder, name, bytes, Buffer.from(entry.after), folder);
  }
}

export type LocalWatermark = {
  id: string;
  tip: string;
  replica?: { actor: string; generation: string; seen: Frontier };
};
export interface LocalAnchor {
  read(): LocalWatermark | undefined;
  save(value: LocalWatermark): void;
}
/** Recover an interrupted local cut only when the old and staged bytes
 * are proven. An incoming version still has to pass domain validation and
 * a second in-lock inspection before it can be accepted. */
export function inspectDirectory(
  root: string,
  pluginFolder: string,
  anchor?: LocalAnchor,
  provisionalDevice?: string,
  live?: Image
): {
  image?: Image;
  deviceId: string;
  known: boolean;
  relocating: boolean;
  resumingLegacy: boolean;
  defer: (candidate: Image) => PortableDirectory;
  accept: (candidate: Image, seed?: ProfileSeed) => PortableDirectory;
} {
  const loc = locations(root, pluginFolder);
  if (findExchange(loc.root)) throw new PortableError('switch');
  const bound = indexId(loc);
  if (bound) resumeCut(loc, bound);
  const old = !bound ? oldProfile(loc.root) : undefined;
  const known = bound ?? (old && indexId(old));
  const extra = anchor?.read();
  const migration = staged(loc);
  const source = sourceFolder(loc);
  const conversion = conversionPaths(loc);
  const resumeConversion = !source && !stat(loc.live) && !!stat(conversion.marker) && !!stat(conversion.original);
  // Conversion of an older nested package can overlap both markers.
  // Once v1 was moved to previous-v1, previous/next has already been used.
  const resume = !source && !resumeConversion && migration?.moved && !stat(loc.live);
  const resumingLegacy = !source && !!migration && !migration.moved && !!stat(loc.live);
  if (!source && !resume && !resumeConversion && (known || extra)) throw new PortableError('missing');
  const image = source
    ? incoming(source, live)
    : resumeConversion
      ? incoming(conversion.original)
      : (resume || resumingLegacy) && migration
        ? incoming(migration.next)
        : undefined;
  if (
    migration &&
    (!image ||
      (seal(migration.manifest) !== seal(image.manifest) &&
        !(stat(conversion.marker) && image.state.revisions.has(migration.manifest.tip))))
  )
    throw new PortableError('changed');
  if (image && ((known && known !== image.manifest.id) || (extra && extra.id !== image.manifest.id)))
    throw new PortableError('foreign');
  const inspection: Inspection = new Map();
  const current = image && loadLocal(loc, image.manifest.id, !!bound, live ?? image, inspection);
  const prior = old && known ? loadLocal(old, known, true, image, inspection) : undefined;
  if (image && current) {
    if (!live) warmHistory(image,current);
    checkLineage(image.state, current.image.state);
  }
  if (image && prior) checkLineage(image.state, prior.image.state);
  if (image && extra && !image.state.revisions.has(extra.tip)) throw new PortableError('rollback');
  // Ignore the old UI's pause flag only after checking the complete chain.
  if (
    prior &&
    stat(join(prior.folder, OLD_PAUSE)) &&
    !prior.image.state.revisions.has(text(read(join(prior.folder, OLD_PAUSE))))
  )
    throw new PortableError('local');
  const deviceId = current?.deviceId ?? prior?.deviceId ?? provisionalDevice ?? randomUUID();
  workspaceId(deviceId);
  const original = stat(loc.live);
  return {
    image,
    deviceId,
    known: !!(known || migration || extra),
    relocating: source === loc.trial || source === loc.preview,
    resumingLegacy,
    defer(candidate) {
      if (image || known || extra || migration || candidate.state.legacy) throw new PortableError('changed');
      requireSource(loc, undefined);
      preparePrivate(loc);
      const folder = join(loc.privateRoot, 'initial');
      mkdir(folder);
      return new PortableDirectory(
        loc,
        { folder, deviceId, image: candidate, receipt: '' },
        candidate,
        new Map(),
        anchor,
        (first, seed) => this.accept(first, seed)
      );
    },
    accept(candidate, seed) {
      if (image && image !== candidate) throw new PortableError('changed');
      const id = candidate.manifest.id;
      workspaceId(id);
      requireSource(loc, source);
      if (source !== loc.live && !sameFileOrAbsent(original, stat(loc.live))) throw new PortableError('changed');
      // On an already bound v2 workspace there is no relocation, seeding
      // or shared work before the final in-lock byte check below.
      if (source && (source !== loc.live || !bound || !current || candidate.manifest.format === 1))
        verifyIncoming(source, candidate);
      preparePrivate(loc);
      const folder = join(loc.privateRoot, id);
      mkdir(folder);
      return withAdmission(folder, () => {
        if (bound !== indexId(loc)) throw new PortableError('changed');
        if (current?.receipt !== loadLocal(loc, id, !!bound, current?.image, inspection)?.receipt)
          throw new PortableError('changed');
        if (
          old &&
          known &&
          (indexId(old) !== known ||
            loadLocal(old, known, true, prior?.image, inspection)?.receipt !== prior?.receipt)
        )
          throw new PortableError('changed');
        if (canonical(anchor?.read() ?? null) !== canonical(extra ?? null)) throw new PortableError('changed');
        requireSource(loc, source);
        if (!current && (prior || seed)) {
          for (const name of ['preferences.json', 'device.json', 'active.json'] as const) {
            const path = prior && join(prior.folder, name);
            const raw = path && stat(path) ? read(path) : seed?.[name];
            if (raw === undefined) continue;
            const target = join(folder, name);
            if (stat(target)) {
              if (!read(target).equals(Buffer.from(raw))) throw new PortableError('local');
            } else replace(folder, name, undefined, Buffer.from(raw));
          }
        }
        if (resume) {
          if (stat(loc.live)) throw new PortableError('changed');
          verifyIncoming(migration.next, candidate);
          renameSync(migration.next, loc.live);
        } else if (source !== loc.live && !resumeConversion) publish(loc, source, candidate);
        if (candidate.manifest.format === 1) {
          // Domain validation has already run on the v1 projection. Keep the
          // object in use by its live stores, and advance only its lineage.
          const converted = convertV1(loc, candidate);
          candidate.state.revisions = converted.state.revisions;
          candidate.state.tip = converted.state.tip;
          candidate = { ...converted, state: candidate.state };
        }
        if (stat(conversion.marker) && text(read(conversion.marker)) !== seal(candidate.manifest))
          throw new PortableError('changed');
        requireSource(loc, loc.live);
        // Carry only stamps from checked bytes into the open workspace.
        // The first ordinary check still stats every shared and local path.
        const stamps = new Map<string, Stamp>();
        for (const [path, checked] of inspection) {
          if (dirname(path) === folder) stamps.set(path, checked.stamp);
        }
        verifyIncoming(loc.live, candidate, stamps);
        requireSource(loc, loc.live);
        // The previous receipt and every referenced local byte have just
        // been checked under the same lock. Mirror only the changed members.
        // R7 left a paired private edit wrapped even after confirmation.
        // Settle it while its proof is still available in the old receipt.
        if (!live && (current || prior)) settleConfirmedPairs(loc, folder, (current ?? prior)!.image.state);
        const priorManifest = current?.image.manifest;
        if (current && priorManifest?.format === 2 && candidate.manifest.format === 3)
          retainOriginal(folder, current.image);
        const changed =
          priorManifest && priorManifest.format !== 1 &&
          candidate.manifest.format !== 1 &&
          priorManifest.parts.length <= candidate.parts.length
            ? candidate.manifest.parts.flatMap((part, i) => {
                const old = priorManifest.parts[i];
                return old?.path === part.path && old.sha256 === part.sha256 ? [] : [i];
              })
            : undefined;
        const local =
          current?.image.manifest.tip === candidate.manifest.tip
            ? current
            : confirm(folder, deviceId, candidate, stamps, current, changed);
        if (!live && current?.image.manifest.tip !== candidate.manifest.tip)
          settleConfirmedPairs(loc, folder, candidate.state);
        if (candidate.manifest.format === 3) finishCut(loc,folder,candidate);
        if (!live || live.state.todoBase !== candidate.state.todoBase) saveHistoryIndex(local);
        if (!bound) replace(loc.privateRoot, basename(loc.index), undefined, Buffer.from(indexValue(id)));
        if (anchor && extra?.tip !== candidate.manifest.tip) anchor.save({ id, tip: candidate.manifest.tip });
        // Once a handoff has been observed, automatic work belongs only to
        // the foreground device. No device information enters the transfer.
        if (
          source &&
          (!current || candidate.manifest.tip !== current.image.manifest.tip || source !== loc.live) &&
          !stat(join(loc.privateRoot, 'received.json'))
        )
          replace(loc.privateRoot, 'received.json', undefined, Buffer.from(canonical({ id })));
        const finished = staged(loc);
        if (finished && candidate.state.revisions.has(finished.manifest.tip)) unlinkSync(finished.marker);
        if (stat(conversion.marker)) unlinkSync(conversion.marker);
        return new PortableDirectory(loc, local, candidate, stamps, anchor);
      });
    },
  };
}

export function lastVerified(root: string, pluginFolder: string): Image | undefined {
  const loc = locations(root, pluginFolder);
  const profile = indexId(loc) ? loc : oldProfile(loc.root);
  const id = profile && indexId(profile);
  return id ? loadLocal(profile, id, true)?.image : undefined;
}

export function exportVerified(root: string, pluginFolder: string): string {
  const loc = locations(root, pluginFolder), image = lastVerified(root, pluginFolder);
  if (!image) throw new PortableError('local');
  preparePrivate(loc);
  const parent = join(loc.privateRoot, 'recovery-' + randomUUID());
  mkdirSync(parent);
  const folder = join(parent, PORTABLE_ROOT);
  writeImage(folder, image);
  return folder;
}

type Stamp = { dev: bigint; ino: bigint; ctimeNs: bigint; mtimeNs: bigint; size: bigint };
function sameStamp(a: Stamp | undefined, b: Stamp): boolean {
  return a?.ino === b.ino && a.dev === b.dev && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size;
}

// A missing file number cannot establish identity. Fall back to reading
// bytes, even when a coarse timestamp and the file length appear unchanged.
function sameFile(a: Stamp | undefined, b: Stamp): boolean {
  return b.ino !== 0n && sameStamp(a, b);
}

function sameFileOrAbsent(a?: Stamp, b?: Stamp) {
  return b ? sameStamp(a, b) : a === undefined;
}

// The asynchronous inbox uses the same link checks, same-volume staged
// replacements, read-back and process admission as sequential workspaces.
export const portableIO = { stat, checkDir, mkdir, read, replace, withAdmission, preparePrivate, realFile, sameFile, assertMembers, readManifest };

export class PortableDirectory {
  readonly asyncMode = false as const;
  // Explicitly starting a handoff is itself a creation request. Merely
  // opening the view, or waiting to receive files, must never create data.
  beginExchange(location: ExchangeLocation) {
    this.check(true);
    if (location === 'visible' && stat(join(this.loc.root, EXCHANGE_PATHS.visible))) throw new PortableError('occupied');
    if (!this.start) return;
    const profile = this.initialProfile()!;
    if (stat(join(this.loc.privateRoot, 'writing-pending.json')) ||
        (profile['active.json'] && JSON.parse(profile['active.json']) !== null)) throw new PortableError('busy');
    const disk = this.start(this.image,profile);
    this.local = disk.local;
    this.stamps = disk.stamps;
    this.start = undefined;
  }
  snapshotForExchange(): Image {
    if (this.start) throw new PortableError('waiting');
    this.check(true);
    return this.image;
  }
  private failure?: PortableError;
  onPause?: (error: PortableError) => void;
  constructor(
    private loc: Locations,
    private local: Local,
    private image: Image,
    private stamps: Map<string, Stamp>,
    private anchor?: LocalAnchor,
    private start?: (candidate: Image, seed: ProfileSeed) => PortableDirectory
  ) {}
  get largeTodoSuffix() {
    const m=this.image.manifest;
    return m.format===3 && m.parts.some(p=>p.path==='todos.jsonl' && p.bytes>=JOURNAL_BYTES);
  }
  get provisional() {
    return !!this.start;
  }
  inspectReceived() {
    return inspectDirectory(
      this.loc.root,
      relative(this.loc.root, this.loc.plugin),
      this.anchor,
      this.provisional ? this.deviceId : undefined,
      this.provisional ? undefined : this.image
    );
  }
  initialProfile(): ProfileSeed | undefined {
    if (!this.start) return;
    return {
      'preferences.json': this.readPrivate('preferences.json'),
      'device.json': this.readPrivate('device.json'),
      'active.json': this.readPrivate('active.json'),
    };
  }
  get localRoot() {
    return this.loc.privateRoot;
  }
  get hasPrevious() {
    return !!stat(join(legacyArchive(this.loc), PORTABLE_ROOT));
  }
  get shared() {
    return !!stat(join(this.loc.privateRoot, 'received.json'));
  }
  get deviceId() {
    return this.local.deviceId;
  }
  // A count buffer contains paths and numbers only. No editor text is
  // captured. Keep it off the transport even if a transfer stops mid-write.
  savePendingCounts(base: string | undefined, content: string): void {
    this.verifyLocal();
    const folder = this.loc.privateRoot,
      name = 'writing-pending.json',
      path = join(folder, name);
    const old = stat(path) ? read(path) : undefined;
    const id = this.provisional ? null : this.image.manifest.id;
    const from = base === undefined ? null : hash(base);
    if (old) {
      const saved = JSON.parse(text(old)) as LocalRecord;
      if (saved.id !== id || (saved.from !== from && saved.content !== base)) throw new PortableError('local');
    }
    const next = Buffer.from(JSON.stringify({ id, from, content }));
    if (!old?.equals(next)) replace(folder, name, old, next);
  }
  finishPendingCounts(content: string) {
    const path = join(this.loc.privateRoot, 'writing-pending.json');
    if (!stat(path)) return;
    this.verifyLocal();
    const {bytes,stamp} = readStamped(path);
    const saved = JSON.parse(text(bytes)) as LocalRecord;
    if (saved.content !== content || saved.id !== this.image.manifest.id || !sameFile(stamp,realFile(path)))
      throw new PortableError('local');
    unlinkSync(path);
  }
  restoreCounts(base: string | undefined, persist: (content: string) => void): string | undefined {
    const folder = this.loc.privateRoot,
      path = join(folder, 'writing-pending.json');
    if (!stat(path)) return;
    this.verifyLocal();
    const bytes = read(path);
    const saved = JSON.parse(text(bytes)) as LocalRecord;
    if (typeof saved?.content !== 'string') throw new PortableError('local');
    if (saved.content !== base) {
      if (
        (saved.id !== this.image.manifest.id && !(saved.id === null && this.provisional)) ||
        saved.from !== (base === undefined ? null : hash(base))
      ) {
        const copy = join(folder, 'writing-recovery-' + randomUUID() + '.json');
        if (!read(path).equals(bytes)) throw new PortableError('changed');
        renameSync(path, copy);
        return copy;
      }
      persist(saved.content);
    }
    if (read(path).equals(bytes)) unlinkSync(path);
  }
  get localFolder() {
    return this.local.folder;
  }
  get localVaultPath() {
    return relative(this.loc.root, this.local.folder).split(sep).join('/');
  }
  get paused() {
    return this.failure;
  }
  readPrivate(file: PrivateFile): string | undefined {
    checkDir(this.local.folder);
    const path = join(this.local.folder, file);
    if (!stat(path)) return;
    const raw = text(read(path));
    if (file === 'active.json') return raw;
    const entry = JSON.parse(raw) as LocalRecord;
    if (entry?.swPrivateChange !== 1) return raw;
    if (
      typeof entry.tip !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.tip) ||
      typeof entry.after !== 'string' ||
      (entry.before !== null && typeof entry.before !== 'string')
    )
      throw new PortableError('local');
    return this.image.state.revisions.has(entry.tip) ? entry.after : (entry.before ?? undefined);
  }
  private preferenceFile(path: string) {
    if (!stat(path)) return;
    const bytes = read(path);
    try {
      const value = JSON.parse(text(bytes)) as LocalRecord;
      if (value && typeof value === 'object' && !Array.isArray(value)) return { value, bytes };
    } catch {
      /* The other local copy may still be valid. */
    }
    return { value: undefined, bytes };
  }
  private preserveDamagedPreferences(path: string, bytes: Buffer): void {
    const archive = join(this.local.folder, 'damaged-preferences-' + hash(bytes) + '.json');
    if (!stat(archive)) fresh(archive, bytes);
    if (!read(archive).equals(bytes) || !read(path).equals(bytes)) throw new PortableError('changed');
  }
  readPreferences(): Record<string, unknown> | undefined {
    const path = join(this.local.folder, 'preferences.json');
    const journal = this.preferenceFile(path);
    const primary = this.preferenceFile(this.loc.preferences);
    // Only an unfinished paired change takes precedence over the user's own
    // data.json. After a crash its tip picks the correct side of the change.
    if (journal?.value?.swPrivateChange !== 1 && primary?.value?.swLocalDevice === this.loc.deviceKey) {
      const { swLocalDevice, ...preferences } = primary.value;
      if (journal && !journal.value) this.preserveDamagedPreferences(path, journal.bytes);
      if (JSON.stringify(journal?.value) !== JSON.stringify(preferences))
        this.installPrivate('preferences.json', JSON.stringify(preferences));
      return preferences;
    }
    if ((journal && !journal.value) || (!journal && primary && !primary.value)) throw new PortableError('local');
    const raw = this.readPrivate('preferences.json');
    if (raw === undefined) return;
    const value = JSON.parse(raw) as LocalRecord;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PortableError('local');
    if (primary && !primary.value) this.preserveDamagedPreferences(this.loc.preferences, primary.bytes);
    this.publishPreferences(raw);
    return value;
  }
  // data.json is the user-facing local settings file. The journal beside the
  // receipt protects paired path/preference edits and accidental folder copies.
  private publishPreferences(raw: string): void {
    const data = JSON.parse(raw) as LocalRecord;
    const next = Buffer.from(JSON.stringify({ ...data, swLocalDevice: this.loc.deviceKey }, null, 2));
    const old = stat(this.loc.preferences) ? read(this.loc.preferences) : undefined;
    if (!old?.equals(next)) replace(this.loc.plugin, 'data.json', old, next, this.local.folder);
    this.installPrivate('preferences.json', raw);
  }
  savePreferences(value: Record<string, unknown>): void {
    this.savePrivate('preferences.json', JSON.stringify(value));
  }
  savePrivate(file: PrivateFile, raw: string): void {
    if (file === 'active.json') {
      // A heartbeat or end checkpoint is private even during a transfer. It
      // must still belong to the current local device and confirmed receipt.
      this.verifyLocal();
      this.installPrivate(file, raw);
      return;
    }
    this.protect(() => {
      this.verify(false);
      this.installPrivate(file, raw);
      if (file === 'preferences.json') this.publishPreferences(raw);
    });
  }
  private installPrivate(file: PrivateFile, raw: string): void {
    const path = join(this.local.folder, file);
    const next = Buffer.from(raw);
    const old = stat(path) ? read(path) : undefined;
    if (!old?.equals(next)) replace(this.local.folder, file, old, next);
  }
  private protect<T>(fn: () => T): T {
    if (this.failure) throw this.failure;
    try {
      return fn();
    } catch (error) {
      this.failure = error instanceof PortableError ? error : new PortableError('changed', error);
      this.onPause?.(this.failure);
      throw this.failure;
    }
  }
  /** File identity and change stamps only invalidate a byte-verification
   * cache. They never decide lineage or allow a different file to win. */
  private verifyLocal(): void {
    const { manifest } = this.image;
    checkDir(this.local.folder);
    if (this.start) {
      if (indexId(this.loc) || this.anchor?.read()) throw new PortableError('changed');
      return;
    }
    if (this.anchor) {
      const saved = this.anchor.read();
      if (!saved || saved.id !== manifest.id || saved.tip !== manifest.tip) throw new PortableError('local');
    }
    if (indexId(this.loc) !== manifest.id || text(read(join(this.local.folder, RECEIPT))) !== this.local.receipt)
      throw new PortableError('local');
  }
  private verify(full: boolean, sealed?: string): void {
    this.verifyLocal();
    if (this.start) {
      requireSource(this.loc, undefined);
      return;
    }
    this.verifyLive(this.image, full, sealed);
    this.verifyParts(this.local.folder, this.image, full);
  }
  private verifyLive(image: Image, full: boolean, sealed = seal(image.manifest)): void {
    requireSource(this.loc, this.loc.live);
    const { manifest } = image;
    assertMembers(this.loc.live, manifest);
    if (text(read(join(this.loc.live, MANIFEST))) !== sealed) throw new PortableError('changed');
    this.verifyParts(this.loc.live, image, full);
  }
  private verifyParts(folder: string, { manifest, parts }: Image, full: boolean): void {
    for (let i = 0; i < parts.length; i++) {
      const file = join(folder, folder === this.loc.live ? member(manifest, i) : mirrorName(manifest, i)),
        info = realFile(file);
      if (full || !sameFile(this.stamps.get(file), info)) {
        const checked = readStamped(file, info);
        if (!checked.bytes.equals(parts[i])) throw new PortableError(folder === this.loc.live ? 'changed' : 'local');
        this.stamps.set(file, checked.stamp);
      }
    }
  }
  isCurrent(): boolean {
    if (this.failure) return false;
    try {
      this.verify(false);
      return true;
    } catch {
      return false;
    }
  }
  check(full = false): void {
    this.protect(() => this.verify(full));
  }
  /** A commit replaces only the affected document or the active journal,
   * plus any newly sealed history. The manifest remains the commit point. */
  append(action: Mutation, paired?: PairedWrite, checkpoint?: Writer['checkpoint']): string {
    return this.commit(action, paired, checkpoint);
  }
  maintain(checkpoint: NonNullable<Writer['checkpoint']>): boolean {
    if (this.start || this.image.manifest.format !== 3 || !this.image.state.commands.length ||
        this.image.manifest.proof?.writer !== this.deviceId || !this.isCurrent()) return false;
    this.commit(undefined,undefined,checkpoint);
    return true;
  }
  private commit(action?: Mutation, paired?: PairedWrite, checkpoint?: Writer['checkpoint']): string {
    if (this.start) {
      // Merely opening a new vault must never race a late transfer. Stage the
      // first user mutation together with the initial record in one rename.
      return this.protect(() => {
        this.verify(false);
        const {
          next: { manifest, parts },
        } = updateNamed(this.image, action);
        const seed = this.initialProfile()!;
        if (paired) seed[paired.name] = paired.raw;
        const disk = this.start!({ manifest, parts, state: readProjection(manifest, parts) }, seed);
        this.local = disk.local;
        this.stamps = disk.stamps;
        this.image = { manifest, parts, state: this.image.state };
        this.start = undefined;
        if (paired?.name === 'preferences.json') this.publishPreferences(paired.raw);
        return manifest.tip;
      });
    }
    return this.protect(() =>
      withAdmission(this.local.folder, () => {
        const { next, changed, cut } = updateNamed(this.image, action, { writer: this.deviceId, checkpoint, maintenance: !action });
        if (cut) {
          checkLineage(next.state, this.image.state);
          this.verify(true);
          retainOriginal(this.local.folder, this.image);
        }
        const tip = next.manifest.tip;
        // Keep both alternatives local until the same business revision is
        // verified. A crash on either side of the manifest cannot split a
        // preferences change from its shared paths or delivery rules.
        if (paired) {
          this.verify(false);
          const before = this.readPrivate(paired.name) ?? null;
          if (before !== paired.raw)
            this.installPrivate(
              paired.name,
              JSON.stringify({
                swPrivateChange: 1,
                tip,
                before,
                after: paired.raw,
              })
            );
        }
        const sealed = seal(next.manifest);
        withReplacements(this.local.folder, (files) => this.publishChanges(next, changed, sealed, files, cut));
        if (cut) {
          finishCut(this.loc, this.local.folder, next);
          if (next.state.todoBase !== this.image.state.todoBase) saveHistoryIndex(this.local);
        }
        if (this.stamps.size > 4 * next.parts.length + 32) this.stamps.clear();
        const active = this.image.state;
        this.image = next;
        this.anchor?.save({ id: next.manifest.id, tip });
        this.verify(false, sealed);
        if (cut) {
          Object.assign(active, next.state);
          this.image.state = active;
        } else if (next.manifest.format === 3) active.revisions = knownTips(next.manifest);
        if (paired?.name === 'preferences.json') this.publishPreferences(paired.raw);
        else if (paired) this.installPrivate(paired.name, paired.raw);
        return tip;
      })
    );
  }

  private publishChanges(next: Image, changed: readonly number[], sealed: string, files: Replacements, cut: boolean): void {
    const { live } = this.loc;
    const { folder, deviceId } = this.local;
    const manifestPath = join(live, MANIFEST);
    const manifest = Buffer.from(sealed);
    const receipt = receiptFor(deviceId, next.manifest, sealed);
    const targets = changed.map((i) => ({
      path: join(live, member(next.manifest, i)),
      old: this.image.parts[this.image.manifest.parts.findIndex((_, j) =>
        member(this.image.manifest,j) === member(next.manifest,i))],
      bytes: next.parts[i],
    }));
    // A full disk while staging the recovery copy must not publish a new
    // shared version. New shared names still require exclusive creation.
    for (const { path, old, bytes } of targets) if (old) files.prepare(path, bytes);
    files.prepare(manifestPath, manifest);
    prepareMirrors(folder, next, changed, files);
    files.prepare(join(folder, RECEIPT), Buffer.from(receipt));
    // Recheck under the lock, after the potentially slow flushes and before
    // touching any shared file, including the first exclusive creation.
    const previous = seal(this.image.manifest);
    this.verify(false, previous);
    files.checkPrepared();
    if (cut) {
      replace(folder, CUT, undefined, Buffer.from(cutRecord(this.image.manifest, next.manifest)), folder);
      this.verify(true, previous);
    }
    for (const { path, old, bytes } of targets) {
      if (old) files.install(path, old, bytes, this.stamps);
      else {
        if (dirname(path) !== live) mkdir(dirname(path));
        else checkDir(live);
        fresh(path, bytes);
      }
    }
    requireSource(this.loc, live);
    assertMembers(live, next.manifest);
    files.publish(manifestPath, Buffer.from(previous), manifest);
    this.verifyLive(next, false, sealed);
    this.local = confirm(folder, deviceId, next, this.stamps, this.local, changed, { files, receipt });
  }

  exportVerified(): string {
    return exportVerified(this.loc.root, relative(this.loc.root, this.loc.plugin));
  }
}
