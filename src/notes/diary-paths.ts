import type { moment } from 'obsidian';
import { normalizeDiaryFolder } from '../settings/diary-folder';

const iso = 'YYYY-MM-DD';
/** Use Obsidian's own Moment locale. Round trips reject malformed dates,
 * mismatched repeated year/month folders and non-daily formats. */
export class DiaryPaths {
  private readonly base: string;
  private readonly format: string;
  constructor(private parse: typeof moment, folder: string, format?: string) {
    const directory = normalizeDiaryFolder(folder);
    if (directory === undefined) throw new Error('Invalid diary directory');
    this.base = directory ? directory + '/' : '';
    this.format = format?.trim() || iso;
  }
  private read(stem: string, format: string): string | null {
    const tokens = format.replace(/\[[^\]]*]|\\./g, '');
    if (!/(?:Y{2,}|L)/.test(tokens) || !(/DDD|L/.test(tokens) || /M/.test(tokens) && /D/.test(tokens))) return null;
    const value = this.parse(stem, format, true);
    if (!value.isValid() || value.format(format) !== stem) return null;
    return value.locale('en').format(iso);
  }
  date(path: string): string | null {
    if (!path.startsWith(this.base) || !path.endsWith('.md')) return null;
    const stem = path.slice(this.base.length, -3);
    if (!stem || normalizeDiaryFolder(stem) !== stem) return null;
    return this.read(stem, this.format) ?? (this.format !== iso ? this.read(stem, iso) : null);
  }
  path(date: string, exists?: (path: string) => boolean): string {
    const day = this.parse(date, iso, true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !day.isValid()) throw new Error('Invalid diary date');
    const stem = day.format(this.format);
    if (!stem || normalizeDiaryFolder(stem) !== stem || this.read(stem, this.format) !== date) {
      throw new Error('Invalid or non-daily note format');
    }
    const next = this.base + stem + '.md';
    const legacy = this.base + date + '.md';
    if (!exists || next === legacy || exists(next) || !exists(legacy)) return next;
    // A valid YYYY-DD-MM name can look like an ISO diary for a different day.
    if (this.date(legacy) !== date) throw new Error('Ambiguous diary date');
    return legacy;
  }
}
