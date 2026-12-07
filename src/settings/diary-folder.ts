import { isC0 } from "../utils/ascii-controls";
export function normalizeDiaryFolder(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const folder = value.trim().replaceAll('\\', '/');
  if (folder.startsWith('/') || /[:*?"<>|]/.test(folder) || Array.from(folder).some(isC0)) return undefined;
  const parts = folder.split('/').filter(part => part !== '' && part !== '.');
  if (parts.includes('..')) return undefined;
  return parts.join('/');
}
