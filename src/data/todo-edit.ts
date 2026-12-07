import type { SubTodoDetailsValue, TodoChildDraft, TodoDetailsValue } from "./todo-types";
import { parseTodoLine, serializeTodoLine } from "./todo-line";

export function replaceTodoLineText(line: string, newText: string): string {
  const model = parseTodoLine(line);
  if (!model) return line;
  model.text = newText.trim();
  return serializeTodoLine(model);
}

export function updateTodoText(content: string, line: number, newText: string, stableId?: string): string {
  const lines = content.split(/\r?\n/);
  if (line >= 0 && line < lines.length) {
    lines[line] = replaceTodoLineText(lines[line], newText);
    if (stableId) lines[line] = addTodoStableMarker(lines[line], stableId);
  }
  return lines.join("\n");
}

export function addTodoStableMarker(line: string, stableId: string): string {
  const model = parseTodoLine(line);
  if (!model) return line;
  model.stableId ||= stableId;
  return serializeTodoLine(model);
}

export function setTodoImportantMarker(line: string, important: boolean): string {
  const model = parseTodoLine(line);
  if (!model) return line;
  model.important = important;
  return serializeTodoLine(model);
}

export function deleteTodoLine(content: string, line: number): string {
  const lines = content.split(/\r?\n/);
  if (line >= 0 && line < lines.length) lines.splice(line, 1);
  return lines.join("\n");
}

export function deleteTodoBlock(content: string, startLine: number, endLine: number): string {
  const lines = content.split(/\r?\n/);
  if (startLine < 0 || startLine >= lines.length) return content;
  lines.splice(startLine, Math.max(1, endLine - startLine));
  return lines.join("\n");
}

export function appendSubTodoAt(content: string, insertionLine: number, value: string | SubTodoDetailsValue, stableId = ""): string {
  const lines = content.split(/\r?\n/);
  const safeLine = Math.max(0, Math.min(lines.length, insertionLine));
  const details = typeof value === "string" ? { title: value, quantity: null } : value;
  lines.splice(safeLine, 0, serializeTodoLine({
    indent: "    ",
    completed: false,
    text: details.title.trim(),
    quantity: details.quantity ? { ...details.quantity, current: 0 } : null,
    stableId,
    dailyTaskId: "",
    linkedProjectId: "",
    estimatedMinutes: null,
    important: false,
    finance: null,
    userComments: [],
    otherSwsMetadata: [],
    financeMetadata: []
  }));
  return lines.join("\n");
}

export function replaceTodoLineDetails(line: string, value: SubTodoDetailsValue, stableId = ""): string {
  const model = parseTodoLine(line);
  if (!model) return line;
  model.text = value.title.trim();
  model.quantity = value.quantity ? { ...value.quantity } : null;
  if (value.quantity) model.completed = value.quantity.total > 0 && value.quantity.current >= value.quantity.total;
  model.stableId ||= stableId;
  return serializeTodoLine(model);
}

export function replaceTodoBlockDetails(content: string, startLine: number, value: TodoDetailsValue, stableId = "", createStableId: () => string = defaultDraftId): string {
  const lines = content.split(/\r?\n/);
  const model = parseTodoLine(lines[startLine] ?? "");
  if (!model) return content;
  model.text = value.title.trim();
  model.quantity = value.quantity ? { ...value.quantity } : null;
  if (value.quantity) model.completed = value.quantity.total > 0 && value.quantity.current >= value.quantity.total;
  model.important = value.important;
  model.linkedProjectId = value.linkedProjectId?.trim() ?? "";
  model.estimatedMinutes = value.estimatedMinutes && value.estimatedMinutes > 0 ? Math.trunc(value.estimatedMinutes) : null;
  model.stableId ||= stableId;
  lines[startLine] = serializeTodoLine(model);

  const descriptionLine = findMetaLine(lines, startLine, "任务描述");
  const description = value.description.trim().replace(/\r?\n/g, " ");
  if (descriptionLine !== null) {
    if (description) lines[descriptionLine] = `    <small>任务描述：${escapeHtml(description)}</small>`;
    else lines.splice(descriptionLine, 1);
  } else if (description) {
    lines.splice(startLine + 1, 0, `    <small>任务描述：${escapeHtml(description)}</small>`);
  }

  const reminderLine = findMetaLine(lines, startLine, "提醒时间");
  if (reminderLine !== null) {
    if (value.reminderAt) lines[reminderLine] = `    - 提醒时间：${value.reminderAt}`;
    else lines.splice(reminderLine, 1);
  } else if (value.reminderAt) {
    lines.splice(findBlockEnd(lines, startLine), 0, `    - 提醒时间：${value.reminderAt}`);
  }
  if (value.children) replaceTodoChildren(lines, startLine, value.children, createStableId);
  return lines.join("\n");
}

function replaceTodoChildren(lines: string[], startLine: number, children: readonly TodoChildDraft[], createStableId: () => string): void {
  const end = findBlockEnd(lines, startLine);
  const taskLines: number[] = [];
  const existing = new Map<string, ReturnType<typeof parseTodoLine>>();
  for (let index = startLine + 1; index < end; index++) {
    if (!/^\s+-\s+\[[ xX]\]\s+/.test(lines[index])) continue;
    taskLines.push(index);
    const parsed = parseTodoLine(lines[index]);
    if (parsed?.stableId) existing.set(parsed.stableId, parsed);
  }
  const insertion = taskLines[0] ?? (() => {
    const reminder = findMetaLine(lines, startLine, "提醒时间");
    return reminder ?? findBlockEnd(lines, startLine);
  })();
  for (let index = taskLines.length - 1; index >= 0; index--) lines.splice(taskLines[index]!, 1);
  const serialized = children.map((child) => {
    const stableId = child.stableId || createStableId();
    const model = (child.stableId ? existing.get(child.stableId) : undefined) ?? {
      indent: "    ", completed: child.completed, text: child.title, quantity: null,
      stableId, dailyTaskId: "", important: false, finance: null,
      linkedProjectId: "", estimatedMinutes: null,
      userComments: [], otherSwsMetadata: [], financeMetadata: []
    };
    model.indent = "    ".repeat(Math.max(1, Math.trunc(child.depth || 1)));
    model.text = child.title.trim();
    model.quantity = child.quantity ? { ...child.quantity } : null;
    // Existing completion truth is never inferred from an incidental text edit.
    model.completed = child.completed;
    model.stableId ||= stableId;
    return serializeTodoLine(model);
  });
  lines.splice(insertion, 0, ...serialized);
}

function defaultDraftId(): string {
  return `todo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function findBlockEnd(lines: string[], startLine: number): number {
  for (let index = startLine + 1; index < lines.length; index++) {
    if (/^-\s+\[[ xX]\]\s+/.test(lines[index]) || /^#{1,6}\s+/.test(lines[index])) return index;
  }
  return lines.length;
}

function findMetaLine(lines: string[], startLine: number, field: string): number | null {
  const end = findBlockEnd(lines, startLine);
  const pattern = new RegExp(`^\\s+(?:-\\s+)?(?:<small>)?${field}：`);
  for (let index = startLine + 1; index < end; index++) if (pattern.test(lines[index])) return index;
  return null;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
