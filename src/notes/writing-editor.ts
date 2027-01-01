import { editorInfoField, Notice, type Plugin } from 'obsidian';
import { Transaction } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';
import { t } from '../i18n/messages';
import { todayDateOnly } from '../utils/date';
import { WritingBuffer, writingLength, type WritingPort, type WritingStore } from './writing-history';

/** The Markdown editor is the only source. Vault modifications, commands and
 * programmatic editor replacements alone are never evidence of typing. */
export function installWriting(plugin: Plugin, store: WritingStore, includePaste: () => boolean): WritingPort {
  const { vault, workspace } = plugin.app;
  plugin.registerEvent(vault.on('rename', (file, old) => store.move(old, file.path)));
  plugin.registerEvent(vault.on('delete', file => store.move(file.path, null)));

  // Obsidian shows "Saving..." for any quit task, even a resolved promise.
  plugin.registerEvent(workspace.on('quit', tasks => {
    if (store.hasPendingSave) tasks.addPromise(store.savePending());
  }));
  // Renderer reload can skip quit and plugin unload. Pagehide cannot await promises.
  const win = workspace.containerEl.ownerDocument.defaultView;
  if (win) {
    plugin.registerDomEvent(win, 'pagehide', () => store.saveOnPageHide());
    plugin.registerDomEvent(win, 'blur', () => { if (!store.isSaving) void store.savePending(); });
  }

  plugin.registerEditorExtension(ViewPlugin.fromClass(class {
    private readonly buffer = new WritingBuffer();
    private readonly controller = new AbortController();
    private pendingPaste = false;
    private file = '';
    private expires?: number;

    constructor(private view: EditorView) {
      // Capture is important for paste. CM may dispatch and preventDefault
      // before a bubbling listener in another extension runs.
      const target = view.contentDOM;
      const options = { capture: true, signal: this.controller.signal };
      target.addEventListener('compositionstart', event => {
        if (!event.isTrusted) return;
        this.reset();
        if (this.prepare()) this.buffer.begin();
      }, options);
      target.addEventListener('input', input => {
        // A detached editor can move between windows. Check the text event's
        // fields without depending on the constructor of its original window.
        if (!input.isTrusted || !('inputType' in input) || !('data' in input) ||
            typeof input.data !== 'string' || !input.data || !this.prepare()) return;
        if (('isComposing' in input && input.isComposing) || input.inputType === 'insertCompositionText') {
          this.buffer.candidate(input.data.length);
        } else if (input.inputType === 'insertText') {
          this.buffer.type(writingLength(input.data));
          this.expire();
        }
      }, options);
      target.addEventListener('compositionend', event => {
        // Electron can synthesize the final end event, so require trusted
        // start + candidate evidence and a confirmed editor change instead.
        if (this.file && this.file === this.path()) {
          const count = this.buffer.end(writingLength(event.data ?? ''));
          if (count) store.record(this.file, todayDateOnly(), count);
          else this.expire();
        } else this.reset();
      }, options);
      target.addEventListener('paste', event => {
        this.reset();
        if (!event.isTrusted || !includePaste() || !this.prepare()) return;
        this.pendingPaste = true;
        this.expire();
      }, options);
      target.addEventListener('blur', () => this.reset(), options);
    }

    private path() {
      const file = this.view.state.field(editorInfoField, false)?.file;
      return file?.extension.toLowerCase() === 'md' && vault.getFileByPath(file.path) === file ? file.path : '';
    }
    private prepare() {
      const path = this.path();
      if (path !== this.file) { this.reset(); this.file = path; }
      return Boolean(path);
    }
    private expire() {
      const win = this.view.contentDOM.ownerDocument.defaultView;
      win?.clearTimeout(this.expires);
      this.expires = win?.setTimeout(() => this.reset(), 500);
    }
    private reset() {
      this.view.contentDOM.ownerDocument.defaultView?.clearTimeout(this.expires);
      this.pendingPaste = false;
      this.buffer.cancel();
      this.file = '';
    }
    update(update: ViewUpdate) {
      if (!this.file || !update.docChanged) return;
      if (this.file !== this.path()) { this.reset(); return; }
      for (const tr of update.transactions) {
        if (!tr.docChanged) continue;
        const event = tr.annotation(Transaction.userEvent) ?? '';
        const count = this.buffer.change(event);
        if (count) store.record(this.file, todayDateOnly(), count);
        if (this.pendingPaste && tr.isUserEvent('input.paste') && includePaste()) {
          let pasted = 0;
          tr.changes.iterChanges((_a, _b, _c, _d, inserted) => { pasted += writingLength(inserted.toString()); });
          if (pasted) store.record(this.file, todayDateOnly(), pasted, true);
        }
        this.pendingPaste = false;
      }
    }
    destroy() { this.reset(); this.controller.abort(); }
  }));

  return {
    read: () => store.history,
    includePaste,
    subscribe: listener => store.subscribe(listener),
    open: path => {
      const file = vault.getFileByPath(path);
      if (!file) { new Notice(t('writing.missing')); return; }
      void workspace.getLeaf('tab').openFile(file).catch(() => new Notice(t('writing.missing')));
    },
  };
}
