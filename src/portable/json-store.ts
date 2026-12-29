/**
 * V2 is a set of ordinary UTF-8 JSON documents and complete JSON Lines.
 * Business records have no filesystem or platform dependencies. The manifest
 * is written last, after the data files. The numbered ranges in history
 * count whole records, never bytes or local calendar dates.
 */
import { randomUUID } from 'node:crypto';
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
    name === 'projects.json' ||
    paths.has(name) ||
    liveStreams.has(name) ||
    archived.test(name) ||
    isSnapshotPage(name)
  );
}
export type NamedPart = Part & { path: string };
export type NamedManifest = {
  format: 2;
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
    const obj = JSON.parse(raw);
    if (obj.format === 1) return readManifest(raw);
    const { format, id, legacy, imported, tip, recent, parts } = obj;
    workspaceId(id);
    if (
      format !== 2 ||
      (legacy !== null && !isHash(legacy)) ||
      (legacy === null ? imported !== null : !isHash(imported)) ||
      !isHash(tip) ||
      !Array.isArray(recent) ||
      recent.length >= REVISION_BATCH ||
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
    if (seal(manifest) !== raw) invalid();
    return manifest;
  } catch (e) {
    throw new PortableError('invalid', e);
  }
}

function streamFor(path: string, raw: string): Exclude<Stream, 'todos'> | undefined {
  const source = path.startsWith(JOURNAL + '/') ? JSON.parse(raw).source : path;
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
  const value = JSON.parse(raw);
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
    // Commands from the live projection have already passed envelope and
    // causal validation. Reuse their identity only for byte-identical lines.
    const trusted = prior?.id === m.id ? prior.byId.entries() : undefined;
    const remember = (tip: string) => {
      if (!isHash(tip) || state.revisions.has(tip)) invalid();
      state.tip = tip;
      state.revisions.add(tip);
    };
    const put = (path: string, value: string) => {
      if (immutableBusinessFile(path) && state.files.has(path)) invalid();
      state.files.set(path, value);
      onFile?.(path, value);
    };
    function unpack(stream: Series, buf: Buffer) {
      const count = eachLine(buf, (line) => {
        if (stream === 'todos') {
          const known = trusted?.next().value;
          const eventId = known && known[1] === line ? known[0] : todoCommandIdentity(line).eventId;
          if (state.byId.has(eventId)) invalid();
          state.byId.set(eventId, line);
          state.commands.push(line);
        } else if (stream === 'revisions' || stream === 'legacy') {
          const row = JSON.parse(line);
          if (Object.keys(row).length !== 1) invalid();
          if (stream === 'legacy') remember(row.tip);
          else {
            if (!isHash(row.root)) invalid();
            remember(revision(state.tip, row.root));
          }
        } else {
          const row = JSON.parse(line);
          const raw = decodeEntry(row);
          if (streamFor(row.path, raw) !== stream) invalid();
          put(row.path, raw);
        }
      });
      if (buf.length > JOURNAL_BYTES && count !== 1) invalid();
      return count;
    }
    const sealed = new Map<Series, number>();
    const pages = snapshotPages(m.parts, parts);
    // Files are never applied in filesystem enumeration order.
    for (let i = 0; i < parts.length; i++) {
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
      if (archived.test(name) || isSnapshotPage(name)) continue;
      const path = paths.get(name),
        stream = liveStreams.get(name);
      if (path) put(path, restoreDocument(name, parts[i], pages.get(name)));
      else if (stream) unpack(stream, parts[i]);
      else if (name === 'projects.json') {
        const entries = JSON.parse(text(parts[i]));
        if (!Array.isArray(entries)) invalid();
        for (const row of entries) {
          const value = decodeEntry(row);
          if (!projectPath(row.path) || state.files.has(row.path)) invalid();
          put(row.path, value);
        }
      } else invalid();
    }
    for (const key of streams) if (sealed.has(key) && !m.parts.some((p) => p.path === key + '.jsonl')) invalid();
    for (const root of m.recent) remember(revision(state.tip, root));
    remember(revision(state.tip, rootOf(m)));
    if (state.tip !== m.tip) invalid();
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

export function updateNamed(image: Image, action: Mutation): { next: Image; changed: number[] } {
  const old = image.manifest;
  if (old.format !== 2) invalid();
  const manifest: NamedManifest = { ...old, parts: old.parts.slice(), recent: [...old.recent, rootOf(old)] };
  const parts = image.parts.slice(),
    changed: number[] = [];
  function set(path: string, bytes: Buffer) {
    const at = manifest.parts.findIndex((p) => p.path === path);
    if (at !== -1 && parts[at].equals(bytes)) return;
    const i = at === -1 ? parts.length : at;
    manifest.parts[i] = { path, ...describe(bytes) };
    parts[i] = bytes;
    changed.push(i);
  }
  function current(name: string) {
    return parts[old.parts.findIndex((p) => p.path === name)];
  }
  function append(key: Stream, line: string) {
    if (!line || /[\n\r]/.test(line)) invalid();
    const name = key + '.jsonl',
      prev = current(name),
      buf = Buffer.from(line + '\n');
    if (prev && buf.length + prev.length > JOURNAL_BYTES) {
      const n = priorCount(manifest.parts, key);
      const count = eachLine(prev, () => {});
      set(archiveName(key, n + 1, n + count), prev);
      set(name, buf);
    } else set(name, prev ? Buffer.concat([prev, buf]) : buf);
  }
  if (manifest.recent.length === REVISION_BATCH) {
    const n = priorCount(old.parts, 'revisions');
    set(
      archiveName('revisions', n + 1, n + REVISION_BATCH),
      asJsonLines(manifest.recent.map((root) => ({ root })))
    );
    manifest.recent = [];
  }
  if ('todo' in action) append('todos', action.todo);
  else {
    const { path, content } = action;
    if (!businessFile(path)) invalid();
    if (immutableBusinessFile(path) && image.state.files.has(path)) throw new PortableError('conflict');
    const doc = documents.get(path);
    if (doc) {
      JSON.parse(content);
      writeDocument(doc, content, snapshotPages(old.parts, parts).get(doc) ?? [], set);
    } else if (projectPath(path)) {
      const name = 'projects.json',
        data = current(name);
      const entries: Entry[] = data ? JSON.parse(text(data)) : [];
      const idx = entries.findIndex((e) => e.path === path);
      entries[idx < 0 ? entries.length : idx] = entry(path, content);
      set(name, Buffer.from(JSON.stringify(entries) + '\n'));
    } else {
      const stream = streamFor(path, content);
      if (!stream) invalid();
      append(stream, JSON.stringify(entry(path, content)));
    }
  }
  manifest.tip = revision(old.tip, rootOf(manifest));
  return { next: { manifest, parts, state: image.state }, changed };
}
