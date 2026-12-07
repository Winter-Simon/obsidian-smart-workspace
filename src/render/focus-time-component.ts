import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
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
  const icon = make('span', label, 'sws-focus-time-icon');
  icon.setAttribute('aria-hidden', 'true');
  setIcon(icon, 'clock');
  make('span', label, '', '专注');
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
    compactAmount.hidden = expanded;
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
      const text = hasTime ? formatFocusDuration(projection.minutes * 60)
        : projection.kind === 'loading' ? '读取中…' : projection.kind === 'error' ? '暂不可用' : '0m';
      const data = projection.kind === 'focus' && sessions ? taskFocusTimeline(sessions, now) : null;
      const next = JSON.stringify([text, projection, data]);
      if (next === signature) return;
      signature = next;

      compactAmount.textContent = projection.kind === 'manual' ? `${text} 手动` : text;
      amount.replaceChildren();
      if (hasTime || projection.kind === 'unrecorded') {
        for (const [, number, unit] of text.matchAll(/(\d+)([hm])/g)) {
          make('span', amount, 'sws-focus-time-number', number);
          make('span', amount, 'sws-focus-time-unit', unit);
        }
      } else amount.textContent = text;
      if (projection.kind === 'manual') make('span', amount, 'sws-focus-time-unit', '手动');
      amount.title = projection.kind === 'manual' ? '手动记录的实际用时（非 Focus）'
        : projection.kind === 'error' ? projection.message
        : projection.kind === 'focus' ? `${projection.sessionCount} 次已确认专注会话` : '尚无专注记录';
      compactAmount.title = amount.title;
      amount.dataset.kind = projection.kind;

      context.hidden = rail.hidden = ticks.hidden = !data;
      empty.hidden = Boolean(data);
      empty.textContent = projection.kind === 'loading' ? '正在读取专注记录…'
        : projection.kind === 'error' ? '专注记录暂不可用' : '尚无可展示的专注记录';
      date.hidden = !data?.latestDay;
      date.textContent = data?.latestDay ? data.day : '';
      count.textContent = projection.kind === 'focus' ? `${projection.sessionCount} 次` : '';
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
