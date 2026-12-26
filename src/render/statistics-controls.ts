import { t } from '../i18n/messages';
import { daysIn, samePeriod, statisticsShortcuts, validPeriod, type Category, type Period } from './statistics-data';
import { icon, rangeText, statButton } from './statistics-format';

const categories = [
  ['tasks', 'navigation.tasks', 'circle-check-big'],
  ['focus', 'stats.review.focus', 'timer'],
  ['notes', 'stats.review.notes', 'square-pen'],
] as const;
const bound = (value: number) => Math.max(0, Math.min(value, categories.length - 1));

/** A critically damped thumb. Retargeting keeps position and velocity. Only
 * the thumb moves during a drag, the data changes once on release. */
function categorySwitch(host: HTMLElement, choose: (value: Category) => void) {
  const win = host.ownerDocument.defaultView!;
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
  const track = host.createDiv({ cls: 'sws-sr-switch sws-sr-tabs',
    attr: { role: 'group', 'aria-label': t('stats.review.content') } });
  const thumb = track.createSpan({ cls: 'sws-sr-thumb', attr: { 'aria-hidden': 'true' } });
  const buttons = categories.map(([id, key, glyph]) => {
    const b = statButton(track, 'sws-sr-tab', t(key), glyph);
    b.createSpan({ text: t(key) });
    b.dataset.statsMetric = id;
    return b;
  });
  let selected = 0, at = 0, target = 0, velocity = 0, frame = 0, then = 0, lit = -1;
  let ignoreClick = false;
  let drag: { pointer: number; slot: number; x: number; width: number; moved: boolean } | undefined;
  function draw() {
    thumb.style.transform = 'translate3d(' + (at * 100) + '%,0,0)';
    const near = Math.round(at);
    if (near === lit) return;
    lit = near;
    buttons.forEach((button, i) => button.classList.toggle('is-near', i === near));
  }
  function step(now: number) {
    frame = 0;
    // This is the analytic solution, so it stays stable across stalled
    // frames. Capping the elapsed time makes the thumb lag after a repaint.
    const dt = Math.max(0, now - then) / 1000, spring = 29;
    then = Math.max(then, now);
    const delta = at - target, decay = Math.exp(-spring * dt), c = velocity + spring * delta;
    at = bound(target + (delta + c * dt) * decay);
    velocity = (velocity - c * spring * dt) * decay;
    if (reduce.matches || (Math.abs(at - target) < .0007 && Math.abs(velocity) < .026)) {
      at = target;
      velocity = 0;
    } else frame = win.requestAnimationFrame(step);
    draw();
  }
  function travel(to: number, snap = false) {
    const next = bound(to);
    if (frame && next !== target) then = win.performance.now();
    target = next;
    if (snap || reduce.matches || (at === target && !velocity)) {
      if (frame) win.cancelAnimationFrame(frame);
      frame = velocity = 0;
      at = target;
      draw();
    } else if (!frame) {
      then = win.performance.now();
      frame = win.requestAnimationFrame(step);
    }
  }
  function commit(index: number, focus = false) {
    const changed = selected !== index;
    selected = index;
    buttons.forEach((b,i) => {
      b.setAttribute('aria-pressed', String(i === index));
      b.tabIndex = i === index ? 0 : -1;
    });
    travel(index);
    if (focus) buttons[index].focus({ preventScroll: true });
    if (changed) choose(categories[index][0]);
  }
  function cancel(snap = false) {
    drag = undefined;
    track.classList.remove('is-held');
    travel(selected, snap);
  }
  function finish(event: PointerEvent, cancelled: boolean) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const current = drag;
    const to = current.moved ? Math.round(bound(current.slot + (event.clientX - current.x) / current.width)) : current.slot;
    if (cancelled) { cancel(); return; }
    drag = undefined;
    track.classList.remove('is-held');
    ignoreClick = true;
    commit(to, true);
  }
  buttons.forEach((button, slot) => {
    button.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0 || drag) return;
      ignoreClick = false;
      drag = { pointer: e.pointerId, slot, x: e.clientX, width: button.getBoundingClientRect().width, moved: false };
      track.classList.add('is-held');
      button.setPointerCapture(e.pointerId);
      travel(slot);
    };
    button.onclick = e => { if (!ignoreClick || !e.detail) commit(slot); ignoreClick = false; };
  });
  track.onpointermove = e => {
    if (e.pointerId !== drag?.pointer) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    travel(drag.slot + dx / drag.width, true);
  };
  track.onpointerup = e => finish(e, false);
  track.onpointercancel = track.onlostpointercapture = e => finish(e, true);
  track.onkeydown = e => {
    if (e.key === 'Escape' && drag) { ignoreClick = true; cancel(); }
    else if (e.key === 'Home') commit(0, true);
    else if (e.key === 'End') commit(2, true);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') commit((selected + (e.key === 'ArrowLeft' ? 2 : 1)) % 3, true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  commit(0);
  return () => cancel(true);
}

type Close = (restore?: boolean) => void;
type Populate = (host: HTMLElement, close: Close) => void;

/** Invoker and native top layer keep outside-click, Escape, and focus
 * behaviour intact even when the header is inside a clipped split. */
export function statsPopup(host: HTMLElement, trigger: HTMLButtonElement, dates: boolean, populate: Populate) {
  const doc = host.ownerDocument;
  const panel = host.createDiv({ cls: 'sws-sr-pop' + (dates ? ' is-dates' : ''),
    attr: { popover: 'auto', role: dates ? 'dialog' : 'group', 'aria-label': trigger.ariaLabel ?? '' } });
  trigger.popoverTargetElement = panel;
  trigger.setAttribute('aria-expanded','false');
  if (dates) trigger.setAttribute('aria-haspopup','dialog');
  const open = () => panel.matches(':popover-open');
  const close: Close = (restore = true) => {
    if (open()) panel.hidePopover();
    if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
  };
  panel.addEventListener('beforetoggle', event => {
    const showing = event.newState === 'open';
    trigger.setAttribute('aria-expanded', String(showing));
    panel.classList.remove('is-positioned');
    if (!showing) return;
    panel.empty();
    populate(panel, close);
  });
  panel.addEventListener('toggle', () => {
    if (!open()) return;
    const rect = trigger.getBoundingClientRect(), client = doc.documentElement;
    const area = host.getBoundingClientRect();
    const edge = Math.max(6, area.left), end = Math.min(client.clientWidth - 6, area.right);
    const maxWidth = Math.max(0, end - edge);
    panel.style.maxWidth = maxWidth + 'px';
    const height = panel.offsetHeight;
    const start = Math.min(end - panel.offsetWidth, Math.max(edge, rect.left));
    const below = rect.bottom + 5;
    const top = below + height > client.clientHeight && rect.top > height + 5 ? rect.top - height - 5 : below;
    panel.setCssProps({ left: start + 'px', top: Math.max(5, Math.min(client.clientHeight - height - 5, top)) + 'px' });
    panel.classList.add('is-positioned');
    (panel.querySelector<HTMLElement>(dates ? 'input' : 'button[aria-pressed=true]') ??
      panel.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  });
  panel.onkeydown = e => {
    if (e.key === 'Escape') close();
    else if (!dates && ['ArrowUp', 'ArrowDown','Home','End'].includes(e.key)) {
      const options = Array.from(panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const i = options.findIndex(button => button === doc.activeElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 :
        (i + options.length + (e.key === 'ArrowDown' ? 1 : -1)) % options.length;
      options[next]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return () => close(false);
}

export function choice(panel: HTMLElement, label: string, checked: boolean | null, action: () => void) {
  const button = statButton(panel, 'sws-sr-choice', label);
  button.createSpan({ text: label });
  if (checked !== null) button.setAttribute('aria-pressed', String(checked));
  if (checked) icon(button, 'check');
  button.onclick = action;
  return button;
}

function datePicker(host: HTMLElement, period: Period, today: string, apply: (value: Period) => void, close: Close) {
  const quick = host.createDiv('sws-sr-quick');
  const ranges = statisticsShortcuts(today);
  const buttons = (['stats.thisWeek','stats.review.month','stats.review.lastMonth','stats.review.year'] as const)
    .map((key,i) => choice(quick, t(key), false, () => {
      start.value = ranges[i].start;
      end.value = ranges[i].end;
      validate();
    }));
  const fields = host.createDiv('sws-sr-fields');
  function field(name: string, value: string) {
    const label = fields.createEl('label', { text: name });
    const input = label.createEl('input', { attr: { type: 'date', min: '1000-01-01', max: today, 'aria-label': name } });
    input.value = value;
    input.oninput = validate;
    input.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); save.click(); }
    };
    return input;
  }
  const start = field(t('recurrence.startDate'), period.start);
  const end = field(t('recurrence.endDate'), period.end);
  const actions = host.createDiv('sws-sr-actions');
  const count = actions.createSpan({ attr: { 'aria-live': 'polite' } });
  choice(actions, t('notes.cancel'), null, () => close());
  const save = choice(actions, t('stats.review.apply'), null, () => {
    const value = read();
    if (!validPeriod(value,today)) return;
    close();
    apply(value);
  });
  const read = () => ({ start: start.value, end: end.value });
  function validate() {
    const value = read();
    save.disabled = !validPeriod(value,today);
    count.setText(save.disabled ? t(value.end && value.start > value.end ? 'stats.review.order' : 'stats.review.invalid')
      : t('stats.review.days', { count: daysIn(value) }));
    buttons.forEach((b,i) => b.setAttribute('aria-pressed', String(samePeriod(ranges[i],value))));
  }
  validate();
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
  const closeDate = statsPopup(popupHost, dates, true, (host,close) => datePicker(host, period, today, actions.range, close));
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
