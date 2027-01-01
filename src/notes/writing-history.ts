import { parseDateOnly } from '../utils/date';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function writingLength(text: string): number {
  if (!text) return 0;
  // Ordinary CJK and ASCII input avoids building grapheme iterators per key.
  if (/^[\t\n\r -~\u3400-\u9fff]*$/.test(text)) return text.replace(/\s/g, '').length;
  let count = 0;
  for (const { segment } of segmenter.segment(text)) if (/\S/.test(segment)) count++;
  return count;
}

/** Match browser input evidence with editor transactions. The two signals
 * can arrive in either order at the end of an IME composition. No text is kept. */
export class WritingBuffer {
  private typed = 0;
  private composition?: { observed: boolean; changed: boolean };

  cancel() { this.composition = undefined; this.typed = 0; }
  type(count: number) { this.typed += count; }
  begin() { this.typed = 0; this.composition = { observed: false, changed: false }; }
  candidate(count: number) {
    if (this.composition && count) this.composition.observed = true;
  }
  end(count: number): number {
    const composition = this.composition;
    this.composition = undefined;
    if (!composition?.observed || !count) return 0;
    if (composition.changed) return count;
    this.typed = count;
    return 0;
  }
  change(event: string): number {
    if (event !== 'input.type' && !event.startsWith('input.type.compose')) {
      this.cancel();
      return 0;
    }
    if (this.composition) {
      this.composition.changed = true;
      return 0;
    }
    const count = this.typed;
    this.typed = 0;
    return count;
  }
}

type Counts = [direct: number, paste: number];
type FileTotals = { path: string; removed: boolean; days: Record<string, Counts> };
export type WritingHistory = { version: 1; from: string; files: FileTotals[] };
export type WritingDocument = Pick<FileTotals, 'path' | 'removed'> & { count: number };
export interface WritingPort {
  read(): WritingHistory | undefined;
  includePaste(): boolean;
  subscribe(listener: () => void): () => void;
  open(path: string): void;
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && /\.md$/i.test(value) && !/[\\:\0]/.test(value)
    && value.split('/').every(part => part && part !== '..' && part !== '.');
}
export function decodeWritingHistory(raw: string): WritingHistory {
  const data: unknown = JSON.parse(raw);
  const invalid = () => Error('Invalid note input history');
  if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 1 ||
    !('from' in data) || typeof data.from !== 'string' || !parseDateOnly(data.from) ||
    !('files' in data) || !Array.isArray(data.files)) throw invalid();
  const files: FileTotals[] = [];
  const live = new Set<string>();
  for (const item of data.files as unknown[]) {
    if (!item || typeof item !== 'object' || !('path' in item) || !validPath(item.path) ||
      !('removed' in item) || typeof item.removed !== 'boolean' ||
      !('days' in item) || !item.days || typeof item.days !== 'object' || Array.isArray(item.days)) throw invalid();
    if (!item.removed) {
      if (live.has(item.path)) throw invalid();
      live.add(item.path);
    }
    const days: FileTotals['days'] = {};
    for (const [date, counts] of Object.entries(item.days) as [string, unknown][]) {
      if (!parseDateOnly(date) || date < data.from || !Array.isArray(counts) || counts.length !== 2 ||
        !counts.every((n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) throw invalid();
      days[date] = counts as Counts;
    }
    files.push({ path: item.path, removed: item.removed, days });
  }
  return { version: 1, from: data.from, files };
}

interface WritingPersistence {
  readonly asyncMode?: boolean;
  loadOrCreate(initial: string): Promise<string>;
  write(next: string): Promise<void>;
  /** Optional private, durable count buffer for an established workspace. */
  stage?(next: string): void;
  writeOnPageHide(next: string): void;
}

/** Separate from preferences and UI telemetry. Only committed per-file counts
 * are buffered. An external restore or an unknown format must never be overwritten. */
export class WritingStore {
  private readonly live = new Map<string, FileTotals>();
  private readonly listeners = new Set<() => void>();
  private timer?: number;
  private idle?: number;
  private deadline?: number;
  private lastDay?: string;
  private batches = 0;
  private chain = Promise.resolve();
  private dirty = false;
  private saving = false;
  get isSaving(): boolean { return this.saving; }
  get hasPendingSave(): boolean { return this.dirty || this.saving; }
  get pendingCounts(): string | undefined { return this.dirty ? JSON.stringify(this.history) : undefined; }
  private closed = false;
  private warned = false;

  private constructor(
    private file: WritingPersistence, readonly history: WritingHistory,
    private warn: () => void, private clock: Window,
  ) {
    for (const file of history.files) if (!file.removed) this.live.set(file.path, file);
  }

  receive(raw: string | undefined, preserved?: string): void {
    if (this.closed || this.saving || this.pendingCounts !== preserved) throw Error('Writing history is busy');
    if (!raw && !preserved) return;
    const next = raw ? decodeWritingHistory(raw) : { version: 1 as const, from: this.history.from, files: [] };
    this.cancelTimers();
    this.dirty = false;
    this.warned = false;
    this.live.clear();
    Object.assign(this.history,next);
    for (const file of next.files) if (!file.removed) this.live.set(file.path,file);
    this.notify();
  }

  static async open(file: WritingPersistence, today: string, warn: () => void, clock: Window = window) {
    const raw = await file.loadOrCreate(JSON.stringify({ version: 1, from: today, files: [] }));
    return new WritingStore(file, decodeWritingHistory(raw), warn, clock);
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  record(name: string, date: string, count: number, paste = false) {
    if (this.closed || count <= 0 || !Number.isSafeInteger(count) || !validPath(name) ||
      !parseDateOnly(date) || date < this.history.from) return;
    if (this.file.asyncMode && this.dirty && this.lastDay && date !== this.lastDay) this.saveOnPageHide();
    this.lastDay=date;
    let file = this.live.get(name);
    if (!file) {
      file = { path: name, removed: false, days: {} };
      this.live.set(name, file);
      this.history.files.push(file);
    }
    const counts = file.days[date] ??= [0, 0];
    counts[paste ? 1 : 0] += count;
    this.schedule();
  }

  move(old: string, target: string | null) {
    if (this.closed || old === target) return;
    if(this.file.asyncMode && this.dirty)this.saveOnPageHide();
    for (const [name, file] of [...this.live]) {
      if (name !== old && !name.startsWith(old + '/')) continue;
      this.live.delete(name);
      const next = target && target + name.slice(old.length);
      if (validPath(next)) {
        const previous = this.live.get(next);
        if (previous) previous.removed = true;
        file.path = next;
        this.live.set(next, file);
      } else file.removed = true;
      this.schedule();
    }
    if(this.file.asyncMode && this.dirty)this.saveOnPageHide();
  }

  notify() { for (const listener of this.listeners) listener(); }

  private cancelTimers() {
    this.clock.clearTimeout(this.timer);
    this.clock.clearTimeout(this.idle);
    this.clock.clearTimeout(this.deadline);
    this.deadline = this.idle = this.timer = undefined;
    this.batches = 0;
  }

  private schedule() {
    this.dirty = true;
    const publish = () => { void this.savePending(); this.notify(); };
    if (this.file.stage) {
      // A pause, window switch or close delivers the final count. During
      // continuous typing keep the usual recovery cadence locally and
      // publish once per 12 batches instead of once per batch.
      this.clock.clearTimeout(this.idle);
      this.idle = this.clock.setTimeout(publish, this.file.asyncMode ? 10000 : 1250);
      if(this.file.asyncMode && this.deadline===undefined)this.deadline=this.clock.setTimeout(publish,60000);
    }
    if (this.timer === undefined) this.timer = this.clock.setTimeout(() => {
      this.timer = undefined;
      if (!this.dirty || this.closed) return;
      if (this.file.stage && (this.file.asyncMode || ++this.batches < 12)) {
        try {
          this.file.stage(JSON.stringify(this.history));
          this.notify();
          return;
        } catch { /* Fall back to the ordinary checked write immediately. */ }
      }
      publish();
    }, 1250);
  }

  private warnOnce() {
    if (!this.warned) { this.warned = true; this.warn(); }
  }

  savePending() {
    this.cancelTimers();
    return this.flush().catch(() => this.warnOnce());
  }

  saveOnPageHide() {
    this.cancelTimers();
    if (!this.hasPendingSave) return;
    try {
      this.file.writeOnPageHide(JSON.stringify(this.history));
      this.dirty = false;
      this.warned = false;
    } catch { this.warnOnce(); }
  }

  private flush() {
    const save = this.chain.then(async () => {
      if (!this.dirty) return;
      const next = JSON.stringify(this.history);
      this.dirty = false;
      this.saving = true;
      try {
        await this.file.write(next);
        this.warned = false;
      } catch (error) {
        this.dirty = true;
        throw error;
      } finally { this.saving = false; }
    });
    this.chain = save.catch(() => {});
    return save;
  }

  close() {
    this.closed = true;
    this.cancelTimers();
    this.listeners.clear();
    return this.flush();
  }
}

export function indexWriting(history: WritingHistory, paste: boolean) {
  const daily = new Map<string, Map<FileTotals, number>>();
  const totals = new Map<string, number>();
  for (const file of history.files) {
    for (const [day, [direct, pasted]] of Object.entries(file.days)) {
      const count = direct + (paste ? pasted : 0);
      if (!count) continue;
      let docs = daily.get(day);
      if (!docs) daily.set(day, docs = new Map<FileTotals, number>());
      docs.set(file, count);
      totals.set(day, (totals.get(day) ?? 0) + count);
    }
  }
  return {
    from: history.from,
    dates: () => totals.keys(),
    valueAt(date: string, books = false) {
      if (date < history.from) return null;
      return (books ? daily.get(date)?.size : totals.get(date)) ?? 0;
    },
    documents(range: { start: string; end: string }): WritingDocument[] {
      const selected = new Map<FileTotals, number>();
      for (const [day, docs] of daily) {
        if (day < range.start || day > range.end) continue;
        for (const [file, count] of docs) selected.set(file, (selected.get(file) ?? 0) + count);
      }
      return Array.from(selected, ([file, count]) => ({ path: file.path, removed: file.removed, count }))
        .sort((a,b) => b.count - a.count || a.path.localeCompare(b.path));
    },
  };
}
