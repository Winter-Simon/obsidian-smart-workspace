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
    const el=view.dom.ownerDocument.createElement("span");
    el.className="cm-thought-bullet cm-thought-bullet-"+String(Math.min(this.level,3));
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
    const element=view.dom.ownerDocument.createElement("span");
    element.className="cm-thought-wikilink";
    element.textContent=this.label;
    element.setAttribute("title",this.target);
    return element;
  }
  ignoreEvent(){return false;}
}

class TaskCheckboxWidget extends WidgetType {
  readonly from:number;readonly checked:boolean;
  constructor(from:number,checked:boolean){super();this.from=from;this.checked=checked;}
  eq(other:TaskCheckboxWidget){return this.from===other.from && this.checked===other.checked;}
  toDOM(view:EditorView):HTMLElement {
    const input=view.dom.ownerDocument.createElement("input");
    input.type="checkbox";input.className="cm-thought-task-checkbox";
    input.checked=this.checked;input.setAttribute("aria-label","切换思论待办完成状态");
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
export function thoughtSyntaxDecorations(state: EditorState): DecorationSet {
  const spans: Range<Decoration>[] = [];
  const lines = new Map<number, Set<string>>();
  const decorateLine = (position: number, className: string) => {
    const line = state.doc.lineAt(position);
    if (!lines.has(line.from)) lines.set(line.from, new Set());
    lines.get(line.from)!.add(className);
  };
  const active = (from:number,to:number) => state.selection.ranges.some(range=>range.from<=to && range.to>=from);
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
      if (/^ATXHeading[1-6]$/.test(name)) decorateLine(from, "cm-thought-" + name.toLowerCase());
      else if (name === "SetextHeading1") decorateLine(from, "cm-thought-atxheading1");
      else if (name === "SetextHeading2" && !isProvisionalSetextList(state,from,to)) decorateLine(from, "cm-thought-atxheading2");
      else if (name === "ListItem") decorateLine(from, "cm-thought-list");
      else if (name === "Blockquote") {
        for (let pos = from; pos < to;) {
          const line = state.doc.lineAt(pos);
          decorateLine(pos, "cm-thought-quote");
          pos = line.to + 1;
        }
      } else if (name === "FencedCode" || name === "IndentedCode") {
        for (let pos = from; pos < to;) {
          const line = state.doc.lineAt(pos);
          decorateLine(pos, "cm-thought-codeblock");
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
          spans.push(Decoration.replace(task ? {} : {widget:new BulletMarkerWidget(Math.max(1,level))}).range(from,to));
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
        const region = name==="HeaderMark" || name==="QuoteMark"
          ? state.doc.lineAt(from) : owner ?? {from,to};
        if (!active(region.from,region.to)) {
          spans.push(Decoration.replace({}).range(from,to));
          return;
        }
      }
      const mark = ({
        StrongEmphasis: "cm-thought-strong",
        Emphasis: "cm-thought-emphasis",
        InlineCode: "cm-thought-inlinecode",
        Strikethrough: "cm-thought-strike",
        Link: "cm-thought-link",
        URL: "cm-thought-link",
        HeaderMark: "cm-thought-marker",
        ListMark: "cm-thought-marker",
        QuoteMark: "cm-thought-marker",
        EmphasisMark: "cm-thought-marker",
        CodeMark: "cm-thought-marker",
        LinkMark: "cm-thought-marker",
        ProcessingInstruction: "cm-thought-marker"
      } as Record<string, string>)[name];
      if (mark) spans.push(Decoration.mark({ class: mark }).range(from, to));
    }
  });
  // Obsidian extensions outside CommonMark: wikilinks and ==highlight==.
  // Preview only well-formed spans, never within Markdown code.
  for(let number=1;number<=state.doc.lines;number++){
    const line=state.doc.line(number),source=line.text;
    for(const match of source.matchAll(/\[\[([^\]\n]+)\]\]/g)){
      if(match.index!>0 && source[match.index!-1]==="!")continue;
      const from=line.from+match.index!,to=from+match[0].length;
      if(isCode(from))continue;
      const [target,alias]=match[1].split("|",2);
      if(!target.trim())continue;
      if(!active(from,to))spans.push(Decoration.replace({widget:new WikiLinkWidget(alias?.trim()||target.trim(),target.trim())}).range(from,to));
      else spans.push(Decoration.mark({class:"cm-thought-wikilink"}).range(from,to));
    }
    const task=/^\s*[-+*]\s+(\[[ xX]\])(?=\s|$)/.exec(source);
    if(task){
      const from=line.from+task[0].indexOf(task[1]),to=from+3;
      if(!isCode(from)&&!active(line.from,line.to)){
        spans.push(Decoration.replace({widget:new TaskCheckboxWidget(from,task[1][1].toLowerCase()==="x")}).range(from,to));
      }
    }
    for(const match of source.matchAll(/==([^=\n]+)==/g)){
      const from=line.from+match.index!,to=from+match[0].length;
      if(isCode(from))continue;
      spans.push(Decoration.mark({class:"cm-thought-highlight"}).range(from+2,to-2));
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

/** Preserve Ctrl/Cmd+click link activation from the previous HTML preview. */
export function thoughtLinkAt(state: EditorState, position: number): string | null {
  if (position < 0 || position > state.doc.length) return null;
  const line=state.doc.lineAt(position), source=line.text, local=position-line.from;
  const links=[
    {pattern:/\[\[([^\]\n]+)\]\]/g, group:1},
    {pattern:/\[[^\]\n]+\]\((?:<([^>\n]+)>|([^\)\n]+))\)/g, group:2}
  ];
  for(const {pattern,group} of links){
    for(const match of source.matchAll(pattern)){
      const start=match.index!,end=start+match[0].length;
      if(local>=start && local<=end){
        const target=(match[group]??match[1]??"").split("|")[0].trim();
        if(target && !/^(?:javascript|data|file|vbscript|obsidian):/i.test(target))return target;
      }
    }
  }
  return null;
}

const visualStyle = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) {
    this.decorations = thoughtSyntaxDecorations(view.state);
  }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || update.transactions.some(tr => tr.reconfigured)) {
      this.decorations = thoughtSyntaxDecorations(update.state);
    }
  }
}, { decorations: plugin => plugin.decorations });

export function thoughtMarkdownExtensions() {
  return [markdown(), visualStyle];
}
