import { PortableError, text } from './format';

/** A target for an active journal or the live portion of a snapshot. An
 * individual business record is never cut at a byte boundary. */
export const JOURNAL_BYTES = 128 * 1024;
const PAGE_TARGET = JOURNAL_BYTES / 2;
const collections = new Map([
  ['habits.json', 'records'],
  ['writing.json', 'files'],
]);
const page = /^history\/(habits|writing)-([1-9]\d{0,14})\.json$/;
export const isSnapshotPage = (name: string) => page.test(name);
type Row = Record<string, unknown>;

export function snapshotPages(descriptors: readonly { path: string }[], parts: readonly Buffer[]) {
  const result = new Map<string, Buffer[]>();
  for (let i = 0; i < descriptors.length; i++) {
    const match = page.exec(descriptors[i].path);
    if (!match) continue;
    const name = match[1] + '.json';
    if (!result.has(name)) {
      if (!descriptors.some((d) => d.path === name)) throw new PortableError('invalid');
      result.set(name, []);
    }
    const pages = result.get(name)!;
    if (Number(match[2]) !== pages.length + 1) throw new PortableError('invalid');
    pages.push(parts[i]);
  }
  return result;
}

function rows(bytes: Buffer): Row[] {
  const list = JSON.parse(text(bytes)) as Row[];
  if (!Array.isArray(list)) throw new PortableError('invalid');
  return list;
}

export function restoreDocument(name: string, bytes: Buffer, pages?: readonly Buffer[]): string {
  const raw = text(bytes);
  if (!pages?.length) return raw;
  const field = collections.get(name)!;
  const value = JSON.parse(raw) as Record<string, Row[]>;
  if (!Array.isArray(value?.[field])) throw new PortableError('invalid');
  const earlier = pages.flatMap(rows);
  if (!earlier.length) return raw;
  value[field] = earlier.concat(value[field]);
  return JSON.stringify(value);
}

// Counts and check-ins are editable snapshots. Their earlier pages contain
// plain JSON arrays, not a stream of copies of every preceding snapshot.
// Reuse row boundaries: correcting an earlier entry must not shift the rest.
// The writing store renames entries in place. Check-ins can also be removed.
export function writeDocument(
  name: string,
  raw: string,
  previous: readonly Buffer[],
  write: (path: string, data: Buffer) => void
) {
  const field = collections.get(name);
  const bytes = Buffer.from(raw);
  if (!field || (!previous.length && bytes.length <= JOURNAL_BYTES)) {
    write(name, bytes);
    return;
  }
  const value = JSON.parse(raw) as Record<string, Row[]>;
  const items: Row[] = value[field];
  if (!Array.isArray(items)) throw new PortableError('invalid');
  const path = (i: number) => 'history/' + name.slice(0, -5) + '-' + (i + 1) + '.json';
  if (JSON.stringify(value) !== raw) {
    // Preserve nonstandard legacy spelling exactly for compare-and-swap.
    previous.forEach((_, i) => write(path(i), Buffer.from('[]\n')));
    write(name, bytes);
    return;
  }
  const identity = (row: Row) => JSON.stringify([row.habitId, row.date]);
  const live = field === 'records' && previous.length ? new Set(items.map(identity)) : undefined;
  let offset = 0;
  const pages: Buffer[] = [];
  let oversized = false;
  for (let i = 0; i < previous.length; i++) {
    const before = rows(previous[i]);
    const count = live ? before.reduce((n, row) => n + Number(live.has(identity(row))), 0) : before.length;
    const chunk = items.slice(offset, offset + count);
    const page = Buffer.from(JSON.stringify(chunk) + '\n');
    pages.push(page);
    if (page.length > JOURNAL_BYTES && chunk.length > 1) oversized = true;
    offset += chunk.length;
  }
  // Grow only when a document exceeds the target. Keep the active suffix
  // in the normal business file so new rows usually touch just one file.
  value[field] = items.slice(offset);
  let active = offset ? Buffer.from(JSON.stringify(value)) : bytes;
  // Deleting and then restoring rows must not strand a new set of empty
  // files on every cycle. Keep stable boundaries for ordinary edits, but
  // reuse sparse slots before allocating new ones. Never remove a shared
  // name or publish two replacements for the same page in one transaction.
  if (
    oversized ||
    (active.length > JOURNAL_BYTES && offset + 1 < items.length && pages.some((page) => page.length < PAGE_TARGET / 2))
  ) {
    pages.length = 0;
    offset = 0;
    active = bytes;
  }
  if (active.length > JOURNAL_BYTES && offset + 1 < items.length) {
    let remaining = active.length;
    while (remaining > JOURNAL_BYTES && offset + 1 < items.length) {
      const start = offset;
      let used = 0;
      while (offset + 1 < items.length) {
        const cost = Buffer.byteLength(JSON.stringify(items[offset])) + 1;
        if (used && used + cost > PAGE_TARGET) break;
        offset++;
        used += cost;
      }
      pages.push(Buffer.from(JSON.stringify(items.slice(start, offset)) + '\n'));
      remaining -= used;
    }
    value[field] = items.slice(offset);
    active = Buffer.from(JSON.stringify(value));
  }
  for (let i = 0; i < Math.max(pages.length, previous.length); i++) write(path(i), pages[i] ?? Buffer.from('[]\n'));
  write(name, active);
}
