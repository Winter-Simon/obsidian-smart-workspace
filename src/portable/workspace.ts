import type { HabitPersistence } from '../habits/store';
import { validateHabitSnapshot } from '../habits/model';
import { decodeWritingHistory } from '../notes/writing-history';
import { todoCommandIdentity, type TodoAppendOptions, type TodoCommandLog } from '../todo/store';
import { hash, businessFile, checkLineage, HABITS, PortableError, WRITING, type Projection } from './format';
import type { PairedWrite, PortableDirectory } from './directory';
import type { AsyncDirectory } from './async/directory';
export type WorkspaceStorage = PortableDirectory | AsyncDirectory;

/** One business owner, shared by the Todo, file, habit and counter ports.
 * An unaccepted projection can be replayed in isolation, never written. */
export class PortableWorkspace {
  readonly log: PortableTodoLog;
  private directory?: WorkspaceStorage;
  private closed = false;
  constructor(
    private state: Projection,
    readonly deviceId: string,
    readonly asyncMode = false
  ) {
    this.writing.asyncMode = asyncMode;
    this.log = new PortableTodoLog(this, state);
  }
  attach(directory: WorkspaceStorage): void {
    if (this.directory || this.closed || directory.deviceId !== this.deviceId) throw new PortableError('local');
    this.directory = directory;
  }
  /** Keep the live log, presenters and stores bound to the same object.
   * The incoming projection was validated in isolation, including Todo replay. */
  receive(next: Projection, accept: () => WorkspaceStorage): void {
    const prior = this.disk;
    if (prior.asyncMode) prior.verifySuccessor(next);
    else if (!prior.provisional) checkLineage(next, this.state);
    const disk = accept();
    if (disk.deviceId !== this.deviceId) throw new PortableError('local');
    if (disk !== prior) {
      disk.onPause = prior.onPause;
      prior.onPause = undefined;
    }
    this.state = next;
    this.checkedHabit = undefined;
    this.directory = disk;
    this.log.refreshSnapshot(next);
  }
  get id() {
    return this.state.id;
  }
  get revision() {
    return this.state.tip;
  }
  get disk(): WorkspaceStorage {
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
    if(this.directory?.asyncMode)this.directory.close();
    this.closed = true;
  }
  exportVerified(): string {
    return this.disk.exportVerified();
  }
  get(path: string): string | undefined {
    return this.state.files.get(path);
  }
  confirmsCorrection(path: string, content: string) {
    return !!this.state.corrections && this.state.corrections.receipt === hash(path + '\n' + content);
  }
  confirmsDaily(path: string, content: string) {
    return !!this.state.dailyReceipt && this.state.dailyReceipt === hash(path + '\n' + content);
  }
  get filesIdentity(): object {
    return this.state.files;
  }
  get fileCount(): number {
    return this.state.files.size;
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
    if (!businessFile(path)) throw new PortableError('invalid');
    const tip = this.disk.append({ path, content }, paired);
    if (this.state.tip !== tip) this.state.files.set(path, content);
    this.state.revisions.add(tip);
    this.state.tip = tip;
  }
  private checkedHabit?: { raw: string; revision: number };
  readonly habits: HabitPersistence = {
    read: async () => {
      const raw = this.get(HABITS);
      if (raw === undefined) return null;
      const data = validateHabitSnapshot(JSON.parse(raw));
      this.checkedHabit = { raw, revision: data.revision };
      return data;
    },
    compareAndWrite: async (revision, next) => {
      const before = this.get(HABITS);
      // CAS compares the exact immutable source. Never cache a caller's
      // mutable snapshot or trust an incoming revision without validation.
      const current =
        before === undefined
          ? 0
          : this.checkedHabit?.raw === before
            ? this.checkedHabit.revision
            : validateHabitSnapshot(JSON.parse(before)).revision;
      const snapshot = validateHabitSnapshot(next);
      if (current !== revision || snapshot.revision !== revision + 1) throw new PortableError('changed');
      const raw = JSON.stringify(snapshot);
      this.put(HABITS, raw, before ?? null);
      this.checkedHabit = { raw, revision: snapshot.revision };
    },
  };
  writingRecovery?: string;
  private stagedCounts?: string;
  preserveCounts(next: string): void {
    decodeWritingHistory(next);
    this.disk.savePendingCounts(this.get(WRITING), next);
    this.stagedCounts = next;
  }
  resumeCounts(): string | undefined {
    const disk = this.disk;
    const save = (content: string) => {
      decodeWritingHistory(content);
      this.put(WRITING, content);
    };
    if (disk.asyncMode) {
      const restored = disk.restoreCounts(this.get(WRITING), save);
      this.writingRecovery = restored?.recovery;
      this.stagedCounts = restored?.pending;
      return this.stagedCounts ?? this.get(WRITING);
    }
    this.writingRecovery = disk.restoreCounts(this.get(WRITING), save);
    this.stagedCounts = undefined;
    return this.get(WRITING);
  }
  private writeCounts(next: string): void {
    decodeWritingHistory(next);
    if (this.stagedCounts !== undefined && this.stagedCounts !== next) this.preserveCounts(next);
    try {
      this.put(WRITING, next);
    } catch (error) {
      this.preserveCounts(next);
      // A protected path is durably staged, but cannot enter the shared
      // history until its owner is chosen. Other failures still stop saves.
      if (this.disk.asyncMode && error instanceof PortableError && error.code === 'review') return;
      throw error;
    }
    if (this.stagedCounts !== undefined) {
      this.disk.finishPendingCounts(next);
      this.stagedCounts = undefined;
    }
  }
  readonly writing = {
    asyncMode: false,
    stage: (next: string) => {
      if (this.disk.provisional) this.writeCounts(next);
      else this.preserveCounts(next);
    },
    // No empty publication just because the editor opened on a receiving device.
    loadOrCreate: async (initial: string) => this.resumeCounts() ?? initial,
    write: async (next: string) => this.writeCounts(next),
    writeOnPageHide: (next: string) => this.writeCounts(next),
  };
}

/** Replaces only the physical log. All commands still go through the same
 * typed TodoStore, causal replay and mutation policies as the legacy store. */
export class PortableTodoLog implements TodoCommandLog {
  private snapshot: readonly string[];
  private localWrite?: readonly string[];
  get largeSuffix() { return this.owner.disk.largeTodoSuffix; }
  get asyncMode() { return this.owner.asyncMode; }
  canMaterialize(seriesId: string) {
    if (!this.asyncMode) return true;
    const disk = this.owner.disk;
    return disk.asyncMode && !disk.conflicts.some(c => c.scope === 'repeat/series:' + seriesId);
  }
  get pendingMaintenance() { return this.localWrite; }
  maintain(expected: readonly string[], checkpoint: NonNullable<TodoAppendOptions['checkpoint']>): boolean {
    if (this.localWrite !== expected || this.snapshot !== expected || !this.owner.disk.maintain(checkpoint)) return false;
    this.refreshSnapshot(this.state);
    return true;
  }
  constructor(
    private owner: PortableWorkspace,
    private state: Projection
  ) {
    this.snapshot = Object.freeze(state.commands.slice());
  }
  refreshSnapshot(state: Projection): void {
    this.state = state;
    this.localWrite = undefined;
    this.snapshot = Object.freeze(this.state.commands.slice());
  }
  readChanges() { return this.state.todoChanges; }
  readHistory() { return this.state.todoHistory; }
  readCheckpoint(): string | undefined { return this.state.todoBase; }
  verifySuccessor(next: TodoCommandLog) {
    if (!(next instanceof PortableTodoLog)) throw new PortableError('changed');
    if(this.owner.disk.asyncMode)return this.owner.disk.verifySuccessor(next.state);
    else if (!this.owner.disk.provisional) checkLineage(next.state, this.state);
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
    const tip = this.owner.disk.append({ todo: content }, undefined, options?.checkpoint);
    if (this.state.tip !== tip) {
      this.state.byId.set(eventId, content);
      this.state.commands.push(content);
    }
    this.state.revisions.add(tip);
    this.state.tip = tip;
    this.snapshot = Object.freeze(this.state.commands.slice());
    this.localWrite = this.snapshot;
    return this.snapshot;
  }
  async confirmAppend(eventId: string, content: string): Promise<void> {
    this.owner.check();
    if (this.state.byId.get(eventId) !== content) throw new PortableError('changed');
  }
}
