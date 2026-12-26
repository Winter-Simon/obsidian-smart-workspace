import { createHash } from 'node:crypto';
import { moment, TFile, type App } from 'obsidian';
import type { DiaryWriteRequest } from '../focus/types';
import { journalRule } from '../focus/journal-rule';
import type { SmartHomepageSettings as Settings } from '../settings/model';
import { readObsidianDiaryConfig } from '../settings/obsidian-diary-folder';
import { normalizeDiaryFolder } from '../settings/diary-folder';
import { DAILY_FILENAME, validDiaryHeading } from '../settings/flashnote-rule';
import { renderDiaryTemplate } from '../data/diary';
import { ensureVaultFolder } from '../data/ensure-vault-folder';
import { preserveLegacyTodoSections } from '../data/legacy-todo-sections';
import { validateNotePath } from '../data/project-context-files';
import { formatDate } from '../utils/date';
import { headingSubjectEquals, parseSemanticHeading } from '../utils/markdown';
import { t } from '../i18n/messages';
import { DiaryPaths } from './diary-paths';

export type DiaryLocation = 'obsidian' | 'custom' | 'root';
export type DiaryFeature = 'flashnote' | 'focus';
export interface DiaryChoice { location: DiaryLocation; folder: string; section?: number; }
export interface DiaryConfirmation {
  /** A target change revokes both per-feature confirmations, without enabling automatic focus writes. */
  target: string;
  flashnote?: string;
  focus?: string;
}
export interface DiaryPreferences {
  diaryLocation: DiaryLocation;
  diaryFolder: string;
  diaryConfirmation: DiaryConfirmation;
}
export type RememberDiary = (preferences: DiaryPreferences) => Promise<void>;
export interface DiaryPreview {
  preferences: DiaryPreferences;
  confirmed: boolean;
  sections: { line: number; text: string }[];
  request?: DiaryWriteRequest;
  heading: string;
  path: string;
  create: boolean;
  newFolder: string;
  templatePath: string;
}
export interface DiaryEdit {
  filePath: string;
  create?: boolean;
  before: string;
  after: string;
  paragraph?: { leadingBlank: boolean; trailingBlank: boolean; prefixHash?: string };
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
/** Bind cleanup to the location actually written, without retaining the user's note in the receipt. */
export const diaryPrefixHash = (prefix: string) => hash(prefix.replace(/\r\n/g, '\n'));

export function diaryChoice(settings: Settings): DiaryChoice {
  return { location: settings.diaryLocation ?? (settings.diaryFolder ? 'custom' : 'obsidian'),
    folder: settings.diaryFolder ?? '' };
}

interface Section { line: number; end: number; text: string; level: number; }
/** Ignore examples in frontmatter and fenced code. Keep numbered headings as the user wrote them. */
function sectionsFor(content: string, heading: string): Section[] {
  const lines = content.split(/\r?\n/), sections: Section[] = [], parents: Section[] = [];
  let fence = '', yaml = lines[0]?.trim() === '---';
  for (const [line, text] of lines.entries()) {
    if (yaml) { if (line > 0 && /^(---|\.\.\.)\s*$/.test(text)) yaml = false; continue; }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && marker === text.trim()) fence = '';
      continue;
    }
    if (marker) { fence = marker; continue; }
    if (!/^ {0,3}#{1,6}[ \t]/.test(text)) continue;
    const level = parseSemanticHeading(text)?.level;
    if (!level) continue;
    while (parents.length && parents[parents.length - 1].level >= level) parents.pop()!.end = line;
    if (headingSubjectEquals(text, heading.replace(/^#+\s*/, ''))) {
      const section = { line, end: lines.length, text, level };
      sections.push(section);
      parents.push(section);
    }
  }
  if (fence || yaml) throw new Error(t('diary.unclosed'));
  return sections;
}

async function readTarget(app: App, path: string): Promise<TFile | null> {
  validateNotePath(path);
  if (!path.toLowerCase().endsWith('.md')) throw new Error(t('notes.badPath'));
  const file = app.vault.getAbstractFileByPath(path);
  if (file instanceof TFile && file.path === path) return file;
  if (file || await app.vault.adapter.exists(path)) throw new Error(t('diary.changed'));
  return null;
}

async function readTemplate(app: App, path?: string, required = true): Promise<string> {
  if (!path) return '';
  const file = await readTarget(app, path);
  if (!file && required) throw new Error(t('diary.missingTemplate'));
  return file ? app.vault.read(file) : '';
}

/** Read-only. The same target, rendered text and section are subsequently checked at commit. */
export async function previewDiary(app: App, settings: Settings, feature: DiaryFeature,
  at: Date, choice: DiaryChoice, entry: string): Promise<DiaryPreview> {
  const host = choice.location === 'obsidian'
    ? await readObsidianDiaryConfig(app.vault.adapter, app.vault.configDir) : {};
  const folder = choice.location === 'root' ? '' : choice.location === 'obsidian' ? host.folder
    : choice.location === 'custom' ? normalizeDiaryFolder(choice.folder) : undefined;
  if (folder === undefined || !folder && choice.location !== 'root')
    throw new Error(t(choice.location === 'obsidian' ? 'diary.noHost' : 'settings.invalidJournalFolder'));
  const date = formatDate(at);
  const pattern = settings.flashnoteFilename ?? DAILY_FILENAME;
  const paths = new DiaryPaths(moment, folder, host.format, pattern);
  const path = paths.path(date, candidate => !!app.vault.getAbstractFileByPath(candidate));
  const heading = feature === 'focus' ? journalRule(settings).heading : settings.flashnoteHeadings[0];
  if (!validDiaryHeading(heading) || headingSubjectEquals(heading, settings.todoHeading.replace(/^#+\s*/, '')))
    throw new Error(t('settings.captureHeadingInvalid'));
  const file = await readTarget(app, path);
  let templatePath = settings.diaryTemplatePath || '';
  if (templatePath === 'Templates/Daily.md' && !app.vault.getAbstractFileByPath(templatePath)) templatePath = '';
  if (host.template && (!templatePath || templatePath === 'Templates/Daily.md'))
    templatePath = host.template.replace(/\.md$/i, '') + '.md';
  if (templatePath) validateNotePath(templatePath);
  if (path === templatePath) throw new Error(t('diary.changed'));
  const directory = path.split('/').slice(0, -1).join('/');
  const newFolder = directory && !await app.vault.adapter.exists(directory) ? directory : '';
  // Use one snapshot for the preview and the consent fingerprint. The raw
  // template is stable across dates even though the initialized note is not.
  const template = await readTemplate(app, templatePath, !file);
  const content = file ? await app.vault.read(file) : renderDiaryTemplate(template, date, settings.todoHeading);
  const sections = sectionsFor(content, heading);
  const selected = sections.length > 1 ? sections.find(s => s.line === choice.section) : sections[0];
  const target = hash(JSON.stringify([choice.location, folder, host.format ?? '', pattern, templatePath, hash(template)]));
  const existing = settings.diaryConfirmation?.target === target ? settings.diaryConfirmation : undefined;
  const preferences = { diaryLocation: choice.location, diaryFolder: folder,
    diaryConfirmation: { ...existing, target, [feature]: heading } };
  const request: DiaryWriteRequest | undefined = sections.length > 1 && !selected ? undefined : {
    version: 1, path, date, heading: selected?.text.trim() ?? heading,
    section: selected?.line, entry, originalHash: hash(content), create: !file,
    templatePath: !file && templatePath ? templatePath : undefined,
  };
  return { path, heading, sections: sections.map(({line,text}) => ({line,text})), request, preferences,
    create: !file, templatePath: file ? '' : templatePath, newFolder,
    confirmed: existing?.[feature] === heading && sections.length <= 1 };
}

export async function prepareDiaryWrite(app: App, settings: Settings, request: DiaryWriteRequest): Promise<DiaryEdit> {
  if (request.version !== 1 || !request.entry?.trim() || !validDiaryHeading(request.heading) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(request.date) || !request.originalHash)
    throw new Error(t('diary.changed'));
  const file = await readTarget(app, request.path);
  if (Boolean(file) === Boolean(request.create)) throw new Error(t('diary.changed'));
  const before = file ? await app.vault.read(file)
    : renderDiaryTemplate(await readTemplate(app, request.templatePath), request.date, settings.todoHeading);
  if (hash(before) !== request.originalHash) throw new Error(t('diary.changed'));
  const sections = sectionsFor(before, request.heading);
  const section = sections.find(s => s.line === request.section);
  if (!section && (sections.length || request.section !== undefined)) throw new Error(t('diary.changed'));
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const lines = before.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const start = section ? lines.slice(0, section.end).join('') : before;
  const rest = before.slice(start.length);
  const newline = start && !start.endsWith('\n') ? eol : '';
  const gap = start.trim() && !/\r?\n[ \t]*\r?\n$/.test(start) ? eol : '';
  const heading = section ? '' : gap + request.heading + eol;
  const leadingBlank = !section || !/\r?\n[ \t]*\r?\n$/.test(start);
  const entry = request.entry.replace(/\r?\n/g,eol);
  const prefix = start + newline + heading + (leadingBlank ? eol : '');
  const after = prefix + entry + eol + (section ? eol : '') + rest;
  return { filePath: request.path, create: request.create, before,
    after: preserveLegacyTodoSections(app.vault.adapter, before, after, settings.todoHeading),
    paragraph: { leadingBlank, trailingBlank: Boolean(section), prefixHash: diaryPrefixHash(prefix) } };
}

/** Called only after consent. Compare-and-write and read back the actual file, including on resumed writes. */
export async function applyDiaryWrite(app: App, edit: DiaryEdit): Promise<TFile> {
  let file = await readTarget(app, edit.filePath);
  if (!file) {
    if (!edit.create) throw new Error(t('diary.changed'));
    await ensureVaultFolder(app, edit.filePath.split('/').slice(0, -1).join('/'));
    file = await app.vault.create(edit.filePath, edit.after);
  } else if (await app.vault.read(file) !== edit.after) {
    if (edit.create) throw new Error(t('diary.changed'));
    await app.vault.process(file, current => {
      if (current === edit.after) return current;
      if (current !== edit.before) throw new Error(t('diary.changed'));
      return edit.after;
    });
  }
  if (await app.vault.read(file) !== edit.after) throw new Error(t('diary.unverified'));
  return file;
}

export async function appendApprovedFlashnote(app: App, settings: Settings, request: DiaryWriteRequest) {
  const edit = await prepareDiaryWrite(app, settings, request);
  const file = await applyDiaryWrite(app, edit);
  const count = (text: string) => text.replace(/\r\n/g, '\n').split(request.entry.replace(/\r\n/g, '\n')).length - 1;
  const beforeCount = count(edit.before), afterCount = count(edit.after);
  if (afterCount < beforeCount + 1) throw new Error(t('diary.unverified'));
  return { file, line: request.entry, beforeCount, afterCount };
}
