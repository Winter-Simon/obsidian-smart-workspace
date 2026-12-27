import { uiDate, uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { startOfDateOnlyWeek } from '../utils/date';
import { daysIn, monthOf, shift, validPeriod, type Period } from './statistics-data';
import { icon, statButton } from './statistics-format';

const earliest = '1000-01-01';
const full = (day: string) => day.replaceAll('-','/');
const ordered = (a: string,b: string): Period => a <= b ? {start:a,end:b} : {start:b,end:a};
const limit = (day: string, today: string) => day.length !== 10 || day < earliest ? earliest : day > today ? today : day;
type Edge = 'start' | 'end';

/** A new selection has no end until the second click. Editing one end
 * retains the opposite anchor, even when crossing months or reversing. */
export function periodDraft(period: Period) {
  let start = period.start, end: string | undefined = period.end, edge: Edge | undefined;
  const preview = (day?: string): Period => {
    if (day && edge === 'end') return ordered(start,day);
    if (day && edge === 'start' && end) return ordered(end,day);
    return {start,end:end ?? start};
  };
  return {
    get start() { return start; }, get end() { return end; }, get edge() { return edge; },
    edit(value: Edge) { edge = value; },
    pick(day: string) {
      if (!edge || (edge === 'start' && !end)) {
        start = day; end = undefined; edge = 'end';
      } else {
        ({start,end} = preview(day));
        edge = undefined;
      }
    },
    preview,
  };
}

export function moveStatisticsMonth(day: string, direction: -1 | 1, today: string) {
  const month = monthOf(day);
  const next = limit(monthOf(shift(month,direction < 0 ? -1 : 32)),today);
  if (month === earliest && direction < 0) return earliest;
  const last = shift(monthOf(shift(next,32)),-1);
  const target = next.slice(0,8)+day.slice(8);
  return limit(target > last ? last : target,today);
}

export function customPeriodPicker(host: HTMLElement, initial: Period, today: string, apply: (range: Period)=>void,
  cancel: ()=>void, back: ()=>void) {
  const draft = periodDraft(initial);
  const body = host.createDiv('sws-sr-picker');
  const header = body.createDiv('sws-sr-picker-head');
  const returnButton = statButton(header,'sws-sr-picker-back',t('stats.review.quick'),'chevron-left');
  returnButton.appendText(t('stats.review.custom'));
  returnButton.onclick = back;
  const count = header.createSpan({attr:{'aria-live':'polite'}});
  const edges = body.createDiv('sws-sr-edges');
  const start = statButton(edges,'sws-sr-edge',t('recurrence.startDate'));
  icon(edges,'arrow-right');
  const end = statButton(edges,'sws-sr-edge',t('recurrence.endDate'));
  const navigation = body.createDiv('sws-sr-month-nav');
  const prev = statButton(navigation,'sws-sr-shift',t('calendar.previousMonth'),'chevron-left');
  const heading = navigation.createSpan({attr:{'aria-live':'polite'}});
  const next = statButton(navigation,'sws-sr-shift',t('calendar.nextMonth'),'chevron-right');
  const weekdays = body.createDiv({cls:'sws-sr-weekdays',attr:{'aria-hidden':'true'}});
  const monday = startOfDateOnlyWeek(today)!;
  for (let i=0;i<7;i++) weekdays.createSpan({text:uiDate(new Date(shift(monday,i)),{
    weekday:uiLanguage()==='zh-CN'?'narrow':'short',timeZone:'UTC',
  })});
  const grid = body.createDiv('sws-sr-month-days');
  const cells = Array.from({length:42},()=>statButton(grid,'sws-sr-date',''));
  const actions = body.createDiv('sws-sr-actions');
  const reset = statButton(actions,'sws-sr-choice',t('notes.cancel'));
  reset.setText(t('notes.cancel'));
  reset.onclick = cancel;
  const save = statButton(actions,'sws-sr-choice',t('stats.review.apply'));
  save.setText(t('stats.review.apply'));
  save.onclick = () => {
    const value = draft.preview();
    if (draft.end && validPeriod(value,today)) apply(value);
  };
  const noScroll = {preventScroll:true};
  let month = monthOf(initial.end);
  function paint(hover?: string) {
    const range = draft.preview(hover);
    const days = daysIn(range);
    count.setText(!draft.end && !hover ? t('stats.review.chooseEnd') :
      days === 1 ? t('stats.review.oneDay') : t('stats.review.days',{count:days}));
    save.disabled = !draft.end || !validPeriod(draft.preview(),today);
    for (const key of ['start','end'] as const) {
      const field = key === 'start' ? start : end;
      const label = t(key === 'start' ? 'recurrence.startDate' : 'recurrence.endDate');
      const value = draft[key];
      field.setText(value ? full(value) : label);
      field.setAttribute('aria-label',value ? label+' · '+full(value) : label);
      field.setAttribute('aria-pressed',String(draft.edge === key));
    }
    for (const cell of cells) {
      const day = cell.dataset.date!;
      cell.classList.toggle('is-between',day >= range.start && day <= range.end);
      cell.classList.toggle('is-start',day === range.start);
      cell.classList.toggle('is-end',day === range.end);
      cell.setAttribute('aria-pressed',String(day === draft.start || day === draft.end));
    }
  }
  function render(day: string, focus = false) {
    month = monthOf(day);
    const first = startOfDateOnlyWeek(month)!;
    heading.setText(uiDate(new Date(month),{month:'long',year:'numeric',timeZone:'UTC'}));
    prev.disabled = month === earliest;
    next.disabled = month === monthOf(today);
    for (const [i,cell] of cells.entries()) {
      // The first visible week of January 1000 may start in year 999.
      const date = shift(first.padStart(10,'0'),i).padStart(10,'0');
      cell.dataset.date = date;
      cell.setText(String(Number(date.slice(8))));
      cell.disabled = date < earliest || date > today;
      cell.classList.toggle('is-out',monthOf(date)!==month);
      cell.setAttribute('aria-label',full(date));
      if (date === today) cell.setAttribute('aria-current','date');
      else cell.removeAttribute('aria-current');
      cell.tabIndex = date === day ? 0 : -1;
    }
    paint();
    if (focus) cells.find(cell=>cell.tabIndex===0)?.focus(noScroll);
  }
  for (const key of ['start','end'] as const) {
    (key === 'start' ? start : end).onclick = e=>{
      draft.edit(key);
      render(draft[key] ?? draft.start,e.detail===0);
    };
  }
  prev.onclick = ()=>render(moveStatisticsMonth(month,-1,today));
  next.onclick = ()=>render(moveStatisticsMonth(month,1,today));
  for (const cell of cells) {
    cell.onclick = e=>{
      const day = cell.dataset.date!;
      draft.pick(day);
      render(day,e.detail===0);
      if (!e.detail && draft.end) save.focus(noScroll);
    };
    cell.onpointerenter = e=>{
      if (!cell.disabled && draft.edge && e.pointerType!=='touch') paint(cell.dataset.date);
    };
    cell.onkeydown = e=>{
      const day = cell.dataset.date!;
      const offset = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
      let target: string;
      if (offset) target = limit(shift(day,offset),today);
      else if (e.key==='PageUp'||e.key==='PageDown') target=moveStatisticsMonth(day,e.key==='PageUp'?-1:1,today);
      else return;
      e.stopPropagation();
      e.preventDefault();
      render(target,true);
    };
  }
  grid.onpointerleave = ()=>paint();
  body.onkeydown = e=>{
    if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); back(); }
  };
  render(initial.end,true);
}
