import type { TFile } from 'obsidian';

/** Identity belongs to the ordinary context note; paths are never a fallback identity. */
export class ProjectContextIndex {
  private owners = new Map<TFile,string>();
  private byId = new Map<string,Set<TFile>>();
  files(id: string): readonly TFile[] { return [...this.byId.get(id) ?? []]; }
  update(file:TFile, marker:unknown): readonly string[] {
    const prev = this.owners.get(file);
    const next = typeof marker === 'string' && marker.trim() ? marker : undefined;
    if (prev === next) return [];
    if (prev) {
      const set=this.byId.get(prev)!; set.delete(file);
      if (!set.size) this.byId.delete(prev);
      this.owners.delete(file);
    }
    if (next) {
      const set=this.byId.get(next) ?? new Set<TFile>();
      set.add(file); this.byId.set(next,set); this.owners.set(file,next);
    }
    return [...new Set([prev,next].filter((x):x is string=>!!x))];
  }
  markedFiles() { return this.owners.keys(); }
  owner(file:TFile) { return this.owners.get(file); }
}
