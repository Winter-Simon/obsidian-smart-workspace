import { createDetachedEl } from '../ui/create-detached-el';
import { t } from '../i18n/messages';

// The host handles F2 before the DOM keydown reaches a card. Resolve it
// only for explicitly registered controls in this workspace view.
const renameActions = new WeakMap<Element, () => void>();

export function registerTaskRename(control: HTMLElement, rename: () => void): void {
  control.setAttribute('aria-keyshortcuts', [control.getAttribute('aria-keyshortcuts'), 'F2'].filter(Boolean).join(' '));
  renameActions.set(control, rename);
}

export function renameFocusedTask(view: HTMLElement): boolean {
  const target = view.ownerDocument.activeElement;
  const rename = target && view.contains(target) && renameActions.get(target);
  if (!rename) return false;
  rename();
  return true;
}

export interface TaskTitleEditor {
  host: HTMLInputElement;
  dispose(): void;
}

/** The title button and all unassigned card space are one target. Controls keep
 * their own gestures, including when the pointer is over an SVG inside them. */
export function isTitleTarget(event: MouseEvent, button: HTMLElement) {
  const target = event.target;
  const win = button.ownerDocument.defaultView;
  if (!win || !(target instanceof win.Element) || event.button !== 0 || event.defaultPrevented) return false;
  const control = target.closest('button,input,select,textarea,a,summary,[role=button],[role=menu],[contenteditable=true],[data-sws-no-drag],.sws-p3-inline-quantity');
  return !control || control === button || control.contains(button);
}

interface EditOptions {
  row: HTMLElement;
  title: HTMLElement;
  button: HTMLElement;
  event?: MouseEvent;
  finish: (value?: string) => void;
}

/** Leave the source in flow. A temporary field borrows its exact text metrics
 * and follows the available line during resizing, without sizing any grid track. */
export function editTaskTitle({row,title,button,event,finish}: EditOptions): TaskTitleEditor {
  const doc = row.ownerDocument;
  const win = doc.defaultView!;
  const initial = title.textContent ?? '';
  const caret = event && doc.caretPositionFromPoint?.(event.clientX,event.clientY);
  const offset = caret && title.contains(caret.offsetNode) ? caret.offset : initial.length;
  const input = createDetachedEl(doc,'input');
  input.type = 'text';
  input.className = 'sws-task-title-editor ' + (title === button ? 'sws-p3-planner-title-editor' : 'sws-p3-inline-name');
  input.setAttribute('aria-label', t('tasks.inlineName'));
  input.maxLength = 500;
  input.value = initial;
  const source = win.getComputedStyle(title);
  for (const key of ['font-family','font-size','font-weight','font-style','font-stretch','font-variant',
    'font-feature-settings','font-kerning','letter-spacing','word-spacing','line-height','text-rendering','color']) {
    input.style.setProperty(key,source.getPropertyValue(key));
  }
  const position = () => {
    const card = row.getBoundingClientRect();
    const text = title.getBoundingClientRect();
    const right = button.getBoundingClientRect().right;
    const style = win.getComputedStyle(row);
    const x = text.left - card.left - parseFloat(style.borderLeftWidth);
    const y = text.top - card.top - parseFloat(style.borderTopWidth);
    input.style.left = (x - 4) + 'px';
    input.style.top = y + 'px';
    input.style.height = text.height + 'px';
    input.style.maxWidth = Math.max(0,right - text.left + 4) + 'px';
  };
  position();
  row.classList.add('is-renaming-task');
  title.classList.add('sws-title-source');
  row.append(input);
  const resize = new win.ResizeObserver(position);
  resize.observe(button);
  resize.observe(title);
  let closed = false;
  let composing = false;
  const outside = (e: PointerEvent) => {
    if (!e.composedPath().includes(input)) input.blur();
  };
  const close = (commit: boolean, restore = false, notify = true) => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('pointerdown',outside,true);
    resize.disconnect();
    const value = input.value.trim();
    input.remove();
    row.classList.remove('is-renaming-task');
    title.classList.remove('sws-title-source');
    if (restore) button.focus({preventScroll:true});
    if (notify) finish(commit && value && value !== initial ? value : undefined);
  };
  doc.addEventListener('pointerdown',outside,true);
  input.addEventListener('compositionstart',()=>{ composing=true; });
  input.addEventListener('compositionend',()=>{ composing=false; });
  input.addEventListener('keydown',e=>{
    if (composing || e.isComposing || e.key === 'Process') return;
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close(e.key === 'Enter',true);
  });
  input.addEventListener('blur',()=>close(true));
  input.focus({preventScroll:true});
  if (event) input.setSelectionRange(offset,offset);
  else input.select();
  return {host:input, dispose:()=>close(false,false,false)};
}

/** Opening the inspector can move a control under the pointer, or cover
 * the list entirely. Keep only the second press at the original point
 * attached to the card. The first selection never waits for this timer. */
export function keepRenameTarget(layout: HTMLElement, first: MouseEvent, rename: () => void) {
  const doc = layout.ownerDocument;
  const win = doc.defaultView!;
  const guard = new win.AbortController();
  const opts = { capture: true, signal: guard.signal };
  const cancel = () => { guard.abort(); win.clearTimeout(timer); };
  let timer = win.setTimeout(cancel, 300);
  let pressed = false, moved = false;
  const near = (e: MouseEvent) => Math.abs(e.clientX - first.clientX) <= 5 && Math.abs(e.clientY - first.clientY) <= 5;
  doc.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary || !near(e) || !e.composedPath().includes(layout)) { cancel(); return; }
    // Only the second press must start within the double-click window.
    // Capture its release even if a different button slides underneath.
    win.clearTimeout(timer);
    pressed = true;
    e.preventDefault();
    e.stopPropagation();
    layout.setPointerCapture(e.pointerId);
    doc.addEventListener('pointerup', up => {
      if (up.pointerId === e.pointerId) timer = win.setTimeout(cancel, 0);
    }, opts);
    doc.addEventListener('pointerdown', cancel, opts);
    layout.addEventListener('click', click => {
      cancel();
      click.preventDefault();
      click.stopPropagation();
      if (!moved && near(click)) rename();
    }, opts);
  }, { ...opts, once: true });
  doc.addEventListener('pointermove', e => {
    if (near(e)) return;
    if (pressed) moved = true;
    else cancel();
  }, opts);
  for (const type of ['pointercancel','keydown','wheel','scroll','dragstart','contextmenu'] as const) {
    doc.addEventListener(type,cancel,opts);
  }
  // A narrow inspector moves focus off the now-inert card inside this window.
  win.addEventListener('blur', cancel, { signal: guard.signal });
  return cancel;
}

/** Some adapters replace the entire source list when selecting a task. */
export function deferCardDetails(row: HTMLElement, event: MouseEvent, select: () => void) {
  const doc = row.ownerDocument;
  const win = doc.defaultView!;
  const pending = new win.AbortController();
  const opts = {capture:true,signal:pending.signal};
  const cancel = () => {
    pending.abort();
    win.clearTimeout(timer);
    row.classList.remove('is-awaiting-detail');
  };
  const open = () => {
    cancel();
    if (row.isConnected && row.getClientRects().length) select();
  };
  const timer = win.setTimeout(open, 225);
  doc.addEventListener('pointermove', e => {
    if (Math.abs(e.clientX - event.clientX) > 5 || Math.abs(e.clientY - event.clientY) > 5) open();
  }, opts);
  row.classList.add('is-awaiting-detail');
  for (const type of ['pointerdown','pointercancel','keydown','wheel','scroll','dragstart','contextmenu'] as const) {
    doc.addEventListener(type,cancel,opts);
  }
  win.addEventListener('blur',cancel,opts);
  return cancel;
}
