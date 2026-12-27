import { t } from '../i18n/messages';
import { Notice } from 'obsidian';

export function displayCardTitle(el: HTMLElement, name: string) {
  const split = /^(.+)-(\d{10,})$/.exec(name);
  el.textContent = split?.[1] ?? name;
  if (split) el.createSpan({ cls: 'sws-ov-serial', text: split[2] });
}

/** One text box in both modes: no native input padding or alternate wrap width. */
export function mountEditableCardTitle(heading: HTMLElement, label: string, save: (next: string) => Promise<void>, settled?: () => void) {
  const el = heading.createDiv({cls:'sws-project-card-title', text:label});
  el.tabIndex = 0;
  let saved = label, editing = false, busy = false, composing = false;
  const idle = () => {
    editing = false; composing = false;
    el.removeAttribute('contenteditable');
    el.setAttribute('role','button');
    el.setAttribute('aria-label',t('projects.renameTitle', { name: saved }));
    el.title = saved;
    displayCardTitle(el, saved);
  };
  const end = () => { idle(); settled?.(); };
  idle();
  const start = (selectAll: boolean) => {
    if (editing || busy) return;
    editing = true;
    if (el.querySelector('.sws-ov-serial')) el.textContent = saved;
    el.contentEditable = 'plaintext-only';
    el.setAttribute('role','textbox');
    el.setAttribute('aria-label',t('projects.name'));
    el.focus({preventScroll:true});
    if (selectAll) el.ownerDocument.getSelection()?.selectAllChildren(el);
  };
  const finish = async () => {
    if (!editing) return;
    const next = el.innerText.trim();
    if (!el.isConnected || !el.getClientRects().length || next === saved) { end(); return; }
    editing = false; busy = true;
    el.contentEditable = 'false';
    el.setAttribute('aria-busy','true');
    try { await save(next); saved = next; }
    catch (error) { new Notice(error instanceof Error ? error.message : String(error)); }
    finally { busy = false; el.removeAttribute('aria-busy'); end(); }
  };
  // Enable editing before the browser places the mouse caret. Its native
  // hit testing also owns wrapped lines, drag ranges and word selection.
  el.addEventListener('mousedown', event => {
    if (event.button === 0 && !event.defaultPrevented) start(false);
  });
  el.addEventListener('click', () => {
    const selection = el.ownerDocument.getSelection();
    if (!selection?.isCollapsed && selection?.containsNode(el,true)) return;
    start(false);
  });
  el.addEventListener('compositionstart', () => { composing = true; });
  el.addEventListener('compositionend', () => { composing = false; });
  el.addEventListener('keydown', event => {
    if (event.isComposing || composing || event.key === 'Process') return;
    if (!editing && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); start(true); }
    else if (editing && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') end(); else void finish();
    }
  });
  el.addEventListener('blur', () => { if (composing) end(); else void finish(); });
  return () => start(true);
}
