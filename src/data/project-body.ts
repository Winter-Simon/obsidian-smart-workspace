import { parseSemanticHeading } from "../utils/markdown";

/**
 * 正卷正文编辑边界（纯数据函数，无 Obsidian/插件依赖，可被 Node 测试直接导入）：
 *
 *   frontmatter（保留）
 *   ──────────────────
 *   正文           ← 编辑器只控制这里
 *   ──────────────────
 *   语义标题“项目日志”（保留）
 *   项目日志        （保留）
 *
 * 正文保存必须用 vault.process 重读当前内容后再替换，禁止用打开案卷时的
 * 旧 data.source 整文件覆盖（否则会覆盖案签 frontmatter、今日执行刚写的日志、
 * 以及 Number Headings 的编号修改）。
 */

/** 从完整文件内容中切出可编辑的正文部分（不含 frontmatter 与项目日志区）。 */
export function extractEditableProjectBody(content: string): string {
  const lines = content.split(/\r?\n/);
  const bodyStart = findBodyStart(lines);
  const logSection = findProjectLogSection(lines);
  const end = logSection ? logSection.startLine : lines.length;
  return lines.slice(bodyStart, end).join("\n");
}

/**
 * 提取 Project Object Detail 的自由笔记正文。
 * 结构化区块由任务/指标/历史专用 presentation 负责，不能在笔记区复读。
 */
export function extractProjectNotes(content: string): string {
  const lines = extractEditableProjectBody(content).split(/\r?\n/);
  const machine = new Set(["项目任务", "结项清单", "指标记录", "度量记录", "执行记录", "历史记录", "周期执行记录"]);
  const output: string[] = [];
  let excludedLevel = 0;
  for (const line of lines) {
    const heading = parseSemanticHeading(line);
    if (heading) {
      if (excludedLevel && heading.level <= excludedLevel) excludedLevel = 0;
      if (heading.level === 1 && heading.subject === "项目正文") continue;
      if (machine.has(heading.subject)) {
        excludedLevel = heading.level;
        continue;
      }
      if (!excludedLevel) output.push(line);
      continue;
    }
    if (!excludedLevel) output.push(line);
  }
  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 将新正文放回完整内容：保留 frontmatter、项目日志及其下方所有行。 */
export function replaceEditableProjectBody(currentContent: string, newBody: string): string {
  const lines = currentContent.split(/\r?\n/);
  const bodyStart = findBodyStart(lines);
  const logSection = findProjectLogSection(lines);

  const head = lines.slice(0, bodyStart).join("\n"); // frontmatter（可能为空）
  const body = newBody;
  const tail = logSection ? lines.slice(logSection.startLine).join("\n") : ""; // 项目日志及其后

  const parts = [head, body, tail].filter((part) => part.length > 0);
  return parts.join("\n\n");
}

/** 找到正文第一行（跳过 frontmatter）。 */
function findBodyStart(lines: string[]): number {
  if (lines[0] !== "---") return 0;
  for (let index = 1; index < lines.length; index++) {
    if (lines[index] === "---") return index + 1;
  }
  return lines.length;
}

interface LineRange {
  startLine: number;
}

/** 语义定位“项目日志”H1（含自动编号）。 */
function findProjectLogSection(lines: string[]): LineRange | null {
  for (let index = 0; index < lines.length; index++) {
    const heading = parseSemanticHeading(lines[index]);
    if (heading && heading.level === 1 && heading.subject === "项目日志") return { startLine: index };
  }
  return null;
}

/**
 * 将正文按 Markdown 块切分（空行分隔；连续列表行合并为一个块），供 block-level 编辑。
 */
export function splitProjectBodyBlocks(body: string): string[] {
  const lines = body.split(/\r?\n/);
  const blocks: string[] = [];
  let current: string[] = [];

  const flush = () => {
    const block = current.join("\n").trim();
    if (block) blocks.push(block);
    current = [];
  };

  const isListContinuation = (line: string): boolean => /^\s*(-\s+|\d+[.)]\s+|\*+\s+)/.test(line);
  const isHeading = (line: string): boolean => /^#{1,6}\s/.test(line);

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      flush();
      continue;
    }
    if (current.length > 0 && isListContinuation(trimmed)) {
      current.push(line);
      continue;
    }
    if (current.length > 0 && !isListContinuation(trimmed) && !isHeading(trimmed)) {
      // 新段落：若当前块是列表块则先 flush，否则追加
      if (isListContinuation(current[current.length - 1])) flush();
      current.push(line);
      continue;
    }
    if (current.length > 0 && isHeading(trimmed)) {
      flush();
    }
    current.push(line);
  }
  flush();
  return blocks;
}
