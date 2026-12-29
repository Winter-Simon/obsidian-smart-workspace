import type { WeekDiaryDay } from "./diary";
import type { ProjectDispatchData } from "./workspace";
import { findHeadingSection } from "../utils/markdown";

export type CloseoutMaterialKind = "flashnote" | "todo" | "project" | "focus";

export interface CloseoutMaterial {
  id: string;
  kind: CloseoutMaterialKind;
  title: string;
  time?: string;
  body?: string;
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

/** Machine-written focus journal facts belong to 专注, not authored 浮记. */
function isFocusJournalLine(line: string): boolean {
  return /^(?:\*\*\d{1,2}:\d{2}\*\*|\d{1,2}:\d{2})\s+(?:专注|Focus)\s*·\s*\S/.test(line.trim());
}

export function buildCloseoutMaterials(
  date: string,
  diaryContent: string,
  day: WeekDiaryDay,
  data: ProjectDispatchData,
  flashnoteHeadings: readonly string[]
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
