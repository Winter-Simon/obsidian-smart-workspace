import { t } from '../i18n/messages';
import { samePeriod, shift, statisticsShortcuts, type Category, type Period } from './statistics-data';
import { customPeriodPicker } from './statistics-picker';
import { icon, rangeText, statButton } from './statistics-format';
import { choice, controlPopup, type ClosePopup as Close } from './shared-popup';
import { slidingSegments } from './shared-segments';

export { choice };

const categories = [
  ['tasks', 'navigation.tasks', 'circle-check-big'],
  ['focus', 'stats.review.focus', 'timer'],
  ['notes', 'stats.review.notes', 'square-pen'],
] as const;

function categorySwitch(host: HTMLElement, choose: (value: Category) => void) {
  const items = categories.map(([id, key, glyph]) => ({ id, label: t(key), glyph }));
  const { buttons, stop } = slidingSegments(host, t('stats.review.content'), items, 'tasks', choose);
  buttons.forEach((button, i) => { button.dataset.statsMetric = items[i].id; });
  return stop;
}

type Populate = (host: HTMLElement, close: Close, position: () => void) => void;

export function statsPopup(host: HTMLElement, trigger: HTMLButtonElement, dates: boolean, populate: Populate) {
  const { close } = controlPopup(host, trigger, {
    className: dates ? 'is-dates' : '', role: dates ? 'dialog' : 'group', boundary: host, alignEnd: dates,
    populate(panel, close, position) {
      panel.empty();
      panel.classList.remove('is-custom');
      populate(panel, close, position);
    },
  });
  return () => close(false);
}

function datePicker(host: HTMLElement, period: Period, today: string, apply: (value: Period) => void, close: Close, position: () => void) {
  const [week,month,last,year] = statisticsShortcuts(today);
  const recent = (count: number): [string,Period] =>
    [t('stats.review.recent',{count}), {start:shift(today,1-count),end:today}];
  const presets: [string,Period][] = [
    [t('stats.thisWeek'),week], recent(30), [t('stats.review.month'),month],
    [t('stats.review.lastMonth'),last], recent(90), [t('stats.review.year'),year],
  ];
  const save = (value: Period) => { close(); apply(value); };
  function shortcuts(restore = false) {
    host.empty();
    host.classList.remove('is-custom');
    const quick = host.createDiv('sws-sr-quick');
    const match = presets.findIndex(([,range])=>samePeriod(period,range));
    presets.forEach(([label,range],i)=>choice(quick,label,i===match,()=>save(range)));
    const custom = choice(host,t('stats.review.custom'),match<0,()=>{
      host.empty();
      host.classList.add('is-custom');
      customPeriodPicker(host,period,today,save,()=>close(),()=>shortcuts(true));
      position();
    });
    if (match>=0) icon(custom,'chevron-right');
    if (restore) { position(); custom.focus({preventScroll:true}); }
  }
  shortcuts();
}

export function statisticsControls(toolbar: HTMLElement, popupHost: HTMLElement, actions: {
  choose: (category: Category) => void; range: (period: Period) => void; back: () => void; options: Populate;
}) {
  toolbar.classList.add('sws-sr-toolbar');
  const stop = categorySwitch(toolbar, actions.choose);
  const controls = toolbar.createDiv('sws-sr-switch sws-sr-controls');
  const dates = statButton(controls, 'sws-sr-dates', t('stats.review.range'), 'calendar-days');
  const caption = dates.createSpan();
  icon(dates, 'chevron-down');
  const back = statButton(controls, 'sws-sr-back', t('stats.review.original'), 'undo-2');
  back.onclick = actions.back;
  back.title = t('stats.review.original');
  const more = statButton(controls, 'sws-sr-more', t('stats.review.more'), 'ellipsis');
  let period: Period, today: string;
  const closeDate = statsPopup(popupHost, dates, true, (host,close,position) => datePicker(host, period, today, actions.range, close, position));
  const closeMore = statsPopup(popupHost, more, false, actions.options);
  function show(range: Period) {
    const label = rangeText(range, today);
    const short = rangeText(range, today, true);
    if (caption.dataset.label !== label) {
      caption.dataset.label = label;
      caption.empty();
      for (const [i, date] of (range.start === range.end ? [range.start] : [range.start,range.end]).entries()) {
        if (i) caption.appendText(' – ');
        if (short !== label) caption.createSpan({ cls: 'sws-sr-year-prefix', text: date.slice(0,4) + '/' });
        caption.appendText(date.slice(5).replace('-', '/'));
      }
    }
    dates.setAttribute('aria-label', t('stats.review.startLabel', { range: label }));
    dates.title = label;
    dates.classList.toggle('has-year', label !== short);
  }
  return {
    preview: show,
    update(range: Period, now: string, undo: boolean) {
      period = range;
      today = now;
      back.hidden = !undo;
      show(range);
    },
    close() { closeDate(); closeMore(); stop(); },
  };
}
