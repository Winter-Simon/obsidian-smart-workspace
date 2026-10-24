/** Serialize read–modify–write operations against one canonical local owner.
 * Queue by App and file path, not by view instance; rejected saves release
 * their slot so later user operations can retry. Disk sync still owns conflicts. */
const pendingWrites = new WeakMap<object, Map<string, Promise<void>>>();

export async function serializeOwnerWrite<T>(owner: object, path: string, task: () => Promise<T>): Promise<T> {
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
