import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

type ExtensionFile = { text: string } | { base64: string };
declare const __SWS_BUNDLED_EXTENSION__: Readonly<Record<string, ExtensionFile>>;
const pending = new Map<string, Promise<void>>();

/** Export the build's own extension only on request. Keep the path stable for
 * Chromium's unpacked extension ID and existing local pairing settings. */
export function prepareBrowserExtension(folder: string): Promise<void> {
  const active = pending.get(folder);
  if (active) return active;
  const job = exportFiles(folder).finally(() => pending.delete(folder));
  pending.set(folder, job);
  return job;
}

async function exportFiles(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  const changes: { name: string; bytes: Buffer }[] = [];
  for (const [name, file] of Object.entries(__SWS_BUNDLED_EXTENSION__)) {
    const bytes = "text" in file ? Buffer.from(file.text, "utf8") : Buffer.from(file.base64, "base64");
    try {
      if ((await readFile(join(folder, name))).equals(bytes)) continue;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    changes.push({ name, bytes });
  }
  if (!changes.length) return;
  const stage = await mkdtemp(join(folder, ".prepare-"));
  try {
    for (const { name, bytes } of changes) await writeFile(join(stage, name), bytes);
    // Commit complete files, with the manifest last. Retrying repairs an interrupted export.
    changes.sort((a, b) => Number(a.name === "manifest.json") - Number(b.name === "manifest.json"));
    for (const { name } of changes) await rename(join(stage, name), join(folder, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
