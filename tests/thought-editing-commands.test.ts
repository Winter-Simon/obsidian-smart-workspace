import test from "node:test";
import assert from "node:assert/strict";
import { EditorState, EditorSelection } from "@codemirror/state";
import { markdown, insertNewlineContinueMarkup, deleteMarkupBackward } from "@codemirror/lang-markdown";
import { thoughtListIndent, indentThoughtList, outdentThoughtList, completeDisplayMath, thoughtPairInput, boldThought, italicThought, deleteThoughtPair } from "../src/thoughts/editing-commands.ts";
import { thoughtSyntaxDecorations } from "../src/thoughts/live-markdown.ts";
import type { EditorView } from "@codemirror/view";

function editor(source:string,anchor=0,head=anchor) {
  let state=EditorState.create({doc:source,selection:EditorSelection.range(anchor,head),extensions:[markdown()]});
  const view={
    get state(){return state;},
    composing:false,
    dispatch(spec:any){state=state.update(spec).state;}
  } as unknown as EditorView;
  return {view,get text(){return state.doc.toString();},get caret(){return state.selection.main.head;},setCursor(pos:number){state=state.update({selection:{anchor:pos}}).state}};
}

test("inactive Markdown emphasis markers disappear while source and edit caret remain intact",()=>{
  const text="开始\n\n**重点** 和 *斜体*";
  const inactive=editor(text,0);
  const hidden=thoughtSyntaxDecorations(inactive.view.state);
  const regions:{from:number;to:number;type:string}[]=[];
  const cursor=hidden.iter();
  while(cursor.value){regions.push({from:cursor.from,to:cursor.to,type:cursor.value.spec.class??"replace"});cursor.next();}
  assert.ok(regions.some(x=>x.type==="replace"&&x.from===text.indexOf("**")));
  const active=editor(text,text.indexOf("重点")+1);
  const decorations=thoughtSyntaxDecorations(active.view.state),values=[] as string[];
  const iter=decorations.iter();
  while(iter.value){values.push(iter.value.spec.class??"replace");iter.next();}
  assert.equal(values.filter(x=>x==="replace").length,2); // The separate italic segment stays folded.
  assert.equal(inactive.text,active.text);
});

test("Tab indents selected list subtree, Shift+Tab reverses it without changing sibling",()=>{
  const source="1. 一级\n    - 二级\n        - 三级\n2. 平级";
  const e=editor(source,source.indexOf("一级"));
  assert.equal(indentThoughtList(e.view),true);
  assert.equal(e.text,"    1. 一级\n        - 二级\n            - 三级\n2. 平级");
  assert.equal(outdentThoughtList(e.view),true);
  assert.equal(e.text,source);
});

test("ordinary Tab outside a list yields to CodeMirror fallback",()=>{
  const state=EditorState.create({doc:"普通文字",extensions:[markdown()]});
  assert.equal(thoughtListIndent(state,false),null);
});

test("Enter on Markdown list continues numbering and exits empty items",()=>{
  const a=editor("1. 首项",5);
  assert.equal(insertNewlineContinueMarkup(a.view),true);
  assert.match(a.text,/\n2\. /);
  const b=editor("- ",2);
  assert.equal(insertNewlineContinueMarkup(b.view),true);
  assert.equal(b.text,"");
});

test("formula dollar pair and display math Enter completion preserve caret",()=>{
  const e=editor("",0);
  assert.equal(thoughtPairInput(e.view,0,0,"$"),true);
  assert.equal(e.text,"$$");assert.equal(e.caret,1);
  assert.equal(thoughtPairInput(e.view,1,1,"$"),true);
  assert.equal(e.text,"$$$$");assert.equal(e.caret,2);
  const display=editor("$$",2);
  assert.equal(completeDisplayMath(display.view),true);
  assert.equal(display.text,"$$\n\n$$");
  assert.equal(display.caret,3);
});

test("Markdown pairs auto-complete, skip matching closer, and backspace removes empty pair",()=>{
  const e=editor("",0);
  assert.equal(thoughtPairInput(e.view,0,0,"["),true);
  assert.equal(e.text,"[]");assert.equal(e.caret,1);
  assert.equal(thoughtPairInput(e.view,1,1,"["),true);
  assert.equal(e.text,"[[]]");assert.equal(e.caret,2);
  assert.equal(thoughtPairInput(e.view,2,2,"]"),true);
  assert.equal(e.caret,3);
  const b=editor("[]",1);
  assert.equal(deleteThoughtPair(b.view),true);
  assert.equal(b.text,"");
});

test("Ctrl+B and Ctrl+I wrap a selection, never only change rendered text",()=>{
  const a=editor("文本",0,2);
  assert.equal(boldThought(a.view),true);
  assert.equal(a.text,"**文本**");
  const b=editor("文字",0,2);
  assert.equal(italicThought(b.view),true);
  assert.equal(b.text,"*文字*");
});
