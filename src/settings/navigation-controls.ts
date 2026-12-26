import { t } from '../i18n/messages';
import { normalizeGlobalShortcut } from '../actions/global-flashnote-shortcut';
import { orderedWorkspacePages, type WorkspaceDestination } from '../render/primary-ribbon-navigation';

export function mountShortcutRecorder(parent: HTMLElement, accelerator: string, supported: boolean,
  commit: (value: string) => Promise<void>, label = t('settings.recordCaptureShortcut')): void {
  const button = parent.createEl('button', { text: accelerator || t('settings.recordShortcut'),
    attr: { type: 'button', 'aria-label': label } });
  button.disabled = !supported;
  let recording = false;
  function stop() {
    recording = false;
    button.textContent = accelerator || t('settings.recordShortcut');
    button.setAttribute('aria-pressed', 'false');
  }
  stop();
  button.onclick = () => {
    if (recording) { stop(); return; }
    recording = true;
    button.textContent = t('settings.pressShortcut');
    button.setAttribute('aria-pressed', 'true');
    button.focus();
  };
  button.onblur = stop;
  button.onkeydown = event => {
    if (!recording) return;
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) { stop(); return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { stop(); return; }
    if (event.repeat || event.isComposing || ['Alt','Control','Shift','Meta'].includes(event.key)) return;
    const mods = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);
    const key = /^Digit\d$/.test(event.code) ? event.code.slice(5) : event.key === ' ' ? 'Space' : event.key.replace(/^Arrow/, '');
    const value = normalizeGlobalShortcut([...mods, key].join('+'));
    if (!value) { button.textContent = t('settings.invalidShortcut'); return; }
    stop();
    button.disabled = true;
    void commit(value).finally(() => { button.disabled = !supported; });
  };
}

export function mountPageOrder(parent: HTMLElement, read: () => string[], save: (ids: string[]) => Promise<boolean>): void {
  const defaults = orderedWorkspacePages([]).map(page => page.id);
  const list = parent.createEl('ol', { cls: 'sws-page-order', attr: { 'aria-label': t('settings.pageOrderAria') } });
  const reset = parent.createEl('button', { text: t('settings.reset'), attr: { type: 'button' } });
  let dragging: WorkspaceDestination | undefined;
  function clearDrag() {
    dragging = undefined;
    for (const row of Array.from(list.children)) row.removeAttribute('data-drop');
  }
  function setOrder(order: string[]) {
    void save(order);
    render();
  }
  function move(id: WorkspaceDestination, position: number) {
    const order = orderedWorkspacePages(read()).map(page => page.id);
    const from = order.indexOf(id);
    if (from === position || position < 0 || position >= order.length) return;
    order.splice(from, 1);
    order.splice(position, 0, id);
    setOrder(order);
  }
  function render() {
    clearDrag();
    list.replaceChildren();
    const pages = orderedWorkspacePages(read());
    reset.disabled = pages.every((page, index) => page.id === defaults[index]);
    pages.forEach((page, index) => {
      const row = list.createEl('li');
      row.draggable = true;
      row.dataset.page = page.id;
      row.createSpan({ cls: 'sws-order-grip', text: '⠿', attr: { 'aria-hidden':'true' } });
      row.createSpan({ text: page.label });
      for (const [delta, label, icon] of [[-1, t('settings.moveUp'), '↑'], [1, t('settings.moveDown'), '↓']] as const) {
        const button = row.createEl('button', { text: icon, attr: { type: 'button', title: label, 'aria-label': label + page.label } });
        button.disabled = index + delta < 0 || index + delta >= pages.length;
        button.onclick = () => {
          move(page.id, index + delta);
          const moved = list.querySelector<HTMLElement>('[data-page="' + page.id + '"]');
          (moved?.querySelector<HTMLButtonElement>('[aria-label="' + label + page.label + '"]:enabled')
            ?? moved?.querySelector<HTMLButtonElement>('button:enabled'))?.focus();
        };
      }
      row.ondragstart = event => {
        if (!event.dataTransfer) return;
        dragging = page.id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', page.id);
      };
      const afterMidpoint = (event: DragEvent) => {
        const rect = row.getBoundingClientRect();
        return event.clientY >= rect.top + rect.height / 2;
      };
      row.ondragover = event => {
        if (!dragging || dragging === page.id) return;
        event.preventDefault();
        const position = afterMidpoint(event) ? 'after' : 'before';
        if (row.dataset.drop !== position) row.dataset.drop = position;
      };
      row.ondragleave = event => {
        if (!row.contains(event.relatedTarget as Node | null)) delete row.dataset.drop;
      };
      row.ondrop = event => {
        if (!dragging) return;
        event.preventDefault();
        const id = dragging;
        const from = pages.findIndex(item => item.id === id);
        const position = index + Number(afterMidpoint(event)) - Number(from < index);
        clearDrag();
        if (id !== page.id) move(id, position);
      };
      row.ondragend = clearDrag;
    });
  }
  reset.onclick = () => setOrder(defaults);
  render();
}
