import { join, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readdirSync, renameSync, unlinkSync } from 'node:fs';
import {
  lastVerified,
  locations,
  portableIO as io,
  type LocalAnchor,
  type LocalWatermark,
  type PairedWrite,
  type PrivateFile,
  type ProfileSeed,
} from '../directory';
import { hash, PORTABLE_ROOT, PortableError, text, workspaceId, WRITING } from '../format';
import { EXCHANGE_DIR } from '../shared';
import { bytes, checkedFolder, readJson, replaceJson, seedHeader, writeNew } from './exchange';
import {
  admit,
  covers,
  digest,
  frontier,
  position,
  requireValid,
  validateEntry,
  validSeed,
  type Entry,
  type Frontier,
  type Seed,
} from './protocol';
import { cachedView, cacheView, derive, stateTip, type Materialized } from './derive';
import { checkFileEdit } from './files';
import { rebaseWriting, type PendingWriting } from './writing-review';

export const GUARD = 'manifest.async.json';
type Location = ReturnType<typeof locations>;
type Cursor = {
  format: 4;
  seed: string;
  actor: string;
  device: string;
  seen: Frontier;
  previous: string | null;
  profile: ProfileSeed;
};
const checkpoint = 'cursor.json';
const seedFile = 'base.json';
const PAGE = 64;
const MAX_RANGE = PAGE * 32;
export const ledgerFolder = (loc: Location) => join(loc.privateRoot, 'async-v1');
const packName = (actor: string, seq: number) => actor + '-' + Math.floor((seq - 1) / PAGE) + '.json';
const seal = (value: Cursor) => bytes({ value, checksum: digest(value) });
const sourceMarker = (seed: Seed) => bytes({ format: 4, workspace: seed.workspace, generation: seed.generation });

export function guardExisting(loc: Location, seed: Seed, joinDevice: boolean) {
  io.checkDir(loc.root);
  if (joinDevice) {
    for (const path of [loc.trial, join(loc.root, 'Smart WorkSpace Data'), join(loc.root, '.sws-habits-v1')])
      if (io.stat(path)) {
        io.checkDir(path);
        requireValid(!readdirSync(path).length, 'legacy');
      }
    requireValid(!io.stat(join(loc.privateRoot, 'writing-pending.json')), 'busy');
  }
  const folder = join(loc.root, PORTABLE_ROOT);
  if (io.stat(folder)) {
    io.checkDir(folder);
    const marker = join(folder, GUARD);
    if (io.stat(marker)) requireValid(io.read(marker).equals(sourceMarker(seed)), 'foreign');
    const manifest = join(folder, 'manifest.json');
    if (io.stat(manifest)) {
      const raw = io.read(manifest);
      requireValid(hash(raw) === seed.manifestHash, 'fork');
      if (joinDevice) {
        const parsed = io.readManifest(text(raw));
        requireValid(parsed.format === 3 && parsed.id === seed.workspace && parsed.tip === seed.original, 'fork');
        io.assertMembers(folder, parsed, new Set([GUARD]), seed.location === 'hidden');
        for (const p of parsed.parts) {
          requireValid(
            typeof p.path === 'string' && /^(history\/)?[a-zA-Z0-9-]+\.jsonl?$/.test(p.path),
            'invalid'
          );
          if (p.path.startsWith('history/')) io.checkDir(join(folder, 'history'));
          const path = join(folder, p.path);
          requireValid(io.stat(path) && hash(io.read(path)) === p.sha256, 'incomplete');
        }
      }
    } else if (joinDevice) {
      requireValid(
        readdirSync(folder).every((name) => name === GUARD || (seed.location === 'hidden' && name === EXCHANGE_DIR)),
        'legacy'
      );
      if (seed.location === 'hidden' && io.stat(join(folder, EXCHANGE_DIR))) io.checkDir(join(folder, EXCHANGE_DIR));
    }
  }
}
export function previousProfile(loc: Location, seed: Seed, anchor?: LocalAnchor): ProfileSeed {
  guardExisting(loc, seed, true);
  const old = lastVerified(loc.root, relative(loc.root, loc.plugin));
  const saved = anchor?.read();
  requireValid(!saved || (saved.id === seed.workspace && saved.tip === seed.original), 'fork');
  if (old) requireValid(old.manifest.id === seed.workspace && old.manifest.tip === seed.original, 'fork');
  const folder = join(loc.privateRoot, seed.workspace);
  const profile: ProfileSeed = {};
  if (io.stat(folder)) {
    io.checkDir(folder);
    requireValid(old, 'local');
    for (const name of ['preferences.json', 'active.json', 'device.json'] as const) {
      const path = join(folder, name);
      if (!io.stat(path)) continue;
      const raw = text(io.read(path));
      const data = JSON.parse(raw);
      if (name === 'active.json') requireValid(data === null, 'busy');
      if (data?.swPrivateChange === 1) {
        const value = old.state.revisions.has(data.tip) ? data.after : data.before;
        requireValid(value === null || typeof value === 'string', 'local');
        if (value !== null) profile[name] = value;
      } else profile[name] = raw;
    }
  }
  return profile;
}

// An immutable prefix plus a single checked cursor is the local commit point.
// A staged page may contain an uncommitted tail. Only the prefix bound by the
// cursor and all the predecessor hashes is authoritative after a crash.
export class Ledger {
  readonly folder: string;
  readonly pages: string;
  readonly seed: Seed;
  readonly entries: Entry[] = [];
  private positions = new Map<string, Entry>();
  get index(): ReadonlyMap<string, Entry> {
    return this.positions;
  }
  private raw!: Buffer;
  private cursor!: Cursor;
  private constructor(
    readonly loc: Location,
    seed: Seed,
    private anchor?: LocalAnchor,
    stage?: string
  ) {
    this.folder = stage ?? ledgerFolder(loc);
    this.pages = join(this.folder, 'records');
    this.seed = seed;
  }
  get profile() {
    return this.cursor.profile;
  }
  get actor() {
    return this.cursor.actor;
  }
  get seen() {
    return this.cursor.seen;
  }
  get tip() {
    return stateTip(this.seed, this.seen);
  }
  private watermark(): LocalWatermark {
    return {
      id: this.seed.workspace,
      tip: this.tip,
      replica: { actor: this.actor, generation: this.seed.generation, seen: this.seen },
    };
  }
  // Chromium can persist localStorage several transactions after the fsynced
  // ledger. Prove that the remembered position is an exact closed prefix of
  // this device's verified records. Never treat elapsed time as evidence.
  private includesWatermark(saved: LocalWatermark) {
    if (saved.id !== this.seed.workspace) return false;
    const proof = saved.replica;
    if (proof === undefined) {
      // Pre-enrollment and earlier builds only recorded a single tip.
      return saved.tip === this.tip || saved.tip === this.cursor.previous || saved.tip === this.seed.original;
    }
    if (proof?.actor !== this.actor || proof.generation !== this.seed.generation) return false;
    frontier(proof.seen);
    if (saved.tip !== stateTip(this.seed, proof.seen) || !covers(this.seen, proof.seen, this.index)) return false;
    return Object.entries(proof.seen).every(([actor, [n]]) =>
      covers(proof.seen, this.index.get(actor + '/' + n)!.seen, this.index)
    );
  }
  private cachedCount = 0;
  currentView() {
    const file = join(this.folder, 'view.json');
    if (io.stat(file)) {
      try {
        const result = cachedView(this.seed, this.entries, this.seen, readJson(file));
        this.cachedCount = this.entries.length;
        return result;
      } catch {
        /* A stale or damaged view cannot replace or invalidate the ledger. */
      }
    }
    return derive(this.seed, this.entries, this.seen);
  }
  cache(view: Materialized, closing = false) {
    if (
      this.entries.length < 32 ||
      this.cachedCount === this.entries.length ||
      (!closing && this.entries.length - this.cachedCount < 32) ||
      view.state.commands.length ||
      view.state.tip !== this.tip
    )
      return;
    try {
      this.check();
      replaceJson(this.folder, 'view.json', cacheView(view));
      this.cachedCount = this.entries.length;
    } catch {
      /* Optional acceleration only. Verified original records remain. */
    }
  }
  sent() {
    const path = join(this.folder, 'published.json');
    if (!io.stat(path)) return 0;
    const { actor, n, head } = readJson<{ actor: string; n: number; head: string }>(path);
    requireValid(
      actor === this.actor && this.entries.some((e) => e.actor === actor && e.seq === n && e.digest === head),
      'rollback'
    );
    return n;
  }
  markSent(last: Entry) {
    this.check();
    requireValid(last.actor === this.actor, 'local');
    replaceJson(this.folder, 'published.json', { actor: this.actor, n: last.seq, head: last.digest });
  }
  get vaultPath() {
    return relative(this.loc.root, this.folder).split(sep).join('/');
  }
  static exists(loc: Location) {
    if (!io.stat(ledgerFolder(loc))) return false;
    const folder = ledgerFolder(loc);
    io.checkDir(folder);
    if (io.stat(join(folder, checkpoint))) return true;
    // Never silently reallocate an identity that may have produced records.
    // A crash before the first cursor may leave only a staged seed and pages.
    const pages = join(folder, 'records');
    if (io.stat(pages)) {
      io.checkDir(pages);
      requireValid(readdirSync(pages).length === 0, 'local');
    }
    requireValid(
      !['published.json', 'publication.json', 'fenced.json'].some((p) => io.stat(join(folder, p))),
      'local'
    );
    return false;
  }
  get fenced() {
    return !!io.stat(join(this.folder, 'fenced.json'));
  }
  fence(row: Entry, alternative?: Entry) {
    this.check();
    if (!this.fenced)
      writeNew(
        this.folder,
        'fenced.json',
        bytes({ actor: this.actor, tip: this.tip, received: row, ...(alternative ? { alternative } : {}) }),
        this.folder
      );
  }
  static create(
    loc: Location,
    seed: Seed,
    profile: ProfileSeed,
    entries: Entry[],
    seen: Frontier,
    actor: string,
    anchor?: LocalAnchor
  ) {
    io.preparePrivate(loc);
    io.withAdmission(loc.privateRoot, () => {
      requireValid(!io.stat(ledgerFolder(loc)), 'busy');
      const previous = anchor?.read();
      requireValid(!previous || (previous.id === seed.workspace && previous.tip === seed.original), 'fork');
      // First enrollment can contain thousands of received records. Publish
      // the complete private directory in one rename before moving the anchor.
      const folder = checkedFolder(loc.privateRoot, 'prepare-ledger-' + randomUUID());
      const ledger = new Ledger(loc, seed, undefined, folder);
      const raw = bytes(seed);
      writeNew(folder, seedFile, raw, folder);
      checkedFolder(folder, 'records');
      ledger.cursor = {
        format: 4,
        device: loc.deviceKey,
        actor,
        seed: hash(raw),
        seen: {},
        previous: previous?.tip ?? null,
        profile,
      };
      ledger.install(entries, seen, undefined, true);
      requireValid(!io.stat(ledgerFolder(loc)), 'busy');
      renameSync(folder, ledgerFolder(loc));
    });
    const ledger = Ledger.open(loc, anchor);
    ledger.guard();
    return ledger;
  }
  static open(loc: Location, anchor?: LocalAnchor) {
    const folder = ledgerFolder(loc);
    io.checkDir(folder);
    const seedBytes = io.read(join(folder, seedFile)),
      seed = JSON.parse(text(seedBytes)) as Seed;
    validSeed(seed);
    const ledger = new Ledger(loc, seed, anchor);
    io.checkDir(ledger.pages);
    ledger.raw = io.read(join(folder, checkpoint));
    const { value } = JSON.parse(text(ledger.raw)) as { value: Cursor };
    requireValid(
      value.format === 4 &&
        seal(value).equals(ledger.raw) &&
        value.device === loc.deviceKey &&
        hash(seedBytes) === value.seed &&
        seedHeader(seed).seed === value.seed,
      'local'
    );
    workspaceId(value.actor);
    frontier(value.seen);
    ledger.cursor = value;
    const input: Entry[] = [];
    for (const [actor, [n]] of Object.entries(value.seen)) {
      for (let i = 1; i <= n; ) {
        const rows = readJson<Entry[]>(join(ledger.pages, packName(actor, i)));
        requireValid(
          Array.isArray(rows) &&
            rows.length > 0 &&
            rows.length <= MAX_RANGE &&
            (rows.length <= PAGE || rows.length % PAGE === 0),
          'local'
        );
        const length = Math.min(rows.length, n - i + 1);
        requireValid(length % PAGE === 0 || i + length - 1 === n, 'local');
        for (let j = 0; j < length; j++) {
          const e = rows[j];
          validateEntry(e, seed.generation);
          requireValid(e.actor === actor && e.seq === i + j, 'local');
          input.push(e);
        }
        i += length;
      }
    }
    const loaded = admit([], input);
    requireValid(
      !loaded.pending.length && !loaded.damaged && covers(loaded.seen, value.seen, loaded.index),
      'local'
    );
    ledger.positions = loaded.index;
    for (const entry of loaded.added) ledger.entries.push(entry);
    const saved = anchor?.read();
    requireValid(!saved || ledger.includesWatermark(saved), 'rollback');
    ledger.check(false);
    if (anchor && (saved?.tip !== ledger.tip || !saved.replica)) anchor.save(ledger.watermark());
    return ledger;
  }
  guard() {
    const old = checkedFolder(this.loc.root, PORTABLE_ROOT);
    writeNew(old, GUARD, sourceMarker(this.seed), this.folder);
  }
  check(checkAnchor = true) {
    io.checkDir(this.folder);
    requireValid(io.read(join(this.folder, checkpoint)).equals(this.raw), 'changed');
    if (this.anchor && checkAnchor) {
      const value = this.anchor.read();
      requireValid(value?.tip === this.tip && this.includesWatermark(value), 'local');
    }
  }
  commit(rows: Entry[], seen: Frontier, paired?: PairedWrite) {
    io.withAdmission(this.folder, () => {
      this.check();
      this.install(rows, seen, paired);
    });
  }
  private install(rows: Entry[], seen: Frontier, paired?: PairedWrite, initial = false) {
    io.checkDir(this.pages);
    const pages = new Map<string, Entry[]>();
    for (const e of rows) {
      const name = packName(e.actor, e.seq);
      let page = pages.get(name);
      if (!page) {
        const at = (e.seq - 1) % PAGE;
        page = at ? readJson<Entry[]>(join(this.pages, name)).slice(0, at) : [];
        requireValid(page.length === at, 'local');
        let expected = e.seen[e.actor]?.[1];
        for (let i = at - 1; i >= 0; i--) {
          validateEntry(page[i], this.seed.generation);
          requireValid(page[i].digest === expected, 'local');
          expected = page[i].seen[e.actor]?.[1];
        }
        pages.set(name, page);
      }
      requireValid(page.length === (e.seq - 1) % PAGE, 'local');
      page.push(e);
    }
    // Coalesce only complete adjacent pages from this transaction. A live
    // tail always stays small, and no previously sealed range is rewritten.
    const ranges = new Map<string, { name: string; records: Entry[]; size: number }>();
    const finish = (actor: string) => {
      const range = ranges.get(actor);
      if (!range) return;
      replaceJson(this.pages, range.name, range.records);
      ranges.delete(actor);
    };
    for (const [name, page] of pages) {
      const first = page[0],
        actor = first.actor;
      if (page.length < PAGE) {
        finish(actor);
        replaceJson(this.pages, name, page);
        continue;
      }
      const prior = ranges.get(actor);
      const size = page.reduce(
        (n, { change: c }) => n + (c.kind === 'file' ? c.insert.length : c.kind === 'todo' ? c.raw.length : 0),
        0
      );
      if (
        prior &&
        prior.records.length < MAX_RANGE &&
        prior.size + size <= 1024 * 1024 &&
        prior.records[0].seq + prior.records.length === first.seq
      ) {
        prior.records.push(...page);
        prior.size += size;
      } else {
        finish(actor);
        ranges.set(actor, { name, records: page, size });
      }
    }
    for (const actor of ranges.keys()) finish(actor);
    const next = {
      ...this.cursor,
      seen,
      profile: paired ? { ...this.profile, [paired.name]: paired.raw } : this.profile,
      previous: initial ? this.cursor.previous : this.tip,
    };
    const raw = seal(next);
    io.replace(this.folder, checkpoint, initial ? undefined : this.raw, raw, this.folder);
    requireValid(io.read(join(this.folder, checkpoint)).equals(raw), 'local');
    this.raw = raw;
    this.cursor = next;
    for (const row of rows) {
      this.entries.push(row);
      this.positions.set(position(row), row);
    }
    this.anchor?.save(this.watermark());
  }
  savePrivate(name: PrivateFile, raw: string) {
    io.withAdmission(this.folder, () => {
      this.check();
      const next = { ...this.cursor, profile: { ...this.profile, [name]: raw } };
      const encoded = seal(next);
      io.replace(this.folder, checkpoint, this.raw, encoded, this.folder);
      requireValid(io.read(join(this.folder, checkpoint)).equals(encoded), 'local');
      this.raw = encoded;
      this.cursor = next;
    });
  }
  pendingCounts() {
    const path = join(this.folder, 'counts.json');
    if (!io.stat(path)) return;
    this.check();
    const old = readJson<PendingWriting>(path);
    requireValid(typeof old.content === 'string', 'local');
    return old;
  }
  pending(base: string | undefined, content: string, review?: PendingWriting['review']) {
    this.check();
    const from = base === undefined ? null : hash(base);
    const old = this.pendingCounts();
    requireValid(!old || old.from === from || old.content === base, 'local');
    if (review) checkFileEdit(WRITING, base, content, []);
    replaceJson(this.folder, 'counts.json', { from, content, ...(review && { review }) });
  }
  resume(base: string | undefined, save: (next: string) => void, ids: string[], review?: PendingWriting['review']):
    { pending?: string; recovery?: string } | undefined {
    const old = this.pendingCounts();
    if (!old) return;
    let content = old.content;
    if (base !== old.content) {
      if (old.from !== (base === undefined ? null : hash(base))) {
        const next = base && rebaseWriting(old, base, ids);
        if (!next) {
          const recovery = 'counts-recovery-' + randomUUID() + '.json';
          writeNew(this.folder, recovery, bytes(old), this.folder);
          this.finish(old.content);
          return { recovery: join(this.folder, recovery) };
        }
        // Write the exact new target first. A crash after the journal commit
        // but before cleanup will see content === base and never add twice.
        content = next;
        const rebased = { from: hash(base!), content, ...(review && { review }) };
        io.replace(this.folder, 'counts.json', bytes(old), bytes(rebased), this.folder);
      }
      try {
        if (content !== base) save(content);
      } catch (error) {
        if (!review || !(error instanceof PortableError) || error.code !== 'review') throw error;
        // Also upgrade a pre-fix counts.json still matching its original base.
        this.pending(base, content, review);
        return { pending: content };
      }
    }
    this.finish(content);
  }
  finish(content: string) {
    const path = join(this.folder, 'counts.json');
    if (!io.stat(path)) return;
    this.check();
    requireValid(readJson<{ content: string }>(path).content === content, 'changed');
    unlinkSync(path);
  }
}
