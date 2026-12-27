/** The viewport already excludes the queue, splitters and vertical scrollbar. */
export function plannerVisibleDays(width: number, preferred = 0) {
  return Math.max(1, Math.min(7, Math.floor(width / (preferred || 226))));
}

export function dateAdd(date: string, days: number) {
  const value = new Date(date + 'T00:00:00.000Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The shared header describes the columns actually in view. */
export function plannerRange(first: string, visibleDays: number) {
  const dates = visibleDays === 1 ? [first] : [first, dateAdd(first, visibleDays - 1)];
  return {
    label: dates.map(date => date.slice(5).replace('-', '/')).join(' — '),
    title: dates.join(' — '),
  };
}
