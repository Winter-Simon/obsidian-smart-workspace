/**
 * V2 and V3 use ordinary UTF-8 JSON documents and complete JSON Lines.
 * V3 adds checked state snapshots and bounded handoff evidence.
 * Business records have no filesystem or platform dependencies. The manifest
 * is written last, after the data files. The numbered ranges in history
 * count whole records, never bytes or local calendar dates.
 */
import { CHANGE_HEADER, MAX_CHANGE_BYTES } from '../todo/changes';
import { isTodoArchive, type TodoSnapshot } from '../todo/archive';
import { randomUUID } from 'node:crypto';
import { prepareCorrection, restoreCorrections } from './corrections';
import { dailyChange, foldDaily, guardDaily, restoreDaily } from './daily-checkpoint';
import { canonical } from '../todo/model';
import { advanceProof, knownTips, RECENT_TIPS, validateProof, type Proof } from './lineage';
import { todoCommandIdentity } from '../todo/store';
import {
  businessFile,
  immutableBusinessFile,
  CATALOG,
  DAILY,
  describe,
  DIARY,
  HABITS,
  hash,
  JOURNAL,
  partName,
  PortableError,
  PROJECTS,
  PROJECT_TASKS,
  PROJECTIONS,
  readManifest,
  replay,
  seal,
  SESSIONS,
  SETTINGS,
  text,
  workspaceId,
  WRITING,
  type Manifest as LegacyManifest,
  type Part,
  type Projection,
} from './format';

import { isSnapshotPage, JOURNAL_BYTES, restoreDocument, snapshotPages, writeDocument } from './snapshot-pages';

export { JOURNAL_BYTES };
const REVISION_BATCH = 128;
const digest = /^[a-f0-9]{64}$/;
const streams = ['todos', 'daily', 'focus', 'project-changes'] as const;
type Stream = (typeof streams)[number];
type Series = Stream | 'revisions' | 'legacy';
const documents = new Map([
  [SETTINGS, 'settings.json'],
  [DIARY, 'diary.json'],
  [CATALOG, 'focus-catalog.json'],
  [HABITS, 'habits.json'],
  [WRITING, 'writing.json'],
]);
const paths = new Map([...documents].map(([path, name]) => [name, path]));
const archived =
  /^history\/(todos|daily|focus|project-changes|revisions|legacy)-([1-9]\d{0,14})-([1-9]\d{0,14})\.jsonl$/;
const liveStreams = new Map(streams.map((s) => [s + '.jsonl', s]));
export function namedMember(name: string) {
  return (
    name === 'corrections.json' || name === 'projects.json' || name === 'todos.json' || name === 'daily.json' ||
    paths.has(name) ||
    liveStreams.has(name) ||
    archived.test(name) ||
    isTodoArchive(name) ||
    isSnapshotPage(name)
  );
}
export type NamedPart = Part & { path: string };
export type NamedManifest = {
  format: 2 | 3;
  proof?: Proof;
  id: string;
  legacy: string | null;
  imported: string | null;
  tip: string;
  recent: string[];
  parts: NamedPart[];
};
export type StoredManifest = LegacyManifest | NamedManifest;
export type Image = { manifest: StoredManifest; parts: Buffer[]; state: Projection };
export type Mutation = { todo: string } | { path: string; content: string };
export const member = (m: StoredManifest, index: number) =>
  m.format === 1 ? partName(index) : m.parts[index].path;
function invalid(): never {
  throw new PortableError('invalid');
}
function isHash(x: unknown): x is string {
  return typeof x === 'string' && digest.test(x);
}

export function readStoredManifest(raw: string): StoredManifest {
  try {
    const obj = JSON.parse(raw) as StoredManifest;
    if (obj.format === 1) return readManifest(raw);
    const { format, id, legacy, imported, tip, recent, parts } = obj;
    workspaceId(id);
    if (
      (format !== 2 && format !== 3) ||
      (legacy !== null && !isHash(legacy)) ||
      (legacy === null ? imported !== null : !isHash(imported)) ||
      !isHash(tip) ||
      !Array.isArray(recent) ||
      (format === 2 && recent.length >= REVISION_BATCH) ||
      !recent.every(isHash) ||
      !Array.isArray(parts) ||
      !parts.length
    )
      invalid();
    const seen = new Set<string>();
    for (const p of parts) {
      if (
        !p ||
        typeof p.path !== 'string' ||
        !namedMember(p.path) ||
        (format === 2 && (isTodoArchive(p.path) || p.path === 'corrections.json' || p.path === 'todos.json' || p.path === 'daily.json')) ||
        (format === 3 && /^history\/(revisions|legacy)-/.test(p.path)) ||
        seen.has(p.path) ||
        !Number.isSafeInteger(p.bytes) ||
        p.bytes <= 0 ||
        !isHash(p.sha256) ||
        Object.keys(p).length !== 3
      )
        invalid();
      seen.add(p.path);
    }
    const manifest: NamedManifest = { format, id, legacy, imported, tip, recent, parts };
    if (format === 3) {
      if (!obj.proof) invalid();
      validateProof(obj.proof, recent, seen);
      manifest.proof = obj.proof;
    }
    if (seal(manifest) !== raw) invalid();
    return manifest;
  } catch (e) {
    throw new PortableError('invalid', e);
  }
}

function streamFor(path: string, raw: string): Exclude<Stream, 'todos'> | undefined {
  const source = path.startsWith(JOURNAL + '/') ? (JSON.parse(raw) as { source?: unknown }).source : path;
  if (typeof source !== 'string' || !businessFile(source)) invalid();
  if (source.startsWith(DAILY + '/')) return 'daily';
  if (source.startsWith(SESSIONS + '/') || source.startsWith(PROJECTIONS + '/')) return 'focus';
  if (path.startsWith(JOURNAL + '/')) return 'project-changes';
}

// Preserve precise legacy formatting for the virtual file API, including
// compare-and-swap callers. New JSONL records carry real objects, never
// JSON text escaped a second time. A nonstandard legacy spelling is kept
// verbatim only when the common renderings cannot round-trip its bytes.
type Entry = { path: string; value: unknown; layout?: 'pretty' | 'pretty-lf' | 'lf' | 'original' };
function entry(path: string, raw: string): Entry {
  if (path.endsWith('.md')) return { path, value: raw };
  const value: unknown = JSON.parse(raw);
  const compact = JSON.stringify(value);
  if (raw === compact) return { path, value };
  if (raw === compact + '\n') return { path, value, layout: 'lf' };
  const pretty = JSON.stringify(value, null, 2);
  if (raw === pretty) return { path, value, layout: 'pretty' };
  if (raw === pretty + '\n') return { path, value, layout: 'pretty-lf' };
  return { path, value: raw, layout: 'original' };
}
function decodeEntry(e: Entry) {
  if (
    !e ||
    !businessFile(e.path) ||
    Object.keys(e).some((k) => !['path', 'value', 'layout'].includes(k)) ||
    !Object.hasOwn(e, 'value')
  )
    invalid();
  if (e.path.endsWith('.md') || e.layout === 'original') {
    if (typeof e.value !== 'string') invalid();
    if (!e.path.endsWith('.md')) JSON.parse(e.value);
    return e.value;
  }
  if (!e.value || typeof e.value !== 'object' || Array.isArray(e.value)) invalid();
  switch (e.layout) {
    case undefined:
      return JSON.stringify(e.value);
    case 'lf':
      return JSON.stringify(e.value) + '\n';
    case 'pretty':
      return JSON.stringify(e.value, null, 2);
    case 'pretty-lf':
      return JSON.stringify(e.value, null, 2) + '\n';
    default:
      return invalid();
  }
}
const projectPath = (p: string) => p.startsWith(PROJECTS + '/') || p.startsWith(PROJECT_TASKS + '/');
const archiveName = (domain: Series, first: number, last: number) =>
  'history/' + domain + '-' + first + '-' + last + '.jsonl';
const revision = (parent: string, root: string) => hash(parent + '\n' + root);
const rootOf = (m: NamedManifest) =>
  hash(
    JSON.stringify([
      m.format,
      m.id,
      m.legacy,
      m.imported,
      ...(m.format === 3 ? [canonical(m.proof), m.recent] : []),
      m.parts.filter((p) => !p.path.startsWith('history/revisions-')).map((p) => [p.path, p.sha256, p.bytes]),
    ])
  );
function asJsonLines(rows: unknown[]) {
  return Buffer.from(rows.map((o) => JSON.stringify(o) + '\n').join(''));
}

// Active files retain their names. Once full, their previous contents become
// a new immutable history file. An oversized single record always stays whole.
class Journal {
  private chunks: Buffer[] = [];
  private size = 0;
  private lines = 0;
  constructor(
    private key: Series,
    private out: Map<string, Buffer>,
    private sealed = 0
  ) {}
  add(raw: string) {
    if (!raw || /[\r\n]/.test(raw)) invalid();
    const buf = Buffer.from(raw + '\n');
    if (this.size && this.size + buf.length > JOURNAL_BYTES) this.close();
    this.chunks.push(buf);
    this.lines++;
    this.size += buf.length;
  }
  close() {
    if (!this.lines) return;
    this.out.set(archiveName(this.key, this.sealed + 1, this.sealed + this.lines), Buffer.concat(this.chunks));
    this.sealed += this.lines;
    this.chunks = [];
    this.size = 0;
    this.lines = 0;
  }
  finish() {
    if (this.lines) this.out.set(this.key + '.jsonl', Buffer.concat(this.chunks));
  }
}

// Retain a proof of the original business snapshot even when the live
// habits or writing document has since been replaced. Configuration is
// intentionally excluded because it also contained local preferences.
export function importDigest(files: ReadonlyMap<string, string>): string {
  const origins = [...files.keys()].filter((p) => p !== SETTINGS && p !== DIARY && p !== CATALOG).sort();
  return hash(JSON.stringify(origins.map((path) => [path, hash(files.get(path)!)])));
}

export function createNamed(
  commands: readonly string[],
  files: ReadonlyMap<string, string>,
  legacy: string | null,
  prior?: Projection
): Image {
  const store = new Map<string, Buffer>();
  const projects: Entry[] = [];
  const journals = new Map(streams.map((k) => [k, new Journal(k, store)]));
  if (prior) {
    const versions = new Journal('legacy', store);
    for (const tip of prior.revisions) versions.add(JSON.stringify({ tip }));
    versions.close();
  }
  for (const raw of commands) journals.get('todos')!.add(raw);
  for (const path of [...files.keys()].sort()) {
    if (!businessFile(path)) invalid();
    const value = files.get(path)!;
    const name = documents.get(path);
    if (name) writeDocument(name, value, [], (key, bytes) => store.set(key, bytes));
    else if (projectPath(path)) projects.push(entry(path, value));
    else {
      const stream = streamFor(path, value);
      if (!stream) invalid();
      journals.get(stream)!.add(JSON.stringify(entry(path, value)));
    }
  }
  if (projects.length) store.set('projects.json', Buffer.from(JSON.stringify(projects) + '\n'));
  for (const journal of journals.values()) journal.finish();
  const parts = [...store.values()];
  const manifest: NamedManifest = {
    format: 2,
    id: prior?.id ?? randomUUID(),
    legacy,
    imported: legacy ? importDigest(files) : null,
    tip: '',
    recent: [],
    parts: [...store].map(([path, b]) => ({ path, ...describe(b) })),
  };
  manifest.tip = revision(prior?.tip ?? '', rootOf(manifest));
  return { manifest, parts, state: readProjection(manifest, parts) };
}

function eachLine(bytes: Buffer, visit: (line: string) => void) {
  const raw = text(bytes);
  if (!raw.endsWith('\n') || raw.includes('\r')) invalid();
  let count = 0;
  for (let start = 0; start < raw.length; ) {
    const end = raw.indexOf('\n', start);
    if (end <= start) invalid();
    visit(raw.slice(start, end));
    count++;
    start = end + 1;
  }
  return count;
}
// Cache decoded non-task documents for an open projection only. Bind them
// to the ordered, byte-checked descriptors and keep a private copy of the
// string entries. Live stores may mutate their own map between revisions.
type Documents = {
  signature: string;
  files: ReadonlyMap<string,string>;
  dailyBase?: string;
  dailyReceipt?: string | null;
  dailyTail?: string;
  changedDates?: Set<string>;
  corrections?: Projection['corrections'];
  validated: boolean;
};
const documentsByFiles = new WeakMap<object, Documents>();
const readBase = new WeakMap<Projection, {raw:string; digest:string}>();
const taskOrVersion = (path: string) =>
  path === 'todos.json' || path === 'todos.jsonl' || /^history\/(todos|legacy|revisions)-/.test(path);

function matchingDocuments(files: object) {
  const snapshot = documentsByFiles.get(files);
  if (!snapshot || !(files instanceof Map) || snapshot.files.size !== files.size) return;
  for (const [key, raw] of snapshot.files) if (files.get(key) !== raw) return;
  return snapshot;
}
// Only the domain validator can mark a fully replayed document set. No
// host data or user notes are part of this cache. The manifest, each part,
// and the task stream are still checked independently on every admission.
export function documentValidation(files: object): 'all' | 'none' | ReadonlySet<string> {
  const snapshot = matchingDocuments(files);
  if (snapshot?.validated) return 'none';
  return snapshot?.changedDates ? new Set(snapshot.changedDates) : 'all';
}
export function confirmDocuments(files: object) {
  const snapshot = matchingDocuments(files);
  if (snapshot) snapshot.validated = true;
}

export function readProjection(
  m: StoredManifest,
  parts: readonly Buffer[],
  onFile?: (path: string, value: string) => void,
  prior?: Projection
): Projection {
  if (m.format === 1) return replay(m, parts, onFile);
  if (
    parts.length !== m.parts.length ||
    parts.some((p, i) => p.length !== m.parts[i].bytes || hash(p) !== m.parts[i].sha256)
  )
    throw new PortableError('incomplete');
  try {
    const state: Projection = {
      id: m.id,
      legacy: m.legacy,
      tip: '',
      commands: [],
      byId: new Map(),
      files: new Map(),
      revisions: new Set(),
    };
    const todoIndex = m.parts.findIndex(p=>p.path === 'todos.json');
    if (todoIndex >= 0) {
      if (m.format !== 3) invalid();
      const digest=m.parts[todoIndex].sha256;
      const previous=prior && readBase.get(prior);
      state.todoBase = previous?.digest===digest ? previous.raw : text(parts[todoIndex]);
      state.todoChanges = undefined;
      readBase.set(state,{raw:state.todoBase,digest});
      const history = new Map<string,Buffer>();
      for (const [i,part] of m.parts.entries()) {
        if (!isTodoArchive(part.path)) continue;
        const known = prior?.todoHistory?.get(part.path);
        history.set(part.path,known?.equals(parts[i]) ? known : parts[i]);
      }
      // Always replace this field on a cut, including the last year being removed.
      state.todoHistory = prior?.todoBase===state.todoBase && prior.todoHistory?.size===history.size &&
          [...history].every(([path,bytes])=>prior.todoHistory!.get(path)===bytes) ? prior.todoHistory : history;
    }
    const dailyIndex = m.parts.findIndex((p) => p.path === 'daily.json');
    const tailIndex = dailyIndex < 0 ? -1 : m.parts.findIndex((p) => p.path === 'daily.jsonl');
    const dailyTail = tailIndex < 0 ? undefined : text(parts[tailIndex]);
    // The tail has an independent, exact UTF-8 comparison. Only a complete
    // prefix after an identical daily checkpoint can be extended in place.
    const signature = JSON.stringify([m.id, m.format, m.parts
      .filter((p) => !taskOrVersion(p.path))
      .map((p) => tailIndex >= 0 && p.path === 'daily.jsonl' ? [p.path] : [p.path, p.bytes, p.sha256])]);
    const cached = !onFile && prior && documentsByFiles.get(prior.files);
    const matching = cached && cached.signature === signature ? cached : undefined;
    const exact = matching?.dailyTail === dailyTail ? matching : undefined;
    const extending = !exact && matching?.validated && matching.dailyTail &&
      dailyTail?.startsWith(matching.dailyTail) && parts[tailIndex].length <= JOURNAL_BYTES
      ? matching : undefined;
    let changedDates = extending ? new Set<string>() : undefined;
    const reuse = exact ?? extending;
    if (reuse) {
      state.files = new Map(reuse.files);
      state.dailyBase = reuse.dailyBase;
      state.dailyReceipt = reuse.dailyReceipt;
      if (reuse.corrections) state.corrections = structuredClone(reuse.corrections);
    }
    // Commands from the live projection have already passed envelope and
    // causal validation. Reuse their identity only for byte-identical lines.
    const trusted = prior?.id === m.id ? prior.byId.entries() : undefined;
    const remember = (tip: unknown) => {
      if (!isHash(tip) || state.revisions.has(tip)) invalid();
      state.tip = tip;
      state.revisions.add(tip);
    };
    const put = (path: string, value: string) => {
      if (immutableBusinessFile(path) && state.files.has(path)) invalid();
      state.files.set(path, value);
      onFile?.(path, value);
    };
    const todoLimit=burstLimit(m);
    function unpack(stream: Series, buf: Buffer) {
      const count = eachLine(buf, (line) => {
        if (stream === 'todos') {
          const known = trusted?.next().value;
          const eventId = known && known[1] === line ? known[0] : todoCommandIdentity(line).eventId;
          if (state.byId.has(eventId)) invalid();
          state.byId.set(eventId, line);
          state.commands.push(line);
        } else if (stream === 'revisions' || stream === 'legacy') {
          const row = JSON.parse(line) as { tip?: unknown; root?: unknown };
          if (Object.keys(row).length !== 1) invalid();
          if (stream === 'legacy') remember(row.tip);
          else {
            if (!isHash(row.root)) invalid();
            remember(revision(state.tip, row.root));
          }
        } else {
          const row = JSON.parse(line) as Entry;
          const raw = decodeEntry(row);
          if (streamFor(row.path, raw) !== stream) invalid();
          if (stream === 'daily' && state.dailyBase) {
            guardDaily(state.files, row.path, raw);
            if (changedDates) {
              // guardDaily already verified the date and its exact path.
              if (dailyChange(row.path)) changedDates.add(row.path.split('/').at(-2)!);
              else changedDates = undefined; // Revalidate a non-journal addition in full.
            }
          }
          put(row.path, raw);
        }
      });
      if (buf.length > (stream === 'todos' ? todoLimit : JOURNAL_BYTES) && count !== 1) invalid();
      return count;
    }
    if (extending) unpack('daily', parts[tailIndex].subarray(Buffer.byteLength(extending.dailyTail!)));
    if (!reuse && dailyIndex >= 0) {
      if (m.format !== 3 || !m.parts.some(p=>p.path === 'daily.jsonl')) invalid();
      state.dailyBase = text(parts[dailyIndex]);
      state.dailyReceipt = restoreDaily(state.dailyBase,state.files);
    }
    const sealed = new Map<Series, number>();
    const pages = reuse ? new Map<string,Buffer[]>() : snapshotPages(m.parts, parts);
    // Files are never applied in filesystem enumeration order.
    for (let i = 0; i < parts.length; i++) {
      if (reuse && !taskOrVersion(m.parts[i].path)) continue;
      const match = archived.exec(m.parts[i].path);
      if (!match) continue;
      const stream = match[1] as Series;
      const start = Number(match[2]),
        end = Number(match[3]);
      if (
        start !== (sealed.get(stream) ?? 0) + 1 ||
        end < start ||
        (stream === 'legacy' && sealed.has('revisions')) ||
        (stream === 'revisions' && end - start + 1 !== REVISION_BATCH)
      )
        invalid();
      if (unpack(stream, parts[i]) !== end - start + 1) invalid();
      sealed.set(stream, end);
    }
    for (let i = 0; i < parts.length; i++) {
      const name = m.parts[i].path;
      if ((reuse && !taskOrVersion(name)) || archived.test(name) || isSnapshotPage(name)) continue;
      const path = paths.get(name),
        stream = liveStreams.get(name);
      if (name === 'daily.json' || name === 'corrections.json') continue;
      if (name === 'daily.jsonl' && state.dailyBase) {
        const raw = dailyTail!;
        const header = JSON.stringify({ checkpoint: hash(state.dailyBase) }) + '\n';
        if (!raw.startsWith(header) || sealed.has('daily')) invalid();
        if (raw.length > header.length) unpack('daily', parts[i].subarray(header.length));
        continue;
      }
      if (name === 'todos.json') {
        if (sealed.has('todos')) invalid();
      } else if (isTodoArchive(name)) {
        if (todoIndex < 0) invalid();
      } else if (name === 'todos.jsonl' && state.todoBase &&
          parts[i].subarray(0,CHANGE_HEADER.length).toString('utf8') === CHANGE_HEADER) {
        const end=parts[i].indexOf(10)+1;
        if (!end || end>MAX_CHANGE_BYTES) invalid();
        state.todoChanges=text(parts[i].subarray(0,end));
        if (end<parts[i].length) unpack('todos',parts[i].subarray(end));
      } else if (name === 'todos.jsonl' && state.todoBase &&
          parts[i].subarray(0,14).toString('ascii') === '{"checkpoint":') {
        // A maintenance-only cut leaves a nonempty, bound JSON line. The next
        // command replaces it without a temporary upload or a file deletion.
        if (text(parts[i]) !== JSON.stringify({ checkpoint:hash(state.todoBase) }) + '\n') invalid();
      } else if (path) put(path, restoreDocument(name, parts[i], pages.get(name)));
      else if (stream) unpack(stream, parts[i]);
      else if (name === 'projects.json') {
        const entries = JSON.parse(text(parts[i])) as Entry[];
        if (!Array.isArray(entries)) invalid();
        for (const row of entries) {
          const value = decodeEntry(row);
          if (!projectPath(row.path) || state.files.has(row.path)) invalid();
          put(row.path, value);
        }
      } else invalid();
    }
    for (const key of streams) if (sealed.has(key) && !m.parts.some((p) => p.path === key + '.jsonl')) invalid();
    const corrections = m.parts.findIndex(p => p.path === 'corrections.json');
    if (!reuse && corrections >= 0) {
      if (m.format !== 3) invalid();
      state.corrections = restoreCorrections(text(parts[corrections]),state.files);
    }
    if (m.format === 3) {
      if (!m.proof || sealed.has('revisions') || sealed.has('legacy')) invalid();
      state.tip = revision(m.recent.at(-1)!, rootOf(m));
      state.revisions = knownTips(m);
      state.bounded = true;
    } else {
      for (const root of m.recent) remember(revision(state.tip, root));
      remember(revision(state.tip, rootOf(m)));
    }
    if (state.tip !== m.tip) invalid();
    documentsByFiles.set(state.files, exact ?? {
      signature, dailyTail, changedDates, files: new Map(state.files), dailyBase:state.dailyBase, dailyReceipt:state.dailyReceipt,
      corrections:state.corrections && structuredClone(state.corrections), validated:false,
    });
    return state;
  } catch (error) {
    if (error instanceof PortableError) throw error;
    throw new PortableError('invalid', error);
  }
}

function priorCount(parts: NamedPart[], stream: Series) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const match = archived.exec(parts[i].path);
    if (match && match[1] === stream) return Number(match[3]);
  }
  return 0;
}

export const TODO_WINDOW = 128;
// Allow a short burst on a large base, then coalesce it on idle. Cap both
// the byte budget and command count regardless of how large the vault gets.
const burstLimit = (m:NamedManifest) => {
  const baseSize=m.parts.reduce((n,p)=>n+(p.path==='todos.json' || isTodoArchive(p.path) ? p.bytes : 0),0);
  return m.format===3 && baseSize>=1024*1024
    ? Math.min(1024*1024, Math.floor(baseSize/4)) : JOURNAL_BYTES;
};
export type Writer = { writer: string; checkpoint?: () => string | TodoSnapshot; maintenance?: boolean };
export const commandDigest = (commands: readonly string[]) => hash(JSON.stringify([...commands].sort()));
export function updateNamed(image: Image, action: Mutation | undefined, context?: Writer): {
  next: Image; changed: number[]; cut: boolean;
} {
  const old = image.manifest;
  if (old.format === 1) invalid();
  if (action && 'path' in action && !businessFile(action.path)) invalid();
  const correction = context && action && 'path' in action && (
    action.path.startsWith(JOURNAL + '/') || action.path.startsWith(PROJECTIONS + '/') || image.state.corrections?.rows.has(action.path)
  ) ? prepareCorrection(image.state.files, image.state.corrections, action) : undefined;
  // Cut before append would create a throwaway file. A file sync client
  // can ask its receiver to confirm every deletion, even for temporary logs.
  const todoLimit = burstLimit(old);
  const cutTodos = !!(
    context?.checkpoint &&
    (!action || 'todo' in action) &&
    image.state.commands.length &&
    (context.maintenance || (!action && image.state.legacy) || image.state.commands.length >= TODO_WINDOW ||
      old.parts.some((p) => archived.exec(p.path)?.[1] === 'todos') ||
      (old.parts.find((p) => p.path === 'todos.jsonl')?.bytes ?? 0) +
        (action ? Buffer.byteLength(action.todo) + 1 : 0) > todoLimit)
  );
  const dayRow = action && 'path' in action && action.path.startsWith(DAILY + '/') ? action : undefined;
  const daily = dayRow && dailyChange(dayRow.path) ? dayRow : undefined;
  if (context && dayRow && (daily || image.state.dailyBase))
    guardDaily(image.state.files, dayRow.path, dayRow.content);
  const dayLine = dayRow && JSON.stringify(entry(dayRow.path, dayRow.content));
  const dayIndex = old.parts.findIndex(p => p.path === 'daily.jsonl');
  const cutDaily = !!(context && dayIndex >= 0 && (
    old.parts.some(p => p.path.startsWith('history/daily-')) ||
    (!action || dayRow) && eachLine(image.parts[dayIndex], () => {}) >= 32 ||
    dayLine && old.parts[dayIndex].bytes + Buffer.byteLength(dayLine) + 1 > JOURNAL_BYTES
  ));
  // An unpublished seed (fresh or imported) goes directly to v3.
  // Already published v2 images keep their old identity and are archived
  // exactly once, before the first cut or revision archive would be written.
  const bounded = old.format === 3 || !!correction || cutTodos || cutDaily ||
    (!!context && (!action || old.recent.length >= REVISION_BATCH - 1 ||
      old.parts.some((p) => /^history\/(revisions|legacy)-/.test(p.path))));
  const cut = !!correction || cutTodos || cutDaily || (bounded && old.format === 2);
  if (!action && !cut) return {next:image,changed:[],cut};
  const snapshot = cutTodos ? context.checkpoint!() : undefined;
  const base = typeof snapshot === 'string' ? snapshot : snapshot?.raw;
  const history = typeof snapshot === 'object' ? snapshot.history : undefined;
  const delta = typeof snapshot === 'object' ? snapshot.delta : undefined;
  const retired: NamedPart[] = [];
  const parts: Buffer[] = [], descriptors: NamedPart[] = [], changed: number[] = [];
  for (const [i,p] of old.parts.entries()) {
    if (bounded && /^history\/(revisions|legacy)-/.test(p.path) || cutTodos &&
        (archived.exec(p.path)?.[1] === 'todos' || isTodoArchive(p.path) && !history?.has(p.path)) ||
        cutDaily && p.path.startsWith('history/daily-')) {
      retired.push(p);
      continue;
    }
    if (!action && !context?.maintenance && cutTodos && p.path === 'todos.jsonl') continue;
    descriptors.push(p);
    parts.push(image.parts[i]);
  }
  const manifest: NamedManifest = bounded ? {
    ...old, format: 3, parts: descriptors,
    recent: [...(old.format === 3 ? old.recent.slice(1 - RECENT_TIPS) : []), old.tip],
    proof: advanceProof(old, context?.writer ?? old.proof!.writer,
      old.format === 2 && old.tip !== image.state.tip ? readProjection(old,image.parts) : image.state, action || context?.maintenance ? retired : []),
  } : { ...old, parts: descriptors, recent: [...old.recent, rootOf(old)] };
  function set(path: string, bytes: Buffer) {
    const at = manifest.parts.findIndex((p) => p.path === path);
    if (at !== -1 && parts[at].equals(bytes)) return;
    const i = at === -1 ? parts.length : at;
    manifest.parts[i] = { path, ...describe(bytes) };
    parts[i] = bytes;
    changed.push(i);
  }
  function current(name: string) {
    return image.parts[old.parts.findIndex((p) => p.path === name)];
  }
  function append(key: Stream, line: string) {
    if (!line || /[\n\r]/.test(line)) invalid();
    const name = key + '.jsonl',
      prev = current(name),
      buf = Buffer.from(line + '\n');
    if (prev && buf.length + prev.length > (key==='todos' && context?.checkpoint ? todoLimit : JOURNAL_BYTES)) {
      const n = priorCount(manifest.parts, key);
      const count = eachLine(prev, () => {});
      set(archiveName(key, n + 1, n + count), prev);
      set(name, buf);
    } else set(name, prev ? Buffer.concat([prev, buf]) : buf);
  }
  if (!bounded && manifest.recent.length === REVISION_BATCH) {
    const n = priorCount(old.parts, 'revisions');
    set(
      archiveName('revisions', n + 1, n + REVISION_BATCH),
      asJsonLines(manifest.recent.map((root) => ({ root })))
    );
    manifest.recent = [];
  }
  if (cutDaily) {
    if (dayRow && image.state.files.has(dayRow.path)) throw new PortableError('conflict');
    // A plain legacy date is a new root, not a journal edit. Fold it in
    // the same transaction without rotating the former checkpoint header.
    const files = dayRow && !daily
      ? new Map(image.state.files).set(dayRow.path, dayRow.content)
      : image.state.files;
    const snapshot = foldDaily(files, image.state.dailyBase, daily);
    set('daily.json',Buffer.from(snapshot));
    set('daily.jsonl',Buffer.from(JSON.stringify({ checkpoint: hash(snapshot) }) + '\n'));
  }
  if (cutTodos) {
    if (!base) invalid();
    if (delta) {
      if (image.state.todoBase!==base || history!==image.state.todoHistory) invalid();
    } else set('todos.json',Buffer.from(base));
    if (history && !delta) {
      for (const [path,bytes] of history) {
        if (!isTodoArchive(path)) invalid();
        set(path,bytes);
      }
      // A reopened year can use its original name again. Do not treat it
      // as retired when a sync provider delivers a previous deletion late.
      if (manifest.proof?.retired.some(p=>history.has(p.path)))
        manifest.proof = {...manifest.proof, retired:manifest.proof.retired.filter(p=>!history.has(p.path))};
    }
  }
  if (!action) {
    if (!manifest.proof) invalid();
    if (context?.maintenance) {
      if (!cutTodos || !base || old.format !== 3 || old.proof?.writer !== context.writer) invalid();
      set('todos.jsonl',Buffer.from(delta ?? JSON.stringify({checkpoint:hash(base)}) + '\n'));
    } else {
      if (old.format !== 2 || (!image.state.legacy && image.state.commands.length)) invalid();
      if (image.state.legacy) manifest.proof.importedCommands = commandDigest(image.state.commands);
    }
  } else if ('todo' in action) {
    // The header is a checked base, never a command that can rotate into
    // legacy history. Even one oversized record must stay with its header.
    if (cutTodos || !image.state.commands.length && image.state.todoBase) {
      const header = cutTodos ? delta : image.state.todoChanges;
      set('todos.jsonl', Buffer.from((header ?? '') + action.todo + '\n'));
    } else append('todos', action.todo);
  }
  else if (correction) set('corrections.json',Buffer.from(correction));
  else if (!cutDaily || !dayRow) {
    const { path, content } = action;
    if (!businessFile(path)) invalid();
    if (immutableBusinessFile(path) && image.state.files.has(path)) throw new PortableError('conflict');
    const doc = documents.get(path);
    if (doc) {
      JSON.parse(content);
      writeDocument(doc, content, snapshotPages(old.parts, image.parts).get(doc) ?? [], set);
    } else if (projectPath(path)) {
      const name = 'projects.json',
        data = current(name);
      const entries = data ? JSON.parse(text(data)) as Entry[] : [];
      const idx = entries.findIndex((e) => e.path === path);
      entries[idx < 0 ? entries.length : idx] = entry(path, content);
      set(name, Buffer.from(JSON.stringify(entries) + '\n'));
    } else {
      const stream = streamFor(path, content);
      if (!stream) invalid();
      append(stream, dayLine ?? JSON.stringify(entry(path, content)));
    }
  }
  manifest.tip = revision(old.tip, rootOf(manifest));
  const state = cut ? readProjection(manifest, parts, undefined, image.state) : image.state;
  if (cut && history && base && state.todoBase===base && state.todoHistory?.size===history.size &&
      [...history].every(([path,bytes])=>state.todoHistory!.get(path)?.equals(bytes))) state.todoHistory=history;
  return { next: { manifest, parts, state }, changed, cut };
}
