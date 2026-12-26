import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';
import type { TodoProgressSummary } from '../todo/query-index';
import { createDetachedEl, createDetachedSvg } from '../ui/create-detached-el';

function metric(doc: Document, label: string, icon: string) {
  const item = createDetachedEl(doc, 'span');
  item.className = 'sws-today-metric';
  item.setAttribute('role', 'img');
  const mark = item.createSpan({ cls: 'sws-today-mark', attr: { 'aria-hidden': 'true' } });
  if (icon) setIcon(mark, icon);
  const caption = item.createSpan({ cls: 'sws-today-label', text: label });
  const value = item.createSpan({ cls: 'sws-today-value' });
  return { item, mark, caption, update(text: string, hint: string) {
    if (value.textContent !== text) value.textContent = text;
    if (item.getAttribute('aria-label') !== hint) item.setAttribute('aria-label', hint);
  } };
}

/** The counts and the weighted fraction are independent. Retain the same
 * nodes across projection updates so the header only fits changed text. */
export function createTodayHeaderSummary(doc: Document) {
  const focus = metric(doc, t('today.summaryFocusLabel'), 'timer');
  const done = metric(doc, t('today.summaryDoneLabel'), 'square-check');
  const progress = metric(doc, t('today.summaryProgressLabel'), '');
  focus.item.classList.add('sws-focus-header-total');
  const tasks = createDetachedEl(doc, 'span');
  tasks.className = 'sws-today-tasks';
  tasks.append(done.item, progress.item);
  const ring = createDetachedSvg(doc, 'svg');
  ring.classList.add('sws-today-progress-ring');
  ring.setAttribute('viewBox', '0 0 16 16');
  const circle = () => ring.createSvg('circle', { attr: { cx: '8', cy: '8', r: '6.25', pathLength: '100' } });
  circle();
  const arc = circle();
  arc.setAttribute('transform', 'rotate(-90 8 8)');
  progress.mark.append(ring);
  return {
    mounted: (context: HTMLElement) => focus.item.parentElement === context,
    mount(context: HTMLElement) {
      context.classList.add('is-today-summary');
      context.append(focus.item, tasks);
    },
    setFocus(text: string) { focus.update(text, t('focus.todayEffective') + ' ' + text); },
    setTasks(summary: TodoProgressSummary) {
      const { counted, completed } = summary;
      const empty = counted === 0;
      if (done.caption.hidden !== empty) {
        done.caption.hidden = empty;
        progress.item.hidden = empty;
      }
      if (empty) {
        done.update(t('today.summaryNoTasks'), t('today.summaryEmpty'));
        return;
      }
      const percent = Math.round(summary.progress * 100);
      done.update(completed + '/' + counted, t('today.summaryDone', { done: completed, total: counted }));
      progress.update(percent + '%', t('today.summaryProgress', { percent }));
      const dash = percent + ' 100';
      if (arc.getAttribute('stroke-dasharray') !== dash) arc.setAttribute('stroke-dasharray', dash);
    },
  };
}
