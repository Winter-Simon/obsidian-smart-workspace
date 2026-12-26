import { createDetachedEl } from "../ui/create-detached-el";
import type { Todo } from '../todo/model';
import { addDateOnlyDays, formatDate, formatTime } from '../utils/date';
import type { FocusWorkspacePort } from '../focus/workspace-bridge';
import type { MetricPeriodValue } from '../todo/metric-evaluator';
import { focusDuration } from './focus-report';
import { drawDeskChart } from './project-data-desk-chart';
import { renderProjectRecordCalendar } from './project-record-calendar';
import { t } from '../i18n/messages';
import {
  executionOverview, indexStatisticsFocus, indexStatisticsTasks, statisticsCalendarStart, statisticsTrend, statisticsTrendWindow,
  type V1StatisticsRange,
} from './v1-insights';

const ranges = [['week', 'stats.review.days7'], ['month', 'stats.review.days30']] as const;
const tabs = [['execution', 'stats.review.execution'], ['focus', 'stats.review.focus']] as const;
const duration = focusDuration;
type Tab = typeof tabs[number][0];
type Ports = {
  now: () => Date;
  history: FocusWorkspacePort['confirmedHistory'];
  toolbar?: HTMLElement;
  openTask?: (todoId: string) => void;
};
type FocusIndex = { status: 'ready'; index: ReturnType<typeof indexStatisticsFocus> }
  | { status: 'loading' } | { status: 'error'; message: string };
type CalendarView = {
  host: HTMLElement;
  today: string;
  heatmap: readonly MetricPeriodValue[];
  select: ReturnType<typeof renderProjectRecordCalendar>;
};

export function createStatisticsReview(panel: HTMLElement, ports: Ports) {
  const doc = panel.ownerDocument;
  let tab: Tab = 'execution';
  let range: V1StatisticsRange = 'month';
  let anchor: string | undefined;
  let selected: string | undefined;
  let today = '';
  let latest: readonly Todo[] = [];
  let executionIndex: ReturnType<typeof indexStatisticsTasks> | undefined;
  let focusIndex: FocusIndex | undefined;
  let emptyFocus: ReturnType<typeof indexStatisticsFocus> | undefined;
  let active = false;
  let calendarScroll: number | undefined;
  const calendars = new Map<Tab, CalendarView>();
  let currentCalendar: CalendarView | undefined;
  let trend: ReturnType<typeof drawDeskChart> | undefined;
  let detailDay: string | undefined;
  let detailStatus: string | undefined;
  let detailIndex: ReturnType<typeof indexStatisticsTasks> | ReturnType<typeof indexStatisticsFocus> | undefined;

  const toolbar = ports.toolbar ?? createDetachedEl(doc, 'div');
  toolbar.classList.add('sws-sr-toolbar');
  const switcher = toolbar.createDiv({ cls: 'sws-sr-switch', attr: { role: 'group', 'aria-label': t('stats.review.content') } });
  const tabButtons = tabs.map(([id, key]) => ({
    id,
    button: addButton(switcher, t(key), () => {
      if (tab === id) return;
      tab = id;
      render(false);
    }),
  }));
  const periods = toolbar.createDiv({ cls: 'sws-sr-switch', attr: { role: 'group', 'aria-label': t('stats.review.range') } });
  const rangeButtons = ranges.map(([id, key]) => {
    const button = addButton(periods, t(key), () => {
      if (range === id) return;
      range = id;
      render();
    });
    button.dataset.statsRange = id;
    return { id, button };
  });

  const grid = createDetachedEl(doc, 'div');
  grid.className = 'sws-sr-grid';
  const chart = grid.createEl('section', { cls: 'sws-sr-section sws-sr-chart' });
  const header = chart.createDiv('sws-sr-headline');
  const label = header.createDiv('sws-sr-metric');
  const title = label.createEl('h3');
  const total = label.createEl('strong', { cls: 'sws-sr-value' });
  const details = grid.createEl('section', { cls: 'sws-sr-section sws-sr-detail' });
  const heading = details.createEl('h3', { attr: { 'aria-live': 'polite' } });
  const detailBody = details.createDiv('sws-sr-detail-body');

  function addButton(host: HTMLElement, text: string, run: () => void) {
    const button = host.createEl('button', { text, attr: { type: 'button' } });
    button.onclick = run;
    return button;
  }

  function hide() {
    if (!active) return;
    active = false;
    trend?.dispose();
    trend?.plot.remove();
    trend = undefined;
    currentCalendar = undefined;
    detailIndex = undefined;
  }

  function render(reveal = true) {
    const nextToday = formatDate(ports.now());
    if (nextToday !== today) {
      today = nextToday;
      executionIndex = focusIndex = emptyFocus = undefined;
    }
    const calendarStart = statisticsCalendarStart(today);
    if (anchor && anchor < calendarStart) anchor = selected = undefined;
    // A 30-day window ending on January 1 still needs the last 29 days of December.
    const bounds = { start: addDateOnlyDays(calendarStart, -29)!, end: today };
    const window = statisticsTrendWindow(today, range, anchor);
    if (selected && (selected < window.start || selected > window.end)) selected = window.end;
    let day = selected ?? window.end;
    const execution = tab === 'execution';
    const focused = (doc.activeElement?.shadowRoot?.activeElement ?? doc.activeElement) as HTMLElement | null;
    if (!active) {
      active = true;
      panel.replaceChildren();
      if (!ports.toolbar) panel.append(toolbar);
    }
    panel.classList.add('sws-v1-statistics', 'sws-statistics-review');
    for (const control of tabButtons) control.button.setAttribute('aria-pressed', String(tab === control.id));
    for (const control of rangeButtons) control.button.setAttribute('aria-pressed', String(range === control.id));

    if (execution) executionIndex ??= indexStatisticsTasks(latest, bounds);
    else if (!focusIndex) {
      const history = ports.history(bounds);
      focusIndex = history.status === 'ready' ? { status: 'ready', index: indexStatisticsFocus(history.sessions, bounds) } : history;
    }
    const focusStatus = execution || focusIndex?.status === 'ready' ? undefined
      : focusIndex?.status === 'error' ? t('stats.review.focusReadError', { error: focusIndex.message })
        : t('stats.review.loadingFocus');
    const metric = execution ? executionIndex! : focusIndex?.status === 'ready' ? focusIndex.index
      : (emptyFocus ??= indexStatisticsFocus([], bounds));
    panel.setAttribute('aria-busy', String(!execution && focusIndex?.status === 'loading'));

    const overview = execution ? executionOverview(executionIndex!.completedByDay, window) : undefined;
    const simple = overview !== undefined && overview.kind !== 'trend';
    periods.hidden = execution && executionIndex!.completedByDay.size < 2;
    if (overview?.kind === 'one') day = overview.date;
    else if (overview?.kind === 'trend' && !selected && !executionIndex!.completedByDay.has(day)) {
      day = Array.from(executionIndex!.completedByDay.keys()).filter(date => date >= window.start && date <= window.end).sort().at(-1) ?? day;
    }
    chart.hidden = simple;
    grid.classList.toggle('is-summary', simple);
    let calendar = calendars.get(tab);
    const focusedDay = focused?.dataset.heatmapDate;
    if (!calendar || calendar.today !== today || !sameHeatmap(calendar.heatmap, metric.heatmap)) {
      const host = createDetachedEl(doc, 'section');
      host.className = 'sws-sr-section sws-sr-calendar';
      currentCalendar?.host.remove();
      panel.insertBefore(host, grid.parentElement === panel ? grid : null);
      const select = renderProjectRecordCalendar(host, {
        date: day, today, validFrom: calendarStart,
        series: metric.heatmap, scale: 1, unit: '',
        scrollLeft: calendarScroll, saveScrollLeft: left => { calendarScroll = left; },
        summary: {
          title: t('stats.review.yearHeatmap', { year: today.slice(0, 4) }),
          formatValue: value => execution ? t('stats.review.items', { count: value }) : duration(value),
        },
        select: date => {
          anchor = selected = date;
          render(false);
        },
      });
      calendar = { host, today, heatmap: metric.heatmap, select };
      calendars.set(tab, calendar);
    } else if (currentCalendar !== calendar) {
      currentCalendar?.host.remove();
      panel.insertBefore(calendar.host, grid.parentElement === panel ? grid : null);
      const viewport = calendar.host.querySelector('.sws-record-calendar-viewport');
      if (viewport && calendarScroll !== undefined) viewport.scrollLeft = calendarScroll;
    }
    currentCalendar = calendar;
    calendar.select(day, reveal);
    if (focusedDay && !focused?.isConnected) {
      calendar.host.querySelector('.sws-record-calendar-viewport')?.shadowRoot?.querySelector<HTMLButtonElement>(`[data-heatmap-date="${focusedDay}"]`)?.focus({ preventScroll: true });
    }
    if (!panel.contains(grid)) panel.append(grid);

    const hadPlotFocus = Boolean(focused && trend?.plot.contains(focused));
    // Reuse the last measured size until ResizeObserver sees the replacement.
    const initialSize = trend?.size();
    trend?.dispose();
    trend?.plot.remove();
    trend = undefined;
    if (overview && overview.kind !== 'trend') {
      if (overview.kind === 'one') {
        showDetails(overview.date, metric);
        const date = day === today ? t('calendar.today') : day + ' ';
        heading.setText(t(overview.count === 1 ? 'stats.review.completedOne' : 'stats.review.completedCount', { date, count: overview.count }));
      } else {
        detailIndex = undefined;
        heading.setText(t(overview.kind === 'empty' ? 'stats.review.firstCompletion' : 'stats.review.emptyRange'));
        detailBody.replaceChildren();
      }
      return;
    }
    const data = statisticsTrend(metric.valueAt, window);
    title.setText(t(execution ? 'stats.review.taskTrend' : 'stats.review.focusTrend'));
    total.setText(execution ? t('stats.review.items', { count: data.total }) : focusStatus ? '—' : duration(data.total));
    const series = focusStatus ? [] : execution ? data.trend : data.trend.map(point => ({ ...point, value: Number(point.value) / 60 }));
    trend = drawDeskChart(chart, series, window.end, window.length, execution ? t('stats.review.itemUnit') : t('stats.review.minuteUnit'), null, undefined, {
      date: day, integerCounts: execution,
      initialSize,
      onSelect(date) {
        selected = date;
        if (currentCalendar === calendar) calendar?.select(date);
        showDetails(date, metric);
      },
    });

    showDetails(day, metric);
    if (hadPlotFocus) trend.plot.querySelector('svg')?.focus({ preventScroll: true });

    function showDetails(date: string, metric: NonNullable<typeof detailIndex>) {
      if (detailDay === date && detailIndex === metric && detailStatus === focusStatus && !simple) return;
      detailDay = date;
      detailStatus = focusStatus;
      detailIndex = metric;
      const taskId = (doc.activeElement as HTMLElement | null)?.dataset.statsTask;
      heading.setText(`${date} · ${t(execution ? 'stats.review.completionDetails' : 'stats.review.focusDetails')}`);
      detailBody.replaceChildren();
      if (focusStatus) {
        detailBody.createEl('p', { text: focusStatus, attr: { role: 'status' } });
        return;
      }
      if ('completedByDay' in metric) {
        const tasks = metric.completedByDay.get(date);
        if (!tasks?.length) {
          detailBody.createEl('p', { text: t('stats.review.noTasksCompleted') });
          return;
        }
        const list = detailBody.createEl('ul', { cls: 'sws-sr-completions' });
        for (const task of tasks) {
          const row = list.createEl('li');
          row.createSpan({ cls: 'sws-sr-done-mark', text: '✓', attr: { 'aria-hidden': 'true' } });
          if (ports.openTask) {
            row.classList.add('is-actionable');
            const item = addButton(row, task.title, () => ports.openTask?.(task.id));
            item.dataset.statsTask = task.id;
            if (taskId === task.id) item.focus({ preventScroll: true });
          } else row.createSpan({ text: task.title });
        }
        return;
      }

      const records = metric.recordsByDay.get(date);
      if (!records?.length) {
        detailBody.createEl('p', { text: t('stats.review.noFocusRecords') });
        return;
      }
      const list = detailBody.createEl('ul');
      for (const record of records) {
        const row = list.createEl('li', { cls: 'sws-sr-session' });
        const started = new Date(record.session.startedAt);
        const time = formatDate(started) === date ? formatTime(started) : `${formatDate(started).slice(5)} ${formatTime(started)}`;
        row.createEl('time', { text: time, attr: { datetime: started.toISOString(), 'aria-label': t('stats.review.startedAt', { time }) } });
        row.createSpan({ text: record.session.subject });
        row.createEl('strong', { text: duration(record.secondsByDate.get(date)!) });
      }
    }
  }

  return {
    update(todos: readonly Todo[]) {
      if (latest !== todos) {
        latest = todos;
        executionIndex = undefined;
      }
      render();
    },
    refreshFocus() {
      focusIndex = undefined;
      if (active && tab === 'focus') render();
    },
    hide,
  };
}

function sameHeatmap(left: readonly MetricPeriodValue[], right: readonly MetricPeriodValue[]) {
  return left === right || (left.length === right.length &&
    left.every((point, i) => point.periodKey === right[i].periodKey && point.value === right[i].value));
}
