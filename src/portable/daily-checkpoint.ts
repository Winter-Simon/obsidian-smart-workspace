import { replayDailyChanges, type DailyChange } from '../data/daily-journal-replay';
import { canonical, validDate } from '../todo/model';
import { DAILY, hash, PortableError } from './shared';

type Day = {
  date: string;
  schemaVersion: number;
  closeSnapshot?: unknown;
  closeCorrections?: { previousSnapshot?: unknown }[];
};
type Row = { date: string; count: number; through: string; state: Day };
type DailyBase = { format: 1; days: Row[]; receipt: string | null };
const changes = DAILY + '/changes/';
export const dailyChange = (path: string) => path.startsWith(changes);
const dayPath = (date: string) => DAILY + '/' + date + '.json';
const rootId = (row: Row) => 'day-' + row.through;
const marker = (row: Row) => changes + row.date + '/' + rootId(row) + '.json';
const hex = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const fail = (): never => {
  throw new PortableError('invalid');
};

function parse(raw: string): DailyBase {
  const base = JSON.parse(raw) as DailyBase;
  if (
    base.format !== 1 ||
    !Array.isArray(base.days) ||
    !base.days.length ||
    (base.receipt !== null && !hex(base.receipt))
  )
    fail();
  let previous = '';
  for (const row of base.days) {
    validDate(row.date);
    if (
      (row.state.closeCorrections !== undefined && !Array.isArray(row.state.closeCorrections)) ||
      row.date <= previous ||
      row.state.date !== row.date ||
      ![1, 2].includes(row.state.schemaVersion) ||
      !Number.isSafeInteger(row.count) ||
      row.count < 1 ||
      !hex(row.through)
    )
      fail();
    previous = row.date;
  }
  return base;
}

// Expose one stable causal root per folded day through the legacy adapter.
// This is an in-memory no-op. It is never written as two copies on disk.
export function restoreDaily(raw: string, files: Map<string, string>) {
  const base = parse(raw);
  for (const row of base.days) {
    const path = dayPath(row.date);
    if (files.has(path) || files.has(marker(row))) fail();
    files.set(path, JSON.stringify(row.state));
    files.set(
      marker(row),
      JSON.stringify({
        schemaVersion: 1,
        id: rootId(row),
        device: 'checkpoint',
        parents: [],
        before: row.state,
        after: row.state,
      })
    );
  }
  return base.receipt;
}

function readChange(path: string, content: string): DailyChange<Day> {
  const change = JSON.parse(content) as DailyChange<Day>;
  const date = change.before?.date;
  validDate(date);
  if (
    change.schemaVersion !== 1 ||
    !change.device ||
    !change.id ||
    !Array.isArray(change.parents) ||
    path !== changes + date + '/' + change.id + '.json' ||
    date !== change.after?.date
  )
    fail();
  return change;
}

// The current day's editable fields may change. A confirmed close and its
// corrections are immutable facts, including a close later superseded by a
// grace correction. Compare values independent of JSON property order.
function requireCloseHistory(before: Day, after: Day) {
  const prior = before.closeCorrections ?? [];
  const next = after.closeCorrections ?? [];
  if (
    !Array.isArray(prior) ||
    !Array.isArray(next) ||
    next.length < prior.length ||
    prior.some((item, i) => canonical(item) !== canonical(next[i]))
  )
    throw new PortableError('fork');
  if (before.closeSnapshot) {
    const original = canonical(before.closeSnapshot);
    if (
      !after.closeSnapshot ||
      (original !== canonical(after.closeSnapshot) &&
        !next.slice(prior.length).some((c) => c?.previousSnapshot && canonical(c.previousSnapshot) === original))
    )
      throw new PortableError('fork');
  }
}

// Folded roots are installed together, never appended as ordinary edits.
// Index once per decoded file map, including a receiver's private clone.
const anchors = new WeakMap<Map<string, string>, Map<string, string>>();
function foldedRoot(files: Map<string, string>, folder: string) {
  let index = anchors.get(files);
  if (!index) {
    index = new Map();
    for (const path of files.keys()) {
      if (!dailyChange(path)) continue;
      const end = path.lastIndexOf('/') + 1;
      const id = path.slice(end, -5);
      if (/^day-[a-f0-9]{64}$/.test(id)) index.set(path.slice(0, end), id);
    }
    anchors.set(files, index);
  }
  return index.get(folder);
}

export function guardDaily(files: Map<string, string>, path: string, content: string) {
  if (!dailyChange(path)) {
    // A second materialized value would shadow the verified state.
    const folder = changes + path.slice(DAILY.length + 1, -5) + '/';
    if (files.has(path) || [...files.keys()].some((key) => key.startsWith(folder)))
      throw new PortableError('changed');
    return;
  }
  const change = readChange(path, content);
  if (/^day-[a-f0-9]{64}$/.test(change.id)) fail();
  requireCloseHistory(change.before, change.after);
  const folder = changes + change.before.date + '/';
  if (
    new Set(change.parents).size !== change.parents.length ||
    change.parents.some((id) => typeof id !== 'string' || !files.has(folder + id + '.json'))
  )
    throw new PortableError('changed');
  const anchor = foldedRoot(files, folder);
  if (anchor && !change.parents.includes(anchor)) throw new PortableError('changed');
  if (anchor && change.resolution)
    requireCloseHistory(JSON.parse(files.get(dayPath(change.before.date))!) as Day, change.after);
}

// Only fold a journal whose complete, ordered replay is unambiguous.
// User-visible historical facts (including close corrections) remain in
// the day itself. Old parent sets are replaced by a chained source digest.
function collectDays(files: ReadonlyMap<string, string>, prior?: string, action?: { path: string; content: string }) {
  const rows = new Map(prior ? parse(prior).days.map((r) => [r.date, r]) : []);
  const journaled = new Set(rows.keys());
  const groups = new Map<string, DailyChange<Day>[]>();
  const sources = new Map<string, string>();
  // A restored checkpoint already supplies every historical day. Its
  // generated marker is needed for replay only if that day has later edits.
  // Process the small suffix instead of decoding both copies of every marker.
  for (const [path, raw] of files) {
    if (!dailyChange(path)) continue;
    const row = rows.get(path.slice(changes.length, changes.length + 10));
    if (!row || path !== marker(row)) sources.set(path, raw);
  }
  if (action) sources.set(action.path, action.content);
  for (const path of [...sources.keys()].sort()) {
    const change = readChange(path, sources.get(path)!);
    const date = change.before.date;
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(change);
  }
  for (const [date, added] of groups) {
    const old = rows.get(date);
    const seed = files.get(dayPath(date));
    const events = old ? [readChange(marker(old), files.get(marker(old))!), ...added] : added;
    const result = replayDailyChanges<Day>(date, seed ? JSON.parse(seed) as Day : null, events);
    if (!result || result.conflicts?.length) throw new PortableError('conflict');
    const through = hash(
      JSON.stringify([
        date,
        old?.through ?? hash(seed ?? ''),
        added.map((e) => hash(sources.get(changes + date + '/' + e.id + '.json')!)),
      ])
    );
    rows.set(date, { date, count: (old?.count ?? 0) + added.length, through, state: result.state });
    journaled.add(date);
  }
  // Dates with no journal also survive the retirement of the old log.
  for (const [path, raw] of files) {
    if (!path.startsWith(DAILY + '/') || dailyChange(path)) continue;
    const date = path.slice(DAILY.length + 1, -5);
    if (rows.has(date)) continue;
    const state = JSON.parse(raw) as Day;
    if (dayPath(state.date) !== path) fail();
    rows.set(date, { date, count: 1, through: hash(raw), state });
  }
  return { rows, journaled };
}

export function foldDaily(
  files: ReadonlyMap<string, string>,
  prior?: string,
  action?: { path: string; content: string }
) {
  const { rows } = collectDays(files, prior, action);
  const receipt = action ? hash(action.path + '\n' + action.content) : null;
  const days = [...rows.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const raw = JSON.stringify({ format: 1, days, receipt }) + '\n';
  parse(raw);
  return raw;
}

export function checkDailyLineage(base: string, previous: string | undefined, files: ReadonlyMap<string, string>) {
  const rows = new Map(parse(base).days.map((row) => [row.date, row]));
  // A first event can replace a bare legacy state without increasing
  // its synthetic count of one. Every journaled date has an exact chain.
  const { rows: expected, journaled } = collectDays(files, previous);
  for (const prior of expected.values()) {
    const row = rows.get(prior.date);
    if (!row || row.count < prior.count) throw new PortableError('fork');
    if (journaled.has(prior.date) && row.count === prior.count) {
      if (prior.through !== row.through || JSON.stringify(prior.state) !== JSON.stringify(row.state))
        throw new PortableError('fork');
    } else requireCloseHistory(prior.state, row.state);
  }
}
