import type { App, TFile } from "obsidian";

interface Entry { mtime: number; content: string; }
const caches = new WeakMap<object, MarkdownFileCache>();

export class MarkdownFileCache {
  private app: App;
  private entries = new Map<string, Entry>();
  constructor(app: App) { this.app = app; }
  invalidate(path: string): void { this.entries.delete(path.replace(/\\/g, "/")); }
  rename(oldPath: string, newPath: string): void { this.invalidate(oldPath); this.invalidate(newPath); }
  async read(file: TFile): Promise<string> {
    const cached = this.entries.get(file.path);
    if (cached?.mtime === file.stat.mtime) return cached.content;
    const content = await this.app.vault.cachedRead(file);
    this.entries.set(file.path, { mtime: file.stat.mtime, content });
    return content;
  }
}

export function markdownCacheFor(app: App): MarkdownFileCache {
  let cache = caches.get(app as object);
  if (!cache) { cache = new MarkdownFileCache(app); caches.set(app as object, cache); }
  return cache;
}
