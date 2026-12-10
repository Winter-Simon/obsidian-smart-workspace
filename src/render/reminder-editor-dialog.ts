import { createDetachedEl } from "../ui/create-detached-el";
import { t } from "../i18n/messages";
export function openReminderEditorDialog(anchor: HTMLElement,
  mount: (content: HTMLElement, footer: HTMLElement, close: () => void) => (() => void)) {
  const doc = anchor.ownerDocument;
  const dialog = createDetachedEl(doc, 'dialog');
  dialog.className = 'sws-p3-reminder-dialog';
  dialog.setAttribute('aria-label', t('create.reminder'));
  dialog.style.fontFamily = doc.defaultView!.getComputedStyle(anchor).fontFamily;
  const content = createDetachedEl(doc, 'div');
  content.className = 'sws-p3-reminder-dialog-content';
  const footer = createDetachedEl(doc, 'div');
  footer.className = 'sws-p3-reminder-dialog-footer';
  const cancel = createDetachedEl(doc, 'button');
  cancel.type = 'button';
  cancel.textContent = t('create.cancel');
  cancel.className = 'sws-p3-reminder-cancel';
  cancel.autofocus = true;
  footer.append(cancel);
  content.append(footer);
  dialog.append(content);
  (anchor.closest('dialog[open]') ?? doc.body).append(dialog);
  let closed = false;
  const close = (restoreFocus = true) => {
    if (closed) return;
    closed = true;
    dispose();
    dialog.close();
    dialog.remove();
    if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
  };
  const dispose = mount(content, footer, close);
  cancel.addEventListener('click', () => close());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!cancel.disabled) close();
  });
  dialog.showModal();
  return { close };
}
