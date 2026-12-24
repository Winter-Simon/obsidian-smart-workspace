import { t } from '../i18n/messages';
import { createDetachedEl } from "../ui/create-detached-el";
import { setIcon } from 'obsidian';

export function fillInspectorHeading(host: HTMLElement, name: string, icon: string): HTMLSpanElement {
  host.classList.add('sws-inspector-heading');
  const symbol = createDetachedEl(host.ownerDocument, 'span');
  symbol.className = 'sws-r1-today-detail-section-icon';
  symbol.setAttribute('aria-hidden', 'true');
  setIcon(symbol, icon);
  const label = createDetachedEl(host.ownerDocument, 'span');
  label.textContent = name;
  host.append(symbol, label);
  return label;
}

/** Original Inspector section structure; no task model or writer dependency. */
export function createTodayInspectorSection(parent: HTMLElement, name: string, icon: string, subtitle = ''): HTMLDetailsElement {
  const doc = parent.ownerDocument;
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, host: HTMLElement, cls = '', text = ''): HTMLElementTagNameMap[K] => {
    const node = createDetachedEl(doc, tag); node.className = cls; node.textContent = text; host.append(node); return node;
  };
  const card = element('details', parent, 'sws-r1-today-detail-section'); card.open = true; card.dataset.sectionName = name;
  const heading = element('summary', card, 'sws-r1-today-detail-section-head');
  const label = fillInspectorHeading(heading, name, icon);
  label.dataset.swsSectionLabel = 'true';
  if (subtitle) element('span', heading, 'sws-r1-today-detail-section-extra', subtitle);
  const chevron = element('span', heading, 'sws-r1-today-section-chevron'); chevron.setAttribute('aria-hidden', 'true'); setIcon(chevron, 'chevron-down');
  return card;
}
export interface TodayInspectorChildRowState {
  title: string;
  completed: boolean;
  depth?: number;
  canComplete?: boolean;
  canEdit?: boolean;
  canMove?: boolean;
  canDelete?: boolean;
  moveUpDisabled?: boolean;
  moveDownDisabled?: boolean;
}

export interface TodayInspectorChildRowElements {
  element: HTMLDivElement;
  toggle: HTMLButtonElement;
  titleInput: HTMLInputElement | null;
  moveUp: HTMLButtonElement;
  moveDown: HTMLButtonElement;
  remove: HTMLButtonElement;
  update(state: TodayInspectorChildRowState): void;
}


/** Command-agnostic Inspector row interactions. Project and Today supply the
 * canonical Todo command callbacks; this bridge owns keyboard/focus listeners. */
export interface TodayInspectorChildRowCallbacks {
  onToggle(): void;
  onMove(direction: -1 | 1): void;
}
export interface TodayInspectorChildRowBehavior {
  dispose(): void;
}
export function bindTodayInspectorChildRowBehavior(
  parts: Pick<TodayInspectorChildRowElements, 'element' | 'toggle'>,
  callbacks: TodayInspectorChildRowCallbacks
): TodayInspectorChildRowBehavior {
  const toggle = () => callbacks.onToggle();
  const keyboard = (event: KeyboardEvent) => {
    if (event.target !== parts.element || event.isComposing ||
      !event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    event.stopPropagation();
    callbacks.onMove(event.key === 'ArrowUp' ? -1 : 1);
  };
  parts.toggle.addEventListener('click', toggle);
  parts.element.addEventListener('keydown', keyboard);
  return {
    dispose() {
      parts.toggle.removeEventListener('click', toggle);
      parts.element.removeEventListener('keydown', keyboard);
    },
  };
}
/** Shared legacy Today child-row DOM. Adapters own every business action. */
export function createTodayInspectorChildRow(parent: HTMLElement, initial: TodayInspectorChildRowState): TodayInspectorChildRowElements {
  const doc = parent.ownerDocument;
  const row = createDetachedEl(doc, 'div');
  row.className = 'sws-r1-today-detail-child';
  parent.append(row);

  const makeIconButton = (icon: string, className: string): HTMLButtonElement => {
    const button = createDetachedEl(doc, 'button');
    button.type = 'button';
    button.className = `sws-r1-today-inspector-icon ${className}`.trim();
    setIcon(button, icon);
    row.append(button);
    return button;
  };

  const toggle = makeIconButton('circle', 'sws-child-completion-control');
  let titleInput: HTMLInputElement | null = null;
  let titleText: HTMLSpanElement | null = null;
  if (initial.canEdit) {
    titleInput = createDetachedEl(doc, 'input');
    titleInput.type = 'text';
    titleInput.className = 'sws-r1-today-child-inline-title';
    titleInput.maxLength = 500;
    row.append(titleInput);
  } else {
    titleText = createDetachedEl(doc, 'span');
    row.append(titleText);
  }
  const moveUp = makeIconButton('chevron-up', 'sws-r1-today-child-move');
  const moveDown = makeIconButton('chevron-down', 'sws-r1-today-child-move');
  const remove = makeIconButton('trash-2', 'sws-r1-today-delete-child');

  const update = (state: TodayInspectorChildRowState): void => {
    row.classList.toggle('is-complete', state.completed);
    row.style.paddingInlineStart = state.depth === undefined ? '' : `${Math.max(0, state.depth - 1) * 11}px`;
    toggle.title = t(state.completed ? 'tasks.reopen' : 'tasks.complete', { task: state.title });
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', String(state.completed));
    toggle.disabled = state.canComplete === false;
    setIcon(toggle, state.completed ? 'check-circle' : 'circle');

    if (titleInput) {
      titleInput.classList.toggle('is-complete', state.completed);
      titleInput.setAttribute('aria-label', t('tasks.editChild') + ' · ' + state.title);
      if (doc.activeElement !== titleInput && titleInput.dataset.dirty !== 'true') titleInput.value = state.title;
    } else if (titleText) {
      titleText.textContent = state.title;
      titleText.classList.toggle('is-complete', state.completed);
    }

    moveUp.title = t('tasks.moveChildUp') + ' · ' + state.title;
    moveUp.setAttribute('aria-label', moveUp.title);
    moveDown.title = t('tasks.moveChildDown') + ' · ' + state.title;
    moveDown.setAttribute('aria-label', moveDown.title);
    moveUp.hidden = state.canMove !== true;
    moveDown.hidden = state.canMove !== true;
    moveUp.disabled = state.moveUpDisabled === true;
    moveDown.disabled = state.moveDownDisabled === true;
    remove.title = t('tasks.deleteChild') + ' · ' + state.title;
    remove.setAttribute('aria-label', remove.title);
    remove.hidden = state.canDelete !== true;
  };

  update(initial);
  return { element: row, toggle, titleInput, moveUp, moveDown, remove, update };
}
