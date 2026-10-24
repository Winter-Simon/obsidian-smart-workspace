import { addDateOnlyDays, startOfDateOnlyWeek } from "../utils/date";
import {
  WEEK_SCROLL_CENTER, WEEK_SCROLL_ROWS, calendarMajorWeek, calendarWeekAt,
  calendarWeekGeometry, calendarWeekIndex, calendarWeekWindow
} from "./calendar-week-window";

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
  onMajorWeek: (weekStart: string) => void,
  onWindowChange: () => void,
  instrument: (event: "calendar-resize-reconcile" | "calendar-resize-observer-callback") => void = () => {}
): CalendarWeekScroll {
  const ownerWindow = viewport.ownerDocument.defaultView!;
  let host = viewport.closest<HTMLElement>(".view-content");
  let origin = addDateOnlyDays(startOfDateOnlyWeek(initialDate)!, -WEEK_SCROLL_CENTER * 7)!;
  let rowHeight = 170;
  let visibleRows = 3;
  let ready = false;
  let disposed = false;
  let frame = 0;
  let resizeFrame = 0;
  let lastHeight = 0;
  let lastWidth = 0;
  let lastTop = 0;
  let major = "";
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
    if (disposed || !viewport.isConnected) return;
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
      week.style.height = `${rowHeight}px`;
      week.style.top = `${calendarWeekIndex(origin, date) * rowHeight}px`;
    }
    let cursor = grid.firstElementChild;
    for (const date of dates) {
      const week = weeks.get(date)!;
      if (cursor !== week) grid.insertBefore(week, cursor);
      cursor = week.nextElementSibling;
    }
    const nextMajor = calendarWeekAt(origin, calendarMajorWeek(viewport.scrollTop, rowHeight));
    viewport.dataset.firstWeek = firstDate();
    viewport.dataset.visibleWeeks = String(visibleRows);
    if (nextMajor !== major) { major = nextMajor; onMajorWeek(major); }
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
    const position = ready ? viewport.scrollTop / rowHeight : WEEK_SCROLL_CENTER;
    instrument("calendar-resize-reconcile");
    const geometry = calendarWeekGeometry(viewport.clientHeight);
    if (rowHeight !== geometry.rowHeight) {
      clearWeeks();
    }
    rowHeight = geometry.rowHeight;
    visibleRows = geometry.rows;
    grid.style.height = `${WEEK_SCROLL_ROWS * rowHeight}px`;
    viewport.scrollTop = (ready ? position : position - (review ? visibleRows - 1 : 0)) * rowHeight;
    ready = true;
    paint();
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
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
    instrument("calendar-resize-observer-callback");
    const height = entries.at(-1)?.contentRect.height ?? 0;
    const rect = viewport.getBoundingClientRect();
    const top = viewportLayoutTop();
    if (!height) return;
    if (Math.abs(height - lastHeight) < 0.5 && Math.abs(rect.width - lastWidth) < 0.5 && Math.abs(top - lastTop) < 0.5) return;
    lastHeight = height;
    lastWidth = rect.width;
    lastTop = top;
    if (resizeFrame) return;
    resizeFrame = ownerWindow.requestAnimationFrame(() => { resizeFrame = 0; reconcile(); });
  });
  observer?.observe(viewport);
  if (host) observer?.observe(host);
  const initialFrame = ownerWindow.requestAnimationFrame(reconcile);
  return {
    reconcile, firstDate,
    scrollToDate: (date, atBottom = false) => {
      origin = addDateOnlyDays(startOfDateOnlyWeek(date)!, -WEEK_SCROLL_CENTER * 7)!;
      viewport.scrollTop = (WEEK_SCROLL_CENTER - (atBottom ? visibleRows - 1 : 0)) * rowHeight;
      paint();
    },
    rerenderAtDate: (date, atBottom = false) => {
      origin = addDateOnlyDays(startOfDateOnlyWeek(date)!, -WEEK_SCROLL_CENTER * 7)!;
      viewport.scrollTop = (WEEK_SCROLL_CENTER - (atBottom ? visibleRows - 1 : 0)) * rowHeight;
      clearWeeks();
      paint();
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
