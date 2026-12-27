import { createDetachedEl } from '../ui/create-detached-el';
import type { Todo } from '../todo/model';
import { formatDate } from '../utils/date';
import type { FocusWorkspacePort } from '../focus/workspace-bridge';
import { indexWriting, type WritingPort } from '../notes/writing-history';
import { t } from '../i18n/messages';
import { indexStatisticsFocus, indexStatisticsTasks } from './v1-insights';
import {
  focusSeries, previousPeriod, rangeToRestore, samePeriod, shift, taskSeries, writingSeries,
  type Category, type Period, type RangeSelection, type ReviewSeries,
} from './statistics-data';
import { amountText, metricTitle, statButton, totalText } from './statistics-format';
import { statisticsControls, choice, statsPopup } from './statistics-controls';
import type { Gestures, StatsHit } from './statistics-gesture';
import { annualHeatmap } from './statistics-heatmap';
import { trendPlot } from './statistics-trend';
import { chartAppearance, type StatisticsAppearance } from '../settings/statistics-appearance';
import { statisticsDetails } from './statistics-details';

type Ports = {
  now: () => Date;
  history: FocusWorkspacePort['confirmedHistory'];
  toolbar?: HTMLElement;
  appearance?: Partial<StatisticsAppearance>;
  writing?: WritingPort;
  openTask?: (todoId: string) => void;
};

function mount(panel: HTMLElement, ports: Ports) {
  const doc = panel.ownerDocument, win = doc.defaultView!;
  const page = createDetachedEl(doc,'div');
  page.className = 'sws-sr-page';
  const toolbar = ports.toolbar ?? page.createDiv();
  const status = page.createDiv({cls:'sws-sr-status', attr:{role:'status'}});
  const content = page.createDiv('sws-sr-content');
  const visuals = content.createDiv('sws-sr-visuals');
  const top = visuals.createDiv('sws-sr-overview');
  const summary = top.createDiv('sws-sr-summary');
  const metric = summary.createDiv('sws-sr-metric');
  const label = metric.createSpan();
  const unit = statButton(metric, 'sws-sr-unit', t('stats.review.selectUnit'), 'chevron-down');
  const figures = summary.createDiv('sws-sr-figures');
  const total = figures.createDiv('sws-sr-value');
  const breakdown = figures.createDiv('sws-sr-breakdown');
  const avg = breakdown.createDiv('sws-sr-average');
  avg.createSpan({text:t('stats.review.avg')});
  const average = avg.createSpan();
  const peak = breakdown.createDiv('sws-sr-peak');
  peak.createSpan({text:t('stats.review.peak')});
  const peakValue = peak.createSpan();
  function setReading(node: HTMLElement, metric: ReviewSeries['metric'], value: number | null) {
    const full = amountText(metric, value);
    const short = amountText(metric, value, true);
    node.setText(short);
    if (full !== short) {
      node.setAttribute('aria-label', full);
      node.title = full;
    } else {
      node.removeAttribute('aria-label');
      node.removeAttribute('title');
    }
  }
  const coverage = summary.createDiv('sws-sr-coverage');
  const calendar = top.createEl('section',{ cls:'sws-sr-calendar' });
  const chart = visuals.createDiv('sws-sr-chart');
  const detail = content.createEl('section',{ cls:'sws-sr-detail' });
  const tip = page.createDiv({ cls:'sws-sr-tip', attr:{ 'aria-hidden':'true' } });
  const tipDate = tip.createSpan();
  const tipAmount = tip.createEl('strong');
  const tipPrevious = tip.createEl('small');

  let today = formatDate(ports.now());
  const initial = () => ({ start:shift(today,-29), end:today });
  let range = initial(), year = +today.slice(0,4), rolling = true;
  let original: RangeSelection | undefined;
  let active = false, category: Category = 'tasks', books = false;
  let detailYear: number | undefined;
  let expanded = false, day: string | undefined, heat = true, compare = false, mean = false;
  let bars = false;
  let latest: readonly Todo[] = [];
  let current: ReviewSeries | undefined, tasks: ReviewSeries | undefined, focus: ReviewSeries | undefined;
  let writing: ReturnType<typeof indexWriting> | undefined;
  let unsubscribe: (() => void) | undefined, writingFrame = 0;
  let compact = false, awaitingSize = false;
  const highlighted: Element[] = [];
  function unlink() {
    for (const node of highlighted) node.classList.remove('is-linked');
    highlighted.length = 0;
  }
  function clear() {
    unlink();
    tip.classList.remove('is-visible');
    tip.style.removeProperty('left');
    tip.style.removeProperty('top');
  }
  function mark(hit?: StatsHit) {
    if (!hit || !active) return clear();
    const target = hit.node.getBoundingClientRect(), box = page.getBoundingClientRect();
    const scale = box.width / (page.offsetWidth || 1);
    const width = page.clientWidth, scroll = panel.scrollTop;
    unlink();
    const column = trend.forDay(hit.start);
    if (column) {
      highlighted.push(column.node);
      if (column.bar) highlighted.push(column.bar);
    }
    if (heat) highlighted.push(...map.highlight(hit));
    for (const el of highlighted) el.classList.add('is-linked');
    // Keep a single measured tooltip. Toggling [hidden] on each crossing
    // invalidates styles across the workspace before the next layout read.
    tipDate.textContent = hit.caption;
    if (tipAmount.textContent !== hit.value) tipAmount.textContent = hit.value;
    tipPrevious.textContent = hit.previous ?? '';
    tip.classList.add('is-visible');
    const left = (target.left + target.width / 2 - box.left) / scale;
    const y = (target.top - box.top) / scale + (hit.y ?? 0);
    const top = y - tip.offsetHeight - 8;
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0,Math.min(width-tw,left-tw/2)) + 'px';
    tip.style.top = (top < scroll ? y + (hit.y !== undefined ? 10 : target.height/scale+5) : top) + 'px';
  }
  const actions: Gestures = {
    select(value) {
      if (value.start === value.end) {
        showDay(value.start);
      } else change(value);
    },
    mark,
    preview(value, first, last) {
      controls.preview(value ?? range);
      if (heat) map.paint(value ?? range);
      if (first?.x !== undefined || !value) trend.brush(value, first, last);
    },
  };
  const map = annualHeatmap(calendar, actions, y => {
    year = y;
    clear();
    refreshCalendar();
  });
  const trend = trendPlot(chart, actions);
  const details = statisticsDetails(detail, panel, {
    task:ports.openTask, file:ports.writing && (path => ports.writing?.open(path)), day:showDay,
  },toggle);
  function showDay(date?: string) {
    if (!current) return;
    clear();
    expanded = true;
    day = date && (range.start !== date || range.end !== date) ? date : undefined;
    if (day && heat && +day.slice(0,4) !== year) {
      detailYear ??= year;
      year = +day.slice(0,4);
      refreshCalendar();
    } else if (!day && detailYear !== undefined) {
      year = detailYear;
      detailYear = undefined;
      refreshCalendar();
    } else map.select(day ?? (range.start === range.end ? range.start : undefined));
    details.update(current,range,today,true,day,true);
  }
  function toggle() {
    if (!current) return;
    expanded = !expanded;
    day = undefined;
    if (detailYear !== undefined) { year = detailYear; detailYear = undefined; refreshCalendar(); }
    map.select(range.start === range.end ? range.start : undefined);
    details.update(current,range,today,expanded,day,true);
  }
  function change(next: Period) {
    if (samePeriod(range,next)) return;
    if (original && samePeriod(original.range,next)) { back(); return; }
    original = rangeToRestore({ range, year: detailYear ?? year, rolling }, original);
    rolling = false;
    range = next;
    year = +range.end.slice(0,4);
    day = undefined;
    detailYear = undefined;
    expanded = range.start === range.end;
    redraw(true);
  }
  function back() {
    if (!original) return;
    ({ range, year, rolling } = original);
    original = day = undefined;
    detailYear = undefined;
    expanded = range.start === range.end;
    redraw(true);
  }

  const controls = statisticsControls(toolbar,page,{
    choose(value) {
      category = value;
      redraw(true);
    },
    range:change, back,
    options(menu,close) {
      const set = (action: () => void) => () => { close(); action(); };
      const group = menu.createDiv('sws-sr-menu-mode');
      choice(group,t('stats.review.line'),!bars,set(() => { bars = false; refreshChart(true); }), 'chart-line');
      choice(group,t('stats.review.bars'),bars,set(() => { bars = true; refreshChart(true); }), 'chart-column');
      const comparable = !!previousPeriod(range);
      choice(menu,t('stats.review.compare'),comparable && compare,set(() => {
        compare = !compare; refreshChart(true);
      })).disabled = !comparable;
      choice(menu,t('stats.review.mean'),mean,set(() => { mean = !mean; refreshChart(false); }));
      choice(menu,t('stats.review.heat'),heat,set(() => {
        heat = !heat; refreshCalendar();
      }));
    },
  });
  const closeUnits = statsPopup(page,unit,false,(menu,close) => {
    for (const files of [false,true]) {
      choice(menu,metricTitle(files ? 'documents' : 'characters'),files === books,() => {
        close();
        if (files !== books) { books = files; redraw(true); }
      });
    }
  });

  function refreshCalendar() {
    top.classList.toggle('without-heat', !heat);
    calendar.hidden = !heat;
    if (current && heat) map.update(current,range,year,today,compact,day ?? (range.start === range.end ? range.start : undefined));
  }
  function refreshChart(animate: boolean) {
    clear();
    if (current) trend.update(current,range,today,{bars,compare,mean,...chartAppearance(ports.appearance)},animate);
  }
  // A size container above every heatmap button made each synchronous
  // header measurement re-evaluate the entire year. Publish one measurement
  // for the whole page, including height changes when details are expanded.
  let measuredWidth = 0, measuredHeight = 0;
  function sizePage(width: number) {
    const height = panel.clientHeight;
    if (width === measuredWidth && height === measuredHeight) return;
    measuredWidth = width;
    measuredHeight = height;
    page.dataset.srLayout = width <= 465 ? 'tight' : width < 486 ? 'split' : width <= 660 ? 'stack' : 'wide';
    page.setCssProps({
      '--sr-width': width + 'px', '--sr-height': height + 'px',
      '--sr-day-radius': (width <= 880 ? 1.25 : width >= 1470 ? 3 : 2) + 'px',
    });
  }
  const observer = new ResizeObserver(() => {
    if (!active) return;
    const width = page.clientWidth;
    if (!width) return;
    if (awaitingSize) { redraw(false, width); return; }
    sizePage(width);
    const narrow = width < 486;
    if (narrow !== compact) {
      compact = narrow;
      refreshCalendar();
    }
    if (trend.needsSize()) refreshChart(false);
  });
  function read(): ReviewSeries | string {
    const bounds = { start:'1000-01-01', end:today };
    if (category === 'tasks') return tasks ??= taskSeries(indexStatisticsTasks(latest,bounds));
    if (category === 'focus') {
      if (focus) return focus;
      const result = ports.history();
      if (result.status !== 'ready') return result.status === 'loading' ? t('stats.review.loadingFocus')
        : t('stats.review.focusReadError',{error:result.message});
      return focus = focusSeries(indexStatisticsFocus(result.sessions,bounds));
    }
    const source = ports.writing?.read();
    if (!source) return t('writing.failure');
    writing ??= indexWriting(source,!!ports.writing?.includePaste());
    return writingSeries(writing,books);
  }
  function redraw(animate = false, width = page.clientWidth) {
    clear();
    controls.update(range,today,!!original);
    // Coming from Projects or Habits, the shared pane can still be hidden.
    // Wait for its first nonzero size instead of building two provisional
    // half-year grids and discarding them before the first desktop paint.
    awaitingSize = !width;
    if (awaitingSize) return;
    sizePage(width);
    const data = read();
    status.hidden = typeof data !== 'string';
    content.hidden = !status.hidden;
    if (typeof data === 'string') {
      current = undefined;
      status.setText(data);
      details.reset();
      return;
    }
    current = data;
    compact = width < 486;
    const result = data.summary(range);
    const note = category === 'notes';
    const name = metricTitle(data.metric);
    label.setText(name);
    metric.classList.toggle('is-selectable', note);
    unit.hidden = !note;
    if (note) unit.setAttribute('aria-label', name + ' · ' + t('stats.review.selectUnit'));
    totalText(total,data.metric,result.total);
    setReading(average,data.metric,result.average);
    setReading(peakValue,data.metric,data.dailyPeak(range));
    avg.title = t('stats.review.avgHint',{count:result.days}) + (note && books ? ' · ' + t('stats.review.filesHint') : '');
    coverage.hidden = !data.from || data.from < range.start;
    if (data.from) coverage.setText(t('stats.review.start',{date:data.from}));
    refreshCalendar();
    // Measure once the summary and calendar have claimed their share of the panel.
    refreshChart(animate);
    details.update(data,range,today,expanded,day);
  }
  function invalidateWriting() {
    writing = undefined;
    if (!writingFrame && active && category === 'notes') writingFrame = win.requestAnimationFrame(() => {
      writingFrame = 0;
      if (active && category === 'notes') redraw();
    });
  }
  return {
    update(todos: readonly Todo[]) {
      const now = formatDate(ports.now());
      const dateChanged = today !== now;
      if (dateChanged) {
        today = now;
        if (rolling) { range = initial(); year = +today.slice(0,4); }
        if (original?.rolling) { original.range = initial(); original.year = +today.slice(0,4); }
        tasks = focus = undefined;
      }
      const changed = latest !== todos;
      if (changed) { latest = todos; tasks = undefined; }
      panel.classList.add('sws-v1-statistics','sws-statistics-review');
      if (active && page.parentElement === panel && !dateChanged && !(changed && category === 'tasks')) return;
      if (!active) {
        active = true;
        unsubscribe = ports.writing?.subscribe(invalidateWriting);
        observer.observe(panel);
        observer.observe(page);
        observer.observe(chart);
        panel.addEventListener('scroll',clear,{passive:true});
      }
      if (page.parentElement !== panel) panel.replaceChildren(page);
      redraw();
    },
    refreshAppearance() { if (active) refreshChart(false); },
    refreshFocus() {
      focus = undefined;
      if (active && category === 'focus') redraw();
    },
    hide() {
      if (!active) return;
      active = false;
      clear();
      unsubscribe?.();
      unsubscribe = writing = current = undefined;
      if (writingFrame) win.cancelAnimationFrame(writingFrame);
      writingFrame = 0;
      observer.disconnect();
      panel.removeEventListener('scroll',clear);
      controls.close();
      closeUnits();
      details.reset();
      map.cancel();
      trend.cancel();
    },
  };
}

// The common Today shell constructs all route controllers at startup. Keep
// chart nodes, input listeners and projections lazy until Statistics is opened.
export function createStatisticsReview(panel: HTMLElement, ports: Ports) {
  let view: ReturnType<typeof mount> | undefined;
  return {
    update(todos: readonly Todo[]) { (view ??= mount(panel,ports)).update(todos); },
    refreshFocus() { view?.refreshFocus(); },
    refreshAppearance() { view?.refreshAppearance(); },
    hide() { view?.hide(); },
  };
}
