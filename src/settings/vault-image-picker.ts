import { t } from '../i18n/messages';
import { SuggestModal, type App, type TFile } from 'obsidian';
import { isBrandingImagePath } from '../data/branding';

/** References an existing Vault image. Never imports, copies or modifies it. */
export class VaultImagePicker extends SuggestModal<TFile> {
  constructor(app: App, private readonly choose: (file: TFile) => void, private readonly accept: (file: TFile) => boolean = () => true) {
    super(app); this.setPlaceholder(t('settings.searchVaultImages'));
    this.modalEl.addClass('sws-note-dialog');
  }
  getSuggestions(query: string): TFile[] {
    const text = query.trim().toLocaleLowerCase();
    return this.app.vault.getFiles().filter(file => this.accept(file) && isBrandingImagePath(file.path)
      && (!text || file.path.toLocaleLowerCase().includes(text))).slice(0, 100);
  }
  renderSuggestion(file: TFile, el: HTMLElement): void { el.setText(file.path); }
  onChooseSuggestion(file: TFile): void {
    if (this.app.vault.getAbstractFileByPath(file.path) === file && this.accept(file) && isBrandingImagePath(file.path)) this.choose(file);
  }
}
