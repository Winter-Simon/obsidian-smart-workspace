import { createHash } from 'node:crypto';
import { addDateOnlyDays, todayDateOnly } from '../utils/date';
import { todoCompletion } from './completion-date';
import type { RemovedChildEvidence } from './domain';
import { validDate, type Todo } from './model';
import type { TimeBlock } from './time-block';
import type { TodoState } from './transactions';

/** Each archive is one ordinary JSON document. A newline delimits a complete
 * root (including its children), so readers can locate a row by UTF-8 offset.
 * Position restores insertion order independently of sort or file order. */
export type TodoHistory = ReadonlyMap<string, Buffer>;
export type TodoSnapshot = { raw: string; history: TodoHistory; delta?: string };
export type HistoryRecord = {
  position: number;
  day: string;
  todo: Todo;
  revision: string[];
  birth?: Todo;
  block?: TimeBlock;
  removed?: RemovedChildEvidence[];
};
export const RECENT_DAYS = 14;
export const YEAR_BYTES = 8 * 1024 * 1024;
const file = /^history\/todos-(\d{4})(?:-(Q[1-4]|0[1-9]|1[012]))?\.json$/;
export const isTodoArchive = (name: string) => file.test(name);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const check = (ok: unknown) => {
  if (!ok) throw Error('Invalid Todo archive');
};
const quarter = (month: string) => 'Q' + Math.ceil(Number(month) / 3);
const months = (day: string) => day.slice(5, 7);
const archiveName = (year: string, section?: string) =>
  'history/todos-' + year + (section ? '-' + section : '') + '.json';
export type HistoryList = [string, string][];
export function historyList(pages: TodoHistory): HistoryList {
  return [...pages]
    .map(([path, bytes]): [string, string] => [path, hash(bytes)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

// The small local hint stores byte locations and dates only. It cannot stand
// in for the data: first reads always validate the full page, and a warm read
// may only use offsets against the exact bytes of a previous local receipt.
type Hint = [start: number, end: number, detail: number, id: string, planned: string | null, completed: string];
type Index = { format: 1; id: string; pages: [string, string, Hint[]][] };
type Page = { digest: string; path: string; records: HistoryRecord[]; hints: Hint[] };
const decoded = new WeakMap<Buffer, Page>();
const origin = new WeakMap<Todo, HistoryRecord>();
const locations = new WeakMap<HistoryRecord, { bytes: Buffer; span: Hint }>();
const deferred = new WeakSet<Todo>();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const header = '{"format":1,"records":[\n';
const footer = '\n]}\n';
const detailMark = Buffer.from(',"description":');
const undoMark = Buffer.from(',"completionUndo":');

function lineFor(row: HistoryRecord) {
  const known = locations.get(row);
  if (known) return known.bytes.toString('utf8', known.span[0], known.span[1]);
  const { position, day, todo, revision, birth, block, removed } = row;
  const { description, completionUndo, ...summary } = todo;
  // A single ordinary, complete Todo. Keep the two potentially large fields
  // last so a local reader can skip their bytes without duplicating the body.
  return JSON.stringify({
    position,
    day,
    revision,
    birth,
    block,
    removed,
    todo: { ...summary, description, completionUndo },
  });
}

function validateRows(path: string, records: HistoryRecord[]) {
  const match = file.exec(path);
  if (!match || !records.length) throw Error('Unknown Todo archive');
  let previous = -1;
  for (const row of records) {
    const { position, day, todo, revision, birth, block, removed } = row;
    validDate(day);
    const month = months(day);
    check(
      Number.isSafeInteger(position) &&
        position > previous &&
        day.startsWith(match[1] + '-') &&
        (!match[2] || match[2] === month || match[2] === quarter(month))
    );
    const completion = todoCompletion(todo);
    // The year is the writer's local completion year. A different receiving
    // time zone may show the date on a neighbouring day, never move the file.
    check(
      completion &&
        !todo.occurrence?.skippedAt &&
        Math.abs(completion.at - Date.parse(day + 'T12:00:00Z')) <= 26 * 3600000
    );
    check(Array.isArray(revision) && revision.length);
    check(birth === undefined || birth.todoId === todo.todoId);
    check(block === undefined || block.todoId === todo.todoId);
    check(removed === undefined || (removed.length && removed.every(item => item.rootId === todo.todoId)));
    previous = position;
  }
}

function remember(bytes: Buffer, page: Page) {
  page.records.forEach((row, i) => {
    origin.set(row.todo, row);
    locations.set(row, { bytes, span: page.hints[i] });
  });
  decoded.set(bytes, page);
  return page.records;
}
export function readHistory(path: string, bytes: Buffer): HistoryRecord[] {
  const digest = hash(bytes);
  const prior = decoded.get(bytes);
  if (prior?.path === path && prior.digest === digest) return prior.records;
  const text = decoder.decode(bytes);
  const page = JSON.parse(text) as { format: number; records: HistoryRecord[] };
  check(page.format === 1 && Array.isArray(page.records) && page.records.length);
  const records: HistoryRecord[] = page.records;
  validateRows(path, records);
  const hints: Hint[] = [];
  let start = header.length;
  const lines = records.map(row => {
    const line = lineFor(row),
      end = start + Buffer.byteLength(line);
    // The last occurrence outside completionUndo is always the top-level
    // description. Escaped quotations in titles and body are not separators.
    const detail = bytes.lastIndexOf(detailMark, end - 1);
    check(detail > start && detail < end);
    hints.push([start, end, detail, row.todo.todoId, row.todo.scheduledDate, row.day]);
    start = end + 2;
    return line;
  });
  check(header + lines.join(',\n') + footer === text);
  return remember(bytes, { digest, path, records, hints });
}

export function archiveIndex(id: string, history: TodoHistory) {
  const pages: Index['pages'] = [];
  for (const [path, bytes] of history) {
    const page = decoded.get(bytes);
    if (!page || page.path !== path) return;
    pages.push([path, page.digest, page.hints]);
  }
  const data: Index = { format: 1, id, pages };
  const body = JSON.stringify(data);
  return body.slice(0, -1) + ',"checksum":"' + hash(Buffer.from(body)) + '"}\n';
}

// The bytes have already passed both the shared manifest and local receipt.
// Dates and ids always come from the verified JSON, never from an offset table.
function restoreHints(path: string, bytes: Buffer, digest: string, hints: Hint[]) {
  const records: HistoryRecord[] = [];
  let start = header.length;
  check(bytes.toString('utf8', 0, start) === header);
  for (const span of hints) {
    const [from, end, detail, id, planned, day] = span;
    check(
      span.length === 6 &&
        from === start &&
        Number.isSafeInteger(detail) &&
        detail > from &&
        Number.isSafeInteger(end) &&
        end > detail &&
        end <= bytes.length - footer.length &&
        bytes.indexOf(10, from) === (end === bytes.length - footer.length ? end : end + 1) &&
        bytes.subarray(detail, detail + detailMark.length).equals(detailMark) &&
        bytes.lastIndexOf(detailMark, end - 1) === detail &&
        bytes.toString('utf8', end - 2, end) === '}}'
    );
    const row = JSON.parse(bytes.toString('utf8', from, detail) + '}}') as HistoryRecord;
    const { todo } = row;
    check(
      todo.todoId === id &&
        todo.scheduledDate === planned &&
        row.day === day &&
        !('description' in todo) &&
        !('completionUndo' in todo)
    );
    const tail = bytes.subarray(detail + 1, end - 2);
    type Detail = Pick<Todo, 'description' | 'completionUndo'>;
    let fields: Detail | undefined;
    const read = () => (fields ??= JSON.parse('{' + decoder.decode(tail) + '}') as Detail);
    Object.defineProperty(todo, 'description', { enumerable: true, get: () => read().description });
    if (tail.includes(undoMark))
      Object.defineProperty(todo, 'completionUndo', { enumerable: true, get: () => read().completionUndo });
    deferred.add(todo);
    records.push(row);
    start = end + 2;
  }
  check(start - 2 === bytes.length - footer.length && bytes.toString('utf8', start - 2) === footer);
  validateRows(path, records);
  remember(bytes, { path, digest, records, hints });
}
export function useArchiveIndex(id: string, history: TodoHistory, checked: TodoHistory, raw: string) {
  try {
    const { checksum, ...data } = JSON.parse(raw) as Index & { checksum: string };
    if (
      data.format !== 1 ||
      data.id !== id ||
      !Array.isArray(data.pages) ||
      checksum !== hash(Buffer.from(JSON.stringify(data)))
    )
      return;
    for (const [path, digest, hints] of data.pages) {
      const bytes = history.get(path);
      if (!bytes || decoded.has(bytes) || !checked.get(path)?.equals(bytes) || digest !== hash(bytes)) continue;
      restoreHints(path, bytes, digest, hints);
    }
  } catch {
    /* Ignore a torn or stale hint and rebuild from the verified page. */
  }
}
export const isIndexedTodo = (todo: Todo) => deferred.has(todo);
export function mayHaveNoteLinks(todo: Todo): boolean {
  const row = origin.get(todo);
  const known = row && locations.get(row);
  if (!known) return todo.description.includes('[[');
  return known.bytes.subarray(known.span[2], known.span[1]).includes('[[');
}

export function hasArchiveChanges(before: TodoState | undefined, after: TodoState, today: string): boolean {
  const cutoff = archiveCutoff(today);
  for (const [id, todo] of after.todos) {
    if (origin.has(todo)) continue;
    const original = before?.todos.get(id);
    if ((original && origin.has(original)) || archiveDay(todo, cutoff)) return true;
  }
  return false;
}

export function archiveDay(todo: Todo, cutoff: string): string | undefined {
  if (!todo.completed || todo.deleted || todo.occurrence?.skippedAt) return;
  const known = origin.get(todo);
  if (known) return known.day;
  const day = todoCompletion(todo)?.date;
  return day && day < cutoff ? day : undefined;
}
export function archiveCutoff(today = todayDateOnly()): string {
  validDate(today);
  const cutoff = addDateOnlyDays(today, -RECENT_DAYS);
  if (!cutoff) throw Error('Invalid archive date');
  return cutoff;
}

function collectBy<T>(values: Iterable<T>, key: (item: T) => string) {
  const result = new Map<string, T[]>();
  for (const item of values) {
    const k = key(item);
    const rows = result.get(k);
    if (rows) rows.push(item);
    else result.set(k, [item]);
  }
  return result;
}

/** Unchanged years survive a cut byte for byte. Split only when measured
 * bytes require it. Never rejoin a split year just because one item moved. */
function writePages(rows: HistoryRecord[], previous: TodoHistory, limit: number) {
  const pages = new Map<string, Buffer>();
  const previousNames = [...previous.keys()];
  function write(year: string, group: HistoryRecord[], section?: string) {
    const path = archiveName(year, section);
    const old = previous.get(path);
    const known = old && decoded.get(old);
    if (
      old &&
      known?.path === path &&
      known.records.length === group.length &&
      group.every((record, i) => record === known.records[i])
    ) {
      pages.set(path, old);
      return;
    }
    const split = !section
      ? previousNames.some(name => name.startsWith('history/todos-' + year + '-'))
      : section.startsWith('Q') &&
        previousNames.some(name => {
          const parts = file.exec(name);
          return parts?.[1] === year && !!parts[2] && quarter(parts[2]) === section;
        });
    const bytes = split ? undefined : Buffer.from(header + group.map(lineFor).join(',\n') + footer);
    if (!bytes || (bytes.length > limit && group.length > 1 && (!section || section.startsWith('Q')))) {
      for (const [key, records] of collectBy(group, r => (section ? months(r.day) : quarter(months(r.day)))))
        write(year, records, key);
      return;
    }
    pages.set(path, old?.equals(bytes) ? old : bytes);
  }
  for (const [year, group] of collectBy(rows, r => r.day.slice(0, 4))) write(year, group);
  return pages;
}

export function partitionTodos(t: TodoState, previous: TodoHistory, today: string, limit = YEAR_BYTES) {
  const cutoff = archiveCutoff(today);
  const removedByRoot = collectBy(t.deletedChildren.values(), item => item.rootId);
  const archived = new Set<string>();
  const active: [number, Todo][] = [];
  const records: HistoryRecord[] = [];
  let position = 0;
  for (const [id, todo] of t.todos) {
    const day = archiveDay(todo, cutoff);
    if (day) {
      const revision = t.heads.get('todo:' + id)!;
      const birth = t.births.get(id),
        block = t.timeBlocks.get(id),
        removed = removedByRoot.get(id);
      const known = origin.get(todo);
      const same =
        known &&
        known.position === position &&
        known.revision === revision &&
        known.birth === birth &&
        known.block === block &&
        known.removed?.length === removed?.length &&
        !removed?.some((item, i) => known.removed![i] !== item);
      records.push(same ? known : { position, day, todo, revision, birth, block, removed });
      archived.add(id);
    } else active.push([position, todo]);
    position++;
  }
  return { active, archived, history: writePages(records, previous, limit) };
}
