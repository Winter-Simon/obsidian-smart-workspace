import { FuzzySuggestModal, Modal, Notice, Scope, setIcon, TFile, type App } from 'obsidian';
import { t } from '../i18n/messages';
import { uiDate } from '../i18n/language';
import { todayDateOnly } from '../utils/date';
import { mountTodayProjectPicker, type TodayProjectOption } from '../render/today-project-picker';
import { openSharedDatePicker, type SharedDatePickerHandle } from '../render/shared-date-picker';
import type { Selection } from './links';

export class Picker<T> extends FuzzySuggestModal<T> {
  constructor(app: App, placeholder: string, private items: T[], private label: (item: T) => string, private choose: (item: T) => void) {
    super(app);
    this.setPlaceholder(placeholder);
    this.modalEl.addClass('sws-note-picker');
  }
  getItems(): T[] { return this.items; }
  getItemText(item: T): string { return this.label(item); }
  onChooseItem(item: T): void { this.choose(item); }
}

type NewTask = { title: string; scheduledDate: string | null; projectId: string | null; marker: boolean };
export class CreateFromSelection extends Modal {
  private projectPicker?: ReturnType<typeof mountTodayProjectPicker>;
  private datePicker?: SharedDatePickerHandle;
  constructor(app: App, private selected: Selection, private projects: () => Promise<readonly TodayProjectOption[]>,
    private create: (value: NewTask) => Promise<void>) {
    super(app);
    // Obsidian handles Escape before a nested control's DOM keydown handler.
    this.scope = new Scope(this.scope);
    this.scope.register([], 'Escape', event => {
      if (event.isComposing) return false;
      if (this.projectPicker && !this.projectPicker.list.hidden) this.projectPicker.close(true);
      else if (this.datePicker) this.datePicker.close(true);
      else this.close();
      return false;
    });
  }
  onOpen(): void {
    this.setTitle(t('notes.create'));
    this.modalEl.addClass('sws-note-modal', 'sws-note-create');
    const form = this.contentEl.createEl('form', { cls: 'sws-note-form' });
    const titleBox = form.createDiv({ cls: 'sws-note-title-box' });
    const name = titleBox.createEl('textarea', { cls: 'sws-note-title', attr: { rows: 1, maxlength: 500, 'aria-label': t('notes.newTitle'), required: '' } });
    name.value = this.selected.quote.replace(/\s+/g, ' ').trim().slice(0, 500);
    const syncTitle = () => { titleBox.dataset.title = name.value; };
    name.addEventListener('input', syncTitle);
    syncTitle();
    const row = form.createDiv({ cls: 'sws-note-fields' });
    const choices: TodayProjectOption[] = [];
    let projectId: string | null = null, scheduledDate: string | null = null;
    const project = this.projectPicker = mountTodayProjectPicker(row, {
      projects: choices, compact: true, popupParent: this.containerEl, value: null, onChange: value => { projectId = value; },
    });
    project.list.addClass('sws-note-options');
    const arrow = project.trigger.createSpan({ cls: 'sws-note-chevron', attr: { 'aria-hidden': 'true' } });
    setIcon(arrow, 'chevron-down');
    project.trigger.disabled = true;
    void this.projects().then(values => {
      if (this.projectPicker !== project) return;
      choices.push(...values);
      project.trigger.disabled = false;
    }).catch(() => { if (this.projectPicker === project) new Notice(t('notes.projectError')); });
    const field = row.createDiv({ cls: 'sws-note-date' });
    const date = field.createEl('button', { attr: { type: 'button', 'aria-haspopup': 'dialog' } });
    const dateIcon = date.createSpan({ attr: { 'aria-hidden': 'true' } });
    const dateLabel = date.createSpan();
    setIcon(date.createSpan({ cls: 'sws-note-chevron', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
    const updateDate = () => {
      const today = scheduledDate === todayDateOnly();
      setIcon(dateIcon, today ? 'sun' : 'calendar-days');
      date.toggleClass('has-date', !!scheduledDate);
      dateLabel.textContent = !scheduledDate ? t('notes.unscheduled') : today ? t('calendar.today')
        : uiDate(new Date(scheduledDate + 'T12:00:00'), { year: 'numeric', month: 'short', day: 'numeric' });
      date.setAttribute('aria-label', t('notes.date') + ' · ' + dateLabel.textContent);
      date.setAttribute('aria-expanded', String(!!this.datePicker));
    };
    date.onclick = () => {
      if (this.datePicker) { this.datePicker.close(); return; }
      this.datePicker = openSharedDatePicker({
        anchor: date, currentDate: scheduledDate, popupParent: this.containerEl,
        onConfirm(value) { scheduledDate = value; updateDate(); },
        onClose: () => { this.datePicker = undefined; date.setAttribute('aria-expanded', 'false'); },
      });
      this.datePicker.popup.addClass('sws-note-options');
      date.setAttribute('aria-expanded', 'true');
    };
    updateDate();
    const marker = form.createEl('label', { cls: 'sws-note-opt' });
    const check = marker.createSpan({ cls: 'sws-note-check' });
    const enabled = check.createEl('input', { type: 'checkbox' });
    enabled.disabled = !this.selected.anchor;
    marker.toggleClass('is-disabled', enabled.disabled);
    setIcon(check.createSpan({ attr: { 'aria-hidden': 'true' } }), 'check');
    const hint = marker.createSpan({ text: t('notes.marker') });
    hint.createEl('small', { text: t(!this.selected.anchor ? 'notes.unsupported' : this.selected.block ? 'notes.existing' : 'notes.insertId') });
    const footer = form.createDiv({ cls: 'modal-button-container' });
    const cancel = footer.createEl('button', { text: t('notes.cancel'), attr: { type: 'button' } });
    const confirm = footer.createEl('button', { text: t('notes.confirm'), attr: { type: 'submit' }, cls: 'mod-cta' });
    cancel.onclick = () => this.close();
    name.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing && !event.shiftKey) { event.preventDefault(); form.requestSubmit(); }
    };
    form.onsubmit = e => {
      e.preventDefault();
      const title = name.value.replace(/\s+/g, ' ').trim();
      if (confirm.disabled || !title) return;
      confirm.disabled = cancel.disabled = true;
      void this.create({ title, scheduledDate, projectId, marker: enabled.checked })
        .then(() => this.close()).catch(error => {
          reportFailure(error);
          // A rejected SW intent may still be retained for retry in the workspace.
          this.close();
        });
    };
    name.focus();
    name.select();
  }
  onClose(): void {
    this.datePicker?.dispose();
    this.projectPicker?.dispose();
    this.projectPicker = undefined;
    this.contentEl.empty();
  }
}
export function reportFailure(error: unknown): void {
  if (error instanceof NoteWarning) { new Notice(error.message); return; }
  console.error('[SW] Note operation failed', error);
  new Notice(t('notes.fail'));
}
export class NoteWarning extends Error {}

export class ReferenceList extends Modal {
  constructor(app: App, private read: () => string[], private openFile: (path: string) => Promise<void>,
    private unlink: (path: string) => Promise<void>, private add: () => void) { super(app); }
  onOpen(): void {
    this.modalEl.addClass('sws-note-modal');
    const files = this.read();
    this.setTitle(t('notes.refs', { count: files.length }));
    this.contentEl.empty();
    if (!files.length) { this.close(); return; }
    const list = this.contentEl.createDiv({ cls: 'sws-note-files' });
    for (const path of files) {
      const file = this.app.vault.getFileByPath(path);
      const row = list.createDiv({ cls: 'sws-note-file' });
      const target = row.createEl('button', { cls: 'sws-note-file-open', attr: { title: path } });
      setIcon(target.createSpan(), file instanceof TFile && file.extension === 'md' ? 'file-text' : 'paperclip');
      const label = target.createSpan();
      label.createSpan({ text: file?.name ?? path });
      if (!file || path.includes('/')) label.createEl('small', { text: !file ? t('notes.missing') : path.slice(0, path.lastIndexOf('/')) });
      target.disabled = !file;
      target.onclick = () => { this.close(); void this.openFile(path).catch(reportFailure); };
      const remove = row.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': t('notes.unlink') } });
      setIcon(remove, 'unlink');
      remove.onclick = () => {
        remove.disabled = true;
        void this.unlink(path).then(() => { if (list.isConnected) this.onOpen(); })
          .catch(error => { reportFailure(error); remove.disabled = false; });
      };
    }
    const add = this.contentEl.createEl('button', { cls: 'sws-note-add', text: t('notes.ref') });
    add.onclick = () => { this.close(); this.add(); };
  }
  onClose(): void { this.contentEl.empty(); }
}

export class KeyEventDialog extends Modal {
  constructor(app: App, private path: string, private initial: string, private saveEvent: (title: string) => Promise<void>,
    private release: () => void) { super(app); }
  onOpen(): void {
    this.setTitle(t('notes.event'));
    this.modalEl.addClass('sws-note-modal');
    const form = this.contentEl.createEl('form', { cls: 'sws-note-form' });
    const target = form.createDiv({ cls: 'sws-note-target' });
    setIcon(target.createSpan(), 'calendar-days');
    target.createSpan({ text: this.path });
    const field = form.createEl('input', { type: 'text', value: this.initial, attr: { required: '', 'aria-label': t('notes.eventTitle') } });
    const message = form.createDiv({ cls: 'sws-note-error', attr: { role: 'status' } });
    const footer = form.createDiv({ cls: 'modal-button-container' });
    const cancel = footer.createEl('button', { text: t('notes.cancel'), attr: { type: 'button' } });
    cancel.onclick = () => this.close();
    const save = footer.createEl('button', { text: t('notes.saveEvent'), attr: { type: 'submit' }, cls: 'mod-cta' });
    form.onsubmit = e => {
      e.preventDefault();
      const value = field.value.trim();
      if (!value || save.disabled) return;
      save.disabled = cancel.disabled = true;
      void this.saveEvent(value).then(() => this.close()).catch(error => {
        message.textContent = error instanceof NoteWarning ? error.message : t('notes.eventFailed');
        console.error('[SW] Key event', error);
        save.disabled = cancel.disabled = false;
      });
    };
    field.focus();
    field.select();
  }
  onClose(): void { this.contentEl.empty(); this.release(); }
}
