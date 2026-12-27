import { parseSemanticHeading } from '../utils/markdown';
import { t } from '../i18n/messages';
import { isC0 } from "../utils/ascii-controls";
import type { App, FileSystemAdapter, TFile } from 'obsidian';

export const CONTEXT_KEY = 'sw-project-context';

function safeSegment(part: string): boolean {
  return !!part && part === part.trim() && !part.startsWith('.') && !part.endsWith('.') &&
    part.toLowerCase() !== '_tasks' && !/[<>:"/\\|?*]/.test(part) && !Array.from(part).some(isC0) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part);
}
export function validateNotePath(path: string): void {
  if (!path.split('/').every(safeSegment)) throw Error(t('projectNotes.unsafePath', { path }));
}
// Only the desktop file boundary needs Node. Metadata-only surfaces (including
// browser readers) must be loadable without resolving native modules.
async function nativeFs(): Promise<typeof import('node:fs/promises')> {
  if (typeof window !== 'undefined') {
    const host = window as Window & { require?: (id: 'node:fs/promises') => typeof import('node:fs/promises') };
    if (host.require) return host.require('node:fs/promises');
  }
  return import('node:fs/promises');
}
async function inspect(path: string) {
  const { lstat } = await nativeFs();
  try { return await lstat(path); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; return null; }
}
function base(app: App) { return (app.vault.adapter as FileSystemAdapter).getBasePath(); }

/** Validate every component, not just the lexical prefix. Never follow a junction. */
export async function checkFolders(app: App, path: string, create = false): Promise<void> {
  if (!path) return;
  validateNotePath(path);
  let folder = '';
  for (const segment of path.split('/')) {
    folder = folder ? folder + '/' + segment : segment;
    const stat = await inspect(base(app) + '/' + folder);
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error(t('projectNotes.unsafeFolder', { folder }));
    if (!stat) {
      if (!create) throw Error(t('projectNotes.folderMissing', { folder }));
      await app.vault.createFolder(folder);
    }
  }
}
export async function checkTarget(app: App, path: string, existing = false): Promise<string> {
  validateNotePath(path);
  await checkFolders(app, path.split('/').slice(0,-1).join('/'));
  const absolute = base(app) + '/' + path;
  const stat = await inspect(absolute);
  if (existing ? (!stat || !stat.isFile() || stat.isSymbolicLink()) : (stat || app.vault.getAbstractFileByPath(path)))
    throw Error(existing ? t('projectNotes.noteMissing', { path }) : t('projectNotes.duplicatePath', { path }));
  return absolute;
}
export async function createVerifiedNote(app: App, path: string, raw: string, guard?: () => void): Promise<TFile> {
  await checkTarget(app,path);
  guard?.();
  const file = await app.vault.create(path,raw);
  if (await app.vault.read(file) !== raw) throw Error(t('projectNotes.createNotVerified', { path }));
  return file;
}
/** The legacy filename is only a display alias for an already linked file. */
export function contextFilename(projectName: string): string { return projectName === '上下文' ? '上下文-续接.md' : '上下文.md'; }
export function additionalNotePath(primary: string, requested: string): string {
  const stem = requested.trim().replace(/\.md$/i, '').trim();
  if (!safeSegment(stem)) throw Error(t('projectNotes.invalidName'));
  const path = primary.slice(0, primary.lastIndexOf('/') + 1) + stem + '.md';
  validateNotePath(path);
  if (path.normalize().toLowerCase() === primary.normalize().toLowerCase()) throw Error(t('projectNotes.duplicatePath', { path }));
  return path;
}

export function suggestProjectNote(primary: string, exists: (path: string) => boolean): string {
  const stem = t('projectNotes.defaultName');
  const directory = primary.slice(0, primary.lastIndexOf('/') + 1);
  for (let index = 1; ; index++) {
    const name = index === 1 ? stem : stem + ' ' + index;
    const path = directory + name + '.md';
    if (path.toLowerCase() !== primary.toLowerCase() && !exists(path)) return name;
  }
}

export function contextMarkdown(id: string): string {
  if (!/^[\w.-]{1,200}$/.test(id)) throw Error(t('projectNotes.invalidProjectId'));
  return '---\n' + CONTEXT_KEY + ': "' + id + '"\n---\n\n';
}
/** Card previews and cold classification never fetch a multi-MB note for a short excerpt. */
export async function notePrefix(app: App, file: TFile): Promise<string> {
  const { open } = await nativeFs();
  const handle = await open(await checkTarget(app,file.path,true), 'r');
  try {
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(buffer,0,buffer.length,0);
    return buffer.toString('utf8',0,bytesRead);
  } finally { await handle.close(); }
}
export function contextExcerpt(prefix: string): string {
  if (/^---\r?\n/.test(prefix)) {
    const header = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(prefix);
    if (!header) return '';
    prefix = prefix.slice(header[0].length);
  }
  return prefix.split(/\r?\n/).map(line => line.trim())
    .filter(line => !/^#{1,6}\s+(上下文|项目正文|项目笔记|笔记|Project notes?|Context|Note)$/i.test(line))
    .map(line => line.replace(/^#{1,6}\s+/, '')).filter(Boolean).slice(0,2).join('\n').slice(0,160);
}
// Edit only the user's prose. Keep the (possibly numbered) title, YAML and
// historical machine sections outside the editable source range.
export function primaryNoteRange(raw: string) {
  const header = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (!header) throw Error(t('projectNotes.invalidProperties'));
  let start = header[0].length;
  let end = raw.length;
  let inFence = '';
  for (const line of raw.slice(start).matchAll(/^.*(?:\r?\n|$)/gm)) {
    const value = line[0].trim();
    const fence = /^(\x60{3,}|~{3,})/.exec(value)?.[1];
    if (fence) {
      if (!inFence) inFence = fence;
      else if (value.startsWith(inFence)) inFence = '';
      continue;
    }
    if (inFence || !value.startsWith('#')) continue;
    const heading = parseSemanticHeading(value);
    if (!heading) continue;
    const offset = header[0].length + line.index;
    if (heading.level === 1 && heading.subject === '项目正文' && !raw.slice(start,offset).trim()) {
      start = offset + line[0].length;
      continue;
    }
    if (['项目日志','项目任务','结项清单','指标记录','度量记录','周期执行记录'].includes(heading.subject)) {
      end = offset;
      break;
    }
  }
  const writableStart = start, writableEnd = end;
  const body = raw.slice(start, end);
  start += /^(?:[ \t]*\r?\n)*/.exec(body)![0].length;
  const last = raw.slice(start,end).trimEnd().length + start;
  const trailing = raw.slice(last,end).search(/[\r\n]/);
  if (trailing >= 0) end = last + trailing;
  return { start, end, writableStart, writableEnd };
}

export function contextHeader(raw: string): boolean {
  if (!/^---\r?\n/.test(raw)) return false;
  const end = raw.indexOf('\n---',4);
  return /^["']?sw-project-context["']?\s*:/m.test(raw.slice(4,end < 0 ? undefined : end));
}
export async function knownContextNote(app: App, file: TFile): Promise<boolean> {
  const cache = app.metadataCache?.getFileCache?.(file);
  if (cache) return cache.frontmatter?.[CONTEXT_KEY] !== undefined;
  if (typeof (app.vault.adapter as FileSystemAdapter)?.getBasePath !== 'function') return false;
  // Obsidian's metadata index may not yet be ready on cold startup.
  // A disappearing file or an unsafe linked directory must not abort all
  // other projects or fall through to a compatibility writer.
  try { return contextHeader(await notePrefix(app,file)); } catch { return true; }
}
