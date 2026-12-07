import {EditorSelection, type EditorState, type TransactionSpec} from "@codemirror/state";
import {EditorView} from "@codemirror/view";
import type {Command} from "@codemirror/view";

const item=/^(\s*)(?:[-+*]|\d+[.)])\s/;

export function thoughtListIndent(state:EditorState, outdent:boolean): TransactionSpec|null {
  const selection=state.selection.main;
  const startLine=state.doc.lineAt(selection.from), endLine=state.doc.lineAt(selection.to);
  if(!item.test(startLine.text))return null;
  const base=item.exec(startLine.text)![1].length;
  let end=endLine.number;
  // Moving one item also moves its nested items and multiline continuation.
  for(let n=end+1;n<=state.doc.lines;n++){
    const next=state.doc.line(n), text=next.text;
    if(!text.trim()){if(n<state.doc.lines && /^\s/.test(state.doc.line(n+1).text)){end=n;continue;}break;}
    const indent=/^\s*/.exec(text)![0].length;
    if(indent<=base)break;
    end=n;
  }
  const changes:{from:number;to:number;insert:string}[]=[];
  for(let n=startLine.number;n<=end;n++){
    const line=state.doc.line(n);
    if(!line.text.trim())continue;
    const spaces=/^ */.exec(line.text)![0].length;
    if(outdent){
      const count=Math.min(4,spaces);
      if(count)changes.push({from:line.from,to:line.from+count,insert:""});
    }else changes.push({from:line.from,to:line.from,insert:"    "});
  }
  return changes.length?{changes}:null;
}

export const indentThoughtList:Command=view=>{
  const transaction=thoughtListIndent(view.state,false);
  if(!transaction)return false;
  view.dispatch(transaction);
  return true;
};
export const outdentThoughtList:Command=view=>{
  const transaction=thoughtListIndent(view.state,true);
  if(!transaction)return false;
  view.dispatch(transaction);
  return true;
};

export function wrapThoughtSelection(view:EditorView,marker:string):boolean {
  if(view.state.readOnly||view.composing)return false;
  const changes: {from:number;to:number;insert:string}[]=[];
  const ranges=view.state.selection.ranges;
  for(const range of ranges) {
    const selected=view.state.sliceDoc(range.from,range.to);
    const surrounded=selected.startsWith(marker)&&selected.endsWith(marker)&&selected.length>=marker.length*2;
    changes.push({from:range.from,to:range.to,insert:surrounded?selected.slice(marker.length,-marker.length):marker+selected+marker});
  }
  if(changes.length!==1)return false;
  const {from,to}=changes[0],old=view.state.sliceDoc(from,to),wrapped=changes[0].insert;
  const anchor=from+(old&&wrapped.startsWith(marker)?marker.length:wrapped.length/2);
  view.dispatch({changes,selection:EditorSelection.cursor(anchor),scrollIntoView:true});
  return true;
}
export const boldThought:Command=view=>wrapThoughtSelection(view,"**");
export const italicThought:Command=view=>wrapThoughtSelection(view,"*");

export const completeDisplayMath:Command=view=>{
  if(view.composing||view.state.readOnly)return false;
  const selection=view.state.selection.main;
  if(!selection.empty)return false;
  const line=view.state.doc.lineAt(selection.head);
  if(line.text.trim()!=="$$"||selection.head!==line.from+line.text.indexOf("$$")+2)return false;
  view.dispatch({changes:{from:line.from,to:line.to,insert:"$$\n\n$$"},selection:EditorSelection.cursor(line.from+3),scrollIntoView:true});
  return true;
};
export const deleteThoughtPair:Command=view=>{
  if(view.composing||view.state.readOnly||!view.state.selection.main.empty)return false;
  const pos=view.state.selection.main.head,source=view.state.doc;
  if(pos<1||pos>=source.length)return false;
  const before=source.sliceString(pos-1,pos),after=source.sliceString(pos,pos+1);
  if(!["[]","()","{}", "``","$$"].includes(before+after))return false;
  view.dispatch({changes:{from:pos-1,to:pos+1}});
  return true;
};
export function thoughtPairInput(view:EditorView,from:number,to:number,insert:string):boolean {
  if(view.composing||view.state.readOnly||insert.length!==1)return false;
  const pairs:Record<string,string>={"[":"]","(":")","{":"}","`":"`","$":"$"};
  const selected=view.state.sliceDoc(from,to);
  if(insert==="*" && selected){
    view.dispatch({changes:{from,to,insert:"*"+selected+"*"},selection:EditorSelection.range(from+1,from+1+selected.length)});
    return true;
  }
  if(from===to && insert==="$" && view.state.doc.lineAt(from).text==="$$"){
    const line=view.state.doc.lineAt(from);
    if(from===line.from+1){
      view.dispatch({changes:{from:line.from,to:line.to,insert:"$$$$"},selection:EditorSelection.cursor(line.from+2)});
      return true;
    }
  }
  if(from===to && insert==="[" && view.state.sliceDoc(from-1,from+1)==="[]"){
    view.dispatch({changes:{from:from-1,to:from+1,insert:"[[]]"},selection:EditorSelection.cursor(from+1)});
    return true;
  }
  if(from===to && ["]",")","}","`","$"].includes(insert)&&view.state.sliceDoc(from,from+1)===insert) {
    view.dispatch({selection:EditorSelection.cursor(from+1)});
    return true;
  }
  const close=pairs[insert];
  if(!close)return false;
  view.dispatch({changes:{from,to,insert:insert+selected+close},selection:selected?EditorSelection.range(from+1,from+1+selected.length):EditorSelection.cursor(from+1)});
  return true;
}
