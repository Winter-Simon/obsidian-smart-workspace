import { createDetachedEl } from "../ui/create-detached-el";
import { addDateOnlyDays } from '../utils/date';
import { t } from '../i18n/messages';
import { uiDate, uiLanguage } from '../i18n/language';
/** Shared month picker: presentation only. The caller owns all Todo commands. */
export interface SharedDatePickerOptions {
  anchor: HTMLElement;
  popupParent?: HTMLElement;
  currentDate: string | null;
  minDate?: string;
  maxDate?: string;
  granularity?: 'day' | 'month';
  onClose?(): void;
  /** Omit to keep the usual clear action; false for required dates. */
  clearLabel?: string | false;
  /** Embedded calendars delegate focus, positioning and dismissal to their parent popup. */
  surface?: 'flat' | 'embedded';
  dateInputLabel?: string;
  onConfirm(date: string | null): void;
}
export interface SharedDatePickerHandle {
  readonly popup: HTMLElement;
  close(restoreFocus?: boolean): void;
  dispose(): void;
}

const isDate = (value: string | null): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value + 'T00:00:00Z')) &&
  new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;

/** The task's calendar day follows the browser's local time, never UTC. */
const localToday = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export function openSharedDatePicker(options: SharedDatePickerOptions): SharedDatePickerHandle {
  const { anchor, currentDate, minDate, maxDate, granularity, clearLabel = t('date.clear'), surface, dateInputLabel } = options;
  const doc = anchor.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error('日期选择器必须挂载于活动文档');
  let disposed = false;
  let opened = true;
  const today = localToday();
  const embedded = surface === 'embedded';
  const limit = (day: string) => minDate && day < minDate ? minDate : maxDate && day > maxDate ? maxDate : day;
  const initial = limit(isDate(currentDate) ? currentDate : today);
  let month = initial.slice(0, 7);
  const popup = createDetachedEl(doc, 'div');
  popup.className = 'sws-shared-date-picker';
  if (surface === 'flat') popup.classList.add('sws-shared-date-picker-flat');
  popup.setAttribute('role', embedded ? 'group' : 'dialog');
  popup.setAttribute('aria-label', granularity === 'month' ? t('date.chooseMonth') : t('date.chooseDate'));
  popup.style.fontFamily = win.getComputedStyle(anchor).fontFamily;
  const swAccent = win.getComputedStyle(anchor).getPropertyValue("--smart-accent").trim();
  if (swAccent) popup.style.setProperty("--interactive-accent", swAccent);
  popup.tabIndex = -1;
  (options.popupParent ?? anchor.closest('dialog[open]') ?? doc.body).append(popup);
  const makeButton = (parent: HTMLElement, text: string, label: string, onClick: () => void) => {
    const button = createDetachedEl(doc, 'button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onClick);
    parent.append(button);
    return button;
  };
  const finish = (date: string | null) => {
    if (disposed || !opened) return;
    close(!embedded);
    options.onConfirm(date);
  };
  const position = () => {
    if (embedded || !opened || disposed) return;
    const r = anchor.getBoundingClientRect();
    const width = Math.max(0, Math.min(292, win.innerWidth - 16));
    popup.style.width = width + 'px';
    popup.style.maxHeight = Math.max(100, win.innerHeight - 16) + 'px';
    const height = Math.min(popup.scrollHeight, win.innerHeight - 16);
    popup.style.left = Math.max(8, Math.min(win.innerWidth - width - 8, r.left)) + 'px';
    popup.style.top = Math.max(8, Math.min(win.innerHeight - height - 8,
      win.innerHeight - r.bottom >= height + 8 ? r.bottom + 8 : r.top - height - 8)) + 'px';
  };
  const paint = () => {
    popup.replaceChildren();
    const head = createDetachedEl(doc, 'div');
    head.className = 'sws-shared-date-head';
    popup.append(head);
    if (granularity === 'month') {
      let year = Number(month.slice(0, 4));
      const field = createDetachedEl(doc, 'input');
      field.type = 'number'; field.min = '100'; field.max = '9999';
      field.setAttribute('aria-label', t('date.year'));
      const previous = makeButton(head, '‹', t('date.previousYear'), () => setYear(year - 1));
      head.append(field);
      const next = makeButton(head, '›', t('date.nextYear'), () => setYear(year + 1));
      const grid = createDetachedEl(doc, 'div');
      grid.className = 'sws-shared-date-grid sws-month-grid'; popup.append(grid);
      const monthDate = (m: number) => `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
      const buttons = Array.from({ length: 12 }, (_, i) =>
        makeButton(grid, uiDate(new Date(Date.UTC(year, i, 1)), { month: 'long', timeZone: 'UTC' }), '', () => finish(monthDate(i + 1))));
      function setYear(value: number, syncField = true) {
        if (!Number.isInteger(value) || value < 100 || value > 9999) return;
        year = value;
        if (syncField) field.value = String(year);
        previous.disabled = year === 100; next.disabled = year === 9999;
        buttons.forEach((button, i) => {
          const period = monthDate(i + 1).slice(0, 7);
          const selected = period === currentDate?.slice(0, 7);
          button.setAttribute('aria-label', uiDate(new Date(Date.UTC(year, i, 1)), { month: 'long', timeZone: 'UTC' }));
          button.classList.toggle('is-selected', selected);
          button.setAttribute('aria-pressed', String(selected));
        });
      }
      // Keep buttons mounted when the year input loses focus to a month click.
      field.oninput = () => setYear(field.valueAsNumber, false);
      field.onblur = () => { field.value = String(year); };
      field.onkeydown = e => {
        if (e.key !== 'Enter') return;
        e.preventDefault(); e.stopPropagation();
        if (field.validity.valid && field.value) buttons[0].focus();
      };
      setYear(year);
      const footer = createDetachedEl(doc, 'div'); footer.className = 'sws-shared-date-footer'; popup.append(footer);
      makeButton(footer, t('date.thisMonth'), t('date.thisMonth'), () => finish(today));
      position(); return;
    }
    if (dateInputLabel) {
      const form = createDetachedEl(doc, embedded ? 'div' : 'form');
      form.className = 'sws-shared-date-direct';
      const input = createDetachedEl(doc, 'input');
      input.type = 'text'; input.maxLength = 10; input.placeholder = 'YYYY-MM-DD';
      input.autocomplete = 'off'; input.spellcheck = false;
      input.value = isDate(currentDate) ? currentDate : '';
      input.setAttribute('aria-label', dateInputLabel);
      const error = createDetachedEl(doc, 'span');
      error.className = 'sws-shared-date-error'; error.setAttribute('role', 'status');
      function confirm() {
        const date = input.value.trim();
        if (!isDate(date) || (minDate && date < minDate) || (maxDate && date > maxDate)) {
          input.setAttribute('aria-invalid', 'true');
          error.textContent = t('date.invalid');
          input.focus({ preventScroll: true }); position();
          return;
        }
        finish(date);
      }
      input.addEventListener('input', () => {
        if (!input.hasAttribute('aria-invalid')) return;
        input.removeAttribute('aria-invalid'); error.textContent = ''; position();
      });
      form.append(input);
      const submit = createDetachedEl(doc, 'button');
      submit.type = embedded ? 'button' : 'submit';
      submit.textContent = t('date.confirm'); form.append(submit, error);
      if (embedded) {
        // The host can already be a form. Never submit it from the calendar.
        submit.onclick = confirm;
        input.onkeydown = event => {
          if (event.key !== 'Enter' || event.isComposing) return;
          event.preventDefault(); event.stopPropagation(); confirm();
        };
      } else form.addEventListener('submit', event => { event.preventDefault(); confirm(); });
      popup.append(form);
    }
    const shift = (delta: number) => {
      const date = new Date(month + '-01T00:00:00Z');
      date.setUTCMonth(date.getUTCMonth() + delta);
      month = date.toISOString().slice(0, 7);
      paint();
      const control = popup.querySelector<HTMLButtonElement>(delta < 0 ? '[aria-label="' + t('date.previousMonth') + '"]' : '[aria-label="' + t('date.nextMonth') + '"]');
      (control?.disabled ? popup.querySelector<HTMLButtonElement>('button:not(:disabled)') : control)
        ?.focus({ preventScroll: true });
    };
    const previous = makeButton(head, '‹', t('date.previousMonth'), () => shift(-1));
    previous.disabled = !!minDate && month <= minDate.slice(0, 7);
    const caption = createDetachedEl(doc, 'strong');
    caption.textContent = month.replace('-', ' / ');
    head.append(caption);
    makeButton(head, '›', t('date.nextMonth'), () => shift(1)).disabled = !!maxDate && month >= maxDate.slice(0, 7);
    const grid = createDetachedEl(doc, 'div');
    grid.className = 'sws-shared-date-grid';
    popup.append(grid);
    for (const day of ['planner.monday', 'planner.tuesday', 'planner.wednesday', 'planner.thursday', 'planner.friday', 'planner.saturday', 'planner.sunday'] as const) {
      const label = createDetachedEl(doc, 'span');
      const weekday = t(day);
      label.textContent = uiLanguage() === 'zh-CN' ? weekday.replace(/^周/, '') : weekday;
      label.setAttribute('aria-label', weekday);
      grid.append(label);
    }
    const first = new Date(month + '-01T00:00:00Z');
    const offset = (first.getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    for (let i = 0; i < offset; i++) grid.append(createDetachedEl(doc, 'span'));
    for (let day = 1; day <= days; day++) {
      const date = month + '-' + String(day).padStart(2, '0');
      const button = makeButton(grid, String(day), t('date.chooseDate') + ' ' + date, () => finish(date));
      button.dataset.date = date;
      button.classList.toggle('is-selected', date === currentDate);
      button.classList.toggle('is-today', date === today);
      button.disabled = (!!minDate && date < minDate) || (!!maxDate && date > maxDate);
      if (date === today) button.setAttribute('aria-current', 'date');
      if (date === currentDate) button.setAttribute('aria-pressed', 'true');
    }
    const enabled = Array.from(grid.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const selected = enabled.find(b => b.dataset.date === initial) ?? enabled[0];
    for (const b of enabled) b.tabIndex = b === selected ? 0 : -1;
    grid.onkeydown = event => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      const from = (event.target as HTMLElement).dataset.date;
      if (!from) return;
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      const next = event.key === 'Home' ? enabled[0]?.dataset.date :
        event.key === 'End' ? enabled.at(-1)?.dataset.date : offset ? addDateOnlyDays(from, offset) : null;
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      const date = limit(next);
      if (!isDate(date)) return;
      if (month !== date.slice(0, 7)) { month = date.slice(0, 7); paint(); }
      const target = popup.querySelector<HTMLButtonElement>('[data-date="' + date + '"]');
      if (!target) return;
      const previous = popup.querySelector<HTMLButtonElement>('[data-date][tabindex="0"]');
      if (previous) previous.tabIndex = -1;
      target.tabIndex = 0;
      target.focus();
    };
    if (clearLabel) {
      const footer = createDetachedEl(doc, 'div');
      footer.className = 'sws-shared-date-footer';
      popup.append(footer);
      makeButton(footer, clearLabel, clearLabel, () => finish(null));
    }
    position();
  };
  const outside = (event: PointerEvent) => {
    if (event.target instanceof win.Node && (popup.contains(event.target) || anchor.contains(event.target))) return;
    close();
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.stopPropagation();
    event.preventDefault();
    close(true);
  };
  function close(restoreFocus = false) {
    if (!opened) return;
    opened = false;
    doc.removeEventListener('pointerdown', outside, true);
    doc.removeEventListener('keydown', keydown, true);
    doc.defaultView?.removeEventListener('resize', position);
    doc.defaultView?.removeEventListener('scroll', position, true);
    popup.remove(); options.onClose?.();
    if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
  }
  function dispose() {
    if (disposed) return;
    close();
    disposed = true;
  }
  paint();
  if (embedded) return { popup, close, dispose };
  doc.addEventListener('pointerdown', outside, true);
  doc.addEventListener('keydown', keydown, true);
  win.addEventListener('resize', position);
  win.addEventListener('scroll', position, true);
  popup.focus({ preventScroll: true });
  return { popup, close, dispose };
}
