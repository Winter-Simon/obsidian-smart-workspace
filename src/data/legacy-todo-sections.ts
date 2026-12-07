import { findHeadingSection, headingSubjectEquals } from "../utils/markdown";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from "./daily-todo-fence";

/** Human-section transforms historically normalize all line endings. Preserve every
 * legacy Todo section verbatim, and reject any attempt to alter/add/remove one. */
export function preserveLegacyTodoSections(adapter: object, before: string, after: string, heading: string): string {
  if (!legacyDailyTodoFenceEnabled(adapter)) return after;
  const sections = (raw: string): Array<{ start: number; end: number; text: string }> => {
    const lines = raw.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const output: Array<{ start: number; end: number; text: string }> = [];
    let start = 0;
    for (const line of lines) {
      if (start >= (output.at(-1)?.end ?? 0) && headingSubjectEquals(line.trimEnd(), heading.replace(/^#+\s*/, ''))) {
        const tail = raw.slice(start), range = findHeadingSection(tail, heading)!;
        const end = start + (tail.match(/[^\n]*\n|[^\n]+$/g) ?? []).slice(0, range.endLine).join('').length;
        output.push({ start, end, text: raw.slice(start, end) });
      }
      start += line.length;
    }
    return output;
  };
  const original = sections(before), updated = sections(after);
  if (original.length !== updated.length || original.some((section, index) =>
    section.text.replace(/\r\n/g, '\n') !== updated[index]!.text.replace(/\r\n/g, '\n')))
    assertLegacyTodoWriteAllowed(adapter);
  for (let index = updated.length - 1; index >= 0; index--) {
    const section = updated[index]!;
    after = after.slice(0, section.start) + original[index]!.text + after.slice(section.end);
  }
  return after;
}
