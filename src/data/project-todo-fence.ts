import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { parseProjectTodoMarkdown } from './project-progress';

const protectedProjectFields = ['projectId', 'taskPath', 'todoDisplay', 'legacyArchive', 'migration'] as const;
function projectFenceJson(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
}
function projectSource(path: string): boolean { return /^\.smart-workspace\/projects\/[^/]+\.json$/.test(path); }
export function assertLegacyProjectTodoUnchanged(adapter: object, path: string, before: object, after: object): void {
  if (!legacyDailyTodoFenceEnabled(adapter) || !projectSource(path)) return;
  for (const key of protectedProjectFields) if (projectFenceJson((before as Record<string, unknown>)[key]) !== projectFenceJson((after as Record<string, unknown>)[key]))
    throw new Error(`Legacy Todo Project write blocked: ${key}`);
}
export function assertLegacyProjectResolutionAllowed(adapter: object, path: string, fields: readonly string[]): void {
  if (legacyDailyTodoFenceEnabled(adapter) && projectSource(path) && fields.some(field =>
    protectedProjectFields.some(key => field === `${path}/${key}` || field.startsWith(`${path}/${key}/`))))
    throw new Error('Legacy Todo Project conflict resolution blocked; retain historical branches');
}
/** Keep checklist structure, raw metadata and continuation lines; permit unrelated prose edits. */
export function preserveLegacyProjectTaskContent(adapter: object, before: string, after: string): string {
  if (!legacyDailyTodoFenceEnabled(adapter)) return after;
  const facts = (raw: string) => JSON.stringify(parseProjectTodoMarkdown(raw), (key, value: unknown) => key === 'line' ? undefined : value);
  const protectedLines = (raw: string) => {
    const output: Array<{ start: number; end: number; text: string }> = [];
    let start = 0, inTask = false;
    for (const line of raw.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      if (/^\s*-\s+\[[ xX]\]/.test(line)) inTask = true;
      else if (line.trim() && !/^[ \t]+\S/.test(line)) inTask = false;
      if (inTask && line.trim()) output.push({ start, end: start + line.length, text: line });
      start += line.length;
    }
    return output;
  };
  const original = protectedLines(before), updated = protectedLines(after);
  if (facts(before) !== facts(after) || original.length !== updated.length || original.some((line, index) =>
    line.text.replace(/\r\n/g, '\n') !== updated[index]!.text.replace(/\r\n/g, '\n')))
    throw new Error('Legacy Todo Project task write blocked; preserve the original checklist');
  for (let index = updated.length - 1; index >= 0; index--) {
    const line = updated[index]!;
    after = after.slice(0, line.start) + original[index]!.text + after.slice(line.end);
  }
  return after;
}
