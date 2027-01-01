import { replayDailyChanges, type DailyChange } from '../../data/daily-journal-replay';
import { replayMachineChanges, machineJournalFolder, type MachineChange } from '../../data/machine-journal-replay';
import { mergeDailyValue } from '../../data/daily-sidecar-merge';
import { canonical } from '../../todo/model';
import { DAILY, JOURNAL, immutableBusinessFile } from '../format';
import { validateBusinessEntry } from '../adapter';
import { digest, requireValid, type Entry, type Conflict } from './protocol';
import type { Decisions } from './decisions';
import type { FileEdit } from './files';

type Document = Record<string, unknown>;
type Day = Document & { date: string };
type Edit = { row: Entry; before: unknown; after: unknown };
const equal = (a: unknown, b: unknown) =>
  a === b || (a !== undefined && b !== undefined && canonical(a) === canonical(b));
const plain = (v: unknown): v is Document => !!v && typeof v === 'object' && !Array.isArray(v);
const changes = DAILY + '/changes/';
export const journalPath = (p: string) => p.startsWith(changes) || p.startsWith(JOURNAL + '/');

// Validate references on the original branch before folding its records.
// A later correction must not conceal a broken source or a missing parent.
export function validateOrigin(path: string, after: string, files: Map<string, string>) {
  requireValid(!immutableBusinessFile(path) || !files.has(path));
  validateBusinessEntry(path, after, files);
  if (!journalPath(path)) return;
  const change = JSON.parse(after);
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  const names = [...files.keys()].filter((k) => k.startsWith(folder));
  names.push(path);
  const all = names.sort().map((k) => (k === path ? change : JSON.parse(files.get(k)!)));
  const source = where(path, change),
    raw = files.get(source);
  if (path.startsWith(changes)) replayDailyChanges(change.before.date, raw ? JSON.parse(raw) : null, all);
  else replayMachineChanges(source, JSON.parse(raw!), all);
}
const where = (p: string, change: DailyChange<Day> | MachineChange<Document>) =>
  p.startsWith(changes) ? DAILY + '/' + change.before.date + '.json' : (change as MachineChange<Document>).source;
const label = (value: unknown) =>
  value === undefined ? '移除 / Remove' : typeof value === 'string' ? value : canonical(value);
const key = (source: string, path: string[]) => 'journal/' + canonical([source, ...path]);
const valueAt = (data: unknown, parts: string[]) =>
  parts.reduce<unknown>((v, k) => (plain(v) ? v[k] : undefined), data);

export function checkJournalEdit(path: string, after: string, issues: Conflict[]) {
  if (!journalPath(path)) return;
  const edit = JSON.parse(after),
    source = where(path, edit);
  for (const issue of issues) {
    if (issue.scope.startsWith('journal/')) {
      const [s, ...field] = JSON.parse(issue.scope.slice('journal/'.length));
      if (s === source) requireValid(equal(valueAt(edit.before, field), valueAt(edit.after, field)), 'review');
    }
    if (issue.scope.startsWith('focus/') && issue.subjects.includes(source))
      requireValid(
        equal(edit.before.session?.segments, edit.after.session?.segments) &&
          equal(edit.before.session?.startedAt, edit.after.session?.startedAt) &&
          equal(edit.before.session?.endedAt, edit.after.session?.endedAt),
        'review'
      );
  }
}

// A form carries complete before/after documents. Extract just the fields the
// user changed. Keep a close snapshot whole, including the numbers it cited.
function project(source: string, base: unknown, edits: Edit[], path: string[], votes: Decisions): unknown {
  const changed = edits.filter((e) => !equal(e.before, e.after));
  if (!changed.length) return base;
  const part = path.at(-1);
  if (part !== 'closeSnapshot' && plain(base) && changed.every((e) => plain(e.before) && plain(e.after))) {
    const result: Document = Object.create(null);
    const keys = new Set([
      ...Object.keys(base),
      ...changed.flatMap((e) => [...Object.keys(e.before as Document), ...Object.keys(e.after as Document)]),
    ]);
    for (const k of keys) {
      const field = project(
        source,
        base[k],
        changed.map(({ row, before, after }) => ({
          row,
          before: (before as Document)[k],
          after: (after as Document)[k],
        })),
        [...path, k],
        votes
      );
      if (field !== undefined) result[k] = field;
    }
    return { ...result };
  }
  if (part === 'updatedAt' && changed.every((e) => typeof e.after === 'string'))
    return changed
      .map((e) => e.after as string)
      .sort()
      .at(-1);
  if (Array.isArray(base) && changed.every((e) => Array.isArray(e.before) && Array.isArray(e.after))) {
    // Independent keyed additions use the original application's array rules.
    // Ambiguous corrections stay whole and require explicit confirmation.
    try {
      return changed.reduce<unknown>((v, e) => mergeDailyValue(e.before, v, e.after, path.join('/')), base);
    } catch {
      /* handled as alternatives below */
    }
  }
  const title =
    source
      .split('/')
      .at(-1)!
      .replace(/\.json$/, '') +
    ' · ' +
    (part === 'closeSnapshot' ? '日结 / Daily close' : (part ?? 'Record'));
  const facts = changed.map(({ row, after }) => ({ row, value: after, label: label(after) }));
  const answer = votes.resolve(key(source, path), title, facts, [source], (v) => (v === undefined ? [] : [v]));
  return answer.selected ? answer.selected.value : base;
}

// This is a virtual checkpoint for the legacy journal readers, never written
// as a user edit. Immutable originals, causal parents and decisions stay in
// the device ledger. A subsequent edit can safely reference the new root.
export function projectJournals(
  root: Map<string, string>,
  files: Map<string, string>,
  docs: FileEdit[],
  votes: Decisions
) {
  const groups = new Map<string, Edit[]>();
  for (const d of docs) {
    if (!journalPath(d.path)) continue;
    const event = JSON.parse(d.after),
      source = where(d.path, event),
      group = groups.get(source) ?? [];
    group.push({ row: d.row, before: event.before, after: event.after });
    groups.set(source, group);
  }
  for (const [source, edits] of groups) {
    const daily = source.startsWith(DAILY + '/');
    const date = source.slice(DAILY.length + 1, -5);
    const folder = (daily ? changes + date : machineJournalFolder(source)) + '/';
    const originals = [...root.keys()]
      .filter((p) => p.startsWith(folder))
      .sort()
      .map((p) => JSON.parse(root.get(p)!));
    const first = files.get(source);
    const start = daily
      ? (replayDailyChanges<Day>(date, first ? JSON.parse(first) : null, originals)?.state ?? edits[0].before)
      : replayMachineChanges(source, JSON.parse(first!), originals).state;
    const state = project(source, start, edits, [], votes);
    requireValid(plain(state));
    for (const name of files.keys()) if (name.startsWith(folder)) files.delete(name);
    files.set(source, JSON.stringify(state));
    if (daily) {
      const id = 'day-' + digest([source, state, edits.map((e) => e.row.digest)]);
      files.set(
        folder + id + '.json',
        JSON.stringify({ schemaVersion: 1, id, device: 'checkpoint', parents: [], before: state, after: state })
      );
    }
  }
}
