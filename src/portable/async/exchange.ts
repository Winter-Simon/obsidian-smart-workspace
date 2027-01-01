import { join, dirname } from 'node:path';
import { readdirSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { findExchange, portableIO as io } from '../directory';
import {
  EXCHANGE_HEADER as HEADER,
  EXCHANGE_SECTIONS as kinds,
  EXCHANGE_PATHS,
  PORTABLE_ROOT,
  type ExchangeLocation,
} from '../shared';
import { hash, PortableError, text, workspaceId } from '../format';
import { canonical } from '../../todo/model';
import {
  CHUNK,
  idPattern,
  MAX_BYTES,
  requireValid,
  validSeed,
  validatePacket,
  type Batch,
  type Entry,
  type Packet,
  type Receipt,
  type Seed,
  type Ticket,
} from './protocol';

type Header = { format: 4; generation: string; seed: string; workspace: string; owner: string };
type Fragment = {
  format: 4;
  generation: string;
  id: string;
  part: number;
  total: number;
  data: string;
  checksum: string;
};
const fragmentHash = (f: Omit<Fragment, 'checksum'>) =>
  hash([f.generation, f.id, f.part, f.total, f.data].join('/'));
export type Listing = {
  header?: Header;
  seed?: Seed;
  batches: Map<string, Batch>;
  tickets: Ticket[];
  receipts: Receipt[];
  paths: Map<string, string[]>;
  damaged: number;
  pending: number;
  blocked: boolean;
};
export const bytes = (value: unknown) => Buffer.from(canonical(value) + '\n');
export const readJson = <T>(file: string): T => JSON.parse(text(io.read(file)));
export const checkedFolder = (parent: string, name: string) => {
  io.checkDir(parent);
  const folder = join(parent, name);
  io.mkdir(folder);
  return folder;
};
export function writeNew(folder: string, name: string, raw: Buffer, stage: string) {
  io.checkDir(folder);
  const path = join(folder, name);
  if (!io.stat(path)) io.replace(folder, name, undefined, raw, stage);
  requireValid(io.read(path).equals(raw), 'changed');
}
export function replaceJson(folder: string, name: string, value: unknown) {
  io.checkDir(folder);
  const path = join(folder, name);
  const next = bytes(value),
    old = io.stat(path) ? io.read(path) : undefined;
  if (!old?.equals(next)) io.replace(folder, name, old, next, folder);
  requireValid(io.read(path).equals(next), 'local');
}
// Seeds are immutable after admission. A multi-megabyte seed must not be
// serialized on a keystroke, observer tick or per-fragment publication.
const headers = new WeakMap<Seed, Header>();
export function seedHeader(s: Seed): Header {
  const cached = headers.get(s);
  if (cached) return cached;
  const header: Header = {
    format: 4,
    generation: s.generation,
    workspace: s.workspace,
    owner: s.owner,
    seed: hash(bytes(s)),
  };
  headers.set(s, header);
  return header;
}
type FileCache = { stamp: ReturnType<typeof io.realFile>; item: Fragment };
const bound = 3 * 1024 * 1024;
const bucket = ({ actor, seq }: Entry, size: number) => actor.slice(0, 12) + '-' + Math.floor((seq - 1) / size);

function readHeader(folder: string): Header | undefined {
  io.checkDir(folder);
  const path = join(folder, HEADER);
  if (!io.stat(path)) return;
  requireValid(io.realFile(path).size < 4096n);
  const h = readJson<Header>(path);
  requireValid(h?.format === 4 && idPattern.test(h.seed));
  workspaceId(h.workspace);
  workspaceId(h.generation);
  workspaceId(h.owner);
  return h;
}

// The explorer may open before an incoming workspace has been enrolled.
// A folder name alone is never enough to conceal a user's files.
export function hasVisibleExchangeHeader(vault: string) {
  try {
    return findExchange(vault) === 'visible' && !!readHeader(join(vault, EXCHANGE_PATHS.visible));
  } catch {
    return false;
  }
}

// Names only locate bytes. Validation and deduplication use the complete
// envelope and action identities, including after a provider renames a copy.
export class ExchangeFiles {
  readonly root: string;
  private cache = new Map<string, FileCache>();
  private decoded = new Map<string, { members: Fragment[]; item: Packet | Seed }>();
  private lastHeader?: Header;
  private fingerprint = '';
  private exportNumber = 0;
  constructor(
    private vault: string,
    private staging: string,
    readonly location: ExchangeLocation = 'hidden',
    private layout: 'exchange' | 'recovery' = 'exchange'
  ) {
    requireValid(location === 'hidden' || location === 'visible');
    this.root = join(vault, EXCHANGE_PATHS[location]);
  }
  head(): Header | undefined {
    const found = findExchange(this.vault);
    if (!found) return;
    requireValid(found === this.location, 'exchangePath');
    const h = readHeader(this.root);
    if (!h) return;
    if (this.lastHeader && canonical(this.lastHeader) !== canonical(h)) throw new PortableError('foreign');
    this.lastHeader = h;
    return h;
  }
  requireHeader(header: Header) {
    const current = this.head();
    requireValid(current, 'missing');
    requireValid(canonical(current) === canonical(header), 'foreign');
  }
  create(seed: Seed) {
    requireValid(!findExchange(this.vault), 'locations');
    requireValid(!io.stat(this.root), 'occupied');
    requireValid((seed.location ?? 'visible') === this.location, 'exchangePath');
    if (this.location === 'hidden') checkedFolder(this.vault, PORTABLE_ROOT);
    io.mkdir(this.root);
    const h = seedHeader(seed);
    this.publish(seed, h);
    writeNew(this.root, HEADER, bytes(h), this.staging);
    this.requireHeader(h);
  }
  // A receipt summarizes this PC's verified prefixes. Only its origin can
  // advance it. Replacing this one file avoids a sync deletion for every ack.
  // Business events, tickets and other PCs' files remain immutable.
  publishReceipt(
    next: Receipt,
    header: Header,
    listing: Listing,
    force: boolean,
    supersedes: (old: Receipt) => boolean
  ) {
    const raw = bytes(next);
    const id = hash(raw);
    const name = 'ack-' + next.actor + '.json';
    const path = join(this.root, 'control', name);
    const known = listing.paths.get(id);
    const valid = known && listing.receipts.some((r) => r.actor === next.actor && hash(bytes(r)) === id);
    if (valid && (known.includes(path) || (raw.length > CHUNK && this.intact(id, listing)))) return;
    this.requireHeader(header);
    validatePacket(next, header.generation);
    if (raw.length > CHUNK) {
      // Very large pack inventories still use the immutable fragment format.
      this.publish(next, header);
      return;
    }
    const dir = checkedFolder(this.root, 'control');
    const fields = {
      format: 4 as const,
      generation: header.generation,
      id,
      part: 0,
      total: 1,
      data: raw.toString('base64'),
    };
    const data = bytes({ ...fields, checksum: fragmentHash(fields) });
    let previous: Buffer | undefined;
    if (io.stat(path)) {
      const file = this.cache.get(path);
      const old =
        file &&
        file.item.total === 1 &&
        io.sameFile(file.stamp, io.realFile(path)) &&
        listing.receipts.find((r) => r.actor === next.actor && hash(bytes(r)) === file.item.id);
      if (!old && listing.damaged) {
        // Never overwrite a torn file. Only an explicit resend may place
        // a replacement beside it, and repeated attempts are idempotent.
        if (force && !valid) this.publish(next, header, true);
        return;
      }
      requireValid(old && supersedes(old), 'changed');
      previous = bytes(file.item);
      if (previous.equals(data)) return;
    }
    io.replace(dir, name, previous, data, this.staging);
    requireValid(io.read(path).equals(data), 'changed');
  }
  publish(item: Packet | Seed, h: Header, repair = false): string {
    const raw = bytes(item),
      id = hash(raw);
    requireValid(raw.length <= MAX_BYTES);
    const total = Math.ceil(raw.length / CHUNK);
    let folder: string;
    if (this.layout === 'recovery') {
      // The export is created once in its own directory, often deep inside
      // a plugin profile. Keep paths short for ordinary Windows copy tools.
      // The receiver verifies identities from the bytes, never the filename.
      if (!('format' in item)) this.requireHeader(h);
      const section = 'format' in item ? 'base' : item.type === 'batch' ? 'changes' : 'control';
      folder = checkedFolder(this.root, section);
      if (section === 'changes') folder = checkedFolder(folder, Math.floor(this.exportNumber / 256).toString(36));
    } else if ('format' in item) folder = checkedFolder(this.root, 'base');
    else {
      this.requireHeader(h);
      if (repair) folder = checkedFolder(this.root, 'repair');
      else if (item.type === 'batch' || item.type === 'pack') {
        const top = checkedFolder(this.root, item.type === 'batch' ? 'changes' : 'packs');
        // Bound fan-out even when an offline device delays retirement.
        folder = checkedFolder(top, bucket(item.entries[0], item.type === 'batch' ? 256 : 65536));
      } else folder = checkedFolder(this.root, 'control');
    }
    for (let part = 0; part < total; part++) {
      const data = raw.subarray(part * CHUNK, (part + 1) * CHUNK).toString('base64');
      const fields = { format: 4 as const, generation: h.generation, id, part, total, data };
      const chunk: Fragment = { ...fields, checksum: fragmentHash(fields) };
      const name =
        this.layout === 'recovery'
          ? 'r' + (this.exportNumber++).toString(36) + '.json'
          : (repair ? randomUUID().slice(0, 12) + '-' : '') + id.slice(0, 32) + '-' + part + '.json';
      writeNew(folder, name, bytes(chunk), this.staging);
    }
    return id;
  }
  private walk() {
    const paths = new Map<string, ReturnType<typeof io.realFile>>();
    let damaged = 0;
    const walk = (dir: string, depth: number) => {
      io.checkDir(dir);
      for (const item of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, item.name);
        if (dir === this.root && item.name === HEADER) continue;
        if (item.isDirectory() && depth < 2 && (depth > 0 || kinds.some((k) => k === item.name))) {
          walk(p, depth + 1);
        } else if (item.isFile() && item.name.toLowerCase().endsWith('.json')) {
          const stamp = io.realFile(p);
          if (stamp.size > BigInt(bound)) damaged++;
          else paths.set(p, stamp);
        } else damaged++;
      }
    };
    walk(this.root, 0);
    const key = hash(
      [...paths]
        .map(([p, s]) => p + '|' + s.ino + '|' + s.size + '|' + s.ctimeNs + '|' + s.mtimeNs)
        .sort()
        .join('\n') +
        '#' +
        damaged
    );
    return { paths, damaged, key };
  }
  changed(header: Header) {
    this.requireHeader(header);
    return this.walk().key !== this.fingerprint;
  }
  scan(expect?: Header, full = false): Listing {
    const header = this.head();
    requireValid(header, 'incomplete');
    if (expect) requireValid(canonical(expect) === canonical(header), 'foreign');
    const walk = this.walk();
    const result: Listing = {
      header,
      batches: new Map(),
      tickets: [],
      receipts: [],
      paths: new Map(),
      damaged: walk.damaged,
      pending: 0,
      blocked: false,
    };
    const groups = new Map<string, Map<number, Fragment>>();
    for (const [path, stamp] of walk.paths) {
      try {
        let chunk = this.cache.get(path);
        if (full || !chunk || !io.sameFile(chunk.stamp, stamp)) {
          const item = readJson<Fragment>(path);
          // Never cache a future envelope as a readable fragment. Every scan
          // must keep writes paused while this generation needs a newer reader.
          if (typeof item?.format === 'number' && item.format > 4 && item.generation === header.generation) {
            result.blocked = true;
            throw new PortableError('invalid');
          }
          requireValid(item && typeof item.data === 'string' && item.checksum === fragmentHash(item));
          chunk = { stamp, item };
          this.cache.set(path, chunk);
        }
        const f = chunk.item;
        requireValid(
          f &&
            f.format === 4 &&
            f.generation === header.generation &&
            idPattern.test(f.id) &&
            Number.isSafeInteger(f.total) &&
            f.total > 0 &&
            f.total <= Math.ceil(MAX_BYTES / CHUNK) &&
            Number.isSafeInteger(f.part) &&
            f.part >= 0 &&
            f.part < f.total &&
            typeof f.data === 'string' &&
            f.data.length <= (CHUNK * 4) / 3
        );
        const group = groups.get(f.id) ?? new Map<number, Fragment>();
        const previous = group.get(f.part);
        requireValid(!previous || (previous.data === f.data && previous.total === f.total));
        group.set(f.part, f);
        groups.set(f.id, group);
        const paths = result.paths.get(f.id) ?? [];
        paths.push(path);
        result.paths.set(f.id, paths);
      } catch {
        result.damaged++;
      }
    }
    for (const path of this.cache.keys()) if (!walk.paths.has(path)) this.cache.delete(path);
    for (const id of this.decoded.keys()) if (!groups.has(id)) this.decoded.delete(id);
    for (const [id, group] of groups) {
      try {
        const first = group.get(0);
        if (!first || group.size !== first.total) {
          result.pending++;
          continue;
        }
        const cached = full ? undefined : this.decoded.get(id);
        let item = cached?.members.every((piece, i) => piece === group.get(i)) ? cached.item : undefined;
        if (!item) {
          const pieces = Array.from({ length: first.total }, (_, i) => {
            const f = group.get(i);
            requireValid(f && f.total === first.total);
            const piece = Buffer.from(f.data, 'base64');
            requireValid(piece.toString('base64') === f.data && (i === first.total - 1 || piece.length === CHUNK));
            return piece;
          });
          const raw = Buffer.concat(pieces);
          requireValid(raw.length <= MAX_BYTES && hash(raw) === id);
          const data = JSON.parse(text(raw));
          requireValid(bytes(data).equals(raw));
          if (id === header.seed) {
            validSeed(data);
            requireValid(canonical(seedHeader(data)) === canonical(header));
          } else {
            requireValid(!('format' in data));
            if (
              !['batch', 'pack', 'ticket', 'receipt'].includes(data.type) ||
              (Array.isArray(data.entries) && data.entries.some((e: Entry) => e.rules > 1))
            )
              result.blocked = true;
            validatePacket(data, header.generation);
          }
          this.decoded.set(id, {
            members: Array.from({ length: first.total }, (_, i) => group.get(i)!),
            item: data,
          });
          item = data as Packet | Seed;
        }
        if ('format' in item) result.seed = item;
        else if (item.type === 'ticket') result.tickets.push(item);
        else if (item.type === 'receipt') result.receipts.push(item);
        else result.batches.set(id, item);
      } catch {
        result.damaged++;
      }
    }
    this.fingerprint = walk.key;
    return result;
  }

  // Only remove the exact superseded envelopes. Peers may still see them
  // after recovery, so the events remain present in the replacement pack.
  intact(id: string, listing: Listing) {
    const paths = listing.paths.get(id);
    if (!paths?.length) return false;
    const parts = new Set<number>();
    let total = 0;
    for (const file of paths) {
      const known = this.cache.get(file);
      if (!known || known.item.id !== id || !io.stat(file) || !io.sameFile(known.stamp, io.realFile(file)))
        return false;
      parts.add(known.item.part);
      total = known.item.total;
    }
    return total === parts.size;
  }
  replaceable(id: string, listing: Listing) {
    const batch = listing.batches.get(id);
    if (batch?.type !== 'batch') return [];
    const folder = join(this.root, 'changes', bucket(batch.entries[0], 256));
    return (listing.paths.get(id) ?? []).filter((file) => {
      const known = this.cache.get(file);
      return known?.item.id === id && file === join(folder, id.slice(0, 32) + '-' + known.item.part + '.json');
    });
  }
  retire(id: string, listing: Listing) {
    if (listing.header) this.requireHeader(listing.header);
    let removed = 0;
    for (const file of this.replaceable(id, listing)) {
      const known = this.cache.get(file)!;
      requireValid(io.sameFile(known.stamp, io.realFile(file)), 'changed');
      io.checkDir(dirname(file));
      requireValid(
        io.read(file).equals(bytes(known.item)) && io.sameFile(known.stamp, io.realFile(file)),
        'changed'
      );
      unlinkSync(file);
      this.cache.delete(file);
      removed++;
    }
    return removed;
  }
}
