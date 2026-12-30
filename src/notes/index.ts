import type { TodoOverview, TodoStore } from '../todo/store';
import { descriptionLinks, noteLinks, type NoteSource } from './links';

export type Marker = { id: string; title: string; completed: boolean; generated: boolean };
type Entry = { paths: string[]; source: NoteSource | null; mark: Marker };
type MarkerListener = (path: string, block: string, added: boolean) => void;
const empty: ReadonlyMap<string, readonly Marker[]> = new Map();

export const pathKey = (path: string) => path.replace(/\.md$/i, '');
export function movedPath(path: string, oldPath: string, newPath: string): string {
  return path === oldPath || path.startsWith(oldPath + '/') ? newPath + path.slice(oldPath.length) : path;
}
export function renameWikiLinks(text: string, oldPath: string, nextPath: string, short = false,
  folder = !/\.[^/.]+$/.test(oldPath)): string {
  let value = '', from = 0;
  for (const { from: start, path: target, embed } of descriptionLinks(text)) {
    const ext = /\.md$/i.test(target);
    const old = ext ? oldPath : pathKey(oldPath), next = ext ? nextPath : pathKey(nextPath);
    let nextTarget = folder ? movedPath(target, oldPath, nextPath) : target === old ? next : target;
    if (short && target === old.slice(old.lastIndexOf('/') + 1)) nextTarget = next;
    if (target === nextTarget) continue;
    const at = start + (embed ? 3 : 2);
    value += text.slice(from, at) + nextTarget;
    from = at + target.length;
  }
  return value + text.slice(from);
}

/** Rebuilt from the verified store. Only roots with links occupy this index.
 * File edits and cursor moves never enumerate Todos or read the vault. */
export class NoteIndex {
  private readonly byId = new Map<string, Entry>();
  private readonly paths = new Map<string, Set<string>>();
  private readonly markers = new Map<string, Map<string, Marker[]>>();
  private readonly listeners = new Set<MarkerListener>();
  private readonly off: () => void;
  constructor(store: TodoStore) {
    store.visitRoots(row => this.replace(row));
    this.off = store.onVerifiedRoot(row => this.replace(row));
  }
  dispose(): void { this.off(); this.listeners.clear(); this.byId.clear(); this.paths.clear(); this.markers.clear(); }
  subscribe(listener: MarkerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  blocks(path: string): ReadonlyMap<string, readonly Marker[]> { return this.markers.get(path) ?? empty; }
  affected(path: string, folder = false, short = false): Set<string> {
    const key = pathKey(path), ids = new Set(this.paths.get(key));
    if (folder) for (const [other, linked] of this.paths) {
      if (other.startsWith(key + '/')) for (const id of linked) ids.add(id);
    }
    if (short) for (const id of this.paths.get(key.slice(key.lastIndexOf('/') + 1)) ?? []) ids.add(id);
    return ids;
  }
  copy(path: string, selected: string): string {
    const blocks = this.markers.get(path);
    if (!blocks || !selected.includes('^')) return selected;
    // SW adds two newlines before a standalone block anchor on a quote.
    return selected.replace(/(\r?\n\r?\n|^|[ \t])\^([a-zA-Z0-9-]+)(?=[ \t]*\r?$)/gm, (raw: string, _space: string, id: string) =>
      blocks.get(id)?.some(item => item.generated) ? '' : raw);
  }
  private replace(row: TodoOverview): void {
    const id = row.todoId, prior = this.byId.get(id);
    if (!prior && (row.deleted || (!row.compatibility.noteLinksV1 && !(row.hasLinks ?? row.description.includes('[['))))) return;
    const { source, references } = noteLinks(row);
    const paths = new Set<string>();
    if (source) paths.add(pathKey(source.path));
    for (const ref of references) paths.add(pathKey(ref));
    if (row.description.includes('[[')) for (const hit of descriptionLinks(row.description)) paths.add(pathKey(hit.path));
    const sameBlock = !!(prior?.source?.marker && source?.marker && !row.deleted &&
      prior.source.path === source.path && prior.source.block === source.block);
    const unchanged = sameBlock && prior.mark.completed === row.completed && prior.mark.title === row.title &&
      prior.mark.generated === source.generated;
    const changed: [string, string, boolean][] = [];
    if (prior) {
      for (const path of prior.paths) {
        const ids = this.paths.get(path);
        ids?.delete(id);
        if (!ids?.size) this.paths.delete(path);
      }
      if (prior.source?.marker && !sameBlock) {
        const { path, block } = prior.source;
        const groups = this.markers.get(path);
        const group = groups?.get(block)?.filter(item => item.id !== id);
        if (group?.length) groups?.set(block, group);
        else groups?.delete(block);
        if (!groups?.size) this.markers.delete(path);
        changed.push([path, block, false]);
      }
      this.byId.delete(id);
    }
    if (paths.size && !row.deleted) {
      const mark = { id, title: row.title, completed: row.completed, generated: source?.generated ?? false };
      this.byId.set(id, { paths: [...paths], source, mark });
      for (const path of paths) {
        let ids = this.paths.get(path);
        if (!ids) this.paths.set(path, ids = new Set());
        ids.add(id);
      }
      if (source?.marker && !unchanged) {
        const { path, block } = source;
        let groups = this.markers.get(path);
        if (!groups) this.markers.set(path, groups = new Map<string, Marker[]>());
        const group = groups.get(block);
        groups.set(block, sameBlock && group ? group.map(item => item.id === id ? mark : item) : [...(group ?? []), mark]);
        changed.push([path, block, !group]);
      }
    }
    for (const change of changed) for (const listener of this.listeners) listener(...change);
  }
}
