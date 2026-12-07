import { parseProjectTodoMarkdown, stripLegacyTodoMetadata, type ProjectTodoItem } from "./project-progress";

/** All operations work on the latest Markdown content, refusing a stale row reference. */
const actionHeading = "## 日常待办";

function safeTitle(value: string): string {
  const title = value.trim();
  if (!title || /[\r\n]/.test(title) || /^[-*+]\s*\[[ xX]\]/.test(title)) throw new Error("请输入单行待办名称。");
  return title;
}

function sourceLines(content: string): string[] { return content.trimEnd().split(/\r?\n/); }
function serialize(lines: string[]): string { return `${lines.join("\n")}\n`; }

function verify(lines: string[], item: ProjectTodoItem): void {
  const raw = lines[item.line];
  const matched = raw && /^(\s*)-\s+\[([ xX])\]\s+(.+?)\s*$/.exec(raw);
  if (!matched || matched[1].replace(/\t/g, "    ").length !== item.indent || stripLegacyTodoMetadata(matched[3]) !== item.text) {
    throw new Error("项目待办已变化，请刷新后重试。");
  }
  const current = findItem(parseProjectTodoMarkdown(serialize(lines)), item.line);
  if (!current || current.completionCondition !== item.completionCondition || current.detail !== item.detail)
    throw new Error("项目待办详情或分组已变化，请刷新后重试。");
}

function findItem(items: ProjectTodoItem[], line: number): ProjectTodoItem | undefined {
  for (const item of items) {
    if (item.line === line) return item;
    const child = findItem(item.children, line);
    if (child) return child;
  }
  return undefined;
}

function subtreeEnd(lines: string[], item: ProjectTodoItem): number {
  let end = item.line + 1;
  while (end < lines.length) {
    if (/^#{1,6}\s/.test(lines[end])) break;
    const matched = /^(\s*)-\s+\[[ xX]\]/.exec(lines[end]);
    if (matched && matched[1].replace(/\t/g, "    ").length <= item.indent) break;
    end++;
  }
  return end;
}

export function addProjectTodo(content: string, title: string, completionCondition = false, parent?: ProjectTodoItem): string {
  const lines = sourceLines(content);
  const nextTitle = safeTitle(title);
  if (parent) {
    verify(lines, parent);
    if (completionCondition !== parent.completionCondition) throw new Error("子待办必须与父待办属于同一分组。");
    lines.splice(subtreeEnd(lines, parent), 0, `${" ".repeat(parent.indent + 2)}- [ ] ${nextTitle}`);
  } else if (completionCondition) {
    const actionIndex = lines.findIndex((line) => line.trim() === actionHeading);
    lines.splice(actionIndex < 0 ? lines.length : actionIndex, 0, `- [ ] ${nextTitle}`);
  } else {
    if (!lines.some((line) => line.trim() === actionHeading)) lines.push("", actionHeading);
    lines.push(`- [ ] ${nextTitle}`);
  }
  return serialize(lines);
}

export function renameProjectTodo(content: string, item: ProjectTodoItem, title: string): string {
  const lines = sourceLines(content);
  verify(lines, item);
  const identity = lines[item.line].match(/<!--\s*(?:sws:project-task:[A-Za-z0-9._-]+|sws-todo:[A-Za-z0-9-]+)\s*-->/g)?.join(" ");
  lines[item.line] = lines[item.line].replace(/^(\s*-\s+\[[ xX]\]\s+).+$/, (_, prefix: string) => `${prefix}${safeTitle(title)}${identity ? ` ${identity}` : ""}`);
  return serialize(lines);
}

/** Store one human-readable description directly beneath the checklist line. */
export function setProjectTodoDetail(content: string, item: ProjectTodoItem, detail: string): string {
  if (/[\r\n]/.test(detail)) throw new Error("待办详情只能填写一行。");
  const lines = sourceLines(content);
  verify(lines, item);
  const next = detail.trim();
  const detailIndex = item.line + 1;
  const current = lines[detailIndex] ?? "";
  const matched = /^(\s*)>\s*详情：/.exec(current);
  const existing = Boolean(matched && matched[1].replace(/\t/g, "    ").length === item.indent + 2);
  if (existing) {
    if (next) lines[detailIndex] = `${" ".repeat(item.indent + 2)}> 详情：${next}`;
    else lines.splice(detailIndex, 1);
  } else if (next) {
    lines.splice(detailIndex, 0, `${" ".repeat(item.indent + 2)}> 详情：${next}`);
  }
  return serialize(lines);
}

export function deleteProjectTodo(content: string, item: ProjectTodoItem): string {
  const lines = sourceLines(content);
  verify(lines, item);
  lines.splice(item.line, subtreeEnd(lines, item) - item.line);
  return serialize(lines);
}

export function changeProjectTodoCondition(content: string, item: ProjectTodoItem, required: boolean): string {
  const lines = sourceLines(content);
  verify(lines, item);
  if (item.indent !== 0) throw new Error("只能调整顶层待办的结项性质。");
  if (item.completionCondition === required) return content;
  const block = lines.splice(item.line, subtreeEnd(lines, item) - item.line);
  if (required) {
    const actionIndex = lines.findIndex((line) => line.trim() === actionHeading);
    lines.splice(actionIndex < 0 ? lines.length : actionIndex, 0, ...block);
  } else {
    if (!lines.some((line) => line.trim() === actionHeading)) lines.push("", actionHeading);
    lines.push(...block);
  }
  return serialize(lines);
}
