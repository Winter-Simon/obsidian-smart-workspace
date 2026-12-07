import { createDetachedEl } from "../ui/create-detached-el";
/** Scoped destructive-action confirmation shared by Today and future Project adapters.
 * UI-only: the caller remains the sole owner of deletion, optimistic writes and undo.
 */
export interface TaskDeleteConfirmation {
  kind: 'task' | 'child';
  title: string;
  /** Number of descendants that the same delete command will remove. */
  childrenCount?: number;
  /** Set false if the owning command has no identity-preserving undo protocol. */
  undoAvailable?: boolean;
}
export interface TaskDeleteConfirmationController {
  confirm(request: TaskDeleteConfirmation): Promise<boolean>;
  dispose(): void;
}

let nextConfirmId = 0;
const scopedStyles = `
.sws-today-delete-dialog {
  box-sizing: border-box; width: min(400px, calc(100vw - 32px)); max-width: calc(100vw - 32px);
  margin: auto; padding: 0; border: 1px solid var(--background-modifier-border, #e8e8e8);
  border-radius: 10px; background: var(--background-primary, #fff); color: var(--text-normal, #242424);
  box-shadow: 0 18px 52px rgba(0,0,0,.18); overflow: hidden; font: inherit;
}
.sws-today-delete-dialog::backdrop { background: rgba(20,24,31,.28); backdrop-filter: blur(3px); }
.sws-today-delete-dialog__body { padding: 24px 24px 18px; }
.sws-today-delete-dialog__heading { margin: 0 0 10px; font-size: 16px; font-weight: 600; line-height: 1.45; }
.sws-today-delete-dialog__description { margin: 0; font-size: 13px; line-height: 1.8; color: var(--text-muted, #666); overflow-wrap: anywhere; }
.sws-today-delete-dialog__title { color: var(--text-normal, #242424); font-weight: 600; }
.sws-today-delete-dialog__actions { display: flex; justify-content: flex-end; gap: 10px; padding: 12px 24px 20px; }
.sws-today-delete-dialog__actions button { min-width: 76px; min-height: 34px; border-radius: 8px; padding: 7px 14px;
  border: 1px solid var(--background-modifier-border, #e1e3e6); background: var(--background-secondary, #f6f6f6);
  color: var(--text-normal, #242424); cursor: pointer; font: inherit; font-size: 13px; }
.sws-today-delete-dialog__actions button:hover { background: var(--background-modifier-hover, #ededed); }
.sws-today-delete-dialog__actions button:focus-visible { outline: 2px solid var(--interactive-accent, #786bd3); outline-offset: 2px; }
.sws-today-delete-dialog__actions .is-destructive { color: #fff; border-color: #bc4848; background: #bc4848; }
.sws-today-delete-dialog__actions .is-destructive:hover { background: #a93b3b; }
`;

export function mountTaskDeleteConfirmation(parent: HTMLElement): TaskDeleteConfirmationController {
  const doc = parent.ownerDocument;
  const stylesheet = createDetachedEl(doc, 'style');
  stylesheet.textContent = scopedStyles;
  parent.append(stylesheet);
  let disposed = false;
  let active: { dialog: HTMLDialogElement; resolve: (accepted: boolean) => void; previousFocus: HTMLElement | null } | null = null;
  const finish = (accepted: boolean) => {
    const current = active;
    if (!current) return;
    active = null;
    if (current.dialog.open) current.dialog.close();
    current.dialog.remove();
    if (current.previousFocus?.isConnected) current.previousFocus.focus({ preventScroll: true });
    current.resolve(accepted);
  };
  return {
    confirm(request) {
      if (disposed) return Promise.resolve(false);
      if (active) finish(false);
      const dialog = createDetachedEl(doc, 'dialog');
      dialog.className = 'sws-today-delete-dialog';
      const id = ++nextConfirmId;
      const heading = createDetachedEl(doc, 'h3');
      heading.id = `sws-delete-heading-${id}`;
      heading.className = 'sws-today-delete-dialog__heading';
      heading.textContent = request.kind === 'child' ? '删除子任务？' : '删除待办？';
      const description = createDetachedEl(doc, 'p');
      description.id = `sws-delete-description-${id}`;
      description.className = 'sws-today-delete-dialog__description';
      description.append('即将删除「');
      const taskTitle = createDetachedEl(doc, 'span');
      taskTitle.className = 'sws-today-delete-dialog__title';
      taskTitle.textContent = request.title;
      description.append(taskTitle, '」。');
      if ((request.childrenCount ?? 0) > 0)
        description.append(`其下 ${request.childrenCount} 项子任务也将被删除。`);
      if (request.undoAvailable !== false) description.append('删除后可在短时间内撤销。');
      dialog.setAttribute('aria-labelledby', heading.id);
      dialog.setAttribute('aria-describedby', description.id);
      const body = createDetachedEl(doc, 'div'); body.className = 'sws-today-delete-dialog__body';
      body.append(heading, description);
      const actions = createDetachedEl(doc, 'div'); actions.className = 'sws-today-delete-dialog__actions';
      const cancel = createDetachedEl(doc, 'button'); cancel.type = 'button'; cancel.textContent = '取消';
      const accept = createDetachedEl(doc, 'button'); accept.type = 'button'; accept.textContent = '确认删除';
      accept.className = 'is-destructive';
      actions.append(cancel, accept);
      dialog.append(body, actions);
      parent.append(dialog);
      const promise = new Promise<boolean>(resolve => {
        active = { dialog, resolve, previousFocus: doc.activeElement instanceof doc.defaultView!.HTMLElement ? doc.activeElement : null };
      });
      cancel.addEventListener('click', () => finish(false));
      accept.addEventListener('click', () => finish(true));
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
      dialog.addEventListener('click', event => { if (event.target === dialog) finish(false); });
      try { dialog.showModal(); cancel.focus({ preventScroll: true }); }
      catch { finish(false); }
      return promise;
    },
    dispose() {
      disposed = true;
      finish(false);
      stylesheet.remove();
    },
  };
}
