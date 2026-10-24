// Real Plugin.setWorkspaceLevel -> refreshHomepage -> renderHomepage, real Todo disclosure.
// Host APIs / data reads are fixtures; route methods and renderers are production code.
// node tests/route-shell-browser.mjs <playwright module> <obsidian.asar> [--diagnose]
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'esbuild';
const require=createRequire(import.meta.url);
const {chromium}=require(process.argv[2]);
const diagnose=process.argv.includes('--diagnose');
const hostAblation=process.argv.includes('--host-ablation');
const out='.qa-artifacts/route-shell';mkdirSync(out,{recursive:true});
const archive=readFileSync(process.argv[3]);
const header=JSON.parse(archive.subarray(16,16+archive.readUInt32LE(12)).toString());
const offset=8+archive.readUInt32LE(4);
const findCss=files=>Object.entries(files).flatMap(([name,e])=>e.files?findCss(e.files):name==='app.css'?[e]:[]);
const cssEntry=findCss(header.files)[0];assert.ok(cssEntry);
const hostCss=archive.subarray(offset+Number(cssEntry.offset),offset+Number(cssEntry.offset)+cssEntry.size).toString();
const css=readFileSync(process.argv.includes('--baseline')?`${out}/source-before/styles.css`:'styles.css','utf8');
const mocks={
 'workspace':`export async function loadProjectDispatchData(){await globalThis.fixtureDelay();return globalThis.dispatchData} export async function loadProjectWorkspaceData(){await globalThis.fixtureDelay();return {projects:[],projectTree:[]}}`,
 'diary':`export async function readTodosForDate(){return globalThis.dispatchData.todos} export async function loadDiaryOverviewDate(){return {recordRaw:'',thoughts:[]}}`,
 'calendar-index':`export function calendarIndexFor(){return {snapshot:async()=>{await globalThis.fixtureDelay();return new Map()}}}`,
 'diary-index':`export function diaryIndexFor(){return {entries:async()=>[]}}`,
 'daily-sidecar':`export async function listDailySidecarDates(){return []} export async function readDailySidecar(){return null}`,
 'daily-todo-store':`export async function readDailyTodoInstances(){return []}`,
 'projects':`export async function loadProjects(){return []}`,
 'weekly-focus':`export async function loadWeeklyPlan(app,date){return {weekStart:date,note:'按计划推进。',entries:[]}}`
};
const bundle=await build({
 stdin:{contents:`export {default as SmartHomepagePlugin} from './src/main.ts';`,resolveDir:process.cwd(),loader:'ts'},
 bundle:true,write:false,format:'iife',globalName:'fixture',external:['fs','path','os','electron','node:*'],
 alias:{obsidian:resolve('tests/obsidian-shim.mjs')},
 plugins:[{name:'route-fixture',setup(b){
  b.onResolve({filter:/^\.\.\/data\//},args=>{
   const key=args.path.split('/').at(-1);const file=args.importer.split(/[\\/]/).at(-1);
   if((file==='homepage.ts'&&key==='workspace')||(file==='calendar.ts'&&key in mocks)||(file==='projects.ts'&&key==='weekly-focus'))return {path:key,namespace:'data-fixture'};
  });
  b.onLoad({filter:/.*/,namespace:'data-fixture'},args=>({contents:mocks[args.path],loader:'js'}));
  b.onLoad({filter:/obsidian-shim\.mjs$/},args=>({contents:readFileSync(args.path,'utf8').replace('export class Plugin {}',`export class Plugin { constructor(app,manifest){this.app=app;this.manifest=manifest} registerDomEvent(el,name,fn,options){el.addEventListener(name,fn,options)} registerEvent(){} registerInterval(){} }`).replace('export function setIcon() {}',`export function setIcon(el){el.innerHTML='<svg class="svg-icon" viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" fill="none"><path d="M4 12h16M12 4v16"/></svg>'} export function getIcon(){return null} export function getIconIds(){return []} export function stringifyYaml(){throw new Error('Unexpected YAML write')}`),loader:'js'}));
  // Instrument commit boundaries without changing their scheduling or production methods.
  b.onLoad({filter:/src[\\/]render[\\/]homepage\.ts$/},args=>({contents:readFileSync(args.path,'utf8')
   .replace('shell.replaceChildren(...Array.from(content.childNodes));',`globalThis.routeProbe?.('before-commit'); shell.replaceChildren(...Array.from(content.childNodes)); globalThis.routeProbe?.('children-committed');`)
   .replace('shell.dataset.smartWorkspaceLevel = level;',`shell.dataset.smartWorkspaceLevel = level; globalThis.routeProbe?.('dataset-committed');`)
   .replace('if (level === "statistics" || level === "journey") plugin.markPrimaryRouteFresh();',`globalThis.routeProbe?.('header-patched'); if (level === "statistics" || level === "journey") plugin.markPrimaryRouteFresh();`),loader:'ts'}));
 }}]
});
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=OverlayScrollbar']});
const results=[];
try {
 for(const [width,height,theme,showHeader] of [[3840,2160,'light',false],[2560,1440,'light',false],[1920,1080,'light',false],[1366,800,'light',false],[1024,800,'light',false],[700,800,'light',false],[420,900,'dark',false],[1366,800,'dark',false],[1366,800,'light',true],[700,800,'light',true],[420,900,'dark',true]]) {
  const page=await browser.newPage({viewport:{width,height},reducedMotion:'no-preference'});
  const errors=[];page.on('pageerror',e=>errors.push(e.stack));
  await page.clock.setFixedTime(new Date('2026-10-01T12:00:00+08:00'));
  // ItemView.contentEl IS .view-content. Do not insert the fictitious nested root.
  await page.setContent(`<body class="theme-${theme} is-frameless is-hidden-frameless ${showHeader?'show-view-header':''}"><div id="leaf" class="workspace-leaf mod-active" style="position:fixed;inset:0;width:100%;height:100%"><div class="workspace-leaf-content" data-type="smart-workspace-view"><div class="view-header"><div class="view-header-title-container"><div class="view-header-title">Smart WorkSpace</div></div></div><div id="root" class="view-content"></div></div></div></body>`);
  await page.addStyleTag({content:hostCss});await page.addStyleTag({content:css});
  if(hostAblation)await page.addStyleTag({content:'.workspace-leaf-content[data-type="smart-workspace-view"] > .view-content.smart-homepage-root{flex:1 1 0;min-height:0;height:auto}'});
  // Runtime-only external modules must never be needed for a read-only UI fixture.
  await page.addScriptTag({content:`globalThis.require=name=>new Proxy({}, {get:()=>()=>{throw new Error('Unexpected native call '+name)}});`});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(async()=>{
   HTMLElement.prototype.createEl=function(tag,options={}){if(typeof options==='string')options={cls:options};const e=document.createElement(tag);if(options.cls)e.className=options.cls;if(options.text!==undefined)e.textContent=options.text;for(const [k,v]of Object.entries(options.attr||{}))e.setAttribute(k,v);if(options.type)e.setAttribute('type',options.type);this.append(e);return e};
   for(const [name,tag]of[['createDiv','div'],['createSpan','span']])HTMLElement.prototype[name]=function(options){return this.createEl(tag,options)};
   HTMLElement.prototype.addClass=function(...names){this.classList.add(...names)};HTMLElement.prototype.removeClass=function(...names){this.classList.remove(...names)};HTMLElement.prototype.removeClasses=function(names){this.classList.remove(...names)};HTMLElement.prototype.toggleClass=function(name,on){this.classList.toggle(name,on)};
   HTMLElement.prototype.setAttr=function(k,v){this.setAttribute(k,v)};HTMLElement.prototype.setAttrs=function(attrs){for(const[k,v]of Object.entries(attrs))this.setAttribute(k,v)};HTMLElement.prototype.getAttr=function(k){return this.getAttribute(k)};HTMLElement.prototype.setText=function(t){this.textContent=t};HTMLElement.prototype.empty=function(){this.replaceChildren()};HTMLElement.prototype.detach=function(){this.remove()};
   globalThis.fixtureDelay=()=>new Promise(resolve=>setTimeout(resolve,35));
   const root=document.querySelector('#root');const file={path:'日记/2026-10-01.md',basename:'2026-10-01'};
   const todos=Array.from({length:3},(_,i)=>({file,line:i*40,text:`长内容验收待办 ${i+1}`,stableId:`task-${i}`,source:'ordinary',completed:false,important:true,description:'真实待办展开路径',children:Array.from({length:24},(_,j)=>({file,line:i*40+j+1,stableId:`child-${i}-${j}`,text:`子待办 ${i+1}.${j+1} — 完成具体步骤并记录结果`,completed:false}))}));
   globalThis.dispatchData={todos,projects:[],projectTree:[],projectActions:[],recordSupervisions:[],mainline:null,diaryStatus:{closed:false},report:{closed:false}};
   const app={workspace:{activeLeaf:{view:{containerEl:document.querySelector('#leaf')}},getLeavesOfType:()=>[]},vault:{getAbstractFileByPath:()=>null,adapter:{exists:async()=>false,read:async()=>''}}};
   globalThis.p=new fixture.SmartHomepagePlugin(app,{id:'smart-workspace',version:'0.24.14'});
   p.settings.feedbackEnabled=false;p.settings.achievementEnabled=false;
   p.focusCoordinator={controller:{active:null,store:{history:async()=>[]}},plan:()=>({mode:'pomodoro',workMinutes:25,breakMinutes:5})};
   // Achievement cache is already loaded: no unrelated background writes/reads.
   p.lastAchievementWorkspace={};p.achievementWorkspaceDirty=false;
   p.registerRoot(root);await p.refreshHomepage();
   const rail=root.querySelector('.sws-workspace-rail');
   const nodes=()=>({view:document.querySelector('.view-content'),root,body:root.querySelector('.sws-workspace-body'),main:root.querySelector('.sws-workspace-main'),rail:root.querySelector('.sws-workspace-rail'),header:root.querySelector('.smart-homepage-header'),actions:root.querySelector('.sws-header-actions'),content:root.querySelector('.smart-workspace-content'),detail:root.querySelector('.smart-homepage-todo-detail'),detailInner:root.querySelector('.sws-todo-detail-motion-inner')});
   const measure=el=>{if(!el)return null;const c=getComputedStyle(el),r=el.getBoundingClientRect();return {rect:r.toJSON(),clientWidth:el.clientWidth,clientHeight:el.clientHeight,scrollWidth:el.scrollWidth,scrollHeight:el.scrollHeight,scrollTop:el.scrollTop,overflow:c.overflow,overflowX:c.overflowX,overflowY:c.overflowY,height:c.height,minHeight:c.minHeight,maxHeight:c.maxHeight,display:c.display,flex:c.flex,flexDirection:c.flexDirection,gridTemplateColumns:c.gridTemplateColumns,scrollbarGutter:c.scrollbarGutter,position:c.position,boxSizing:c.boxSizing,padding:c.padding}};
   globalThis.takeSnapshot=phase=>({phase,time:performance.now(),requested:p.workspaceLevel,painted:root.querySelector('.smart-workspace-content')?.dataset.smartWorkspaceLevel,sameRail:rail===root.querySelector('.sws-workspace-rail'),active:root.querySelector('.sws-workspace-rail [aria-current="page"]')?.dataset.smartWorkspaceNav,pending:root.querySelector('.sws-workspace-rail .is-pending')?.dataset.smartWorkspaceNav,nodes:Object.fromEntries(Object.entries(nodes()).map(([k,e])=>[k,measure(e)])),actionsButtons:[...root.querySelectorAll('.sws-header-actions > button')].map(measure),icons:[...root.querySelectorAll('.sws-workspace-rail button')].map(el=>({id:el.dataset.smartWorkspaceNav,button:measure(el),svg:measure(el.querySelector('svg'))}))});
   globalThis.frames=[];globalThis.routeProbe=phase=>frames.push(takeSnapshot(phase));
   globalThis.captureRoute=async next=>{frames=[];let running=true;const sample=()=>{if(!running)return;frames.push(takeSnapshot('rAF'));requestAnimationFrame(sample)};frames.push(takeSnapshot('before-navigation'));requestAnimationFrame(sample);await p.setWorkspaceLevel(next);for(let i=0;i<12;i++)await new Promise(requestAnimationFrame);running=false;frames.push(takeSnapshot('settled'));return frames};
  });
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,250)));
  const before=await page.evaluate(()=>takeSnapshot('todo-collapsed'));
  const buttons=page.locator('.sws-todo-disclosure');assert.equal(await buttons.count(),3);
  await page.getByRole('button',{name:'展开全部子待办',exact:true}).click();
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,220)));
  const expanded=await page.evaluate(()=>takeSnapshot('todo-expanded'));
  const ablations=[];
  if(diagnose)for(const [name,patch]of[
   ['main-min-auto','.sws-workspace-main{min-height:auto}'],
   ['body-intrinsic','.sws-workspace-body{flex:1 0 auto;min-height:auto}'],
   ['document-flow','.sws-workspace-body{flex:1 0 auto;min-height:auto}.sws-workspace-main{min-height:auto}']
  ]){const style=await page.addStyleTag({content:patch});ablations.push({name,snapshot:await page.evaluate(()=>takeSnapshot('ablation'))});await style.evaluate(el=>el.remove());}
  await page.locator('.view-content').evaluate(el=>{el.scrollTop=el.scrollHeight});
  const bottom=await page.evaluate(()=>({snapshot:takeSnapshot('scroll-bottom'),last:[...document.querySelectorAll('.smart-homepage-subtodo')].at(-1)?.getBoundingClientRect().toJSON(),lastText:[...document.querySelectorAll('.smart-homepage-subtodo')].at(-1)?.textContent}));
  for(const snapshot of [before,expanded,bottom.snapshot]){
   for(const key of ['root','main','content']){
    const node=snapshot.nodes[key];if(!node)continue;
    assert.ok(node.scrollWidth<=node.clientWidth+1,JSON.stringify({width,height,theme,showHeader,phase:snapshot.phase,key,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth}));
   }
  }
  await page.screenshot({path:`${out}/todo-${diagnose?'before':'after'}-${width}.png`});
  await page.locator('.view-content').evaluate(el=>{el.scrollTop=0});
  const routes=[];
  for(const [from,to]of[['dispatch','calendar'],['calendar','dispatch'],['week','calendar'],['projects','calendar']]){
   if(await page.evaluate(()=>p.workspaceLevel)!==from)await page.evaluate(level=>p.setWorkspaceLevel(level),from);
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
   routes.push({from,to,frames:await page.evaluate(level=>captureRoute(level),to)});
  }
  const report={width,height,theme,showHeader,before,expanded,ablations,bottom,routes,errors};results.push(report);
  writeFileSync(`${out}/${hostAblation?'host-ablation':diagnose?'before':'after'}-${width}-${theme}${showHeader?'-header':''}.json`,JSON.stringify(report,null,2));
  console.log(JSON.stringify({width,theme,errors,heights:Object.fromEntries(['view','body','main','content','detail'].map(k=>[k,[before.nodes[k]?.rect.height,expanded.nodes[k]?.rect.height,expanded.nodes[k]?.scrollHeight]])),routes:routes.map(r=>({from:r.from,to:r.to,frames:r.frames.filter(f=>f.phase!=='rAF').map(f=>({phase:f.phase,nodes:Object.fromEntries(['view','body','main','rail','header','actions'].map(k=>[k,{x:f.nodes[k]?.rect.x,y:f.nodes[k]?.rect.y,width:f.nodes[k]?.rect.width,height:f.nodes[k]?.rect.height}]))}))}))}));
  for(const route of routes){
   const base=route.frames[0];
   const pendingFrame=route.frames.find(frame=>frame.pending===route.to);
   assert.ok(pendingFrame,JSON.stringify({width,height,theme,showHeader,route:route.from+'->'+route.to,reason:'missing pending feedback',frames:route.frames.map(frame=>({phase:frame.phase,active:frame.active,pending:frame.pending,painted:frame.painted}))}));
   assert.equal(pendingFrame.active,route.from,'aria-current must remain on painted route until commit');
   assert.equal(route.frames.at(-1)?.pending,undefined,'pending must clear after commit');
   for(const frame of route.frames){
    for(const key of ['view','rail','main','header','actions']){
     const a=base.nodes[key]?.rect,b=frame.nodes[key]?.rect;if(!a||!b)continue;
     assert.ok(Math.abs(a.x-b.x)<=0.5&&Math.abs(a.y-b.y)<=0.5,JSON.stringify({width,height,theme,showHeader,route:route.from+'->'+route.to,phase:frame.phase,key,before:{x:a.x,y:a.y},after:{x:b.x,y:b.y}}));
    }
   }
  }
  assert.deepEqual(errors,[]);
  await page.close();
 }
}finally{await browser.close()}
