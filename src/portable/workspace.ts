import type { HabitPersistence } from '../habits/store';
import { validateHabitSnapshot } from '../habits/model';
import { decodeWritingHistory } from '../notes/writing-history';
import { todoCommandIdentity, type TodoAppendOptions, type TodoCommandLog } from '../todo/store';
import { change, HABITS, PortableError, prepare, WRITING, type Projection } from './format';
import type { PairedWrite, PortableDirectory } from './directory';

/** One business owner, shared by the Todo, file, habit and counter ports.
 * An unaccepted projection can be replayed in isolation, never written. */
export class PortableWorkspace {
  readonly log: PortableTodoLog;
  private directory?: PortableDirectory;
  private closed = false;
  constructor(
    private state: Projection,
    readonly deviceId: string
  ) {
    this.log = new PortableTodoLog(this, state);
  }
  attach(directory: PortableDirectory): void {
    if (this.directory || this.closed || directory.deviceId !== this.deviceId) throw new PortableError('local');
    this.directory = directory;
  }
  get id() {
    return this.state.id;
  }
  get revision() {
    return this.state.tip;
  }
  get disk(): PortableDirectory {
    if (this.closed || !this.directory) throw new PortableError('changed');
    return this.directory;
  }
  check(full = false): void {
    this.disk.check(full);
  }
  checkRead(): void {
    if (this.closed) throw new PortableError('changed');
    this.directory?.check();
  }
  close(): void {
    this.closed = true;
  }
  exportVerified(): string {
    return this.disk.exportVerified();
  }
  get(path: string): string | undefined {
    return this.state.files.get(path);
  }
  paths(): IterableIterator<string> {
    return this.state.files.keys();
  }
  put(path: string, content: string, expected?: string | null, paired?: PairedWrite): void {
    const old = this.get(path);
    if (expected !== undefined && (old ?? null) !== expected) throw new PortableError('changed');
    if (old === content) {
      if (paired) this.disk.savePrivate(paired.name, paired.raw);
      else this.check();
      return;
    }
    const record = prepare(this.state, change(path, old, content));
    this.disk.append(record.line, record.tip, paired);
    record.publish();
  }
  readonly habits: HabitPersistence = {
    read: async () => {
      const raw = this.get(HABITS);
      return raw === undefined ? null : validateHabitSnapshot(JSON.parse(raw));
    },
    compareAndWrite: async (revision, next) => {
      const before = this.get(HABITS);
      const current = before === undefined ? 0 : validateHabitSnapshot(JSON.parse(before)).revision;
      const snapshot = validateHabitSnapshot(next);
      if (current !== revision || snapshot.revision !== revision + 1) throw new PortableError('changed');
      this.put(HABITS, JSON.stringify(snapshot), before ?? null);
    },
  };
  private writeCounts(next: string): void {
    decodeWritingHistory(next);
    this.put(WRITING, next);
  }
  readonly writing = {
    // No empty publication just because the editor opened on a receiving device.
    loadOrCreate: async (initial: string) => this.get(WRITING) ?? initial,
    write: async (next: string) => this.writeCounts(next),
    writeOnPageHide: (next: string) => this.writeCounts(next),
  };
}

/** Replaces only the physical log. All commands still go through the same
 * typed TodoStore, causal replay and mutation policies as the legacy store. */
export class PortableTodoLog implements TodoCommandLog {
  private snapshot: readonly string[];
  constructor(
    private owner: PortableWorkspace,
    private state: Projection
  ) {
    this.snapshot = Object.freeze(state.commands.slice());
  }
  confirmationPolicy() {
    return 'portable' as const;
  }
  async readAll(): Promise<readonly string[]> {
    this.owner.checkRead();
    return this.snapshot;
  }
  async append(eventId: string, content: string): Promise<void> {
    await this.appendAndRead(eventId, content);
  }
  async appendAndRead(eventId: string, content: string, options?: TodoAppendOptions): Promise<readonly string[]> {
    if (todoCommandIdentity(content).eventId !== eventId) throw new PortableError('invalid');
    if (options?.verifiedBase && options.verifiedBase !== this.snapshot) throw new PortableError('changed');
    options?.assertAllowed?.();
    if (this.state.byId.has(eventId)) {
      await this.confirmAppend(eventId, content);
      return this.snapshot;
    }
    const record = prepare(this.state, ['todo', content]);
    this.owner.disk.append(record.line, record.tip);
    record.publish();
    this.snapshot = Object.freeze(this.state.commands.slice());
    return this.snapshot;
  }
  async confirmAppend(eventId: string, content: string): Promise<void> {
    this.owner.check();
    if (this.state.byId.get(eventId) !== content) throw new PortableError('changed');
  }
}
