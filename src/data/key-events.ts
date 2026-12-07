import { findHeadingSection } from "../utils/markdown";

export const KEY_EVENTS_HEADING = "# 关键事件";
export const KEY_EVENTS_PROPERTY = "关键事件";

export interface KeyEventEdit {
  index: number;
  title: string;
}

export interface KeyEvent {
  title: string;
  sources: string[];
}

export function parseKeyEvents(content: string, heading = KEY_EVENTS_HEADING): KeyEvent[] {
  const frontmatter = parseFrontmatterKeyEvents(content);
  if (frontmatter.present) return frontmatter.titles.map((title) => ({ title, sources: [] }));
  return parseLegacyKeyEvents(content, heading);
}

export function parseLegacyKeyEvents(content: string, heading = KEY_EVENTS_HEADING): KeyEvent[] {
  const section = findHeadingSection(content, heading);
  if (!section) return [];
  const lines = content.split(/\r?\n/).slice(section.startLine + 1, section.endLine);
  const events: KeyEvent[] = [];
  let current: KeyEvent | null = null;
  const flush = (): void => {
    if (!current?.title) return;
    events.push({ title: current.title, sources: [...current.sources] });
    current = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    const title = /^[-*+]\s+(.+?)\s*$/.exec(raw)?.[1]?.trim();
    if (title && !/^来源\s*[:：]/.test(title)) {
      flush();
      current = { title: keyEventDisplayTitle(title), sources: [] };
      continue;
    }
    const sourceText = /^[-*+]\s+来源\s*[:：]\s*(.+)$/.exec(line)?.[1]
      ?? /^来源\s*[:：]\s*(.+)$/.exec(line)?.[1];
    if (sourceText && current) current.sources.push(...parseWikilinks(sourceText));
  }
  flush();
  return events;
}

/** Legacy serializer retained only for compatibility/migration evidence. New writes use frontmatter. */
export function serializeKeyEvents(events: readonly KeyEvent[], heading = KEY_EVENTS_HEADING): string {
  const normalized = normalizeKeyEvents(events);
  if (!normalized.length) return `${heading}\n`;
  return `${heading}\n\n${normalized.map((event) => {
    const title = `- ${event.title}`;
    return event.sources.length ? `${title}\n  - 来源：${event.sources.join(" · ")}` : title;
  }).join("\n")}`;
}

/** Canonical Diary V2 writer. Sources remain closeout provenance; human titles live in frontmatter. */
export function writeKeyEvents(content: string, events: readonly KeyEvent[]): string {
  const titles = normalizeKeyEvents(events).map((event) => event.title);
  return writeFrontmatterKeyEvents(content, titles);
}

export function hasKeyEventsFrontmatter(content: string): boolean {
  return parseFrontmatterKeyEvents(content).present;
}

export function removeLegacyKeyEventsSection(content: string, heading = KEY_EVENTS_HEADING): string {
  const section = findHeadingSection(content, heading);
  if (!section) return content;
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  lines.splice(section.startLine, section.endLine - section.startLine);
  return lines.join(newline).replace(/(?:\r?\n){3,}/g, `${newline}${newline}`);
}

export function normalizeKeyEvents(events: readonly KeyEvent[]): KeyEvent[] {
  return events
    .map((event) => ({ title: event.title.trim().replace(/\s+/g, " "), sources: [...new Set(event.sources.map((source) => source.trim()).filter((source) => /^\[\[[^\]]+\]\]$/.test(source)))] }))
    .filter((event) => event.title);
}

function parseFrontmatterKeyEvents(content: string): { present: boolean; titles: string[] } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return { present: false, titles: [] };
  const lines = match[1].split(/\r?\n/);
  const start = lines.findIndex((line) => /^关键事件\s*:/.test(line));
  if (start < 0) return { present: false, titles: [] };
  const inline = lines[start].replace(/^关键事件\s*:\s*/, "").trim();
  if (inline) return { present: true, titles: parseInlineYamlList(inline).map(keyEventDisplayTitle).filter(Boolean) };
  const titles: string[] = [];
  for (let index = start + 1; index < lines.length; index++) {
    if (/^[^\s#][^:]*\s*:/.test(lines[index])) break;
    const item = /^\s+-\s+(.*)$/.exec(lines[index])?.[1];
    if (item !== undefined) titles.push(keyEventDisplayTitle(unquoteYaml(item.trim())));
  }
  return { present: true, titles: titles.filter(Boolean) };
}

function writeFrontmatterKeyEvents(content: string, titles: readonly string[]): string {
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const propertyLines = titles.length
    ? [`${KEY_EVENTS_PROPERTY}:`, ...titles.map((title) => `  - ${JSON.stringify(title)}`)]
    : [`${KEY_EVENTS_PROPERTY}: []`];
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return `---${newline}${propertyLines.join(newline)}${newline}---${newline}${content}`;
  const lines = match[1].split(/\r?\n/);
  const start = lines.findIndex((line) => /^关键事件\s*:/.test(line));
  if (start >= 0) {
    let end = start + 1;
    while (end < lines.length && !/^[^\s#][^:]*\s*:/.test(lines[end])) end++;
    lines.splice(start, end - start, ...propertyLines);
  } else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(...propertyLines);
  }
  const prefix = `---${newline}${lines.join(newline)}${newline}---`;
  const suffixOffset = match[0].endsWith(newline) ? match[0].length - newline.length : match[0].length;
  return prefix + content.slice(suffixOffset);
}

function parseInlineYamlList(value: string): string[] {
  if (value === "[]") return [];
  if (value.startsWith("[") && value.endsWith("]")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return value.slice(1, -1).split(",").map((item) => unquoteYaml(item.trim())).filter(Boolean);
    }
  }
  return [unquoteYaml(value)];
}

function unquoteYaml(value: string): string {
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return String(JSON.parse(value)); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

function parseWikilinks(value: string): string[] {
  return Array.from(value.matchAll(/\[\[[^\]]+\]\]/g), (match) => match[0]);
}

export function keyEventDisplayTitle(value: string): string {
  return value.replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").trim();
}
