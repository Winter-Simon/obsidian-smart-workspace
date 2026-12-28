import { icon, statButton } from './statistics-format';

export type ClosePopup = (restoreFocus?: boolean) => void;

interface PopupOptions {
  className?: string;
  role?: 'dialog' | 'menu' | 'group';
  /** Forms keep native Tab order and let their fields handle arrow keys. */
  form?: boolean;
  alignEnd?: boolean;
  minWidth?: number;
  boundary?: HTMLElement;
  populate?: (panel: HTMLElement, close: ClosePopup, position: () => void) => void;
}

/** Native auto popovers own light dismissal, nesting and top-layer clipping.
 * Only a visible popup subscribes to its window, dialog and geometry. */
export function controlPopup(host: HTMLElement, trigger: HTMLButtonElement, options: PopupOptions) {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const role = options.role ?? 'group';
  const panel = host.createDiv({
    cls: 'sws-sr-pop' + (options.className ? ' ' + options.className : ''),
    attr: { popover: 'auto', role, tabindex: '-1' },
  });
  trigger.popoverTargetElement = panel;
  trigger.setAttribute('aria-expanded', 'false');
  if (role !== 'group') trigger.setAttribute('aria-haspopup', role);
  const open = () => panel.matches(':popover-open');
  let boundary: HTMLElement | null;
  let release: (() => void) | undefined;
  let fromEnd = false;

  function reset() {
    release?.();
    release = undefined;
    trigger.setAttribute('aria-expanded', 'false');
    panel.classList.remove('is-positioned');
  }
  function close(restoreFocus = true) {
    if (open()) panel.hidePopover();
    reset();
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  function position() {
    if (!open()) return;
    const rect = trigger.getBoundingClientRect();
    if (!trigger.isConnected || !rect.width || !rect.height || trigger.disabled) { close(false); return; }
    const { clientWidth: width, clientHeight: height } = doc.documentElement;
    const edge = 6, gap = 5;
    const area = boundary?.getBoundingClientRect();
    const left = Math.max(edge, area?.left ?? 0), right = Math.min(width - edge, area?.right ?? width);
    const room = Math.max(0, right - left);
    panel.style.setProperty('--sr-room', room + 'px');
    if (options.minWidth) panel.style.setProperty('--sr-anchor', Math.max(options.minWidth, rect.width) + 'px');
    const below = height - rect.bottom - gap - edge, above = rect.top - gap - edge;
    const natural = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
    const flip = below < natural && above > below;
    panel.style.maxHeight = Math.max(0, Math.floor(flip ? above : below)) + 'px';
    const x = options.alignEnd ? rect.right - panel.offsetWidth : rect.left;
    const y = flip ? rect.top - gap - panel.offsetHeight : rect.bottom + gap;
    panel.style.left = Math.max(left, Math.min(x, right - panel.offsetWidth)) + 'px';
    panel.style.top = Math.max(edge, Math.min(y, height - edge - panel.offsetHeight)) + 'px';
    panel.classList.add('is-positioned');
  }
  const list = () => !options.form && !panel.classList.contains('is-custom');
  const fields = () => Array.from(panel.querySelectorAll<HTMLElement>(
    'button:enabled:not([aria-disabled=true]), input:enabled:not([type=hidden]), select:enabled, textarea:enabled',
  )).filter(item => item.closest('[popover]') === panel && item.getClientRects().length);

  panel.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') { reset(); return; }
    trigger.setAttribute('aria-expanded', 'true');
    if (!panel.hasAttribute('aria-label') || options.populate)
      panel.setAttribute('aria-label', trigger.ariaLabel || trigger.textContent || '');
    options.populate?.(panel, close, position);
  });
  panel.addEventListener('toggle', () => {
    if (!open()) { reset(); return; }
    const dialog = trigger.closest('dialog');
    boundary = options.boundary ?? (dialog ? null : trigger.closest<HTMLElement>('.smart-homepage-root'));
    // Content can be rebuilt by the caller's beforetoggle handler.
    if (role === 'menu') {
      panel.querySelectorAll('button').forEach(button => {
        button.type = 'button';
        button.classList.add('sws-sr-choice');
        if (!button.hasAttribute('role')) button.setAttribute('role', 'menuitem');
        button.tabIndex = -1;
      });
    }
    position();
    if (!open()) return;
    const events = new win.AbortController();
    const { signal } = events;
    const observer = new win.ResizeObserver(() => {
      // Removing an open popover from the DOM need not fire beforetoggle.
      if (!open() || !trigger.isConnected) close(false);
      else position();
    });
    release = () => { events.abort(); observer.disconnect(); };
    observer.observe(panel);
    observer.observe(trigger);
    if (boundary) observer.observe(boundary);
    dialog?.addEventListener('close', () => close(false), { signal });
    win.addEventListener('resize', position, { signal });
    doc.addEventListener('scroll', e => {
      if (!panel.contains(e.target as Node)) position();
    }, { capture: true, signal });
    doc.addEventListener('focusin', e => {
      if (e.target !== trigger && !panel.contains(e.target as Node)) close(false);
    }, { signal });
    const rows = fields();
    const first = rows.find(b => b.ariaPressed === 'true') ?? rows.find(b => b.tabIndex === 0 && b.dataset.date) ?? rows[0];
    (fromEnd ? rows.at(-1) : first)?.focus();
    fromEnd = false;
    if (!panel.contains(doc.activeElement)) panel.focus({ preventScroll: true });
  });

  trigger.addEventListener('keydown', event => {
    if (options.form || event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    event.stopPropagation();
    fromEnd = event.key === 'ArrowUp';
    if (!open()) trigger.click();
  });
  panel.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        (event.target as Element).closest('[popover]') !== panel) return;
    if (event.key === 'Escape') close();
    else if (!list()) return;
    else if (event.key === 'Tab') { close(); return; }
    else if (event.key === 'Enter' || event.key === ' ') { event.stopPropagation(); return; }
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const rows = fields();
      const i = rows.findIndex(button => button === doc.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 :
        (i + rows.length + (event.key === 'ArrowDown' ? 1 : -1)) % rows.length;
      rows[next]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  if (role === 'menu') {
    // Restore before running the action so opening a dialog or jumping to a
    // blocking item can take focus without a second, late focus change.
    panel.addEventListener('click', event => {
      const row = (event.target as Element).closest('button');
      if (row?.closest('[popover]') === panel && !row.matches(':disabled, [aria-disabled=true]')) close();
    }, true);
  }
  return { panel, close };
}

export function choice(panel: HTMLElement, label: string, checked: boolean | null, action: () => void, glyph?: string) {
  const button = statButton(panel, 'sws-sr-choice', label, glyph);
  button.createSpan({ text: label });
  if (checked !== null) {
    button.setAttribute('aria-pressed', String(checked));
    if (!glyph) icon(button, 'check').classList.add('sws-sr-tick');
  }
  button.onclick = action;
  return button;
}
