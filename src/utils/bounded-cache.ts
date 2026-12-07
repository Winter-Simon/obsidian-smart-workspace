/** Maps and sets both iterate their keys in insertion order. */
export function trimCache<K>(cache: { size: number; keys(): IterableIterator<K>; delete(key: K): boolean }, limit: number): void {
  for (const key of cache.keys()) {
    if (cache.size <= limit) break;
    cache.delete(key);
  }
}
