/** The viewport already excludes the queue, splitters and vertical scrollbar. */
export function plannerVisibleDays(width: number, preferred = 0) {
  return Math.max(1, Math.min(7, Math.floor(width / (preferred || 226))));
}

/** Keep the seven date buttons still while the visible columns fit inside them. */
export function plannerStripStart(first: number, count: number, previous: number) {
  if (first + count <= previous || first >= previous + 7) return first;
  return Math.min(first, Math.max(previous, first + count - 7));
}
