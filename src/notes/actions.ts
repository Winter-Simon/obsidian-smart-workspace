import { MarkdownView, Notice, setIcon, TFile, type Editor, type Menu } from 'obsidian';
import type IsolatedTodoPlugin from '../dev/todo-plugin';
import type { InspectorDescriptionDraftSession } from '../render/today-inspector-drafts';
import type { Todo, TodoPatch } from '../todo/model';
import { t } from '../i18n/messages';
import { appendExcerpt, captureSelection, excerpt, fileName, locateSource, noteLinks, planSource, withLinks, type NoteSource, type Selection } from './links';
import { movedPath, NoteIndex, renameWikiLinks } from './index';
import { CreateFromSelection, NoteWarning, Picker, ReferenceList, reportFailure } from './dialogs';
import { installMarkers } from './markers';
import { DescriptionFiles } from './description-files';
import { mountDescription } from './editor';
import { clipChoices } from './task-choices';
import { ClipTaskPicker } from './task-picker';
import { todayDateOnly } from '../utils/date';

export class NoteActions {
  readonly index: NoteIndex;
  readonly files: DescriptionFiles;
  private sessions = new Set<InspectorDescriptionDraftSession>();
  private retained = new Set<string>();
  private locks = new Map<string, Set<(lock: boolean) => void>>();
  private editing = new Set<string>();
  private recent: string[] = [];
  private renaming = Promise.resolve();
  private disposed = false;
  constructor(readonly host: IsolatedTodoPlugin) {
    const { app } = host;
    this.files = new DescriptionFiles(host);
    this.index = new NoteIndex(host.runtime.query.store);
    host.register(() => { this.disposed = true; this.index.dispose(); });
    installMarkers(host, this.index, id => void host.openNoteTask(id).catch(reportFailure));
    host.registerHoverLinkSource('sw-description', { display: host.manifest.name, defaultMod: false });
    host.registerEvent(app.workspace.on('editor-menu', (menu, editor, info) => {
      const file = info.file;
      if (!file || file.extension !== 'md' || !editor.somethingSelected() || !editor.getSelection().trim()) return;
      const doc = editor.getValue(), path = file.path;
      const unchanged = () => !this.disposed && info.file === file && file.path === path &&
        app.vault.getFileByPath(path) === file && editor.getValue() === doc;
      const read = () => {
        const value = captureSelection(path, doc, from, to);
        if (!value.quote || !unchanged()) throw new NoteWarning(t('notes.changed'));
        return value;
      };
      const from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
      menu.addItem(item => item.setTitle(t('notes.create')).setIcon('circle-plus').onClick(() => {
        try {
          const selected = read();
          new CreateFromSelection(app, selected, async () => { await host.ensureProjectWorkspaceData(); return host.projects; },
            async input => {
              if (!unchanged()) throw new NoteWarning(t('notes.changed'));
              const { marker, ...fields } = input;
              const { source, insertion } = planSource(selected, marker, marker && !selected.block ? this.newBlockId(doc) : '');
              if (source.block && this.index.blocks(path).get(source.block)?.some(m => m.generated)) source.generated = true;
              const todoId = crypto.randomUUID();
              await host.presenter.send({ kind: 'create', ...(fields.projectId ? {} : { insertAtFront: true }), input: {
                todoId, ...fields, compatibility: withLinks({}, { source, references: [] }),
              } });
              if (insertion) {
                if (!unchanged()) {
                  if (!this.disposed) await this.patch(todoId, todo => {
                    const links = noteLinks(todo);
                    if (links.source?.block !== source.block) return null;
                    links.source = { ...links.source, block: '', generated: false, marker: false };
                    return { compatibility: withLinks(todo.compatibility, links) };
                  });
                  throw new NoteWarning(t('notes.noAnchor'));
                }
                editor.replaceRange(insertion.text, editor.offsetToPos(insertion.at));
                // Only an explicitly added ID needs a note save. Let Obsidian own
                // the write so undo, split panes and the metadata cache agree.
                if (info instanceof MarkdownView && info.editor === editor && info.file === file) {
                  try { await info.save(); }
                  catch { throw new NoteWarning(t('notes.anchorError')); }
                }
              }
              this.notice(t('notes.created'), t('notes.open'), () => host.openNoteTask(todoId));
            }).open();
        } catch (error) { reportFailure(error); }
      }));
      menu.addItem(item => item.setTitle(t('notes.clip')).setIcon('text-quote').onClick(() => {
        try { void this.pickTask(read(), unchanged).catch(reportFailure); } catch (error) { reportFailure(error); }
      }));
    }));
    host.registerEvent(app.vault.on('rename', (file, oldPath) => {
      const path = file.path, folder = !(file instanceof TFile);
      this.renaming = this.renaming.then(() => this.rename(oldPath, path, folder)).catch(reportFailure);
    }));
  }
  editor(host: HTMLElement, id: string, initial: string, session: InspectorDescriptionDraftSession) {
    return mountDescription(this, host, id, initial, session);
  }
  private newBlockId(doc: string): string {
    let block: string;
    do { block = 'sw-' + crypto.randomUUID().slice(0, 8); } while (doc.includes('^' + block));
    return block;
  }
  private notice(message: string, action: string, run: () => Promise<void>): void {
    const fragment = document.createDocumentFragment();
    fragment.createSpan({ text: message });
    const button = fragment.createEl('button', { cls: 'sws-note-notice-action', text: action });
    const toast = new Notice(fragment, 6500);
    button.onclick = e => { e.stopPropagation(); toast.hide(); void run().catch(reportFailure); };
  }
  track(session: InspectorDescriptionDraftSession): () => void {
    this.sessions.add(session);
    return () => {
      this.sessions.delete(session);
      session.visitUnconfirmed(id => this.retained.add(id));
    };
  }
  // A short write lock prevents a late keystroke racing the confirmed value.
  bindEditor(id: string, toggle: (lock: boolean) => void): () => void {
    let editors = this.locks.get(id);
    if (!editors) this.locks.set(id, editors = new Set());
    editors.add(toggle);
    if (this.editing.has(id)) toggle(true);
    this.retained.delete(id);
    return () => { editors.delete(toggle); if (!editors.size) this.locks.delete(id); };
  }
  private async patch(id: string, update: (todo: Todo) => TodoPatch | null): Promise<void> {
    if (this.disposed || this.editing.has(id)) throw new NoteWarning(t('notes.busy'));
    this.editing.add(id);
    try {
      try {
        for (const toggle of this.locks.get(id) ?? []) toggle(true);
        if (this.retained.has(id)) throw new Error('Detached draft');
        await Promise.all([...this.sessions].map(session => session.flush(id)));
      } catch { throw new NoteWarning(t('notes.conflict')); }
      const { presenter, runtime } = this.host;
      if (presenter.isPending(id)) await presenter.drain();
      const current = runtime.query.get(id);
      if (!current || this.disposed || presenter.isPending(id)) throw new NoteWarning(t('notes.busy'));
      const patch = update(current);
      if (patch) await presenter.send({ kind: 'patch', todoId: id, patch }, runtime.revision(id));
    } finally {
      this.editing.delete(id);
      for (const toggle of this.locks.get(id) ?? []) toggle(false);
    }
  }
  /** Only explicit opens and successful clips count, never automatic page selection. */
  rememberTask(id: string): void {
    this.recent = [id, ...this.recent.filter(value => value !== id)].slice(0, 5);
  }
  private async pickTask(selection: Selection, unchanged: () => boolean): Promise<void> {
    const host = this.host;
    if (!host.projectWorkspaceData) {
      try { await host.ensureProjectWorkspaceData(); }
      catch { if (!this.disposed) new Notice(t('notes.projectError')); }
    }
    if (this.disposed) return;
    if (!unchanged()) throw new NoteWarning(t('notes.changed'));
    const { path } = selection;
    const short = fileName(path);
    const resolveShort = path.includes('/') && host.app.metadataCache.getFirstLinkpathDest(short, '')?.path === path;
    const choices = clipChoices(host.runtime.query.store, {
      path, active: host.focusPort?.getSnapshot().active?.session.source.todoId,
      related: this.index.affected(path, false, resolveShort), recent: this.recent, today: todayDateOnly(),
      projects: new Map(host.projects.map(project => [project.id, project.name])),
    });
    new ClipTaskPicker(host.app, choices, id => {
      if (!unchanged()) { new Notice(t('notes.changed')); return; }
      void this.clip(id, selection).catch(reportFailure);
    }).open();
  }
  private async clip(id: string, selection: Selection): Promise<void> {
    let before = '', after = '';
    await this.patch(id, current => {
      before = current.description;
      after = appendExcerpt(before, excerpt(selection));
      return { description: after };
    });
    this.rememberTask(id);
    this.notice(t('notes.clipped'), t('notes.undo'), async () => {
      await this.patch(id, current => {
        if (current.description !== after) throw new NoteWarning(t('notes.edited'));
        return { description: before };
      });
      new Notice(t('notes.undone'));
    });
  }
  private async rename(oldPath: string, path: string, folder: boolean): Promise<void> {
    if (this.disposed) return;
    const short = !folder && !this.host.app.metadataCache.getFirstLinkpathDest(oldPath.slice(oldPath.lastIndexOf('/') + 1), '');
    const ids = this.index.affected(oldPath, folder, short);
    // Newly typed links are absent from the confirmed projection until the
    // autosave receipt. Only a draft that actually mentions this file may flush.
    for (const session of this.sessions) session.visitUnconfirmed((id, text) => {
      if (text.includes('[[') && renameWikiLinks(text, oldPath, path, short, folder) !== text) ids.add(id);
    });
    if (!ids.size) return;
    for (const id of ids) {
      if (this.disposed) return;
      await this.patch(id, todo => {
        const links = noteLinks(todo);
        let touched = false;
        const move = (original: string) => {
          const updated = movedPath(original, oldPath, path);
          if (updated !== original) touched = true;
          return updated;
        };
        if (links.source) links.source.path = move(links.source.path);
        links.references = links.references.map(move);
        const description = renameWikiLinks(todo.description, oldPath, path, short, folder);
        const patch: TodoPatch = {};
        if (touched) patch.compatibility = withLinks(todo.compatibility, links);
        if (description !== todo.description) patch.description = description;
        return Object.keys(patch).length ? patch : null;
      }).catch(error => {
        if (!this.disposed) {
          console.error('[SW] Link update skipped', error);
          new Notice(t('notes.moved'));
        }
      });
    }
  }
  recordEvent(id: string): void {
    if (!this.disposed) void this.host.recordTaskEvent(id).catch(reportFailure);
  }
  menu(menu: Menu, todo: Todo): void {
    menu.addItem(item => item.setTitle(t('notes.ref')).setIcon('paperclip').onClick(() => this.addReference(todo.todoId)));
    if (todo.completed && todo.completedAt) menu.addItem(item => item.setTitle(t('notes.event')).setIcon('calendar-plus')
      .onClick(() => this.recordEvent(todo.todoId)));
  }
  private addReference(id: string): void {
    const { app } = this.host;
    new Picker(app, t('notes.chooseRef'), app.vault.getFiles(), file => file.path, file => {
      void this.patch(id, todo => {
        const links = noteLinks(todo);
        if (links.references.includes(file.path)) throw new NoteWarning(t('notes.already'));
        links.references.push(file.path);
        return { compatibility: withLinks(todo.compatibility, links) };
      }).catch(reportFailure);
    }).open();
  }
  private references(id: string): void {
    new ReferenceList(this.host.app, () => {
      const todo = this.host.runtime.query.get(id);
      return todo ? noteLinks(todo).references : [];
    }, path => this.openFile(path), path => this.patch(id, todo => {
      const links = noteLinks(todo);
      links.references = links.references.filter(ref => ref !== path);
      return { compatibility: withLinks(todo.compatibility, links) };
    }), () => this.addReference(id)).open();
  }
  details(row: HTMLElement, todo: Todo): (current: Todo) => void {
    let signature = '';
    return current => {
      const links = noteLinks(current), { source, references } = links;
      const key = JSON.stringify(links);
      if (signature === key) return;
      signature = key;
      row.empty();
      row.hidden = !source && !references.length;
      if (source) {
        const back = row.createEl('button', { cls: 'sws-note-source', attr: { 'aria-label': t('notes.source') + ' · ' + source.quote } });
        setIcon(back.createSpan(), 'file-text');
        back.createSpan({ text: fileName(source.path) });
        // SW suppresses native action hints. The excerpt is content, also available from the keyboard.
        row.createSpan({ cls: 'sws-source-excerpt', text: source.quote, attr: { 'aria-hidden': 'true' } });
        back.onclick = () => void this.openFile(source.path, source).catch(reportFailure);
      }
      if (references.length) {
        const button = row.createEl('button', { cls: 'sws-note-references' });
        setIcon(button.createSpan(), 'paperclip');
        button.createSpan({ text: t('notes.refs', { count: references.length }) });
        button.onclick = () => this.references(todo.todoId);
      }
    };
  }
  private async openFile(path: string, source?: NoteSource): Promise<void> {
    const { vault, workspace } = this.host.app;
    const file = vault.getFileByPath(path);
    if (!file) throw new NoteWarning(t('notes.missing'));
    const existing = workspace.getLeavesOfType('markdown').find(leaf =>
      leaf.view instanceof MarkdownView && leaf.view.file === file && (!source || leaf.view.getMode() === 'source'));
    const leaf = existing ?? workspace.getLeaf('tab');
    if (!existing) await leaf.openFile(file, source ? { state: { mode: 'source' }, active: true } : { active: true });
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
    if (!source || !(leaf.view instanceof MarkdownView) || leaf.view.file !== file) return;
    this.highlight(leaf.view.editor, source);
  }
  private highlight(editor: Editor, source: NoteSource): void {
    const range = locateSource(editor.getValue(), source);
    if (!range) return;
    const from = editor.offsetToPos(range.from), to = editor.offsetToPos(range.to);
    editor.focus();
    editor.setSelection(from, to);
    editor.scrollIntoView({ from, to }, true);
  }
}
