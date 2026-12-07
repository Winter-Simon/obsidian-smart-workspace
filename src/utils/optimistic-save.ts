/** One optimistic UI owner; ordered writes, coalesced newer intents, latest-only rollback. */
export class OptimisticSave<T> {
  private confirmed: T;
  private desired: T;
  private revision = 0;
  private running: Promise<void> | null = null;
  private apply: (value: T) => void;
  private save: (value: T) => Promise<void>;
  private failed: (error: unknown) => void;

  get pending(): boolean { return this.running !== null; }

  constructor(initial: T, apply: (value: T) => void, save: (value: T) => Promise<void>, failed: (error: unknown) => void) {
    this.confirmed = this.desired = initial;
    this.apply = apply;
    this.save = save;
    this.failed = failed;
  }

  request(value: T): Promise<void> {
    this.desired = value;
    this.revision++;
    this.apply(value);
    if (!this.running) this.running = this.drain().finally(() => { this.running = null; });
    return this.running;
  }

  private async drain(): Promise<void> {
    for (;;) {
      const version = this.revision, value = this.desired;
      try {
        await this.save(value);
        this.confirmed = value;
      } catch (error) {
        if (version !== this.revision) continue;
        this.desired = this.confirmed;
        this.apply(this.confirmed);
        this.failed(error);
      }
      if (version === this.revision) return;
    }
  }
}
