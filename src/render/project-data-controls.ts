import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';
import { icon as addIcon, statButton } from './statistics-format';
import { choice, controlPopup } from './shared-popup';
import { slidingSegments } from './shared-segments';
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';

export function createProjectDataDialog(host: HTMLElement, size?: "wide") {
  const dialog = host.createEl("dialog", { cls: "sws-project-data-dialog sws-modal-surface" + (size ? " is-" + size : "") });
  const header = dialog.createDiv("sws-project-data-dialog-header");
  const title = header.createEl("h2");
  const close = header.createEl("button", { cls: "sws-project-data-tool", attr: { type: "button", "aria-label": t("settings.close"), title: t("settings.close") } });
  setIcon(close, "x");
  const body = dialog.createDiv("sws-project-data-dialog-body smart-workspace-modal");
  let anchor: HTMLElement | null = null;
  let fallback: HTMLElement | undefined;
  const dismiss = () => dialog.close();
  close.addEventListener("click", dismiss);
  // Consume only this layer. A bubbling Escape can otherwise navigate back
  // to the Markdown tab that opened a project task.
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.stopPropagation();
    if (event.isComposing) return;
    event.preventDefault();
    if (!close.disabled && !dialog.querySelector(':popover-open')) dismiss();
  });
  dialog.addEventListener("cancel", event => { if (close.disabled) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    const returnTo = anchor?.isConnected ? anchor : fallback;
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  });
  return {
    dialog, body, title, close: dismiss,
    setBusy(busy: boolean) { close.disabled = busy; },
    open(heading: string, trigger: HTMLElement, focus?: HTMLElement, returnFallback?: HTMLElement) {
      title.setText(heading);
      dialog.setAttribute("aria-label", heading);
      anchor = trigger;
      fallback = returnFallback;
      if (!dialog.open) dialog.showModal();
      (focus ?? close).focus({ preventScroll: true });
    },
  };
}

export function createProjectDataPopover(host: HTMLElement, className: string, minWidth = 160) {
  const field = host.closest('.sws-rule-field-value');
  field?.classList.add('has-choice');
  const root = host.createDiv('sws-project-data-choice');
  const trigger = statButton(root, 'sws-sr-trigger sws-project-choice-trigger', '');
  const caption = trigger.createSpan();
  addIcon(trigger, 'chevron-down').classList.add('sws-project-choice-chevron');
  const form = className !== 'sws-project-choice-options';
  const { panel, close } = controlPopup(root, trigger, {
    className: 'sws-project-popover ' + className, minWidth, form, role: form ? 'dialog' : 'group',
    alignEnd: !!field && !host.closest('.sws-project-setup-dialog'),
  });
  return { root, trigger, caption, panel, close: (restoreFocus = false) => close(restoreFocus) };
}

/** Callers own the contents, including any refresh in beforetoggle. */
export function createProjectActionMenu(host: HTMLElement, label: string, icon = 'ellipsis') {
  const trigger = statButton(host, 'sws-sr-trigger sws-sr-more', label, icon);
  const { panel, close } = controlPopup(host, trigger, {
    className: 'sws-sr-action-menu', role: 'menu', alignEnd: true,
  });
  return { trigger, panel, close };
}

export function projectSegments<T extends string>(host: HTMLElement, label: string,
  items: readonly { id: T; label: string }[], active: T, onChange: (id: T) => void) {
  const segments = slidingSegments(host, label, items, active, onChange);
  segments.track.classList.add('sws-project-segments');
  return { set: (id: T) => segments.set(id) };
}

/** A hidden input reflects value and disabled as attributes. Keep programmatic
 * writes synchronous and silent, and emit change only for a user edit. */
export function projectDateField(host: HTMLElement, label: string): HTMLInputElement {
  const input = host.createEl('input', { attr: { type: 'hidden', 'aria-label': label } });
  const trigger = statButton(host, 'sws-sr-trigger sws-sr-dates', label, 'calendar-days');
  const caption = trigger.createSpan();
  addIcon(trigger, 'chevron-down');
  let picker: SharedDatePickerHandle | undefined;
  const { panel, close } = controlPopup(host, trigger, {
    className: 'sws-sr-date-field', role: 'dialog', form: true, alignEnd: true,
    populate(panel, close) {
      picker = openSharedDatePicker({
        anchor: trigger, popupParent: panel, surface: 'embedded', dateInputLabel: label,
        currentDate: input.value || null, minDate: input.min || undefined, maxDate: input.max || undefined,
        clearLabel: input.required ? false : undefined,
        onConfirm(date) {
          close();
          const next = date ?? '';
          if (input.disabled || next === input.value) return;
          input.value = next;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        },
      });
    },
  });
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') { picker?.dispose(); picker = undefined; }
  });
  function sync() {
    if (picker) close(false);
    const text = input.value.replaceAll('-', '/') || t('date.chooseDate');
    caption.setText(text);
    trigger.setAttribute('aria-label', label + ' · ' + text);
    trigger.disabled = input.disabled;
  }
  Object.defineProperties(input, {
    value: {
      configurable: true,
      get: () => input.getAttribute('value') ?? '',
      set(value: string) { input.setAttribute('value', value ?? ''); sync(); },
    },
    disabled: {
      configurable: true,
      get: () => input.hasAttribute('disabled'),
      set(disabled: boolean) { input.toggleAttribute('disabled', disabled); sync(); },
    },
  });
  sync();
  return input;
}

export const projectJudgmentOptions = [['>=', '大于等于'], ['<=', '小于等于']] as const;
const legacyJudgmentLabels: Readonly<Record<string, string>> = { '>': '大于（旧规则）', '<': '小于（旧规则）', '=': '等于（旧规则）' };

/** Legacy values stay readable and survive unrelated edits, but are not new choices. */
export function createProjectDataChoice(host: HTMLElement, label: string, choices: readonly (readonly [string, string])[], legacyLabels?: Readonly<Record<string, string>>) {
  const { root, trigger, caption, panel, close } = createProjectDataPopover(host, 'sws-project-choice-options');
  panel.setAttribute('aria-label', label);
  const buttons = new Map<string, HTMLButtonElement>();
  let value = choices[0]?.[0] ?? '';
  const sync = () => {
    const text = choices.find(([key]) => key === value)?.[1] ?? legacyLabels?.[value] ?? '';
    caption.setText(text);
    trigger.setAttribute('aria-label', `${label} · ${text}`);
    for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === value));
  };
  for (const [key, text] of choices) {
    const button = choice(panel, text, key === value, () => {
      value = key;
      close(true);
      sync();
      root.dispatchEvent(new Event('change', { bubbles: true }));
    });
    buttons.set(key, button);
  }
  sync();
  return {
    root,
    get value() { return value; },
    set value(next: string) { value = buttons.has(next) || (legacyLabels && Object.hasOwn(legacyLabels, next)) ? next : choices[0]?.[0] ?? ''; close(); sync(); },
    set disabled(next: boolean) { trigger.disabled = next; if (next) close(); },
    addEventListener(type: 'change', listener: () => void) { root.addEventListener(type, listener); },
  };
}

export function createProjectJudgment(host: HTMLElement) {
  return createProjectDataChoice(host, '判定', projectJudgmentOptions, legacyJudgmentLabels);
}

/** Metadata is edited where it is read, rather than in a grid of input boxes. */
export function createProjectProperty(host: HTMLElement, title: string) {
  const row = host.createDiv('sws-rule-field');
  row.createSpan({ cls: 'sws-rule-field-label', text: title });
  return row.createDiv('sws-rule-field-value');
}
