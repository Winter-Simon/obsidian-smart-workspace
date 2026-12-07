import { validateNotePath } from '../data/project-context-files';
import { formatDate, formatTime } from '../utils/date';
import type { SmartHomepageSettings } from './model';

export const DAILY_FILENAME = '{date}.md';

export function validFlashnoteFilename(pattern: string): boolean {
  if (pattern.length > 120 || !pattern.endsWith('.md') || pattern.split('{date}').length !== 2) return false;
  const example = pattern.replace('{date}', '2020-01-01');
  if (/[{}\/\\]/.test(example)) return false;
  try { validateNotePath(example); return true; } catch { return false; }
}

export function flashnotePath(settings: SmartHomepageSettings, at: Date): string {
  const pattern = settings.flashnoteFilename ?? DAILY_FILENAME;
  if (!validFlashnoteFilename(pattern)) throw new Error('闪念文件名规则无效');
  const filename = pattern.replace('{date}', formatDate(at));
  return settings.diaryFolder ? settings.diaryFolder + '/' + filename : filename;
}

export function flashnoteEntry(settings: SmartHomepageSettings, value: string, at: Date): string {
  const content = value.trim();
  if (settings.flashnoteTimeStyle === 'none') return content;
  const time = formatTime(at);
  return (settings.flashnoteTimeStyle === 'plain' ? time : `**${time}**`) + ' ' + content;
}

export function validDiaryHeading(value: string): boolean {
  return /^#{1,6} [^\s#][^\r\n]{0,99}$/.test(value);
}
