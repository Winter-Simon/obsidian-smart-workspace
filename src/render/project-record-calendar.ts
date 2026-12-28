import { createDetachedEl } from "../ui/create-detached-el";
import type { MetricPeriodValue } from '../todo/metric-evaluator';
import { addDateOnlyDays } from '../utils/date';
import { recordCalendarNeighbor, projectRecordCalendarData, recordCalendarRange } from '../data/project-record-calendar';
import { formatProjectReadingNumber } from './project-reading-format';
import { t } from '../i18n/messages';
import { uiLanguage } from '../i18n/language';

// Only the statistics year grid lives in shadow DOM. Keep native date buttons
// and inherit the vault's palette, typography and responsive cell size.
const statisticsGridStyle = `
  .sws-record-calendar-grid {
    display: grid; width: max-content; margin-inline: auto; gap: 3px; padding: 2px;
    grid-template-columns: repeat(var(--sws-calendar-columns), var(--sws-record-heat-size));
    grid-template-rows: minmax(18px, auto) repeat(7, var(--sws-record-heat-size));
  }
  .sws-record-calendar-monthmark {
    grid-row: 1; align-self: end; white-space: nowrap; width: max-content; padding-block-end: 2px;
    color: var(--text-muted); font-size: var(--sws-type-meta, 11px);
  }
  .sws-record-calendar-grid.has-stacked-monthmarks > .sws-record-calendar-monthmark:first-child {
    margin-block-end: calc(1lh + 2px);
  }
  button {
    box-sizing: border-box; appearance: none; width: 100%; height: 100%; padding: 0; cursor: pointer;
    border: 0; border-radius: 3px;
    background: color-mix(in srgb, var(--text-muted) 9%, transparent);
  }
  button[data-level="1"] { --heat: 15%; }
  button[data-level="2"] { --heat: 30%; }
  button[data-level="3"] { --heat: 51%; }
  button[data-level="4"] { --heat: 78%; }
  button:not([data-level="0"]) {
    background: color-mix(in srgb, var(--sws-record-ink) var(--heat), transparent);
  }
  button:is(:hover, :focus-visible) { outline: 1px solid var(--sws-record-ink); outline-offset: 1px; }
  button[aria-pressed="true"] { outline: 1px solid var(--text-normal); outline-offset: 1px; }
`;

export function renderProjectRecordCalendar(host: HTMLElement, o: {
  date: string; today: string; validFrom: string; series: readonly MetricPeriodValue[]; scale: number; unit: string;
  scrollLeft?: number; saveScrollLeft(left: number): void;
  summary?: { title: string; formatValue(value: number): string };
  select(date: string): void;
}) {
  const title = o.summary?.title ?? t('stats.calendar.heatmap');
  const section = host.createDiv({ cls: 'sws-record-calendar', attr: { role: 'group', 'aria-label': title, 'data-mode': 'year' } });
  const data = projectRecordCalendarData(o.series, o.today);
  const shortDate = (date: string) => new Intl.DateTimeFormat(uiLanguage(), { month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00`));
  const toolbar = section.createDiv('sws-record-calendar-head');
  const identity = toolbar.createDiv('sws-record-calendar-id');
  identity.createEl('h4', { text: title, attr: { title: t(o.summary ? 'stats.calendar.summaryHint' : 'stats.calendar.recordHint') } });
  const hint = identity.createSpan('sws-record-calendar-hint');
  if (!o.summary) {
    const legend = toolbar.createSpan({ cls: 'sws-record-legend', attr: { 'aria-hidden': 'true' } });
    legend.createSpan({ text: t('projectGoals.less') });
    for (const level of [15, 30, 51, 78, 100]) legend.createSpan('sws-record-key').style.opacity = String(level / 100);
    legend.createSpan({ text: t('projectGoals.more') });
  }
  const hintText = host.ownerDocument.createTextNode('');
  hint.append(hintText);
  const preview = (day?: string) => {
    const text = day ? o.summary ? describe(day) : shortDate(day) : '';
    if (hintText.data !== text) hintText.data = text;
  };
  let scrollLeft = o.scrollLeft;
  const firstAvailable = data.first && data.first < o.validFrom ? data.first : o.validFrom;
  const viewport = section.createDiv('sws-record-calendar-viewport');
  const shadow = o.summary ? viewport.attachShadow({ mode: 'open' }) : undefined;
  let date = o.date;
  let cells = new Map<string, HTMLButtonElement>();
  let tabStop: HTMLButtonElement | undefined;
  const setTabStop = (cell?: HTMLButtonElement) => {
    if (tabStop === cell) return;
    if (tabStop) tabStop.tabIndex = -1;
    tabStop = cell;
    if (tabStop) tabStop.tabIndex = 0;
  };
  function reveal(cell: HTMLButtonElement) {
    const view = viewport.getBoundingClientRect(), mark = cell.getBoundingClientRect();
    if (mark.right > view.right - 2) viewport.scrollLeft += mark.right - view.right + 2;
    else {
      const month = !o.summary ? viewport.querySelector<HTMLElement>('.sws-record-calendar-monthmark') : null;
      const inset = month ? month.getBoundingClientRect().width + 3 : 2;
      if (mark.left < view.left + inset) viewport.scrollLeft -= view.left + inset - mark.left;
    }
  }
  const describe = (day: string) => {
    const value = data.readings.get(day);
    const reading = o.summary ? o.summary.formatValue(value ?? 0)
      : value === undefined ? t('stats.calendar.unfilled') : [formatProjectReadingNumber(value / o.scale), o.unit].filter(Boolean).join(' ');
    const dateLabel = new Intl.DateTimeFormat(uiLanguage(), { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00`));
    return `${dateLabel} · ${reading}`;
  };
  function draw() {
    const bounds = { first: firstAvailable, last: o.today };
    const { days, inset } = recordCalendarRange(o.summary ? o.today : date, 'year', bounds);
    preview();
    const contents = shadow ?? viewport;
    contents.replaceChildren();
    if (shadow) {
      const style = createDetachedEl(host.ownerDocument, 'style');
      style.textContent = statisticsGridStyle;
      shadow.append(style);
    }
    cells = new Map();
    setTabStop();
    if (!days.length) {
      const empty = createDetachedEl(host.ownerDocument, 'div');
      empty.className = 'sws-record-calendar-empty';
      empty.textContent = t('stats.calendar.noDates');
      contents.append(empty);
      return;
    }
    const grid = createDetachedEl(host.ownerDocument, 'div');
    grid.className = 'sws-record-calendar-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', t('stats.calendar.yearDates'));
    contents.append(grid);
    const firstMonth = Number(days[0].slice(5, 7));
    if (o.summary) grid.style.setProperty('--sws-calendar-columns', String(Math.ceil((days.length + inset) / 7)));
    else {
      grid.classList.add('is-month-rows');
      for (const tick of [1, 5, 10, 15, 20, 25, 30]) {
        const label = grid.createSpan({ cls: 'sws-record-daymark', text: String(tick), attr: { 'aria-hidden': 'true' } });
        label.style.gridColumn = String(tick + 1);
      }
    }
    const monthFormat = new Intl.DateTimeFormat(uiLanguage(), { month: 'short' });
    for (const [index, day] of days.entries()) {
      const offset = index + inset;
      const week = Math.floor(offset / 7);
      const column = String(o.summary ? week + 1 : Number(day.slice(8)) + 1);
      const row = String(o.summary ? offset % 7 + 2 : Number(day.slice(5, 7)) - firstMonth + 2);
      if (index === 0 || day.endsWith('-01')) {
        const label = grid.createSpan({ cls: 'sws-record-calendar-monthmark', text: monthFormat.format(new Date(`${day.slice(0, 7)}-01T12:00:00`)), attr: { 'aria-hidden': 'true' } });
        label.style.gridColumn = o.summary ? column : '1';
        if (!o.summary) label.style.gridRow = row;
        else if (index !== 0 && week < 3) grid.classList.add('has-stacked-monthmarks');
      }
      const cell = grid.createEl('button', { cls: 'sws-record-calendar-day',
        attr: { type: 'button', 'data-heatmap-date': day, 'data-level': String(data.level(day)), 'aria-label': describe(day), 'aria-pressed': String(day === date), tabindex: '-1' } });
      cell.style.gridRow = row;
      cell.style.gridColumn = column;
      if (data.readings.get(day) === 0) cell.classList.add('is-observed-zero');
      if (day === o.today) cell.setAttribute('aria-current', 'date');
      if (!o.summary && day === data.first) {
        cell.classList.add('is-first-record');
        cell.title = t('stats.calendar.firstRecord');
      }
      cells.set(day, cell);
      cell.onclick = () => {
        if (!o.summary) {
          scrollLeft = viewport.scrollLeft;
          o.saveScrollLeft(scrollLeft);
        }
        o.select(day);
      };
      cell.onfocus = () => {
        setTabStop(cell);
        if (!o.summary) reveal(cell);
      };
    }
    // Preview only text. In particular, never render or select a chart on pointer movement.
    grid.onpointerover = event => {
      const day = (event.target as HTMLElement).dataset.heatmapDate;
      if (day && event.pointerType !== 'touch') preview(day);
    };
    grid.onpointerout = event => {
      if (!(event.relatedTarget as HTMLElement | null)?.dataset?.heatmapDate) preview();
    };
    const selected = cells.get(date);
    const startCell = selected ?? cells.values().next().value;
    if (startCell) {
      setTabStop(startCell);
      viewport.scrollLeft = scrollLeft ?? 0;
      if (selected || scrollLeft === undefined) reveal(startCell);
    } else {
      viewport.scrollLeft = 0;
    }
    grid.onkeydown = event => {
      const cell = event.target as HTMLButtonElement;
      const day = cell.dataset.heatmapDate;
      if (!day) return;
      const jumps: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
      const edge = event.key === 'Home' ? days[0] : event.key === 'End' ? days.at(-1) : undefined;
      const target = edge ?? (o.summary
        ? Object.hasOwn(jumps, event.key) && addDateOnlyDays(day, jumps[event.key])
        : recordCalendarNeighbor(day, event.key));
      if (!target) return;
      event.preventDefault();
      const next = target && cells.get(target);
      if (next) next.focus();
    };
  }
  if (o.summary) viewport.onscroll = () => o.saveScrollLeft(viewport.scrollLeft);
  draw();
  // When a pane shrinks, keep the selected date visible without changing
  // the selection or writing a view preference for automated scrolling.
  const observer = o.summary || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    const selected = cells.get(date);
    if (selected && viewport.clientWidth > 0) reveal(selected);
  });
  observer?.observe(viewport);
  const update = (next: string, revealSelection = true) => {
    if (next === date) return;
    const redraw = !o.summary && date.slice(0, 4) !== next.slice(0, 4);
    const previous = cells.get(date);
    date = next;
    if (redraw) { draw(); return; }
    preview();
    previous?.setAttribute('aria-pressed', 'false');
    const selected = cells.get(next);
    selected?.setAttribute('aria-pressed', 'true');
    setTabStop(selected ?? cells.values().next().value);
    if (selected && revealSelection) reveal(selected);
  };
  return { update, dispose: () => observer?.disconnect() };
}
