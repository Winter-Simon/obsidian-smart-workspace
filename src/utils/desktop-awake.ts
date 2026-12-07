interface DesktopWebContents {
  id?: number;
  getBackgroundThrottling(): boolean;
  setBackgroundThrottling(value: boolean): void;
  isDestroyed?(): boolean;
}
interface AwakeLease { count: number; original: boolean; contents: DesktopWebContents }
const leaseKey = Symbol.for("smart-workspace.desktop-awake");

/** Focus and thought windows share the same renderer owner; only the final release restores it. */
export function keepDesktopOwnerAwake(contents?: DesktopWebContents | null): () => void {
  if (!contents?.getBackgroundThrottling) return () => {};
  const global = globalThis as typeof globalThis & { [key: symbol]: Map<unknown, AwakeLease> };
  const leases = global[leaseKey] ??= new Map<unknown, AwakeLease>();
  const key = contents.id ?? contents;
  let lease = leases.get(key);
  if (!lease) {
    lease = { contents, count: 0, original: contents.getBackgroundThrottling() };
    contents.setBackgroundThrottling(false);
    leases.set(key, lease);
  }
  lease.count++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--lease!.count > 0) return;
    leases.delete(key);
    if (!lease!.contents.isDestroyed?.()) lease!.contents.setBackgroundThrottling(lease!.original);
  };
}
