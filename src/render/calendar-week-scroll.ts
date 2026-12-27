import { addDateOnlyDays, startOfDateOnlyWeek } from "../utils/date";
import {
  WEEK_SCROLL_CENTER, WEEK_SCROLL_ROWS, calendarVisibleMonth, calendarWeekAt,
  calendarWeekGeometry, calendarWeekIndex, calendarWeekWindow
} from "./calendar-week-window";

export interface CalendarResizeDetail {
  rowHeight: number;
  rows: number;
  width: number;
  height: number;
}

export interface CalendarWeekScroll {
  reconcile(): void;
  disconnect(): void;
  scrollToDate(date: string, atBottom?: boolean): void;
  rerenderAtDate(date: string, atBottom?: boolean): void;
  firstDate(): string;
}

/** Native scroll owns movement; a bounded physical runway is rebased near its ends.
 * Rendered weeks are keyed and retained until they leave the two-row buffer. */
export function createCalendarWeekScroll(
  viewport: HTMLElement,
  grid: HTMLElement,
  initialDate: string,
  review: boolean,
  renderWeek: (weekStart: string, rowHeight: number) => HTMLElement,
  onMajorMonth: (month: string) => void,
  onWindowChange: () => void,
  instrument: (event: "calendar-resize-reconcile" | "calendar-resize-observer-callback", detail?: CalendarResizeDetail) => void = () => {},
  preferredRowHeight?: number
): CalendarWeekScroll {
  const ownerWindow = viewport.ownerDocument.defaultView!;
  let host = viewport.closest<HTMLElement>(".view-content");
  let origin = addDateOnlyDays(startOfDateOnlyWeek(initialDate)!, -WEEK_SCROLL_CENTER * 7)!;
  let rowHeight = 170;
  let visibleRows = 3;
  // Until the viewport has height, scrollTop is clamped to zero. Preserve
  // the requested origin and alignment instead of rebasing from that zero.
  let pendingBottom: boolean | null = review;
  let disposed = false;
  let frame = 0;
  let resizeFrame = 0;
  let resizeFull = false;
  let lastHeight = 0;
  let lastWidth = 0;
  let lastTop = 0;
  let lastClientHeight = 0;
  let major = initialDate.slice(0, 7);
  let announced = false;
  const weeks = new Map<string, HTMLElement>();
  const clearWeeks = () => {
    for (const week of weeks.values()) week.remove();
    weeks.clear();
  };
  // A perspective slide transforms Stage, but available height belongs to its
  // layout position. Measuring the transformed top would grow the viewport.
  const viewportLayoutTop = () => {
    const top = viewport.getBoundingClientRect().top;
    const stage = viewport.closest<HTMLElement>(".sws-calendar-stage");
    return stage?.parentElement
      ? top - stage.getBoundingClientRect().top + stage.offsetTop + stage.parentElement.getBoundingClientRect().top
      : top;
  };
  const firstDate = () => calendarWeekAt(origin, Math.floor((viewport.scrollTop + 0.5) / rowHeight));
  const paint = () => {
    if (disposed || pendingBottom !== null || !viewport.isConnected || !viewport.clientHeight) return;
    let top = viewport.scrollTop / rowHeight;
    if (top < 100 || top > WEEK_SCROLL_ROWS - 100) {
      const whole = Math.floor(top);
      origin = addDateOnlyDays(origin, (whole - WEEK_SCROLL_CENTER) * 7)!;
      top = WEEK_SCROLL_CENTER + top - whole;
      viewport.scrollTop = top * rowHeight;
    }
    const range = calendarWeekWindow(viewport.scrollTop, viewport.clientHeight, rowHeight);
    const dates = new Set<string>();
    for (let i = range.start; i < range.end; i++) dates.add(calendarWeekAt(origin, i));
    const changed = dates.size !== weeks.size || [...dates].some((date) => !weeks.has(date));
    if (changed) onWindowChange();
    for (const [date, week] of weeks) {
      if (dates.has(date)) continue;
      week.remove();
      weeks.delete(date);
    }
    for (const date of dates) {
      let week = weeks.get(date);
      if (!week) {
        week = renderWeek(date, rowHeight);
        weeks.set(date, week);
        grid.append(week);
      }
      const height = `${rowHeight}px`;
      if (week.style.height !== height) week.style.height = height;
      const top = `${calendarWeekIndex(origin, date) * rowHeight}px`;
      if (week.style.top !== top) week.style.top = top;
    }
    let cursor = grid.firstElementChild;
    for (const date of dates) {
      const week = weeks.get(date)!;
      if (cursor !== week) grid.insertBefore(week, cursor);
      cursor = week.nextElementSibling;
    }
    const nextMajor = calendarVisibleMonth(origin, viewport.scrollTop, viewport.clientHeight, rowHeight, major);
    viewport.dataset.firstWeek = firstDate();
    viewport.dataset.visibleWeeks = String(visibleRows);
    if (!announced || nextMajor !== major) { announced = true; major = nextMajor; onMajorMonth(major); }
  };
  const schedule = () => {
    if (frame || disposed) return;
    frame = ownerWindow.requestAnimationFrame(() => { frame = 0; paint(); });
  };
  const reconcile = () => {
    if (disposed || !viewport.isConnected || !viewport.clientHeight) return;
    const mountedHost = viewport.closest<HTMLElement>(".view-content");
    if (mountedHost !== host) {
      if (host) observer?.unobserve(host);
      host = mountedHost;
      if (host) observer?.observe(host);
    }
    const bottom = host?.getBoundingClientRect().bottom ?? ownerWindow.innerHeight;
    const available = Math.max(120, Math.min(1000, bottom - viewportLayoutTop() - 16));
    if (Math.abs(viewport.clientHeight - available) > 1) viewport.style.height = `${available}px`;
    const position = viewport.scrollTop / rowHeight;
    const geometry = calendarWeekGeometry(viewport.clientHeight, preferredRowHeight);
    if (rowHeight !== geometry.rowHeight) {
      clearWeeks();
    }
    rowHeight = geometry.rowHeight;
    visibleRows = geometry.rows;
    grid.style.height = `${WEEK_SCROLL_ROWS * rowHeight}px`;
    viewport.scrollTop = (pendingBottom === null ? position : WEEK_SCROLL_CENTER - (pendingBottom ? visibleRows - 1 : 0)) * rowHeight;
    pendingBottom = null;
    paint();
    lastClientHeight = viewport.clientHeight;
    instrument("calendar-resize-reconcile", {
      rowHeight, rows: visibleRows, width: viewport.clientWidth, height: lastClientHeight
    });
  };
  viewport.addEventListener("scroll", schedule, { passive: true });
  viewport.addEventListener("keydown", (event) => {
    if (event.target !== viewport) return;
    const delta = event.key === "PageDown" ? visibleRows : event.key === "PageUp" ? -visibleRows : event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    viewport.scrollTop += delta * rowHeight;
    schedule();
  });
  /** A width-only resize cannot change the row count, so it must not re-measure
   * or rebuild the window; the projection layer only re-checks its capacity. */
  const lightRepaint = () => {
    if (disposed || !viewport.isConnected) return;
    const height = viewport.clientHeight;
    // Any real height change still needs the full host measurement.
    if (Math.abs(height - lastClientHeight) > 1) { reconcile(); return; }
    paint();
    instrument("calendar-resize-reconcile", {
      rowHeight, rows: visibleRows, width: viewport.clientWidth, height
    });
  };
  const scheduleResize = (full: boolean) => {
    resizeFull = resizeFull || full;
    if (resizeFrame) return;
    resizeFrame = ownerWindow.requestAnimationFrame(() => {
      resizeFrame = 0;
      const complete = resizeFull;
      resizeFull = false;
      if (complete) reconcile(); else lightRepaint();
    });
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
    instrument("calendar-resize-observer-callback");
    const entry = entries.at(-1);
    const height = entry?.contentRect.height ?? 0;
    if (!height) return;
    const width = entry?.contentRect.width ?? 0;
    const top = viewportLayoutTop();
    if (Math.abs(height - lastHeight) < 0.5 && Math.abs(top - lastTop) < 0.5) {
      if (Math.abs(width - lastWidth) < 0.5) return;
      lastWidth = width;
      scheduleResize(false);
      return;
    }
    lastHeight = height;
    lastWidth = width;
    lastTop = top;
    scheduleResize(true);
  });
  observer?.observe(viewport);
  if (host) observer?.observe(host);
  const initialFrame = ownerWindow.requestAnimationFrame(reconcile);
  const scrollToDate = (date: string, atBottom = false) => {
    origin = addDateOnlyDays(startOfDateOnlyWeek(date)!, -WEEK_SCROLL_CENTER * 7)!;
    if (pendingBottom !== null || !viewport.clientHeight) {
      pendingBottom = atBottom;
      reconcile();
      return;
    }
    viewport.scrollTop = (WEEK_SCROLL_CENTER - (atBottom ? visibleRows - 1 : 0)) * rowHeight;
    paint();
  };
  return {
    reconcile, firstDate, scrollToDate,
    rerenderAtDate: (date, atBottom = false) => {
      clearWeeks();
      scrollToDate(date, atBottom);
    },
    disconnect: () => {
      disposed = true;
      observer?.disconnect();
      viewport.removeEventListener("scroll", schedule);
      ownerWindow.cancelAnimationFrame(initialFrame);
      if (frame) ownerWindow.cancelAnimationFrame(frame);
      if (resizeFrame) ownerWindow.cancelAnimationFrame(resizeFrame);
      clearWeeks();
    }
  };
}
