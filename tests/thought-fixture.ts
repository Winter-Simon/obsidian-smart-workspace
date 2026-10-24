import { TFile, type App, type DataAdapter } from "obsidian";
import { ThoughtRegistry } from "../src/thoughts/registry.ts";
import { ThoughtWorkspace } from "../src/thoughts/workspace.ts";

export class ThoughtFile extends TFile {
  stat = { ctime: 1, mtime: 1, size: 0 };
  path: string;
  constructor(path: string) { super(); this.path = path; }
  get basename() { return this.path.split("/").pop()!.replace(/\.md$/, ""); }
}
export function thoughtFixture(debounceMs = 700) {
  const metadata = new Map<string, string>(), files = new Map<string, ThoughtFile>(), content = new Map<ThoughtFile, string>(), folders = new Set<string>();
  let failSave = false, failMetadata = false, failTrash = false;
  let beforeProcess: (() => Promise<void>) | undefined;
  let onRename: ((oldPath: string, newPath: string) => Promise<void>) | undefined;
  let processCount = 0, identity = 0;
  const adapter = {
    exists: async (path: string) => metadata.has(path) || folders.has(path),
    list: async (folder: string) => ({
      files: [...metadata.keys()].filter((file) => file.startsWith(folder + "/") && file.endsWith(".json")),
      folders: []
    }),
    read: async (path: string) => { if (!metadata.has(path)) throw new Error("missing metadata"); return metadata.get(path)!; },
    mkdir: async (path: string) => { folders.add(path); },
    write: async (path: string, text: string) => { if (failMetadata) throw new Error("metadata write failed"); metadata.set(path, text); },
    rename: async (oldPath: string, path: string) => { if (failMetadata) throw new Error("metadata rename failed"); metadata.set(path, metadata.get(oldPath)!); metadata.delete(oldPath); },
    remove: async (path: string) => { metadata.delete(path); }
  } as unknown as DataAdapter;
  const add = (path: string, text = "") => { const file = new ThoughtFile(path); files.set(path, file); content.set(file, text); return file; };
  const rename = async (file: ThoughtFile, path: string) => { const oldPath = file.path; files.delete(oldPath); file.path = path; files.set(path, file); await onRename?.(oldPath, path); };
  const app = {
    vault: {
      adapter, getMarkdownFiles: () => [...files.values()], getAbstractFileByPath: (path: string) => files.get(path) ?? (folders.has(path) ? {} : null),
      read: async (file: ThoughtFile) => { if (!content.has(file)) throw new Error("file missing"); return content.get(file)!; },
      cachedRead: async (file: ThoughtFile) => content.get(file)!,
      create: async (path: string, text: string) => add(path, text), createFolder: async (path: string) => { folders.add(path); }, rename,
      process: async (file: ThoughtFile, callback: (text: string) => string) => {
        processCount++; await beforeProcess?.();
        if (failSave) throw new Error("disk unavailable");
        if (files.get(file.path) !== file) throw new Error("file missing");
        const next = callback(content.get(file)!); content.set(file, next); return next;
      }
    }, fileManager: { renameFile: rename, trashFile: async (file: ThoughtFile) => {
      if (failTrash) throw new Error("trash unavailable");
      if (files.get(file.path) !== file) throw new Error("file missing");
      files.delete(file.path); content.delete(file);
    } }
  } as unknown as App;
  const registry = new ThoughtRegistry(adapter, "fixture-machine");
  const workspace = new ThoughtWorkspace(app, registry, () => `thought-${String(++identity).padStart(8, "0")}`, debounceMs);
  onRename = (oldPath, newPath) => workspace.followRename(oldPath, newPath);
  return { app, metadata, files, content, folders, add, rename, registry, workspace,
    get processCount() { return processCount; },
    set failSave(value: boolean) { failSave = value; }, set failMetadata(value: boolean) { failMetadata = value; },
    set failTrash(value: boolean) { failTrash = value; },
    set beforeProcess(value: (() => Promise<void>) | undefined) { beforeProcess = value; },
    recreate: () => new ThoughtWorkspace(app, new ThoughtRegistry(adapter, "fixture-machine"), () => `reloaded-${++identity}`, debounceMs)
  };
}
