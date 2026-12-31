import { historyList, type TodoHistory } from '../todo/archive';
import { requireCoveredCommands } from '../todo/checkpoint';
import { checkDailyLineage, dailyChange } from './daily-checkpoint';
import { randomUUID } from 'node:crypto';
import { canonical } from '../todo/model';
import { todoCommandIdentity } from '../todo/store';

import { checkCorrections, type Corrections } from './corrections';
import { DAILY, JOURNAL, SESSIONS, PROJECTIONS, PROJECTS, hash, PortableError } from './shared';
export { DAILY, JOURNAL, SESSIONS, PROJECTIONS, PROJECTS, hash, PortableError, reasons, type PortableCode } from './shared';

export const PORTABLE_ROOT = '.smart-workspace';
export const PREVIEW_ROOT = PORTABLE_ROOT + '/portable';
export const TRIAL_ROOT = 'SW-Sync';
// V1 compatibility only. The old trial split UTF-8 at byte boundaries.
// Reassemble before decoding. All new workspaces use json-store.ts.
export const PART_BYTES = 256 * 1024;
export const partName = (index: number) => 'part-' + String(index + 1).padStart(6, '0') + '.sws';
export const text = (value: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(value);
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function workspaceId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new PortableError('invalid');
}

export type Part = { bytes: number; sha256: string };
export interface Manifest {
  format: 1;
  id: string;
  tip: string;
  parts: Part[];
}
export const describe = (value: Buffer): Part => ({ bytes: value.length, sha256: hash(value) });
export const seal = <T extends { format: number }>(manifest: T) =>
  canonical({ ...manifest, checksum: hash(canonical(manifest)) }) + '\n';

export function readManifest(raw: string): Manifest {
  try {
    const { format, id, tip, parts } = JSON.parse(raw) as Manifest;
    workspaceId(id);
    if (
      format !== 1 ||
      typeof tip !== 'string' ||
      !hex.test(tip) ||
      !Array.isArray(parts) ||
      !parts.length ||
      parts.some(
        (part, i) =>
          !Number.isSafeInteger(part.bytes) ||
          part.bytes <= 0 ||
          part.bytes > PART_BYTES ||
          (i < parts.length - 1 && part.bytes !== PART_BYTES) ||
          typeof part.sha256 !== 'string' ||
          !hex.test(part.sha256) ||
          Object.keys(part).length !== 2
      )
    )
      throw Error('Invalid workspace manifest');
    const manifest: Manifest = { format, id, tip, parts };
    if (seal(manifest) !== raw) throw Error('Invalid workspace seal');
    return manifest;
  } catch (error) {
    throw new PortableError('invalid', error);
  }
}

export const HABITS = '.smart-workspace/habits/habits.json';
export const WRITING = '.smart-workspace/writing.json';
export const SETTINGS = 'workspace/settings.json';
export const CATALOG = 'workspace/focus-catalog.json';
export const DIARY = 'workspace/diary.json';
export const PROJECT_TASKS = '.smart-workspace/project-tasks';
export const BUSINESS_ROOTS = [SESSIONS, PROJECTS, PROJECT_TASKS, DAILY, JOURNAL, PROJECTIONS];
/** Private profiles, active clocks, locks, plug-in data, backups, attachments
 * and Markdown bodies never enter the transferable record stream. */
export function businessFile(path: string): boolean {
  if (typeof path !== 'string' || /[\\:\0]/.test(path) || path.split('/').some((s) => !s || s === '.' || s === '..'))
    return false;
  if ([HABITS, WRITING, SETTINGS, CATALOG, DIARY].includes(path)) return true;
  if (path.startsWith(PROJECTIONS + '/')) return /^[a-z0-9_-]{1,120}\.json$/i.test(path.slice(PROJECTIONS.length + 1));
  if (path.startsWith(SESSIONS + '/'))
    return /^\d{4}-\d{2}(\/[a-z0-9_-]{6,120})?\.json$/i.test(path.slice(SESSIONS.length + 1));
  if (path.startsWith(JOURNAL + '/'))
    return /^[a-f0-9]{16}\/[a-z0-9-]{12,100}\.json$/i.test(path.slice(JOURNAL.length + 1));
  if (path.startsWith(PROJECTS + '/')) return /^[^/]+\.json$/.test(path.slice(PROJECTS.length + 1));
  if (path.startsWith(PROJECT_TASKS + '/')) return /^[^/]+\.(?:json|md)$/.test(path.slice(PROJECT_TASKS.length + 1));
  if (path.startsWith(DAILY + '/'))
    return /^(\d{4}-\d{2}-\d{2}|changes\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]{12,100})\.json$/i.test(
      path.slice(DAILY.length + 1)
    );
  return false;
}

/** Revisions and completed session baselines are append-only facts. */
export function immutableBusinessFile(path: string) {
  return path.startsWith(JOURNAL + '/') || path.startsWith(SESSIONS + '/') || path.startsWith(DAILY + '/changes/');
}

type Start = ['workspace', string, string | null];
type Command = ['todo', string];
// UTF-16 prefix/suffix splice against one precise old file, so frequent
// counter updates do not duplicate a lifetime of note history in the log.
type Change = ['file', string, string | null, number, number, string];
export type Operation = Start | Command | Change;
export type Projection = {
  id: string;
  legacy: string | null;
  tip: string;
  revisions: Set<string>;
  commands: string[];
  byId: Map<string, string>;
  /** Verified, versioned base. commands/byId contain only its ordered suffix. */
  todoBase?: string;
  todoHistory?: TodoHistory;
  todoChanges?: string;
  dailyBase?: string;
  dailyReceipt?: string | null;
  corrections?: Corrections;
  bounded?: true;
  files: Map<string, string>;
};
function empty(): Projection {
  return { id: '', legacy: null, tip: '', revisions: new Set(), commands: [], byId: new Map(), files: new Map() };
}
export function change(path: string, before: string | undefined, next: string): Change {
  let prefix = 0,
    suffix = 0;
  if (before !== undefined) {
    const bound = Math.min(before.length, next.length);
    while (prefix < bound && before[prefix] === next[prefix]) prefix++;
    while (prefix + suffix < bound && before[before.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  }
  return [
    'file',
    path,
    before === undefined ? null : hash(before),
    prefix,
    suffix,
    next.slice(prefix, next.length - suffix),
  ];
}

/** Prepare without mutating the verified projection. Publish only after both
 * the local confirmation and the actual transport bytes have been read back. */
export function prepare(state: Projection, op: Operation) {
  return prepareRecord(state, op);
}

// Earlier v1 trials published metadata for a retired feature. Only replay can
// consume those frames. Verify their splices and lineage without exposing the
// payload as workspace data or admitting new writes to the old namespace.
const retiredFrame = /^\.smart-workspace\/thought-library\/[a-fA-F0-9-]{8,80}\.json$/;
function prepareRecord(state: Projection, op: Operation, retired?: Map<string, string>) {
  const invalid = () => new PortableError('invalid');
  if (!Array.isArray(op) || (op[0] === 'workspace') !== !state.tip) throw invalid();
  let apply: () => void;
  if (op[0] === 'workspace') {
    const [, id, legacy] = op;
    workspaceId(id);
    if (op.length !== 3 || (legacy !== null && (typeof legacy !== 'string' || !hex.test(legacy)))) throw invalid();
    apply = () => {
      state.id = id;
      state.legacy = legacy;
    };
  } else if (op[0] === 'todo') {
    const raw = op[1];
    if (op.length !== 2 || typeof raw !== 'string') throw invalid();
    const { eventId } = todoCommandIdentity(raw);
    if (state.byId.has(eventId)) throw invalid();
    apply = () => {
      state.byId.set(eventId, raw);
      state.commands.push(raw);
    };
  } else if (op[0] === 'file') {
    const [, path, expected, left, right, insert] = op;
    const files = businessFile(path)
      ? state.files
      : retired && typeof path === 'string' && retiredFrame.test(path) ? retired : undefined;
    if (!files) throw invalid();
    const before = files.get(path);
    if (
      op.length !== 6 ||
      expected !== (before === undefined ? null : hash(before)) ||
      !Number.isSafeInteger(left) ||
      left < 0 ||
      !Number.isSafeInteger(right) ||
      right < 0 ||
      typeof insert !== 'string' ||
      left + right > (before?.length ?? 0)
    )
      throw invalid();
    const next = (before ?? '').slice(0, left) + insert + (right ? before!.slice(-right) : '');
    if (next === before) throw invalid();
    apply = () => {
      files.set(path, next);
    };
  } else throw invalid();
  const line = JSON.stringify([state.tip, op]) + '\n';
  const tip = hash(line);
  return {
    line,
    tip,
    publish() {
      apply();
      state.tip = tip;
      state.revisions.add(tip);
    },
  };
}

export function firstVersion(commands: readonly string[], files: ReadonlyMap<string, string>, legacy: string | null) {
  const state = empty(),
    lines: string[] = [];
  function add(op: Operation) {
    const record = prepare(state, op);
    lines.push(record.line);
    record.publish();
  }
  add(['workspace', randomUUID(), legacy]);
  for (const raw of commands) add(['todo', raw]);
  for (const path of [...files.keys()].sort()) add(change(path, undefined, files.get(path)!));
  const parts = split(Buffer.from(lines.join('')));
  return { state, parts, manifest: { format: 1 as const, id: state.id, tip: state.tip, parts: parts.map(describe) } };
}

export function split(raw: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  for (let i = 0; i < raw.length; i += PART_BYTES) parts.push(raw.subarray(i, i + PART_BYTES));
  return parts;
}

export function replay(
  manifest: Manifest, parts: readonly Buffer[], onFile?: (path: string, value: string) => void
): Projection {
  try {
    if (
      parts.length !== manifest.parts.length ||
      parts.some((p, i) => p.length !== manifest.parts[i].bytes || hash(p) !== manifest.parts[i].sha256)
    )
      throw new PortableError('incomplete');
    const raw = text(Buffer.concat(parts));
    if (!raw.endsWith('\n')) throw new PortableError('incomplete');
    const state = empty();
    const retired = new Map<string, string>();
    for (const line of raw.slice(0, -1).split('\n')) {
      const frame = JSON.parse(line) as [string, Operation];
      if (!Array.isArray(frame) || frame[0] !== state.tip) throw new PortableError('invalid');
      const record = prepareRecord(state, frame[1], retired);
      if (record.line !== line + '\n') throw new PortableError('invalid');
      record.publish();
      if (onFile && frame[1][0] === 'file') {
        const path = frame[1][1];
        const value = state.files.get(path);
        if (value !== undefined) onFile(path, value);
      }
    }
    if (state.id !== manifest.id || state.tip !== manifest.tip) throw new PortableError('invalid');
    return state;
  } catch (error) {
    if (error instanceof PortableError) throw error;
    throw new PortableError('invalid', error);
  }
}

// Inspection, domain replay and final installation deliberately each check
// lineage. Cache only a successful coverage result for the exact immutable
// strings involved. The candidate owns the entry, never a global history.
const covered = new WeakMap<Projection, { before?: string; suffix: string[]; after: string; pages: string; left?:string; right?:string }>();

const pageIdentity = (image: Projection) => image.todoHistory?.size ? JSON.stringify(historyList(image.todoHistory)) : '';

export function checkLineage(incoming: Projection, prior: Projection): void {
  if (incoming.id !== prior.id) throw new PortableError('foreign');
  if (incoming.todoBase === prior.todoBase && incoming.todoHistory !== prior.todoHistory &&
      pageIdentity(incoming) !== pageIdentity(prior))
    throw new PortableError('fork');
  if (incoming.tip === prior.tip) {
    if (incoming.todoChanges!==prior.todoChanges || incoming.todoBase!==prior.todoBase) throw new PortableError('fork');
    return;
  }
  if (!incoming.revisions.has(prior.tip))
    throw new PortableError(prior.revisions.has(incoming.tip) ? 'rollback' : 'fork');
  // A descendant still needs to contain every previously confirmed fact.
  // Deletion is a business operation, never a missing file or missing command.
  if (incoming.legacy !== prior.legacy) throw new PortableError('fork');
  if (prior.bounded && !incoming.bounded) throw new PortableError('rollback');
  if (incoming.todoBase !== prior.todoBase || incoming.todoChanges !== prior.todoChanges) {
    if (!incoming.bounded || !incoming.todoBase) throw new PortableError('fork');
    try {
      const proof = covered.get(incoming);
      const pages = pageIdentity(prior) + '/' + pageIdentity(incoming);
      if (!proof || proof.pages !== pages || proof.left !== prior.todoChanges || proof.right !== incoming.todoChanges || proof.before !== prior.todoBase || proof.after !== incoming.todoBase ||
          proof.suffix.length !== prior.commands.length || proof.suffix.some((raw,i) => raw !== prior.commands[i])) {
        requireCoveredCommands(prior.todoBase, prior.commands, incoming.todoBase, prior.todoHistory, incoming.todoHistory, prior.todoChanges, incoming.todoChanges);
        // The first import can contain years of commands. Never pin that
        // old suffix to a live projection after its successful retirement.
        if (prior.commands.length <= 128)
          covered.set(incoming, { pages, left:prior.todoChanges, right:incoming.todoChanges, before: prior.todoBase, suffix: [...prior.commands], after: incoming.todoBase });
      }
    } catch (error) { throw new PortableError('fork',error); }
  } else {
    for (const [id, command] of prior.byId)
      if (incoming.byId.get(id) !== command) throw new PortableError('fork');
    if (prior.todoBase && prior.commands.some((command, i) => command !== incoming.commands[i]))
      throw new PortableError('fork');
  }
  const changedDays = incoming.dailyBase !== prior.dailyBase;
  if (changedDays) {
    if (!incoming.bounded || !incoming.dailyBase) throw new PortableError('fork');
    checkDailyLineage(incoming.dailyBase, prior.dailyBase, prior.files);
  }
  const replaced = checkCorrections(prior.corrections, incoming.corrections);
  for (const [path, value] of prior.files) {
    if (replaced.has(path)) continue;
    if (changedDays && dailyChange(path)) continue;
    if (!incoming.files.has(path) || (immutableBusinessFile(path) && incoming.files.get(path) !== value))
      throw new PortableError('fork');
  }
}
