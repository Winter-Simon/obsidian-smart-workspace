import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';

export interface TodayProjectOption { id: string; name: string; icon?: string; tone?: string; color?: string }
export interface TodayProjectPickerOptions {
  projects: readonly TodayProjectOption[];
  value: string | null;
  compact?: boolean;
  /** Keep portalled choices inside the caller's modal focus boundary. */
  popupParent?: HTMLElement;
  onChange(value: string | null): void;
  onDismiss?(): void;
}

const openPickers = new WeakMap<readonly TodayProjectOption[], Set<() => void>>();

/** Refresh only already-open lists for this leaf; closed pickers read choices on open. */
export function refreshOpenProjectPickers(projects: readonly TodayProjectOption[]): void {
  openPickers.get(projects)?.forEach(refresh => refresh());
}

/** Accessible task project assignment. UI state only; command ownership stays with the presenter. */
export function mountTodayProjectPicker(host: HTMLElement, options: TodayProjectPickerOptions) {
  const doc = host.ownerDocument;
  const container = createDetachedEl(doc, 'div'); container.className = 'sws-p3-project-picker';
  host.append(container);
  const trigger = createDetachedEl(doc, 'button'); trigger.type = 'button';
  trigger.className = 'sws-p3-project-trigger'; trigger.setAttribute('aria-label', t('tasks.project'));
  trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false');
  const projectIcon = createDetachedEl(doc, 'span'); projectIcon.className = 'sws-r1-card-project-icon'; trigger.append(projectIcon);
  const label = createDetachedEl(doc, 'span'); label.className = 'sws-p3-project-label'; trigger.append(label);
  const list = createDetachedEl(doc, 'div'); list.className = 'sws-p3-project-options';
  list.classList.toggle('is-compact', options.compact === true);
  list.id = 'sws-project-options-' + (++nextProjectPickerId);
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', t('tasks.chooseProject'));
  trigger.setAttribute('aria-controls', list.id); list.hidden = true;
  container.append(trigger);
  (options.popupParent ?? doc.body).append(list); // Avoid clipping by the inspector or form.
  let current = options.value;
  let opened = false;
  const win = doc.defaultView!;
  const position = () => {
    if (!opened) return;
    const r = trigger.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, options.compact ? 248 : 220), win.innerWidth - 16);
    list.style.width = width + 'px';
    const below = Math.max(0, win.innerHeight - r.bottom - 8);
    const above = Math.max(0, r.top - 8);
    const placeBelow = below >= Math.min(list.scrollHeight, 300) || below >= above;
    const available = placeBelow ? below : above;
    const limit = Math.min(300, Math.max(40, available), win.innerHeight - 16);
    list.style.maxHeight = limit + 'px';
    const height = Math.min(list.scrollHeight, limit);
    list.style.left = Math.max(8, Math.min(win.innerWidth - width - 8, r.left)) + 'px';
    list.style.top = Math.max(8, Math.min(win.innerHeight - height - 8,
      placeBelow ? r.bottom + 5 : r.top - height - 5)) + 'px';
    if (options.compact) list.style.fontFamily = win.getComputedStyle(host).fontFamily;
    else list.style.font = win.getComputedStyle(host).font;
  };
  const items = () => {
    const available: TodayProjectOption[] = [{ id: '', name: t('tasks.noProject') }, ...options.projects];
    if (current && !available.some(item => item.id === current)) available.push({ id: current, name: current });
    return available;
  };
  const close = (restoreFocus = false, dismiss = true) => {
    if (!opened) return;
    openPickers.get(options.projects)?.delete(refresh);
    opened = false; list.hidden = true; trigger.setAttribute('aria-expanded', 'false');
    win.removeEventListener('resize', position);
    win.removeEventListener('scroll', position, true);
    if (restoreFocus) trigger.focus({ preventScroll: true });
    if (dismiss) options.onDismiss?.();
  };
  const update = (value: string | null) => {
    current = value;
    const item = items().find(item => item.id === (current ?? ''));
    label.textContent = item?.name ?? t('tasks.noProject');
    trigger.title = label.textContent;
    const info = options.projects.find(item => item.id === current);
    setIcon(projectIcon, info?.icon ?? 'folder-kanban');
    trigger.dataset.tone = info?.tone ?? 'violet';
    trigger.classList.toggle('has-project', Boolean(current));
    for (const option of Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')))
      option.setAttribute('aria-selected', String(option.dataset.projectId === (current ?? '')));
  };
  const focusOption = (option?: HTMLButtonElement) => {
    if (!option) return;
    option.focus({ preventScroll: true });
    const bounds = option.getBoundingClientRect();
    const frame = list.getBoundingClientRect();
    if (bounds.top < frame.top) list.scrollTop -= frame.top - bounds.top;
    else if (bounds.bottom > frame.bottom) list.scrollTop += bounds.bottom - frame.bottom;
  };
  const choose = (value: string) => {
    const next = value || null;
    close(true, next === current);
    if (next !== current) { update(next); options.onChange(next); }
  };
  const renderOptions = () => {
    list.replaceChildren();
    for (const item of items()) {
      const option = createDetachedEl(doc, 'button'); option.type = 'button';
      option.className = 'sws-p3-project-option'; option.dataset.projectId = item.id;
      option.setAttribute('role', 'option'); option.setAttribute('aria-selected', String(item.id === (current ?? '')));
      if (options.compact) {
        const icon = createDetachedEl(doc, 'span'); icon.className = 'sws-p3-project-option-icon';
        icon.setAttribute('aria-hidden', 'true');
        setIcon(icon, item.icon ?? (item.id ? 'folder-kanban' : 'folder'));
        option.append(icon);
      }
      const text = createDetachedEl(doc, 'span'); text.textContent = item.name; text.className = 'sws-p3-project-option-name'; option.append(text);
      if (item.id === (current ?? '')) {
        const check = createDetachedEl(doc, 'span'); check.className = 'sws-p3-project-option-check';
        setIcon(check, 'check'); option.append(check);
      }
      option.addEventListener('click', () => choose(item.id));
      list.append(option);
    }
  };
  const refresh = () => {
    const focused = list.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.projectId : undefined;
    renderOptions();
    position();
    if (focused !== undefined) focusOption(Array.from(list.children).find(el =>
      (el as HTMLElement).dataset.projectId === focused) as HTMLButtonElement | undefined);
  };
  const open = (index?: number) => {
    renderOptions();
    if (!openPickers.has(options.projects)) openPickers.set(options.projects, new Set());
    openPickers.get(options.projects)!.add(refresh);
    opened = true; list.hidden = false; trigger.setAttribute('aria-expanded', 'true');
    position(); win.addEventListener('resize', position); win.addEventListener('scroll', position, true);
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const selectedIndex = buttons.findIndex(option => option.dataset.projectId === (current ?? ''));
    focusOption(buttons[index ?? Math.max(0, selectedIndex)]);
  };
  trigger.addEventListener('click', () => opened ? close() : open());
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!opened) open(event.key === 'ArrowUp' ? items().length - 1 : undefined);
    } else if (event.key === 'Escape' && opened) {
      event.preventDefault(); event.stopPropagation(); close(true);
    }
  });
  list.addEventListener('keydown', event => {
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault(); event.stopPropagation();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      focusOption(buttons[next]);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation();
      const option = buttons[index]; if (option) choose(option.dataset.projectId ?? '');
    } else if (event.key === 'Tab') close();
  });
  const onPointerDown = (event: PointerEvent) => {
    if (opened && event.target instanceof doc.defaultView!.Node && !container.contains(event.target) && !list.contains(event.target)) close();
  };
  const onFocusIn = (event: FocusEvent) => {
    if (opened && event.target instanceof doc.defaultView!.Node && !container.contains(event.target) && !list.contains(event.target)) close();
  };
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('focusin', onFocusIn, true);
  update(current);
  return {
    open,
    close,
    update,
    trigger,
    list,
    dispose(retainView = false) {
      close(false, false);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('focusin', onFocusIn, true);
      list.remove();
      if (!retainView) container.remove();
    },
  };
}
let nextProjectPickerId = 0;
