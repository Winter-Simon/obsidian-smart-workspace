/** Physical month cells have a fixed virtual-week height. Reserve space for
 * date, vertical padding and gaps before allocating schedule rows. */
export function calendarMonthRowCapacity(rowHeight: number, viewportWidth: number): number {
  const stripAndGap = viewportWidth <= 720 ? 29 : 39;
  return Math.max(1, Math.min(5, Math.floor((rowHeight - 44) / stripAndGap)));
}

/** Number of visible schedule strips when +N lives in the date header, not a schedule row. */
export function calendarMonthVisibleCount(total: number, availableRows: number): number {
  return Math.min(total, Math.max(0, availableRows));
}

/** The isolated Todo month uses 22px strips and 3px gaps at every width.
 * Reserve the week padding, day padding, date header and event top margin. */
export function calendarTodoMonthRowCapacity(rowHeight: number): number {
  return Math.max(1, Math.floor((rowHeight - 44) / 25));
}
