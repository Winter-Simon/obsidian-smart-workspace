import test from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { thoughtPreviewPieces } from "../src/thoughts/preview-pieces.ts";
import { thoughtSyntaxDecorations, thoughtLinkAt } from "../src/thoughts/live-markdown.ts";

test("unordered list markers display bullet widgets at each nested level; raw Markdown is unchanged",()=>{
  const source="正文\n\n- 一级\n    + 二级\n        * 三级\n\n1. 有序\n2. 有序";
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  const iter=thoughtSyntaxDecorations(state).iter();
  const bullets:{from:number;level:number;char:string}[]=[];
  while(iter.value){
    const widget=iter.value.spec.widget;
    if(widget && widget.constructor.name==="BulletMarkerWidget")
      bullets.push({from:iter.from,level:widget.level,char:source.slice(iter.from,iter.to)});
    iter.next();
  }
  assert.deepEqual(bullets.map(x=>x.level),[1,2,3]);
  assert.deepEqual(bullets.map(x=>x.char),["-","+","*"]);
  assert.equal(bullets.some(x=>source.slice(x.from).startsWith("1.")),false);
  assert.equal(state.doc.toString(),source);
});

test("editing an unordered list item shows the source marker only in the active line",()=>{
  const source="- 第一条\n- 第二条";
  const state=EditorState.create({doc:source,selection:{anchor:source.indexOf("第二条")+1},extensions:[markdown()]});
  const itr=thoughtSyntaxDecorations(state).iter(),positions:number[]=[];
  while(itr.value){if(itr.value.spec.widget?.constructor.name==="BulletMarkerWidget")positions.push(itr.from);itr.next();}
  assert.deepEqual(positions,[0]);
});

test("task list uses its checkbox and no duplicate bullet",()=>{
  const source="- [ ] 未完成\n- [x] 已完成\n- 普通";
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  const itr=thoughtSyntaxDecorations(state).iter(),bullets:number[]=[];
  while(itr.value){if(itr.value.spec.widget?.constructor.name==="BulletMarkerWidget")bullets.push(itr.from);itr.next();}
  assert.deepEqual(bullets,[source.indexOf("- 普通")]);
});

test("source-like Markdown in a fenced code block is not a bullet widget",()=>{
  const source="\`\`\`md\n- not a list\n\`\`\`\n\n- actual";
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  const itr=thoughtSyntaxDecorations(state).iter(),bullets:number[]=[];
  while(itr.value){if(itr.value.spec.widget?.constructor.name==="BulletMarkerWidget")bullets.push(itr.from);itr.next();}
  assert.deepEqual(bullets,[source.indexOf("- actual")]);
});


function nativeStyles(source:string) {
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  const found:{from:number;to:number;className:string}[]=[];
  const iterator=thoughtSyntaxDecorations(state).iter();
  while(iterator.value) {
    found.push({from:iterator.from,to:iterator.to,className:iterator.value.spec.class??""});
    iterator.next();
  }
  return found;
}

test("large ordered list and nested Markdown paragraphs never become HTML replacements",()=>{
  const source="# 思路\n\n1. 第一条长文字 **加粗**\n2. 第二条继续输入 111 22\n   - 子列表\n\n> 引用\n\n最后一段";
  assert.deepEqual(thoughtPreviewPieces(source),[]);
  const styles=nativeStyles(source);
  assert.ok(styles.some(x=>x.className==="cm-thought-atxheading1"));
  assert.ok(styles.filter(x=>x.className.includes("cm-thought-list")).length>=3);
  assert.ok(styles.some(x=>x.className==="cm-thought-strong"));
  assert.ok(styles.some(x=>x.className.includes("cm-thought-quote")));
});

test("native lists remain styled after keystrokes, undo and cursor moves without switching block widgets",()=>{
  const original="1. 第一条\n2. 第二条 111\n3. 第三条";
  let state=EditorState.create({doc:original,extensions:[markdown()]});
  for (const position of [original.indexOf("111")+3, original.indexOf("第一条")+2, original.length]) {
    const update=state.update({selection:{anchor:position},changes:{from:position,insert:"2"}});
    state=update.state;
    assert.deepEqual(thoughtPreviewPieces(state.doc.toString()),[]);
    assert.ok(thoughtSyntaxDecorations(state).size>0);
  }
});

test("inline TeX renders only its own span, not the entire paragraph",()=>{
  const source="玻尔理论 $E_n=-13.6/n^2$ 和 $\\alpha+\\beta$ 的关系";
  const pieces=thoughtPreviewPieces(source);
  assert.equal(pieces.length,2);
  assert.deepEqual(pieces.map(x=>x.kind),["inline","inline"]);
  assert.deepEqual(pieces.map(x=>x.source),["$E_n=-13.6/n^2$","$\\alpha+\\beta$"]);
  assert.equal(pieces[0].from,source.indexOf("$"));
});

test("escaped dollar signs and inline code cannot trigger mathematical preview",()=>{
  const source="价格 \\$5，普通 `$x^2$`，双符号 $$，以及 $y$。";
  assert.deepEqual(thoughtPreviewPieces(source).map(x=>x.source),["$y$"]);
});

test("display TeX and Markdown table each render as an isolated block",()=>{
  const source="段落不动\n\n$$\nE=mc^2\n$$\n\n| 项 | 值 |\n| --- | --- |\n| A | 2 |\n\n列表仍可输入\n- 1";
  const pieces=thoughtPreviewPieces(source);
  assert.deepEqual(pieces.map(x=>x.kind),["block","block"]);
  assert.match(pieces[0].source,/^\$\$/);
  assert.match(pieces[1].source,/\| --- \| --- \|/);
  assert.equal(pieces[1].source.endsWith("列表仍可输入"),false);
});

test("code fences stay editable source and suppress false math and table widgets",()=>{
  const source="```markdown\n$not-math$\n| H | V |\n| --- | --- |\n```\n\n外部 $E$";
  assert.deepEqual(thoughtPreviewPieces(source).map(x=>x.source),["$E$"]);
  assert.ok(nativeStyles(source).some(x=>x.className.includes("cm-thought-codeblock")));
});

test("multiline Chinese paragraphs and IME intermediates remain native lines",()=>{
  const source="这里是很长的中文内容\n还没输入完成的拼音\n最后一行\n\n- 待审思论";
  for (const partial of ["zh","中文","中文试","中文输入完成"]) {
    const current=source.replace("拼音","拼音"+partial);
    assert.deepEqual(thoughtPreviewPieces(current),[]);
  }
});

test("Ctrl+click targets are preserved on native Markdown and wikilinks",()=>{
  const source="阅读 [论文](https://example.com/a) 和 [[物理学笔记|别名]]";
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  assert.equal(thoughtLinkAt(state,source.indexOf("论文")),"https://example.com/a");
  assert.equal(thoughtLinkAt(state,source.indexOf("物理学笔记")),"物理学笔记");
  assert.equal(thoughtLinkAt(state,source.indexOf("阅读")),null);
});
test("Obsidian-style wikilinks and highlights are visualized without touching Markdown source",()=>{
  const source="正文\n\n[[物理笔记|笔记]] 包含 ==关键概念==";
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  const styles=thoughtSyntaxDecorations(state),spans:{from:number;to:number;type:string}[]=[];
  const iter=styles.iter();
  while(iter.value){spans.push({from:iter.from,to:iter.to,type:iter.value.spec.class??"replace"});iter.next();}
  assert.ok(spans.some(x=>x.from===source.indexOf("[[")&&x.type==="replace"));
  assert.ok(spans.some(x=>x.type==="cm-thought-highlight"));
  assert.equal(state.doc.toString(),source);
});

test("code spans and code fences never conceal fake wikilinks or highlights",()=>{
  const source="`[[not-link]]`\n\n```md\n==not-highlight==\n```";
  const state=EditorState.create({doc:source,extensions:[markdown()]});
  const iter=thoughtSyntaxDecorations(state).iter();const segments:{from:number;type:string}[]=[];
  while(iter.value){segments.push({from:iter.from,type:iter.value.spec.class??"replace"});iter.next();}
  assert.equal(segments.some(x=>x.from===source.indexOf("[[")&&x.type==="replace"),false);
  assert.equal(segments.some(x=>x.from===source.indexOf("==")&&["replace","cm-thought-highlight"].includes(x.type)),false);
});

test("single-line display math is an isolated projection and its raw source stays intact",()=>{
  const source="开始\n\n$$\\alpha+\\beta$$\n\n结束";
  const parts=thoughtPreviewPieces(source);
  assert.equal(parts.length,1);
  assert.equal(parts[0].kind,"block");
  assert.equal(parts[0].source,"$$\\alpha+\\beta$$");
  assert.equal(source.slice(parts[0].from,parts[0].to),parts[0].source);
});
test("inactive Obsidian tasks use a scoped checkbox widget, active line keeps raw Markdown",()=>{
  const source="前言\n\n- [x] 已完成\n- [ ] 未完成";
  const first=source.indexOf("[x]"),second=source.indexOf("[ ]");
  const hidden=EditorState.create({doc:source,extensions:[markdown()]});
  const spans:{from:number;widget:boolean}[]=[];
  const iter=thoughtSyntaxDecorations(hidden).iter();
  while(iter.value){spans.push({from:iter.from,widget:Boolean(iter.value.spec.widget)});iter.next();}
  assert.ok(spans.some(s=>s.from===first && s.widget));
  assert.ok(spans.some(s=>s.from===second && s.widget));
  const active=EditorState.create({doc:source,selection:{anchor:first+1},extensions:[markdown()]});
  const next=thoughtSyntaxDecorations(active).iter();
  let firstVisible=true;
  while(next.value){if(next.from===first&&next.value.spec.widget)firstVisible=false;next.next();}
  assert.equal(firstVisible,true);
  assert.equal(active.doc.toString(),source);
});
