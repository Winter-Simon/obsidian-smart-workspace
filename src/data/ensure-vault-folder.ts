import type { App } from "obsidian";

/**
 * The Obsidian Vault index can lag behind its file adapter during startup.
 * Do not recreate a folder that already exists on disk.
 */
export async function ensureVaultFolder(app: App, folder: string): Promise<void> {
  if (!folder || app.vault.getAbstractFileByPath(folder)) return;
  if (await app.vault.adapter.exists(folder)) return;
  try {
    await app.vault.createFolder(folder);
  } catch (error) {
    // A second startup worker may have created the directory meanwhile.
    if (!await app.vault.adapter.exists(folder)) throw error;
  }
}
