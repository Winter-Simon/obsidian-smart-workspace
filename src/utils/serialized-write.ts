import { trackWriteOperation } from "./write-lifecycle";

/** Serialize read–modify–write operations against one canonical local owner.
 * Queue by the canonical adapter or body owner and path, never by view.
 * An explicit scope lets body-owner queues join adapter draining. Rejected
 * saves release their slot for retry. Disk sync still owns conflicts. */
const pendingWrites = new WeakMap<object, Map<string, Promise<void>>>();

export function serializeOwnerWrite<T>(owner: object, path: string, task: () => Promise<T>, scope = owner): Promise<T> {
  return trackWriteOperation(scope, path, () => runQueuedWrite(owner, path, task));
}

async function runQueuedWrite<T>(owner: object, path: string, task: () => Promise<T>): Promise<T> {
  let paths = pendingWrites.get(owner);
  if (!paths) { paths = new Map(); pendingWrites.set(owner, paths); }
  const previous = paths.get(path);
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  paths.set(path, current);
  try {
    if (previous) await previous;
    return await task();
  } finally {
    release();
    if (paths.get(path) === current) {
      paths.delete(path);
      if (!paths.size) pendingWrites.delete(owner);
    }
  }
}
