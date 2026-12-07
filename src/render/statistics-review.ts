import { createDetachedEl } from "../ui/create-detached-el";
import type { Todo } from '../todo/model';
import { addDateOnlyDays, formatDate, formatTime } from '../utils/date';
import type { FocusWorkspacePort } from '../focus/workspace-bridge';
import type { MetricPeriodValue } from '../todo/metric-evaluator';
import { focusDuration } from './focus-report';
import { drawDeskChart } from './project-data-desk-chart';
import { renderProjectRecordCalendar } from './project-record-calendar';
import {
  indexStatisticsFocus, indexStatisticsTasks, statisticsCalendarStart, statisticsTrend, statisticsTrendWindow,
  type V1StatisticsRange,
} from './v1-insights';

const ranges = [['week', '7 天'], ['month', '30 天']] as const;
const tabs = [['execution', '执行'], ['focus', '专注']] as const;
const duration = (seconds: number) => seconds > 0 && seconds < 60 ? '< 1m' : focusDuration(seconds);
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
  let active = false;
  let calendarScroll: number | undefined;
  const calendars = new Map<Tab, CalendarView>();
  let currentCalendar: CalendarView | undefined;
  let trend: ReturnType<typeof drawDeskChart> | undefined;
  let detailDay: string | undefined;
  let detailIndex: ReturnType<typeof indexStatisticsTasks> | ReturnType<typeof indexStatisticsFocus> | undefined;

  const toolbar = ports.toolbar ?? createDetachedEl(doc, 'div');
  toolbar.classList.add('sws-sr-toolbar');
  const switcher = toolbar.createDiv({ cls: 'sws-sr-switch', attr: { role: 'group', 'aria-label': '统计内容' } });
  const tabButtons = tabs.map(([id, label]) => ({
    id,
    button: addButton(switcher, label, () => {
      if (tab === id) return;
      tab = id;
      render();
    }),
  }));
  const periods = toolbar.createDiv({ cls: 'sws-sr-switch', attr: { role: 'group', 'aria-label': '趋势区间' } });
  const rangeButtons = ranges.map(([id, text]) => {
    const button = addButton(periods, text, () => {
      if (range === id) return;
      range = id;
      render();
    });
    button.dataset.statsRange = id;
    return { id, button };
  });

  const status = createDetachedEl(doc, 'p');
  status.className = 'sws-sr-status';
  status.setAttribute('role', 'status');
  const grid = createDetachedEl(doc, 'div');
  grid.className = 'sws-sr-grid';
  const chart = grid.createEl('section', { cls: 'sws-sr-section sws-sr-chart' });
  const header = chart.createDiv('sws-sr-headline');
  const label = header.createDiv('sws-sr-metric');
  const title = label.createEl('h3');
  const total = label.createEl('strong', { cls: 'sws-sr-value' });
  if (!ports.toolbar) header.append(periods);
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
      executionIndex = focusIndex = undefined;
    }
    const calendarStart = statisticsCalendarStart(today);
    if (anchor && anchor < calendarStart) anchor = selected = undefined;
    // A 30-day window ending on January 1 still needs the last 29 days of December.
    const bounds = { start: addDateOnlyDays(calendarStart, -29)!, end: today };
    const window = statisticsTrendWindow(today, range, anchor);
    if (selected && (selected < window.start || selected > window.end)) selected = window.end;
    const day = selected ?? window.end;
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
    const metric = execution ? executionIndex : focusIndex?.status === 'ready' ? focusIndex.index : undefined;
    periods.hidden = !metric;
    if (!metric) {
      currentCalendar?.host.remove();
      currentCalendar = undefined;
      trend?.dispose();
      trend?.plot.remove();
      trend = undefined;
      grid.remove();
      status.setText(focusIndex?.status === 'error' ? '专注记录读取失败：' + focusIndex.message : '正在读取专注记录…');
      if (!panel.contains(status)) panel.append(status);
      return;
    }
    status.remove();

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
          title: `${today.slice(0, 4)} 年热力图`,
          formatValue: value => execution ? `${value} 项` : duration(value),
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
    const data = statisticsTrend(metric.valueAt, window);
    title.setText(execution ? '任务完成趋势' : '有效专注趋势');
    total.setText(execution ? `${data.total} 项` : duration(data.total));
    const series = execution ? data.trend : data.trend.map(point => ({ ...point, value: Number(point.value) / 60 }));
    trend = drawDeskChart(chart, series, window.end, window.length, execution ? '项' : '分钟', null, undefined, {
      date: day,
      initialSize,
      onSelect(date) {
        selected = date;
        calendar.select(date);
        showDetails(date, metric);
      },
    });

    showDetails(day, metric);
    if (hadPlotFocus) trend.plot.querySelector('svg')?.focus({ preventScroll: true });

    function showDetails(date: string, metric: NonNullable<typeof detailIndex>) {
      if (detailDay === date && detailIndex === metric) return;
      detailDay = date;
      detailIndex = metric;
      const taskId = (doc.activeElement as HTMLElement | null)?.dataset.statsTask;
      heading.setText(`${date} · ${execution ? '完成明细' : '专注明细'}`);
      detailBody.replaceChildren();
      if ('completedByDay' in metric) {
        const tasks = metric.completedByDay.get(date);
        if (!tasks?.length) {
          detailBody.createEl('p', { text: '当天未完成任务' });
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
        detailBody.createEl('p', { text: '当天无专注记录' });
        return;
      }
      const list = detailBody.createEl('ul');
      for (const record of records) {
        const row = list.createEl('li', { cls: 'sws-sr-session' });
        const started = new Date(record.session.startedAt);
        const time = formatDate(started) === date ? formatTime(started) : `${formatDate(started).slice(5)} ${formatTime(started)}`;
        row.createEl('time', { text: time, attr: { datetime: started.toISOString(), 'aria-label': '开始于 ' + time } });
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
