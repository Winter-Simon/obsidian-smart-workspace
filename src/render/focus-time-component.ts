import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { fillInspectorHeading } from './today-inspector-elements';
import { formatFocusDuration, taskFocusTimeline } from '../focus/time-projection';
import type { FocusSession } from '../focus/types';
import type { TodoActualTimeProjection } from './todo-actual-time';

let nextPanelId = 0;

export function mountInspectorFocusTime(host: HTMLElement) {
  const doc = host.ownerDocument;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, className = '', text = '') => {
    const element = createDetachedEl(doc, tag);
    element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  };
  host.classList.add('sws-focus-time-section');
  const toggle = make('button', host, 'sws-focus-time-heading');
  toggle.type = 'button';
  const label = make('span', toggle, 'sws-focus-time-heading-label');
  fillInspectorHeading(label, t('taskFocus.heading'), 'clock');
  const compactAmount = make('span', toggle, 'sws-focus-time-summary');
  const chevron = make('span', toggle, 'sws-focus-time-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  setIcon(chevron, 'chevron-down');

  const reveal = make('div', host, 'sws-focus-time-reveal');
  reveal.id = `sws-focus-time-panel-${++nextPanelId}`;
  toggle.setAttribute('aria-controls', reveal.id);
  const details = make('div', reveal, 'sws-focus-time-inner');
  const row = make('div', details, 'sws-focus-time-main');
  const amount = make('span', row, 'sws-p3-actual-time sws-focus-time-amount');
  const estimate = make('div', row, 'sws-p3-time-values sws-focus-time-estimate');
  const context = make('div', details, 'sws-focus-time-context');
  const date = make('span', context, 'sws-focus-time-date');
  const count = make('span', context, 'sws-focus-time-count');
  const rail = make('div', details, 'sws-focus-time-rail');
  const ticks = make('div', details, 'sws-focus-time-ticks');
  const empty = make('div', details, 'sws-focus-time-empty');

  let expanded = false;
  function sync() {
    host.dataset.focusExpanded = String(expanded);
    toggle.setAttribute('aria-expanded', String(expanded));
    compactAmount.hidden = expanded || !compactAmount.textContent;
    reveal.inert = !expanded;
    reveal.setAttribute('aria-hidden', String(!expanded));
  }
  toggle.addEventListener('click', () => {
    expanded = !expanded;
    sync();
  });
  sync();

  let signature = '';
  return {
    details,
    estimate,
    update(projection: TodoActualTimeProjection, sessions: readonly FocusSession[] | null, now: Date) {
      const hasTime = projection.kind === 'focus' || projection.kind === 'manual';
      const text = projection.kind === 'focus' ? formatFocusDuration(projection.seconds)
        : projection.kind === 'manual' ? formatFocusDuration(projection.minutes * 60)
        : projection.kind === 'loading' ? t('taskFocus.loading') : projection.kind === 'error' ? t('taskFocus.unavailable') : '';
      const data = projection.kind === 'focus' && sessions ? taskFocusTimeline(sessions, now) : null;
      const next = JSON.stringify([text, projection, data]);
      if (next === signature) return;
      signature = next;

      compactAmount.textContent = projection.kind === 'manual' ? `${text} ${t('taskFocus.manual')}` : text;
      amount.replaceChildren();
      amount.hidden = projection.kind === 'unrecorded';
      compactAmount.hidden = expanded || amount.hidden;
      if (hasTime) {
        for (const token of text.split(/(\d+)/).filter(Boolean)) {
          make('span', amount, /^\d+$/.test(token) ? 'sws-focus-time-number' : 'sws-focus-time-unit', token);
        }
      } else amount.textContent = text;
      if (projection.kind === 'manual') make('span', amount, 'sws-focus-time-unit', t('taskFocus.manual'));
      amount.title = projection.kind === 'manual' ? t('taskFocus.manualHelp')
        : projection.kind === 'error' ? projection.message
        : projection.kind === 'focus' ? t('taskFocus.confirmedCount', { count: projection.sessionCount }) : '';
      compactAmount.title = amount.title;
      amount.dataset.kind = projection.kind;

      context.hidden = rail.hidden = ticks.hidden = !data;
      empty.hidden = projection.kind !== 'loading' && projection.kind !== 'error';
      empty.textContent = projection.kind === 'loading' ? t('taskFocus.loadingHistory')
        : projection.kind === 'error' ? t('taskFocus.unavailableHistory') : '';
      date.hidden = !data?.latestDay;
      date.textContent = data?.latestDay ? data.day : '';
      count.textContent = projection.kind === 'focus' ? t('taskFocus.count', { count: projection.sessionCount }) : '';
      rail.replaceChildren();
      ticks.replaceChildren();
      if (data) {
        for (const block of data.blocks) {
          const element = make('span', rail, 'sws-focus-time-block');
          element.style.left = `${block.left}%`;
          element.style.width = `${block.width}%`;
          element.title = block.label;
        }
        for (const tick of data.ticks) make('span', ticks, '', tick);
      }
    },
  };
}
