export interface SectionRange {
  startLine: number;
  endLine: number;
}

/**
 * Number Headings 只影响读取时的语义比较，不改变用户原始 Markdown。
 * 顺序很重要：明确的层级/标点信号优先；无标点 Arabic 只接受 1–3 位 ordinal，
 * 因而不会把 `2026 项目总结` 当成编号，也不会误伤 `3D打印` / `70kg目标`。
 */
const HEADING_ARABIC_PUNCTUATED = /^\d+(?:\.\d+)*(?:[.、])(?!\d)\s*/;
const HEADING_ARABIC_HIERARCHY_SPACED = /^\d+(?:\.\d+)+\s+/;
const HEADING_ARABIC_SPACED = /^\d{1,3}\s+/;
const HEADING_ARABIC_CJK_ATTACHED = /^\d{1,3}(?=[一-鿿])/;
const HEADING_CHINESE_PARENTHESIZED = /^(?:（[一二三四五六七八九十百千万零〇两]+）|\([一二三四五六七八九十百千万零〇两]+\))\s*/;
const HEADING_CHINESE_ORDINAL = /^[一二三四五六七八九十百千万零〇两]+、\s*/;
const HEADING_CIRCLED = /^(?:[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]|㊀|㊁|㊂|㊃|㊄|㊅|㊆|㊇|㊈|㊉)\s*/;

export interface SemanticHeading {
  level: number;
  subject: string;
}

/**
 * 解析一行标题：返回层级与去除自动编号后的主体。
 * Number Headings 可能随时改写标题编号，业务识别不得依赖标题数字。
 * 非标题返回 null。
 */
export function parseSemanticHeading(line: string): SemanticHeading | null {
  const trimmed = line.trim();
  const match = /^(#{1,6})(?:[ \t]*)(.*)$/.exec(trimmed);
  if (!match || !match[1]) return null;
  const rawSubject = match[2].trim();
  if (!rawSubject) return null;
  return { level: match[1].length, subject: normalizeHeadingSubject(rawSubject) };
}

/** 去除标题主体前的自动编号（`3 项目日志` → `项目日志`），不修改原文。 */
export function normalizeHeadingSubject(title: string): string {
  let normalized = title.trim();
  const prefixes = [
    HEADING_CHINESE_PARENTHESIZED,
    HEADING_CIRCLED,
    HEADING_CHINESE_ORDINAL,
    HEADING_ARABIC_PUNCTUATED,
    HEADING_ARABIC_HIERARCHY_SPACED,
    HEADING_ARABIC_SPACED,
    HEADING_ARABIC_CJK_ATTACHED
  ];
  for (const prefix of prefixes) {
    const next = normalized.replace(prefix, "");
    if (next !== normalized) return next.trim();
  }
  return normalized;
}

/** 按主体（可选限定层级）比较标题。 */
export function headingSubjectEquals(line: string, expected: string, expectedLevel?: number): boolean {
  const heading = parseSemanticHeading(line);
  if (!heading) return false;
  if (expectedLevel !== undefined && heading.level !== expectedLevel) return false;
  return heading.subject === normalizeHeadingSubject(expected);
}

/** 找出第一个标题层级为 level、主体为 subject 的标题行；不存在时按语义（可带编号）与预期一致也接受。 */
function headingText(heading: string): string {
  return heading.replace(/^#+\s*/, "").trim();
}

function lineLevel(line: string): number {
  return parseSemanticHeading(line)?.level ?? 0;
}

export function findHeadingSection(content: string, heading: string): SectionRange | null {
  const expected = headingText(heading);
  const lines = content.split(/\r?\n/);
  let startLine = -1;
  let level = 0;

  for (let index = 0; index < lines.length; index++) {
    const currentLevel = lineLevel(lines[index]);
    if (currentLevel > 0 && headingSubjectEquals(lines[index], expected)) {
      startLine = index;
      level = currentLevel;
      break;
    }
  }

  if (startLine < 0) return null;

  let endLine = lines.length;
  for (let index = startLine + 1; index < lines.length; index++) {
    const currentLevel = lineLevel(lines[index]);
    if (currentLevel > 0 && currentLevel <= level) {
      endLine = index;
      break;
    }
  }

  return { startLine, endLine };
}

export function appendUnderHeading(content: string, heading: string, addition: string): string {
  const normalizedAddition = addition.endsWith("\n") ? addition : `${addition}\n`;
  const lines = content.split(/\r?\n/);
  const section = findHeadingSection(content, heading);

  if (!section) {
    const needsLeadingBreak = content.trim().length > 0 && !content.endsWith("\n");
    return `${content}${needsLeadingBreak ? "\n" : ""}${heading}\n${normalizedAddition}`;
  }

  const insertAt = section.endLine;
  lines.splice(insertAt, 0, normalizedAddition.trimEnd());
  return lines.join("\n");
}

export function extractSectionLines(content: string, headings: string[]): string[] {
  for (const heading of headings) {
    const section = findHeadingSection(content, heading);
    if (!section) continue;
    const lines = content.split(/\r?\n/);
    return lines.slice(section.startLine + 1, section.endLine);
  }
  return [];
}

export function countMeaningfulLines(lines: string[]): number {
  return lines.filter((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !/^#+\s+/.test(trimmed);
  }).length;
}

export interface ParsedTask {
  line: number;
  text: string;
  completed: boolean;
}

export function parseTasks(content: string, sectionHeading?: string): ParsedTask[] {
  const lines = content.split(/\r?\n/);
  const section = sectionHeading ? findHeadingSection(content, sectionHeading) : null;
  const start = section ? section.startLine + 1 : 0;
  const end = section ? section.endLine : lines.length;
  const tasks: ParsedTask[] = [];

  for (let index = start; index < end; index++) {
    const match = /^(\s*)-\s+\[([ xX])\]\s*(.*)$/.exec(lines[index]);
    if (!match) continue;
    const text = match[3].trim();
    if (!text) continue;
    tasks.push({
      line: index,
      text,
      completed: match[2].toLowerCase() === "x"
    });
  }

  return tasks;
}

export function setTaskCompletion(content: string, lineNumber: number, completed: boolean): string {
  const lines = content.split(/\r?\n/);
  if (!lines[lineNumber]) return content;
  lines[lineNumber] = lines[lineNumber].replace(/-\s+\[[ xX]\]/, `- [${completed ? "x" : " "}]`);
  return lines.join("\n");
}

export function deleteLine(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  if (lineNumber < 0 || lineNumber >= lines.length) return content;
  lines.splice(lineNumber, 1);
  return lines.join("\n");
}
