export function normalizeDiaryFolder(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const folder = value.trim().replaceAll('\\', '/');
  if (folder.startsWith('/') || /[\x00-\x1f:*?"<>|]/.test(folder)) return undefined;
  const parts = folder.split('/').filter(part => part !== '' && part !== '.');
  if (parts.includes('..')) return undefined;
  return parts.join('/');
}
