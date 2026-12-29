import type { TodoReminderDraft } from "./todo-reminder";

export type FlashnoteCaptureSource = "global-shortcut" | "notification" | "command" | "modal" | "recovery";
export type QuickCaptureTarget = "flashnote" | "todo" | "record";

export interface PendingFlashnoteDraft {
  token: string;
  createdAt: string;
  value: string;
  source: FlashnoteCaptureSource;
  target: QuickCaptureTarget;
  todoReminder?: TodoReminderDraft;
}

interface PendingFileSystem {
  mkdir(path: string, options: { recursive: true }): Promise<void>;
  writeFile(path: string, content: string, encoding: "utf8"): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
}

interface PendingRuntime {
  fs: PendingFileSystem;
  directory: string;
  legacy?: string;
}

const PENDING_FOLDER = "Smart WorkSpace\\PendingFlashnotes";

function safeToken(token: string): string {
  const normalized = token.toLocaleLowerCase().replace(/[^a-z0-9-]/g, "");
  if (!normalized) throw new Error("浮记 pending token 无效");
  return normalized;
}

export function createFlashnotePendingToken(): string {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const crypto = runtimeWindow.require?.("crypto") as { randomUUID?: () => string } | undefined;
    const uuid = crypto?.randomUUID?.();
    if (uuid) return uuid;
  } catch {
    // Fall through to a collision-resistant renderer-local token.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function resolvePendingRuntime(directory?: string, recoverLegacy = false): PendingRuntime | null {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const fs = runtimeWindow.require?.("fs") as { promises?: PendingFileSystem } | undefined;
    const processModule = runtimeWindow.require?.("process") as { env?: Record<string, string | undefined> } | undefined;
    const localAppData = processModule?.env?.LOCALAPPDATA?.trim();
    if (!fs?.promises) return null;
    const legacy = localAppData ? `${localAppData.replace(/[\\/]+$/, "")}\\${PENDING_FOLDER}` : undefined;
    if (directory) return { fs: fs.promises, directory, legacy: recoverLegacy ? legacy : undefined };
    return legacy ? { fs: fs.promises, directory: legacy } : null;
  } catch {
    return null;
  }
}

function parseDraft(raw: string): PendingFlashnoteDraft | null {
  try {
    const value = JSON.parse(raw.replace(/^\uFEFF/, "")) as Partial<PendingFlashnoteDraft>;
    if (!value || typeof value.token !== "string" || typeof value.value !== "string" || typeof value.createdAt !== "string") return null;
    const source = value.source;
    if (source !== "global-shortcut" && source !== "notification" && source !== "command" && source !== "modal" && source !== "recovery") return null;
    const target = (value as { target?: unknown }).target;
    // Draft fields may be midway through editing; validate only at final submission.
    const reminder = value.todoReminder;
    const todoReminder = target === "todo" && reminder && typeof reminder.date === "string" && typeof reminder.time === "string" ? { date: reminder.date, time: reminder.time } : undefined;
    return { token: safeToken(value.token), createdAt: value.createdAt, value: value.value, source, target: target === "todo" || target === "record" ? target : "flashnote", ...(todoReminder ? { todoReminder } : {}) };
  } catch {
    return null;
  }
}

export class FlashnotePendingStore {
  private readonly memory = new Map<string, PendingFlashnoteDraft>();
  private readonly writes = new Map<string, Promise<void>>();
  private readonly runtime: PendingRuntime | null;
  private readonly oldDrafts = new Map<string, string>();

  static forWorkspace(directory: string, recoverLegacy: boolean): FlashnotePendingStore {
    return new FlashnotePendingStore(resolvePendingRuntime(directory, recoverLegacy));
  }

  constructor(runtime: PendingRuntime | null = resolvePendingRuntime()) { this.runtime = runtime; }

  get directory(): string | null { return this.runtime?.directory ?? null; }

  private path(token: string): string {
    if (!this.runtime) throw new Error("浮记 pending 文件系统不可用");
    return `${this.runtime.directory}\\${safeToken(token)}.json`;
  }

  private async enqueue(token: string, write: () => Promise<void>): Promise<void> {
    const pending = (this.writes.get(token) ?? Promise.resolve()).then(write);
    this.writes.set(token, pending);
    try { await pending; }
    finally { if (this.writes.get(token) === pending) this.writes.delete(token); }
  }

  async persist(token: string, value: string, source: FlashnoteCaptureSource, target: QuickCaptureTarget = "flashnote", todoReminder?: TodoReminderDraft): Promise<PendingFlashnoteDraft> {
    const normalizedToken = safeToken(token);
    const existing = this.memory.get(normalizedToken);
    const draft: PendingFlashnoteDraft = {
      token: normalizedToken,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      value,
      source,
      target,
      ...(target === "todo" && todoReminder ? { todoReminder: { ...todoReminder } } : {})
    };
    this.memory.set(normalizedToken, draft);
    if (!this.runtime) return draft;
    const runtime = this.runtime;
    await this.enqueue(normalizedToken, async () => {
      // Title/date/time edits can arrive together. An older draft must never
      // overwrite the latest one, or recreate pending after verified removal.
      if (this.memory.get(normalizedToken) !== draft) return;
      try {
        await runtime.fs.mkdir(runtime.directory, { recursive: true });
        const target = this.path(normalizedToken);
        const temporary = `${target}.${Date.now().toString(36)}.tmp`;
        await runtime.fs.writeFile(temporary, JSON.stringify(draft), "utf8");
        // Do not unlink a confirmed draft before its replacement is durable.
        await runtime.fs.rename(temporary, target);
      } catch (error) {
        console.error("[Smart WorkSpace] failed to persist pending flashnote draft", error);
      }
    });
    return draft;
  }

  async remove(token: string): Promise<void> {
    const normalizedToken = safeToken(token);
    this.memory.delete(normalizedToken);
    if (!this.runtime) return;
    const runtime = this.runtime;
    await this.enqueue(normalizedToken, async () => {
      const createdAt = this.oldDrafts.get(normalizedToken);
      if (createdAt) {
        const receipts = runtime.directory + "\\recovered";
        await runtime.fs.mkdir(receipts, { recursive: true });
        await runtime.fs.writeFile(receipts + "\\" + normalizedToken + ".txt", createdAt, "utf8");
      }
      try { await runtime.fs.unlink(this.path(normalizedToken)); }
      catch { /* Missing pending files are already clean. */ }
    });
  }

  async list(): Promise<PendingFlashnoteDraft[]> {
    await Promise.all(this.writes.values());
    const drafts = new Map(this.memory);
    const runtime = this.runtime;
    if (runtime) {
      for (const folder of [runtime.directory, runtime.legacy]) {
        if (!folder) continue;
        const legacy = folder === runtime.legacy;
        const names = await runtime.fs.readdir(folder).catch(() => [] as string[]);
        for (const name of names.filter(item => /^[a-z0-9-]+\.json$/i.test(item))) {
          const raw = await runtime.fs.readFile(folder + "\\" + name, "utf8").catch(() => "");
          const draft = parseDraft(raw);
          if (!draft || draft.token + ".json" !== name.toLowerCase() || !draft.value.trim()) continue;
          if (legacy) {
            // Older drafts had no vault ID. Read them only during a local
            // upgrade, preserve their original bytes and remember recovery.
            if (draft.target !== "flashnote") continue;
            const receipt = runtime.directory + "\\recovered\\" + draft.token + ".txt";
            if (await runtime.fs.readFile(receipt, "utf8").catch(() => "") === draft.createdAt) continue;
            this.oldDrafts.set(draft.token, draft.createdAt);
          }
          if (!drafts.has(draft.token)) drafts.set(draft.token, draft);
        }
      }
    }
    return [...drafts.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }
}
