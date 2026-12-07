import { TFile, normalizePath, type App } from "obsidian";
import { safeDraftTitle, TEMP_DRAFT_FOLDER } from "../data/temporary-drafts";
import { ThoughtRegistry, thoughtContentHash, type ThoughtRecord, type ThoughtBounds, type ThoughtMonitor } from "./registry";
import type { ThoughtLauncherRecord } from "./launcher";
import { ThoughtLibrary, THOUGHT_LIBRARY_FOLDER, isThoughtLibraryPath } from "./library";

export type ThoughtSaveStatus = "saved" | "dirty" | "saving" | "error" | "conflict" | "missing";
interface ThoughtSession {
  base: string;
  draft: string;
  revision: number;
  savedRevision: number;
  replacement: number;
  status: ThoughtSaveStatus;
  error: string;
  paused: number;
  timer?: number;
  saving?: Promise<boolean>;
}
export interface ThoughtProjection {
  record: ThoughtRecord;
  content: string;
  revision: number;
  savedRevision: number;
  replacement: number;
  status: ThoughtSaveStatus;
  error: string;
  paused: boolean;
}
class ThoughtConflict extends Error {}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function thoughtTitleFromPath(path: string): string {
  return path.split("/").pop()!.replace(/\.md$/i, "").replace(/^\d{4}-\d{2}-\d{2} 思论-/, "");
}
export function isThoughtDraftPath(path: string): boolean {
  return path.startsWith(`${TEMP_DRAFT_FOLDER}/`) && /\/\d{4}-\d{2}-\d{2} 思论-.+\.md$/.test(path);
}

/** Plugin-side content owner. Native windows never write Vault files. */
export class ThoughtWorkspace {
  private initialized: Promise<void> | null = null;
  private readonly files = new Map<string, TFile>();
  private readonly sessions = new Map<string, ThoughtSession>();
  private readonly listeners = new Set<(id?: string) => void>();
  private disposed = false;
  private loaded = false;
  readonly app: App;
  readonly registry: ThoughtRegistry;
  readonly library: ThoughtLibrary;
  private newId: () => string;
  private debounceMs: number;
  constructor(app: App, registry: ThoughtRegistry, newId: () => string = () => crypto.randomUUID(), debounceMs = 700) {
    this.app = app; this.registry = registry; this.library = new ThoughtLibrary(app);
    this.newId = newId; this.debounceMs = debounceMs;
  }

  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("思论编辑器已停止"));
    if (!this.initialized) this.initialized = (async () => {
      await this.registry.load();
      await this.library.load();
      this.loaded = true;
      if (this.disposed) return;
      for (const record of this.registry.records) {
        const file = this.app.vault.getAbstractFileByPath(record.path);
        if (file instanceof TFile && !record.missing) this.files.set(record.thoughtId, file);
        else record.missing = true;
      }
      await this.discover();
    })().catch((error) => { this.initialized = null; throw error; });
    return this.initialized;
  }
  subscribe(listener: (id?: string) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit(id?: string): void { for (const listener of this.listeners) listener(id); }
  private record(id: string): ThoughtRecord {
    const record = this.registry.records.find((item) => item.thoughtId === id);
    if (!record) throw new Error("思论不存在");
    return record;
  }
  private file(id: string): TFile {
    const record = this.record(id);
    const file = this.files.get(id);
    if (record.missing || !file || this.app.vault.getAbstractFileByPath(file.path) !== file) throw new Error("思论文件已移除，草稿已保留；不会重新创建旧路径。");
    return file;
  }
  private async register(file: TFile): Promise<ThoughtRecord> {
    const metadata = isThoughtLibraryPath(file.path) ? await this.library.attach(file) : undefined;
    const existing = this.registry.records.find((item) => !item.missing && (this.files.get(item.thoughtId) === file || item.path === file.path));
    if (existing) {
      if (metadata && existing.thoughtId !== metadata.thoughtId) {
        this.files.delete(existing.thoughtId);
        existing.thoughtId = metadata.thoughtId;
      }
      existing.path = file.path;
      existing.title = thoughtTitleFromPath(file.path);
      existing.missing = false;
      this.files.set(existing.thoughtId, file);
      return existing;
    }
    const record: ThoughtRecord = {
      thoughtId: metadata?.thoughtId ?? this.newId(), path: file.path, title: thoughtTitleFromPath(file.path),
      alwaysOnTop: true, resident: false, lastOpenedAt: 0, missing: false
    };
    this.registry.records.push(record);
    this.files.set(record.thoughtId, file);
    return record;
  }
  async discover(): Promise<void> {
    const before = JSON.stringify(this.registry.records);
    for (const file of this.app.vault.getMarkdownFiles().filter((f) => isThoughtLibraryPath(f.path) || isThoughtDraftPath(f.path))) await this.register(file);
    // Avoid rewriting unchanged machine-local metadata every time Obsidian starts.
    if (JSON.stringify(this.registry.records) !== before) await this.registry.persist();
    this.emit();
  }
  async attach(file: TFile): Promise<void> {
    const previous = this.registry.records.length;
    await this.register(file);
    if (this.registry.records.length !== previous) { await this.registry.persist(); this.emit(); }
  }
  list(query = ""): ThoughtLauncherRecord[] {
    const search = query.trim().toLocaleLowerCase();
    return this.registry.records.filter((record) => !record.missing && this.files.has(record.thoughtId))
      .map(record => ({ ...record, projectName: this.library.byId(record.thoughtId)?.projectName ?? "", projectId: this.library.byId(record.thoughtId)?.projectId ?? null, createdAt: this.files.get(record.thoughtId)?.stat.ctime ?? 0 }))
      .filter(record => !search || `${record.title} ${record.path} ${record.projectName}`.toLocaleLowerCase().includes(search))
      .sort((a, b) => Number(b.resident) - Number(a.resident) || b.lastOpenedAt - a.lastOpenedAt || a.path.localeCompare(b.path, "zh-Hans-CN"));
  }
  projectThoughts(projectId: string): ThoughtLauncherRecord[] { return this.list().filter((record) => record.projectId === projectId); }
  async assignProject(id: string, projectId: string | null, projectName = ""): Promise<void> {
    await this.initialize();
    await this.library.setProject(id, projectId, projectName);
    this.emit(id);
  }
  async create(date: string, rawTitle: string, projectId: string | null = null, projectName = "", preferredId = ""): Promise<string> {
    await this.initialize();
    if (!rawTitle.trim()) throw new Error("请输入思论标题。");
    if (preferredId && !/^[a-f0-9-]{8,80}$/i.test(preferredId)) throw new Error("Invalid external thought ID");
    // An externally supplied stable ID is replay-safe even if the receipt was
    // not written after a successful Vault operation.
    const priorRecord = preferredId ? this.library.byId(preferredId) : undefined;
    if (priorRecord) {
      if (priorRecord.deleted || !this.app.vault.getAbstractFileByPath(priorRecord.path)) throw new Error("Previous thought was removed; refusing to recreate it");
      return priorRecord.thoughtId;
    }
    const basename = `${date} 思论-${safeDraftTitle(rawTitle)}`;
    if (!this.app.vault.getAbstractFileByPath(THOUGHT_LIBRARY_FOLDER))
      await this.app.vault.createFolder(THOUGHT_LIBRARY_FOLDER);
    let path = `${THOUGHT_LIBRARY_FOLDER}/${basename}.md`;
    if (preferredId && this.app.vault.getAbstractFileByPath(path)) {
      // An unrelated Thought with the same human title must not be reused.
      path = `${THOUGHT_LIBRARY_FOLDER}/${basename} (${preferredId.slice(0, 8)}).md`;
      if (this.app.vault.getAbstractFileByPath(path)) throw new Error("External thought path collision");
    }
    const prior = this.app.vault.getAbstractFileByPath(path);
    const file = prior instanceof TFile ? prior : await this.app.vault.create(path, "");
    if (preferredId) await this.library.attach(file, preferredId);
    const record = await this.register(file);
    if (preferredId && record.thoughtId !== preferredId) throw new Error("External thought metadata ID collision");
    if (projectId) await this.library.setProject(record.thoughtId, projectId, projectName);
    await this.registry.persist();
    this.emit();
    return record.thoughtId;
  }
  async open(id: string): Promise<ThoughtProjection> {
    await this.initialize();
    const record = this.record(id);
    if (!this.sessions.has(id)) {
      const base = await this.app.vault.read(this.file(id));
      const session: ThoughtSession = { base, draft: base, revision: 0, savedRevision: 0, replacement: 0, status: "saved", error: "", paused: 0 };
      const recovery = await this.registry.recovery(id);
      if (recovery && recovery.content !== base) {
        session.draft = recovery.content;
        session.revision = 1;
        session.status = !recovery.conflict && recovery.baseHash === await thoughtContentHash(base) ? "error" : "conflict";
        session.error = session.status === "conflict" ? "正文已有外部修改；恢复草稿已保留，请选择重新载入或保留当前草稿。" : "已恢复未保存草稿，请重试保存。";
      }
      this.sessions.set(id, session);
      if (session.status === "dirty") this.schedule(id);
    } else await this.externalModify(this.file(id));
    record.lastOpenedAt = Date.now();
    await this.registry.persist();
    this.emit(id);
    return this.projection(id);
  }
  projection(id: string): ThoughtProjection {
    const session = this.sessions.get(id);
    if (!session) throw new Error("思论编辑会话尚未打开");
    return { record: structuredClone(this.record(id)), content: session.draft, revision: session.revision, savedRevision: session.savedRevision,
      replacement: session.replacement, status: session.status, error: session.error, paused: session.paused > 0 };
  }
  edit(id: string, content: string, replacement?: number): void {
    const session = this.sessions.get(id);
    if (!session || this.disposed || content === session.draft) return;
    session.draft = content;
    session.revision++;
    if (replacement !== undefined && replacement !== session.replacement) {
      session.status = "conflict"; session.error = "正文已有外部修改，当前窗口草稿已保留。";
    } else if (session.status !== "conflict" && session.status !== "missing") { session.status = "dirty"; session.error = ""; }
    this.schedule(id);
    this.emit(id);
    if (session.status === "conflict" || session.status === "missing") void this.preserve(id).catch((error) => this.recoveryError(id, error));
  }
  private schedule(id: string): void {
    const session = this.sessions.get(id)!;
    if (session.timer) window.clearTimeout(session.timer);
    if (!this.disposed && !session.paused && session.status !== "conflict" && session.status !== "missing") {
      session.timer = window.setTimeout(() => { session.timer = undefined; void this.save(id); }, this.debounceMs);
    }
  }
  async save(id: string, allowPaused = false): Promise<boolean> {
    const session = this.sessions.get(id)!;
    if (session.paused && !allowPaused) return false;
    if (session.saving) return session.saving;
    if (session.timer) window.clearTimeout(session.timer);
    session.timer = undefined;
    if (session.status === "conflict" || session.status === "missing") return false;
    if (session.draft === session.base) { session.status = "saved"; session.savedRevision = session.revision; this.emit(id); return true; }
    const content = session.draft, expected = session.base, revision = session.revision;
    session.status = "saving";
    session.error = "";
    this.emit(id);
    session.saving = (async () => {
      try {
        await this.app.vault.process(this.file(id), (current) => {
          if (current !== expected) throw new ThoughtConflict("正文已有外部修改，当前草稿未覆盖原文。");
          return content;
        });
        session.base = content;
        session.savedRevision = revision;
        session.status = session.draft === content ? "saved" : "dirty";
        const actual = await this.app.vault.read(this.file(id));
        if (actual !== content) this.applyExternal(id, actual);
        if (session.status === "saved") await this.registry.removeRecovery(id);
        else if (session.status === "dirty") this.schedule(id);
        return !["conflict", "missing"].includes(this.projection(id).status);
      } catch (error) {
        session.status = error instanceof ThoughtConflict ? "conflict" : this.record(id).missing ? "missing" : "error";
        session.error = message(error);
        await this.preserve(id).catch((failure) => this.recoveryError(id, failure));
        return false;
      } finally { session.saving = undefined; this.emit(id); }
    })();
    return session.saving;
  }
  async flush(ids = [...this.sessions.keys()], allowPaused = false): Promise<void> {
    for (const id of ids) {
      const session = this.sessions.get(id);
      if (!session) continue;
      do {
        if (!await this.save(id, allowPaused)) throw new Error(session.error || (session.paused ? "收卷中，思论保存暂缓。" : "思论尚未保存，请处理后重试。"));
      } while (session.base !== session.draft);
    }
  }
  private applyExternal(id: string, content: string): void {
    const session = this.sessions.get(id)!;
    if (content === session.base) return;
    if (session.draft === session.base && session.status !== "conflict") {
      session.base = session.draft = content;
      session.replacement++;
      session.status = "saved";
    } else { session.status = "conflict"; session.error = "正文已有外部修改；请重新载入，或保留当前草稿。"; }
    this.emit(id);
  }
  async externalModify(file: TFile): Promise<void> {
    for (const [id, bound] of this.files) {
      const session = this.sessions.get(id);
      if (bound !== file || !session || session.saving) continue;
      this.applyExternal(id, await this.app.vault.read(file));
      if (session.status === "conflict") await this.preserve(id);
    }
  }
  async reload(id: string): Promise<void> {
    const session = this.sessions.get(id)!;
    if (session.saving) await session.saving;
    session.base = session.draft = await this.app.vault.read(this.file(id));
    session.revision++;
    session.savedRevision = session.revision;
    session.replacement++;
    session.status = "saved";
    session.error = "";
    await this.registry.removeRecovery(id);
    this.emit(id);
  }
  async retain(id: string): Promise<void> {
    await this.preserve(id);
    const session = this.sessions.get(id)!;
    session.error = "当前草稿已保留，外部正文未覆盖。可复制草稿或重新载入。";
    this.emit(id);
  }
  async preserve(id: string): Promise<void> {
    const session = this.sessions.get(id)!;
    if (session.base === session.draft && session.status !== "missing") return;
    const revision = session.revision, content = session.draft, base = session.base;
    const baseHash = await thoughtContentHash(base);
    if (session.revision !== revision || (session.draft === session.base && session.status !== "missing")) return;
    await this.registry.saveRecovery({ thoughtId: id, content, baseHash, updatedAt: Date.now(), conflict: session.status === "conflict" || session.status === "missing" });
  }
  private recoveryError(id: string, error: unknown): void {
    this.sessions.get(id)!.error += `（恢复草稿写入失败：${message(error)}；窗口原文仍保留）`;
    this.emit(id);
  }
  async setResident(id: string, resident: boolean): Promise<void> {
    this.record(id).resident = resident;
    await this.registry.persist(); this.emit();
  }
  async setAlwaysOnTop(id: string, value: boolean): Promise<void> {
    this.record(id).alwaysOnTop = value;
    await this.registry.persist(); this.emit(id);
  }
  async setBounds(id: string, bounds: ThoughtBounds, monitor: ThoughtMonitor): Promise<void> {
    Object.assign(this.record(id), { bounds: { ...bounds }, monitor: structuredClone(monitor) });
    await this.registry.persist();
  }
  async rename(id: string, rawTitle: string): Promise<void> {
    if (!rawTitle.trim()) throw new Error("请输入思论标题。");
    if (this.sessions.get(id)?.paused) throw new Error("收卷中，请稍后重命名思论。");
    const file = this.file(id), previous = file.path;
    const date = /^(\d{4}-\d{2}-\d{2}) 思论-/.exec(file.basename)?.[1];
    const title = safeDraftTitle(rawTitle);
    const path = normalizePath(`${previous.substring(0, previous.lastIndexOf("/"))}/${date ? `${date} 思论-` : ""}${title}.md`);
    if (path !== previous && this.app.vault.getAbstractFileByPath(path)) throw new Error("同名思论已存在，请使用其他标题。");
    const release = this.pause([id]);
    try {
      if (this.sessions.has(id)) await this.flush([id], true);
      if (path !== previous) await this.app.fileManager.renameFile(file, path);
      await this.followRename(previous, file.path);
    } finally { release(); }
  }
  /** Move the canonical thought to the Obsidian trash; never permanently delete it. */
  async trash(id: string): Promise<void> {
    await this.initialize();
    const file = this.file(id);
    const path = file.path;
    if (this.sessions.has(id)) await this.flush([id]);
    // If the Vault operation fails, the window and its recoverable draft remain.
    await this.app.fileManager.trashFile(file);
    await this.deleted(path);
  }
  async followRename(oldPath: string, nextPath: string): Promise<void> {
    await this.library.followRename(oldPath, nextPath);
    for (const record of this.registry.records) {
      if (record.path !== oldPath && !record.path.startsWith(`${oldPath}/`)) continue;
      record.path = nextPath + record.path.slice(oldPath.length);
      record.title = thoughtTitleFromPath(record.path);
      this.emit(record.thoughtId);
    }
    await this.registry.persist(); this.emit();
  }
  async deleted(path: string): Promise<void> {
    await this.library.markDeleted(path);
    for (const record of this.registry.records) {
      if (record.path !== path && !record.path.startsWith(`${path}/`)) continue;
      record.missing = true;
      const session = this.sessions.get(record.thoughtId);
      if (session) {
        const hasUnsavedText = session.base !== session.draft;
        session.status = "missing";
        session.error = "思论文件已移除，窗口草稿已保留。";
        if (hasUnsavedText) await this.preserve(record.thoughtId);
      }
      this.emit(record.thoughtId);
    }
    await this.registry.persist(); this.emit();
  }
  idsForDate(date: string): string[] {
    return this.registry.records.filter((r) => !r.missing && (r.path.startsWith(`${TEMP_DRAFT_FOLDER}/${date} 思论-`) || isThoughtLibraryPath(r.path))).map((r) => r.thoughtId);
  }
  pause(ids: string[]): () => void {
    for (const id of ids) { const session = this.sessions.get(id); if (session) { session.paused++; if (session.timer) window.clearTimeout(session.timer); this.emit(id); } }
    return () => { for (const id of ids) { const session = this.sessions.get(id); if (session) { session.paused = Math.max(0, session.paused - 1); if (session.base !== session.draft) this.schedule(id); this.emit(id); } } };
  }
  async shutdown(): Promise<void> {
    this.disposed = true;
    if (!this.loaded) { this.listeners.clear(); return; }
    const failures: unknown[] = [];
    for (const [id, session] of this.sessions) {
      if (session.timer) window.clearTimeout(session.timer);
      // A clean, explicitly trashed file must not create a new recovery draft.
      if (session.status === "missing" && session.base === session.draft) continue;
      try { await this.flush([id]); } catch { try { await this.preserve(id); } catch (error) { failures.push(error); } }
    }
    try { await this.registry.persist(); } catch (error) { failures.push(error); }
    this.listeners.clear();
    if (failures.length) throw new AggregateError(failures, "思论草稿或窗口记录尚未安全保存。");
  }
  pathFor(id: string): string { return this.file(id).path; }
}
