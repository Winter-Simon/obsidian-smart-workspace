import type { App, TFile } from "obsidian";
import { trackWriteOperation } from "../utils/write-lifecycle";
import { assertLegacyTodoWriteAllowed } from "./daily-todo-fence";

/** Register a real business operation before its first await. This wraps only
 * explicit plugin entry points, never the global Obsidian Vault API. Nested
 * publications can also be tracked; outcomes are operations, not command counts. */
export function trackVaultOperation<Args extends unknown[], Result>(
  label: string, operation: (app: App, ...args: Args) => Promise<Result>
): (app: App, ...args: Args) => Promise<Result> {
  return (app, ...args) => trackWriteOperation(app.vault.adapter, label, () => operation(app, ...args));
}

/** Old Todo-only Markdown changes must recheck in the native callback, which
 * can execute after an asynchronous cutover request. Human editors use their
 * own section-preserving callback and the full-operation tracker instead. */
export async function processLegacyTodoFile(app: App, file: TFile, change: (current: string) => string): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  await trackWriteOperation(app.vault.adapter, file.path, async () => {
    await app.vault.process(file, current => {
      assertLegacyTodoWriteAllowed(app.vault.adapter);
      return change(current);
    });
  });
}

export async function replaceLegacyTodoFile(app: App, file: TFile, original: string, next: string): Promise<void> {
  await processLegacyTodoFile(app, file, current => {
    if (current !== original) throw new Error(`Legacy Todo source changed: ${file.path}`);
    return next;
  });
}
