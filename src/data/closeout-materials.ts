import type { WeekDiaryDay } from "./diary";
import type { ProjectDispatchData } from "./workspace";
import { findHeadingSection } from "../utils/markdown";

export type CloseoutMaterialKind = "flashnote" | "thought" | "todo" | "project" | "focus";

export interface CloseoutMaterial {
  id: string;
  kind: CloseoutMaterialKind;
  title: string;
  time?: string;
  body?: string;
  subtitles?: string[];
  source?: string;
  status?: string;
}

export interface CloseoutMaterialGroup {
  kind: CloseoutMaterialKind;
  label: string;
  items: CloseoutMaterial[];
}

function flashnoteParts(line: string): { time?: string; title: string } {
  // Both the new Markdown emphasis and legacy plain timestamps are valid.
  const match = /^(?:\*\*(\d{1,2}:\d{2})\*\*|(\d{1,2}:\d{2}))\s+(.+)$/.exec(line.trim());
  return match ? { time: match[1] ?? match[2], title: match[3] } : { title: line.trim() };
}

function thoughtBody(lines: readonly string[]): string {
  return lines
    .filter((line) => !/^#{2,6}\s+/.test(line.trim()))
    .join("\n")
    .trim();
}

/** Machine-written focus journal facts belong to 专注, not authored 浮记. */
function isFocusJournalLine(line: string): boolean {
  return /^(?:\*\*\d{1,2}:\d{2}\*\*|\d{1,2}:\d{2})\s+(?:专注|Focus)\s*·\s*\S/.test(line.trim());
}

/** Include standalone thought files without rewriting their canonical Markdown. */
export function appendCloseoutThoughtSnapshots(
  groups: CloseoutMaterialGroup[],
  diaryContent: string,
  snapshots: readonly { kind: "record" | "thought"; title: string; content: string; file: { path: string } }[]
): void {
  const group = groups.find((entry) => entry.kind === "thought");
  if (!group) return;
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    if (snapshot.kind !== "thought" || !snapshot.content.trim()) continue;
    const path = snapshot.file.path;
    if (seen.has(path)) continue;
    seen.add(path);
    const stem = path.replace(/\.md$/i, "");
    // Already merged into the diary: avoid a duplicate of the same source.
    if (diaryContent.includes(`[[${stem}|打开原思论]]`)) continue;
    group.items.push({
      id: `thought-file:${path}`, kind: "thought", title: snapshot.title,
      body: snapshot.content.trim(),
      subtitles: Array.from(snapshot.content.matchAll(/^#{3,6}\s+(.+)$/gm), (match) => match[1].trim()),
      source: `[[${stem}]]`
    });
  }
}

/** A read-only projection of the existing Diary, Todo, Project and Focus owners. */
export function buildCloseoutMaterials(
  date: string,
  diaryContent: string,
  day: WeekDiaryDay,
  data: ProjectDispatchData,
  flashnoteHeadings: readonly string[],
  thoughtHeadings: readonly string[]
): CloseoutMaterialGroup[] {
  const diaryHeading = (headings: readonly string[]): string | undefined => {
    for (const heading of headings) {
      const section = findHeadingSection(diaryContent, heading);
      if (section) return diaryContent.split(/\r?\n/)[section.startLine]?.replace(/^#+\s*/, "").trim();
    }
    return undefined;
  };
  const link = (heading?: string): string | undefined => heading ? `[[${date}#${heading}]]` : undefined;
  const flashSource = link(diaryHeading(flashnoteHeadings));
  const thoughtSource = link(diaryHeading(thoughtHeadings));
  const focusGroups = data.focusDigest?.groups ?? [];
  const focusJournalLines = day.flashnotes.filter(isFocusJournalLine);
  return [
    {
      kind: "flashnote", label: "浮记",
      items: day.flashnotes.flatMap((line, index) => isFocusJournalLine(line) ? [] : [{
        id: `flashnote:${index}`, kind: "flashnote" as const, ...flashnoteParts(line),
        ...(flashSource ? { source: flashSource } : {})
      }])
    },
    {
      kind: "thought", label: "思论",
      items: day.thoughts.map((thought, index) => ({
        id: `thought:${index}`, kind: "thought", title: thought.title,
        body: thoughtBody(thought.content), subtitles: thought.subtitles,
        ...(link(thought.sourceHeading) ?? thoughtSource ? { source: link(thought.sourceHeading) ?? thoughtSource } : {})
      }))
    },
    {
      kind: "todo", label: "待办与今日要事",
      items: data.todos.filter((todo) => todo.completed || todo.important).map((todo, index) => ({
        id: `todo:${todo.stableId ?? `${todo.sourcePath}:${todo.line}:${index}`}`,
        kind: "todo", title: todo.text, status: todo.completed ? "已完成" : "今日要事"
      }))
    },
    {
      kind: "project", label: "项目推进",
      items: data.projectActions.filter((action) => action.status === "completed").map((action) => ({
        id: `project:${action.id}`, kind: "project", title: action.title, status: action.projectName
      }))
    },
    {
      kind: "focus", label: "专注记录",
      items: focusGroups.length ? focusGroups.filter((group) => group.sessionCount > 0).map((group) => ({
        id: `focus:${group.key}`, kind: "focus" as const, title: group.label,
        body: group.notes.map((note) => `${note.time} ${note.note}`).join("\n"),
        status: `${group.sessionCount} 次专注`
      })) : focusJournalLines.map((line, index) => ({
        id: `focus-journal:${index}`, kind: "focus" as const,
        ...flashnoteParts(line), source: flashSource
      }))
    }
  ];
}
