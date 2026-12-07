import { App, TFile, normalizePath } from "obsidian";
import { appendUnderHeading, findHeadingSection, normalizeHeadingSubject, parseSemanticHeading } from "../utils/markdown";
import { THOUGHT_LIBRARY_FOLDER } from "../thoughts/library";
import { formatDate } from "../utils/date";

export const TEMP_DRAFT_FOLDER = "Daily/临时稿";
export const TEMP_DRAFT_ARCHIVE_FOLDER = "Daily/临时稿/已收卷";

export type TemporaryDraftKind = "record" | "thought";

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

export function thoughtDraftPath(date: string, rawTitle: string): string {
  return normalizePath(`${TEMP_DRAFT_FOLDER}/${date} 思论-${safeDraftTitle(rawTitle)}.md`);
}

export function safeDraftTitle(value: string): string {
  const normalized = value.trim()
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized || "未命名";
}

export async function ensureRecordTempDraft(app: App, date: string): Promise<TFile> {
  return ensureEmptyMarkdown(app, recordDraftPath(date));
}

export async function ensureThoughtTempDraft(app: App, date: string, title: string): Promise<TFile> {
  return ensureEmptyMarkdown(app, thoughtDraftPath(date, title));
}

export async function loadTemporaryDrafts(app: App, date: string): Promise<TemporaryDraft[]> {
  const prefix = `${TEMP_DRAFT_FOLDER}/`;
  const recordPath = recordDraftPath(date);
  const files = app.vault.getMarkdownFiles()
    .filter((file) => file.path === recordPath || file.path.startsWith(`${prefix}${date} 思论-`))
    .sort((a, b) => a.stat.ctime - b.stat.ctime || a.path.localeCompare(b.path, "zh-Hans-CN"));
  return Promise.all(files.map(async (file) => {
    const content = await app.vault.cachedRead(file);
    const thought = new RegExp(`^${escapeRegExp(prefix + date)} 思论-(.+)\\.md$`).exec(file.path);
    const kind: TemporaryDraftKind = file.path === recordPath ? "record" : "thought";
    const title = kind === "record" ? "实录" : safeDraftTitle(thought?.[1] ?? file.basename.replace(`${date} 思论-`, ""));
    return { kind, title, file, content, hash: draftHash(kind, file.path, content) };
  }));
}

/** Only thoughts saved on this local date are included in the snapshot.
 * Live files never move during daily closeout. */
export async function loadThoughtLibrarySnapshots(app: App, date: string): Promise<TemporaryDraft[]> {
  const files = app.vault.getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${THOUGHT_LIBRARY_FOLDER}/`)
      && formatDate(new Date(file.stat.mtime)) === date)
    .sort((a, b) => a.stat.mtime - b.stat.mtime || a.path.localeCompare(b.path, "zh-Hans-CN"));
  return Promise.all(files.map(async (file) => {
    const content = await app.vault.cachedRead(file);
    return { kind: "thought" as const, title: safeDraftTitle(file.basename.replace(/^\d{4}-\d{2}-\d{2} 思论-/, "")),
      file, content, hash: draftHash("thought", file.path, content) };
  }));
}

export function mergeTemporaryDraftsIntoDiary(
  diaryContent: string,
  drafts: TemporaryDraft[],
  recordHeadings: string[],
  thoughtHeadings: string[],
  recordConflictChoice: "keep-official" | "use-draft" | "merge" | null = null,
  mergeLedger: { recordHashes: string[]; thoughtHashes: string[] } = { recordHashes: [], thoughtHashes: [] }
): TemporaryDraftMergeResult {
  let content = diaryContent;
  const merged: TemporaryDraft[] = [];
  const record = drafts.find((draft) => draft.kind === "record");
  if (record) {
    if (mergeLedger.recordHashes.includes(record.hash)) {
      merged.push(record);
    } else {
    const recordResult = mergeRecordDraft(content, record, recordHeadings, recordConflictChoice);
    if (recordResult.conflict) return { content, merged, conflict: recordResult.conflict };
    content = recordResult.content;
    merged.push(record);
    }
  }
  const thoughts = drafts.filter((draft) => draft.kind === "thought");
  for (const thought of thoughts) {
    if (mergeLedger.thoughtHashes.includes(thought.hash)) {
      merged.push(thought);
      continue;
    }
    const next = mergeThoughtDraft(content, thought, thoughtHeadings);
    content = next.content;
    merged.push(thought);
  }
  return { content, merged, conflict: null };
}

export async function archiveTemporaryDrafts(app: App, drafts: TemporaryDraft[]): Promise<void> {
  await ensureFolder(app, TEMP_DRAFT_ARCHIVE_FOLDER);
  for (const draft of drafts) {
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

function mergeThoughtDraft(content: string, draft: TemporaryDraft, headings: string[]): { content: string } {
  const heading = headings[0] ?? "# 4 思论";
  const section = findAnySection(content, headings);
  if (thoughtDraftAlreadyPresent(content, section, draft)) return { content };
  const lines = content.split(/\r?\n/);
  const nextIndex = nextThoughtIndex(content, headings);
  const source = draft.file.path.startsWith(`${THOUGHT_LIBRARY_FOLDER}/`)
    ? `[[${draft.file.path.replace(/\.md$/, "")}|打开原思论]]` : "";
  const block = [`## 4.${nextIndex} ${draft.title}`, "", draft.content.trimEnd(), ...(source ? ["", source] : []), ""].join("\n").replace(/\n{3,}$/g, "\n\n").split("\n");
  if (section) lines.splice(section.endLine, 0, ...block);
  else return { content: appendUnderHeading(content, heading, block.join("\n")) };
  return { content: lines.join("\n") };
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

function nextThoughtIndex(content: string, headings: string[]): number {
  const section = findAnySection(content, headings);
  if (!section) return 1;
  const matches = content.split(/\r?\n/).slice(section.startLine + 1, section.endLine)
    .map((line) => {
      const raw = /^##\s+(?:\d+(?:\.\d+)*\s+)?4\.(\d+)\s+/.exec(line)?.[1];
      if (raw) return raw;
      const heading = parseSemanticHeading(line);
      return heading?.level === 2 ? /^4\.(\d+)\s+/.exec(heading.subject)?.[1] : undefined;
    })
    .filter((value): value is string => Boolean(value))
    .map(Number);
  return Math.max(0, ...matches) + 1;
}

function thoughtDraftAlreadyPresent(content: string, section: ReturnType<typeof findAnySection>, draft: TemporaryDraft): boolean {
  if (!section) return false;
  const scoped = content.split(/\r?\n/).slice(section.startLine + 1, section.endLine).join("\n");
  const title = escapeRegExp(draft.title);
  const blocks = scoped.split(/(?=^##\s+)/m);
  const link = draft.file.path.startsWith(`${THOUGHT_LIBRARY_FOLDER}/`)
    ? `[[${draft.file.path.replace(/\.md$/, "")}|打开原思论]]` : "";
  return blocks.some((block) => {
    if (!new RegExp(`^##\\s+(?:\\d+(?:\\.\\d+)*\\s+)?${title}\\s*$`, "m").test(block)) return false;
    const body = block.replace(/^##[^\n]*\n?/, "").trim();
    return body === draft.content.trim() || Boolean(link) && body === `${draft.content.trim()}\n\n${link}`;
  });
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
