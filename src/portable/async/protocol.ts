import { randomUUID } from 'node:crypto';
import { canonical } from '../../todo/model';
import { businessFile, hash, PortableError, workspaceId } from '../format';
import { todoCommandIdentity } from '../../todo/store';
import { parseDateOnly } from '../../utils/date';

import type { ExchangeLocation } from '../shared';
export const RULES = 1;
export const CHUNK = 1536 * 1024;
export const MAX_BYTES = 256 * 1024 * 1024;
export const BATCH = 32;
export const PACK = 256;
export const idPattern = /^[a-f0-9]{64}$/;
export function requireValid(
  ok: unknown,
  code: ConstructorParameters<typeof PortableError>[0] = 'invalid'
): asserts ok {
  if (!ok) throw new PortableError(code);
}
export function digest(value: unknown) {
  return hash(canonical(value));
}
export type Frontier = Record<string, [number, string]>;
// The first preview stored no projection marker. Its commands and handoff
// checksums must be checked against the exact view that authored them.
type ProjectionVersion = { projection?: 2 };
export type Change = ProjectionVersion & (
  | { kind: 'todo'; raw: string; day?: string }
  | { kind: 'file'; path: string; previous: string | null; prefix: number; suffix: number; insert: string }
  | { kind: 'decision'; conflict: string; selected: string; refs: string[] }
);
export type Entry = {
  rules: 1;
  generation: string;
  actor: string;
  seq: number;
  seen: Frontier;
  change: Change;
  digest: string;
};
export type Seed = {
  format: 4;
  rules: 1;
  // Seeds without a location come from the original visible-only preview.
  location?: ExchangeLocation;
  generation: string;
  workspace: string;
  owner: string;
  original: string;
  manifestHash: string;
  todo: string | null;
  files: [string, string][];
};
// Only echo identities actually received in valid receipts in this generation.
// Each enrollment gets a fresh UUID. Older receipts carry no round-trip proof.
export type Receipt = { type: 'receipt'; actor: string; seen: Frontier; packs: string[]; echo?: string[] };
export type Ticket = ProjectionVersion & {
  type: 'ticket';
  actor: string;
  seen: Frontier;
  code: string;
  seed: string;
  view: string;
};
export type Batch = { type: 'batch' | 'pack'; entries: Entry[] };
export type Packet = Batch | Ticket | Receipt;
export type Choice = { id: string; selected: string };
export type Candidate = { id: string; source: string; value: string };
export type Conflict = {
  id: string;
  scope: string;
  label: string;
  candidates: Candidate[];
  subjects: string[];
};
export type Status = {
  cleanup?: { key: string; files: number };
  path: string;
  pathConflict: boolean;
  actor: string;
  generation: string;
  owner: boolean;
  pending: number;
  missing: number;
  damaged: number;
  peers: { actor: string; received: number; verified: boolean }[];
  own: number;
  conflicts: Conflict[];
  suspended: boolean;
  published: boolean;
  orphaned: boolean;
};

export const position = (e: Pick<Entry, 'actor' | 'seq'>) => e.actor + '/' + e.seq;
export const includes = (v: Frontier, e: Entry) => (v[e.actor]?.[0] ?? 0) >= e.seq;
export const concurrent = (a: Entry, b: Entry) =>
  a.digest !== b.digest && !includes(a.seen, b) && !includes(b.seen, a);
export function frontier(v: unknown): asserts v is Frontier {
  requireValid(v && typeof v === 'object' && !Array.isArray(v));
  for (const [actor, end] of Object.entries(v)) {
    workspaceId(actor);
    requireValid(
      Array.isArray(end) &&
        end.length === 2 &&
        Number.isSafeInteger(end[0]) &&
        end[0] > 0 &&
        idPattern.test(end[1])
    );
  }
}
export function validSeed(s: Seed) {
  requireValid(
    s?.format === 4 && s.rules === RULES && idPattern.test(s.original) && idPattern.test(s.manifestHash)
  );
  requireValid(s.location === undefined || s.location === 'hidden' || s.location === 'visible');
  workspaceId(s.workspace);
  workspaceId(s.generation);
  workspaceId(s.owner);
  requireValid(
    (s.todo === null || typeof s.todo === 'string') &&
      Array.isArray(s.files) &&
      s.files.every(
        (item) => Array.isArray(item) && item.length === 2 && businessFile(item[0]) && typeof item[1] === 'string'
      ) &&
      new Map(s.files).size === s.files.length
  );
}
export function issue(generation: string, actor: string, seen: Frontier, change: Change): Entry {
  const body = { rules: RULES, generation, actor, seq: (seen[actor]?.[0] ?? 0) + 1, seen, change } as const;
  return { ...body, digest: digest(body) };
}
export function validateEntry(row: Entry, generation: string) {
  const { actor, seen, change, seq } = row;
  workspaceId(actor);
  frontier(seen);
  requireValid(change.projection === undefined || change.projection === 2);
  requireValid(
    row.generation === generation &&
      Number.isSafeInteger(seq) &&
      seq > 0 &&
      canonical(row) === canonical(issue(generation, actor, seen, change))
  );
  if (change.kind === 'todo')
    requireValid(
      todoCommandIdentity(change.raw).deviceId === actor &&
        (change.day === undefined || (typeof change.day === 'string' && parseDateOnly(change.day)))
    );
  else if (change.kind === 'file')
    requireValid(
      businessFile(change.path) &&
        (change.previous === null || idPattern.test(change.previous)) &&
        Number.isSafeInteger(change.prefix) &&
        Number.isSafeInteger(change.suffix) &&
        change.prefix >= 0 &&
        change.suffix >= 0 &&
        typeof change.insert === 'string'
    );
  else
    requireValid(
      change.kind === 'decision' &&
        idPattern.test(change.conflict) &&
        Array.isArray(change.refs) &&
        change.refs.length >= 2 &&
        change.refs.every((x) => idPattern.test(x)) &&
        change.refs.includes(change.selected) &&
        canonical(change.refs) === canonical([...new Set(change.refs)].sort())
    );
}
export function validatePacket(p: Packet, generation: string) {
  if (p.type === 'batch' || p.type === 'pack') {
    requireValid(Array.isArray(p.entries) && p.entries.length && p.entries.length <= PACK);
    for (const [i, e] of p.entries.entries()) {
      validateEntry(e, generation);
      requireValid(e.actor === p.entries[0].actor && e.seq === p.entries[0].seq + i);
      if (i) requireValid(e.seen[e.actor][1] === p.entries[i - 1].digest);
    }
  } else if (p.type === 'ticket' || p.type === 'receipt') {
    workspaceId(p.actor);
    frontier(p.seen);
    if (p.type === 'ticket')
      requireValid((p.projection === undefined || p.projection === 2) &&
        /^[0-9a-f]{12}$/.test(p.code) && idPattern.test(p.seed) && idPattern.test(p.view));
    else {
      requireValid(Array.isArray(p.packs) && p.packs.every((id) => idPattern.test(id)));
      if (p.echo !== undefined) {
        requireValid(Array.isArray(p.echo));
        for (const [n, actor] of p.echo.entries()) {
          workspaceId(actor);
          requireValid(actor !== p.actor && (!n || actor > p.echo[n - 1]));
        }
      }
    }
  } else throw new PortableError('invalid');
}
export const newCode = () => randomUUID().replaceAll('-', '').slice(0, 12);
export const advance = (seen: Frontier, e: Entry): Frontier => ({ ...seen, [e.actor]: [e.seq, e.digest] });
export function covers(
  seen: Frontier,
  target: Frontier,
  index: ReadonlyMap<string, Entry>,
  prefix?: ReadonlyMap<string, Entry>
) {
  return Object.entries(target).every(
    ([k, [n, h]]) => (seen[k]?.[0] ?? 0) >= n && (index.get(k + '/' + n) ?? prefix?.get(k + '/' + n))?.digest === h
  );
}
export function visible(rows: readonly Entry[], seen: Frontier) {
  return rows.filter((e) => includes(seen, e));
}

// The frontier is a commitment to a closed prefix per actor. Never advance
// over a gap, even if a later file or a peer receipt announces a larger tip.
export function admit(
  known: readonly Entry[],
  input: Iterable<Entry>,
  prefix?: { seen: Frontier; index: ReadonlyMap<string, Entry> }
) {
  requireValid(!prefix || !known.length);
  const variants = new Map<string, Map<string, Entry>>();
  for (const item of input) {
    const committed = prefix?.index.get(position(item));
    if (committed) {
      requireValid(committed.digest === item.digest, 'fork');
      continue;
    }
    const key = position(item),
      group = variants.get(key) ?? new Map<string, Entry>();
    group.set(item.digest, item);
    variants.set(key, group);
  }
  const index = new Map<string, Entry>();
  let seen: Frontier = prefix?.seen ?? {};
  for (const row of known) {
    const key = position(row);
    if (variants.has(key))
      requireValid(variants.get(key)!.size === 1 && variants.get(key)!.has(row.digest), 'fork');
    variants.delete(key);
    index.set(key, row);
    seen = advance(seen, row);
  }
  const added: Entry[] = [],
    pending: Entry[] = [];
  let damaged = 0;
  for (const v of variants.values()) {
    if (v.size === 1) pending.push([...v.values()][0]);
    else damaged++;
  }
  pending.sort((a, b) => a.seq - b.seq || (a.actor < b.actor ? -1 : 1));
  let progressed = true;
  while (progressed && pending.length) {
    progressed = false;
    let remaining = 0;
    for (const e of pending) {
      if (!covers(seen, e.seen, index, prefix?.index)) {
        pending[remaining++] = e;
        continue;
      }
      // No event may omit transitive dependencies of a declared predecessor.
      if (
        !Object.entries(e.seen).every(([a, [n]]) =>
          covers(e.seen, (index.get(a + '/' + n) ?? prefix?.index.get(a + '/' + n))!.seen, index, prefix?.index)
        )
      ) {
        damaged++;
        continue;
      }
      index.set(position(e), e);
      added.push(e);
      seen = advance(seen, e);
      progressed = true;
    }
    pending.length = remaining;
  }
  return { index, seen, added, pending, damaged };
}

// All receivers linearize independent effects identically. Ordering is never
// used to choose the winner of a concurrent assignment.
export function ordered(rows: readonly Entry[]) {
  const depth = new Map<string, number>();
  const list = rows.map((row) => {
    let level = 1;
    for (const [a, [n]] of Object.entries(row.seen)) {
      const d = depth.get(a + '/' + n);
      requireValid(d !== undefined, 'incomplete');
      level = Math.max(level, d + 1);
    }
    depth.set(position(row), level);
    return { row, level };
  });
  list.sort((a, b) => a.level - b.level || (a.row.actor < b.row.actor ? -1 : 1));
  return list.map((x) => x.row);
}
