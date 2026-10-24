import test from "node:test";
import assert from "node:assert/strict";
import { thoughtFixture } from "./thought-fixture.ts";
import { loadTemporaryDrafts } from "../src/data/temporary-drafts.ts";
import { thoughtLauncherGroups, thoughtDateLabel } from "../src/thoughts/launcher.ts";
import { thoughtBlocks } from "../src/thoughts/blocks.ts";
import { parseThoughtRegistry } from "../src/thoughts/registry.ts";
import { readFileSync } from "node:fs";
const today="2026-10-08";

test("Thought desktop chrome follows Obsidian interface font, paper and restrained window elevation", () => {
  const view=readFileSync("src/thoughts/view.ts","utf8");
  const theme=readFileSync("src/thoughts/theme.ts","utf8");
  const desktop=readFileSync("src/thoughts/desktop.ts","utf8");
  const editor=readFileSync("src/thoughts/editor.ts","utf8");
  assert.match(view,/\.heading h1\{font-family:var\(--thought-uiFont/);
  assert.match(view,/header\{height:54px;flex:0 0 54px/);
  assert.match(view,/footer\{min-height:37px;height:37px/);
  assert.match(view,/background:var\(--paper\);border-top:1px solid var\(--thought-hairline\)/);
  assert.match(view,/#body \.cm-scroller\{line-height:1\.7\}/);
  assert.match(theme,/heading\.style\.fontFamily="var\(--h1-font, var\(--font-text, sans-serif\)\)"/);
  assert.match(theme,/titleFont:markdownHeadingFont/);
  assert.doesNotMatch(theme,/titleFont:settings\.smartTitleFontFamily/);
  assert.match(desktop,/frame: false, hasShadow: launcher/);
  assert.match(editor,/placeholder\("在这里写下你的思路…"\)/);
});
test("thought window menu names original Markdown and Escape respects IME and transient UI", () => {
  const view=readFileSync("src/thoughts/view.ts","utf8");
  assert.match(view, /data-action="open-plugin" role="menuitem">.*打开原文<\/button>/);
  assert.doesNotMatch(view, />在插件中打开<\/button>/);
  assert.match(view, /e\.isComposing\|\|e\.keyCode===229\|\|composing\|\|commitPending/);
  assert.match(view, /e\.defaultPrevented\|\|e\.altKey\|\|e\.ctrlKey\|\|e\.metaKey/);
  assert.match(view, /if\(!\$\('delete-confirm'\)\.hidden\)action\('delete-cancel'\)/);
  assert.match(view, /else if\(mode==='launcher'\|\|mode==='editor'\)send\('close'\)/);
});
test("Today exactly follows old picker ctime/path order; multiple historic residents survive recent truncation and reload",async()=>{
  const f=thoughtFixture();
  for(let i=0;i<13;i++){const file=f.add(`知行纪实本末/临时稿/${i<3?today:"2026-09-01"} 思论-${i}.md`);file.stat.ctime=50-i;}
  await f.workspace.initialize();const records=f.workspace.list();
  await f.workspace.setResident(records.find(r=>r.path.endsWith("思论-2.md"))!.thoughtId,true);
  for(const record of records.filter(r=>r.path.includes("2026-09-01")).slice(0,9))await f.workspace.setResident(record.thoughtId,true);
  const groups=thoughtLauncherGroups(f.workspace.list(),today);
  assert.deepEqual(groups.today.map(r=>r.path),(await loadTemporaryDrafts(f.app,today)).map(d=>d.file.path));
  assert.equal(groups.recent.length,9);assert(groups.recent.every(r=>r.resident));
  await f.workspace.shutdown();const next=f.recreate();await next.initialize();assert.equal(next.list().filter(r=>r.resident).length,10);
  assert.equal(parseThoughtRegistry(f.metadata.get(f.registry.path)!).filter(r=>r.resident).length,10);await next.shutdown();
});
test("historical ordering uses lastOpenedAt; search only weights matching residents and includes all dates",async()=>{
  const f=thoughtFixture();for(const [day,title] of [[today,"匹配今天"],["2026-10-07","匹配昨日"],["2026-08-09","无关驻留"],["2026-07-01","匹配驻留"]]) f.add(`知行纪实本末/临时稿/${day} 思论-${title}.md`);
  await f.workspace.initialize();const find=(title:string)=>f.registry.records.find(r=>r.title===title)!;
  find("匹配昨日").lastOpenedAt=500;find("匹配驻留").resident=true;find("匹配驻留").lastOpenedAt=300;find("无关驻留").resident=true;find("无关驻留").lastOpenedAt=400;
  const groups=thoughtLauncherGroups(f.workspace.list(),today,"匹配");assert.equal(groups.matches.length,3);assert.equal(groups.matches[0].title,"匹配驻留");assert(groups.matches.every(r=>r.title.includes("匹配")));
  assert.deepEqual(groups.matches.map(r=>r.title),["匹配驻留","匹配昨日","匹配今天"]);
  const recent=thoughtLauncherGroups(f.workspace.list(),today,"",3).recent;assert.deepEqual(recent.map(r=>r.title),["无关驻留","匹配驻留","匹配昨日"]);
  assert.equal(thoughtDateLabel(find("匹配昨日").path,today),"昨天");assert.equal(thoughtDateLabel(find("匹配驻留").path,today),"07-01");
  await f.workspace.shutdown();
});
test("source blocks preserve offsets and exact raw source for heading/list/quote/fences/math including CRLF and unfinished math",()=>{
  const source="# 标题\r\n\r\n- [ ] 待办\r\n- **粗体** $x^2$\r\n\r\n> 引用\r\n> 下一行\r\n\r\n```js\r\nconst x=1;\r\n\r\n```\r\n\r\n$$\r\n\\langle x\\rangle\r\n\r\n$$\r\n\r\n段落 [[思论]]";
  const blocks=thoughtBlocks(source);assert.equal(blocks.length,6);
  for(const block of blocks)assert.equal(source.slice(block.from,block.to),block.source);
  assert.match(blocks[3].source,/const x=1;\r\n\r\n```$/);assert.match(blocks[4].source,/\$\$\r\n\\langle x\\rangle\r\n\r\n\$\$$/);
  assert.equal(thoughtBlocks("$$\n第一行\n\n未完成").length,1);assert.equal(thoughtBlocks("\n\n").length,0);
});
