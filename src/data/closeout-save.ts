import { extractDiaryRecord, replaceDiaryRecord } from "./diary-editor";
import { normalizeKeyEvents, parseKeyEvents, writeKeyEvents, type KeyEvent } from "./key-events";
import { appendUnderHeading, findHeadingSection } from "../utils/markdown";
import type { DailySidecar, DailyTodo } from "./daily-sidecar";
import { legacyDailyTodoFenceEnabled } from './daily-todo-fence';
import { preserveLegacyTodoSections } from './legacy-todo-sections';

export interface CloseoutDiaryInput {
  keyEvents: KeyEvent[];
  record: string;
}

export interface TodoFlashnoteProjection {
  content: string;
  projectedIds: string[];
  lines: string[];
}

/** Save and read back each human section before the caller starts closeSnapshot/Streak. */
export async function saveCloseoutDiary(
  input: CloseoutDiaryInput,
  recordHeadings: string[],
  process: (transform: (content: string) => string) => Promise<void>,
  read: () => Promise<string>,
  scope: { adapter: object; todoHeading: string }
): Promise<void> {
  if (!scope?.adapter) throw new Error('Closeout storage scope is required before writing');
  const events = normalizeKeyEvents(input.keyEvents);
  if (!input.record.trim()) throw new Error("实录不能为空。");
  try {
    await process((content) => preserveLegacyTodoSections(scope.adapter, content, writeKeyEvents(content, events), scope.todoHeading));
    const saved = await read();
    const persistedTitles = parseKeyEvents(saved).map((event) => event.title);
    if (JSON.stringify(persistedTitles) !== JSON.stringify(events.map((event) => event.title))) {
      throw new Error("关键事件写后校验失败。");
    }
  } catch (error) {
    throw new Error(`关键事件保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    await process((content) => preserveLegacyTodoSections(scope.adapter, content, replaceDiaryRecord(content, recordHeadings, recordHeadings[0] ?? "# 1 实录", input.record.trim()), scope.todoHeading));
    const saved = await read();
    if (extractDiaryRecord(saved, recordHeadings).trim() !== input.record.trim()) throw new Error("实录写后校验失败。");
  } catch (error) {
    throw new Error(`实录保存失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Convert final completed daily Todo facts into ordinary human-readable flashnotes.
 * The sidecar ledger remains the identity owner; exact-line detection only repairs a
 * crash window where Markdown was written before the ledger update.
 */
export function projectCompletedDailyTodosToFlashnotes(
  content: string,
  sidecar: Pick<DailySidecar, "dailyTodos" | "todoProjectionLedger">,
  flashnoteHeading: string
): TodoFlashnoteProjection {
  let next = content;
  const projectedIds: string[] = [];
  const lines: string[] = [];
  const ledger = new Set(sidecar.todoProjectionLedger);
  for (const todo of sidecar.dailyTodos) {
    if (!todo.completed || ledger.has(todo.id)) continue;
    const line = todoProjectionLine(todo);
    const section = findHeadingSection(next, flashnoteHeading);
    const body = section ? next.split(/\r?\n/).slice(section.startLine + 1, section.endLine) : [];
    if (!body.includes(line)) next = appendUnderHeading(next, flashnoteHeading, line);
    projectedIds.push(todo.id);
    lines.push(line);
  }
  return { content: next, projectedIds, lines };
}

export async function persistCompletedDailyTodoFlashnotes(
  sidecar: Pick<DailySidecar, "dailyTodos" | "todoProjectionLedger">,
  flashnoteHeading: string,
  process: (transform: (content: string) => string) => Promise<void>,
  read: () => Promise<string>,
  markProjected: (ids: string[]) => Promise<void>,
  adapter: object
): Promise<string[]> {
  if (!adapter) throw new Error('Closeout storage scope is required before writing');
  if (legacyDailyTodoFenceEnabled(adapter)) return [];
  let projection: TodoFlashnoteProjection = { content: "", projectedIds: [], lines: [] };
  await process((content) => {
    if (legacyDailyTodoFenceEnabled(adapter)) return content;
    projection = projectCompletedDailyTodosToFlashnotes(content, sidecar, flashnoteHeading);
    return projection.content;
  });
  if (!projection.projectedIds.length) return [];
  const saved = await read();
  const section = findHeadingSection(saved, flashnoteHeading);
  const body = section ? saved.split(/\r?\n/).slice(section.startLine + 1, section.endLine) : [];
  if (projection.lines.some((line) => !body.includes(line))) throw new Error("Todo 完成事实写入浮记后校验失败。");
  await markProjected(projection.projectedIds);
  return projection.projectedIds;
}

export function todoProjectionLine(todo: Pick<DailyTodo, "title" | "completedAt">): string {
  const time = completionTime(todo.completedAt);
  return `- ${time ? `${time} ` : ""}完成 · ${todo.title.trim()}`;
}

function completionTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value;
  const minute = parts.find((part) => part.type === "minute")?.value;
  return hour && minute ? `${hour}:${minute}` : "";
}
