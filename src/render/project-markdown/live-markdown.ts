import { createDetachedEl } from "../../ui/create-detached-el";
import { t } from "../../i18n/messages";
import { Autolink } from "@lezer/markdown";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { isProvisionalSetextList } from "./ambiguous-list";
import type { EditorState, Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/** Only the one-character list marker is replaced. The editable text remains stable. */
class BulletMarkerWidget extends WidgetType {
  readonly level:number;
  constructor(level:number){super();this.level=level;}
  eq(other:BulletMarkerWidget){return this.level===other.level;}
  toDOM(view:EditorView):HTMLElement {
    const el=createDetachedEl(view.dom.ownerDocument, "span");
    el.className="cm-project-note-bullet cm-project-note-bullet-"+String(Math.min(this.level,3));
    el.textContent=["•","◦","▪"][(this.level-1)%3];
    el.setAttribute("aria-hidden","true");
    return el;
  }
  ignoreEvent(){return false;}
}

class WikiLinkWidget extends WidgetType {
  readonly label:string; readonly target:string;
  constructor(label:string,target:string){super();this.label=label;this.target=target;}
  eq(other:WikiLinkWidget){return this.label===other.label && this.target===other.target;}
  toDOM(view:EditorView):HTMLElement {
    const element=createDetachedEl(view.dom.ownerDocument, "span");
    element.className="cm-project-note-wikilink";
    element.dataset.target=this.target;
    element.textContent=this.label;
    return element;
  }
  ignoreEvent(){return false;}
}

class TaskCheckboxWidget extends WidgetType {
  readonly from:number;readonly checked:boolean;
  constructor(from:number,checked:boolean){super();this.from=from;this.checked=checked;}
  eq(other:TaskCheckboxWidget){return this.from===other.from && this.checked===other.checked;}
  toDOM(view:EditorView):HTMLElement {
    const input=createDetachedEl(view.dom.ownerDocument, "input");
    input.type="checkbox";input.className="cm-project-note-task-checkbox";
    input.checked=this.checked;input.setAttribute("aria-label",t("projectNotes.toggleTask"));
    input.addEventListener("mousedown",event=>event.stopPropagation());
    input.addEventListener("change",()=>{
      const source=view.state.sliceDoc(this.from,this.from+3);
      if(/^\[[ xX]\]$/.test(source))view.dispatch({changes:{from:this.from+1,to:this.from+2,insert:input.checked?"x":" "}});
    });
    return input;
  }
  ignoreEvent(){return true;}
}

/**
 * Native CodeMirror decorations preserve the actual Markdown text and its
 * caret coordinates. Unlike a rendered HTML block, these do not swap a
 * paragraph or entire list between two incompatible layout trees.
 */
export function projectSyntaxDecorations(state: EditorState, reveal: 'span'|'line' = 'span', focused=true): DecorationSet {
  const spans: Range<Decoration>[] = [];
  const lines = new Map<number, Set<string>>();
  const decorateLine = (position: number, className: string) => {
    const line = state.doc.lineAt(position);
    if (!lines.has(line.from)) lines.set(line.from, new Set());
    lines.get(line.from)!.add(className);
  };
  // Context edits reveal whole logical lines, not just the token under the
  // caret. These are decorations only: CM keeps the selection, IME and undo.
  const visible = reveal==='line' && !focused ? [] : state.selection.ranges.map(range=>reveal==='line'
    ? {from:state.doc.lineAt(range.from).from,to:state.doc.lineAt(range.to).to} : range);
  const active = (from:number,to:number) => visible.some(range=>range.from<=to && range.to>=from);
  if(reveal==='line')for(const range of visible){
    for(let pos=range.from;pos<=range.to;pos=state.doc.lineAt(pos).to+1)decorateLine(pos,'sws-context-source-line');
  }
  const tree=syntaxTree(state);
  const isCode=(pos:number)=>{
    const resolved=tree.resolveInner(pos,1);
    let cursor:typeof resolved|null=resolved;
    while(cursor){
      if(cursor.name==="InlineCode"||cursor.name==="FencedCode"||cursor.name==="IndentedCode")return true;
      cursor=cursor.parent;
    }
    return false;
  };
  tree.iterate({
    enter(node) {
      const { name, from, to } = node;
      if (to <= from) return;
      if (/^ATXHeading[1-6]$/.test(name)) decorateLine(from, "cm-project-note-" + name.toLowerCase());
      else if (name === "SetextHeading1") decorateLine(from, "cm-project-note-atxheading1");
      else if (name === "SetextHeading2" && !isProvisionalSetextList(state,from,to)) decorateLine(from, "cm-project-note-atxheading2");
      else if (name === "ListItem") decorateLine(from, "cm-project-note-list");
      else if (name === "Blockquote") {
        for (let pos = from; pos < to;) {
          const line = state.doc.lineAt(pos);
          decorateLine(pos, "cm-project-note-quote");
          pos = line.to + 1;
        }
      } else if (name === "FencedCode" || name === "IndentedCode") {
        for (let pos = from; pos < to;) {
          const line = state.doc.lineAt(pos);
          decorateLine(pos, "cm-project-note-codeblock");
          pos = line.to + 1;
        }
      }
      if(name==="ListMark" && /^[*+-]$/.test(state.sliceDoc(from,to))){
        const line=state.doc.lineAt(from);
        const parent=node.node.parent;
        if(parent?.name==="ListItem" && !active(line.from,line.to)){
          let level=0;
          for(let ancestor=parent.parent;ancestor;ancestor=ancestor.parent)
            if(ancestor.name==="BulletList" || ancestor.name==="OrderedList")level++;
          // Task lists supply their own checkbox; don't duplicate the bullet.
          const task=/^\s*[-+*]\s+\[[ xX]\](?=\s|$)/.test(line.text);
          const end=reveal==='line' && !task && state.sliceDoc(to,to+1)===' '?to+1:to;
          spans.push(Decoration.replace(task ? {} : {widget:new BulletMarkerWidget(Math.max(1,level))}).range(from,end));
          return;
        }
      }
      // Obsidian-like source visibility: markup remains in EditorState and
      // reappears when its own syntax range becomes active. Never hide list
      // numerals or replace ordinary text/paragraph lines.
      if(name==="HeaderMark" && node.node.parent?.name==="SetextHeading2" &&
         isProvisionalSetextList(state,node.node.parent.from,node.node.parent.to)) return;
      const syntax = name==="HeaderMark" || name==="QuoteMark" || name==="EmphasisMark"
        || name==="CodeMark" || name==="LinkMark" || (name==="URL" && node.node.parent?.name==="Link");
      if (syntax) {
        const owner=node.node.parent;
        const region = reveal==='line' || name==="HeaderMark" || name==="QuoteMark"
          ? state.doc.lineAt(from) : owner ?? {from,to};
        if (!active(region.from,region.to)) {
          const end=reveal==='line' && name==='HeaderMark' && state.sliceDoc(to,to+1)===' '?to+1:to;
          spans.push(Decoration.replace({}).range(from,end));
          return;
        }
      }
      const mark = ({
        StrongEmphasis: "cm-project-note-strong",
        Emphasis: "cm-project-note-emphasis",
        InlineCode: "cm-project-note-inlinecode",
        Strikethrough: "cm-project-note-strike",
        Link: "cm-project-note-link",
        URL: "cm-project-note-link",
        HeaderMark: "cm-project-note-marker",
        ListMark: "cm-project-note-marker",
        QuoteMark: "cm-project-note-marker",
        EmphasisMark: "cm-project-note-marker",
        CodeMark: "cm-project-note-marker",
        LinkMark: "cm-project-note-marker",
        ProcessingInstruction: "cm-project-note-marker"
      } as Record<string, string>)[name];
      if (mark) {
        // Keep the parsed destination with its displayed alias. Reading the
        // text under the pointer loses balanced parentheses and link titles.
        const url = reveal !== 'line' ? null : name === 'Link' ? node.node.getChild('URL')
          : name === 'URL' && !['Link', 'Image', 'LinkReference'].includes(node.node.parent?.name ?? '') ? node.node : null;
        const target = url && state.sliceDoc(url.from, url.to).replace(/^<(.+)>$/, '$1').replace(/\\([()])/g, '$1');
        spans.push(Decoration.mark({ class: mark, ...(target ? { attributes: { 'data-project-link': target } } : {}) }).range(from, to));
      }
    }
  });
  // Obsidian extensions outside CommonMark: wikilinks and ==highlight==.
  // Preview only well-formed spans, never within Markdown code.
  for(let number=1;number<=state.doc.lines;number++){
    const line=state.doc.line(number);
    // CodeMirror parses in slices. An unknown position may still be inside a
    // fence. Leave it plain until the next syntax-tree update.
    if(line.to>tree.length)break;
    const source=line.text;
    for(const match of source.matchAll(/\[\[([^\]\n]+)\]\]/g)){
      if(match.index>0 && source[match.index-1]==="!")continue;
      const from=line.from+match.index,to=from+match[0].length;
      if(isCode(from))continue;
      const [target,alias]=match[1].split("|",2);
      if(!target.trim())continue;
      if(!active(from,to))spans.push(Decoration.replace({widget:new WikiLinkWidget(alias?.trim()||target.trim(),target.trim())}).range(from,to));
      else spans.push(Decoration.mark({class:"cm-project-note-wikilink",
        ...(reveal==='line' ? { attributes: { 'data-project-link': target.trim() } } : {})}).range(from,to));
    }
    const task=/^\s*[-+*]\s+(\[[ xX]\])(?=\s|$)/.exec(source);
    if(task){
      const from=line.from+task[0].indexOf(task[1]),to=from+3;
      if(!isCode(from)&&!active(line.from,line.to)){
        spans.push(Decoration.replace({widget:new TaskCheckboxWidget(from,task[1][1].toLowerCase()==="x")}).range(from,to));
      }
    }
    for(const match of source.matchAll(/==([^=\n]+)==/g)){
      const from=line.from+match.index,to=from+match[0].length;
      if(isCode(from))continue;
      spans.push(Decoration.mark({class:"cm-project-note-highlight"}).range(from+2,to-2));
      if(!active(from,to)){
        spans.push(Decoration.replace({}).range(from,from+2));
        spans.push(Decoration.replace({}).range(to-2,to));
      }
    }
  }
  for (const [from, classes] of lines) {
    spans.push(Decoration.line({ class: [...classes].join(" ") }).range(from));
  }
  return Decoration.set(spans, true);
}

const visualStyle = (reveal: 'span'|'line', initiallyFocused=true) => ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) {
    // The inline view receives focus immediately after construction. Reveal its
    // initial caret before focus(), or a link widget can snap DOM selection to its edge.
    this.decorations = projectSyntaxDecorations(view.state,reveal,initiallyFocused);
  }
  update(update: ViewUpdate) {
    // A caret step within the same line doesn't change which source is shown.
    if(reveal==='line' && !update.focusChanged && !update.docChanged && !update.viewportChanged &&
       !update.transactions.some(tr=>tr.reconfigured) && syntaxTree(update.startState)===syntaxTree(update.state)){
      const before=update.startState.selection.ranges, after=update.state.selection.ranges;
      const line=(pos:number)=>update.state.doc.lineAt(pos).from;
      if(before.length===after.length && before.every((r,i)=>line(r.from)===line(after[i].from) && line(r.to)===line(after[i].to)))return;
    }
    if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || syntaxTree(update.startState)!==syntaxTree(update.state) || update.transactions.some(tr => tr.reconfigured)) {
      this.decorations = projectSyntaxDecorations(update.state,reveal,update.view.hasFocus);
    }
  }
}, { decorations: plugin => plugin.decorations });

const spanStyle=visualStyle('span'), lineStyle=visualStyle('line'), idleLineStyle=visualStyle('line',false);
export function projectMarkdownExtensions(reveal:'span'|'line'='span', initiallyFocused=true) {
  return [markdown(reveal==='line' ? { extensions: [Autolink] } : {}), reveal==='line'?(initiallyFocused?lineStyle:idleLineStyle):spanStyle];
}
