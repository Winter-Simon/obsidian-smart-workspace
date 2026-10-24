import { appendUnderHeading, findHeadingSection } from "../utils/markdown";
import { setTodoImportantMarker } from "./todo-edit";

interface TodoBlock {
  id: string;
  important: boolean;
  lines: string[];
}

export type TodoMoveDirection = "up" | "down";
export type TodoPlacement = "before" | "after";

export function reorderTopLevelTodo(content: string, heading: string, stableId: string, direction: TodoMoveDirection): string {
  return rewriteTopLevelBlocks(content, heading, (blocks) => {
    const index = blocks.findIndex((block) => block.id === stableId);
    if (index < 0) return blocks;
    const siblings = blocks.filter((block) => block.important === blocks[index].important);
    const siblingIndex = siblings.findIndex((block) => block.id === stableId);
    const target = siblings[siblingIndex + (direction === "up" ? -1 : 1)];
    if (!target) return blocks;
    const next = [...blocks];
    const [item] = next.splice(index, 1);
    const targetIndex = next.findIndex((block) => block.id === target.id);
    next.splice(direction === "up" ? targetIndex : targetIndex + 1, 0, item);
    return next;
  });
}

export function setTodoImportantAndReposition(content: string, heading: string, stableId: string, important: boolean): string {
  return rewriteTopLevelBlocks(content, heading, (blocks) => {
    const index = blocks.findIndex((block) => block.id === stableId);
    if (index < 0) return blocks;
    const next = [...blocks];
    const [item] = next.splice(index, 1);
    item.lines[0] = setTodoImportantMarker(item.lines[0], important);
    item.important = important;
    if (important) {
      const lastImportant = next.reduce((found, block, blockIndex) => block.important ? blockIndex : found, -1);
      next.splice(lastImportant + 1, 0, item);
    } else {
      const firstOrdinary = next.findIndex((block) => !block.important);
      next.splice(firstOrdinary < 0 ? next.length : firstOrdinary, 0, item);
    }
    return next;
  });
}

export function placeTopLevelTodo(
  content: string,
  heading: string,
  movingStableId: string,
  targetStableId: string,
  placement: TodoPlacement
): string {
  if (!movingStableId || !targetStableId || movingStableId === targetStableId) return content;
  return rewriteTopLevelBlocks(content, heading, (blocks) => {
    const sourceIndex = blocks.findIndex((block) => block.id === movingStableId);
    const targetIndex = blocks.findIndex((block) => block.id === targetStableId);
    if (sourceIndex < 0 || targetIndex < 0) return blocks;
    if (blocks[sourceIndex].important !== blocks[targetIndex].important) return blocks;
    const next = [...blocks];
    const [item] = next.splice(sourceIndex, 1);
    const adjustedTarget = next.findIndex((block) => block.id === targetStableId);
    const insertAt = placement === "before" ? adjustedTarget : adjustedTarget + 1;
    next.splice(Math.max(0, insertAt), 0, item);
    return next;
  });
}

/** Insert a user-created top-level task at the head of its effective importance group. */
export function insertUserCreatedTopLevelTodo(content: string, heading: string, block: string, important = false): string {
  const section = findHeadingSection(content, heading);
  if (!section) return appendUnderHeading(content, heading, block);
  const lines = content.split(/\r?\n/);
  const starts = lines
    .map((line, index) => index > section.startLine && index < section.endLine && /^-\s+\[[ xX]\]\s+/.test(line) ? index : -1)
    .filter((index) => index >= 0);
  let insertion = section.startLine + 1;
  if (important) {
    const lastImportant = starts.filter((index) => /<!--\s*sws-important\s*-->/.test(lines[index])).at(-1);
    insertion = lastImportant === undefined ? (starts[0] ?? insertion) : nextTopLevelStart(starts, lastImportant, section.endLine);
  } else {
    const firstOrdinary = starts.find((index) => !/<!--\s*sws-important\s*-->/.test(lines[index]));
    if (firstOrdinary !== undefined) insertion = firstOrdinary;
    else {
      const lastImportant = starts.at(-1);
      insertion = lastImportant === undefined ? insertion : nextTopLevelStart(starts, lastImportant, section.endLine);
    }
  }
  lines.splice(insertion, 0, ...block.split(/\r?\n/));
  return lines.join("\n");
}

function nextTopLevelStart(starts: number[], start: number, sectionEnd: number): number {
  return starts.find((candidate) => candidate > start) ?? sectionEnd;
}

export function reorderSiblingSubTodo(content: string, line: number, direction: TodoMoveDirection): string {
  const lines = content.split(/\r?\n/);
  const block = childBlockAt(lines, line);
  if (!block) return content;
  const siblings = siblingChildBlocks(lines, block);
  const index = siblings.findIndex((item) => item.start === block.start);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= siblings.length) return content;
  const moving = lines.slice(block.start, block.end);
  const targetBlock = siblings[target];
  lines.splice(block.start, block.end - block.start);
  const insertion = direction === "up" ? targetBlock.start : targetBlock.end - (block.end - block.start);
  lines.splice(insertion, 0, ...moving);
  return lines.join("\n");
}

function rewriteTopLevelBlocks(content: string, heading: string, rewrite: (blocks: TodoBlock[]) => TodoBlock[]): string {
  const section = findHeadingSection(content, heading);
  if (!section) return content;
  const lines = content.split(/\r?\n/);
  const before = lines.slice(0, section.startLine + 1);
  const body = lines.slice(section.startLine + 1, section.endLine);
  const after = lines.slice(section.endLine);
  const blocks = parseTopLevelBlocks(body);
  if (!blocks.length) return content;
  return [...before, ...rewrite(blocks).flatMap((block) => block.lines), ...after].join("\n");
}

function parseTopLevelBlocks(lines: string[]): TodoBlock[] {
  const starts = lines
    .map((line, index) => (/^-\s+\[[ xX]\]\s+/.test(line) ? index : -1))
    .filter((index) => index >= 0);
  return starts.map((start, order) => {
    const end = starts[order + 1] ?? lines.length;
    const blockLines = lines.slice(start, end);
    return {
      id: /<!--\s*sws-todo:([A-Za-z0-9-]+)\s*-->/.exec(blockLines[0])?.[1] ?? "",
      important: /<!--\s*sws-important\s*-->/.test(blockLines[0]),
      lines: blockLines
    };
  }).filter((block) => block.id);
}

function childBlockAt(lines: string[], line: number): { start: number; end: number; indent: number; parentStart: number } | null {
  const indent = taskIndent(lines[line]);
  if (indent <= 0) return null;
  const parentStart = findParent(lines, line, indent);
  if (parentStart < 0) return null;
  return { start: line, end: findBlockEnd(lines, line, indent), indent, parentStart };
}

function siblingChildBlocks(lines: string[], block: { indent: number; parentStart: number }): Array<{ start: number; end: number }> {
  const parentIndent = taskIndent(lines[block.parentStart]);
  const parentEnd = findBlockEnd(lines, block.parentStart, parentIndent);
  const result: Array<{ start: number; end: number }> = [];
  for (let index = block.parentStart + 1; index < parentEnd; index++) {
    if (taskIndent(lines[index]) === block.indent) result.push({ start: index, end: findBlockEnd(lines, index, block.indent) });
  }
  return result;
}

function findBlockEnd(lines: string[], start: number, indent: number): number {
  for (let index = start + 1; index < lines.length; index++) {
    const nextIndent = taskIndent(lines[index]);
    if (nextIndent >= 0 && nextIndent <= indent) return index;
    if (/^#{1,6}\s+/.test(lines[index])) return index;
  }
  return lines.length;
}

function findParent(lines: string[], line: number, indent: number): number {
  for (let index = line - 1; index >= 0; index--) {
    const nextIndent = taskIndent(lines[index]);
    if (nextIndent >= 0 && nextIndent < indent) return index;
    if (/^#{1,6}\s+/.test(lines[index])) return -1;
  }
  return -1;
}

function taskIndent(line: string): number {
  const match = /^(\s*)-\s+\[[ xX]\]\s+/.exec(line);
  return match ? match[1].replace(/\t/g, "    ").length : -1;
}
