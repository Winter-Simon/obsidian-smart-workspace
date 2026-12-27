import { t } from '../i18n/messages';
import { dateOnlyOrdinal } from '../utils/date';
import { daysIn, monthOf, shift, type Period, type ReviewSeries } from './statistics-data';
import { amountText, monthText, statButton } from './statistics-format';
import { bindStatisticsGesture, type Gestures, type StatsHit } from './statistics-gesture';

function heatLevel(data: ReviewSeries, n: number | null) {
  if (n === null) return 'unknown';
  if (!n) return '0';
  const cuts = data.metric === 'focus' ? [2100,3900,5700] : data.metric === 'characters' ? [300,700,1100]
    : data.metric === 'documents' ? [1,2] : [1,3,5];
  return String(1 + Math.round(3 * cuts.filter(v => n > v).length / cuts.length));
}

export function annualHeatmap(host: HTMLElement, actions: Gestures, changeYear: (year: number) => void) {
  const years = host.createEl('select', { cls: 'sws-sr-years', attr: { 'aria-label': t('stats.review.changeYear') } });
  years.onchange = () => changeYear(Number(years.value));
  const grids = host.createDiv('sws-sr-grids');
  const gesture = bindStatisticsGesture(grids, true, actions);
  const days = new Map<string, StatsHit>();
  const months = new Map<string, HTMLButtonElement>();
  let stamp = '', yearsKey = '', point: string | undefined;
  let previous: ReviewSeries | undefined, selected: Period | undefined;
  function group(start: string, end: string, today: string) {
    const offset = ((dateOnlyOrdinal(start) + 3) % 7 + 7) % 7;
    const columns = Math.ceil((daysIn({ start, end }) + offset) / 7);
    const grid = grids.createDiv('sws-sr-heat-grid');
    grid.style.gridTemplateColumns = 'repeat(' + columns + ',minmax(0,1fr))';
    let i = offset;
    for (let day = start; day <= end && day <= today; day = shift(day, 1), i++) {
      const col = Math.floor(i / 7) + 1;
      if (day === monthOf(day)) {
        const label = monthText(day);
        const button = statButton(grid, 'sws-sr-month', t('stats.review.pickMonth', { month: day.slice(0,7) }));
        button.setText(label);
        button.style.gridArea = '1 / ' + col;
        const last = shift(monthOf(shift(day, 32)), -1);
        button.onclick = () => actions.select({ start: day, end: last < today ? last : today });
        months.set(day.slice(0,7),button);
      }
      const node = statButton(grid, 'sws-sr-square', day);
      if (col === columns) node.classList.add('is-last-column');
      node.style.gridArea = String(2 + i % 7) + ' / ' + col;
      node.dataset.heatmapDate = day;
      days.set(day, { node, start: day, end: day, caption: day, value: '' });
    }
  }
  function paint(range: Period) {
    if (selected?.start === range.start && selected.end === range.end) return;
    for (const [date, { node }] of days) {
      const outside = date < range.start || date > range.end;
      if (!selected || outside !== (date < selected.start || date > selected.end)) node.classList.toggle('is-away', outside);
    }
    for (const [month, node] of months) {
      node.classList.toggle('is-selected', month >= range.start.slice(0,7) && month <= range.end.slice(0,7));
    }
    selected = range;
  }
  function select(day?: string) {
    if (point) days.get(point)?.node.classList.remove('is-day');
    if (day) days.get(day)?.node.classList.add('is-day');
    point = day;
  }
  function update(data: ReviewSeries, range: Period, year: number, today: string, narrow: boolean, day?: string) {
    const earliest = Number(range.start.slice(0,4)), latest = Number(range.end.slice(0,4));
    const yearsStamp = earliest + '/' + latest;
    if (yearsKey !== yearsStamp) {
      yearsKey = yearsStamp;
      years.empty();
      years.hidden = earliest === latest;
      if (!years.hidden) for (let y = latest; y >= earliest; y--) years.createEl('option', { text: String(y) });
    }
    years.value = String(year);
    host.setAttribute('aria-label', t('stats.review.yearHeatmap', { year }));
    const key = [year,today,narrow].join('/');
    const focused = (host.ownerDocument.activeElement as HTMLElement | null)?.dataset.heatmapDate;
    if (key !== stamp) {
      stamp = key;
      previous = selected = undefined;
      grids.empty();
      days.clear();
      months.clear();
      if (narrow) {
        group(year + '-01-01', year + '-06-30', today);
        if (today >= year + '-07-01') group(year + '-07-01', year + '-12-31', today);
      } else group(year + '-01-01', year + '-12-31', today);
      const nodes = Array.from(days.values());
      const index = nodes.findIndex(item => item.start === (day ?? range.end));
      gesture.set(nodes, index < 0 ? nodes.length - 1 : index);
    }
    if (previous !== data) {
      for (const [date, hit] of days) {
        const value = data.valueAt(date);
        const level = heatLevel(data, value);
        if (level !== hit.node.dataset.level) hit.node.dataset.level = level;
        hit.value = amountText(data.metric, value);
        hit.node.setAttribute('aria-label', date + ' · ' + hit.value);
      }
      previous = data;
    }
    paint(range);
    select(day);
    if (focused && days.has(focused) && !host.contains(host.ownerDocument.activeElement)) {
      days.get(focused)?.node.focus({preventScroll:true});
    }
  }
  function highlight(range: Period) {
    if (range.start === range.end) {
      const hit = days.get(range.start);
      return hit ? [hit.node] : [];
    }
    const cells: HTMLButtonElement[] = [];
    for (const [date, hit] of days) {
      if (date >= range.start && date <= range.end) cells.push(hit.node);
    }
    return cells;
  }
  return { update, paint, select, highlight, cancel: gesture.cancel };
}
