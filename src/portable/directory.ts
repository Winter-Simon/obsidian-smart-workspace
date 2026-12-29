import {
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonical } from '../todo/model';
import {
  checkLineage,
  describe,
  hash,
  partName,
  PORTABLE_ROOT,
  TRIAL_ROOT,
  PortableError,
  readManifest,
  replay,
  seal,
  split,
  text,
  workspaceId,
  type Manifest,
  type Projection,
} from './format';

export type Image = { manifest: Manifest; parts: Buffer[]; state: Projection };
type Local = { folder: string; deviceId: string; image: Image; receipt: string };
type TransferPaths = { root: string; live: string; trial: string };
type Locations = TransferPaths & { privateRoot: string; index: string };
type PrivateFile = 'preferences.json' | 'device.json' | 'active.json';
export type PairedWrite = { name: Exclude<PrivateFile, 'active.json'>; raw: string };
export type ProfileSeed = Partial<Record<PrivateFile, string>>;
const MANIFEST = 'manifest.json';
const RECEIPT = 'verified.json';
const STANDBY = 'standby.json';
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function stat(path: string) {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    if (!absent(error)) throw error;
  }
}
function checkDir(path: string): void {
  const info = stat(path);
  if (!info?.isDirectory() || info.isSymbolicLink() || relative(path, realpathSync.native(path)))
    throw new PortableError('invalid');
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
function read(path: string): Buffer {
  const info = realFile(path);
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
      BigInt(bytes.length) !== end.size
    )
      throw new PortableError('changed');
    return bytes;
  } finally {
    closeSync(fd);
  }
}
function fresh(path: string, value: string | Buffer): void {
  const fd = openSync(path, 'wx');
  try {
    writeFileSync(fd, value);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (!read(path).equals(Buffer.from(value))) throw new PortableError('changed');
}

/** Keep temporary files outside the transfer directory. Never replace a
 * known file unless it still has the exact bytes admitted by this session. */
function replace(folder: string, name: string, previous: Buffer | undefined, next: Buffer, privateFile = false): void {
  checkDir(folder);
  const path = join(folder, name);
  if (previous === undefined && !privateFile) {
    fresh(path, next);
    return;
  }
  const stage = join(dirname(folder), '.sw-write-' + randomUUID() + '.tmp');
  fresh(stage, next);
  try {
    checkDir(folder);
    if (previous === undefined ? stat(path) : !read(path).equals(previous)) throw new PortableError('changed');
    renameSync(stage, path);
    if (!read(path).equals(next)) throw new PortableError('changed');
  } finally {
    if (stat(stage) && read(stage).equals(next)) unlinkSync(stage);
  }
}
function sameOrInside(parent: string, path: string): boolean {
  const r = relative(parent, path);
  return !r || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep));
}
function transferPaths(root: string): TransferPaths {
  return { root, live: join(root, PORTABLE_ROOT), trial: join(root, TRIAL_ROOT) };
}

// Discover without creating a receiving folder. Keep this check separate from
// local recovery, which must also work when the vault contains invalid links.
function sourceFolder({ root, live, trial }: TransferPaths): string | undefined {
  checkDir(root);
  const parent = dirname(live);
  if (stat(parent)) checkDir(parent);
  const current = stat(live);
  if (stat(trial)) {
    if (current) throw new PortableError('locations');
    return trial;
  }
  return current ? live : undefined;
}
function requireSource(paths: TransferPaths, expected: string | undefined): void {
  if (sourceFolder(paths) !== expected) throw new PortableError('changed');
}
export function locations(vault: string): Locations {
  const root = resolve(vault);
  checkDir(root);
  if (!process.env.LOCALAPPDATA || !isAbsolute(process.env.LOCALAPPDATA)) throw new PortableError('local');
  const profile = resolve(process.env.LOCALAPPDATA);
  const privateRoot = join(profile, 'SmartWorkSpace', 'PortableV1');
  if (sameOrInside(root, privateRoot) || sameOrInside(privateRoot, root)) throw new PortableError('local');
  const key = hash(process.platform === 'win32' ? root.toLowerCase() : root);
  for (const dir of [profile, dirname(privateRoot), privateRoot]) if (stat(dir)) checkDir(dir);
  return { ...transferPaths(root), privateRoot, index: join(privateRoot, 'vault-' + key + '.json') };
}
function preparePrivate(loc: Locations): void {
  const profile = dirname(dirname(loc.privateRoot));
  if (!stat(profile)) mkdirSync(profile, { recursive: true });
  checkDir(profile);
  mkdir(dirname(loc.privateRoot));
  mkdir(loc.privateRoot);
}
// The original profile checksum domain is part of the v1 format, independent of the folder name.
function indexValue(id: string): string {
  return canonical({ id, version: 1, checksum: hash('SW-Sync/v1/' + id) });
}
function indexId(loc: Locations): string | undefined {
  if (!stat(loc.index)) return;
  try {
    const raw = text(read(loc.index)),
      { id } = JSON.parse(raw);
    workspaceId(id);
    if (raw !== indexValue(id)) throw Error('Invalid workspace binding');
    return id;
  } catch (error) {
    throw new PortableError('local', error);
  }
}

function receiptFor(deviceId: string, manifest: Manifest): string {
  const verified = seal(manifest);
  return canonical({ deviceId, verified, checksum: hash(deviceId + '\n' + verified) });
}
// Only the receipt selects the local image. In particular, staging a longer
// tail cannot invalidate the previous receipt, even across a power failure.
function mirrorName(manifest: Manifest, index: number): string {
  return 'verified-' + index + '-' + manifest.parts[index].sha256 + '.sws';
}
function loadLocal(loc: Locations, id: string, required: boolean): Local | undefined {
  workspaceId(id);
  const folder = join(loc.privateRoot, id);
  try {
    if (stat(folder)) checkDir(folder);
    if (!required && !stat(join(folder, RECEIPT))) return;
    checkDir(folder);
    const receipt = text(read(join(folder, RECEIPT)));
    const { deviceId, verified } = JSON.parse(receipt);
    workspaceId(deviceId);
    const manifest = readManifest(verified);
    if (manifest.id !== id || receipt !== receiptFor(deviceId, manifest)) throw Error('Bad confirmation record');
    const parts = manifest.parts.map((_, i) => read(join(folder, mirrorName(manifest, i))));
    return { folder, deviceId, receipt, image: { manifest, parts, state: replay(manifest, parts) } };
  } catch (error) {
    throw new PortableError('local', error);
  }
}

function assertMembers(folder: string, manifest: Manifest): void {
  checkDir(folder);
  const expected = new Set([MANIFEST, ...manifest.parts.map((_, i) => partName(i))]);
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !expected.delete(entry.name))
      throw new PortableError(/^part-\d+\.sws$/.test(entry.name) ? 'incomplete' : 'conflict');
  }
  if (expected.size) throw new PortableError('incomplete');
}
function incoming(folder: string): Image {
  checkDir(folder);
  const file = join(folder, MANIFEST);
  if (!stat(file)) throw new PortableError('incomplete');
  const raw = read(file),
    manifest = readManifest(text(raw));
  assertMembers(folder, manifest);
  const parts = manifest.parts.map((_, i) => read(join(folder, partName(i))));
  const state = replay(manifest, parts);
  if (!read(file).equals(raw)) throw new PortableError('changed');
  return { manifest, parts, state };
}
function verifyIncoming(folder: string, candidate: Image): void {
  if (seal(incoming(folder).manifest) !== seal(candidate.manifest)) throw new PortableError('changed');
}

function stageNew(paths: TransferPaths, image: Image): void {
  requireSource(paths, undefined);
  const folder = dirname(paths.live),
    stage = join(folder, '.sw-stage-' + randomUUID());
  mkdir(folder);
  mkdirSync(stage);
  image.parts.forEach((bytes, i) => fresh(join(stage, partName(i)), bytes));
  fresh(join(stage, MANIFEST), seal(image.manifest));
  requireSource(paths, undefined);
  renameSync(stage, paths.live);
}
function retireDeadOwner(lock: string): void {
  checkDir(lock);
  const raw = text(read(join(lock, 'owner.json')));
  const { pid, token } = JSON.parse(raw);
  workspaceId(token);
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff || canonical({ pid, token }) !== raw)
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
function confirm(folder: string, deviceId: string, next: Image, previous?: Local, start = 0): Local {
  for (let i = start; i < next.parts.length; i++) {
    const name = mirrorName(next.manifest, i),
      path = join(folder, name);
    if (!stat(path)) replace(folder, name, undefined, next.parts[i], true);
    else if (!read(path).equals(next.parts[i])) throw new PortableError('local');
  }
  const receipt = receiptFor(deviceId, next.manifest);
  replace(folder, RECEIPT, previous && Buffer.from(previous.receipt), Buffer.from(receipt), true);
  // Retire only the previous verified tail after its replacement is durable.
  // Unrecognized files and interrupted candidates remain untouched.
  if (previous) {
    const old = previous.image,
      last = old.parts.length - 1;
    if (old.manifest.parts[last].sha256 !== next.manifest.parts[last].sha256) {
      const path = join(folder, mirrorName(old.manifest, last));
      try {
        if (
          read(path).equals(old.parts[last]) &&
          next.parts[last].subarray(0, old.parts[last].length).equals(old.parts[last])
        )
          unlinkSync(path);
      } catch {
        /* A leftover private part cannot change the committed receipt. */
      }
    }
  }
  return { folder, deviceId, receipt, image: next };
}

/** Loading is read-only. Accept is called only after domain-level validation
 * and a second inspection, so an incoming half-transfer cannot poison trust. */
export function inspectDirectory(
  root: string,
  resume = false
): {
  image?: Image;
  deviceId: string;
  known: boolean;
  relocating: boolean;
  accept: (candidate: Image, seed?: ProfileSeed) => PortableDirectory;
} {
  const loc = locations(root),
    known = indexId(loc);
  const source = sourceFolder(loc);
  if (!source && known) throw new PortableError('missing');
  const image = source ? incoming(source) : undefined;
  if (image && known && known !== image.manifest.id) throw new PortableError('foreign');
  const previous = image && loadLocal(loc, image.manifest.id, !!known);
  if (image && previous) checkLineage(image.state, previous.image.state);
  const parked = previous && stat(join(previous.folder, STANDBY)) ? read(join(previous.folder, STANDBY)) : undefined;
  if (parked && previous && image) {
    const tip = text(parked);
    if (!previous.image.state.revisions.has(tip)) throw new PortableError('local');
    if (!resume && tip === image.manifest.tip) throw new PortableError('standby');
  }
  const deviceId = previous?.deviceId ?? randomUUID();
  return {
    image,
    deviceId,
    known: !!known,
    relocating: source === loc.trial,
    accept(candidate, seed) {
      if (image && image !== candidate) throw new PortableError('changed');
      const id = candidate.manifest.id;
      workspaceId(id);
      preparePrivate(loc);
      const folder = join(loc.privateRoot, id);
      mkdir(folder);
      return withAdmission(folder, () => {
        if (known !== indexId(loc)) throw new PortableError('changed');
        const current = loadLocal(loc, id, !!known);
        if (current?.receipt !== previous?.receipt) throw new PortableError('changed');
        const flag = join(folder, STANDBY);
        if (parked ? !read(flag).equals(parked) : stat(flag)) throw new PortableError('changed');
        requireSource(loc, source);
        if (!image) {
          // Finish preserving device state before exposing the new directory.
          // A restart immediately after publication can now use the saved profile.
          for (const name of ['preferences.json', 'device.json', 'active.json'] as const) {
            const raw = seed?.[name];
            if (raw !== undefined) replace(folder, name, undefined, Buffer.from(raw), true);
          }
          stageNew(loc, candidate);
        } else if (source === loc.trial) {
          // A v1 trial differs only in location. Validate the original a
          // second time after domain replay, then move it as a unit. A stop
          // on either side of the rename leaves one discoverable directory.
          verifyIncoming(source, candidate);
          mkdir(dirname(loc.live));
          requireSource(loc, source);
          renameSync(source, loc.live);
        }
        requireSource(loc, loc.live);
        verifyIncoming(loc.live, candidate);
        requireSource(loc, loc.live);
        const local =
          current?.image.manifest.tip === candidate.manifest.tip
            ? current
            : confirm(folder, deviceId, candidate, current);
        if (!known) replace(loc.privateRoot, basename(loc.index), undefined, Buffer.from(indexValue(id)), true);
        if (parked && read(flag).equals(parked)) unlinkSync(flag);
        return new PortableDirectory(loc, local, candidate);
      });
    },
  };
}

export function lastVerified(root: string): Image | undefined {
  const loc = locations(root),
    id = indexId(loc);
  return id ? loadLocal(loc, id, true)?.image : undefined;
}

export function exportVerified(root: string): string {
  const loc = locations(root),
    image = lastVerified(root);
  if (!image) throw new PortableError('local');
  const parent = join(loc.privateRoot, 'recovery-' + randomUUID());
  mkdirSync(parent);
  const paths = transferPaths(parent);
  stageNew(paths, image);
  verifyIncoming(paths.live, image);
  return paths.live;
}

type Stamp = { dev: bigint; ino: bigint; ctimeNs: bigint; mtimeNs: bigint; size: bigint };
function sameFile(a: Stamp | undefined, b: Stamp): boolean {
  return a?.ino === b.ino && a.dev === b.dev && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size;
}

export class PortableDirectory {
  private stamps = new Map<string, Stamp>();
  private failure?: PortableError;
  onPause?: (error: PortableError) => void;
  constructor(
    private loc: Locations,
    private local: Local,
    private image: Image
  ) {}
  get deviceId() {
    return this.local.deviceId;
  }
  get localFolder() {
    return this.local.folder;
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
    const entry = JSON.parse(raw);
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
  readPreferences(): Record<string, unknown> | undefined {
    const raw = this.readPrivate('preferences.json');
    if (raw === undefined) return;
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PortableError('local');
    return value;
  }
  savePreferences(value: Record<string, unknown>): void {
    this.savePrivate('preferences.json', JSON.stringify(value));
  }
  savePrivate(file: PrivateFile, raw: string): void {
    this.protect(() => {
      this.verify(false);
      this.installPrivate(file, raw);
    });
  }
  private installPrivate(file: PrivateFile, raw: string): void {
    const path = join(this.local.folder, file);
    const next = Buffer.from(raw);
    const old = stat(path) ? read(path) : undefined;
    if (!old?.equals(next)) replace(this.local.folder, file, old, next, true);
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
  private verify(full: boolean): void {
    const { manifest } = this.image;
    checkDir(this.local.folder);
    if (stat(join(this.local.folder, STANDBY))) throw new PortableError('standby');
    if (indexId(this.loc) !== manifest.id || text(read(join(this.local.folder, RECEIPT))) !== this.local.receipt)
      throw new PortableError('local');
    this.verifyLive(this.image, full);
    this.verifyParts(this.local.folder, this.image, full);
  }
  private verifyLive(image: Image, full: boolean): void {
    requireSource(this.loc, this.loc.live);
    const { manifest } = image;
    assertMembers(this.loc.live, manifest);
    if (text(read(join(this.loc.live, MANIFEST))) !== seal(manifest)) throw new PortableError('changed');
    this.verifyParts(this.loc.live, image, full);
  }
  private verifyParts(folder: string, { manifest, parts }: Image, full: boolean): void {
    for (let i = 0; i < parts.length; i++) {
      const file = join(folder, folder === this.loc.live ? partName(i) : mirrorName(manifest, i)),
        info = realFile(file);
      if (full || i === parts.length - 1 || !sameFile(this.stamps.get(file), info)) {
        if (!read(file).equals(parts[i])) throw new PortableError(folder === this.loc.live ? 'changed' : 'local');
        if (i < parts.length - 1) this.stamps.set(file, info);
      }
    }
  }
  check(full = false): void {
    this.protect(() => this.verify(full));
  }
  /** Called after the producer queues have drained. The receiving PC sees
   * no lock or flag. Only this device waits when it next sees the same tip. */
  standby(): void {
    this.protect(() =>
      withAdmission(this.local.folder, () => {
        this.verify(true);
        replace(this.local.folder, STANDBY, undefined, Buffer.from(this.image.manifest.tip), true);
      })
    );
    this.failure = new PortableError('standby');
  }
  /** One small, bounded tail replacement. The manifest is the sole commit
   * point. An interrupted tail never matches an older manifest, and the
   * previous local prefix remains recoverable until confirmation completes. */
  append(line: string, tip: string, paired?: PairedWrite): void {
    this.protect(() =>
      withAdmission(this.local.folder, () => {
        this.verify(false);
        // Keep both alternatives local until the same business revision is
        // verified. A crash on either side of the manifest cannot split a
        // preferences change from its shared paths or delivery rules.
        if (paired) {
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
        const { manifest, parts, state } = this.image;
        const start = parts.length - 1;
        const tail = split(Buffer.concat([parts[start], Buffer.from(line)]));
        const next: Image = {
          manifest: { ...manifest, tip, parts: [...manifest.parts.slice(0, start), ...tail.map(describe)] },
          parts: [...parts.slice(0, start), ...tail],
          state,
        };
        for (let index = 0; index < tail.length; index++) {
          const at = start + index;
          if (!tail[index].equals(parts[at] ?? Buffer.alloc(0)))
            replace(this.loc.live, partName(at), parts[at], tail[index]);
        }
        requireSource(this.loc, this.loc.live);
        assertMembers(this.loc.live, next.manifest);
        replace(this.loc.live, MANIFEST, Buffer.from(seal(manifest)), Buffer.from(seal(next.manifest)));
        this.verifyLive(next, false);
        this.local = confirm(this.local.folder, this.local.deviceId, next, this.local, start);
        this.image = next;
        this.verify(false);
      })
    );
  }
  exportVerified(): string {
    return exportVerified(this.loc.root);
  }
}
