import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { renameSync, rmdirSync } from 'node:fs';
import { clearTimeout, setTimeout } from 'node:timers';
import { canonical } from '../../todo/model';
import { change, hash, PortableError, seal, type Projection } from '../format';
import { EXCHANGE_PATHS, PORTABLE_ROOT, type ExchangeLocation } from '../shared';
import {
  findExchange,
  locations,
  portableIO as io,
  type LocalAnchor,
  type PairedWrite,
  type PortableDirectory,
  type PrivateFile,
  type ProfileSeed,
} from '../directory';
import type { Mutation } from '../json-store';
import { Ledger, previousProfile, guardExisting, ledgerFolder, GUARD } from './ledger';
import {
  ExchangeFiles,
  checkedFolder,
  seedHeader,
  bytes,
  writeNew,
  replaceJson,
  readJson,
  type Listing,
} from './exchange';
import {
  advance,
  admit,
  BATCH,
  covers,
  issue,
  newCode,
  position,
  requireValid,
  type Choice,
  type Entry,
  type Frontier,
  type Receipt,
  type Seed,
  type Status,
  type Ticket,
} from './protocol';
import { derive, previewResultId, resultId, type Materialized } from './derive';
import { checkTodoEdit } from './todos';
import { readCommand } from '../../todo/store';
import { seriesVersion } from '../../todo/series';
import { Maintenance, sameRange } from './maintenance';
import { checkFileEdit } from './files';
import { writingReview } from './writing-review';
import { formatDate } from '../../utils/date';

type Location = ReturnType<typeof locations>;
export type CandidateState = { view: Materialized; actor: string; disk: () => AsyncDirectory };
const allEntries = (listing: Listing) => [...listing.batches.values()].flatMap((b) => b.entries);
const published = (listing: Listing) => new Set(allEntries(listing).map((e) => e.digest));
const same = (a: Frontier, b: Frontier) => canonical(a) === canonical(b);

function publishRows(files: ExchangeFiles, seed: Seed, rows: Entry[], repair = false) {
  let batch: Entry[] = [],
    size = 0;
  const publish = () => {
    if (batch.length) files.publish({ type: 'batch', entries: batch }, seedHeader(seed), repair);
    batch = [];
    size = 0;
  };
  for (const e of rows) {
    const length = bytes(e).length;
    if (
      batch.length &&
      (size + length > 256 * 1024 ||
        batch.length === BATCH ||
        !sameRange(e, batch[0]) ||
        e.seq !== batch[batch.length - 1].seq + 1)
    )
      publish();
    batch.push(e);
    size += length;
  }
  publish();
}
function invite(files: ExchangeFiles, seed: Seed, actor: string, seen: Frontier, view: Materialized) {
  const header = seedHeader(seed);
  const ticket: Ticket = {
    type: 'ticket',
    projection: 2,
    actor,
    seen,
    code: newCode(),
    seed: header.seed,
    view: resultId(view),
  };
  files.publish(ticket, header);
  return ticket.code;
}

// No writes to the old workspace's business documents. Its manifest and data
// are kept for independent recovery. A deliberate extra member fences 2.2.0.
export function startExchange(
  loc: Location,
  source: PortableDirectory,
  todo: string | null,
  anchor?: LocalAnchor,
  location: ExchangeLocation = 'hidden'
) {
  const image = source.snapshotForExchange();
  requireValid(location === 'hidden' || location === 'visible');
  const target = join(loc.root, EXCHANGE_PATHS[location]);
  requireValid(!io.stat(target), 'occupied');
  requireValid(image.manifest.format === 3 && !Ledger.exists(loc), 'legacy');
  requireValid(!io.stat(join(loc.privateRoot, 'writing-pending.json')), 'busy');
  const seed: Seed = {
    format: 4,
    rules: 1,
    ...(location === 'hidden' ? { location } : {}),
    generation: randomUUID(),
    workspace: image.state.id,
    owner: randomUUID(),
    original: image.state.tip,
    manifestHash: hash(seal(image.manifest)),
    todo,
    files: [...image.state.files],
  };
  const profile: ProfileSeed = {};
  for (const name of ['preferences.json', 'device.json', 'active.json'] as const) {
    const raw = source.readPrivate(name);
    if (raw !== undefined) profile[name] = raw;
  }
  requireValid(!profile['active.json'] || JSON.parse(profile['active.json']) === null, 'busy');
  const view = derive(seed, [], {});
  guardExisting(loc, seed, true);
  const stage = checkedFolder(loc.privateRoot, 'prepare-async-' + randomUUID());
  const wire = new ExchangeFiles(stage, loc.privateRoot, location);
  wire.create(seed);
  const code = invite(wire, seed, seed.owner, {}, view);
  const proof = wire.scan(seedHeader(seed), true);
  requireValid(proof.seed && !proof.damaged && proof.tickets.some((t) => t.code === code), 'incomplete');
  source.check(true);
  requireValid(!findExchange(loc.root), 'locations');
  requireValid(!io.stat(target), 'occupied');
  replaceJson(loc.privateRoot, 'activation.json', {
    seed: seedHeader(seed).seed,
    code,
    device: loc.deviceKey,
  });
  renameSync(wire.root, target);
  try {
    if (location === 'hidden') rmdirSync(join(stage, PORTABLE_ROOT));
    rmdirSync(stage);
  } catch {
    /* Empty preparation folders are harmless. */
  }
  guardExisting(loc, seed, true);
  Ledger.create(loc, seed, profile, [], {}, seed.owner, anchor);
  return code;
}

export function hasAsyncData(root: string, plugin: string) {
  const loc = locations(root, plugin);
  return !!(io.stat(ledgerFolder(loc)) || findExchange(loc.root) || io.stat(join(loc.live, GUARD)));
}

export function openExchange(loc: Location, code?: string, anchor?: LocalAnchor): CandidateState | undefined {
  if (Ledger.exists(loc)) {
    const local = Ledger.open(loc, anchor);
    const view = local.currentView();
    return { view, actor: local.actor, disk: () => new AsyncDirectory(local, view) };
  }
  const location = findExchange(loc.root);
  if (!location && !io.stat(join(loc.live, GUARD)) && !code) return;
  if (!location) throw new PortableError(code ? 'incomplete' : 'join');
  const files = new ExchangeFiles(loc.root, loc.privateRoot, location);
  const marker = join(loc.privateRoot, 'activation.json');
  const resuming = io.stat(marker) ? readJson<{ seed: string; code: string; device: string }>(marker) : undefined;
  const recover = resuming?.device === loc.deviceKey && resuming.seed === files.head()?.seed;
  if (recover) code = resuming!.code;
  requireValid(code, 'join');
  const listing = files.scan();
  const seed = listing.seed;
  requireValid(seed, 'incomplete');
  requireValid((seed.location ?? 'visible') === location, 'exchangePath');
  const tickets = listing.tickets.filter(
    (t) => t.code === code.trim().toLowerCase() && t.seed === listing.header!.seed
  );
  requireValid(tickets.length === 1, 'incomplete');
  const ticket = tickets[0];
  requireValid(!listing.blocked, 'invalid');
  const initial = admit(
    [],
    allEntries(listing).filter((e) => (ticket.seen[e.actor]?.[0] ?? 0) >= e.seq)
  );
  requireValid(!initial.damaged && !initial.pending.length && same(initial.seen, ticket.seen), 'incomplete');
  const view = derive(seed, initial.added, ticket.seen);
  requireValid(
    resultId(view) === ticket.view ||
      (ticket.projection === undefined && previewResultId(seed, initial.added, ticket.seen) === ticket.view),
    'invalid'
  );
  const profile = previousProfile(loc, seed, anchor);
  const actor = recover ? seed.owner : randomUUID();
  return {
    view,
    actor,
    disk: () => {
      files.requireHeader(seedHeader(seed));
      guardExisting(loc, seed, true);
      const local = Ledger.create(loc, seed, profile, initial.added, ticket.seen, actor, anchor);
      const disk = new AsyncDirectory(local, view);
      disk.acknowledge(listing, true);
      return disk;
    },
  };
}

export class AsyncDirectory {
  readonly asyncMode = true as const;
  readonly provisional = false;
  readonly largeTodoSuffix = false;
  readonly shared = true;
  readonly hasPrevious = false;
  onPause?: (error: PortableError) => void;
  private failure?: PortableError;
  private wire: ExchangeFiles;
  private timer?: ReturnType<typeof setTimeout>;
  private unposted: Entry[] = [];
  private sent = 0;
  private peerHeads = new Map<string, Receipt>();
  private draft?: { tip: string; rows: Entry[]; seen: Frontier; view: Materialized; listing?: Listing };
  private missing = 0;
  private damaged = 0;
  private unavailable = false;
  private pathConflict = false;
  private suspended = false;
  private housekeeping: Maintenance;
  private closed = false;
  private dirty = true;
  private preparing = false;
  onStatus?: () => void;
  constructor(
    private local: Ledger,
    private view: Materialized
  ) {
    this.wire = new ExchangeFiles(local.loc.root, local.folder, local.seed.location ?? 'visible');
    this.suspended = local.fenced;
    this.housekeeping = new Maintenance(local, this.wire);
    this.sent = local.sent();
    this.unposted = local.entries.filter((e) => e.actor === this.deviceId && e.seq > this.sent);
    try {
      guardExisting(local.loc, local.seed, false);
      const listing = this.wire.scan(seedHeader(local.seed));
      local.guard();
      this.observe(listing);
      if (!this.suspended && this.unposted.length) this.schedule();
    } catch (error) {
      this.transportError(error);
    }
  }
  private transportError(error: unknown) {
    this.unavailable = true;
    if (error instanceof PortableError) {
      if (error.code === 'exchangePath') this.pathConflict = true;
      if (this.pathConflict || error.code === 'foreign' || error.code === 'fork') this.suspended = true;
    }
  }
  get localRoot() {
    return this.local.loc.privateRoot;
  }
  get localFolder() {
    return this.local.folder;
  }
  get localVaultPath() {
    return this.local.vaultPath;
  }
  get deviceId() {
    return this.local.actor;
  }
  get paused() {
    return this.failure;
  }
  get owner() {
    return this.deviceId === this.local.seed.owner;
  }
  get state() {
    return this.view.state;
  }
  get conflicts() {
    return this.view.conflicts;
  }
  canNotify(todoId: string, mail: boolean) {
    if (this.closed || this.failure || this.suspended || this.draft || this.preparing) return false;
    if (mail && (!this.owner || this.dirty || this.unavailable || this.damaged || this.missing)) return false;
    return !this.conflicts.some(
      (c) =>
        c.subjects.includes(todoId) ||
        c.scope === 'settings/' + canonical(['overrides', todoId]) ||
        c.scope.startsWith('settings/["deliveries"')
    );
  }
  get status(): Status {
    return {
      path: EXCHANGE_PATHS[this.wire.location],
      cleanup:
        this.suspended ||
        this.failure ||
        this.unavailable ||
        this.conflicts.length ||
        this.unposted.length ||
        this.missing ||
        this.damaged
          ? undefined
          : this.housekeeping.cleanup,
      pathConflict: this.pathConflict,
      actor: this.deviceId,
      generation: this.local.seed.generation,
      owner: this.owner,
      pending: this.unposted.length,
      missing: this.missing,
      damaged: this.damaged,
      own: this.local.seen[this.deviceId]?.[0] ?? 0,
      peers: [...this.housekeeping.peers].map((actor) => ({
        actor,
        verified: this.housekeeping.verified.has(actor),
        received: this.peerHeads.get(actor)?.seen[this.deviceId]?.[0] ?? 0,
      })),
      conflicts: structuredClone(this.conflicts),
      suspended: this.suspended || !!this.failure,
      published: !this.unavailable && !this.unposted.length,
      orphaned: this.unavailable,
    };
  }
  readPrivate(file: PrivateFile) {
    this.check();
    return this.local.profile[file];
  }
  savePrivate(file: PrivateFile, raw: string) {
    this.check();
    this.local.savePrivate(file, raw);
  }
  readPreferences(): Record<string, unknown> | undefined {
    const raw = this.readPrivate('preferences.json');
    return raw ? JSON.parse(raw) : undefined;
  }
  savePreferences(value: Record<string, unknown>) {
    this.savePrivate('preferences.json', JSON.stringify(value));
  }
  savePendingCounts(base: string | undefined, content: string) {
    this.local.pending(base, content, writingReview(base, this.view.noteIds, this.conflicts));
  }
  finishPendingCounts(content: string) {
    this.local.finish(content);
  }
  restoreCounts(base: string | undefined, save: (content: string) => void) {
    return this.local.resume(base, save, this.view.noteIds, writingReview(base, this.view.noteIds, this.conflicts));
  }
  maintain() {
    return false;
  }
  check(_full = false) {
    if (this.failure) throw this.failure;
    requireValid(!this.closed, 'changed');
    this.local.check();
  }
  isCurrent() {
    try {
      this.check();
      guardExisting(this.local.loc, this.local.seed, false);
      return (
        !this.preparing &&
        !this.draft &&
        !this.dirty &&
        !this.unavailable &&
        !this.wire.changed(seedHeader(this.local.seed))
      );
    } catch {
      return false;
    }
  }
  append(action: Mutation, paired?: PairedWrite) {
    this.check();
    requireValid(!this.suspended, 'conflict');
    const file = (path: string, content: string) => {
      checkFileEdit(path, this.state.files.get(path), content, this.conflicts);
      const [, , previous, prefix, suffix, insert] = change(path, this.state.files.get(path), content);
      return { kind: 'file', path, previous, prefix, suffix, insert } as const;
    };
    const todo = (raw: string) => {
      const command = readCommand(raw),
        r = command.request;
      if (this.conflicts.length) checkTodoEdit(command, this.conflicts);
      const when =
        r.kind === 'quantity' || r.kind === 'complete' ? { day: r.on ?? formatDate(new Date(r.at)) } : {};
      return { kind: 'todo' as const, raw, ...when };
    };
    const body = 'todo' in action ? todo(action.todo) : file(action.path, action.content);
    const e = issue(this.local.seed.generation, this.deviceId, this.local.seen, { ...body, projection: 2 });
    this.persist([e], advance(this.local.seen, e), paired);
    this.unposted.push(e);
    this.schedule();
    this.onStatus?.();
    return this.local.tip;
  }
  private persist(rows: Entry[], seen: Frontier, paired?: PairedWrite) {
    try {
      this.local.commit(rows, seen, paired);
    } catch (error) {
      this.failure = error instanceof PortableError ? error : new PortableError('local', error);
      this.onPause?.(this.failure);
      throw this.failure;
    }
  }
  private schedule() {
    if (this.unposted.length >= BATCH) {
      this.flush();
      return;
    }
    if (this.timer === undefined) {
      this.timer = setTimeout(() => this.flush(), 2000);
      this.timer.unref?.();
    }
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.closed || this.suspended || !this.unposted.length) return;
    try {
      this.check();
      publishRows(this.wire, this.local.seed, this.unposted);
      const end = this.unposted[this.unposted.length - 1];
      this.local.markSent(end);
      this.sent = end.seq;
      this.unposted = [];
      this.unavailable = false;
    } catch (error) {
      this.transportError(error);
    }
    this.onStatus?.();
  }
  private observe(listing: Listing) {
    const index = this.local.index;
    this.unavailable = false;
    this.pathConflict = false;
    this.damaged = listing.damaged;
    this.missing = listing.pending + Number(!listing.seed);
    this.suspended = listing.blocked || this.local.fenced;
    if (!this.suspended) this.housekeeping.observe(listing);
    const incoming = new Map<string, Entry>();
    const present = new Map<string, [number, number][]>();
    const highest: Frontier = { ...this.local.seen };
    // Packets have already proved a contiguous single-actor chain. Checking
    // its last known digest covers every preceding row in that packet.
    for (const { entries } of listing.batches.values()) {
      const first = entries[0],
        last = entries[entries.length - 1],
        actor = first.actor;
      const end = this.local.seen[actor]?.[0] ?? 0;
      const length = Math.max(0, Math.min(entries.length, end - first.seq + 1));
      const tail = entries[length - 1];
      if (
        (tail && index.get(position(tail))?.digest !== tail.digest) ||
        (actor === this.deviceId && last.seq > end)
      ) {
        this.suspended = true;
        this.damaged++;
        this.local.fence(tail && index.get(position(tail))?.digest !== tail.digest ? tail : last);
        return [];
      }
      if ((highest[actor]?.[0] ?? 0) < last.seq) highest[actor] = [last.seq, last.digest];
      const ranges = present.get(actor) ?? [];
      ranges.push([first.seq, last.seq]);
      present.set(actor, ranges);
      // Two variants may arrive together before either is in the ledger.
      // Preserve both now, even if a provider removes a copy on the next pass.
      for (let i = length; i < entries.length; i++) {
        const row = entries[i],
          key = position(row),
          prior = incoming.get(key);
        if (prior && prior.digest !== row.digest) {
          this.suspended = true;
          this.damaged++;
          this.local.fence(prior, row);
          return [];
        }
        incoming.set(key, row);
      }
    }
    for (const [actor, [n]] of Object.entries(this.local.seen)) {
      const target = actor === this.deviceId ? this.sent : n;
      let end = 0;
      for (const [first, last] of (present.get(actor) ?? []).sort((a, b) => a[0] - b[0])) {
        if (first > target) break;
        if (first > end + 1) this.missing += first - end - 1;
        end = Math.max(end, last);
      }
      this.missing += Math.max(0, target - end);
    }
    for (const r of listing.receipts) {
      if (Object.entries(r.seen).some(([a, [n]]) => (highest[a]?.[0] ?? 0) < n)) this.missing++;
    }
    this.refreshReceipts(listing);
    return [...incoming.values()];
  }
  private refreshReceipts(listing: Listing) {
    // Report only progress still evidenced by an intact receipt. A newly
    // received prefix may become verifiable only after the commit below.
    this.peerHeads.clear();
    for (const r of listing.receipts) {
      if (r.actor === this.deviceId || !covers(this.local.seen, r.seen, this.local.index)) continue;
      const item = r.seen[this.deviceId];
      const old = this.peerHeads.get(r.actor);
      if (!old || (item?.[0] ?? 0) >= (old.seen[this.deviceId]?.[0] ?? 0)) this.peerHeads.set(r.actor, r);
    }
  }
  acknowledge(listing: Listing, force = false) {
    try {
      this.housekeeping.run(
        listing,
        this.sent,
        !this.suspended && !this.damaged && !this.missing && !this.unposted.length,
        force
      );
    } catch (error) {
      this.transportError(error);
    }
  }
  // Receipts, old copies and gaps do not require a rewrite of a live draft.
  // If a real change is ready, the caller flushes writing and reads it again.
  pollTransport() {
    const result = this.arrivals();
    if (result) this.dirty = true;
    return !!result;
  }
  private arrivals(choice?: Choice) {
    this.check();
    requireValid(!this.preparing, 'busy');
    this.draft = undefined;
    const current = this.local,
      header = seedHeader(current.seed);
    let listing: Listing | undefined;
    let added: Entry[] = [],
      seen = current.seen;
    if (!choice) {
      try {
        guardExisting(current.loc, current.seed, false);
        listing = this.wire.scan(header);
      } catch (e) {
        this.transportError(e);
        return;
      }
      this.dirty = false;
      const incoming = this.observe(listing);
      if (this.suspended) return;
      if (this.timer === undefined) this.flush();
      try {
        const received = admit([], incoming, current);
        this.missing += received.pending.length;
        this.damaged += received.damaged;
        added = received.added;
        seen = received.seen;
      } catch {
        this.suspended = true;
        this.damaged++;
        return;
      }
      if (!added.length) {
        this.acknowledge(listing);
        return;
      }
    } else {
      requireValid(!this.suspended, 'conflict');
      const conflict = this.conflicts.find((p) => p.id === choice.id);
      requireValid(
        conflict?.candidates.some((c) => c.id === choice.selected),
        'changed'
      );
      const e = issue(header.generation, this.deviceId, current.seen, {
        kind: 'decision',
        projection: 2,
        conflict: choice.id,
        selected: choice.selected,
        refs: conflict!.candidates.map((c) => c.id).sort(),
      });
      added = [e];
      seen = advance(seen, e);
    }
    return { added, seen, listing };
  }
  async prepare(
    choice: Choice | undefined,
    verify: (candidate: Projection) => Promise<void>
  ): Promise<Projection | undefined> {
    const delivery = this.arrivals(choice);
    if (!delivery) return;
    this.preparing = true;
    try {
      return await this.inspect(delivery, verify);
    } catch (error) {
      this.dirty = true;
      throw error;
    } finally {
      this.preparing = false;
    }
  }
  private async inspect(
    { added, seen, listing }: { added: Entry[]; seen: Frontier; listing?: Listing },
    verify: (candidate: Projection) => Promise<void>
  ) {
    const current = this.local,
      tip = current.tip;
    const stable = () => {
      this.check();
      requireValid(current.tip === tip, 'busy');
    };
    const replay = async (rows: Entry[], position: Frontier) => {
      const view = derive(current.seed, rows, position);
      await verify(view.state);
      stable();
      return view;
    };
    let view: Materialized;
    try {
      view = await replay([...current.entries, ...added], seen);
    } catch (error) {
      stable();
      if (!listing) throw error;
      // Isolate a malformed origin, not its independent neighbours. Subdivide
      // only after the normal one-pass replay fails. Children wait for a valid
      // prefix; never synthesize a replacement at the rejected position.
      const good: Entry[] = [];
      let checked: Materialized | undefined;
      seen = current.seen;
      const isolate = async (rows: Entry[]): Promise<void> => {
        const prior = [...current.entries, ...good];
        const trial = admit(prior, rows);
        if (!trial.added.length) {
          this.missing += trial.pending.length;
          this.damaged += trial.damaged;
          return;
        }
        try {
          const candidate = await replay([...prior, ...trial.added], trial.seen);
          checked = candidate;
          seen = trial.seen;
          for (const entry of trial.added) good.push(entry);
          this.missing += trial.pending.length;
          this.damaged += trial.damaged;
        } catch {
          stable();
          if (rows.length === 1) {
            this.damaged++;
            return;
          }
          const mid = Math.floor(rows.length / 2);
          await isolate(rows.slice(0, mid));
          await isolate(rows.slice(mid));
        }
      };
      await isolate(added);
      if (!checked) return;
      view = checked;
      added = good;
    }
    stable();
    this.draft = { tip, rows: added, seen, view, listing };
    return view.state;
  }
  verifySuccessor(next: Projection) {
    this.check();
    requireValid(this.draft && this.draft.view.state === next, 'changed');
    requireValid(this.draft.tip === this.local.tip, 'busy');
    return this.retainedFacts();
  }
  // Only exact facts already committed on this device can witness continuity.
  // The check never trusts a sender's declaration about missing history.
  retainedFacts() {
    let records: Set<string> | undefined;
    return (fact: string) => {
      if (!records) {
        records = new Set();
        for (const row of this.local.entries) {
          if (row.change.kind !== 'todo') continue;
          const event = readCommand(row.change.raw),
            r = event.request;
          if (event.series) records.add('series/' + seriesVersion(event.series.after));
          if (r.kind === 'metric-revise') records.add(canonical(r.definition));
          if (r.kind === 'metric-observe') records.add(canonical(r.observation));
        }
      }
      return records.has(fact);
    };
  }
  install(next: Projection) {
    this.verifySuccessor(next);
    const proposal = this.draft!;
    this.persist(proposal.rows, proposal.seen);
    this.view = proposal.view;
    this.draft = undefined;
    this.local.cache(this.view);
    if (proposal.listing) {
      this.refreshReceipts(proposal.listing);
      this.acknowledge(proposal.listing);
    } else {
      this.unposted.push(...proposal.rows);
      this.schedule();
    }
    return this;
  }
  invitation() {
    this.check();
    requireValid(!this.suspended && !this.local.fenced, 'conflict');
    requireValid(!this.preparing && !this.draft, 'busy');
    guardExisting(this.local.loc, this.local.seed, false);
    this.flush();
    const { seed, entries, seen } = this.local;
    const listing = this.wire.scan(seedHeader(seed), true);
    const incoming = this.observe(listing);
    requireValid(!this.suspended, 'conflict');
    if (incoming.length) this.dirty = true;
    const have = published(listing);
    requireValid(listing.seed && !listing.blocked && entries.every((e) => have.has(e.digest)), 'incomplete');
    return invite(this.wire, seed, this.deviceId, seen, derive(seed, entries, seen));
  }
  repair() {
    this.check();
    guardExisting(this.local.loc, this.local.seed, false);
    const { seed, entries } = this.local;
    const scan = this.wire.scan(seedHeader(seed), true);
    if (this.observe(scan).length) this.dirty = true;
    requireValid(!scan.blocked && !this.suspended && !this.local.fenced, 'conflict');
    if (!scan.seed) this.wire.publish(seed, seedHeader(seed), true);
    const have = published(scan);
    this.housekeeping.restorePacks(scan);
    this.acknowledge(scan, true);
    const resent = new Set(
      [...scan.batches]
        .filter(([id]) => scan.paths.get(id)?.some((p) => p.startsWith(join(this.wire.root, 'repair') + '\\')))
        .flatMap(([, b]) => b.entries.map((e) => e.digest))
    );
    for (const actor of Object.keys(this.local.seen)) {
      const unconfirmed =
        actor === this.deviceId && this.housekeeping.peers.size
          ? Math.min(...this.status.peers.map((p) => p.received))
          : Infinity;
      publishRows(
        this.wire,
        seed,
        entries.filter(
          (e) => e.actor === actor && (!have.has(e.digest) || (e.seq > unconfirmed && !resent.has(e.digest)))
        ),
        true
      );
    }
    this.dirty = true;
  }
  cleanup(approved: string): number {
    this.check();
    requireValid(!!approved && this.status.cleanup?.key === approved, 'changed');
    requireValid(!this.preparing && !this.draft, 'busy');
    guardExisting(this.local.loc, this.local.seed, false);
    const scan = this.wire.scan(seedHeader(this.local.seed), true);
    this.dirty = true;
    requireValid(
      !this.observe(scan).length &&
        !this.suspended &&
        !this.damaged &&
        !this.missing &&
        !this.unposted.length &&
        !this.local.fenced,
      'changed'
    );
    const removed = this.housekeeping.run(scan, this.sent, true, false, approved);
    requireValid(removed, 'changed');
    return removed;
  }
  exportVerified() {
    this.check();
    const parent = checkedFolder(this.localRoot, 'recovery-' + randomUUID().replaceAll('-', '').slice(0, 12));
    const out = new ExchangeFiles(parent, this.local.folder, this.wire.location, 'recovery');
    const folder = this.wire.location === 'hidden' ? PORTABLE_ROOT : EXCHANGE_PATHS.visible;
    const { seed, entries, seen } = this.local;
    out.create(seed);
    for (const a of Object.keys(seen))
      publishRows(
        out,
        seed,
        entries.filter((e) => e.actor === a)
      );
    const code = invite(out, seed, this.deviceId, seen, derive(seed, entries, seen));
    const check = out.scan(seedHeader(seed), true);
    const restored = admit([], allEntries(check));
    const ticket = check.tickets.find((x) => x.code === code);
    requireValid(
      check.seed &&
        !check.damaged &&
        !check.pending &&
        !restored.pending.length &&
        !restored.damaged &&
        same(restored.seen, seen) &&
        ticket?.view === resultId(derive(check.seed, restored.added, restored.seen)),
      'local'
    );
    const pending = this.local.pendingCounts();
    if (pending) writeNew(parent, 'PENDING-WRITING.json', bytes(pending), this.local.folder);
    writeNew(
      parent,
      'RECOVERY.txt',
      Buffer.from(
        [
          '交接码 / Handoff code   ' + code,
          '仅在独立的空白库中恢复。将包内整个 ' +
            folder +
            ' 文件夹复制到新库根目录，然后用「工作台同步与设备」接入。',
          'Use a separate empty vault. Copy the entire ' +
            folder +
            ' folder into the vault root and join via Workspace sync and devices.',
          '另行备份笔记、附件和本机设置。请勿合并覆盖正在使用的同步目录。',
          'Back up notes, attachments and local settings separately. Do not overwrite a live exchange.',
          ...(pending ? [
            'PENDING-WRITING.json 是本机暂存的写作统计，未计入已核验的记录。请保留原件，在原设备确认归属后重新导出。',
            'PENDING-WRITING.json contains local counts outside the verified history. Keep it separate. Resolve ownership on the original device and export again.',
          ] : []),
        ].join('\r\n')
      ),
      this.local.folder
    );
    return parent;
  }
  close() {
    if (this.closed) return;
    this.flush();
    this.local.cache(this.view, true);
    this.closed = true;
    clearTimeout(this.timer);
  }
}
