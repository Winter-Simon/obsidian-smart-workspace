import { normalizeDiaryFolder } from './diary-folder';

export async function readObsidianDiaryFolder(
  adapter: { exists(path: string): Promise<boolean>; read(path: string): Promise<string> },
  configDir: string,
  requireSavedConfiguration = false,
): Promise<string | undefined> {
  const path = `${configDir}/daily-notes.json`;
  if (!await adapter.exists(path)) return requireSavedConfiguration ? undefined : '';
  const config: unknown = JSON.parse(await adapter.read(path));
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid daily notes configuration');
  const folder = (config as { folder?: unknown }).folder;
  if (folder === undefined) return '';
  return normalizeDiaryFolder(folder);
}
