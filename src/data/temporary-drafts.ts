import { App, TFile, normalizePath } from "obsidian";
import { appendUnderHeading, findHeadingSection, normalizeHeadingSubject } from "../utils/markdown";

export const TEMP_DRAFT_FOLDER = "Daily/临时稿";
export const TEMP_DRAFT_ARCHIVE_FOLDER = "Daily/临时稿/已收卷";

export type TemporaryDraftKind = "record";

export interface TemporaryDraft {
  kind: TemporaryDraftKind;
  title: string;
  file: TFile;
  content: string;
  hash: string;
}

export interface RecordMergeConflict {
  official: string;
  draft: TemporaryDraft;
}

export interface TemporaryDraftMergeResult {
  content: string;
  merged: TemporaryDraft[];
  conflict: RecordMergeConflict | null;
}

export function recordDraftPath(date: string): string {
  return normalizePath(`${TEMP_DRAFT_FOLDER}/${date} 实录.md`);
}

export async function ensureRecordTempDraft(app: App, date: string): Promise<TFile> {
  return ensureEmptyMarkdown(app, recordDraftPath(date));
}

export async function loadTemporaryDrafts(app: App, date: string): Promise<TemporaryDraft[]> {
  const file = app.vault.getAbstractFileByPath(recordDraftPath(date));
  if (!(file instanceof TFile)) return [];
  const content = await app.vault.cachedRead(file);
  return [{ kind: "record", title: "实录", file, content, hash: draftHash("record", file.path, content) }];
}

export function mergeTemporaryDraftsIntoDiary(
  diaryContent: string,
  drafts: TemporaryDraft[],
  recordHeadings: string[],
  recordConflictChoice: "keep-official" | "use-draft" | "merge" | null = null,
  mergeLedger: { recordHashes: string[] } = { recordHashes: [] }
): TemporaryDraftMergeResult {
  const record = drafts.find((draft) => draft.kind === "record");
  if (!record) return { content: diaryContent, merged: [], conflict: null };
  if (mergeLedger.recordHashes.includes(record.hash)) {
    return { content: diaryContent, merged: [record], conflict: null };
  }
  const { content, conflict } = mergeRecordDraft(diaryContent, record, recordHeadings, recordConflictChoice);
  return { content, merged: conflict ? [] : [record], conflict };
}

export async function archiveTemporaryDrafts(app: App, drafts: TemporaryDraft[]): Promise<void> {
  const records = drafts.filter(draft => draft.kind === "record" &&
    /^Daily\/临时稿\/\d{4}-\d{2}-\d{2} 实录\.md$/.test(draft.file.path));
  if (!records.length) return;
  await ensureFolder(app, TEMP_DRAFT_ARCHIVE_FOLDER);
  for (const draft of records) {
    const target = uniqueArchivePath(app, `${TEMP_DRAFT_ARCHIVE_FOLDER}/${draft.file.basename}.md`);
    await app.vault.rename(draft.file, target);
  }
}

async function ensureEmptyMarkdown(app: App, path: string): Promise<TFile> {
  const normalized = normalizePath(path);
  const existing = app.vault.getAbstractFileByPath(normalized);
  if (existing instanceof TFile) return existing;
  await ensureFolder(app, normalized.split("/").slice(0, -1).join("/"));
  return app.vault.create(normalized, "");
}

async function ensureFolder(app: App, folder: string): Promise<void> {
  const normalized = normalizePath(folder);
  if (!normalized || app.vault.getAbstractFileByPath(normalized)) return;
  const parent = normalized.split("/").slice(0, -1).join("/");
  if (parent) await ensureFolder(app, parent);
  if (!app.vault.getAbstractFileByPath(normalized)) await app.vault.createFolder(normalized);
}

function mergeRecordDraft(
  content: string,
  draft: TemporaryDraft,
  headings: string[],
  choice: "keep-official" | "use-draft" | "merge" | null
): { content: string; conflict: RecordMergeConflict | null } {
  const official = extractSection(content, headings);
  const officialTrimmed = official.trim();
  const draftTrimmed = draft.content.trim();
  if (draftTrimmed && exactParagraphPresent(official, draftTrimmed)) return { content, conflict: null };
  if (!draftTrimmed || officialTrimmed === draftTrimmed) {
    return { content: ensureSectionWithText(content, headings, "# 1 实录", official || draft.content), conflict: null };
  }
  if (officialTrimmed && !choice) return { content, conflict: { official, draft } };
  const value = choice === "keep-official" ? official : choice === "merge" ? `${officialTrimmed}\n\n${draftTrimmed}` : draft.content;
  return { content: ensureSectionWithText(content, headings, "# 1 实录", value), conflict: null };
}

function exactParagraphPresent(source: string, value: string): boolean {
  return source.split(/\n\s*\n/).some((block) => block.trim() === value.trim());
}

function extractSection(content: string, headings: string[]): string {
  const section = findAnySection(content, headings);
  if (!section) return "";
  return content.split(/\r?\n/).slice(section.startLine + 1, section.endLine).join("\n").replace(/^\n/, "").replace(/\n$/, "");
}

function ensureSectionWithText(content: string, headings: string[], fallbackHeading: string, value: string): string {
  const section = findAnySection(content, headings);
  if (!section) return appendUnderHeading(content, fallbackHeading, value);
  const lines = content.split(/\r?\n/);
  lines.splice(section.startLine + 1, section.endLine - section.startLine - 1, ...(value ? value.split(/\r?\n/) : [""]));
  return lines.join("\n");
}

function findAnySection(content: string, headings: string[]) {
  for (const heading of headings) {
    const section = findHeadingSection(content, normalizeHeadingSubject(heading.replace(/^#{1,6}\s*/, "").trim()));
    if (section) return section;
  }
  return null;
}

function draftHash(kind: TemporaryDraftKind, path: string, content: string): string {
  let hash = 2166136261;
  for (const char of `${kind}\n${path}\n${content}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase();
}

function uniqueArchivePath(app: App, target: string): string {
  const normalized = normalizePath(target);
  if (!app.vault.getAbstractFileByPath(normalized)) return normalized;
  const stem = normalized.replace(/\.md$/i, "");
  for (let index = 2; index < 1000; index++) {
    const candidate = `${stem}-${index}.md`;
    if (!app.vault.getAbstractFileByPath(candidate)) return candidate;
  }
  return `${stem}-${Date.now().toString(36)}.md`;
}
