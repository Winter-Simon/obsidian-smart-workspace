import type { DataAdapter } from "obsidian";
import { addDateOnlyDays } from "../utils/date";
import { localDeviceKey } from "./sync-device";
import { sharedMachineJournalEnabled } from "./machine-sync-store";

export const PROJECT_PROGRESS_SNAPSHOT_PATH = ".smart-workspace/project-progress-snapshots.json";
export const PROJECT_PROGRESS_SNAPSHOT_RETENTION_DAYS = 14;
function progressStoragePath(adapter: DataAdapter): string {
  return sharedMachineJournalEnabled(adapter)
    ? `.smart-workspace/device-state/progress-${localDeviceKey()}.json`
    : PROJECT_PROGRESS_SNAPSHOT_PATH;
}

export interface ProjectProgressObservation {
  projectId: string;
  value: number | null;
}

export interface ProjectProgressSnapshotPoint {
  date: string;
  value: number;
}

export interface ProjectProgressSnapshotHistory {
  projectId: string;
  points: ProjectProgressSnapshotPoint[];
}

export interface ProjectProgressSnapshotStore {
  schemaVersion: 1;
  projects: ProjectProgressSnapshotHistory[];
}

/**
 * Disposable presentation history for day-over-day project progress.
 * Project Markdown / metric records / Todo Markdown remain the business fact owners.
 */
export async function observeProjectProgress(
  adapter: DataAdapter,
  date: string,
  observations: readonly ProjectProgressObservation[]
): Promise<Map<string, number | null>> {
  const before = await readProjectProgressSnapshotStore(adapter);
  const store = normalizeProjectProgressSnapshotStore(before);
  const yesterday = addDateOnlyDays(date, -1);
  const deltas = new Map<string, number | null>();

  for (const observation of observations) {
    const projectId = observation.projectId.trim();
    if (!projectId) continue;
    const history = store.projects.find((item) => item.projectId === projectId);
    const prior = yesterday ? history?.points.find((point) => point.date === yesterday) : undefined;
    const current = normalizeProgress(observation.value);
    deltas.set(projectId, current !== null && prior ? current - prior.value : null);
    if (current === null) continue;

    const target = history ?? { projectId, points: [] };
    if (!history) store.projects.push(target);
    const existing = target.points.find((point) => point.date === date);
    if (existing) existing.value = current;
    else target.points.push({ date, value: current });
  }

  pruneProjectProgressSnapshotStore(store, date);
  const normalized = normalizeProjectProgressSnapshotStore(store);
  if (stableJson(normalized) !== stableJson(before)) {
    await ensureSnapshotFolder(adapter);
    await adapter.write(progressStoragePath(adapter), stableJson(normalized));
  }
  return deltas;
}

/** Historical delta only: no observation, pruning, source rewrite or recalculation from current Todos. */
export async function readProjectProgressDeltas(adapter: DataAdapter, date: string): Promise<Map<string, number | null>> {
  const store = await readProjectProgressSnapshotStore(adapter), previous = addDateOnlyDays(date, -1);
  return new Map(store.projects.map(project => {
    const today = project.points.find(point => point.date === date);
    const yesterday = project.points.find(point => point.date === previous);
    return [project.projectId, today && yesterday ? today.value - yesterday.value : null];
  }));
}

export async function readProjectProgressSnapshotStore(adapter: DataAdapter): Promise<ProjectProgressSnapshotStore> {
  try {
    const local = progressStoragePath(adapter);
    const path = await adapter.exists(local) ? local : PROJECT_PROGRESS_SNAPSHOT_PATH;
    if (!await adapter.exists(path)) return emptyStore();
    return normalizeProjectProgressSnapshotStore(JSON.parse(await adapter.read(path)));
  } catch {
    return emptyStore();
  }
}

export function normalizeProjectProgressSnapshotStore(value: unknown): ProjectProgressSnapshotStore {
  const raw = value && typeof value === "object" ? value as Partial<ProjectProgressSnapshotStore> : {};
  const projects = Array.isArray(raw.projects) ? raw.projects : [];
  const normalized = projects
    .map((item): ProjectProgressSnapshotHistory | null => {
      if (!item || typeof item !== "object") return null;
      const source = item as Partial<ProjectProgressSnapshotHistory>;
      const projectId = String(source.projectId ?? "").trim();
      if (!projectId) return null;
      const points = (Array.isArray(source.points) ? source.points : [])
        .map((point): ProjectProgressSnapshotPoint | null => {
          if (!point || typeof point !== "object") return null;
          const sourcePoint = point as Partial<ProjectProgressSnapshotPoint>;
          const date = String(sourcePoint.date ?? "").trim();
          const progress = normalizeProgress(sourcePoint.value);
          return /^\d{4}-\d{2}-\d{2}$/.test(date) && progress !== null ? { date, value: progress } : null;
        })
        .filter((point): point is ProjectProgressSnapshotPoint => Boolean(point))
        .sort((left, right) => left.date.localeCompare(right.date));
      const deduped = new Map(points.map((point) => [point.date, point]));
      return { projectId, points: [...deduped.values()].sort((left, right) => left.date.localeCompare(right.date)) };
    })
    .filter((item): item is ProjectProgressSnapshotHistory => Boolean(item))
    .sort((left, right) => left.projectId.localeCompare(right.projectId));
  return { schemaVersion: 1, projects: normalized };
}

export function pruneProjectProgressSnapshotStore(store: ProjectProgressSnapshotStore, today: string): void {
  const cutoff = addDateOnlyDays(today, -PROJECT_PROGRESS_SNAPSHOT_RETENTION_DAYS);
  if (!cutoff) return;
  store.projects.forEach((history) => {
    history.points = history.points.filter((point) => point.date >= cutoff && point.date <= today);
  });
  store.projects = store.projects.filter((history) => history.points.length > 0);
}

function normalizeProgress(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : null;
}

async function ensureSnapshotFolder(adapter: DataAdapter): Promise<void> {
  if (!await adapter.exists(".smart-workspace")) await adapter.mkdir(".smart-workspace");
  if (sharedMachineJournalEnabled(adapter) && !await adapter.exists(".smart-workspace/device-state"))
    await adapter.mkdir(".smart-workspace/device-state");
}

function emptyStore(): ProjectProgressSnapshotStore {
  return { schemaVersion: 1, projects: [] };
}

function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
