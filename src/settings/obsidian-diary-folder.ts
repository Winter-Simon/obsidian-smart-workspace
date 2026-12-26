import { normalizeDiaryFolder } from './diary-folder';

type ConfigReader = { exists(path: string): Promise<boolean>; read(path: string): Promise<string> };
export async function readObsidianDiaryConfig(adapter: ConfigReader, configDir: string): Promise<{ folder?: string; format?: string; template?: string }> {
  const path = `${configDir}/daily-notes.json`;
  if (!await adapter.exists(path)) return {};
  const config: unknown = JSON.parse(await adapter.read(path));
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid daily notes configuration');
  const folder = (config as { folder?: unknown }).folder;
  const format = (config as { format?: unknown }).format;
  if (format != null && typeof format !== 'string') throw new Error('Invalid daily notes format');
  const template = (config as { template?: unknown }).template;
  if (template != null && typeof template !== 'string') throw new Error('Invalid daily notes template');
  return { ...(typeof template === 'string' && template.trim() ? {template:template.trim()} : {}), folder: folder === undefined ? '' : normalizeDiaryFolder(folder), format: typeof format === 'string' ? format : undefined };
}
export async function readObsidianDiaryFolder(
  adapter: ConfigReader,
  configDir: string,
  requireSavedConfiguration = false,
): Promise<string | undefined> {
  const config = await readObsidianDiaryConfig(adapter, configDir);
  return !requireSavedConfiguration && !('folder' in config) ? '' : config.folder;
}
