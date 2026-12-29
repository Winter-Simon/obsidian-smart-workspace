import { createHash, randomUUID } from 'node:crypto';
import { canonical } from '../todo/model';
import { todoCommandIdentity } from '../todo/store';

export const PORTABLE_ROOT = '.smart-workspace/portable';
export const TRIAL_ROOT = 'SW-Sync';
// Split on byte boundaries, including for very large legacy snapshots. Decode
// UTF-8 only after reassembly. Each .sws part is raw data, never executable.
export const PART_BYTES = 256 * 1024;
export const partName = (index: number) => 'part-' + String(index + 1).padStart(6, '0') + '.sws';
export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const text = (value: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(value);
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function workspaceId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new PortableError('invalid');
}

export const reasons = {
  standby: [
    '本机已暂停写入，Obsidian 可以继续同步。确认另一端已停止编辑、文件已收齐后，点击“重新检查”继续。',
    'Writes are paused on this computer. Obsidian can keep syncing. When the other device has stopped editing and the transfer is complete, choose Check again.',
  ],
  waiting: [
    '尚未收到 .smart-workspace/portable。请等待完整目录到达。首次使用可新建工作台。',
    'Waiting for .smart-workspace/portable. Wait for the complete folder, or create a new workspace on first use.',
  ],
  missing: ['本机已有确认记录，工作台目录尚未到达。', 'This device has a confirmed workspace. Its folder is missing.'],
  incomplete: [
    '目录未收齐，或文件来自不同版本。请等同步完成后再检查。',
    'The folder is incomplete or contains mixed versions. Wait until transfer finishes.',
  ],
  invalid: [
    '数据或校验记录损坏。请保留原件，核对完整备份。',
    'Invalid data or verification record. Keep both copies and check a complete backup.',
  ],
  locations: [
    '同时发现 SW-Sync 和 .smart-workspace/portable。已暂停写入，请分别备份并核对两个目录，再保留一份完整工作台。',
    'Found both SW-Sync and .smart-workspace/portable. Writes are paused. Back up each folder separately and verify which complete workspace to keep.',
  ],
  conflict: [
    '目录中有冲突副本或额外文件。请先分开保存各个版本。',
    'Extra files or conflict copies detected. Preserve the versions separately.',
  ],
  foreign: [
    '此路径对应另一个工作台。请分开存放两个工作台。',
    'Another workspace belongs at this path. Keep the workspaces separate.',
  ],
  rollback: [
    '收到的版本早于本机已确认的版本。请等待较新的完整副本。',
    'This copy is older than the local verified version. Wait for the newer copy.',
  ],
  fork: [
    '两端历史已分叉。请分别备份并人工核对，不会自动合并。',
    'The histories diverged. Back up both versions for review. Automatic merge is disabled.',
  ],
  changed: [
    '工作台文件已经变化。已暂停写入，请保留草稿，等文件收齐后重新打开。',
    'Workspace files changed. Keep your drafts, wait for the transfer and reopen.',
  ],
  local: [
    '本机确认记录缺失或损坏。请保留目录，核对本机备份。',
    'Local verification data is missing or damaged. Preserve the folder and check the local backup.',
  ],
  legacy: [
    '未能验证旧工作台。请在原电脑、原库核验并升级，再传输完整的 .smart-workspace/portable。',
    'The older workspace cannot be verified. Upgrade at the original location, then transfer .smart-workspace/portable.',
  ],
  busy: [
    '另一个本机写入尚未完成。请保留文件并在写入结束后重试。',
    'A local write is still pending. Keep the files and retry when it finishes.',
  ],
} as const;
export type PortableCode = keyof typeof reasons;
export class PortableError extends Error {
  constructor(
    readonly code: PortableCode,
    cause?: unknown
  ) {
    super(reasons[code][0], { cause });
  }
  describe(english: boolean): string {
    return reasons[this.code][english ? 1 : 0];
  }
}

export type Part = { bytes: number; sha256: string };
export interface Manifest {
  format: 1;
  id: string;
  tip: string;
  parts: Part[];
}
export const describe = (value: Buffer): Part => ({ bytes: value.length, sha256: hash(value) });
export const seal = (manifest: Manifest) => canonical({ ...manifest, checksum: hash(canonical(manifest)) }) + '\n';

export function readManifest(raw: string): Manifest {
  try {
    const { format, id, tip, parts } = JSON.parse(raw);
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
export const JOURNAL = '.smart-workspace/sync/state';
export const SESSIONS = '.smart-workspace/focus/sessions';
export const PROJECTIONS = '.smart-workspace/focus/journal';
export const PROJECTS = '.smart-workspace/projects';
export const PROJECT_TASKS = '.smart-workspace/project-tasks';
export const DAILY = '.smart-workspace/daily';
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

export function replay(manifest: Manifest, parts: readonly Buffer[]): Projection {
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
      const frame = JSON.parse(line);
      if (!Array.isArray(frame) || frame[0] !== state.tip) throw new PortableError('invalid');
      const record = prepareRecord(state, frame[1], retired);
      if (record.line !== line + '\n') throw new PortableError('invalid');
      record.publish();
    }
    if (state.id !== manifest.id || state.tip !== manifest.tip) throw new PortableError('invalid');
    return state;
  } catch (error) {
    if (error instanceof PortableError) throw error;
    throw new PortableError('invalid', error);
  }
}

export function checkLineage(incoming: Projection, prior: Projection): void {
  if (incoming.id !== prior.id) throw new PortableError('foreign');
  if (incoming.tip === prior.tip || incoming.revisions.has(prior.tip)) return;
  throw new PortableError(prior.revisions.has(incoming.tip) ? 'rollback' : 'fork');
}
