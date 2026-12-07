import { normalizePath, type DataAdapter } from "obsidian";

export const THOUGHT_MACHINE_FOLDER = ".smart-workspace/thought-windows";
export interface ThoughtBounds { x: number; y: number; width: number; height: number }
export interface ThoughtMonitor { id: string; scaleFactor: number; workArea: ThoughtBounds }
export interface ThoughtRecord {
  thoughtId: string;
  path: string;
  title: string;
  bounds?: ThoughtBounds;
  monitor?: ThoughtMonitor;
  alwaysOnTop: boolean;
  resident: boolean;
  lastOpenedAt: number;
  missing: boolean;
}
interface ThoughtRegistryData { schemaVersion: 1; records: ThoughtRecord[] }
export interface ThoughtRecovery { thoughtId: string; content: string; baseHash: string; updatedAt: number; conflict?: boolean }
export interface ThoughtRecoveryStore {
  read(id: string): Promise<ThoughtRecovery | null>;
  write(draft: ThoughtRecovery): Promise<void>;
  remove(id: string): Promise<void>;
}

function finiteBounds(value: unknown): value is ThoughtBounds {
  if (!value || typeof value !== "object") return false;
  const b = value as ThoughtBounds;
  return [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;
}
export function validThoughtPath(value: string): boolean {
  return Boolean(value && !value.startsWith("/") && !value.includes(":") && !value.split("/").includes("..") && value.endsWith(".md"));
}
export function parseThoughtRegistry(raw: string): ThoughtRecord[] {
  const data = JSON.parse(raw) as ThoughtRegistryData;
  if (data?.schemaVersion !== 1 || !Array.isArray(data.records)) throw new Error("思论窗口记录格式不支持，原文件已保留。");
  const ids = new Set<string>();
  return data.records.map((record) => {
    if (!record || typeof record.thoughtId !== "string" || !/^[a-z0-9-]{8,80}$/i.test(record.thoughtId) || ids.has(record.thoughtId)
      || typeof record.path !== "string" || !validThoughtPath(normalizePath(record.path)) || typeof record.title !== "string") {
      throw new Error("思论窗口记录损坏，原文件已保留。");
    }
    ids.add(record.thoughtId);
    return {
      thoughtId: record.thoughtId, path: normalizePath(record.path), title: record.title,
      alwaysOnTop: record.alwaysOnTop === true, resident: record.resident === true,
      lastOpenedAt: Number.isFinite(record.lastOpenedAt) ? record.lastOpenedAt : 0, missing: record.missing === true,
      ...(finiteBounds(record.bounds) ? { bounds: { ...record.bounds } } : {}),
      ...(record.monitor && finiteBounds(record.monitor.workArea) && Number.isFinite(record.monitor.scaleFactor) && record.monitor.scaleFactor > 0
        ? { monitor: { id: String(record.monitor.id), scaleFactor: record.monitor.scaleFactor, workArea: { ...record.monitor.workArea } } } : {})
    };
  });
}

/** Machine metadata and temporary recovery only. Markdown content remains owned by Vault. */
export class ThoughtRegistry {
  readonly folder: string;
  readonly path: string;
  records: ThoughtRecord[] = [];
  private queue: Promise<void> = Promise.resolve();
  private adapter: DataAdapter;
  private fallback?: ThoughtRecoveryStore;
  constructor(adapter: DataAdapter, machineKey: string, fallback?: ThoughtRecoveryStore) {
    this.adapter = adapter;
    this.fallback = fallback;
    if (!/^[a-z0-9-]{4,80}$/i.test(machineKey)) throw new Error("无效的机器标识");
    this.folder = `${THOUGHT_MACHINE_FOLDER}/${machineKey}`;
    this.path = `${this.folder}/registry.json`;
  }
  async load(): Promise<void> {
    if (await this.adapter.exists(this.path)) this.records = parseThoughtRegistry(await this.adapter.read(this.path));
    else if (await this.adapter.exists(`${this.path}.bak`)) this.records = parseThoughtRegistry(await this.adapter.read(`${this.path}.bak`));
  }
  persist(): Promise<void> {
    const snapshot = JSON.stringify({ schemaVersion: 1, records: this.records }, null, 2);
    return this.enqueue(() => this.atomicWrite(this.path, snapshot));
  }
  async recovery(id: string): Promise<ThoughtRecovery | null> {
    const path = this.recoveryPath(id);
    let data: ThoughtRecovery | null = null;
    try { if (await this.adapter.exists(path)) data = JSON.parse(await this.adapter.read(path)) as ThoughtRecovery; }
    catch (error) { if (!this.fallback) throw error; }
    const local = await this.fallback?.read(id);
    if (local && (!data || local.updatedAt > data.updatedAt)) data = local;
    if (data && (data.thoughtId !== id || typeof data.content !== "string" || typeof data.baseHash !== "string")) throw new Error("恢复草稿损坏，原文件已保留。");
    return data;
  }
  saveRecovery(draft: ThoughtRecovery): Promise<void> {
    const value = JSON.stringify(draft);
    return this.enqueue(async () => {
      try { await this.atomicWrite(this.recoveryPath(draft.thoughtId), value); }
      catch (error) { if (!this.fallback) throw error; await this.fallback.write(draft); }
    });
  }
  removeRecovery(id: string): Promise<void> {
    return this.enqueue(async () => {
      const results = await Promise.allSettled([
        (async () => { const path = this.recoveryPath(id); if (await this.adapter.exists(path)) await this.adapter.remove(path); })(),
        this.fallback?.remove(id)
      ]);
      for (const result of results) if (result.status === "rejected") console.warn("[Smart WorkSpace] thought recovery cleanup deferred", result.reason);
    });
  }
  async settled(): Promise<void> { await this.queue; }
  private recoveryPath(id: string): string {
    if (!/^[a-z0-9-]{8,80}$/i.test(id)) throw new Error("无效的思论标识");
    return `${this.folder}/pending/${id}.json`;
  }
  private enqueue(write: () => Promise<void>): Promise<void> {
    const next = this.queue.catch(() => {}).then(write);
    this.queue = next;
    return next;
  }
  private async atomicWrite(path: string, value: string): Promise<void> {
    const parts = path.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
    }
    const temporary = `${path}.tmp`;
    await this.adapter.write(temporary, value);
    if (await this.adapter.read(temporary) !== value) throw new Error("思论机器数据写后校验失败，旧记录已保留。");
    try { await this.adapter.rename(temporary, path); }
    catch (error) {
      // Some Obsidian adapters reject rename over an existing target. Keep a
      // recoverable previous file throughout promotion instead of deleting it.
      if (!await this.adapter.exists(path)) throw error;
      const backup = `${path}.bak`;
      if (await this.adapter.exists(backup)) await this.adapter.remove(backup);
      await this.adapter.rename(path, backup);
      try { await this.adapter.rename(temporary, path); }
      catch (failure) { if (!await this.adapter.exists(path)) await this.adapter.rename(backup, path); throw failure; }
      try { await this.adapter.remove(backup); } catch { /* A completed promotion is already durable. */ }
    }
  }
}

export async function thoughtContentHash(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
