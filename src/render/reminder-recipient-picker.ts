import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';

interface RecipientChoice { value: string; label: string; detail?: string }
let nextId = 0;

/** Select-only combobox inside the reminder dialog's focus and scroll boundary. */
export function mountReminderRecipientPicker(root: HTMLElement, onChoose: (value: string) => void) {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const append = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, className: string) => {
    const node = createDetachedEl(doc, tag); node.className = className; parent.append(node); return node;
  };
  const trigger = append(root, 'button', 'sws-reminder-recipient-trigger');
  trigger.type = 'button';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-label', t('reminder.chooseRecipient'));
  trigger.setAttribute('aria-expanded', 'false');
  const label = append(trigger, 'span', 'sws-reminder-recipient-value');
  const chevron = append(trigger, 'span', 'sws-reminder-recipient-icon');
  chevron.setAttribute('aria-hidden', 'true'); setIcon(chevron, 'chevron-down');
  const list = append(root, 'div', 'sws-reminder-recipient-options');
  list.id = `sws-reminder-recipients-${++nextId}`;
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', t('reminder.recipient'));
  list.setAttribute('popover', 'manual');
  list.hidden = true; trigger.setAttribute('aria-controls', list.id);
  let choices: readonly RecipientChoice[] = [], selected: string | null = null, active = -1;
  let items: HTMLElement[] = [];
  let search = '', lastKeyAt = 0;

  function highlight(index: number) {
    active = index;
    for (const [offset, option] of items.entries()) option.classList.toggle('is-active', offset === index);
    const option = items[index];
    if (option) {
      trigger.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    } else trigger.removeAttribute('aria-activedescendant');
  }
  function placeList() {
    const anchor = trigger.getBoundingClientRect();
    const scrollArea = root.closest('.sws-p3-reminder-dialog-content')?.getBoundingClientRect();
    const gap = 5, edge = 8;
    const viewportHeight = doc.documentElement.clientHeight;
    if (anchor.bottom <= Math.max(0, scrollArea?.top ?? 0) ||
        anchor.top >= Math.min(viewportHeight, scrollArea?.bottom ?? viewportHeight)) {
      close();
      return;
    }
    list.style.left = `${anchor.left}px`;
    list.style.width = `${anchor.width}px`;
    list.style.removeProperty('--sws-recipient-available-height');
    const below = viewportHeight - anchor.bottom - gap - edge;
    const above = anchor.top - gap - edge;
    const openAbove = below < list.offsetHeight && above > below;
    const available = openAbove ? above : below;
    list.style.setProperty('--sws-recipient-available-height', `${Math.max(0, available)}px`);
    list.style.top = `${openAbove ? anchor.top - gap - list.offsetHeight : anchor.bottom + gap}px`;
  }

  function followScroll(event: Event) {
    if (event.target instanceof win.Node && list.contains(event.target)) return;
    placeList();
  }

  function close() {
    if (list.hidden) return;
    if (list.matches(':popover-open')) list.hidePopover();
    list.hidden = true; active = -1; search = '';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
    doc.removeEventListener('pointerdown', outside, true);
    doc.removeEventListener('scroll', followScroll, true);
    win.removeEventListener('resize', placeList);
  }
  function outside(event: PointerEvent) {
    if (!event.composedPath().includes(root)) close();
  }
  function open(preferLast = false) {
    if (trigger.disabled) return;
    list.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    list.showPopover();
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('scroll', followScroll, true);
    win.addEventListener('resize', placeList);
    placeList();
    if (list.hidden) return;
    const index = choices.findIndex(choice => choice.value === selected);
    highlight(index >= 0 ? index : preferLast ? items.length - 1 : 0);
  }
  function choose(index: number) {
    const choice = choices[index];
    if (!choice || trigger.disabled) return;
    close();
    if (choice.value !== selected) onChoose(choice.value);
  }
  trigger.addEventListener('click', () => { if (list.hidden) open(); else close(); });
  trigger.addEventListener('blur', close);
  // Retain focus on the combobox while clicking an option.
  list.addEventListener('mousedown', event => {
    if ((event.target as Element).closest('[role="option"]')) event.preventDefault();
  });
  trigger.addEventListener('keydown', event => {
    if (event.key.length === 1 && event.key !== ' ' && !event.isComposing && !event.ctrlKey && !event.altKey && !event.metaKey) {
      if (list.hidden) open();
      const key = event.key.toLocaleLowerCase();
      const cycling = event.timeStamp - lastKeyAt <= 700 && search === key;
      search = cycling || event.timeStamp - lastKeyAt > 700 ? key : search + key;
      lastKeyAt = event.timeStamp;
      const start = active + (search.length === 1 ? 1 : 0);
      for (let i = 0; i < choices.length; i++) {
        const index = (start + i + choices.length) % choices.length;
        const { label, detail } = choices[index];
        if ([label, detail].some(text => text?.toLocaleLowerCase().startsWith(search))) { highlight(index); break; }
      }
      event.preventDefault();
      return;
    }
    if (list.hidden && !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    switch (event.key) {
      case 'Escape': close(); break;
      case 'ArrowDown': if (list.hidden) open(); else highlight(Math.min(active + 1, items.length - 1)); break;
      case 'ArrowUp': if (list.hidden) open(true); else highlight(Math.max(active - 1, 0)); break;
      case 'Home': if (list.hidden) open(); highlight(0); break;
      case 'End': if (list.hidden) open(true); highlight(items.length - 1); break;
      case 'Enter':
      case ' ': choose(active); break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
  });

  return {
    setChoices(next: readonly RecipientChoice[], value: string | null) {
      if (selected === value && next.length === choices.length && next.every((choice, index) =>
        choice.value === choices[index].value && choice.label === choices[index].label && choice.detail === choices[index].detail)) return;
      const activeValue = choices[active]?.value;
      choices = next; selected = value;
      const current = choices.find(choice => choice.value === value);
      label.textContent = current ? [current.label, current.detail].filter(Boolean).join(' · ') : t('reminder.confirmRecipient');
      label.title = label.textContent;
      list.replaceChildren();
      items = choices.map((choice, index) => {
        const option = append(list, 'div', 'sws-reminder-recipient-option');
        option.id = `${list.id}-${index}`;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(choice.value === selected));
        const copy = append(option, 'span', 'sws-reminder-recipient-copy');
        append(copy, 'span', 'sws-reminder-recipient-name').textContent = choice.label;
        if (choice.detail) append(copy, 'span', 'sws-reminder-recipient-detail').textContent = choice.detail;
        const check = append(option, 'span', 'sws-reminder-recipient-icon sws-reminder-recipient-check');
        check.setAttribute('aria-hidden', 'true'); setIcon(check, 'check');
        option.addEventListener('click', () => choose(index));
        return option;
      });
      if (!list.hidden) placeList();
      if (!list.hidden) {
        const index = choices.findIndex(choice => choice.value === (activeValue ?? value));
        highlight(Math.max(0, index));
      }
    },
    setDisabled(disabled: boolean) { if (disabled) close(); trigger.disabled = disabled; },
    dispose: close,
  };
}
