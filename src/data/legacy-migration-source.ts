import { trackVaultOperation } from "./vault-write-lifecycle";
import type { App, TFile } from "obsidian";
import { assertLegacyTodoWriteAllowed } from "./daily-todo-fence";

/** Cleanup is allowed only for the source that was backed up and verified.
 * Recheck inside Vault.process: its callback can run after a cutover request.
 * This cannot cancel I/O that Obsidian has already started publishing. */
export const replaceLegacyMigrationSource = trackVaultOperation('legacy-migration-source:replaceLegacyMigrationSource', async function replaceLegacyMigrationSource(app: App, file: TFile, original: string, next: string): Promise<void> {
  assertLegacyTodoWriteAllowed(app.vault.adapter);
  await app.vault.process(file, current => {
    assertLegacyTodoWriteAllowed(app.vault.adapter);
    if (current !== original) throw new Error(`Source changed during migration: ${file.path}`);
    return next;
  });
  if (await app.vault.read(file) !== next) throw new Error(`Legacy migration cleanup verification failed: ${file.path}`);
});
