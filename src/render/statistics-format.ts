import { setIcon } from 'obsidian';
import { uiLanguage } from '../i18n/language';
import { t } from '../i18n/messages';
import { formatFocusDuration } from '../focus/duration';
import type { Metric, Period } from './statistics-data';

const formatting = new Map<string, Intl.NumberFormat>();
const months = new Map<string, Intl.DateTimeFormat>();
export function numberText(n: number, precision = 1) {
  const key = uiLanguage() + precision;
  let format = formatting.get(key);
  if (!format) {
    format = new Intl.NumberFormat(uiLanguage(), { maximumFractionDigits: precision });
    formatting.set(key, format);
  }
  return format.format(n);
}
export function monthText(first: string) {
  const lang = uiLanguage();
  let formatter = months.get(lang);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' });
    months.set(lang, formatter);
  }
  return formatter.format(new Date(first));
}
export function rangeText({ start, end }: Period, today: string, terse = false) {
  const year = !terse && (start.slice(0,4) !== today.slice(0,4) || end.slice(0,4) !== today.slice(0,4));
  const stamp = (value: string) => value.slice(year ? 0 : 5).replaceAll('-', '/');
  return stamp(start) + (start === end ? '' : ' – ' + stamp(end));
}
export function metricTitle(metric: Metric) {
  return t(metric === 'tasks' ? 'stats.review.completed' : metric === 'focus' ? 'stats.review.focusTime'
    : metric === 'characters' ? 'stats.review.characters' : 'stats.review.documents');
}
function unit(metric: Metric, n: number) {
  if (n === 1) return t(metric === 'tasks' ? 'stats.review.oneItem' : metric === 'characters' ? 'stats.review.oneCharacter' : 'stats.review.oneFile');
  return t(metric === 'tasks' ? 'stats.review.itemUnit' : metric === 'characters' ? 'stats.review.chars' : 'stats.review.files');
}
export function amountText(metric: Metric, n: number | null, compact = false): string {
  if (n === null) return t('stats.review.unknown');
  if (metric === 'focus') {
    if (n > 0 && n < 1) return '<1 ' + t('stats.review.sec');
    const seconds = Math.round(n);
    if (compact && seconds >= 3600 && seconds % 3600)
      return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
    return formatFocusDuration(seconds);
  }
  // A sparse but covered period should never look like a recorded zero.
  const value = n > 0 && n < .01 ? '<0.01' : numberText(n, n < 1 ? 2 : 1);
  if (compact && uiLanguage() === 'en' && metric === 'characters') return value;
  return value + ' ' + unit(metric, n);
}
export function totalText(host: HTMLElement, metric: Metric, amount: number | null) {
  host.empty();
  host.classList.toggle('is-long', amount !== null && (metric === 'focus' ? amount >= 36000 : amount >= 100000));
  if (amount === null) { host.setText('—'); host.removeAttribute('aria-label'); return; }
  const add = (value: number, label: string) => {
    host.createSpan({ text: numberText(value) });
    host.createEl('small', { text: label });
  };
  if (metric !== 'focus') add(amount, unit(metric, amount));
  else {
    const hrs = Math.floor(amount / 3600), mins = Math.floor(amount / 60) % 60, seconds = Math.floor(amount) % 60;
    if (hrs) add(hrs, t('stats.review.hour'));
    if (mins) add(mins, t('stats.review.min'));
    if (!hrs && (seconds || !mins)) add(seconds, t('stats.review.sec'));
  }
  host.setAttribute('aria-label', amountText(metric, amount));
}

export function icon(parent: HTMLElement, name: string) {
  const el = parent.createSpan({ cls: 'sws-sr-icon', attr: { 'aria-hidden': 'true' } });
  setIcon(el, name);
  return el;
}
export function statButton(host: HTMLElement, cls: string, label: string, glyph?: string) {
  const button = host.createEl('button', { cls, attr: { type: 'button', 'aria-label': label } });
  if (glyph) icon(button, glyph);
  return button;
}
