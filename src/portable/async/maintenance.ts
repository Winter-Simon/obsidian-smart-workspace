import { join } from 'node:path';
import { portableIO as io } from '../directory';
import { hash, workspaceId } from '../format';
import {
  type Listing,
  ExchangeFiles,
  bytes,
  checkedFolder,
  readJson,
  replaceJson,
  seedHeader,
  writeNew,
} from './exchange';
import type { Ledger } from './ledger';
import {
  admit,
  covers,
  digest,
  PACK,
  position,
  requireValid,
  type Batch,
  type Entry,
  type Receipt,
} from './protocol';

const idOf = (packet: unknown) => hash(bytes(packet));
const firstOf = (seq: number) => Math.floor((seq - 1) / PACK) * PACK + 1;

// Boundaries are properties of the record sequence, independent of how a
// transport grouped the original batches or when a machine came online.
function* split(rows: Entry[]): Generator<Batch> {
  const packet: Batch = { type: 'pack', entries: rows };
  if (rows.length === 1 || bytes(packet).length <= 1024 * 1024) {
    yield packet;
    return;
  }
  const middle = Math.floor(rows.length / 2);
  yield* split(rows.slice(0, middle));
  yield* split(rows.slice(middle));
}
type History = {
  actor: string;
  peers: string[];
  through: number;
  answered?: string[];
  verified?: string[];
  checksum: string;
};
const stateFile = 'publication.json';

export class Maintenance {
  readonly peers = new Set<string>();
  cleanup?: { key: string; files: number };
  private answered = new Set<string>();
  readonly verified = new Set<string>();
  private through = 0;
  private remembered = '';
  private copies = new Map<string, ReturnType<typeof io.realFile>>();
  constructor(
    private local: Ledger,
    private wire: ExchangeFiles
  ) {
    const path = join(local.folder, stateFile);
    if (io.stat(path)) {
      const { checksum, ...h } = readJson<History>(path);
      requireValid(
        h.actor === local.actor &&
          checksum === digest(h) &&
          Number.isSafeInteger(h.through) &&
          h.through >= 0 &&
          h.through % PACK === 0 &&
          h.through <= (local.seen[local.actor]?.[0] ?? 0),
        'local'
      );
      for (const a of h.peers) {
        workspaceId(a);
        this.peers.add(a);
      }
      for (const a of h.answered ?? []) {
        requireValid(this.peers.has(a) && a !== local.actor, 'local');
        this.answered.add(a);
      }
      for (const a of h.verified ?? []) {
        requireValid(this.answered.has(a), 'local');
        this.verified.add(a);
      }
      this.through = h.through;
      this.remembered = checksum;
    }
    if (local.actor !== local.seed.owner) this.peers.add(local.seed.owner);
  }
  private save() {
    const h = {
      actor: this.local.actor,
      peers: [...this.peers].sort(),
      through: this.through,
      ...(this.answered.size ? { answered: [...this.answered].sort() } : {}),
      ...(this.verified.size ? { verified: [...this.verified].sort() } : {}),
    };
    const checksum = digest(h);
    if (this.remembered === checksum) return;
    this.local.check();
    replaceJson(this.local.folder, stateFile, { ...h, checksum });
    this.remembered = checksum;
  }
  observe(listing: Listing) {
    const actors = [
      ...Object.keys(this.local.seen),
      ...listing.tickets.map((t) => t.actor),
      ...listing.receipts.map((r) => r.actor),
      ...[...listing.batches.values()].map((b) => b.entries[0].actor),
    ];
    for (const actor of actors) if (actor !== this.local.actor) this.peers.add(actor);
    this.save();
  }
  private retain(packs: [string, Batch][]) {
    if (!packs.length) return;
    const folder = checkedFolder(this.local.folder, 'retained');
    const store = (group: [string, Batch][]) => {
      const name = group.length === 1 ? group[0][0] + '.json' : digest(group.map(([id]) => id)) + '.jsonl';
      const path = join(folder, name),
        last = this.copies.get(name);
      if (last && io.stat(path) && io.sameFile(last, io.realFile(path))) return;
      const parts = group.map(([id, pack]) => {
        const data = bytes(pack);
        requireValid(hash(data) === id, 'local');
        return data;
      });
      writeNew(folder, name, Buffer.concat(parts), this.local.folder);
      this.copies.set(name, io.realFile(path));
    };
    // A fixed group of whole, aligned packs can share one private fsync.
    // Each line is still the complete byte-identical replacement packet.
    const groups = new Map<string, [string, Batch][]>();
    for (const pair of packs) {
      const { entries } = pair[1],
        first = entries[0];
      if (entries.length !== PACK || (first.seq - 1) % PACK) {
        store([pair]);
        continue;
      }
      const key = first.actor + '/' + Math.floor((first.seq - 1) / (PACK * 16));
      const list = groups.get(key) ?? [];
      list.push(pair);
      groups.set(key, list);
    }
    for (const group of groups.values()) {
      if (group.length === 16) store(group.sort((a, b) => a[1].entries[0].seq - b[1].entries[0].seq));
      else for (const pair of group) store([pair]);
    }
  }
  private roll(listing: Listing, sent: number) {
    if (this.through + PACK > sent) return;
    const header = seedHeader(this.local.seed);
    // One complete range per pass. A missing range requires explicit repair.
    const range = Array.from(
      { length: PACK },
      (_, i) => this.local.index.get(this.local.actor + '/' + (this.through + i + 1))!
    );
    const missing = new Set(range.map((e) => e.digest));
    for (const { entries } of listing.batches.values()) {
      if (
        entries[0].actor !== this.local.actor ||
        entries[0].seq > this.through + PACK ||
        entries[entries.length - 1].seq <= this.through
      )
        continue;
      for (const e of entries) missing.delete(e.digest);
      if (!missing.size) break;
    }
    if (missing.size) return;
    for (const pack of split(range)) {
      const id = this.wire.publish(pack, header);
      this.retain([[id, pack]]);
    }
    this.through += PACK;
    this.save();
  }
  run(listing: Listing, sent: number, healthy: boolean, force: boolean, approved?: string) {
    this.cleanup = undefined;
    const { entries, actor, seed } = this.local;
    const index = this.local.index;
    const packs: string[] = [],
      retirable = new Map<string, { row: Entry; pack: string }>();
    if (healthy && !approved) this.roll(listing, sent);
    const approvals = listing.receipts.filter(
      (r) => this.peers.has(r.actor) && covers(this.local.seen, r.seen, index)
    );
    const verified = [...listing.batches].filter(([, pack]) => {
      const last = pack.entries[pack.entries.length - 1];
      return pack.type === 'pack' && index.get(position(last))?.digest === last.digest;
    });
    this.retain(verified);
    for (const [id, pack] of verified) {
      // A peer signs off on a particular replacement only after independently
      // retaining the complete original bytes, in addition to its own ledger.
      const last = pack.entries[pack.entries.length - 1];
      if (last.actor !== actor) {
        packs.push(id);
        continue;
      }
      if (!healthy || last.seq > this.through || !this.peers.size) continue;
      if (
        ![...this.peers].every((a) =>
          approvals.some((r) => r.actor === a && r.packs.includes(id) && (r.seen[actor]?.[0] ?? 0) >= last.seq)
        )
      )
        continue;
      if (!this.wire.intact(id, listing)) continue;
      for (const row of pack.entries) retirable.set(row.digest, { row, pack: id });
    }
    const seen = { ...this.local.seen };
    if (!sent) delete seen[actor];
    else seen[actor] = [sent, index.get(actor + '/' + sent)!.digest];
    // The first receipt from B lets A acknowledge B. Only an acknowledgment
    // naming A that travels back to A proves that A's own receipt arrived.
    // These sets only grow on enrollment. Normal polls cannot ping-pong.
    if (healthy) {
      for (const r of approvals) {
        this.answered.add(r.actor);
        if (r.echo?.includes(actor)) this.verified.add(r.actor);
      }
      this.save();
    }
    const receipt: Receipt = {
      type: 'receipt',
      actor,
      seen,
      packs: packs.sort(),
      ...(this.answered.size ? { echo: [...this.answered].sort() } : {}),
    };
    if (!approved && (force || this.answered.size || Object.keys(seen).length || actor !== seed.owner)) {
      // A pack can temporarily disappear while its original batches are
      // present. Withdraw that cleanup approval without blocking later edits.
      this.wire.publishReceipt(
        receipt,
        seedHeader(seed),
        listing,
        force,
        (old) => covers(receipt.seen, old.seen, index) && (old.echo ?? []).every((id) => this.answered.has(id))
      );
    }
    // Even a fully verified deletion can interrupt a provider's automatic
    // transfer. Offer a bounded, explicit cleanup instead of deleting on poll.
    if (!retirable.size && approved === undefined) return;
    const retiring = [...listing.batches]
      .filter(([, b]) => b.type === 'batch' && b.entries.every((e) => retirable.has(e.digest)))
      .map(
        ([id, batch]) =>
          [
            id,
            this.wire.replaceable(id, listing).sort(),
            [...new Set(batch.entries.map((e) => retirable.get(e.digest)!.pack))].sort(),
          ] as const
      )
      .filter(([, files]) => files.length)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .slice(0, 256);
    const files = retiring.reduce((n, [, paths]) => n + paths.length, 0);
    const keyForRemoval = digest([this.local.tip, [...this.peers].sort(), retiring]);
    if (approved === undefined) {
      if (files) this.cleanup = { key: keyForRemoval, files };
      return;
    }
    requireValid(healthy && files > 0 && keyForRemoval === approved, 'changed');
    // Identical numbered records and predecessors imply identical replay.
    // Check closure independently without reading any of the retiring bytes.
    const replaced = entries.map((e) => retirable.get(e.digest)?.row ?? e);
    const proof = admit([], replaced);
    requireValid(
      !proof.damaged &&
        !proof.pending.length &&
        proof.added.length === entries.length &&
        covers(proof.seen, this.local.seen, proof.index),
      'local'
    );
    this.local.check();
    requireValid(!this.wire.changed(seedHeader(seed)), 'changed');
    let removed = 0;
    for (const [id, , replacements] of retiring) {
      requireValid(
        replacements.every((pack) => this.wire.intact(pack, listing)),
        'changed'
      );
      removed += this.wire.retire(id, listing);
    }
    return removed;
  }
  restorePacks(listing: Listing) {
    const own = this.local.entries.filter((e) => e.actor === this.local.actor);
    for (let start = 0; start < this.through; start += PACK)
      for (const pack of split(own.slice(start, start + PACK)))
        if (!listing.batches.has(idOf(pack))) this.wire.publish(pack, seedHeader(this.local.seed), true);
  }
}
export const sameRange = (a: Entry, b: Entry) => a.actor === b.actor && firstOf(a.seq) === firstOf(b.seq);
