import { Modal, type App } from 'obsidian';
import { t } from '../i18n/messages';
import type { DiaryWriteRequest } from '../focus/types';
import type { DiaryOffer, DiaryPrompt } from './diary-prompt';
import { mountDiaryPicker, type DiaryPicker } from './diary-picker';

export class DiarySkipped extends Error {
  constructor() { super(t('diary.skipped')); }
}

class DiaryModal extends Modal {
  private picker?: DiaryPicker;
  private submitting = false;
  private closed = false;
  constructor(app: App, private prompt: DiaryPrompt, private offer: DiaryOffer,
    private finish: (request?: DiaryWriteRequest) => void) { super(app); }
  onOpen(): void {
    this.modalEl.addClass('sws-note-dialog');
    this.setTitle(t('diary.preview'));
    const root = this.contentEl.createDiv();
    const problem = this.contentEl.createDiv({ cls: 'sws-diary-error', attr: { role: 'alert' } });
    const actions = this.contentEl.createDiv('modal-button-container');
    const cancel = actions.createEl('button', { text: t('diary.skip') });
    const submit = actions.createEl('button', { cls: 'mod-cta', text: t('diary.confirm') });
    cancel.onclick = () => this.close();
    this.picker = mountDiaryPicker(root, this.offer, () => '', input => {
      problem.empty();
      void this.prompt.preview(input).then(result => this.picker?.paint(result));
    }, ready => { submit.disabled = !ready || this.submitting; });
    submit.onclick = async () => {
      const key = this.picker?.token();
      if (!key || this.submitting) return;
      this.submitting = submit.disabled = cancel.disabled = true;
      try {
        const request = await this.prompt.confirm(key, '');
        if (!this.closed) { this.finish(request); this.close(); }
      } catch (error) {
        this.submitting = cancel.disabled = false;
        this.picker?.refresh();
        problem.setText(error instanceof Error ? error.message : t('diary.changed'));
      }
    };
  }
  onClose(): void {
    this.closed = true;
    this.picker?.dispose();
    this.picker = undefined;
    this.finish();
    this.contentEl.empty();
  }
}

export async function confirmFlashnote(app: App, prompt: DiaryPrompt, review: (visible: boolean) => void) {
  const offer = await prompt.offer();
  if (offer.initial?.token && prompt.confirmed) return prompt.confirm(offer.initial.token, '');
  review(true);
  try {
    const approved = await new Promise<DiaryWriteRequest | undefined>(resolve =>
      new DiaryModal(app, prompt, offer, resolve).open());
    if (!approved) throw new DiarySkipped();
    return approved;
  } finally { review(false); }
}
