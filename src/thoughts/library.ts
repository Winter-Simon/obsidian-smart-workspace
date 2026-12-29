import { App, FileSystemAdapter, TFile, normalizePath } from "obsidian";
import { readdir } from "node:fs/promises";
import { flattenStorageFolder } from "../data/flatten-storage-folder";

export const THOUGHT_LIBRARY_FOLDER = "Daily/思论库";
export const THOUGHT_METADATA_FOLDER = ".smart-workspace/thought-library";

export interface ThoughtLibraryEntry {
  schemaVersion: 1;
  thoughtId: string;
  path: string;
  createdDate: string;
  projectId: string | null;
  projectName: string;
  deleted?: boolean;
}

export function validThoughtEntry(value: unknown): value is ThoughtLibraryEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as ThoughtLibraryEntry;
  return e.schemaVersion === 1 && /^[a-f0-9-]{8,80}$/i.test(e.thoughtId)
    && typeof e.path === "string" && e.path.startsWith(THOUGHT_LIBRARY_FOLDER + "/")
    && e.path.endsWith(".md") && !e.path.split("/").includes("..")
    && /^\d{4}-\d{2}-\d{2}$/.test(e.createdDate)
    && (e.projectId === null || typeof e.projectId === "string")
    && typeof e.projectName === "string";
}

type MetadataWriter = (path: string, body: string, expected: string | null) => void;
const atomicWriters = new WeakMap<object, MetadataWriter>();
export function bindThoughtMetadata(adapter: object, write: MetadataWriter): void {
  atomicWriters.set(adapter, write);
}

export async function migrateThoughtMetadata(app: App): Promise<void> {
  const adapter = app.vault.adapter;
  if (atomicWriters.has(adapter)) return;
  if (adapter instanceof FileSystemAdapter) {
    await flattenStorageFolder(adapter.getBasePath(), "thought-library", "records", async source => {
      const entries = await readdir(source, { withFileTypes: true });
      if (entries.some(entry => !(entry.name === "records" && entry.isDirectory()) &&
        (!entry.isFile() || !/^[a-f0-9-]{8,80}\.json(?:\.bak)?$/i.test(entry.name))))
        throw Error("思论元数据目录包含未知文件，已保留原目录。");
    });
  }
}

async function folder(app: App, path: string): Promise<void> {
  if (await app.vault.adapter.exists(path)) return;
  const parent = path.slice(0, path.lastIndexOf("/"));
  if (parent) await folder(app, parent);
  if (!await app.vault.adapter.exists(path)) await app.vault.createFolder(path);
}

/**
 * Global per-thought identity and associations. Deliberately outside the
 * machine-local window registry and outside user-readable Markdown.
 * Each thought owns a separate metadata file to reduce sync collisions.
 */
export class ThoughtLibrary {
  private entries = new Map<string, ThoughtLibraryEntry>();
  private persistedText = new Map<string, string>();
  private duplicatePaths = new Set<string>();
  private app: App;
  constructor(app: App) { this.app = app; }

  async load(): Promise<void> {
    await migrateThoughtMetadata(this.app);
    if (!atomicWriters.has(this.app.vault.adapter)) await folder(this.app, THOUGHT_METADATA_FOLDER);
    const contents = await this.app.vault.adapter.list(THOUGHT_METADATA_FOLDER);
    const next = new Map<string, ThoughtLibraryEntry>();
    const rawVersions = new Map<string, string>();
    const paths = new Set<string>();
    const duplicates = new Set<string>();
    // Limit concurrent adapter reads; do not serialize every independent sidecar.
    const files = contents.files.filter((f) => f.endsWith(".json")).sort();
    for (let index = 0; index < files.length; index += 12) {
      const batch = await Promise.all(files.slice(index, index + 12).map(async (path) => ({
        path, raw: await this.app.vault.adapter.read(path)
      })));
      for (const { path, raw } of batch) {
        const entry: unknown = JSON.parse(raw);
        if (!validThoughtEntry(entry) || path !== this.metadataPath(entry.thoughtId))
          throw new Error(`思论元数据无效：${path}；未覆盖原始文件。`);
        if (!entry.deleted) {
          // Retain every original record. Cross-device merges can leave two
          // valid identities for one Markdown path; one conflict must not take
          // down the entire Thought tab (or be resolved by deleting data).
          if (paths.has(entry.path)) duplicates.add(entry.path);
          paths.add(entry.path);
        }
        next.set(entry.thoughtId, entry);
        rawVersions.set(entry.thoughtId, raw);
      }
    }
    this.entries = next;
    this.persistedText = rawVersions;
    this.duplicatePaths = duplicates;
    if (duplicates.size) console.warn(`[Smart WorkSpace] ${duplicates.size} duplicate Thought metadata paths; preserving all records and blocking ambiguous writes.`);
  }
  get conflictCount(): number { return this.duplicatePaths.size; }
  all(): ThoughtLibraryEntry[] { return [...this.entries.values()]; }
  byPath(path: string): ThoughtLibraryEntry | undefined {
    const matches = this.all().filter((e) => !e.deleted && e.path === path);
    if (matches.length <= 1) return matches[0];
    // Prefer a unique project-tagged record, preserving existing links. If
    // several conflicting tagged identities exist, never guess a winner.
    const tagged = matches.filter((e) => e.projectId !== null);
    if (tagged.length === 1) return tagged[0];
    if (tagged.length > 1) return undefined;
    return matches.sort((a, b) => a.thoughtId.localeCompare(b.thoughtId))[0];
  }
  byId(id: string): ThoughtLibraryEntry | undefined { return this.entries.get(id); }
  private metadataPath(id: string): string { return `${THOUGHT_METADATA_FOLDER}/${id}.json`; }

  async attach(file: TFile, preferredId?: string): Promise<ThoughtLibraryEntry> {
    const existing = this.byPath(file.path);
    if (existing) return existing;
    if (this.duplicatePaths.has(file.path)) throw new Error("思论关联存在多个互相冲突的项目记录；已保留原数据，请先处理冲突。");
    const date = /(?:^|\/)(\d{4}-\d{2}-\d{2}) 思论-/.exec(file.path)?.[1]
      ?? new Date(file.stat.ctime).toLocaleDateString("sv-SE");
    const id = preferredId && /^[a-f0-9-]{8,80}$/i.test(preferredId) && !this.entries.has(preferredId)
      ? preferredId : crypto.randomUUID();
    const entry: ThoughtLibraryEntry = { schemaVersion: 1, thoughtId: id,
      path: file.path, createdDate: date, projectId: null, projectName: "" };
    await this.persist(entry);
    return entry;
  }
  async setProject(id: string, projectId: string | null, projectName = ""): Promise<void> {
    const previous = this.entries.get(id);
    if (!previous) throw new Error("找不到思论关联记录");
    if (this.duplicatePaths.has(previous.path)) throw new Error("思论关联元数据重复；原记录均已保留，为避免丢失关联暂不允许修改该条思论的项目标签。");
    await this.persist({ ...previous, projectId, projectName: projectId ? projectName : "" });
  }
  async markDeleted(path: string): Promise<void> {
    if (this.duplicatePaths.has(path)) throw new Error("思论元数据重复，已停止危险删除。");
    const entry = this.byPath(path);
    if (entry) await this.persist({ ...entry, deleted: true });
  }
  async followRename(oldPath: string, path: string): Promise<void> {
    for (const entry of this.all()) {
      if (entry.path === oldPath || entry.path.startsWith(oldPath + "/")) {
        if (this.duplicatePaths.has(entry.path)) throw new Error("思论元数据重复，已停止危险重命名关联更新。");
        await this.persist({ ...entry, path: path + entry.path.slice(oldPath.length) });
      }
    }
  }
  private async persist(entry: ThoughtLibraryEntry): Promise<void> {
    if (!validThoughtEntry(entry)) throw new Error("非法思论元数据");
    const path = this.metadataPath(entry.thoughtId);
    const tmp = path + ".tmp";
    const body = JSON.stringify(entry, null, 2);
    const exists = await this.app.vault.adapter.exists(path);
    const expected = this.persistedText.get(entry.thoughtId);
    const publish = atomicWriters.get(this.app.vault.adapter);
    if (publish) {
      publish(path, body, expected ?? null);
      this.entries.set(entry.thoughtId, entry);
      this.persistedText.set(entry.thoughtId, body);
      return;
    }
    if (exists && (expected === undefined || await this.app.vault.adapter.read(path) !== expected))
      throw new Error("思论关联在其他窗口或设备发生变化，请刷新后重试；原始记录未覆盖。");
    if (!exists && expected !== undefined)
      throw new Error("思论关联文件已被外部移动或删除；为避免覆盖已停止修改。");
    // Failure to publish an index is never treated as a successful edit.
    await this.app.vault.adapter.write(tmp, body);
    if (await this.app.vault.adapter.read(tmp) !== body) throw new Error("思论元数据写后校验失败");
    if (await this.app.vault.adapter.exists(path)) {
      const backup = path + ".bak";
      if (await this.app.vault.adapter.exists(backup)) await this.app.vault.adapter.remove(backup);
      await this.app.vault.adapter.rename(path, backup);
      try { await this.app.vault.adapter.rename(tmp, path); }
      catch (error) { await this.app.vault.adapter.rename(backup, path); throw error; }
    } else await this.app.vault.adapter.rename(tmp, path);
    this.entries.set(entry.thoughtId, entry);
    this.persistedText.set(entry.thoughtId, body);
  }
}

export function isThoughtLibraryPath(path: string): boolean {
  return normalizePath(path).startsWith(THOUGHT_LIBRARY_FOLDER + "/") && path.endsWith(".md");
}

/** Non-desktop fallback uses the same canonical Markdown, never temporary drafts. */
export async function createThoughtLibraryFile(app: App, date: string, safeTitle: string): Promise<TFile> {
  await folder(app, THOUGHT_LIBRARY_FOLDER);
  const prefix = `${THOUGHT_LIBRARY_FOLDER}/${date} 思论-${safeTitle}`;
  let path = `${prefix}.md`, suffix = 2;
  while (app.vault.getAbstractFileByPath(path)) path = `${prefix} (${suffix++}).md`;
  const file = await app.vault.create(path, "");
  const library = new ThoughtLibrary(app);
  await library.load();
  await library.attach(file);
  return file;
}
