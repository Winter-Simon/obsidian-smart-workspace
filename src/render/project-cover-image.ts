import { setIcon, type Vault } from 'obsidian';
import { t } from '../i18n/messages';

/** The note owns the path. A missing or partially downloaded file changes only
 * the cover presentation, never the note or the saved project configuration. */
export function renderProjectImage(cover: HTMLElement, vault: Vault, path: string): void {
  cover.dataset.swsProjectImage = path;
  cover.empty();
  delete cover.dataset.swsMissingImage;
  cover.removeAttribute('aria-description');
  const missing = () => {
    const message = t('notes.missing') + ' · ' + path;
    cover.dataset.swsMissingImage = '';
    cover.setAttribute('aria-description', message);
    setIcon(cover, 'image-off');
  };
  if (!vault.getAbstractFileByPath(path)) {
    missing();
    return;
  }
  const image = cover.createEl('img', { attr: { alt: '' } });
  image.onerror = () => {
    if (image.parentElement === cover) {
      image.remove();
      missing();
    }
  };
  image.src = vault.adapter.getResourcePath(path);
}

export function refreshProjectImages(doc: Document, vault: Vault, path: string): void {
  doc.querySelectorAll<HTMLElement>('[data-sws-project-image]').forEach(cover => {
    if (cover.dataset.swsProjectImage === path) renderProjectImage(cover, vault, path);
  });
}
