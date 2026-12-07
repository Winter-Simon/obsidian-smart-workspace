import { findHeadingSection } from "../utils/markdown";
import type { TodoQuantity, TodaySubTodo, TodayTodo, TodoLocator } from "./todo-types";
import { parseTodoLine, parseTodoVisibleText, serializeTodoLine } from "./todo-line";

/**
 * 今日待办的纯解析与定位逻辑。
 * file 只用于携带路径信息，解析逻辑不调用 Obsidian API；测试可传入带
 * { path, basename } 的轻量对象（结构兼容 TFile 的这些字段）。
 */

export function parseTodayTodosCore<F extends { path: string; basename: string }>(content: string, heading: string, file: F): TodayTodo[] {
  const lines = content.split(/\r?\n/);
  const section = findHeadingSection(content, heading);
  const start = section ? section.startLine + 1 : 0;
  const end = section ? section.endLine : lines.length;
  const todos: TodayTodo[] = [];
  const topTaskRegex = /^(\s*)-\s+\[([ xX])\]\s*(.*)$/;

  for (let index = start; index < end; index++) {
    const match = topTaskRegex.exec(lines[index]);
    if (!match || match[1].length > 0) continue;

    const children: TodaySubTodo[] = [];
    let description = "";
    let reminderAt = "";
    let reminderLine: number | null = null;
    let sourcePath = "";
    let scheduleDate = "";
    let draftPath = "";
    let draftInvestigationId = "";
    let hasLegacyDraftInvestigation = false;
    let cursor = index + 1;

    while (cursor < end) {
      const next = lines[cursor];
      const nextTask = topTaskRegex.exec(next);
      if (nextTask && nextTask[1].length === 0) break;

      const descriptionMatch = /^\s+(?:-\s+)?(?:<small>)?任务描述：\s*(.*?)(?:<\/small>)?\s*$/.exec(next);
      if (descriptionMatch) description = decodeTodoDescription(descriptionMatch[1].trim());

      const reminderMatch = /^\s+(?:-\s+)?提醒时间：\s*(.*)$/.exec(next);
      if (reminderMatch) {
        reminderAt = reminderMatch[1].trim();
        reminderLine = cursor;
      }

      const sourceMatch = /^\s+(?:-\s+)?任务来源：\s*\[\[([^|\]]+)/.exec(next);
      if (sourceMatch) {
        sourcePath = sourceMatch[1].trim();
        draftPath = sourcePath;
      }
      const investigationMatch = /^\s+(?:-\s+)?草案调查ID：\s*(\S+)/.exec(next);
      if (investigationMatch) {
        draftInvestigationId = investigationMatch[1].trim();
        hasLegacyDraftInvestigation = true;
      }
      const scheduleMatch = /^\s+(?:-\s+)?调度日期：\s*(\d{4}-\d{2}-\d{2})/.exec(next);
      if (scheduleMatch) scheduleDate = scheduleMatch[1];

      if (nextTask && nextTask[1].length > 0) {
        const childLine = parseTodoLine(next);
        if (!childLine) {
          cursor++;
          continue;
        }
        children.push({
          line: cursor,
          parentLine: index,
          depth: Math.max(1, Math.ceil(nextTask[1].replace(/\t/g, "    ").length / 4)),
          stableId: childLine.stableId,
          text: childLine.text,
          completed: childLine.completed,
          quantity: childLine.quantity
        });
      }

      cursor++;
    }

    const parsed = parseTodoLine(lines[index]);
    if (!parsed) continue;
    const important = parsed.important;
    const dailyTaskId = parsed.dailyTaskId;
    if (hasLegacyDraftInvestigation) {
      sourcePath = "";
      draftPath = "";
      draftInvestigationId = "";
    }
    const source = sourcePath ? "project" : dailyTaskId ? "daily-template" : "ordinary";
    todos.push({
      file: file as unknown as TodayTodo["file"],
      important,
      line: index,
      text: parsed.text,
      completed: parsed.completed,
      quantity: parsed.quantity,
      description,
      reminderAt,
      reminderLine,
      children,
      endLine: cursor,
      sourcePath,
      scheduleDate,
      draftPath,
      draftInvestigationId,
      dailyTaskId,
      linkedProjectId: parsed.linkedProjectId,
      estimatedMinutes: parsed.estimatedMinutes,
      source,
      finance: parsed.finance,
      progressChildren: buildSubTodoTree(children)
    });
    todos[todos.length - 1].stableId = parsed.stableId;
  }

  return todos;
}

/**
 * Give legacy task lines a deterministic stable ID without changing visible
 * text. Older generated diaries only marked tasks after a user edited them,
 * so untouched zero-progress siblings must still enter the denominator.
 */
export function ensureTodayTodoStableIds<F extends { path: string }>(
  content: string,
  heading: string,
  file: F
): { content: string; changed: boolean } {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const section = findHeadingSection(content, heading);
  const start = section ? section.startLine + 1 : 0;
  const end = section ? section.endLine : lines.length;
  const used = new Set<string>();
  const taskRegex = /^(\s*)-\s+\[([ xX])\]\s*(.*)$/;

  for (let index = start; index < end; index++) {
    const parsed = parseTodoLine(lines[index]);
    if (parsed?.stableId) used.add(parsed.stableId);
  }

  const siblingCounts = new Map<string, number>();
  const stack: Array<{ indent: number; id: string }> = [];
  let changed = false;
  for (let index = start; index < end; index++) {
    const match = taskRegex.exec(lines[index]);
    if (!match) continue;
    const parsed = parseTodoLine(lines[index]);
    if (!parsed) continue;
    const indent = match[1].replace(/\t/g, "    ").length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parentId = stack[stack.length - 1]?.id ?? "root";
    const textKey = parsed.text || match[3].trim();
    const countKey = `${parentId}|${textKey}`;
    const occurrence = siblingCounts.get(countKey) ?? 0;
    siblingCounts.set(countKey, occurrence + 1);
    const id = parsed.stableId || uniqueLegacyTodoId(file.path, parentId, textKey, occurrence, used);
    if (!parsed.stableId) {
      parsed.stableId = id;
      lines[index] = serializeTodoLine(parsed);
      changed = true;
    }
    used.add(id);
    stack.push({ indent, id });
  }

  return { content: changed ? lines.join(newline) : content, changed };
}

function buildSubTodoTree(flat: TodaySubTodo[]): TodaySubTodo[] {
  const roots: TodaySubTodo[] = [];
  const stack: Array<{ depth: number; node: TodaySubTodo }> = [];
  flat.forEach((child) => {
    child.children = [];
    while (stack.length && stack[stack.length - 1].depth >= child.depth) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    if (parent) parent.children!.push(child);
    else roots.push(child);
    stack.push({ depth: child.depth, node: child });
  });
  return roots;
}

function uniqueLegacyTodoId(filePath: string, parentId: string, text: string, occurrence: number, used: Set<string>): string {
  const base = `legacy-${stableHash(`${filePath}|${parentId}|${text}|${occurrence}`)}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) candidate = `${base}-${suffix++}`;
  return candidate;
}

function stableHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase();
}

/**
 * 在最新解析结果中按 locator 定位真正的任务行。
 * 行号只是 hint：文件变化后旧 line 可能已指向任务描述或其他行，必须按任务身份重找。
 */
export function locateTodoTask(todos: TodayTodo[], locator: TodoLocator): TodayTodo | TodaySubTodo | null {
  if (locator.filePath && todos.some((todo) => todo.file.path !== locator.filePath)) return null;
  const stableId = locator.id?.trim();
  if (stableId) {
    for (const todo of todos) {
      if (todo.stableId === stableId) return todo;
      for (const child of todo.children) {
        if (child.stableId === stableId) return child;
      }
    }
  }
  const matchTask = (task: { text: string; line: number; depth?: number }, owner: TodayTodo) => {
    if (task.text !== locator.taskText) return false;
    if (locator.depth !== undefined && (task.depth ?? 0) !== locator.depth) return false;
    if (locator.parentText !== undefined && owner.text !== locator.parentText) return false;
    return true;
  };
  const candidates: Array<TodayTodo | TodaySubTodo> = [];
  for (const todo of todos) {
    if (matchTask(todo, todo)) candidates.push(todo);
    for (const child of todo.children) {
      if (matchTask(child, todo)) candidates.push(child);
    }
  }
  if (candidates.length <= 1) return candidates[0] ?? null;
  if (locator.lineHint !== undefined) {
    const nearest = candidates.reduce((best, candidate) => Math.abs(candidate.line - locator.lineHint!) < Math.abs(best.line - locator.lineHint!) ? candidate : best);
    const distance = Math.abs(nearest.line - locator.lineHint);
    const tied = candidates.filter((candidate) => Math.abs(candidate.line - locator.lineHint!) === distance);
    if (tied.length === 1) return nearest;
  }
  return null;
}

export function todoLocator(todo: TodayTodo, parentText?: string): TodoLocator {
  return { id: todo.stableId, filePath: todo.file.path, taskText: todo.text, depth: 0, parentText, lineHint: todo.line };
}

export function splitTaskQuantity(text: string): { text: string; quantity: TodoQuantity | null } {
  return parseTodoVisibleText(text);
}

function decodeTodoDescription(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
