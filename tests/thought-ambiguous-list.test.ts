import test from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { isProvisionalSetextList, thoughtPendingListBoundary } from "../src/thoughts/ambiguous-list.ts";
import { thoughtSyntaxDecorations } from "../src/thoughts/live-markdown.ts";

function state(source:string,position=source.length) {
  return EditorState.create({doc:source,selection:EditorSelection.cursor(position),extensions:[markdown()]});
}
function headingStyle(s:EditorState){
  const iter=thoughtSyntaxDecorations(s).iter();
  while(iter.value){
    if(iter.value.spec.class?.includes("cm-thought-atxheading2"))return true;
    iter.next();
  }
  return false;
}
test("incomplete hyphen list remains visually ordinary instead of styling the preceding paragraph as a heading",()=>{
  for(const marker of ["-","- ","--","-- "]){
    const original="这是第一行\n"+marker;
    const s=state(original);
    assert.equal(syntaxTree(s).topNode.firstChild?.name,"SetextHeading2");
    assert.equal(isProvisionalSetextList(s,0,s.doc.length),true);
    assert.equal(headingStyle(s),false);
    assert.equal(s.doc.toString(),original);
  }
});
test("genuine Setext heading of three dashes retains its Markdown rendering",()=>{
  const s=state("这是第一行\n---");
  assert.equal(isProvisionalSetextList(s,0,s.doc.length),false);
  assert.equal(headingStyle(s),true);
});
test("space completing an empty list after a paragraph inserts a canonical blank line atomically",()=>{
  const before="这是第一行\n-";
  const s=state(before);
  const change=thoughtPendingListBoundary(s,before.length,before.length," ");
  assert.ok(change);
  const next=s.update(change!).state;
  assert.equal(next.doc.toString(),"这是第一行\n\n- ");
  assert.equal(next.selection.main.head,next.doc.length);
  assert.equal(syntaxTree(next).topNode.firstChild?.name,"Paragraph");
  assert.equal(headingStyle(next),false);
});
test("pasting '- ' into a fresh line creates a blank separator in the file",()=>{
  const s=state("这是一段\n");
  const spec=thoughtPendingListBoundary(s,s.doc.length,s.doc.length,"- ");
  assert.ok(spec);
  const next=s.update(spec!).state;
  assert.equal(next.doc.toString(),"这是一段\n\n- ");
  assert.equal(next.selection.main.head,next.doc.length);
});
test("existing blank separator and first-line list do not duplicate newlines",()=>{
  const first=state("-");
  assert.equal(thoughtPendingListBoundary(first,1,1," "),null);
  const blank=state("这是一段\n\n-");
  assert.equal(thoughtPendingListBoundary(blank,blank.doc.length,blank.doc.length," "),null);
});
test("entering real list content and entering dash in code do not trigger Setext repair",()=>{
  const s=state("这是一段\n- 文字");
  assert.equal(thoughtPendingListBoundary(s,s.doc.length,s.doc.length," "),null);
  const code=state("```\n上一行\n-```",8);
  assert.equal(thoughtPendingListBoundary(code,8,8," "),null);
});
test("typed hyphen without a space stays unchanged; an active heading delimiter is kept visible",()=>{
  const s=state("这是第一行\n-");
  assert.equal(thoughtPendingListBoundary(s,s.doc.length,s.doc.length,"-"),null);
  const decorations=thoughtSyntaxDecorations(s),iter=decorations.iter();
  let replaced=false;
  while(iter.value){
    if(iter.from===s.doc.length-1 && iter.value.spec.widget===undefined && !iter.value.spec.class)replaced=true;
    iter.next();
  }
  assert.equal(replaced,false);
});
