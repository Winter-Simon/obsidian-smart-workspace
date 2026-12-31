import { machineJournalFolder, replayMachineChanges, type MachineChange } from '../data/machine-journal-replay';
import { hash, JOURNAL, PortableError, PROJECTS, PROJECTIONS, SESSIONS } from './shared';

type Row = { source: string; initial: string; count: number; through: string; value: object };
type Document = { format: 1; receipt: string; rows: Row[] };
export type Corrections = { receipt: string; rows: Map<string, Row> };
type Files = ReadonlyMap<string, string>;
type Edit = { path: string; content: string };
const isProjection = (path: string) => path.startsWith(PROJECTIONS + '/');
const correctionId = (row: Row) => 'edit-' + row.through;
const correctionPath = (row: Row) => machineJournalFolder(row.source) + '/' + correctionId(row) + '.json';
const hex = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const fail = (): never => {
  throw new PortableError('invalid');
};
const object = (o: unknown) => !!o && typeof o === 'object' && !Array.isArray(o);
const WINDOW = 4;

// Existing session records, project sidecars and their first revisions remain
// independently verifiable. Repeated edits to one source then occupy one row.
// Rebuild the original heads from disk, never trust an incoming list of heads.
function baseline(files: Files, source: string, prior?: Row, indexed?: readonly string[]) {
  const raw = files.get(source);
  if (!raw) return fail();
  const folder = machineJournalFolder(source) + '/';
  const excluded = prior && correctionPath(prior);
  const names = indexed ?? [...files.keys()].filter((p) => p.startsWith(folder) && p !== excluded).sort();
  const events = names.map((path) => {
    const event = JSON.parse(files.get(path)!) as MachineChange<object>;
    if (folder + event.id + '.json' !== path || event.source !== source) fail();
    return event;
  });
  const base = replayMachineChanges(source, JSON.parse(raw) as object, events);
  const initial = hash(JSON.stringify([hash(raw), ...names.map((p) => hash(files.get(p)!))]));
  return { ...base, initial };
}

function serialize(rows: Map<string, Row>, receipt: string) {
  const sorted = [...rows.values()].sort((a, b) => (a.source < b.source ? -1 : 1));
  return JSON.stringify({ format: 1, receipt, rows: sorted }) + '\n';
}

export function prepareCorrection(files: Files, prior: Corrections | undefined, edit: Edit): string | undefined {
  const { path, content } = edit;
  const receipt = hash(path + '\n' + content);
  const rows = new Map(prior?.rows);
  let source: string, initial: string, value: object;
  if (isProjection(path)) {
    const old = files.get(path);
    if (old === undefined) return;
    source = path;
    initial = rows.get(source)?.initial ?? hash(old);
    value = JSON.parse(content) as object;
  } else if (path.startsWith(JOURNAL + '/')) {
    if (files.has(path)) throw new PortableError('conflict');
    const change = JSON.parse(content) as MachineChange<object>;
    source = change.source;
    const previous = rows.get(source);
    const folder = machineJournalFolder(source) + '/';
    if (!source.startsWith(SESSIONS + '/') && !source.startsWith(PROJECTS + '/')) fail();
    if (path !== folder + change.id + '.json') fail();
    const base = baseline(files, source, previous);
    if (!previous && base.heads.length < WINDOW) return;
    const heads = previous ? [...base.heads, correctionId(previous)] : base.heads;
    const parents = new Set(change.parents);
    if (parents.size !== change.parents.length || parents.size !== heads.length || heads.some((id) => !parents.has(id)))
      throw new PortableError('changed');
    initial = base.initial;
    if (previous && previous.initial !== initial) throw new PortableError('changed');
    // The input must refer to every current head. The standard three-way
    // merge checks its before image before any old revision is superseded.
    value = replayMachineChanges(source, previous?.value ?? base.state, [{ ...change, parents: [] }]).state;
  } else {
    if (rows.has(path)) throw new PortableError('changed');
    return;
  }
  if (!object(value)) fail();
  const old = rows.get(source);
  const through = hash((old?.through ?? initial) + '\n' + receipt);
  rows.set(source, { source, initial, count: (old?.count ?? 0) + 1, through, value });
  return serialize(rows, receipt);
}

export function restoreCorrections(raw: string, files: Map<string, string>): Corrections {
  const doc = JSON.parse(raw) as Document;
  if (doc.format !== 1 || !hex(doc.receipt) || !Array.isArray(doc.rows) || !doc.rows.length) fail();
  const rows = new Map<string, Row>();
  // Group the immutable revisions before reconstructing synthetic edits.
  // Never rescan years of sessions once for each corrected source.
  const byFolder = new Map<string, string[]>();
  for (const path of files.keys()) {
    if (!path.startsWith(JOURNAL + '/')) continue;
    const folder = path.slice(0, path.lastIndexOf('/'));
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder)!.push(path);
  }
  for (const row of doc.rows) {
    if (
      !object(row) ||
      typeof row.source !== 'string' ||
      rows.has(row.source) ||
      !files.has(row.source) ||
      !object(row.value) ||
      !Number.isSafeInteger(row.count) ||
      row.count < 1 ||
      !hex(row.initial) ||
      !hex(row.through) ||
      Object.keys(row).length !== 5
    )
      fail();
    const { source } = row;
    if (isProjection(source)) {
      if (hash(files.get(source)!) !== row.initial) fail();
      files.set(source, JSON.stringify(row.value, null, 2));
    } else {
      if (!source.startsWith(SESSIONS + '/') && !source.startsWith(PROJECTS + '/')) fail();
      const names = byFolder.get(machineJournalFolder(source)) ?? [];
      const base = baseline(files, source, undefined, names.sort());
      if (base.initial !== row.initial || files.has(correctionPath(row))) fail();
      // The existing reader can now replay the stable prefix and one
      // synthetic edit. This extra event is never stored a second time.
      files.set(
        correctionPath(row),
        JSON.stringify({
          schemaVersion: 1,
          source,
          id: correctionId(row),
          parents: base.heads,
          before: base.state,
          after: row.value,
        })
      );
    }
    rows.set(source, row);
  }
  if (serialize(rows, doc.receipt) !== raw) fail();
  return { receipt: doc.receipt, rows };
}

export function checkCorrections(before?: Corrections, after?: Corrections): Set<string> {
  const replaced = new Set<string>();
  if (!before) return replaced;
  for (const [source, old] of before.rows) {
    const row = after?.rows.get(source);
    if (
      !row ||
      row.initial !== old.initial ||
      row.count < old.count ||
      (row.count === old.count && JSON.stringify(old) !== JSON.stringify(row))
    )
      throw new PortableError('fork');
    if (!isProjection(source) && row.count > old.count) replaced.add(correctionPath(old));
  }
  return replaced;
}
