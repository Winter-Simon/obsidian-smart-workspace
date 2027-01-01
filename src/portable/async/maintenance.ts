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
type History = { actor: string; peers: string[]; through: number; checksum: string };
const stateFile = 'publication.json';

export class Maintenance {
  readonly peers = new Set<string>();
  private through = 0;
  private remembered = '';
  private copies = new Map<string, ReturnType<typeof io.realFile>>();
  private lastReceipt = '';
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
      this.through = h.through;
      this.remembered = checksum;
    }
    if (local.actor !== local.seed.owner) this.peers.add(local.seed.owner);
  }
  private save() {
    const h = { actor: this.local.actor, peers: [...this.peers].sort(), through: this.through };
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
  private roll(listing: Listing, own: Entry[], sent: number) {
    const header = seedHeader(this.local.seed);
    if (this.through + PACK > sent) return;
    const delivered = new Set([...listing.batches.values()].flatMap((b) => b.entries.map((e) => e.digest)));
    // One complete range per pass. A missing range requires explicit repair.
    const range = own.slice(this.through, this.through + PACK);
    if (range.length !== PACK || !range.every((e) => delivered.has(e.digest))) return;
    for (const pack of split(range)) {
      const id = this.wire.publish(pack, header);
      this.retain([[id, pack]]);
    }
    this.through += PACK;
    this.save();
  }
  run(listing: Listing, sent: number, healthy: boolean, force: boolean) {
    const { entries, actor, seed } = this.local;
    const own = entries.filter((e) => e.actor === actor);
    const index = this.local.index;
    const packs: string[] = [],
      retirable = new Map<string, Entry>();
    if (healthy) this.roll(listing, own, sent);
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
      for (const e of pack.entries) retirable.set(e.digest, e);
    }
    const seen = { ...this.local.seen };
    if (!sent) delete seen[actor];
    else seen[actor] = [sent, own[sent - 1].digest];
    const receipt: Receipt = { type: 'receipt', actor, seen, packs: packs.sort() };
    const key = idOf(receipt);
    const prior = listing.receipts.filter((r) => r.actor === actor);
    if (force || Object.keys(seen).length || actor !== seed.owner) {
      const newlySent = !prior.some((r) => idOf(r) === key) && key !== this.lastReceipt;
      if (newlySent) this.wire.publish(receipt, seedHeader(seed));
      this.lastReceipt = key;
      // A provider may resurrect an old immutable receipt. Keep every
      // incomparable receipt. Only discard an exact, superseded control file
      // after checking the same sender's replacement and every named prefix.
      if (healthy) {
        const known = new Map<string, Receipt[]>();
        for (const r of [...approvals, ...prior, ...(newlySent ? [receipt] : [])]) {
          if (!covers(this.local.seen, r.seen, index)) continue;
          const all = known.get(r.actor) ?? [];
          all.push(r);
          known.set(r.actor, all);
        }
        let budget = 32;
        for (const all of known.values()) {
          if (all.length < 2) continue;
          const score = (r: Receipt) => Object.values(r.seen).reduce((n, x) => n + x[0], r.packs.length);
          const top = all.sort((a, b) => score(b) - score(a))[0],
            topId = idOf(top);
          if (!(newlySent && topId === key) && !this.wire.intact(topId, listing)) continue;
          for (const r of all.slice(1)) {
            if (
              !budget ||
              score(r) >= score(top) ||
              !covers(top.seen, r.seen, index) ||
              !r.packs.every((id) => top.packs.includes(id))
            )
              continue;
            this.wire.retire(idOf(r), listing, 'control');
            budget--;
          }
        }
      }
    }
    if (!retirable.size) return;
    const retiring = [...listing.batches]
      .filter(([, b]) => b.type === 'batch' && b.entries.every((e) => retirable.has(e.digest)))
      .slice(0, 32);
    if (!retiring.length) return;
    // Identical numbered records and predecessors imply identical replay.
    // Check closure independently without reading any of the retiring bytes.
    const replaced = entries.map((e) => retirable.get(e.digest) ?? e);
    const proof = admit([], replaced);
    requireValid(
      !proof.damaged &&
        !proof.pending.length &&
        proof.added.length === entries.length &&
        covers(proof.seen, this.local.seen, proof.index),
      'local'
    );
    this.local.check();
    this.wire.requireHeader(seedHeader(seed));
    for (const [id] of retiring) this.wire.retire(id, listing, 'changes');
  }
  restorePacks(listing: Listing) {
    const own = this.local.entries.filter((e) => e.actor === this.local.actor);
    for (let start = 0; start < this.through; start += PACK)
      for (const pack of split(own.slice(start, start + PACK)))
        if (!listing.batches.has(idOf(pack))) this.wire.publish(pack, seedHeader(this.local.seed), true);
  }
}
export const sameRange = (a: Entry, b: Entry) => a.actor === b.actor && firstOf(a.seq) === firstOf(b.seq);
