import { Modal, type App, type TFile } from 'obsidian';
import { additionalNotePath, suggestProjectNote } from '../data/project-context-files';
import { t } from '../i18n/messages';

/** Preview only. The owner revalidates both the primary and the exact target on submit. */
export class ProjectNoteModal extends Modal {
  constructor(app: App, private project: TFile, private createNote: (path: string) => Promise<void>, private previous?: string) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('sws-note-dialog');
    const primary = this.project.path;
    const taken = (path: string) => !!this.app.vault.getAbstractFileByPath(path) ||
      !!this.project.parent?.children.some(file => file.path.normalize().toLowerCase() === path.normalize().toLowerCase());
    const suggestion = suggestProjectNote(primary, taken);
    this.setTitle(t('projectNotes.addTitle'));
    const root = this.contentEl;
    root.addClass('sws-additional-note');
    if (this.previous) root.createEl('p',{text:t('projectNotes.replaceNew',{old:this.previous})});
    if (suggestion !== t('projectNotes.defaultName')) root.createDiv({text:t('projectNotes.otherName')});
    const label = root.createEl('label');
    label.createSpan({text:t('projectNotes.name')});
    const input = label.createEl('input', {type:'text', value:suggestion, attr:{'aria-label':t('projectNotes.name')}});
    const preview = root.createDiv({cls:'sws-create-preview',attr:{'aria-live':'polite'}});
    const error = root.createDiv({cls:'smart-workspace-modal-error',attr:{role:'alert'}});
    const footer = root.createDiv('sws-modal-footer');
    const cancel = footer.createEl('button',{text:t('create.cancel'),attr:{type:'button'}});
    const save = footer.createEl('button',{text:t('projectNotes.confirmCreate'),cls:'mod-cta',attr:{type:'button'}});
    cancel.onclick=()=>this.close();
    let path: string | undefined;
    let busy = false;
    const update = () => {
      path = undefined;
      error.empty();
      preview.empty();
      try {
        const candidate = additionalNotePath(primary, input.value);
        preview.setText(t('projectNotes.path', {path:candidate}));
        if (taken(candidate)) throw Error(t('projectNotes.duplicatePath', {path:candidate}));
        path = candidate;
      } catch (reason) {
        error.setText(reason instanceof Error ? reason.message : String(reason));
      }
      save.disabled = !path || busy;
    };
    const submit = async () => {
      if (busy) return;
      const expected = path;
      update();
      if (!path || expected !== path) return;
      if (this.project.path !== primary) {
        error.setText(t('projectNotes.projectLinkChanged'));
        return;
      }
      busy = save.disabled = cancel.disabled = input.disabled = true;
      try {
        await this.createNote(path);
        this.close();
      } catch (reason) {
        busy = cancel.disabled = input.disabled = false;
        update();
        error.setText(reason instanceof Error ? reason.message : String(reason));
      }
    };
    input.oninput = update;
    save.onclick = () => void submit();
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void submit(); }
    };
    update();
    input.focus();
    input.select();
  }
}
