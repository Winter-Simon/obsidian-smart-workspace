import DOMPurify from "dompurify";
import { EditorState, StateField, StateEffect, Compartment, Transaction, EditorSelection } from "@codemirror/state";
import { EditorView, Decoration, WidgetType, keymap, drawSelection, placeholder, type DecorationSet } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { thoughtBlocks } from "./blocks";
import { mapUnchangedThoughtPreviews } from "./preview-changes";
import { thoughtMarkdownExtensions, thoughtLinkAt } from "./live-markdown";
import { thoughtPreviewPieces } from "./preview-pieces";
import { thoughtPendingListBoundary } from "./ambiguous-list";
import { insertNewlineContinueMarkup, deleteMarkupBackward } from "@codemirror/lang-markdown";
import { indentThoughtList, outdentThoughtList, boldThought, italicThought, completeDisplayMath, deleteThoughtPair, thoughtPairInput } from "./editing-commands";
import type { ThoughtRenderedBlock } from "./markdown";
import { thoughtLauncherGroups, thoughtDateLabel } from "./launcher";
import { THOUGHT_THEME_KEYS, type ThoughtTheme } from "./theme";

interface PreviewReply {
  request: number;
  content: string;
  mathCss?: string;
  blocks: ThoughtRenderedBlock[];
}
declare global {
  interface Window {
    thoughtUI: { edit(): void; replacement(): number; groups?: typeof thoughtLauncherGroups; dateLabel?: typeof thoughtDateLabel; renderPin?(target: HTMLElement, svg: string): void; theme?(theme: ThoughtTheme): void };
    smartThought: { send(command: Record<string, unknown>): void };
    thoughtEditor: typeof editor;
  }
}
const projection=StateEffect.define<ThoughtRenderedBlock[]>(), composition=StateEffect.define<boolean>();
interface PreviewState { blocks:ThoughtRenderedBlock[]; decorations:DecorationSet; composing:boolean }
const renderedNodes=new WeakMap<HTMLElement,ThoughtRenderedBlock>();
class RenderedBlock extends WidgetType {
  constructor(readonly block:ThoughtRenderedBlock){super();}
  eq(other:RenderedBlock){return this.block.html===other.block.html && this.block.source===other.block.source && this.block.from===other.block.from;}
  toDOM(view:EditorView):HTMLElement {
    const el=view.dom.ownerDocument.createElement("div");el.className="thought-preview-block markdown-rendered";el.dataset.from=String(this.block.from);el.dataset.to=String(this.block.to);
    renderedNodes.set(el,this.block);
    // HTML is sanitized by the plugin-owned Obsidian renderer, not interpreted as editable content.
    el.replaceChildren(DOMPurify.sanitize(this.block.html, { RETURN_DOM_FRAGMENT: true }) ?? "");
    el.setAttribute("aria-label","Markdown 预览，点击编辑");
    el.addEventListener("mousedown",event=>{
      const target=event.target as Element,link=target.closest("a");
      if(link && (event.ctrlKey||event.metaKey)){event.preventDefault();window.smartThought.send({action:"link",href:link.getAttribute("data-href")||link.getAttribute("href")});return;}
      if(event.button!==0)return;event.preventDefault();
      // Capture a text offset before replacing the widget. The revealed source stays in the same EditorState.
      let textOffset=0;const doc=el.ownerDocument, position=doc.caretPositionFromPoint?.(event.clientX,event.clientY);
      const range=position ? (()=>{const r=doc.createRange();r.setStart(position.offsetNode,position.offset);return r;})() : doc.caretRangeFromPoint?.(event.clientX,event.clientY);
      if(range && el.contains(range.startContainer)){const prefix=doc.createRange();prefix.selectNodeContents(el);prefix.setEnd(range.startContainer,range.startOffset);textOffset=prefix.toString().length;}
      const from=Number(el.dataset.from),to=Number(el.dataset.to), source=view.state.sliceDoc(from,to);
      const visible=el.textContent||"", needle=visible.slice(Math.max(0,textOffset-10),textOffset+10).trim();
      const located=needle ? source.indexOf(needle) : -1;
      const offset=located>=0 ? located+Math.min(10,textOffset) : Math.min(textOffset,source.length);
      const anchor=Math.min(to,from+offset), selection=event.shiftKey?EditorSelection.range(view.state.selection.main.anchor,anchor):EditorSelection.cursor(anchor);
      view.dispatch({selection:EditorSelection.create([selection]),annotations:isolateHistory.of("full")});view.focus();
      // Refine the caret against actual source layout once the block is revealed.
      const exact=view.posAtCoords({x:event.clientX,y:event.clientY});
      if(exact!==null && exact>=from && exact<=to && !event.shiftKey)view.dispatch({selection:{anchor:exact}});
    });
    return el;
  }
  updateDOM(el:HTMLElement){
    const previous=renderedNodes.get(el);
    if(previous?.source!==this.block.source || previous.html!==this.block.html)return false;
    el.dataset.from=String(this.block.from);el.dataset.to=String(this.block.to);renderedNodes.set(el,this.block);return true;
  }
  ignoreEvent(){return true;}
}
/** Inline math replaces only its $...$ token, never the containing paragraph. */
class InlineMathWidget extends WidgetType {
  constructor(readonly block:ThoughtRenderedBlock){ super(); }
  eq(other:InlineMathWidget){return this.block.html===other.block.html && this.block.source===other.block.source;}
  toDOM(view:EditorView):HTMLElement {
    const doc=view.dom.ownerDocument, el=doc.createElement("span");
    el.className="thought-inline-math";
    const rendered=doc.createElement("div");
    rendered.replaceChildren(DOMPurify.sanitize(this.block.html, { RETURN_DOM_FRAGMENT: true }) ?? "");
    const math=rendered.querySelector(".math-inline");
    if(math)el.appendChild(math);
    else el.textContent=this.block.source;
    return el;
  }
  ignoreEvent(){return false;}
}
function decorations(state:EditorState,blocks:ThoughtRenderedBlock[],composing:boolean):DecorationSet {
  if(composing)return Decoration.none;
  const ranges=state.selection.ranges;
  return Decoration.set(blocks.filter(block=>block.to<=state.doc.length && state.sliceDoc(block.from,block.to)===block.source
    && !ranges.some(range=>range.from<=block.to && range.to>=block.from))
    .map(block=>block.kind==="inline"
      ? Decoration.replace({widget:new InlineMathWidget(block)}).range(block.from,block.to)
      : Decoration.replace({block:true,widget:new RenderedBlock(block)}).range(block.from,block.to)),true);
}
const preview=StateField.define<PreviewState>({
  create:()=>({blocks:[],decorations:Decoration.none,composing:false}),
  update(value,tr){
    let blocks=value.blocks, composing=value.composing;
    if(tr.docChanged) blocks=mapUnchangedThoughtPreviews(blocks,tr.changes,tr.state.doc);
    for(const effect of tr.effects){if(effect.is(projection))blocks=effect.value;if(effect.is(composition))composing=effect.value;}
    if(!tr.docChanged && !tr.selection && !tr.effects.length)return value;
    // A composing IME owns the live text. Never preserve a stale preview widget
    // across composition updates: doing so can split the provisional text onto a new line.
    return {blocks,composing,decorations:decorations(tr.state,blocks,composing)};
  },provide:field=>EditorView.decorations.from(field,value=>value.decorations)
});

let view:EditorView|null=null, timer:number|undefined, request=0, applying=false, currentSource="", composing=false, paused=false;
const readOnly=new Compartment();
function schedule(){if(timer)window.clearTimeout(timer);timer=window.setTimeout(()=>{
  if(!view||composing)return;currentSource=view.state.doc.toString();
  const nextRequest=++request;
  // Ordinary typing is entirely local: do not round-trip plain paragraphs,
  // headings or lists through Obsidian MarkdownRenderer and Electron IPC.
  if(!thoughtPreviewPieces(currentSource).length){
    if(view.state.field(preview).blocks.length)view.dispatch({effects:projection.of([]),annotations:Transaction.addToHistory.of(false)});
    return;
  }
  window.smartThought.send({action:"preview",content:currentSource,replacement:window.thoughtUI.replacement(),request:nextRequest});
},150);}
function extensions(){return [history(),drawSelection(),EditorView.lineWrapping,...thoughtMarkdownExtensions(),placeholder("在这里写下你的思路…"),preview,EditorState.lineSeparator.of("\n"),
  EditorView.contentAttributes.of({"aria-label":"思论正文","spellcheck":"false"}),
  readOnly.of([EditorState.readOnly.of(false),EditorView.editable.of(true)]),
  EditorView.inputHandler.of((editor,from,to,insert)=>{
    if(!editor.composing && !editor.state.readOnly){
      const boundary=thoughtPendingListBoundary(editor.state,from,to,insert);
      if(boundary){editor.dispatch(boundary);return true;}
    }
    return thoughtPairInput(editor,from,to,insert);
  }),
  keymap.of([
    {key:"Enter",run:completeDisplayMath},{key:"Enter",run:insertNewlineContinueMarkup},
    {key:"Backspace",run:deleteThoughtPair},{key:"Backspace",run:deleteMarkupBackward},
    {key:"Tab",run:indentThoughtList},{key:"Shift-Tab",run:outdentThoughtList},
    {key:"Mod-b",run:boldThought},{key:"Mod-i",run:italicThought},
    ...historyKeymap,...defaultKeymap,indentWithTab
  ]),
  EditorView.updateListener.of(update=>{if(update.docChanged && !applying){window.thoughtUI.edit();if(!composing)schedule();}}),
  EditorView.domEventHandlers({
    mousedown(event,editor){
      if(event.button!==0||(!event.ctrlKey&&!event.metaKey))return false;
      const pos=editor.posAtCoords({x:event.clientX,y:event.clientY});
      const href=pos===null?null:thoughtLinkAt(editor.state,pos);
      if(!href)return false;
      event.preventDefault();window.smartThought.send({action:"link",href});return true;
    },
    compositionstart(){composing=true;view?.dispatch({effects:composition.of(true)});return false;},
    compositionend(){composing=false;window.setTimeout(()=>{view?.dispatch({effects:composition.of(false)});window.thoughtUI.edit();schedule();},0);return false;}
  })];}
function mount(source:string){view=new EditorView({state:EditorState.create({doc:source,extensions:extensions()}),parent:document.getElementById("body")!});currentSource=source;schedule();}
let mathSheet: CSSStyleSheet | undefined;
let installedMathCss = "";
const editor={
  get content(){return view?.state.doc.toString()??"";},get composing(){return composing||Boolean(view?.composing);},get view(){return view;},
  initialize(source:string){if(!view)mount(source);},focus(){view?.focus();},
  replace(source:string){if(this.composing)return false;if(!view){mount(source);return true;}const scroll=view.scrollDOM.scrollTop;
    applying=true;const wasPaused=paused;paused=false;view.setState(EditorState.create({doc:source,extensions:extensions()}));this.paused(wasPaused);applying=false;view.scrollDOM.scrollTop=scroll;schedule();return true;},
  paused(value:boolean){if(view&&value!==paused){paused=value;view.dispatch({effects:readOnly.reconfigure([EditorState.readOnly.of(value),EditorView.editable.of(!value)])});}},
  previewMatches(p:PreviewReply){return Boolean(view && p.request===request && p.content===view.state.doc.toString() && !this.composing);},
  accept(p:PreviewReply){if(!this.previewMatches(p))return false;
    if (typeof p.mathCss === "string" && p.mathCss && p.mathCss !== installedMathCss) {
      if (!mathSheet) {
        mathSheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, mathSheet];
      }
      mathSheet.replaceSync(p.mathCss);
      installedMathCss = p.mathCss;
    }
    view!.dispatch({effects:projection.of(p.blocks),annotations:Transaction.addToHistory.of(false)});return true;},
  schedule,blocks:thoughtBlocks,
  destroy(){if(timer)window.clearTimeout(timer);view?.destroy();view=null;}
};
window.thoughtEditor=editor;
const fontCache=new Set<string>();
window.thoughtUI={...(window.thoughtUI||{}),groups:thoughtLauncherGroups,dateLabel:thoughtDateLabel,
  renderPin(target: HTMLElement, svg: string) {
    target.replaceChildren(DOMPurify.sanitize(svg, { RETURN_DOM_FRAGMENT: true, USE_PROFILES: { svg: true } }) ?? "");
    target.querySelector("svg")?.setAttribute("data-calendar-pin", "true");
  },
  theme(theme:ThoughtTheme){if(!theme)return;for(const key of THOUGHT_THEME_KEYS){const value=theme[key];if(typeof value==="string" && value.length<1024)document.documentElement.style.setProperty("--thought-"+key,value);}
    document.body.classList.toggle("theme-dark",theme.dark==="true");
    for(const font of theme.fontFaces||[]){const key=JSON.stringify(font);if(fontCache.has(key))continue;
      if(font.source.length>2_000_000 || Array.from(font.source.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)).some(match=>!/^data:(?:font\/|application\/(?:font|x-font))/i.test(match[2])))continue;
      try{const face=new FontFace(font.family.replace(/["']/g,""),font.source,{weight:font.weight,style:font.style});(document.fonts as FontFaceSet & {add(face:FontFace):FontFaceSet}).add(face);void face.load().catch(()=>{});fontCache.add(key);}catch{/* an unavailable font retains its fallback */}
    }
  }
};
window.addEventListener("beforeunload",()=>window.thoughtEditor.destroy());
