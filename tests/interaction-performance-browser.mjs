// Production renderers + installed Obsidian CSS, deterministic synthetic data/IO.
// node tests/interaction-performance-browser.mjs <playwright> <obsidian.asar> [--ref=COMMIT]
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve, relative } from 'node:path';
import { build } from 'esbuild';
const require = createRequire(import.meta.url), { chromium } = require(process.argv[2]);
const ref = process.argv.find(x => x.startsWith('--ref='))?.slice(6);
const read = path => ref ? execFileSync('git', ['show', `${ref}:${relative(process.cwd(), resolve(path)).replaceAll('\\', '/')}`], {encoding:'utf8',maxBuffer:8e6}) : readFileSync(path,'utf8');
const out = resolve('.qa-artifacts/performance-20261018'); mkdirSync(out,{recursive:true});
const archive = readFileSync(process.argv[3]), header=JSON.parse(archive.subarray(16,16+archive.readUInt32LE(12))), offset=8+archive.readUInt32LE(4);
const findCss=files=>Object.entries(files).flatMap(([name,e])=>e.files?findCss(e.files):name==='app.css'?[e]:[]);
const cssEntry=findCss(header.files)[0], hostCss=archive.subarray(offset+Number(cssEntry.offset),offset+Number(cssEntry.offset)+cssEntry.size).toString();
writeFileSync(`${out}/app.css`,hostCss);
const calendarMocks={
 'diary':"export async function readTodosForDate(){return globalThis.d.todos} export async function loadDiaryOverviewDate(){return {recordRaw:'',thoughts:[]}}",
 'calendar-index':"export function calendarIndexFor(){return {snapshot:async()=>new Map()}}",
 'diary-index':"export function diaryIndexFor(){return {entries:async()=>[]}}",
 'daily-sidecar':"export async function listDailySidecarDates(){return []} export async function readDailySidecar(){return null}",
 'daily-todo-store':"export async function readDailyTodoInstances(){return []}",
 'projects':"export async function loadProjects(){return []}",
 'workspace':"export async function loadProjectWorkspaceData(){return {projects:[],projectTree:[]}}"
};
const bundle=await build({stdin:{contents:`export {default as Plugin} from './src/main.ts'; export {renderDispatchModule} from './src/render/workspace.ts'; export {installWorkspacePageScrollbar} from './src/render/page-scrollbar.ts'; export {renderProjectOverviewV2,renderProjectThoughts,renderDossier} from './src/render/dossier.ts'; export {renderHomepage} from './src/render/homepage.ts'; export {renderStatistics} from './src/render/statistics.ts'; export {renderCalendarWorkspace,disposeCalendarWorkspace} from './src/render/calendar.ts'; export {buildProjectMigrationSnapshot, readProjectSidecar} from './src/data/project-storage.ts'; export {parseProjectTodoMarkdown} from './src/data/project-progress.ts';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'iife',globalName:'fixture',external:['fs','path','os','electron','node:*'],alias:{obsidian:resolve('tests/obsidian-shim.mjs')},plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/^\.\.\/data\//},args=>{const key=args.path.split('/').at(-1),file=args.importer.split(/[\\/]/).at(-1);if(file==='calendar.ts'&&key in calendarMocks)return {path:key,namespace:'calendar-data'}});
 b.onLoad({filter:/.*/,namespace:'calendar-data'},args=>({contents:calendarMocks[args.path],loader:'js'}));
 b.onLoad({filter:/obsidian-shim\.mjs$/},a=>({contents:readFileSync(a.path,'utf8').replace('export class Plugin {}','export class Plugin { constructor(app,manifest){this.app=app;this.manifest=manifest} }').replace('this.message = message;', 'this.message = message; globalThis.notices?.push(message);').replace(/export class Menu \{\s*addItem\(\) \{ return this; \}\s*\}/,`export class Menu {constructor(){globalThis.menuItems=[]} addItem(fn){const item={setTitle(t){this.title=t;return this},setIcon(){return this},onClick(fn){this.click=fn;return this}};fn(item);globalThis.menuItems.push(item);return this} addSeparator(){return this} showAtMouseEvent(){} }`).replace('export function setIcon() {}',`export function setIcon(el){el.innerHTML='<svg width="20" height="20" class="svg-icon"><path d="M2 10h16"/></svg>'} export function getIcon(){return null} export function getIconIds(){return []} export function stringifyYaml(){throw Error('Unexpected write')}`),loader:'js'}));
 if(ref)b.onLoad({filter:/src[\\/].*\.ts$/},a=>({contents:read(a.path),loader:'ts'}));
}}]});
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const cpu=Number(process.argv.find(x=>x.startsWith('--cpu='))?.slice(6)??1);
const report={ref:ref??'worktree',viewport:[1366,900],ioDelayMs:250,cpu,scenarios:[]};
try {
 const page=await browser.newPage({viewport:{width:1366,height:900}}), errors=[];
 page.on('pageerror',e=>errors.push(e.stack));
 await page.setContent('<body class="theme-light"><div class="workspace-leaf" style="position:fixed;inset:0"><div class="workspace-leaf-content" data-type="smart-workspace-view"><div id="root" class="view-content smart-homepage-root"><div class="sws-workspace-body"><aside class="sws-workspace-rail">Rail</aside><main class="sws-workspace-main"><header class="smart-homepage-header">Smart WorkSpace</header><div class="smart-workspace-content" data-smart-workspace-level="dispatch"><div id="dashboard" class="smart-workspace-dashboard"></div></div></main></div></div></div></div></body>');
 await page.addStyleTag({content:hostCss});await page.addStyleTag({content:read('styles.css')});await page.addScriptTag({content:'globalThis.require = name => ({randomUUID:()=>crypto.randomUUID()});'});await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.evaluate(async()=>{
  HTMLElement.prototype.createEl=function(tag,o={}){if(typeof o==='string')o={cls:o};const e=document.createElement(tag);if(o.cls)e.className=o.cls;if(o.text!==undefined)e.textContent=o.text;for(const[k,v]of Object.entries(o.attr??{}))e.setAttribute(k,v);for(const k of ['type','value','placeholder'])if(o[k]!==undefined)e[k]=o[k];this.append(e);return e};
  for(const[n,t]of[['createDiv','div'],['createSpan','span']])HTMLElement.prototype[n]=function(o){return this.createEl(t,o)};
  for(const[n,fn]of Object.entries({addClass:function(...n){this.classList.add(...n)},removeClass:function(...n){this.classList.remove(...n)},toggleClass:function(n,b){this.classList.toggle(n,b)},setAttr:function(k,v){this.setAttribute(k,v)},setAttrs:function(a){for(const[k,v]of Object.entries(a))this.setAttribute(k,v)},setText:function(t){this.textContent=t},empty:function(){this.replaceChildren()}}))HTMLElement.prototype[n]=fn;
  globalThis.wait=ms=>new Promise(r=>setTimeout(r,ms));
  globalThis.root=document.querySelector('#root');globalThis.dashboard=document.querySelector('#dashboard');
  globalThis.p=new fixture.Plugin({vault:{getAbstractFileByPath:()=>null,adapter:{exists:async()=>false,read:async()=>''}},workspace:{}},{id:'smart-workspace',version:'1.2.4'});
  p.focusCoordinator={controller:{active:null},plan:()=>({mode:'pomodoro',workMinutes:25,breakMinutes:5})};p.settings.feedbackEnabled=false;p.settings.hideCompletedTodos=false;
  p.isTodayMainlineProjectAction=()=>false;p.renderedRoots.add(root);
  globalThis.d={todos:Array.from({length:24},(_,i)=>({file:{path:'diary.md'},line:i*40,stableId:`T-${i}`,text:`长待办 ${i}`,completed:i>19,important:i<4,source:'ordinary',description:'长页性能验收',children:Array.from({length:16},(_,j)=>({file:{path:'diary.md'},line:i*40+j+1,stableId:`C-${i}-${j}`,text:`步骤 ${i}.${j}`,completed:j%3===0}))})),projectActions:[{id:'A',projectId:'P',projectName:'测试项目',kind:'ad-hoc',title:'已完成行动',status:'completed'},{id:'Q',projectId:'P',projectName:'测试项目',kind:'metric-quota',title:'配额',quota:20,status:'completed',current:20,focusOnly:true}],recordSupervisions:[],projectDispatchPendingIds:[]};
  globalThis.refreshes=0;globalThis.failSave=false;globalThis.saved=[];globalThis.notices=[];
  p.saveSettings=async()=>{const v=p.settings.hideCompletedTodos;await wait(250);if(failSave)throw Error('injected save failure');saved.push(v)};
  p.refreshHomepageModules=async()=>{refreshes++;await wait(250);dashboard.replaceChildren();fixture.renderDispatchModule(p,dashboard,'today-todos',d)};
  fixture.renderDispatchModule(p,dashboard,'today-todos',d);globalThis.stopScrollbar=fixture.installWorkspacePageScrollbar(root);
 });
 await page.waitForTimeout(300);
 report.toggle=await page.evaluate(async()=>{
  const button=dashboard.querySelector('.sws-today-queue button[aria-pressed]'),module=dashboard.firstElementChild,left=dashboard.querySelector('.is-left'),input=dashboard.querySelector('input[type=text]');
  input.value='unsaved draft';root.scrollTop=240;button.focus({preventScroll:true});const before=root.scrollTop,t=performance.now();button.click();
  const syncPressed=button.getAttribute('aria-pressed');await new Promise(requestAnimationFrame);const firstFrameMs=performance.now()-t;
  let elapsed=0;while(performance.now()-t<1600){const b=dashboard.querySelector('.sws-today-queue button[aria-pressed]');if(b?.getAttribute('aria-pressed')==='true'){elapsed=performance.now()-t;break}await wait(10)}
  await wait(330);return {syncPressed,firstFrameMs,visibleStateMs:elapsed,moduleReplaced:module!==dashboard.firstElementChild,leftReplaced:left!==dashboard.querySelector('.is-left'),draft:dashboard.querySelector('input[type=text]')?.value,focusKept:document.activeElement===button,scrollDelta:root.scrollTop-before,refreshes,saved};
 });
 await page.evaluate(()=>{p.settings.hideCompletedTodos=false;dashboard.replaceChildren();fixture.renderDispatchModule(p,dashboard,'today-todos',d);dashboard.querySelectorAll('.sws-todo-disclosure').forEach(b=>b.click())});await page.waitForTimeout(350);
 report.todoInstant=await page.evaluate(async()=>{
  // Slow/failing persistence must never delay same-turn completion UI. The
  // undo path must restore checkbox, model and its original queue location.
  const list=dashboard.querySelector('.smart-homepage-todo-list');
  const row=list.querySelector('.smart-homepage-todo'),check=row.querySelector('.sws-queue-completion');
  const original=p.completeTodo;p.completeTodo=async()=>{await wait(800);throw Error('injected slow completion failure')};
  const started=performance.now();check.checked=true;check.dispatchEvent(new Event('change',{bubbles:true}));
  const checkedImmediately=check.checked;
  const groupedImmediately=row.parentElement?.classList.contains('sws-queue-completed')??false;
  const patchMs=performance.now()-started;
  await wait(875);p.completeTodo=original;
  const rolledBack=!check.checked&&row.parentElement===list&&!d.todos[0].completed;
  // Likewise a new Todo must appear with a working checkbox before the
  // canonical sidecar write settles; errors restore the unsaved draft.
  const add=p.addTodo;p.addTodo=async()=>{await wait(800);throw Error('injected slow creation failure')};
  const input=dashboard.querySelector('input[data-smart-focus-key="manual-todo-input"]');
  input.value='立即创建：性能回归';
  const addStarted=performance.now();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  const staged=dashboard.querySelector('.sws-quick-todo-pending');
  const quickMs=performance.now()-addStarted;
  const createdImmediately=!!staged&&!staged.querySelector('.sws-queue-completion').disabled&&input.value==='';
  const quickCheck=staged?.querySelector('.sws-queue-completion');if(quickCheck){quickCheck.checked=true;quickCheck.dispatchEvent(new Event('change',{bubbles:true}))}
  const stagedChecked=quickCheck?.checked&&staged.classList.contains('is-complete');
  await wait(870);p.addTodo=add;
  const draftRestored=input.value==='立即创建：性能回归';
  const stageRemoved=!staged.isConnected;
  return {checkedImmediately,groupedImmediately,patchMs,rolledBack,createdImmediately,quickMs,stagedChecked:!!stagedChecked,draftRestored,stageRemoved};
 });
 assert.equal(report.todoInstant.checkedImmediately,true);assert.equal(report.todoInstant.groupedImmediately,true);
 assert.ok(report.todoInstant.patchMs<100,'completion must patch within 100ms even when save takes 800ms');
 assert.equal(report.todoInstant.rolledBack,true);assert.equal(report.todoInstant.createdImmediately,true);
 assert.ok(report.todoInstant.quickMs<100,'create must stage within 100ms even when save takes 800ms');
 assert.equal(report.todoInstant.stagedChecked,true);assert.equal(report.todoInstant.draftRestored,true);assert.equal(report.todoInstant.stageRemoved,true);
 const cdp=await page.context().newCDPSession(page);await cdp.send('Performance.enable');await cdp.send('Emulation.setCPUThrottlingRate',{rate:cpu});
 for(const scenario of ['today','project','statistics','calendar','markdown']){
  await page.evaluate(async name=>{
   const content=document.querySelector('.smart-workspace-content');content.dataset.smartWorkspaceLevel=name==='today'?'dispatch':name;
   if(name!=='today'){fixture.disposeCalendarWorkspace(dashboard);dashboard.replaceChildren();dashboard.style.cssText='';}
   if(name==='project'){
    const project={file:{path:'project.md'},stableId:'P',projectTodos:Array.from({length:400},(_,i)=>({stableId:`PT-${i}`,text:`项目待办 ${i}`,line:i,indent:0,completed:false,completionCondition:false,children:[]})),featuredMetricIds:[],metricEvaluations:[],metrics:[],metricRecords:[],overallWeights:{metrics:.7,todos:.3},sidecar:{reviewPolicy:{intervalDays:7}},overallProgress:0};
    await fixture.renderProjectOverviewV2(p,dashboard,{kind:'project',project,logs:[],content:'',frontmatter:{}});
   }
   if(name==='statistics'){p.statisticsTab='year';p.statisticsHabitYear=2026;fixture.renderStatistics(p,dashboard,{year:Array.from({length:365},(_,i)=>({date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),exists:true,progress:i%101,closed:i%2===0,recordQualified:true,recordChars:i*5,thoughtCount:0,todoTotalCount:8,todoCompletedCount:i%9,importantTotalCount:3,importantCompletedCount:i%4,projectTotalCount:2,projectCompletedCount:i%3,habitTotalCount:1,habitCompletedCount:i%2}))});}
   if(name==='calendar'){p.workspaceLevel='calendar';p.calendarView='month';dashboard.style.cssText='display:flex;flex-direction:column;height:100%';await fixture.renderCalendarWorkspace(p,dashboard);}
   if(name==='markdown'||name==='statistics'){const body=dashboard.createDiv(name==='markdown'?'markdown-preview-view':'sws-statistics-history');for(let i=0;i<400;i++)body.createEl('p',{text:`${name} 长内容 ${i} — 相同机器上的滚动参照。`});}
   if(name==='markdown'){stopScrollbar();globalThis.stopScrollbar=()=>{}}
   root.scrollTop=0;await wait(200);
  },scenario);
  // Count API reads in production hot path, without forcing layout in the sampler.
  await page.evaluate(()=>{
   globalThis.reads={rect:0,style:0,query:0};globalThis.originals={rect:Element.prototype.getBoundingClientRect,style:window.getComputedStyle,query:Element.prototype.querySelectorAll};
   Element.prototype.getBoundingClientRect=function(...a){reads.rect++;return originals.rect.apply(this,a)};window.getComputedStyle=function(...a){reads.style++;return originals.style.apply(this,a)};Element.prototype.querySelectorAll=function(...a){reads.query++;return originals.query.apply(this,a)};
  });
  const before=(await cdp.send('Performance.getMetrics')).metrics;
  const events=[];cdp.on('Tracing.dataCollected',({value})=>events.push(...value));
  await cdp.send('Tracing.start',{categories:'devtools.timeline,v8.execute,disabled-by-default-devtools.timeline',transferMode:'ReportEvents'});
  const metrics=await page.evaluate(async name=>{
   const scroller=name==='calendar'?dashboard.querySelector('.sws-calendar-week-scroll'):root,range=name==='calendar'?3000:scroller.scrollHeight-scroller.clientHeight,origin=name==='calendar'?scroller.scrollTop:0;
   let last=performance.now();const frames=[];const long=[];const observer=new PerformanceObserver(l=>long.push(...l.getEntries().map(e=>e.duration)));observer.observe({type:'longtask'});
   for(let i=0;i<180;i++){await new Promise(requestAnimationFrame);const now=performance.now();frames.push(now-last);last=now;scroller.scrollTop=origin+range*(1-Math.cos(i/179*Math.PI*4))/2;}
   observer.disconnect();const counts={...reads};Element.prototype.getBoundingClientRect=originals.rect;window.getComputedStyle=originals.style;Element.prototype.querySelectorAll=originals.query;
   frames.sort((a,b)=>a-b);return {range,frames:frames.length,p50:frames[90],p95:frames[171],max:frames.at(-1),over25:frames.filter(t=>t>25).length,longTasks:long.length,longTaskMs:long.reduce((a,b)=>a+b,0),reads:counts,nodes:dashboard.querySelectorAll('*').length};
  },scenario);
  const after=(await cdp.send('Performance.getMetrics')).metrics,toMap=x=>Object.fromEntries(x.map(x=>[x.name,x.value])),a=toMap(before),b=toMap(after);
  const traceDone=new Promise(r=>cdp.once('Tracing.tracingComplete',r));await cdp.send('Tracing.end');await traceDone;cdp.removeAllListeners('Tracing.dataCollected');
  writeFileSync(`${out}/${ref?'before':'after'}-${cpu}x-${scenario}.trace.json`,JSON.stringify({traceEvents:events}));
  report.scenarios.push({scenario,...metrics,cdp:Object.fromEntries(['LayoutCount','RecalcStyleCount','LayoutDuration','RecalcStyleDuration','TaskDuration'].map(k=>[k,b[k]-a[k]]))});
 }
 if(!ref){
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});
  report.visibilityRegression=await page.evaluate(async()=>{
   document.querySelector('.smart-workspace-content').dataset.smartWorkspaceLevel='dispatch';p.settings.hideCompletedTodos=false;dashboard.replaceChildren();fixture.renderDispatchModule(p,dashboard,'today-todos',d);
   const left=dashboard.querySelector('.sws-project-actions button[aria-pressed]'),right=dashboard.querySelector('.sws-today-queue button[aria-pressed]');
   left.click();const leftHidden=dashboard.querySelector('.sws-completed-project-actions').hidden,quotaPresent=!!dashboard.querySelector('.sws-project-actions > .sws-project-action-row');
   right.click();right.click();right.click();right.click();await wait(600);
   const rapidFinal=p.settings.hideCompletedTodos,rapidSaved=saved.at(-1);failSave=true;right.click();const immediateFailureIntent=p.settings.hideCompletedTodos;await wait(300);failSave=false;
   const rolledBack=p.settings.hideCompletedTodos,notified=notices.some(n=>n.includes('显示设置保存失败'));
   dashboard.replaceChildren();fixture.renderDispatchModule(p,dashboard,'today-todos',d);
   const leftSurvivesRefresh=dashboard.querySelector('.sws-completed-project-actions').hidden;
   d.todos.forEach(t=>t.completed=true);p.settings.hideCompletedTodos=true;dashboard.replaceChildren();fixture.renderDispatchModule(p,dashboard,'today-todos',d);
   const emptyButton=dashboard.querySelector('.sws-today-queue button[aria-pressed]'),allCompletedCanShow=!!emptyButton;
   emptyButton.click();await wait(300);
   return {leftHidden,quotaPresent,rapidFinal,rapidSaved,immediateFailureIntent,rolledBack,notified,leftSurvivesRefresh,allCompletedCanShow,shownAfterClick:!dashboard.querySelector('.sws-today-queue').classList.contains('is-hiding-completed')};
  });
  assert.deepEqual(report.visibilityRegression,{leftHidden:true,quotaPresent:true,rapidFinal:false,rapidSaved:false,immediateFailureIntent:true,rolledBack:false,notified:true,leftSurvivesRefresh:true,allCompletedCanShow:true,shownAfterClick:true});
  await page.evaluate(async()=>{
   dashboard.replaceChildren();root.scrollTop=0;document.querySelector('.smart-workspace-content').dataset.smartWorkspaceLevel='dossiers';
   globalThis.projectSource='# 项目\n- [ ] A <!-- sws:project-task:PT-A -->\n  - [ ] 子一\n  - [ ] 子二\n- [ ] B\n- [ ] C\n- [x] D\n- [x] E\n';
   const snapshot=fixture.buildProjectMigrationSnapshot(projectSource,'P.md',{projectId:'P'});snapshot.sidecar.migration.status='complete';
   globalThis.projectFiles=new Map([['.smart-workspace/projects/P.json',JSON.stringify(snapshot.sidecar)],[snapshot.taskPath,projectSource]]);globalThis.orderFail=false;
   p.app.vault.adapter={exists:async path=>projectFiles.has(path),read:async path=>projectFiles.get(path),write:async(path,value)=>{await wait(80);if(orderFail)throw Error('injected disk error');projectFiles.set(path,value)},mkdir:async()=>{}};
   globalThis.renderProject=async()=>{const sidecar=await fixture.readProjectSidecar(p.app,'P');dashboard.replaceChildren();await fixture.renderProjectOverviewV2(p,dashboard,{project:{file:{path:'P.md'},stableId:'P',taskPath:sidecar.taskPath,sidecar,featuredMetricIds:[],projectTodos:fixture.parseProjectTodoMarkdown(projectSource),overallWeights:{metrics:.7,todos:.3},metricEvaluations:[],overallProgress:0}})};
   globalThis.projectOrder=()=>[...dashboard.querySelector('.sws-project-quiet-task-list').children].filter(e=>e.style.getPropertyValue('--sws-project-todo-depth')==='0').map(e=>e.dataset.swsTodoKey);
   await renderProject();globalThis.initialOrder=projectOrder();
  });
  const rows=page.locator('.sws-project-quiet-task-list').first().locator('.sws-project-local-todo').filter({has:page.locator('.sws-project-todo-name')});
  const moving=await rows.last().boundingBox(),target=await rows.first().boundingBox();
  await page.mouse.move(moving.x+90,moving.y+moving.height/2);await page.mouse.down();await page.mouse.move(target.x+90,target.y+2,{steps:12});await page.mouse.up();await page.waitForTimeout(300);
  report.projectOrder=await page.evaluate(async()=>{
   const before=initialOrder,after=projectOrder();await renderProject();const reentered=projectOrder();
   const persisted=JSON.parse(projectFiles.get('.smart-workspace/projects/P.json')).todoDisplay;
   // New plugin instance, same disk: no module/session state reused.
   const app=p.app;p=new fixture.Plugin(app,{id:'smart-workspace',version:'1.2.4'});await renderProject();const restarted=projectOrder();
   dashboard.querySelector('.sws-project-local-todo').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));menuItems.find(x=>x.title==='下移').click();await wait(220);const menuMoved=projectOrder();
   const confirmed=projectOrder();orderFail=true;dashboard.querySelector('.sws-project-local-todo').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));menuItems.find(x=>x.title==='下移').click();const optimistic=projectOrder();await wait(220);orderFail=false;const rollback=projectOrder();
   return {before,after,reentered,restarted,persisted,menuMoved,confirmed,optimistic,rollback,sourceUnchanged:projectFiles.get('.smart-workspace/project-tasks/P.md')===projectSource,notified:notices.some(n=>n.includes('待办排序保存失败'))};
  });
  // Actual UI pointer hit-testing plus the real plugin open method.
  // Inject a failing native desktop; the production fallback must open the
  // selected Markdown file, not merely record an openProjectThought call.
  await page.evaluate(async()=>{
   p.app.metadataCache={resolvedLinks:{}};
   globalThis.thoughtFiles=[
    {thoughtId:'thought-1',title:'思论甲',path:'thought-1.md',createdAt:Date.now()},
    {thoughtId:'thought-2',title:'思论乙',path:'thought-2.md',createdAt:Date.now()}
   ];
   p.listProjectThoughts=async()=>thoughtFiles;
   globalThis.nativeAttempts=[];globalThis.openedThoughtFiles=[];
   p.thoughtDesktop={workspace:{list:()=>thoughtFiles},open:async id=>{nativeAttempts.push(id);throw Error('injected native window failure')}};
   p.openFile=async file=>{openedThoughtFiles.push(typeof file==='string'?file:file.path)};
   dashboard.replaceChildren();await fixture.renderProjectThoughts(p,dashboard,{project:{stableId:'P',name:'测试项目'}});
  });
  const thoughtRows=page.locator('.sws-project-v4-thought-item');
  await thoughtRows.first().click();
  await thoughtRows.nth(1).click();
  await page.getByRole('button',{name:'在 Obsidian 打开'}).click();
  report.projectThoughtClick=await page.evaluate(()=>({
    nativeAttempts,openedThoughtFiles,
    busy:document.querySelector('.smart-workspace-content').getAttribute('aria-busy'),
    inert:document.querySelector('.smart-workspace-content').inert,
    rowCount:document.querySelectorAll('.sws-project-v4-thought-item').length,
    errors:globalThis.notices?.filter(x=>String(x).includes('独立思论窗口'))??[]
  }));
  assert.deepEqual(report.projectThoughtClick.nativeAttempts,['thought-1','thought-2']);
  assert.deepEqual(report.projectThoughtClick.openedThoughtFiles,['thought-1.md','thought-2.md','thought-2.md']);
  assert.equal(report.projectThoughtClick.inert,false);
  // Reproduce the user's actual failure: the TOP-LEVEL project "思论" tab
  // must activate even while native Thought/metadata initialization stalls
  // or rejects. Other project tabs must remain navigable.
  await page.evaluate(async()=>{
    p.workspaceLevel='dossiers';
    p.dossierTarget={kind:'项目',file:{path:'P.md',basename:'P'},breadcrumbs:['P']};
    p.dossierTabs.set('P.md','数据');
    p.connectedRoots=()=>[root];p.isRootActive=()=>true;
    const project={file:p.dossierTarget.file,stableId:'P',name:'测试项目',description:'',cover:{kind:'icon',icon:'folder',tone:'slate'},lifecycleState:'running',dueDate:null,remainingDays:null,metricEvaluations:[]};
    p.lastDossierData={type:'project',project,parent:null,children:[],logs:[],related:[],source:''};
    const content=root.querySelector('.smart-workspace-content');
    content.dataset.smartWorkspaceLevel='dossiers';content.replaceChildren();
    await fixture.renderDossier(p,content,p.lastDossierData);
    globalThis.thoughtPending=new Promise(resolve=>{globalThis.finishThoughtPending=resolve});
    p.listProjectThoughts=()=>thoughtPending;
  });
  await page.getByRole('tab',{name:'思论'}).click();
  await page.locator('.sws-project-thought-loading').waitFor({state:'visible'});
  report.thoughtTabPending=await page.evaluate(()=>({
    selected:root.querySelector('.smart-dossier-tabs [aria-selected="true"]')?.textContent,
    visible:!!root.querySelector('.sws-project-thought-loading'),
    content:root.querySelector('.smart-dossier-main')?.textContent?.slice(0,100)
  }));
  assert.equal(report.thoughtTabPending.selected,'思论');
  assert.equal(report.thoughtTabPending.visible,true);
  await page.getByRole('tab',{name:'数据'}).click();
  await page.evaluate(()=>finishThoughtPending([]));
  await page.evaluate(()=>{p.listProjectThoughts=async()=>{throw Error('injected duplicate Thought metadata')}})
  await page.getByRole('tab',{name:'思论'}).click();
  await page.getByText(/思论索引读取失败/).waitFor({state:'visible'});
  report.thoughtTabFailed=await page.evaluate(()=>({
    selected:root.querySelector('.smart-dossier-tabs [aria-selected="true"]')?.textContent,
    errorVisible:root.querySelector('.sws-project-thought-loading')?.textContent?.includes('injected duplicate Thought metadata'),
    retryVisible:!![...root.querySelectorAll('button')].find(x=>x.textContent==='重试读取')
  }));
  assert.equal(report.thoughtTabFailed.selected,'思论');
  assert.equal(report.thoughtTabFailed.errorVisible,true);
  assert.equal(report.thoughtTabFailed.retryVisible,true);
  await page.evaluate(()=>{p.listProjectThoughts=async()=>[];p.getThoughtMetadataConflictCount=()=>3});
  await page.getByRole('button',{name:'重试读取'}).click();
  await page.getByText('尚无项目思论。可新建一篇，或关联已有思论。').waitFor({state:'visible'});
  report.thoughtTabRecovered=await page.evaluate(()=>({
    selected:root.querySelector('.smart-dossier-tabs [aria-selected="true"]')?.textContent,
    warningVisible:root.querySelector('.sws-project-v4-thought-conflict')?.textContent?.includes('3 处'),
    emptyVisible:root.querySelector('.sws-project-v4-thought-empty')!==null
  }));
  assert.equal(report.thoughtTabRecovered.selected,'思论');
  assert.equal(report.thoughtTabRecovered.warningVisible,true);
  assert.equal(report.thoughtTabRecovered.emptyVisible,true);
  await page.getByRole('tab',{name:'数据'}).click();
  assert.equal(await page.getByRole('tab',{name:'数据'}).getAttribute('aria-selected'),'true');
  // A failed render cannot permanently disable the old mounted surface.
  report.routeErrorUnlock=await page.evaluate(async()=>{
    p.registerRoot=()=>{}; // synthetic host shim has no Plugin.registerDomEvent
    p.workspaceLevel='dossiers';
    p.flushWeekEditor=async()=>{throw Error('injected dossier load error')};
    const el=document.querySelector('.smart-workspace-content');
    // Browser fixture may not have a complete shell; the exception occurs
    // before new-page commit, and the old live element must be restored.
    let error='';try{await fixture.renderHomepage(p,root)}catch(e){error=String(e)}
    return {busy:el.getAttribute('aria-busy'),inert:el.inert,error};
  });
  assert.match(report.routeErrorUnlock.error,/injected dossier load error/);
  assert.deepEqual({busy:report.routeErrorUnlock.busy,inert:report.routeErrorUnlock.inert},{busy:'false',inert:false});
  assert.notDeepEqual(report.projectOrder.after,report.projectOrder.before);assert.deepEqual(report.projectOrder.reentered,report.projectOrder.after);assert.deepEqual(report.projectOrder.restarted,report.projectOrder.after);assert.notDeepEqual(report.projectOrder.menuMoved,report.projectOrder.after);assert.notDeepEqual(report.projectOrder.optimistic,report.projectOrder.confirmed);assert.deepEqual(report.projectOrder.rollback,report.projectOrder.confirmed);assert.equal(report.projectOrder.sourceUnchanged,true);assert.equal(report.projectOrder.notified,true);
 }
 report.errors=errors;writeFileSync(`${out}/${ref?'before':'after'}-${cpu}x.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));assert.deepEqual(errors,[]);
 if(!ref){assert.equal(report.toggle.syncPressed,'true');assert.equal(report.toggle.moduleReplaced,false);assert.equal(report.toggle.focusKept,true);assert.equal(report.toggle.draft,'unsaved draft');assert.equal(report.toggle.refreshes,0);}
}finally{await browser.close()}
