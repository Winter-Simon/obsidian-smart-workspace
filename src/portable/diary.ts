import type { DataAdapter } from 'obsidian';
import { readObsidianDiaryConfig } from '../settings/obsidian-diary-folder';
import { change, hash, PortableError } from './format';

export function relativePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    !/[\\:\0]/.test(path) &&
    path.split('/').every((segment) => !!segment && segment !== '..' && segment !== '.')
  );
}

/** Only the fields needed to find notes and templates. Never transfer the
 * rest of Obsidian's daily-notes configuration, or modify its local file. */
export async function diaryFallback(adapter: DataAdapter, configDir: string): Promise<string | undefined> {
  const config = await readObsidianDiaryConfig(adapter, configDir);
  if (config.folder === undefined) return;
  const encoded = JSON.stringify(config);
  validateDiaryFallback(encoded);
  return encoded;
}

export function validateDiaryFallback(raw: string): void {
  const value = JSON.parse(raw) as Record<string, unknown>;
  if (
    !value ||
    Object.keys(value).some((key) => !['folder', 'format', 'template'].includes(key)) ||
    (value.folder !== '' && !relativePath(value.folder)) ||
    (value.template !== undefined && !relativePath(value.template)) ||
    (value.format !== undefined && typeof value.format !== 'string')
  )
    throw new PortableError('invalid');
}

interface Delta {
  oldHash: string;
  newHash: string;
  left: number;
  right: number;
  removed: string;
  added: string;
  create?: boolean;
}

type BodyEdit = { before: string; after: string; create?: boolean };
type JournalTarget<T> = {
  filePath: string;
  writtenAt: number;
  renderedLine: string;
  removed?: boolean;
  pending?: T;
  removal?: T;
};
type JournalRecord<T> = { schemaVersion: number; start?: JournalTarget<T>; end?: JournalTarget<T> };
const editKeys = ['pending', 'removal'] as const;

function compact(value: BodyEdit): Delta {
  const { before, after, create } = value;
  if (typeof before !== 'string' || typeof after !== 'string') throw new PortableError('invalid');
  const [, , , left, right, added] = change('', before, after);
  return {
    oldHash: hash(before),
    newHash: hash(after),
    left,
    right,
    removed: before.slice(left, before.length - right),
    added,
    ...(create === undefined ? {} : { create }),
  };
}

function valid(delta: Delta): void {
  if (
    !delta ||
    typeof delta.oldHash !== 'string' ||
    typeof delta.newHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(delta.oldHash) ||
    !/^[a-f0-9]{64}$/.test(delta.newHash) ||
    !Number.isSafeInteger(delta.left) ||
    delta.left < 0 ||
    !Number.isSafeInteger(delta.right) ||
    delta.right < 0 ||
    typeof delta.removed !== 'string' ||
    typeof delta.added !== 'string' ||
    (delta.create !== undefined && typeof delta.create !== 'boolean')
  )
    throw new PortableError('invalid');
}

// The original Focus writer uses full before/after bodies for compare-and-write.
// Keep only the exact edit and both fingerprints in the transferable log.
export function encodeProjection(raw: string): string {
  const data = JSON.parse(raw) as JournalRecord<BodyEdit>;
  for (const entry of [data.start, data.end])
    if (entry) {
      const target: JournalTarget<BodyEdit | Delta> = entry;
      for (const field of editKeys) if (entry[field]) target[field] = compact(entry[field]);
    }
  const result = JSON.stringify(data, null, 2);
  validateProjectionRecord(result);
  return result;
}

export function validateProjectionRecord(raw: string): JournalRecord<Delta> {
  const data = JSON.parse(raw) as JournalRecord<Delta>;
  if (data?.schemaVersion !== 1) throw new PortableError('invalid');
  for (const entry of [data.start, data.end])
    if (entry) {
      if (
        !relativePath(entry.filePath) ||
        !/\.md$/i.test(entry.filePath) ||
        entry.filePath.split('/').some((part: string) => part.startsWith('.')) ||
        typeof entry.renderedLine !== 'string' ||
        !Number.isFinite(entry.writtenAt)
      )
        throw new PortableError('invalid');
      for (const key of editKeys) if (entry[key] !== undefined) valid(entry[key]);
    }
  return data;
}

export async function decodeProjection(raw: string, host: DataAdapter): Promise<string> {
  const data = validateProjectionRecord(raw);
  for (const entry of [data.start, data.end])
    if (entry) {
      const target: JournalTarget<Delta | BodyEdit> = entry;
      for (const field of editKeys) {
        const delta = entry[field];
        if (!delta) continue;
        const { left, right, removed, added, create } = delta;
        const exists = await host.exists(entry.filePath);
        if (!exists && !create) throw new PortableError('incomplete');
        const current = exists ? await host.read(entry.filePath) : '';
        const prefix = current.slice(0, left),
          suffix = current.slice(current.length - right);
        const before = prefix + removed + suffix,
          after = prefix + added + suffix;
        if (
          left + right > current.length ||
          (current !== before && current !== after) ||
          hash(before) !== delta.oldHash ||
          hash(after) !== delta.newHash
        )
          throw new PortableError('conflict');
        target[field] = { before, after, ...(create === undefined ? {} : { create }) };
      }
    }
  return JSON.stringify(data, null, 2);
}
