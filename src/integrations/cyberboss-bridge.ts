import type { App } from "obsidian";
import { appendFlashnote } from "../data/diary";
import { flashnoteEntry, flashnotePath } from "../settings/flashnote-rule";
import { TFile } from "obsidian";
import { countFlashnoteEntryInstances } from "../data/diary";
import { addDailyTodoInstance, dailyTodoFromDetails, readDailyTodoInstances } from "../data/daily-todo-store";
import { formatDate } from "../utils/date";
import type { SmartHomepageSettings } from "../settings";
import type { ThoughtWorkspace } from "../thoughts/workspace";

export type BridgeOperation = "flashnote.create" | "todo.create" | "thought.create";
export interface BridgeRequest {
  version: 1;
  requestId: string;
  operation: BridgeOperation;
  createdAt: string;
  payload: Record<string, unknown>;
}
export interface BridgeReceipt {
  version: 1;
  requestId: string;
  operation: BridgeOperation;
  status: "applied" | "failed";
  updatedAt: string;
  result?: { id?: string; path?: string; date?: string };
  error?: string;
}

interface Files {
  mkdir(path: string, options: { recursive: true }): Promise<string | void>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string, encoding: "utf8"): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  unlink(path: string): Promise<void>;
}
const OP_NAMES: BridgeOperation[] = ["flashnote.create", "todo.create", "thought.create"];
const asText = (value: unknown, max = 2000): string => typeof value === "string" && value.trim().length <= max ? value.trim() : "";
const validDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const safeId = (id: string): boolean => /^[a-f0-9-]{8,80}$/i.test(id) && !id.includes("..");
const keyPath = (base: string, folder: "requests" | "receipts", id: string): string => `${base}/${folder}/${id}.json`;

export function validateBridgeRequest(value: unknown): BridgeRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Bridge request must be an object");
  const obj = value as Record<string, unknown>;
  if (obj.version !== 1 || typeof obj.requestId !== "string" || !safeId(obj.requestId) || !OP_NAMES.includes(obj.operation as BridgeOperation)) throw new Error("Invalid bridge version, id or operation");
  if (typeof obj.createdAt !== "string" || !Number.isFinite(Date.parse(obj.createdAt))) throw new Error("Invalid creation time");
  if (!obj.payload || typeof obj.payload !== "object" || Array.isArray(obj.payload)) throw new Error("Invalid payload");
  const payload = obj.payload as Record<string, unknown>;
  if (obj.operation === "flashnote.create") {
    if (!asText(payload.text, 10000)) throw new Error("Flashnote content required (max 10000 characters)");
    if (payload.occurredAt !== undefined && (typeof payload.occurredAt !== "string" || !Number.isFinite(Date.parse(payload.occurredAt)))) throw new Error("Invalid occurredAt");
  } else if (obj.operation === "todo.create") {
    if (!asText(payload.title, 300) || /[\r\n]/.test(String(payload.title))) throw new Error("Invalid todo title");
    if (typeof payload.date !== "string" || !validDate(payload.date)) throw new Error("Invalid todo date");
    if (payload.description !== undefined && typeof payload.description !== "string") throw new Error("Invalid description");
    if (payload.important !== undefined && typeof payload.important !== "boolean") throw new Error("Invalid important flag");
    if (payload.description && !asText(payload.description, 3000)) throw new Error("Description too long");
  } else {
    if (!asText(payload.title, 120) || /[\r\n/\\]/.test(String(payload.title))) throw new Error("Invalid thought title");
    if (typeof payload.date !== "string" || !validDate(payload.date)) throw new Error("Invalid thought date");
    if (payload.content !== undefined && typeof payload.content !== "string") throw new Error("Invalid thought content");
    if (payload.content && !asText(payload.content, 30000)) throw new Error("Thought content too long");
  }
  return value as BridgeRequest;
}

/** A local-only IPC mailbox. Never write directly to the user's vault sidecars. */
export function resolveLocalBridgeFolder(vaultRoot: string, env: Record<string, string | undefined>, crypto: { createHash(name: string): { update(text: string): { digest(fmt: "hex"): string } } }): string | null {
  const local = env.LOCALAPPDATA?.trim();
  if (!local || !vaultRoot) return null;
  const key = crypto.createHash("sha256").update(vaultRoot.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase()).digest("hex").slice(0, 24);
  return `${local.replace(/\\/g, "/")}/Smart WorkSpace/Bridge/v1/${key}`;
}

export class CyberbossBridgeInbox {
  private busy = false;
  private readonly files: Files;
  private readonly directory: string;
  private readonly execute: (request: BridgeRequest) => Promise<{ id?: string; path?: string; date?: string }>;
  private readonly inspectFlashnote?: (request: BridgeRequest) => Promise<{ count: number; path: string; date: string }>;
  constructor(files: Files, directory: string, execute: (request: BridgeRequest) => Promise<{ id?: string; path?: string; date?: string }>,
    inspectFlashnote?: (request: BridgeRequest) => Promise<{ count: number; path: string; date: string }>) {
    this.files = files;
    this.directory = directory.replace(/\\/g, "/");
    this.execute = execute;
    this.inspectFlashnote = inspectFlashnote;
  }
  async poll(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    let count = 0;
    try {
      await this.files.mkdir(this.directory + "/requests", { recursive: true });
      await this.files.mkdir(this.directory + "/receipts", { recursive: true });
      const names = (await this.files.readdir(this.directory + "/requests")).filter((file) => /^[a-f\d-]{8,80}\.json$/i.test(file)).sort().slice(0, 20);
      for (const name of names) {
        const id = name.slice(0, -5);
        const source = keyPath(this.directory, "requests", id);
        const receipt = keyPath(this.directory, "receipts", id);
        const prepared = receipt + ".prepared";
        let committed = false;
        try {
          // A receipt is the replay fence. Never treat an already applied op as new.
          try { await this.files.readFile(receipt, "utf8"); await this.files.unlink(source); continue; }
          catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
          const request = validateBridgeRequest(JSON.parse(await this.files.readFile(source, "utf8")));
          if (request.requestId.toLowerCase() !== id.toLowerCase()) throw new Error("Request id does not match file name");
          let replayResult: { path: string; date: string } | null = null;
          if (request.operation === "flashnote.create" && this.inspectFlashnote) {
            const current = await this.inspectFlashnote(request);
            let baseline: { count: number } | null = null;
            try { baseline = JSON.parse(await this.files.readFile(prepared, "utf8")) as { count: number }; }
            catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
            if (!baseline) {
              // Persist original occurrence count BEFORE touching the diary.
              await this.files.writeFile(prepared + ".tmp", JSON.stringify({ count: current.count }), "utf8");
              await this.files.rename(prepared + ".tmp", prepared);
            } else if (current.count > baseline.count) {
              replayResult = { path: current.path, date: current.date };
            }
          }
          const result = replayResult ?? await this.execute(request);
          committed = true;
          const message: BridgeReceipt = { version: 1, requestId: request.requestId, operation: request.operation, status: "applied", updatedAt: new Date().toISOString(), result };
          await this.files.writeFile(receipt + ".tmp", JSON.stringify(message, null, 2), "utf8");
          await this.files.rename(receipt + ".tmp", receipt);
          await this.files.unlink(source);
          if (request.operation === "flashnote.create") {
            try { await this.files.unlink(prepared); } catch { /* confirmed receipt is the replay fence */ }
          }
          count++;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // If the canonical write completed but writing its receipt failed,
          // NEVER claim the action failed. Keep request for replay verification.
          if (committed) { console.error("[Smart WorkSpace] bridge receipt pending", message); continue; }
          // Invalid operations remain inspectable; no blind duplicate retry.
          const failed: BridgeReceipt = { version: 1, requestId: id, operation: "flashnote.create", status: "failed", updatedAt: new Date().toISOString(), error: message };
          try {
            await this.files.writeFile(receipt + ".tmp", JSON.stringify(failed, null, 2), "utf8");
            await this.files.rename(receipt + ".tmp", receipt);
            await this.files.unlink(source);
          } catch (writeError) { console.error("[Smart WorkSpace] bridge receipt write failed", writeError); }
          console.error("[Smart WorkSpace] Cyberboss bridge operation failed", error);
        }
      }
    } finally { this.busy = false; }
    return count;
  }
}

export function createBridgeExecutor(app: App, settings: () => SmartHomepageSettings, thoughts: () => ThoughtWorkspace | null) {
  return async (request: BridgeRequest): Promise<{ id?: string; path?: string; date?: string }> => {
    const payload = request.payload;
    if (request.operation === "flashnote.create") {
      const at = typeof payload.occurredAt === "string" ? new Date(payload.occurredAt) : new Date(request.createdAt);
      const written = await appendFlashnote(app, settings(), String(payload.text), at);
      return { path: written.file.path, date: formatDate(at) };
    }
    if (request.operation === "todo.create") {
      const id = request.requestId;
      const date = String(payload.date);
      if ((await readDailyTodoInstances(app, settings(), date)).some(todo => todo.stableId === id)) return { id, date };
      await addDailyTodoInstance(app, settings(), date, dailyTodoFromDetails(id, {
        title: String(payload.title),
        description: typeof payload.description === "string" ? payload.description : "",
        quantity: null,
        reminderAt: "",
        important: payload.important === true
      }));
      return { id, date };
    }
    const workspace = thoughts();
    if (!workspace) throw new Error("Thought editor is unavailable; no note was created");
    const id = await workspace.create(String(payload.date), String(payload.title), null, "", request.requestId);
    const content = typeof payload.content === "string" ? payload.content : "";
    if (content) {
      const existing = await workspace.open(id);
      if (existing.content && existing.content !== content) throw new Error("Thought already has different content; refusing overwrite");
      if (existing.content !== content) {
        workspace.edit(id, content);
        await workspace.flush([id]);
      }
    }
    const record = workspace.list().find(item => item.thoughtId === id);
    return { id, path: record?.path, date: String(payload.date) };
  };
}

export function createFlashnoteInspector(app: App, settings: () => SmartHomepageSettings) {
  return async (request: BridgeRequest): Promise<{ count: number; path: string; date: string }> => {
    const at = typeof request.payload.occurredAt === "string" ? new Date(request.payload.occurredAt) : new Date(request.createdAt);
    const rule = settings();
    const path = flashnotePath(rule, at);
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return { count: 0, path, date: formatDate(at) };
    const heading = rule.flashnoteHeadings[0] ?? "# 2 浮记";
    const entry = flashnoteEntry(rule, String(request.payload.text), at);
    const content = await app.vault.read(file);
    return { count: countFlashnoteEntryInstances(content, heading, entry), path: file.path, date: formatDate(at) };
  };
}
