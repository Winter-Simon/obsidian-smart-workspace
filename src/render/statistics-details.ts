import { t } from '../i18n/messages';
import { formatDate, formatTime } from '../utils/date';
import { createDetachedEl } from '../ui/create-detached-el';
import { samePeriod, type Period, type ReviewSeries } from './statistics-data';
import { amountText, icon, rangeText, statButton } from './statistics-format';

type Open = { task?: (id: string) => void; file?: (path: string) => void; day: (date?: string) => void };

function* records(list: HTMLElement, data: ReviewSeries, period: Period, today: string, open: Open) {
  if ('documents' in data) {
    for (const file of data.documents(period)) {
      const row = list.createDiv('sws-sr-record');
      const name = file.path.split('/').at(-1)!.slice(0,-3);
      const folder = file.path.slice(0,-name.length-4);
      if (file.removed || !open.file) {
        row.createSpan({ text: name });
        if (file.removed) row.createSpan({ text: t('stats.review.removed'), cls: 'sws-sr-removed' });
      } else {
        const item = statButton(row, 'sws-sr-link', file.path);
        item.title = file.path;
        item.createSpan({ text: name });
        if (folder) item.createEl('small', { text: folder });
        item.onclick = () => open.file?.(file.path);
      }
      row.createSpan({ cls: 'sws-sr-amount', text: amountText('characters',file.count) });
      yield;
    }
    return;
  }
  for (let i = data.ordered.length - 1; i >= 0; i--) {
    const date = data.ordered[i];
    if (date > period.end) continue;
    if (date < period.start) break;
    if (period.start !== period.end) {
      const group = statButton(list, 'sws-sr-day', t('stats.review.dayDetails', { date }));
      group.dataset.statsDate = date;
      group.createEl('time', { text: rangeText({start: date, end: date}, today), attr: { datetime: date } });
      group.createSpan({ text: amountText(data.metric, data.valueAt(date)) });
      icon(group, 'chevron-right');
      group.onclick = () => open.day(date);
    }
    if ('tasks' in data) {
      for (const task of [...(data.tasks.get(date) ?? [])].sort((a,b) => b.at - a.at)) {
        const row = list.createDiv('sws-sr-record');
        row.createSpan({ cls: 'sws-sr-check', attr: { 'aria-hidden':'true' } });
        if (open.task) {
          const link = statButton(row, 'sws-sr-link', task.title);
          link.setText(task.title);
          link.dataset.statsTask = task.id;
          link.onclick = () => open.task?.(task.id);
        } else row.createSpan({ text: task.title });
        const stamp = new Date(task.at);
        row.createEl('time', { text: formatTime(stamp), attr: { datetime:stamp.toISOString() } });
        yield;
      }
    } else {
      for (const record of data.sessions.get(date) ?? []) {
        const row = list.createDiv('sws-sr-record');
        const stamp = new Date(record.session.startedAt);
        const time = (formatDate(stamp) === date ? '' : formatDate(stamp).slice(5) + ' ') + formatTime(stamp);
        row.createEl('time', { text: time, attr: { datetime:stamp.toISOString(), 'aria-label': t('stats.review.startedAt', {time}) } });
        row.createSpan({ text:record.session.subject });
        row.createSpan({ cls:'sws-sr-amount', text:amountText('focus',record.secondsByDate.get(date)!) });
        yield;
      }
    }
  }
}

/** A single scroll surface. Keep the already rendered period while drilling
 * into one day so returning never waits for another round of layout. */
export function statisticsDetails(host: HTMLElement, scroller: HTMLElement, open: Open, toggle: () => void) {
  const doc = host.ownerDocument, win = doc.defaultView!;
  const header = host.createDiv('sws-sr-detail-head');
  const context = header.createDiv('sws-sr-detail-context');
  const back = statButton(context,'sws-sr-return','','arrow-left');
  const destination = back.createSpan();
  back.onclick = () => open.day();
  const title = context.createSpan({ cls:'sws-sr-detail-title', attr:{ 'aria-live':'polite' } });
  const button = statButton(header,'sws-sr-toggle',t('stats.review.details'));
  const label = button.createSpan();
  icon(button,'chevron-down');
  button.onclick = toggle;
  type List = {
    root: HTMLElement; iterator: Generator; data: ReviewSeries; range: Period;
    scroll: number; count: number; focus?: HTMLElement;
  };
  let all: List | undefined, single: List | undefined;
  let frame = 0;
  function stop() {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
  }
  function reset() {
    stop();
    all?.root.remove();
    single?.root.remove();
    all = single = undefined;
    host.style.removeProperty('min-block-size');
  }
  function append(view: List) {
    frame = 0;
    const begin = win.performance.now();
    for (let i = 0; i < 64; i++) {
      if (view.iterator.next().done) {
        view.root.removeAttribute('aria-busy');
        if (!view.count) view.root.createDiv({ cls:'sws-sr-empty', text: t(!view.data.measure(view.range).days
          ? 'stats.review.unknown' : 'tasks' in view.data ? 'stats.review.emptyTasks'
            : 'sessions' in view.data ? 'stats.review.emptyFocus' : 'stats.review.emptyNotes') });
        return;
      }
      view.count++;
      if (i % 8 === 7 && win.performance.now() - begin > 4) break;
    }
    frame = win.requestAnimationFrame(() => append(view));
  }
  function make(data: ReviewSeries, range: Period, today: string): List {
    const root = createDetachedEl(doc, 'div');
    root.className = 'sws-sr-list';
    root.setAttribute('aria-busy', 'true');
    return { root, iterator: records(root, data, range, today, open), range, data, scroll: 0, count: 0 };
  }
  function update(data: ReviewSeries, range: Period, today: string, expanded: boolean, day?: string, reveal = false) {
    const keyboard = reveal && doc.activeElement?.matches(':focus-visible');
    const period = day ? { start:day, end:day } : range;
    const text = t(expanded ? 'stats.review.collapse' : 'stats.review.details');
    label.setText(text);
    button.setAttribute('aria-label', text);
    button.setAttribute('aria-expanded', String(expanded));
    host.classList.toggle('is-open', expanded);
    context.hidden = !expanded;
    back.hidden = !day;
    if (day) {
      const dates = rangeText(range,today);
      destination.setText(t('stats.review.periodDetails', { range: dates }));
      back.setAttribute('aria-label', t('stats.review.back', { range: dates }));
    }
    if (!expanded && !all && !single) return;
    const scroll = scroller.scrollTop;
    const offset = reveal || !expanded ? host.getBoundingClientRect().top - scroller.getBoundingClientRect().top : 0;
    if (!expanded) {
      reset();
      if (offset < 0) scroller.scrollTop = scroll + offset;
      return;
    }
    title.setText(rangeText(period,today) + ' · ' + amountText(data.metric,data.summary(period).total));
    if (all && (all.data !== data || !samePeriod(range,all.range))) reset();
    const returning = !day && single && all;
    // A very short single day can otherwise clamp a deeply scrolled page all
    // the way to the top before the detail heading can be anchored.
    if (day && offset < -1 && reveal) host.style.minBlockSize = scroller.clientHeight + 'px';
    if (!day) host.style.removeProperty('min-block-size');
    if (day && all?.root.isConnected) {
      all.scroll = scroll;
      const focused = doc.activeElement;
      if (focused && all.root.contains(focused)) all.focus = focused as HTMLElement;
      all.root.remove();
    }
    if (single && (!day || data !== single.data || !samePeriod(period,single.range))) {
      single.root.remove();
      single = undefined;
    }
    const view = day ? single ??= make(data,period,today) : all ??= make(data,period,today);
    if (view.root.parentElement !== host) {
      stop();
      host.appendChild(view.root);
      if (view.root.hasAttribute('aria-busy')) append(view);
    }
    if (returning) {
      scroller.scrollTop = returning.scroll;
      if (keyboard) (returning.focus ?? button).focus({preventScroll:true});
    } else if (reveal) {
      const until = Math.min(260, host.offsetHeight + 8, scroller.clientHeight * .6);
      scroller.scrollTop = scroll + (offset < 0 ? offset : Math.max(0, offset + until - scroller.clientHeight));
      if (keyboard) (day ? back : button).focus({preventScroll:true});
    } else if (scroll !== scroller.scrollTop) scroller.scrollTop = scroll;
  }
  return { update, reset };
}
