import { localDeviceKey } from "../data/sync-device";
import { inheritSharedMachineOrigin, readSyncedMachineStore, sharedMachineJournalEnabled, writeSyncedMachineStore } from "../data/machine-sync-store";
import type { DataAdapter } from "obsidian";
import type { ActiveFocusState, FocusSession } from "./types";

export interface FocusAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
}
export const FOCUS_ROOT = ".smart-workspace/focus";
const LEGACY_SESSION = /^\d{4}-\d{2}\.json$/;
const INDIVIDUAL_SESSION = /^[a-z0-9_-]{6,120}\.json$/i;
type SessionRecord = { schemaVersion: 1; session?: FocusSession; deleted?: true; id?: string };

function sessionFilename(id: string): string {
  if (!/^[a-z0-9_-]{6,120}$/i.test(id)) throw new Error("Unsafe focus session ID");
  return `${id}.json`;
}

function checkSession(value: unknown): value is FocusSession {
  if (!value || typeof value !== "object") return false;
  const s = value as FocusSession;
  return s.schemaVersion === 1 && typeof s.id === "string"
    && Array.isArray(s.segments) && Number.isFinite(s.effectiveFocusSeconds);
}

export class FocusStore {
  private adapter: FocusAdapter;
  private readonly deviceKey: () => string;
  constructor(adapter: FocusAdapter, deviceKey: () => string = localDeviceKey) {
    this.adapter = adapter;
    this.deviceKey = deviceKey;
  }
  private async read(path: string): Promise<unknown | null> {
    if (!await this.adapter.exists(path)) return null;
    return JSON.parse(await this.adapter.read(path));
  }
  private async write(path: string, value: unknown): Promise<void> {
    for (const folder of [".smart-workspace", FOCUS_ROOT, `${FOCUS_ROOT}/sessions`]) {
      if (!await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
    }
    await this.adapter.write(path, JSON.stringify(value, null, 2));
  }
  /** Running focus belongs to a physical device, never a synchronized
   * cross-device active.json. Existing shared active.json is left intact. */
  private activePath(): string { return `${FOCUS_ROOT}/active-${this.deviceKey()}.json`; }
  async active(): Promise<ActiveFocusState | null> {
    const data = await this.read(this.activePath()) as ActiveFocusState | null;
    if (data === null) return null;
    if (data.schemaVersion !== 1 || !data.session?.id || !Number.isFinite(data.lastHeartbeatAt) || !Array.isArray(data.session.segments)) throw new Error("专注活动记录格式异常，请保留文件并检查。");
    return data;
  }
  async saveActive(value: ActiveFocusState | null): Promise<void> { await this.write(this.activePath(), value); }
  private monthPath(startedAt: number): string {
    const date = new Date(startedAt);
    if (!Number.isFinite(date.getTime())) throw new Error("无效专注日期");
    return `${FOCUS_ROOT}/sessions/${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}.json`;
  }
  private sessionPath(session: FocusSession): string {
    const dir = this.monthPath(session.startedAt).replace(/\.json$/, "");
    return `${dir}/${sessionFilename(session.id)}`;
  }
  private async month(path: string): Promise<FocusSession[]> {
    const data = await this.read(path) as { schemaVersion: number; sessions: FocusSession[] } | null;
    if (data === null) return [];
    if (data.schemaVersion !== 1 || !Array.isArray(data.sessions) || data.sessions.some(s => !checkSession(s))) throw new Error("专注历史格式异常，请保留文件并检查。");
    return data.sessions;
  }
  async archive(session: FocusSession): Promise<void> {
    if (!checkSession(session)) throw new Error("Invalid Focus session");
    const path = this.sessionPath(session);
    const dir = path.slice(0, path.lastIndexOf("/"));
    for (const folder of [".smart-workspace", FOCUS_ROOT, `${FOCUS_ROOT}/sessions`, dir]) {
      if (!await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
    }
    // First archive owns its unique ID path; all subsequent updates are
    // append-only revisions, never a rewrite of a file from another device.
    const adapter = this.adapter as unknown as DataAdapter;
    const existing = await this.readProjectedSession(path);
    if (existing && sharedMachineJournalEnabled(adapter)) {
      await writeSyncedMachineStore(adapter, path,
        inheritSharedMachineOrigin(existing, { schemaVersion: 1 as const, session } as SessionRecord),
        () => this.read(path) as Promise<SessionRecord>);
    } else await this.adapter.write(path, JSON.stringify({ schemaVersion: 1, session }, null, 2));
  }
  async history(includeDiscarded = false): Promise<FocusSession[]> {
    const directory = `${FOCUS_ROOT}/sessions`;
    if (!await this.adapter.exists(directory)) return [];
    const listing = await this.adapter.list(directory);
    const shared = listing.files.filter(path => LEGACY_SESSION.test(path.split("/").at(-1) ?? ""));
    const newDirs = listing.folders.filter(path => /^\d{4}-\d{2}$/.test(path.split("/").at(-1) ?? ""));
    const paths = new Set(listing.files.filter(path => /\/\d{4}-\d{2}\/[a-z0-9_-]{6,120}\.json$/i.test(path)));
    for (const dir of newDirs) {
      const children = await this.adapter.list(dir);
      for (const path of children.files) if (INDIVIDUAL_SESSION.test(path.split("/").at(-1) ?? "")) paths.add(path);
    }
    const [legacy, individuals] = await Promise.all([
      Promise.all(shared.map(path => this.month(path))),
      Promise.all([...paths].map(async path => {
        const data = await this.readProjectedSession(path);
        if (!data || data.schemaVersion !== 1 || (!data.deleted && !checkSession(data.session)))
          throw new Error(`专注历史文件异常：${path}`);
        return data;
      }))
    ]);
    const union = new Map<string, FocusSession>();
    for (const session of legacy.flat()) union.set(session.id, session);
    for (const entry of individuals) {
      if (entry.deleted && entry.id) union.delete(entry.id);
      else if (entry.session) union.set(entry.session.id, entry.session);
    }
    return [...union.values()].filter(session => includeDiscarded || session.status === "completed");
  }
  async remove(session: FocusSession): Promise<void> {
    // A tombstone suppresses a legacy monthly copy without rewriting that
    // monthly shared file. Permanent deletion is not inferred across devices.
    const path = this.sessionPath(session), dir = path.slice(0, path.lastIndexOf("/"));
    for (const folder of [".smart-workspace", FOCUS_ROOT, `${FOCUS_ROOT}/sessions`, dir])
      if (!await this.adapter.exists(folder)) await this.adapter.mkdir(folder);
    const adapter = this.adapter as unknown as DataAdapter;
    const existing = await this.readProjectedSession(path);
    if (existing && sharedMachineJournalEnabled(adapter)) {
      await writeSyncedMachineStore(adapter, path,
        inheritSharedMachineOrigin(existing, { schemaVersion: 1 as const, deleted: true as const, id: session.id } as SessionRecord),
        () => this.read(path) as Promise<SessionRecord>);
    } else await this.adapter.write(path, JSON.stringify({ schemaVersion: 1, deleted: true, id: session.id }, null, 2));
  }
  private async readProjectedSession(path: string): Promise<SessionRecord | null> {
    const base = await this.read(path) as SessionRecord | null;
    if (!base) return null;
    const adapter = this.adapter as unknown as DataAdapter;
    return readSyncedMachineStore(adapter, path, base);
  }
}
