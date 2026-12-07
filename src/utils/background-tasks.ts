import { trackWriteOperation, type WriteOutcome } from "./write-lifecycle";

/** One plugin/host generation owns admission. Existing I/O is awaited, never
 * pretended cancelled. Same-key ticks share the entire in-flight operation. */
export class BackgroundTasks {
  private accepting = true;
  private readonly pending = new Map<string, Promise<void>>();
  get active(): boolean { return this.accepting; }

  run(scope: object, key: string, task: (active: () => boolean) => Promise<void>, finishAfterStop = false): Promise<void> {
    if (!this.accepting) return Promise.resolve();
    const existing = this.pending.get(key);
    if (existing) return existing;
    // Defer invocation so registration and deduplication precede user code.
    const promise = trackWriteOperation(scope, key, () => Promise.resolve().then(() => {
      // Only explicitly committed writes remain runnable after admission closes.
      if (!this.accepting && !finishAfterStop) return;
      return task(() => this.accepting);
    }));
    this.pending.set(key, promise);
    void promise.finally(() => { if (this.pending.get(key) === promise) this.pending.delete(key); }).catch(() => {});
    return promise;
  }
  stop(): void { this.accepting = false; }
  drain(): Promise<WriteOutcome[]> {
    return Promise.all([...this.pending].map(([path, promise]) => promise.then<WriteOutcome, WriteOutcome>(
      () => ({ path, status: "fulfilled" }), error => ({ path, status: "rejected", error }))));
  }
}

// Plugin bundles are evaluated again on reload. Keep the barrier in the shared
// realm so a fresh bundle can await writes owned by the previous generation.
const shutdownKey = Symbol.for('smart-workspace.background-shutdown.v1');
const host = typeof window === "undefined" ? process : window;
const shutdownRegistry = host as { [shutdownKey]?: WeakMap<object, Promise<unknown>> };
const closing = shutdownRegistry[shutdownKey] ??= new WeakMap<object, Promise<unknown>>();
export function recordBackgroundShutdown(owner: object, promise: Promise<unknown>): void {
  // Retain even a completed rejection: the next generation must observe failure
  // rather than silently proceeding after the previous close has failed.
  closing.set(owner, promise);
  void promise.catch(() => {});
}
export async function waitForPreviousBackgroundShutdown(owner: object): Promise<void> {
  await closing.get(owner);
}
