import { createDetachedEl } from '../ui/create-detached-el';
import { Notice, setIcon, type App, type HoverParent } from 'obsidian';
import { type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { descriptionLinks, type DescriptionLink } from './links';
import { t } from '../i18n/messages';

class FileWidget extends WidgetType {
  constructor(private target: DescriptionLink, private app: App, private parent: HoverParent) { super(); }
  eq(other: FileWidget): boolean {
    return other.target.link === this.target.link && other.target.label === this.target.label && other.target.embed === this.target.embed;
  }
  toDOM(view: EditorView): HTMLElement { return this.element(view.dom.ownerDocument); }
  element(doc: Document): HTMLElement {
    const { link, label, path, embed } = this.target;
    const node = createDetachedEl(doc, 'a');
    node.className = 'sws-description-link';
    node.dataset.href = link;
    node.setAttribute('role', 'link');
    node.setAttribute('aria-label', label);
    node.tabIndex = 0;
    node.contentEditable = 'false';
    const image = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(path);
    const attachment = image || /\.[a-z0-9]{1,6}$/i.test(path) && !/\.md$/i.test(path);
    if (attachment || embed) node.addClass('is-attachment');
    setIcon(node.createSpan(), image ? 'image' : attachment || embed ? 'paperclip' : 'arrow-up-right');
    node.createSpan({ text: label });
    const open = () => {
      if (!this.app.metadataCache.getFirstLinkpathDest(path, '') && !this.app.vault.getFileByPath(path)) {
        new Notice(t('notes.missing'));
        return;
      }
      void this.app.workspace.openLinkText(link, '', 'tab').catch(() => new Notice(t('notes.missing')));
    };
    node.onmousedown = e => { e.preventDefault(); e.stopPropagation(); };
    node.onclick = e => { e.stopPropagation(); e.preventDefault(); open(); };
    node.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); open(); } };
    node.onmouseenter = event => this.app.workspace.trigger('hover-link', {
      event, source: 'sw-description', hoverParent: this.parent, targetEl: node, linktext: link, sourcePath: '',
    });
    return node;
  }
}

type Inline = { from: number; to: number; length: number; cls: string; link?: DescriptionLink };
function parseLine(text: string) {
  const prefix = /^(>\s?|#{1,3} )/.exec(text)?.[0] ?? '';
  const lineClass = prefix ? prefix.startsWith('>') ? 'sws-md-quote' : 'sws-md-heading' : '';
  const links = descriptionLinks(text);
  const tokens: Inline[] = links.map(link => ({ from: link.from, to: link.to, length: 0, cls: '', link }));
  if (/[*`~=]/.test(text)) {
    let i = 0;
    for (const m of text.matchAll(/(`)([^`\n]+)`|(\*\*|~~|==|\*)([^\n*~=]+?)\3/g)) {
      const start = m.index, end = start + m[0].length;
      while (i < links.length && links[i].to <= start) i++;
      if (links[i] && links[i].from < end) continue;
      const mark = m[1] || m[3];
      const cls = mark === '`' ? 'sws-md-code' : mark === '**' ? 'sws-md-bold' : mark === '*' ? 'sws-md-italic'
        : mark === '==' ? 'sws-md-highlight' : 'sws-md-strike';
      tokens.push({ from: start, to: end, length: mark.length, cls });
    }
    tokens.sort((a, b) => a.from - b.from);
  }
  return { prefix, lineClass, tokens };
}

// Plain task selection should not create an EditorView, measure layout or
// load autocomplete. The same tokens drive this preview and CM decorations.
export function previewText(root: HTMLElement, text: string, app: App, hover: HoverParent) {
  root.empty();
  root.toggleClass('is-empty', !text);
  if (!text) { root.textContent = t('tasks.addDescription'); return; }
  if (!/[\n*>#`~=[]/.test(text)) { root.textContent = text; return; }
  const fragment = root.ownerDocument.defaultView?.createFragment() ?? createFragment();
  for (const line of text.split('\n')) {
    const { prefix, lineClass, tokens } = parseLine(line);
    const row = fragment.createDiv({ cls: 'sws-md-row' });
    if (lineClass) row.addClass(lineClass);
    let cursor = prefix.length;
    for (const { from, to, length, cls, link } of tokens) {
      if (from > cursor) row.append(line.slice(cursor, from));
      if (link) row.append(new FileWidget(link, app, hover).element(root.ownerDocument));
      else row.createSpan({ cls, text: line.slice(from + length, to - length) });
      cursor = to;
    }
    if (cursor < line.length) row.append(line.slice(cursor));
    if (!row.hasChildNodes()) row.createEl('br');
  }
  root.append(fragment);
}

/** Reveal a token when the caret enters its interior. Selection and
 * deletion still work on plain Markdown text. */
export function descriptionPreview(app: App, hover: HoverParent) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet = Decoration.none;
    constructor(private view: EditorView) { this.render(); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.render();
    }
    private render() {
      const { view } = this, { doc, selection } = view.state;
      const ranges: Range<Decoration>[] = [];
      const editing = (from: number, to: number) => view.hasFocus && selection.ranges.some(r => r.from < to && r.to > from);
      let last = -1;
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to;) {
          const line = doc.lineAt(pos);
          pos = line.to + 1;
          if (line.from <= last) continue;
          const at = last = line.from;
          const { prefix, lineClass, tokens } = parseLine(line.text);
          if (prefix) {
            ranges.push(Decoration.line({ class: lineClass }).range(at));
            if (!editing(at - 1, at + prefix.length)) ranges.push(Decoration.replace({}).range(at, at + prefix.length));
          }
          for (const { from, to, length, cls, link } of tokens) {
            const left = at + from, right = at + to;
            if (link) {
              if (!editing(left, right)) ranges.push(Decoration.replace({ widget: new FileWidget(link, app, hover) }).range(left, right));
            } else {
              ranges.push(Decoration.mark({ class: cls }).range(left + length, right - length));
              if (!editing(left, right)) {
                ranges.push(Decoration.replace({}).range(left, left + length), Decoration.replace({}).range(right - length, right));
              }
            }
          }
        }
      }
      this.decorations = Decoration.set(ranges, true);
    }
  }, { decorations: plugin => plugin.decorations });
}
