import { createDetachedEl } from '../ui/create-detached-el';
import { Notice, type HoverParent } from 'obsidian';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder, tooltips } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { autocompletion, completionStatus } from '@codemirror/autocomplete';
import type { NoteActions } from './actions';
import { droppedLinks, saveImage } from './description-files';
import { descriptionPreview, previewText } from './description-preview';
import { t } from '../i18n/messages';
import { noteLinks, wiki } from './links';
import type { DescriptionControl, InspectorDescriptionDraftSession } from '../render/today-inspector-drafts';

export function mountDescription(actions: NoteActions, host: HTMLElement, id: string, initial: string, drafts: InspectorDescriptionDraftSession) {
  const { app } = actions.host, doc = host.ownerDocument, win = doc.defaultView!;
  const hover: HoverParent = { hoverPopover: null };
  const container = host.createDiv({ cls: 'sws-note-editor' });
  const status = host.createDiv({ cls: 'sws-r1-today-note-status', attr: { 'aria-live': 'polite' } });
  const retry = host.createEl('button', { cls: 'sws-r1-today-draft-retry', text: t('tasks.retryDraft'),
    attr: { type: 'button', 'aria-label': t('tasks.retryDescription') } });
  let disposed = false, external = false, locked = false;
  const pending = new Set<{ from: number; to: number }>();
  // Adapt the existing draft lifecycle to CM transactions, including edits
  // originating from undo, drop, completions and paste without a DOM input.
  const events = createDetachedEl(doc, 'span');
  const emit = (name: string) => events.dispatchEvent(new win.Event(name));
  const paste = async (view: EditorView, file: File) => {
    const { from, to } = view.state.selection.main, target = { from, to };
    pending.add(target);
    const todo = actions.host.runtime.query.get(id);
    const path = await saveImage(app, file, todo ? noteLinks(todo).source?.path ?? '' : '');
    pending.delete(target);
    if (!path) return;
    if (disposed || locked) { new Notice(t('notes.imageMoved', { path })); return; }
    const insert = wiki(path, '', '', true);
    view.dispatch({ changes: { ...target, insert }, selection: { anchor: target.from + insert.length }, userEvent: 'input.paste' });
  };
  const extensions = () => [
    history(), EditorView.lineWrapping, placeholder(t('tasks.addDescription')),
    EditorView.contentAttributes.of({ 'aria-label': t('tasks.descriptionAria'), role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true' }),
    tooltips({ parent: doc.body }),
    autocompletion({ override: [actions.files.complete], activateOnTypingDelay: 55, maxRenderedOptions: 12,
      tooltipClass: () => 'sws-note-completions', interactionDelay: 0 }),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    descriptionPreview(app, hover),
    EditorState.changeFilter.of(tr => !tr.docChanged || !locked || external),
    EditorView.updateListener.of(update => {
      if (!update.docChanged) return;
      for (const p of pending) {
        p.from = update.changes.mapPos(p.from, 1);
        p.to = Math.max(p.from, update.changes.mapPos(p.to, -1));
      }
      if (!external) emit('input');
    }),
    EditorView.domEventHandlers({
      compositionstart() { emit('compositionstart'); return false; },
      compositionend() { emit('compositionend'); return false; },
      blur() { emit('blur'); return false; },
      keydown(e, view) {
        if (e.key !== 'Escape' || e.isComposing || view.composing || completionStatus(view.state)) return false;
        events.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
        e.stopPropagation();
        return true;
      },
      paste(e, view) {
        const image = Array.from(e.clipboardData?.files ?? []).find(file => /^image\/(?:png|jpe?g|webp|bmp|gif)$/i.test(file.type));
        if (!image || locked) return false;
        e.preventDefault();
        void paste(view, image);
        return true;
      },
      dragover(e) {
        if (!e.dataTransfer?.types.includes('text/uri-list')) return false;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        return true;
      },
      drop(e, view) {
        if (!e.dataTransfer || locked) return false;
        const insert = droppedLinks(app, e.dataTransfer);
        if (!insert) return false;
        e.preventDefault();
        e.stopPropagation();
        const from = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
        view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.drop' });
        view.focus();
        return true;
      },
    }),
  ];
  let active: EditorView | undefined;
  let value = initial;
  const preview = container.createDiv({ cls: 'sws-description-preview',
    attr: { tabindex: 0, role: 'textbox', 'aria-label': t('tasks.descriptionAria'), 'aria-multiline': 'true' } });
  const activate = (point?: { clientX: number; clientY: number }) => {
    if (disposed || locked || active) return active;
    const attrs = ['data-sws-draft-state', 'aria-invalid'].map(name => [name, preview.getAttribute(name)] as const);
    preview.remove();
    const view = active = new EditorView({ doc: value, parent: container, root: doc, extensions: extensions() });
    for (const [name, data] of attrs) if (data !== null) view.contentDOM.setAttribute(name, data);
    const anchor = point ? view.posAtCoords({ x: point.clientX, y: point.clientY }) ?? value.length : value.length;
    view.dispatch({ selection: { anchor } });
    view.focus();
    return view;
  };
  preview.onmousedown = e => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('a')) return;
    e.preventDefault();
    activate(e);
  };
  preview.onfocus = () => { activate(); };
  preview.ondragover = event => {
    if (event.dataTransfer?.types.includes('text/uri-list')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }
  };
  preview.ondrop = event => {
    if (!event.dataTransfer || locked) return;
    const insert = droppedLinks(app, event.dataTransfer);
    if (!insert) return;
    event.preventDefault();
    event.stopPropagation();
    const view = activate(event);
    if (view) view.dispatch(view.state.replaceSelection(insert), { userEvent: 'input.drop' });
  };
  const show = () => previewText(preview, value, app, hover);
  show();
  const control: DescriptionControl = {
    get value() { return active ? active.state.doc.toString() : value; },
    set value(next: string) {
      if (!active) { if (next !== value) { value = next; show(); } return; }
      if (active.state.doc.toString() === next) return;
      external = true;
      try {
        const anchor = Math.min(active.state.selection.main.head, next.length);
        active.dispatch({ changes: { from: 0, to: active.state.doc.length, insert: next }, selection: { anchor },
          annotations: Transaction.addToHistory.of(false) });
      } finally { external = false; }
    },
    setAttribute(name, value) { (active?.contentDOM ?? preview).setAttribute(name, value); },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const paint = () => host.classList.toggle('has-description', !!(active?.state.doc.length ?? value.length));
  const binding = drafts.bind(id, control, status, retry, paint);
  const release = actions.bindEditor(id, busy => {
    if (busy && (active?.composing || pending.size)) throw new Error('Pending input');
    locked = busy;
    if (busy) container.setAttribute('aria-busy', 'true');
    else container.removeAttribute('aria-busy');
  });
  paint();
  return {
    update(text: string) { binding.update(text); paint(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      binding.dispose();
      hover.hoverPopover = null;
      active?.destroy();
    },
  };
}
