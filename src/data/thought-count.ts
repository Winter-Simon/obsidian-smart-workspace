import { extractSectionLines, parseSemanticHeading } from "../utils/markdown";
import { hasMeaningfulText } from "../utils/display";

export interface ThoughtDraftContent {
  kind: "record" | "thought";
  content: string;
}

export function hasWrittenThoughtBody(content: string | string[]): boolean {
  const lines = Array.isArray(content) ? content : content.split(/\r?\n/);
  return hasMeaningfulText(lines.filter((line) => !parseSemanticHeading(line)));
}

export function countWrittenDiaryThoughts(content: string, headings: string[]): number {
  const lines = extractSectionLines(content, headings);
  if (!lines.length) return 0;

  let count = 0;
  let body: string[] = [];
  let insideTitledThought = false;
  const flush = () => {
    if (hasWrittenThoughtBody(body)) count++;
    body = [];
  };

  for (const line of lines) {
    if (parseSemanticHeading(line)) {
      flush();
      insideTitledThought = true;
      continue;
    }
    body.push(line);
  }
  if (insideTitledThought || body.length) flush();
  return count;
}

export function countWrittenThoughts(content: string, headings: string[], drafts: ThoughtDraftContent[]): number {
  return countWrittenDiaryThoughts(content, headings)
    + drafts.filter((draft) => draft.kind === "thought" && hasWrittenThoughtBody(draft.content)).length;
}
