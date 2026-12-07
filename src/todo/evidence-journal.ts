import { createHash } from 'node:crypto';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { readEvidenceInParallel } from './evidence-io';

/** Storage, not a second source of truth. FileLog validates these logical
 * addresses and byte strings against generation and independent confirmation. */
export type EvidenceFrame = readonly [string, string, string, string, string, string, string];
export interface EvidenceJournal {
  list(): Promise<string[]>;
  read(files: readonly string[]): Promise<readonly EvidenceFrame[]>;
  publish(frame: EvidenceFrame): Promise<void>;
}
export const JOURNAL_DIRECTORY = 'journal-v1';
const digest = /^[0-9a-f]{64}$/;
const shardName = /^[0-9a-f]\.jsonl$/;
const shard = (eventHash: string) => eventHash[0] + '.jsonl';
function invalid(reason: string): never { throw Error('Invalid Todo evidence journal: ' + reason); }
function frameInShard(value: unknown, file: string): asserts value is EvidenceFrame {
  if (!Array.isArray(value) || value.length !== 7 || !value.every(s => typeof s === 'string') ||
      !value.slice(0, 4).every(s => digest.test(s)) || shard(value[0]) !== file) invalid('record address');
}
export function makeEvidenceFrame(eventId: string, command: string, witness: string, anchor: string): EvidenceFrame {
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  return [hash(eventId), hash(command), hash(witness), hash(anchor), command, witness, anchor];
}
function parse(raw: string, file: string): EvidenceFrame[] {
  if (!raw.endsWith('\n')) invalid('empty or incomplete shard');
  return raw.slice(0,-1).split('\n').map(line => {
    const frame: unknown = JSON.parse(line); frameInShard(frame,file);
    if (line !== JSON.stringify(frame)) invalid('noncanonical record');
    return frame;
  });
}
/** Append never rewrites history. A crash after reserve remains pending; a torn
 * frame is not truncated, adopted, or retried. Old readers cannot open this layout. */
export function openEvidenceJournal(directory: string): EvidenceJournal {
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const parsed = new Map<string,{raw: string; records: EvidenceFrame[]}>();
  async function checkDir() {
    if (await realpath(directory) !== directory || !(await lstat(directory)).isDirectory()) invalid('linked or missing directory');
  }
  async function handleFor(name: string, append: boolean) {
    if (!shardName.test(name)) invalid('unexpected shard name');
    const path = join(directory,name); await checkDir();
    // Never create through an existing link. New shards require exclusive create.
    let fresh = false;
    try { if (!(await lstat(path)).isFile() || await realpath(path) !== path) invalid('linked or non-file shard'); }
    catch (e) { if (!append || (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; fresh = true; }
    const handle = await open(path, fresh ? 'ax+' : append ? 'a+' : 'r');
    try {
      const [opened,entry,actual] = await Promise.all([handle.stat({bigint:true}), lstat(path,{bigint:true}), realpath(path)]);
      if (!entry.isFile() || !opened.isFile() || actual !== path || entry.ino !== opened.ino || entry.dev !== opened.dev || opened.nlink !== 1n) invalid('replaced or linked shard');
      return handle;
    } catch (e) { await handle.close(); throw e; }
  }
  return {
    async list() {
      await checkDir(); const entries = await readdir(directory,{withFileTypes:true});
      if (entries.some(e => !e.isFile() || !shardName.test(e.name))) invalid('unexpected member');
      return entries.map(e=>e.name).sort();
    },
    async read(files) {
      const chunks = await readEvidenceInParallel(files, async file => {
        const handle = await handleFor(file,false); let raw: string;
        try { raw = utf8.decode(await handle.readFile()); } finally { await handle.close(); }
        const old = parsed.get(file); if (old?.raw === raw) return old.records;
        const records = parse(raw,file); parsed.set(file,{raw,records}); return records;
      });
      const seen = new Set<string>(), all = chunks.flat();
      for (const row of all) { if (seen.has(row[0])) invalid('duplicate event address'); seen.add(row[0]); }
      return all;
    },
    async publish(frame) {
      const name = shard(frame[0]); frameInShard(frame,name);
      const buf = Buffer.from(JSON.stringify(frame)+'\n'); const h = await handleFor(name,true);
      try {
        const at = (await h.stat()).size; await h.writeFile(buf); await h.sync();
        const copy = Buffer.allocUnsafe(buf.length); let offset = 0;
        while (offset < copy.length) { const {bytesRead} = await h.read(copy,offset,copy.length-offset,at+offset); if (!bytesRead) invalid('short read-back'); offset+=bytesRead; }
        if ((await h.stat()).size !== at+buf.length || !copy.equals(buf)) invalid('append read-back differs');
      } finally { await h.close(); }
    },
  };
}
