import { createDetachedEl } from '../ui/create-detached-el';
import { editorInfoField, editorLivePreviewField, MarkdownRenderChild, MarkdownView, setIcon, type Plugin } from 'obsidian';
import { StateEffect, StateField, type EditorState, type Range, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from '@codemirror/view';
import { BLOCK_END } from './links';
import type { Marker, NoteIndex } from './index';
import { t } from '../i18n/messages';

const changed = StateEffect.define<null>();
type Open = (id: string) => void;
function buttons(doc: Document, items: readonly Marker[], open: Open): HTMLElement {
  const wrap = createDetachedEl(doc, 'span');
  wrap.className = 'sws-inline-marks';
  wrap.contentEditable = 'false';
  for (const item of items) {
    const button = wrap.createEl('button');
    button.type = 'button';
    button.className = 'sws-inline-mark' + (item.completed ? ' is-complete' : '');
    button.setAttribute('aria-label', [t('notes.open'), item.title, item.completed ? t('notes.done') : ''].filter(Boolean).join(' · '));
    setIcon(button, item.completed ? 'check' : 'circle');
    button.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    button.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); open(item.id); });
  }
  return wrap;
}
class StatusWidget extends WidgetType {
  constructor(readonly items: readonly Marker[], private open: Open) { super(); }
  eq(other: StatusWidget): boolean { return this.items === other.items; }
  toDOM(view: EditorView): HTMLElement { return buttons(view.dom.ownerDocument, this.items, this.open); }
}
// A quoted block's ID sits on its own line in Obsidian. Direct decorations
// can replace those line breaks, a viewport plugin cannot. Map prior ranges and
// rescan only changed lines plus the two lines needed to join a quote.
function scan(doc: Text, first: number, last: number, blocks: ReturnType<NoteIndex['blocks']>, open: Open) {
  const items: Range<Decoration>[] = [];
  let n = first;
  for (const text of doc.iterLines(first, last + 1)) {
    const number = n++;
    if (!text.includes('^')) continue;
    const match = BLOCK_END.exec(text);
    const marks = match && blocks.get(match[1]);
    if (!match || !marks?.length) continue;
    const line = doc.line(number);
    let start = line.from + match.index;
    if (!match.index && number > 1) {
      const above = doc.line(number - 1);
      const preceding = !above.length && number > 2 ? doc.line(number - 2) : above;
      if (preceding.length && !BLOCK_END.test(preceding.text)) start = preceding.to;
    }
    items.push(Decoration.replace({ widget: new StatusWidget(marks, open) }).range(start, line.to));
  }
  return items;
}
function liveMarkers(index: NoteIndex, open: Open) {
  const path = (state: EditorState) => state.field(editorInfoField, false)?.file?.path ?? '';
  const liveFile = (state: EditorState) => state.field(editorLivePreviewField, false) ? path(state) : '';
  type Marks = { file: string; decorations: DecorationSet };
  const all = (state: EditorState): Marks => {
    const file = liveFile(state), blocks = index.blocks(file);
    return { file, decorations: blocks.size ? Decoration.set(scan(state.doc, 1, state.doc.lines, blocks, open)) : Decoration.none };
  };
  const field = StateField.define<Marks>({
    create: all,
    update(previous, tr) {
      const file = liveFile(tr.state);
      if (file !== previous.file || tr.effects.some(e => e.is(changed))) return all(tr.state);
      if (!tr.docChanged || !file) return previous;
      const blocks = index.blocks(file);
      if (!blocks.size) return previous;
      const doc = tr.newDoc;
      let decorations = previous.decorations.map(tr.changes);
      tr.changes.iterChangedRanges((_a, _b, from, to) => {
        const first = doc.lineAt(from).number, last = Math.min(doc.lines, doc.lineAt(to).number + 2);
        const left = doc.line(first).from, right = doc.line(last).to;
        // An ID belongs to the line on which its range ends.
        decorations = decorations.update({
          filterFrom: left, filterTo: right, filter: (_from, end) => end < left || end > right,
          add: scan(doc, first, last, blocks, open),
        });
      });
      return { file, decorations };
    },
    provide: f => EditorView.decorations.from(f, value => value.decorations),
  });
  const plugin = ViewPlugin.fromClass(class {
    private off: () => void;
    private frame = 0;
    constructor(readonly view: EditorView) {
      this.off = index.subscribe(p => {
        if (this.frame || (view.state.field(field).file !== p && path(view.state) !== p)) return;
        this.frame = view.dom.ownerDocument.defaultView!.requestAnimationFrame(() => {
          this.frame = 0;
          view.dispatch({ effects: changed.of(null) });
        });
      });
    }
    destroy() { this.off(); if (this.frame) this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.frame); }
  });
  return [field, plugin, EditorView.atomicRanges.of(view => view.state.field(field).decorations),
    EditorView.domEventHandlers({
      // Deliberately do not use clipboardOutputFilter: it would also change cut.
      copy(event, view) {
        if (!event.clipboardData) return false;
        const { state } = view, file = path(state);
        if (!index.blocks(file).size) return false;
        const lines = state.selection.ranges.every(r => r.empty);
        const raw = state.selection.ranges.map(r => lines ? state.doc.lineAt(r.from).text : state.sliceDoc(r.from, r.to))
          .join(state.lineBreak);
        const result = index.copy(file, raw);
        if (raw === result) return false;
        event.clipboardData.setData('text/plain', result + (lines ? state.lineBreak : ''));
        event.preventDefault();
        return true;
      },
    })];
}

export function installMarkers(plugin: Plugin, index: NoteIndex, open: Open): void {
  const { app } = plugin;
  plugin.registerEditorExtension(liveMarkers(index, open));
  // Obsidian post-processes one section at a time. Index its block positions
  // once per metadata revision, never walk every linked task per section.
  const positions = new WeakMap<object, Map<number, string[]>>();
  const pending = new Map<string, Set<string>>();
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    const path = ctx.sourcePath;
    const anchored = index.blocks(path);
    if (!anchored.size || el.closest('.sws-note-editor')) return;
    const section = ctx.getSectionInfo(el);
    if (!section) return;
    const cached = app.metadataCache.getCache(path)?.blocks;
    if (!cached) { pending.set(path, new Set(anchored.keys())); return; }
    let byLine = positions.get(cached);
    if (!byLine) {
      byLine = new Map();
      for (const [id, data] of Object.entries(cached)) {
        const line = data.position.start.line;
        let ids = byLine.get(line);
        if (!ids) byLine.set(line, ids = []);
        ids.push(id);
      }
      positions.set(cached, byLine);
    }
    for (let line = section.lineStart; line <= section.lineEnd; line++) for (const block of byLine.get(line) ?? []) {
      const items = anchored.get(block);
      if (!items?.length) continue;
      const target = el.querySelector('li[data-line="' + (line - section.lineStart) + '"]') ??
        el.querySelector('blockquote p:last-child, p, h1, h2, h3, h4, h5, h6, li') ?? el;
      if (target.querySelector('[data-sws-block="' + block + '"]')) continue;
      let node = buttons(el.ownerDocument, items, open);
      node.dataset.swsBlock = block;
      target.append(node);
      const child = new MarkdownRenderChild(el);
      child.register(index.subscribe((changedPath, changedBlock) => {
        if (path !== changedPath || block !== changedBlock) return;
        const updated = buttons(el.ownerDocument, index.blocks(path).get(block) ?? [], open);
        updated.dataset.swsBlock = block;
        node.replaceWith(updated);
        node = updated;
      }));
      child.register(() => node.remove());
      ctx.addChild(child);
    }
  });
  // A second pane can be reading this note before the new block is known
  // to MetadataCache. Wait for its own change event, not a timer or a scan.
  const refresh = (path: string, block: string) => {
    for (const { view } of app.workspace.getLeavesOfType('markdown')) {
      if (!(view instanceof MarkdownView) || view.file?.path !== path || view.getMode() !== 'preview') continue;
      if (view.contentEl.querySelector('.markdown-preview-view [data-sws-block="' + block + '"]')) continue;
      if (app.metadataCache.getCache(path)?.blocks?.[block]) view.previewMode.rerender(true);
      else {
        let ids = pending.get(path);
        if (!ids) pending.set(path, ids = new Set());
        ids.add(block);
      }
    }
  };
  plugin.register(index.subscribe((path, block, added) => {
    if (added) refresh(path, block);
    else if (!index.blocks(path).has(block)) {
      const ids = pending.get(path);
      ids?.delete(block);
      if (ids && !ids.size) pending.delete(path);
    }
  }));
  plugin.registerEvent(app.metadataCache.on('changed', (file, _data, cache) => {
    const ids = pending.get(file.path);
    if (!ids) return;
    pending.delete(file.path);
    for (const id of ids) if (cache.blocks?.[id] && index.blocks(file.path).has(id)) {
      refresh(file.path, id);
      break;
    }
  }));
}
