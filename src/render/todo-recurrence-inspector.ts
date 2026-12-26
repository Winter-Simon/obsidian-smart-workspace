import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { normalizeRecurrenceDraft, recurrenceSummary, type RecurrenceRule } from '../data/recurrence';
import type { TodoRecurrenceInfo } from '../todo/workspace-recurrence';
import { todayDateOnly } from '../utils/date';
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { fillInspectorHeading } from './today-inspector-elements';

interface RecurrenceInspectorOptions {
  read(): TodoRecurrenceInfo | null;
  save(rule: RecurrenceRule | null, expectedRevision: string[]): Promise<void>;
  scheduledDate(): string | null;
  now?: () => Date;
}

const modes = [['daily', 'recurrence.daily'], ['interval-days', 'recurrence.interval'], ['weekly', 'recurrence.weekly']] as const;
let nextPanelId = 0;

/** A row and an inline editor inside the existing Inspector, never a second rail. */
export function mountTodoRecurrenceInspector(parent: HTMLElement, options: RecurrenceInspectorOptions) {
  const doc = parent.ownerDocument;
  const create = <K extends keyof HTMLElementTagNameMap>(host: HTMLElement, tag: K, cls = '', text = '') => {
    const node = createDetachedEl(doc, tag); node.className = cls; node.textContent = text; host.append(node); return node;
  };
  const makeButton = (host: HTMLElement, cls: string, text = '') => {
    const button = create(host, 'button', cls, text); button.type = 'button'; return button;
  };
  const icon = (host: HTMLElement, name: string) => {
    const glyph = create(host, 'span', 'sws-p3-recurrence-icon');
    glyph.setAttribute('aria-hidden', 'true'); setIcon(glyph, name);
  };
  const actionIcon = (host: HTMLElement, label: string, glyph: string) => {
    const button = makeButton(host, `sws-r1-today-inspector-icon sws-p3-recurrence-${glyph}`);
    button.title = label; button.setAttribute('aria-label', label);
    setIcon(button, glyph);
    return button;
  };
  const root = create(parent, 'div', 'sws-p3-recurrence');
  const row = create(root, 'div', 'sws-p3-property sws-p3-recurrence-row');
  fillInspectorHeading(create(row, 'span'), t('recurrence.heading'), 'repeat');
  const toggle = makeButton(row, 'sws-p3-recurrence-trigger');
  const toggleLabel = create(toggle, 'span', 'sws-p3-recurrence-value');
  const status = create(root, 'span', 'sws-p3-recurrence-status');
  status.setAttribute('role', 'status');
  const reveal = create(root, 'div', 'sws-p3-recurrence-reveal');
  reveal.id = `sws-todo-recurrence-${++nextPanelId}`;
  const clip = create(reveal, 'div', 'sws-p3-recurrence-clip');
  const panel = create(clip, 'div', 'sws-p3-recurrence-panel');
  toggle.setAttribute('aria-controls', reveal.id);
  setExpanded(false);
  let picker: SharedDatePickerHandle | null = null;
  let busy = false, disposed = false;

  function refresh() {
    const info = options.read();
    root.hidden = !info;
    if (!info) closeEditor(false);
    const summary = info?.rule ? recurrenceSummary(info.rule) : t('recurrence.none');
    toggleLabel.textContent = busy ? t('recurrence.saving') : summary;
    toggle.setAttribute('aria-label', busy ? t('recurrence.savingDescription') :
      info?.nextDate ? t('recurrence.describeNext', { summary, date: info.nextDate }) : t('recurrence.describe', { summary }));
    toggle.title = !busy && info?.nextDate ? t('recurrence.next', { date: info.nextDate }) : '';
    return info;
  }

  function setExpanded(open: boolean) {
    toggle.setAttribute('aria-expanded', String(open));
    reveal.dataset.open = String(open);
    reveal.inert = !open;
    reveal.setAttribute('aria-hidden', String(!open));
  }

  function closeEditor(restoreFocus = true) {
    picker?.dispose(); picker = null;
    if (restoreFocus && !disposed) toggle.focus({ preventScroll: true });
    setExpanded(false);
  }

  function openEditor(focusMode: boolean) {
    const info = options.read(); if (!info) return;
    const today = todayDateOnly(options.now?.());
    const scheduled = options.scheduledDate();
    const anchorDate = scheduled && scheduled > today ? scheduled : today;
    const initial = info.rule ?? normalizeRecurrenceDraft({ kind: 'daily', anchorDate }, today);
    // Existing workday rules remain intact until the user explicitly chooses a different mode.
    const draft = { ...initial, weekdays: [...initial.weekdays] };
    panel.replaceChildren();
    setExpanded(true);

    const fields = create(panel, 'fieldset', 'sws-p3-recurrence-fields');
    const modeGroup = create(fields, 'div', 'sws-p3-recurrence-modes');
    modeGroup.setAttribute('role', 'radiogroup');
    modeGroup.setAttribute('aria-label', t('recurrence.mode'));
    let selectedMode: HTMLInputElement | undefined;
    for (const [value, label] of modes) {
      const option = create(modeGroup, 'label');
      const radio = create(option, 'input');
      radio.type = 'radio'; radio.name = reveal.id; radio.value = value;
      radio.checked = draft.kind === value;
      if (radio.checked) selectedMode = radio;
      create(option, 'span', '', t(label));
      radio.addEventListener('change', () => { if (radio.checked) { draft.kind = value; syncMode(); } });
    }

    const intervalRow = create(fields, 'label', 'sws-p3-property sws-p3-recurrence-field');
    create(intervalRow, 'span', '', t('recurrence.intervalLabel'));
    const intervalValue = create(intervalRow, 'span', 'sws-p3-recurrence-interval');
    const interval = create(intervalValue, 'input');
    interval.type = 'number'; interval.min = '1'; interval.max = '3660'; interval.step = '1';
    interval.value = String(draft.interval); interval.setAttribute('aria-label', t('recurrence.intervalLabel'));
    interval.addEventListener('input', () => { draft.interval = Number(interval.value); });
    const unit = create(intervalValue, 'span');

    const weekRow = create(fields, 'div', 'sws-p3-recurrence-week-row');
    create(weekRow, 'span', 'sws-p3-recurrence-week-label', t('recurrence.weekdays'));
    const weekdays = create(weekRow, 'div', 'sws-p3-recurrence-weekdays');
    weekdays.setAttribute('role', 'group'); weekdays.setAttribute('aria-label', t('recurrence.weekdays'));
    const weekdayKeys = ['planner.monday', 'planner.tuesday', 'planner.wednesday', 'planner.thursday', 'planner.friday', 'planner.saturday', 'planner.sunday'] as const;
    weekdayKeys.forEach((key, index) => {
      const label = t(key);
      const day = index + 1;
      const button = makeButton(weekdays, '', label);
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', String(draft.weekdays.includes(day)));
      button.addEventListener('click', () => {
        const selected = draft.weekdays.includes(day);
        draft.weekdays = selected ? draft.weekdays.filter(item => item !== day) : [...draft.weekdays, day];
        button.setAttribute('aria-pressed', String(!selected));
      });
    });
    function syncMode() {
      intervalRow.hidden = draft.kind !== 'interval-days' && draft.kind !== 'weekly';
      unit.textContent = draft.kind === 'weekly' ? t('recurrence.weekUnit') : t('recurrence.dayUnit');
      weekRow.hidden = draft.kind !== 'weekly';
    }
    syncMode();

    const addDate = (label: string, readDate: () => string | null, changeDate: (date: string | null) => void,
      clearLabel: string | false) => {
      const field = create(fields, 'div', 'sws-p3-property sws-p3-recurrence-field');
      create(field, 'span', '', label);
      const button = makeButton(field, 'sws-p3-recurrence-trigger sws-p3-recurrence-date');
      icon(button, 'calendar-days');
      const caption = create(button, 'span', 'sws-p3-recurrence-value');
      button.setAttribute('aria-haspopup', 'dialog');
      const paint = () => {
        const date = readDate();
        caption.textContent = date ?? t('recurrence.indefinite');
        button.setAttribute('aria-label', `${label}: ${caption.textContent}`);
        button.classList.toggle('is-unset', !date);
      };
      button.addEventListener('click', () => {
        picker?.dispose();
        picker = openSharedDatePicker({ anchor: button, currentDate: readDate(), clearLabel, surface: 'flat', onConfirm: date => {
          if (date !== readDate()) { changeDate(date); paint(); }
        } });
      });
      paint();
    };
    addDate(t('recurrence.startDate'), () => draft.activeFrom ?? draft.anchorDate, date => {
      if (date) { draft.activeFrom = date; draft.anchorDate = date; }
    }, false);
    addDate(t('recurrence.endDate'), () => draft.activeUntil ?? null, date => { draft.activeUntil = date ?? undefined; }, t('recurrence.clearEnd'));

    const feedback = create(panel, 'p', 'sws-p3-recurrence-feedback');
    feedback.setAttribute('role', 'alert');
    const actions = create(panel, 'div', 'sws-p3-recurrence-actions');
    const stop = info.rule ? makeButton(actions, 'sws-p3-recurrence-stop', t('recurrence.stop')) : null;
    const cancel = actionIcon(actions, t('create.cancel'), 'x');
    const save = actionIcon(actions, t('recurrence.save'), 'check');
    cancel.addEventListener('click', () => closeEditor());
    const submit = async (trigger: HTMLButtonElement, readRule: () => RecurrenceRule | null) => {
      if (busy || disposed) return;
      feedback.textContent = '';
      let rule: RecurrenceRule | null;
      const showError = (error: unknown) => {
        feedback.textContent = error instanceof Error ? error.message : t('recurrence.failed');
      };
      try { rule = readRule(); }
      catch (error) { showError(error); return; }

      busy = true;
      const restoreFocus = panel.contains(doc.activeElement);
      closeEditor(restoreFocus);
      toggle.setAttribute('aria-disabled', 'true');
      status.textContent = t('recurrence.saving');
      refresh();
      try {
        await options.save(rule, info.revision);
        if (!disposed) status.textContent = t('recurrence.saved');
      } catch (error) {
        if (!disposed && !root.hidden) {
          setExpanded(true);
          showError(error);
          if (doc.activeElement === toggle) trigger.focus({ preventScroll: true });
        }
        if (!disposed) status.textContent = '';
      } finally {
        busy = false;
        if (!disposed) { toggle.removeAttribute('aria-disabled'); refresh(); }
      }
    };
    save.addEventListener('click', () => { void submit(save, () => normalizeRecurrenceDraft(draft, today)); });
    stop?.addEventListener('click', () => { void submit(stop, () => null); });
    if (focusMode) (selectedMode ?? modeGroup.querySelector('input'))?.focus({ preventScroll: true });
  }

  toggle.addEventListener('click', event => { if (!busy) (reveal.inert ? openEditor(event.detail === 0) : closeEditor()); });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || reveal.inert || busy) return;
    event.stopPropagation(); event.preventDefault(); closeEditor();
  });
  refresh();
  return { refresh, dispose(retainView = false) {
    disposed = true;
    picker?.dispose(); picker = null;
    if (!retainView) root.remove();
  } };
}
