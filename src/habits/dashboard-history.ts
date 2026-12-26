import { setIcon } from 'obsidian';
import { uiDate, uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { addDateOnlyDays, dateOnlyOrdinal, endOfDateOnlyWeek } from '../utils/date';
import { habitWeeks, type HabitDashboardData } from './dashboard-data';

const labelDate = (day: string, options: Intl.DateTimeFormatOptions) =>
  uiDate(new Date(dateOnlyOrdinal(day) * 86400000), { ...options, timeZone: 'UTC' });

/** Keep the history mounted as the weekly grid changes. A check-in only
 * touches its own tile. The chart always ends in the current local week. */
export class HabitHistory {
  private readonly observer: ResizeObserver;
  private readonly chart: HTMLElement;
  private readonly range: HTMLElement;
  private readonly cells = new Map<string, HTMLElement>();
  private weeks = 0;
  private rendered = '';
  private data?: HabitDashboardData;

  constructor(readonly root: HTMLElement) {
    const summary = root.createDiv('sws-hb-history-heading');
    const toggle = summary.createEl('button', { cls: 'sws-hb-history-toggle', type: 'button',
      attr: { 'aria-expanded': 'true' } });
    setIcon(toggle.createSpan({ attr: { 'aria-hidden': 'true' } }), 'chevron-down');
    toggle.createEl('strong', { text: t('habits.history') });
    this.range = toggle.createSpan('sws-hb-history-range');
    const key = summary.createDiv({ cls: 'sws-hb-history-key', attr: { role: 'img', 'aria-label': t('habits.rateLabel') } });
    key.createSpan({ text: t('habits.low') });
    for (let i = 0; i <= 4; i++) key.createSpan({ cls: 'sws-hb-swatch', attr: { 'data-tone': i } });
    key.createSpan({ text: t('habits.high') });
    this.chart = root.createDiv('sws-hb-history-grid');
    toggle.addEventListener('click', () => {
      const hidden = !this.chart.hidden;
      key.hidden = this.chart.hidden = hidden;
      toggle.setAttribute('aria-expanded', String(!hidden));
      if (!hidden) this.layout();
    });
    this.observer = new ResizeObserver(entries => {
      const width = entries[0].contentRect.width;
      if (width > 0 && this.weeks !== habitWeeks(width)) {
        this.weeks = habitWeeks(width);
        this.range.setText(t('habits.weekSpan', { count: this.weeks }));
        this.layout();
      }
    });
    this.observer.observe(root);
  }

  dispose(): void {
    this.observer.disconnect();
    this.cells.clear();
    this.root.remove();
  }

  update(data: HabitDashboardData, changedDate?: string): void {
    if (this.data === data) return;
    const sameDay = this.data?.today === data.today;
    this.data = data;
    if (sameDay && changedDate) {
      const cell = this.cells.get(changedDate);
      if (cell) this.paint(cell, changedDate);
    } else {
      this.rendered = '';
      this.layout();
    }
  }

  private paint(cell: HTMLElement, date: string): void {
    const { completed, due } = this.data!.total(date);
    cell.dataset.tone = String(due ? Math.ceil(4 * completed / due) : 0);
    const detail = due ? t('habits.dayCount', { date, done: completed, due }) : t('habits.freeDay', { date });
    cell.setAttribute('aria-label', detail);
    cell.title = detail;
  }

  private layout(): void {
    if (!this.data || !this.weeks || this.chart.hidden) return;
    const key = this.data.today + '-' + this.weeks;
    if (key === this.rendered) return;
    const end = endOfDateOnlyWeek(this.data.today)!;
    const start = addDateOnlyDays(end, 1 - 7 * this.weeks)!;
    const fragment = this.chart.ownerDocument.defaultView?.createFragment() ?? createFragment();
    const place = (cls: string, row: number, column: number, span = 1) => {
      const node = fragment.createSpan(cls);
      node.style.gridArea = row + ' / ' + column + ' / auto / span ' + span;
      return node;
    };
    this.cells.clear();
    for (const day of [0, 2, 4, 6]) {
      place('sws-hb-axis-day', day + 2, 1).setText(labelDate(addDateOnlyDays(start, day)!,
        { weekday: uiLanguage() === 'zh-CN' ? 'narrow' : 'short' }));
    }
    let month = '', lastLabel = -4;
    for (let week = 0; week < this.weeks; week++) {
      const sunday = addDateOnlyDays(start, week * 7 + 6)!;
      if (sunday.slice(0, 7) !== month && week - lastLabel >= 3 && week <= this.weeks - 3) {
        place('sws-hb-axis-month', 1, week + 2, 3).setText(labelDate(sunday, { month: 'short' }));
        lastLabel = week;
      }
      month = sunday.slice(0, 7);
      for (let day = 0; day < 7; day++) {
        const date = addDateOnlyDays(start, week * 7 + day)!;
        if (date > this.data.today) break;
        const tile = place('sws-hb-heat-day', day + 2, week + 2);
        tile.dataset.day = date;
        tile.setAttribute('role', 'img');
        this.cells.set(date, tile);
        this.paint(tile, date);
      }
    }
    this.chart.style.setProperty('--sws-hb-weeks', String(this.weeks));
    this.chart.replaceChildren(fragment);
    this.rendered = key;
  }
}
