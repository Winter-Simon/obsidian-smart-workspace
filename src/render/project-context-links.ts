import { shell } from 'electron';
import { parseLinktext, type App, type TFile } from 'obsidian';
import { t } from '../i18n/messages';

type ProjectLink = { kind: 'web'; href: string } | { kind: 'note'; ref: string };

export function projectLink(raw: string): ProjectLink | null {
  const value = raw.trim();
  if (!value || value.includes('\\') || /\p{Cc}/u.test(value)) return null;
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname && (url.protocol === 'http:' || url.protocol === 'https:'))
        return { kind: 'web', href: url.href };
    } catch { /* Incomplete URL. */ }
    return null;
  }
  let ref = value;
  try { ref = decodeURIComponent(value).trim(); } catch { /* Literal percent in a note name. */ }
  if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/)|[\p{Cc}\\]/iu.test(ref)) return null;
  return { kind: 'note', ref };
}

export async function openProjectLink(app: App, source: TFile, raw: string): Promise<void> {
  const link = projectLink(raw);
  if (!link) throw Error(t('projectNotes.invalidLink'));
  if (link.kind === 'web') {
    await shell.openExternal(link.href);
    return;
  }
  const { path, subpath } = parseLinktext(link.ref);
  // Resolve using the displayed file. Never create a new note for a stale link.
  const file = path ? app.metadataCache.getFirstLinkpathDest(path, source.path) : source;
  if (!file) throw Error(t('notes.missing'));
  await app.workspace.openLinkText(file.path + subpath, source.path, 'tab');
}

/** Capture before the inline editor moves the caret and replaces the preview.
 * Wait for a click so dragging across a link never launches it on mouse down. */
export function bindProjectLinks(content: HTMLElement, open: (target: string, source: string) => void) {
  let pressed: { link: HTMLElement; x: number; y: number; moved: boolean } | undefined;
  function find(event: MouseEvent) {
    if (event.button !== 0) return;
    const el = event.target as HTMLElement | null;
    const link = el?.closest<HTMLElement>('a[data-href],a[href],.cm-project-note-wikilink[data-target],[data-project-link]');
    if (!link || !content.contains(link) || !link.closest('.sws-context-markdown') ||
        link.closest('.internal-embed,pre,code')) return;
    if ((event.altKey || event.shiftKey) && link.closest('.cm-editor')) return;
    if (link.closest('.sws-context-source-line') && !event.ctrlKey && !event.metaKey) return;
    return link;
  }
  function down(event: MouseEvent) {
    const link = find(event);
    pressed = link ? { link, x: event.clientX, y: event.clientY, moved: false } : undefined;
    if (link?.closest('.cm-editor')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  function moved(event: MouseEvent) {
    if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= 5) pressed.moved = true;
  }
  function click(event: MouseEvent) {
    const link = find(event);
    moved(event);
    const start = pressed;
    pressed = undefined;
    if (!link) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.altKey || event.shiftKey || (event.detail && (!start || start.link !== link || start.moved))) return;
    const target = link.dataset.projectLink ?? link.dataset.target ?? link.dataset.href ?? link.getAttribute('href');
    const source = link.closest<HTMLElement>('.sws-context-markdown')?.dataset.sourcePath;
    if (target && source) open(target, source);
  }
  content.addEventListener('mousedown', down, true);
  content.addEventListener('mousemove', moved, true);
  content.addEventListener('click', click, true);
  return () => {
    content.removeEventListener('mousedown', down, true);
    content.removeEventListener('mousemove', moved, true);
    content.removeEventListener('click', click, true);
  };
}
