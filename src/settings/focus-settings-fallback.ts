export async function readFocusSettingsFallback(
  saved: Record<string, unknown>,
  adapter: { exists(path: string): Promise<boolean>; read(path: string): Promise<string> },
  configDir: string,
  persist: (fallback: unknown) => Promise<void>,
): Promise<unknown> {
  if (Object.hasOwn(saved, 'focusSettingsFallback')) return saved.focusSettingsFallback;
  const path = `${configDir}/plugins/smart-workspace/data.json`;
  const legacy: unknown = await adapter.exists(path) ? JSON.parse(await adapter.read(path)) : null;
  const settings = legacy && typeof legacy === 'object' && !Array.isArray(legacy)
    ? (legacy as { settings?: unknown }).settings : undefined;
  const fallback = settings && typeof settings === 'object' && !Array.isArray(settings) ? { settings } : null;
  if (fallback !== null) await persist(fallback);
  return fallback;
}
