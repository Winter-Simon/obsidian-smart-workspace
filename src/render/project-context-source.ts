import { commonmarkLanguage } from '@codemirror/lang-markdown';
import type { CachedMetadata } from 'obsidian';
import { projectMarkdownBlocks } from './project-markdown/blocks';

export interface SourceBlock { el:HTMLElement; from:number; to:number; source:string }
// The native renderer owns the entire preview (including embeds, footnotes and
// plugin postprocessors). Pair only top-level sections, never embedded children.
export function editableBlocks(host:HTMLElement, raw:string, start:number, cache:CachedMetadata|null) {
  const roots=Array.from(host.children,child=>child as HTMLElement);
  const sections=cache?.sections?.filter(s=>s.type!=='yaml' && s.position.start.offset>=start && s.position.end.offset<=raw.length);
  const ranges=sections?.length ? sections.map(s=>({from:s.position.start.offset,to:s.position.end.offset})) :
    projectMarkdownBlocks(raw.slice(start)).map(s=>({from:start+s.from,to:start+s.to}));
  const result=new Map<HTMLElement,SourceBlock>();
  if(roots.length!==ranges.length)return result; // ambiguous renderer/metadata: read natively
  roots.forEach((root,i)=>{
    const el=root.matches('p,h1,h2,h3,h4,h5,h6,ol,ul')?root:root.firstElementChild as HTMLElement|null;
    if(!el || !el.matches('p,h1,h2,h3,h4,h5,h6,ol,ul') ||
       el.closest('.internal-embed,.callout') || el.querySelector('img,iframe,.internal-embed,.math,button,input,table,svg:not(.collapse-icon svg)'))return;
    const {from,to}=ranges[i];
    if(from<start || to<from || to>raw.length)return;
    result.set(el,{el,from,to,source:raw.slice(from,to)});
  });
  return result;
}

// Decode only the clicked section. Validate the entire visible character stream
// before translating a text node boundary. Never search for the clicked word
// in the note: repeated labels and hidden link destinations are not coordinates.
export function characterMap(block:SourceBlock) {
  const source=block.source.replace(/\r\n/g,'\n'),hidden=new Uint8Array(source.length);
  const hide=(from:number,to:number)=>hidden.fill(1,from,to);
  commonmarkLanguage.parser.parse(source).iterate({enter(n){
    if(['HeaderMark','ListMark','EmphasisMark','CodeMark','LinkMark','URL','LinkTitle'].includes(n.name))hide(n.from,n.to);
    if(n.name==='Escape')hide(n.from,n.from+1);
  }});
  for(const m of source.matchAll(/\[\[([^\]\n]+)\]\]/g)){
    const [target,alias]=m[1].split('|'),label=(alias??target).trim();
    const lo=m.index+2+(alias===undefined?0:target.length+1)+(alias??target).indexOf(label);
    hide(m.index,lo);hidden.fill(0,lo,lo+label.length);hide(lo+label.length,m.index+m[0].length);
  }
  const positions:number[]=[];
  for(let i=0;i<source.length;i++)if(!hidden[i] && !/\s/.test(source[i]))positions.push(i);
  const doc=block.el.ownerDocument,walker=doc.createTreeWalker(block.el,4), mapped=new WeakMap<Node,number[]>();
  let index=0;
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(node.parentElement?.closest('[aria-hidden="true"],.list-bullet,.list-collapse-indicator,.heading-collapse-indicator'))continue;
    const value=node.nodeValue!,offsets:number[]=[];
    if(!value)continue;
    for(let j=0;j<value.length;j++){
      let pos=positions[index];
      if(/\s/.test(value[j])){
        const prev=j?offsets[j-1]+1:(positions[index-1]??-1)+1;
        // Prefer actual source whitespace between the two displayed letters.
        pos=prev;while(pos<(positions[index]??source.length) && (hidden[pos]||!/\s/.test(source[pos])))pos++;
        offsets.push(Math.min(pos,positions[index]??source.length));continue;
      }
      if(pos===undefined || source[pos]!==value[j])return null;
      offsets.push(pos);index++;
    }
    offsets.push(Math.min(source.length,(offsets.at(-1)??-1)+1));mapped.set(node,offsets);
  }
  return index===positions.length?(node:Node,offset:number,afterInk=false)=>{
    let pos=mapped.get(node)?.[offset];if(pos===undefined)return null;
    // To the right of the visible run, insert outside its closing markup.
    if(afterInk)while(pos<source.length && hidden[pos] && source[pos]!=='\n')pos++;
    return pos;
  }:null;
}

export function pointRange(doc:Document,x:number,y:number):Range|null {
  const caret = doc.caretPositionFromPoint?.(x, y);
  if (!caret) return null;
  const range = doc.createRange();
  range.setStart(caret.offsetNode, caret.offset);
  range.collapse(true);
  return range;
}
