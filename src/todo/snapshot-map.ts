/**
 * A verified suffix changes a handful of keys against an immutable base.
 * Keep one flat base and a bounded patch (never a chain of old versions).
 * Iteration preserves Map insertion order even when an existing item changes.
 * Deletion is rare on these tables and deliberately takes the full-copy path.
 */
class SnapshotMap<K, V> implements Map<K, V> {
  readonly [Symbol.toStringTag] = 'Map';
  private original: ReadonlyMap<K, V>;
  private changes: Map<K, V>;
  private count: number;
  constructor(source: ReadonlyMap<K, V>) {
    this.count = source.size;
    const snapshot = source instanceof SnapshotMap ? source as SnapshotMap<K, V> : undefined;
    if (snapshot && snapshot.changes.size < 512) {
      this.original = snapshot.original;
      this.changes = new Map(snapshot.changes);
    } else {
      this.original = snapshot ? new Map(source) : source;
      this.changes = new Map();
    }
  }
  get size() {
    return this.count;
  }
  has(k: K) {
    return this.changes.has(k) || this.original.has(k);
  }
  get(k: K) {
    return this.changes.has(k) ? this.changes.get(k) : this.original.get(k);
  }
  set(k: K, v: V) {
    if (!this.has(k)) this.count++;
    this.changes.set(k, v);
    return this;
  }
  clear() {
    this.original = new Map();
    this.changes.clear();
    this.count = 0;
  }
  delete(k: K) {
    if (!this.has(k)) return false;
    if (this.original.has(k)) {
      this.changes = new Map(this);
      this.original = new Map();
    }
    this.count--;
    return this.changes.delete(k);
  }
  *entries(): MapIterator<[K, V]> {
    for (const [key, value] of this.original) yield [key, this.changes.has(key) ? this.changes.get(key)! : value];
    for (const pair of this.changes) if (!this.original.has(pair[0])) yield pair;
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  *keys(): MapIterator<K> {
    for (const [key] of this) yield key;
  }
  *values(): MapIterator<V> {
    for (const [, val] of this) yield val;
  }
  forEach(fn: (value: V, key: K, map: Map<K, V>) => void, ctx?: unknown) {
    for (const [key, value] of this) fn.call(ctx, value, key, this);
  }
}

export function forkTable<K, V>(source: ReadonlyMap<K, V>): Map<K, V> {
  return new SnapshotMap(source);
}
