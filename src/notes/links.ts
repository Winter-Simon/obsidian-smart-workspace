import type { Todo } from '../todo/model';

export type NoteSource = { path: string; quote: string; block: string; marker: boolean; generated: boolean };
export type NoteLinks = { source: NoteSource | null; references: string[] };
export type Selection = {
  path: string; quote: string; heading: string; block: string;
  anchor: { at: number; separate: boolean } | null;
};
export const BLOCK_END = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;
const list = /^\s*(?:[-*+]|\d+[.)])\s+/;
const section = /^ {0,3}#{1,6}\s+(.+)/;
const headingOf = (line: string) => section.exec(line)?.[1].trim().replace(BLOCK_END, '').replace(/\s+#+$/, '').trimEnd();
const underline = /^ {0,3}(?:=+|-+)[ \t]*$/;
const table = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?[ \t]*$/;
const quote = /^\s*>/;
const fence = /^ {0,3}(`{3,}|~{3,})/;
const isPath = (x: unknown): x is string => typeof x === 'string' && !!x && !/(^|\/)\.\.?($|\/)|^\/|[\\\r\n]/.test(x);
export function noteLinks(todo: Pick<Todo, 'compatibility'>): NoteLinks {
  const raw = todo.compatibility.noteLinksV1;
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const s = value.source;
  const source = s && typeof s === 'object' && !Array.isArray(s) && isPath(s.path) &&
    typeof s.quote === 'string' && s.quote && typeof s.block === 'string' && /^[a-zA-Z0-9-]*$/.test(s.block)
    ? { path: s.path, quote: s.quote, block: s.block, marker: s.marker === true && !!s.block, generated: s.generated === true }
    : null;
  return { source, references: Array.isArray(value.references) ? value.references.filter(isPath) : [] };
}
export function withLinks(base: Todo['compatibility'], value: NoteLinks): Todo['compatibility'] {
  const result = { ...base };
  if (!value.source && !value.references.length) delete result.noteLinksV1;
  else result.noteLinksV1 = { source: value.source, references: [...new Set(value.references)] };
  return result;
}
function lineEnd(text: string, offset: number): number {
  const end = text.indexOf('\n', offset);
  return end < 0 ? text.length : end;
}
// Only an explicit selection or jump parses surrounding Markdown.
export function captureSelection(path: string, text: string, from: number, to: number): Selection {
  const raw = text.slice(from, to);
  from += raw.length - raw.trimStart().length;
  to -= raw.length - raw.trimEnd().length;
  const start = from ? text.lastIndexOf('\n', from - 1) + 1 : 0;
  let heading = '', fenced = '', yaml = false, literal = '';
  for (let i = 0; i < start;) {
    const end = lineEnd(text, i), line = text.slice(i, end);
    if (!i && line.trim() === '---') yaml = true;
    else if (yaml) { if (/^(---|\.\.\.)\s*$/.test(line)) yaml = false; }
    else if (fenced) { if (line.trim().startsWith(fenced) && /^(`+|~+)$/.test(line.trim())) fenced = ''; }
    else if (literal) { if (line.includes(literal)) literal = ''; }
    else if (/^\s*(?:\$\$|%%)/.test(line) && !line.trimStart().slice(2).includes(line.trimStart().slice(0, 2))) {
      literal = line.trimStart().slice(0, 2);
    } else {
      const match = fence.exec(line);
      if (match) fenced = match[1];
      else heading = headingOf(line) ?? heading;
    }
    i = end + 1;
  }
  let end = lineEnd(text, start);
  const first = text.slice(start, end);
  const separate = quote.test(first);
  if (!fenced && !literal && !yaml) heading = headingOf(first) ?? heading;
  const nextLine = end < text.length ? text.slice(end + 1, lineEnd(text, end + 1)) : '';
  const column = first.includes('|') && (table.test(first) || table.test(nextLine) ||
    first.replace(/!?\[\[[^\[\]]+\]\]/g, '').includes('|'));
  const unsupported = !!fenced || !!literal || yaml || column || fence.test(first) || underline.test(nextLine) ||
    /^(?: {4}|\t| *\|| *---\s*$| *\$\$| *%%)/.test(first);
  if (!unsupported && !section.test(first) && !list.test(first)) {
    let previous = first;
    while (end < text.length && !BLOCK_END.test(previous)) {
      const next = lineEnd(text, end + 1), line = text.slice(end + 1, next);
      if (!line.trim() || /^[ \t]*\^[a-zA-Z0-9-]+[ \t]*$/.test(line) ||
        separate !== quote.test(line) || section.test(line) || list.test(line) ||
        fence.test(line) || underline.test(line) || /^ *(?:\||\$\$|%%)/.test(line)) break;
      end = next;
      previous = line;
    }
  }
  let block = '', anchor: Selection['anchor'] = null;
  // Obsidian accepts IDs on the next line or after a blank line. Selecting
  // the entire rendered paragraph can include that hidden line in source.
  const standalone = !unsupported && /^\n(?:[ \t]*\n)*[ \t]*\^([a-zA-Z0-9-]+)[ \t]*(?=\n|$)/.exec(text.slice(end));
  if (standalone && to === end + standalone[0].trimEnd().length) to = end;
  if (!unsupported && to <= end) {
    block = BLOCK_END.exec(text.slice(start, end))?.[1] ?? '';
    if (!block && standalone) block = standalone[1];
    if (block) {
      const id = new RegExp('(?:^|[ \\t])\\^' + block + '[ \\t]*$', 'gm');
      if (id.exec(text) && id.exec(text)) return { path, quote: text.slice(from, to), heading, block: '', anchor: null };
    }
    anchor = { at: end, separate };
  }
  const content = text.slice(from, to);
  const cleaned = block && content.trimEnd().endsWith('^' + block) ? content.replace(BLOCK_END, '').trimEnd() : content;
  return { path, quote: cleaned, heading, block, anchor };
}
export function planSource(selected: Selection, marker: boolean, newId: string) {
  const { path, quote, block, anchor } = selected;
  const generated = marker && !block && !!anchor;
  const source: NoteSource = { path, quote, block: generated ? newId : block, marker: marker && !!anchor, generated };
  const insertion = generated && anchor ? { at: anchor.at, text: (anchor.separate ? '\n\n^' : ' ^') + newId } : null;
  return { source, insertion };
}
export function locateSource(doc: string, source: NoteSource): { from: number; to: number } | null {
  if (!source.quote) return null;
  const from = doc.indexOf(source.quote);
  if (from < 0) return null;
  if (!source.block) return doc.indexOf(source.quote, from + 1) < 0 ? { from, to: from + source.quote.length } : null;
  // Do not jump to identical words somewhere else if the linked paragraph changed.
  const re = new RegExp('(?:^|[ \\t])\\^' + source.block + '[ \\t]*$', 'gm');
  const match = re.exec(doc);
  if (!match || re.exec(doc)) return null;
  const before = doc.slice(0, match.index).trimEnd();
  const at = before.lastIndexOf(source.quote);
  if (at < 0) return null;
  const to = at + source.quote.length;
  if (/\n[ \t]*\n/.test(before.slice(to))) return null;
  const paragraph = before.lastIndexOf('\n\n', at);
  if (before.indexOf(source.quote, paragraph < 0 ? 0 : paragraph + 2) < at) return null;
  if (captureSelection(source.path, doc, at, to).block !== source.block) return null;
  return { from: at, to };
}
export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
export function wiki(path: string, subpath = '', alias = '', embed = false): string {
  return (embed ? '!' : '') + '[[' + path.replace(/\.md$/i, '') + subpath + (alias ? '|' + alias : '') + ']]';
}
export function excerpt(selected: Selection): string {
  const { path, block, heading } = selected;
  const anchor = block ? '#^' + block : heading && !/[\[\]|#]/.test(heading) ? '#' + heading : '';
  return selected.quote.split(/\r?\n/).map(line => '> ' + line).join('\n') + '\n> ' + wiki(path, anchor, fileName(path));
}
export function appendExcerpt(current: string, clip: string): string {
  return current + (!current || current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n') + clip;
}

export type DescriptionLink = { from: number; to: number; path: string; link: string; label: string; embed: boolean };
export function descriptionLinks(text: string): DescriptionLink[] {
  if (!text.includes('[[')) return [];
  const result: DescriptionLink[] = [];
  const pattern = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|\\!?\[\[|(!?)\[\[([^\[\]#|\n]+)(#[^\[\]|\n]*)?(?:\|([^\[\]\n]*))?\]\]/g;
  for (const m of text.matchAll(pattern)) {
    if (!m[2]) continue;
    result.push({ from: m.index!, to: m.index! + m[0].length, path: m[2], embed: !!m[1],
      link: m[2] + (m[3] ?? ''), label: m[4] && !/^\d+(x\d+)?$/.test(m[4]) ? m[4] : fileName(m[2]) });
  }
  return result;
}
export function droppedPaths(raw: string, vault: string): string[] {
  const paths: string[] = [];
  for (const line of raw.trim().split(/\r?\n/)) {
    if (line.startsWith('obsidian://')) {
      try {
        const url = new URL(line), name = url.searchParams.get('vault'), file = url.searchParams.get('file');
        if (url.hostname === 'open' && (!name || name === vault) && isPath(file)) paths.push(file);
      } catch { /* unrecognized text drop */ }
    } else if (line.startsWith('[[') || line.startsWith('![[')) {
      for (const { path } of descriptionLinks(line)) if (isPath(path)) paths.push(path);
    }
  }
  return [...new Set(paths)];
}
