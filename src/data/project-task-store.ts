import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";
import { preserveLegacyProjectTaskContent } from "./project-todo-fence";
import type { App } from "obsidian";
import { serializeOwnerWrite } from "../utils/serialized-write";

export const PROJECT_TASK_STORE_FOLDER = ".smart-workspace/project-tasks";

export function projectTaskStorePath(projectId: string): string {
  return normalizeMachinePath(`${PROJECT_TASK_STORE_FOLDER}/${safeProjectId(projectId)}.md`);
}

export async function readProjectTaskContent(app: App, taskPath: string): Promise<string> {
  const path = normalizeMachinePath(taskPath);
  if (!await app.vault.adapter.exists(path)) throw new Error(`Project task store is missing: ${path}`);
  return app.vault.adapter.read(path);
}

async function writeProjectTaskContentUnlocked(app: App, path: string, content: string): Promise<void> {
  // Keep early rejection side-effect free, then repeat after async setup.
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const current = await app.vault.adapter.exists(path) ? await app.vault.adapter.read(path) : "";
    content = preserveLegacyProjectTaskContent(app.vault.adapter, current, content);
  }
  const slash = path.lastIndexOf("/");
  if (slash >= 0) await ensureAdapterFolder(app, path.slice(0, slash));
  if (legacyDailyTodoFenceEnabled(app.vault.adapter)) {
    const current = await app.vault.adapter.exists(path) ? await app.vault.adapter.read(path) : "";
    content = preserveLegacyProjectTaskContent(app.vault.adapter, current, content);
  }
  await app.vault.adapter.write(path, content);
  if ((await app.vault.adapter.read(path)) !== content) throw new Error(`Project task store write verification failed: ${path}`);
}

export async function writeProjectTaskContent(app: App, taskPath: string, content: string): Promise<void> {
  const path = normalizeMachinePath(taskPath);
  await serializeOwnerWrite(app.vault.adapter, path, () => writeProjectTaskContentUnlocked(app, path, content));
}

export async function updateProjectTaskContent(app: App, taskPath: string, update: (content: string) => string): Promise<boolean> {
  const path = normalizeMachinePath(taskPath);
  // Read *inside* the queue. Concurrent edits must never write a snapshot
  // captured before another pending edit of this same project task file.
  return serializeOwnerWrite(app.vault.adapter, path, async () => {
    const current = await readProjectTaskContent(app, path);
    const next = update(current);
    if (next === current) return false;
    await writeProjectTaskContentUnlocked(app, path, next);
    return true;
  });
}

export async function projectTaskModifiedAt(app: App, taskPath: string): Promise<number> {
  const adapter = app.vault.adapter as typeof app.vault.adapter & { stat?: (path: string) => Promise<{ mtime?: number } | null> };
  if (typeof adapter.stat !== "function") return 0;
  try { return (await adapter.stat(normalizeMachinePath(taskPath)))?.mtime ?? 0; }
  catch { return 0; }
}

export async function removeProjectTaskContent(app: App, taskPath: string): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  const path = normalizeMachinePath(taskPath);
  await serializeOwnerWrite(app.vault.adapter, path, async () => {
    if (await app.vault.adapter.exists(path)) {
      assertLegacyTodoWriteAllowed(app.vault.adapter);
      await app.vault.adapter.remove(path);
    }
  });
}

async function ensureAdapterFolder(app: App, path: string): Promise<void> {
  const parts = normalizeMachinePath(path).split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!await app.vault.adapter.exists(current)) await app.vault.adapter.mkdir(current);
  }
}

function normalizeMachinePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
}

function safeProjectId(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "-");
}
