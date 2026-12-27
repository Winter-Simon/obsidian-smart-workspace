import { setIcon } from 'obsidian';
import { createButton } from '../ui/primitives';

export function overviewOption(parent: HTMLElement, text: string, run: () => void, icon?: string, selected?: boolean) {
  const button = createButton(parent, { text, pressed: selected, onClick: () => {
    const menu = button.closest<HTMLElement>(':popover-open');
    menu?.hidePopover();
    run();
  } });
  if (icon) {
    const symbol = button.createSpan();
    setIcon(symbol, icon);
    button.prepend(symbol);
  }
  if (selected) setIcon(button.createSpan('sws-ov-check'), 'check');
  return button;
}

/** The native top layer survives pane clipping and owns outside-click dismissal. */
export function overviewPopup(anchor: HTMLButtonElement, surface: HTMLElement, render: (body: HTMLElement) => void,
  options: { start?: boolean; detail?: boolean } = {}) {
  const doc = anchor.ownerDocument;
  const win = doc.defaultView!;
  anchor.setAttribute('aria-expanded', 'false');
  anchor.setAttribute('aria-haspopup', 'dialog');
  let wasOpen = false;
  anchor.addEventListener('pointerdown', () => { wasOpen = anchor.getAttribute('aria-expanded') === 'true'; });
  anchor.addEventListener('click', event => {
    if (event.detail && wasOpen) return;
    const popup = surface.createDiv({ cls: 'sws-ov-popup', attr: { popover: 'auto', role: 'dialog',
      'aria-label': anchor.getAttribute('aria-label') || anchor.innerText } });
    popup.classList.toggle('is-project-details', !!options.detail);
    const events = new AbortController();
    const signal = events.signal;
    const place = () => {
      if (!anchor.isConnected) { popup.hidePopover(); return; }
      const box = anchor.getBoundingClientRect();
      const x = options.start ? box.left : box.right - popup.offsetWidth;
      const below = box.bottom + 6, above = box.top - 6 - popup.offsetHeight;
      popup.style.setProperty('--ov-x', Math.max(8, Math.min(x, win.innerWidth - popup.offsetWidth - 8)) + 'px');
      popup.style.setProperty('--ov-y', Math.max(8, below + popup.offsetHeight > win.innerHeight - 8 && above >= 8
        ? above : Math.min(below, win.innerHeight - popup.offsetHeight - 8)) + 'px');
    };
    render(popup);
    const buttons = () => Array.from(popup.querySelectorAll<HTMLButtonElement>('button:enabled'));
    popup.addEventListener('keydown', key => {
      if (key.key === 'Escape') {
        key.preventDefault();
        key.stopPropagation();
        const back = popup.querySelector<HTMLButtonElement>('[data-ov-back]');
        if (back) { back.click(); return; }
        popup.hidePopover();
        anchor.focus({ preventScroll: true });
      } else if (key.key === 'ArrowDown' || key.key === 'ArrowUp') {
        key.preventDefault();
        const list = buttons();
        const index = list.findIndex(item => item === doc.activeElement);
        list[(index + (key.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
      }
    });
    popup.addEventListener('beforetoggle', e => {
      if (e.newState !== 'closed') return;
      anchor.setAttribute('aria-expanded', 'false');
      events.abort();
      observer.disconnect();
      popup.remove();
    });
    const observer = new win.ResizeObserver(place);
    popup.showPopover();
    anchor.setAttribute('aria-expanded', 'true');
    place();
    observer.observe(popup);
    win.addEventListener('resize', place, { signal });
    doc.addEventListener('scroll', e => {
      if (!popup.contains(e.target as Node)) popup.hidePopover();
    }, { capture: true, signal });
    doc.addEventListener('focusin', e => {
      if (e.target !== anchor && !popup.contains(e.target as Node)) popup.hidePopover();
    }, { signal });
    buttons()[0]?.focus({ preventScroll: true });
  });
}
