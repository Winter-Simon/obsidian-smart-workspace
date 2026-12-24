import { Notice, type App, type Plugin, type TFile } from 'obsidian';
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { droppedPaths, wiki } from './links';
import { pathKey } from './index';
import { t } from '../i18n/messages';

type Candidate = { path: string; lower: string; label: string };
/** No file enumeration at startup or during plain editing. */
export class DescriptionFiles {
  private cache?: Candidate[];
  constructor(private plugin: Plugin) {
    const vault = plugin.app.vault;
    const reset = () => { this.cache = undefined; };
    plugin.registerEvent(vault.on('create', reset));
    plugin.registerEvent(vault.on('delete', reset));
    plugin.registerEvent(vault.on('rename', reset));
  }
  complete = (context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/\[\[[^\[\]#|\n]*/);
    if (!match) return null;
    const needle = match.text.slice(2).toLowerCase();
    const candidates = this.cache ??= this.plugin.app.vault.getFiles().map(file => ({
      path: file.path, lower: file.path.toLowerCase(), label: file.name,
    }));
    const options: Completion[] = [];
    for (const file of candidates) {
      if (needle && !file.lower.includes(needle)) continue;
      options.push({
        label: file.label, detail: file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : undefined,
        type: /\.md$/i.test(file.path) ? 'text' : 'file',
        apply: (view, _completion, from, to) => {
          const insert = pathKey(file.path) + ']]';
          if (view.state.sliceDoc(to, to + 2) === ']]') to += 2;
          view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' });
        },
      });
      if (options.length === 50) break;
    }
    return options.length ? { from: match.from + 2, options, filter: false } : null;
  };
}
export function droppedLinks(app: App, transfer: DataTransfer): string {
  const paths = droppedPaths(transfer.getData('text/uri-list') || transfer.getData('text/plain'), app.vault.getName());
  const files: TFile[] = [];
  for (const path of paths) {
    const file = app.vault.getFileByPath(path) ?? app.vault.getFileByPath(path + '.md') ?? app.metadataCache.getFirstLinkpathDest(path, '');
    if (file) files.push(file);
  }
  return files.map(file => wiki(file.path)).join(' ');
}
export async function saveImage(app: App, image: File, source: string): Promise<string | null> {
  const ext = /^image\/(png|jpe?g|gif|webp|bmp)$/i.exec(image.type)?.[1]?.toLowerCase();
  if (!ext) return null;
  try {
    const bytes = await image.arrayBuffer();
    const name = 'Pasted image ' + new Date().toISOString().replace(/\D/g, '') + '.' + (ext === 'jpeg' ? 'jpg' : ext);
    const path = await app.fileManager.getAvailablePathForAttachment(name, source);
    return (await app.vault.createBinary(path, bytes)).path;
  } catch (error) {
    console.error('[SW] Could not save pasted image', error);
    new Notice(t('notes.imageError'));
    return null;
  }
}
