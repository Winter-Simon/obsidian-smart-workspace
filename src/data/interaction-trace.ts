import { normalizePath, type DataAdapter } from "obsidian";
import { localDeviceKey } from "./sync-device";

export const INTERACTION_TRACE_FOLDER = ".smart-workspace/telemetry";
export const INTERACTION_TRACE_RETENTION_DAYS = 180;

export type InteractionTraceCategory = "navigation" | "execution" | "management";
export type InteractionTraceResult = "success" | "cancel" | "error" | "blocked";

export interface InteractionTraceInput {
  event: string;
  surface: string;
  category: InteractionTraceCategory;
  action?: string;
  target?: string;
  result?: InteractionTraceResult;
  durationMs?: number;
}

export interface InteractionTraceEvent extends InteractionTraceInput {
  v: 1;
  timestamp: string;
}

interface ActiveTraceSurface {
  surface: string;
  category: InteractionTraceCategory;
  openedAt: number;
}

const SAFE_TOKEN = /^[a-z0-9:_-]{1,64}$/i;

export class InteractionTraceService {
  private queue: Promise<void> = Promise.resolve();
  private activeSurface: ActiveTraceSurface | null = null;
  private readonly adapter: DataAdapter;
  private readonly enabled: () => boolean;
  private readonly now: () => number;
  private readonly deviceKey: () => string;

  constructor(adapter: DataAdapter, enabled: () => boolean, now: () => number = () => Date.now(), deviceKey: () => string = localDeviceKey) {
    this.adapter = adapter;
    this.enabled = enabled;
    this.now = now;
    this.deviceKey = deviceKey;
  }

  async initialize(): Promise<void> {
    if (!this.enabled()) return;
    try {
      await ensureTraceFolder(this.adapter);
      await cleanupInteractionTrace(this.adapter, this.now());
    } catch (error) {
      console.warn("[Smart WorkSpace] interaction trace initialization skipped", error);
    }
  }

  trace(input: InteractionTraceInput): void {
    if (!this.enabled()) return;
    const event = sanitizeInteractionTraceEvent({ ...input, timestamp: new Date(this.now()).toISOString() });
    if (!event) return;
    this.queue = this.queue
      .then(() => appendInteractionTrace(this.adapter, event, this.deviceKey()))
      .catch((error) => {
        console.warn("[Smart WorkSpace] interaction trace write skipped", error);
      });
  }

  transitionSurface(surface: string, category: InteractionTraceCategory = "navigation"): void {
    if (!this.enabled()) {
      this.activeSurface = null;
      return;
    }
    const normalized = safeToken(surface);
    if (!normalized) return;
    const now = this.now();
    if (this.activeSurface?.surface === normalized) return;
    this.closeSurface(now);
    this.activeSurface = { surface: normalized, category, openedAt: now };
    this.trace({ event: "surface-open", surface: normalized, category });
  }

  closeSurface(at = this.now()): void {
    const active = this.activeSurface;
    this.activeSurface = null;
    if (!active || !this.enabled()) return;
    this.trace({
      event: "surface-close",
      surface: active.surface,
      category: active.category,
      durationMs: Math.max(0, at - active.openedAt)
    });
  }

  async flush(): Promise<void> {
    await this.queue;
  }
}

export function sanitizeInteractionTraceEvent(input: Record<string, unknown>): InteractionTraceEvent | null {
  const event = safeToken(input.event);
  const surface = safeToken(input.surface);
  const category = input.category;
  const timestamp = typeof input.timestamp === "string" && Number.isFinite(Date.parse(input.timestamp))
    ? new Date(input.timestamp).toISOString()
    : null;
  if (!event || !surface || !timestamp || (category !== "navigation" && category !== "execution" && category !== "management")) return null;

  const sanitized: InteractionTraceEvent = { v: 1, timestamp, event, surface, category };
  const action = safeToken(input.action);
  const target = safeToken(input.target);
  const result = input.result;
  if (action) sanitized.action = action;
  if (target) sanitized.target = target;
  if (result === "success" || result === "cancel" || result === "error" || result === "blocked") sanitized.result = result;
  const duration = Number(input.durationMs);
  if (Number.isFinite(duration) && duration >= 0) sanitized.durationMs = Math.min(Math.round(duration), 86_400_000);
  return sanitized;
}

export function parseInteractionTraceJsonl(content: string): InteractionTraceEvent[] {
  const events: InteractionTraceEvent[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const raw = JSON.parse(line) as Record<string, unknown>;
      const event = sanitizeInteractionTraceEvent(raw);
      if (event) events.push(event);
    } catch {
      // One malformed line must not make the remaining local trace unreadable.
    }
  }
  return events;
}

export async function readRecentInteractionTrace(
  adapter: DataAdapter,
  days: number,
  now = Date.now()
): Promise<InteractionTraceEvent[]> {
  if (!await adapter.exists(INTERACTION_TRACE_FOLDER)) return [];
  const cutoff = now - Math.max(1, Math.round(days)) * 86_400_000;
  const listing = await adapter.list(INTERACTION_TRACE_FOLDER);
  const files = listing.files.filter((path) => /\d{4}-\d{2}(?:-[a-z0-9-]{8,64})?\.jsonl$/i.test(path));
  const chunks = await Promise.all(files.map(async (path) => {
    try { return parseInteractionTraceJsonl(await adapter.read(path)); }
    catch { return []; }
  }));
  return chunks.flat()
    .filter((event) => Date.parse(event.timestamp) >= cutoff && Date.parse(event.timestamp) <= now)
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

export async function cleanupInteractionTrace(adapter: DataAdapter, now = Date.now()): Promise<void> {
  if (!await adapter.exists(INTERACTION_TRACE_FOLDER)) return;
  const cutoff = new Date(now - INTERACTION_TRACE_RETENTION_DAYS * 86_400_000);
  const cutoffMonth = monthKey(cutoff);
  const listing = await adapter.list(INTERACTION_TRACE_FOLDER);
  for (const path of listing.files) {
    const match = /(\d{4}-\d{2})(?:-[a-z0-9-]{8,64})?\.jsonl$/i.exec(path);
    if (match?.[1] && match[1] < cutoffMonth) {
      try { await adapter.remove(path); }
      catch (error) { console.warn("[Smart WorkSpace] interaction trace retention cleanup skipped", error); }
    }
  }
}

async function appendInteractionTrace(adapter: DataAdapter, event: InteractionTraceEvent, deviceKey: string): Promise<void> {
  await ensureTraceFolder(adapter);
  if (!/^[a-z0-9-]{8,64}$/i.test(deviceKey)) throw new Error("Unsafe device ID");
  const path = normalizePath(`${INTERACTION_TRACE_FOLDER}/${monthKey(new Date(event.timestamp))}-${deviceKey}.jsonl`);
  const line = `${JSON.stringify(event)}\n`;
  if (await adapter.exists(path)) await adapter.append(path, line);
  else await adapter.write(path, line);
}

async function ensureTraceFolder(adapter: DataAdapter): Promise<void> {
  if (!await adapter.exists(".smart-workspace")) await adapter.mkdir(".smart-workspace");
  if (!await adapter.exists(INTERACTION_TRACE_FOLDER)) await adapter.mkdir(INTERACTION_TRACE_FOLDER);
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function safeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_TOKEN.test(trimmed) ? trimmed : null;
}
