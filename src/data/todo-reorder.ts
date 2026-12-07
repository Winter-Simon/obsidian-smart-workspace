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
    const target = blocks[index + (direction === "up" ? -1 : 1)];
    if (!target?.id) return blocks; // Untagged legacy rows are not movable anchors.
    const next = [...blocks];
    const [item] = next.splice(index, 1);
    const targetIndex = next.findIndex((block) => block.id === target.id);
    next.splice(direction === "up" ? targetIndex : targetIndex + 1, 0, item);
    return next;
  });
}

/** Historical API name retained for callers; importance only updates its marker. */
export function setTodoImportantAndReposition(content: string, heading: string, stableId: string, important: boolean): string {
  const section = findHeadingSection(content, heading);
  if (!section || !stableId) return content;
  const lines = content.split(/\r?\n/);
  const matches: number[] = [];
  for (let i = section.startLine + 1; i < section.endLine; i++) {
    if (!/^-\s+\[[ xX]\]\s+/.test(lines[i])) continue;
    const id = /<!--\s*sws-todo:([A-Za-z0-9-]+)\s*-->/.exec(lines[i])?.[1];
    if (id === stableId) matches.push(i);
  }
  if (matches.length > 1) throw new Error("Duplicate Todo stable ID; importance change refused");
  if (matches.length === 0) return content;
  const index = matches[0];
  lines[index] = setTodoImportantMarker(lines[index], important);
  return lines.join("\n");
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
    const next = [...blocks];
    const [item] = next.splice(sourceIndex, 1);
    const adjustedTarget = next.findIndex((block) => block.id === targetStableId);
    const insertAt = placement === "before" ? adjustedTarget : adjustedTarget + 1;
    next.splice(Math.max(0, insertAt), 0, item);
    return next;
  });
}

/** New tasks appear first, regardless of importance; the flag never reorders existing tasks. */
export function insertUserCreatedTopLevelTodo(content: string, heading: string, block: string, _important = false): string {
  const section = findHeadingSection(content, heading);
  if (!section) return appendUnderHeading(content, heading, block);
  const lines = content.split(/\r?\n/);
  const firstTask = lines.findIndex((line, index) =>
    index > section.startLine && index < section.endLine && /^-\s+\[[ xX]\]\s+/.test(line));
  lines.splice(firstTask < 0 ? section.startLine + 1 : firstTask, 0, ...block.split(/\r?\n/));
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
  const firstTaskIndex = body.findIndex(line => /^-\s+\[[ xX]\]\s+/.test(line));
  if (firstTaskIndex < 0) return content;
  const prefix = body.slice(0, firstTaskIndex); // Preserve notes before the first task.
  const blocks = parseTopLevelBlocks(body.slice(firstTaskIndex));
  const seen = new Set<string>();
  for (const block of blocks) {
    if (!block.id) continue; // Preserve legacy untagged rows verbatim.
    if (seen.has(block.id)) throw new Error("Duplicate Todo stable ID; reorder refused");
    seen.add(block.id);
  }
  return [...before, ...prefix, ...rewrite(blocks).flatMap((block) => block.lines), ...after].join("\n");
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
  });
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
