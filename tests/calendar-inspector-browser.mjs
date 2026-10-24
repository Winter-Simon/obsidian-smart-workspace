// node tests/calendar-inspector-browser.mjs <playwright module> <obsidian.asar>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2]);
const archive = fs.readFileSync(process.argv[3]);
const header = JSON.parse(archive.subarray(16, 16 + archive.readUInt32LE(12)).toString());
const offset = 8 + archive.readUInt32LE(4);
const find = files => Object.entries(files).flatMap(([name, entry]) => entry.files ? find(entry.files) : name === 'app.css' ? [entry] : []);
const entry = find(header.files)[0];
assert.ok(entry);
const hostCss = archive.subarray(offset + Number(entry.offset), offset + Number(entry.offset) + entry.size).toString();
const css = fs.readFileSync('styles.css', 'utf8');
// This smoke test validates the current Calendar surface against itself across
// rerenders. Historical 0.19.x source splicing no longer matches the continuous-week renderer.
const mocks = {
  '../data/diary': `export async function readTodosForDate(app, settings, date) { if (globalThis.slowDate === date) await new Promise(resolve => globalThis.resolveSlow = resolve); return globalThis.fixtureEntries.find(e => e.file.basename === date)?.todos || []; } export async function loadDiaryOverviewDate() { return {recordRaw:'记录当天的实际进展。', thoughts:[{title:'一次思考', subtitles:['下一步'], content:['继续验证。']}]}; }`,
  '../data/calendar-index': `export function calendarIndexFor() { return {snapshot:async()=>new Map(globalThis.fixtureEntries.map(e=>[e.file.basename,{hasLockedOutcome:e.locked}]))}; }`,
  '../data/diary-index': `export function diaryIndexFor() { return {entries:async()=>globalThis.fixtureEntries}; }`,
  '../data/daily-sidecar': `export async function listDailySidecarDates() { return []; } export async function readDailySidecar() { return null; }`,
  '../data/daily-todo-store': `export async function readDailyTodoInstances() { return []; }`,
  '../data/projects': `export async function loadProjects() { return [{stableId:'deadline',name:'项目截止验证',dueDate:new Date('2026-09-15T12:00:00'),file:{path:'项目/验证.md'},lifecycleState:'running',abolished:false}]; }`,
};
const options = { entryPoints: ['src/render/calendar.ts'], bundle: true, write: false, format: 'iife', globalName: 'calendar', plugins: [{ name: 'fixture', setup(b) {
  b.onLoad({filter: /obsidian-shim\.mjs$/}, args => ({loader:'js', contents:fs.readFileSync(args.path,'utf8').replace('export function setIcon() {}', `export function setIcon(el, name) {
    const paths={x:'M6 6l12 12M18 6L6 18',pin:'M16 3l5 5-4 1-3 5 1 3-3-1-5 3 2-5-1-3 3 1 5-5zM9 15l-6 6','chevron-left':'M15 6l-6 6 6 6','chevron-right':'M9 6l6 6-6 6','chevron-down':'M6 9l6 6 6-6',plus:'M12 5v14M5 12h14',ellipsis:'M4 12h1M11 12h1M18 12h1'};
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','18');svg.setAttribute('height','18');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','2');svg.setAttribute('aria-hidden','true');const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]||'M4 4h16v16H4z');svg.append(path);el.append(svg);
  }`)}));
  b.onLoad({filter: /src[\\/]render[\\/]calendar\.ts$/}, args => ({contents:fs.readFileSync(args.path,'utf8'),loader:'ts'}));
  b.onResolve({filter: /^obsidian$/}, () => ({path: require.resolve('./obsidian-shim.mjs')}));
  b.onResolve({filter: /.*/}, args => args.importer.replaceAll('\\','/').endsWith('/src/render/calendar.ts') && mocks[args.path] ? {path:args.path, namespace:'fixture'} : undefined);
  b.onLoad({filter: /.*/, namespace:'fixture'}, args => ({contents:mocks[args.path], loader:'js'}));
} }] };
const bundle=await build(options);
const browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
try {
  const page = await browser.newPage({viewport:{width:1400,height:1000}});
  await page.clock.setFixedTime(new Date('2026-09-15T12:00:00+08:00'));
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<html><head></head><body class="theme-light"><button id="outside-focus">外部焦点</button><div id="root" class="smart-homepage-root"></div></body></html>');
  await page.addStyleTag({content:hostCss}); await page.addStyleTag({content:css});
  await page.addStyleTag({content:'body {display:block;overflow:auto;padding:16px;} #root {width:1300px;--smart-text:var(--text-normal);}'});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(async () => {
    HTMLElement.prototype.createEl = function(tag, options={}) { if(typeof options==='string') options={cls:options}; const el=document.createElement(tag); if(options.cls)el.className=options.cls; if(options.text)el.textContent=options.text; if(options.type)el.type=options.type; for(const [k,v] of Object.entries(options.attr||{}))el.setAttribute(k,v); this.append(el); return el; };
    for(const [name,tag] of [['createDiv','div'],['createSpan','span']])HTMLElement.prototype[name]=function(options){return this.createEl(tag,options)};
    HTMLElement.prototype.addClass=function(...names){this.classList.add(...names)}; HTMLElement.prototype.removeClass=function(...names){this.classList.remove(...names)};
    HTMLElement.prototype.removeClasses=function(names){this.classList.remove(...names)}; HTMLElement.prototype.toggleClass=function(name,on){this.classList.toggle(name,on)};
    HTMLElement.prototype.setAttr=function(name,value){this.setAttribute(name,value)}; HTMLElement.prototype.setAttrs=function(attrs){for(const [name,value] of Object.entries(attrs))this.setAttribute(name,value)}; HTMLElement.prototype.getAttr=function(name){return this.getAttribute(name)};
    HTMLElement.prototype.setText=function(text){this.textContent=text}; HTMLElement.prototype.empty=function(){this.replaceChildren()};
    HTMLElement.prototype.detach=function(){this.remove()};
    const date = '2026-09-15';
    const todo=(text,i,source='ordinary',completed=false)=>({text,line:i,stableId:'t'+i,source,completed,important:i===0,reminderAt:'',sourcePath:'',dailyTaskId:'',description:'',children:[],file:{path:'日记/'+date+'.md',basename:date},quantity:null});
    const oldTodo={...todo('历史未处理',40),file:{path:'日记/2026-09-14.md',basename:'2026-09-14'}}; globalThis.fixtureEntries=[{file:{basename:date,path:'日记/'+date+'.md'},content:'# 实录\n今天记录了实际工作。',todos:[todo('关键事项',0),todo('项目推进',1,'project'),todo('普通待办',2),todo('例行安排',3,'daily-template'),todo('已完成工作',4,'ordinary',true),...Array.from({length:7},(_,i)=>todo('更多事项'+i,i+5))]}, {file:{basename:'2026-09-14',path:'日记/2026-09-14.md'},content:'# 实录\n昨日完成了一轮验证。',todos:[oldTodo],locked:true}];
    const root=document.querySelector('#root');
    globalThis.p={workspaceLevel:'calendar',calendarView:'month',calendarMonthPresentation:'overview',calendarAnchorDate:date,calendarSelectedDate:date,calendarSelectionSequence:0,calendarFilter:'all',calendarDayInspectorOpen:false,calendarDayInspectorPinned:false,calendarDayInspectorSection:'items',
      settings:{calendarSplitRatio:.68,calendarProjectDeadlineIds:['deadline'],calendarProjectDeadlinesEnabled:true,calendarMonthRecordPreviewLines:2,calendarMonthShowPastEvents:true,calendarMonthShowCompletedPastEvents:true,calendarShowRoutinePreview:false,calendarThoughtDefaultExpansion:'collapsed',recordHeadings:['# 实录'],thoughtHeadings:['# 思论'],calendarInboxPath:'inbox.md'},
      app:{vault:{getAbstractFileByPath(){return null}}},renderInstrumentation:{increment(){}},saveSettings:async()=>{},isCalendarCorrectionActive:()=>false,
      selectCalendarDate:async(date)=>{p.calendarSelectedDate=date;p.calendarDayInspectorOpen=true;p.calendarSelectionSequence++;await calendar.patchCalendarSelection(p,root)},
      setCalendarTodoCompleted:async(todo,value)=>{todo.completed=value;p.calendarSelectionSequence++;await calendar.refreshCalendarDayData(p,root)},
      addCalendarTodo:async(date,text)=>{fixtureEntries.find(e=>e.file.basename===date).todos.push(todo(text,30));p.calendarSelectionSequence++;await calendar.refreshCalendarDayData(p,root)},
      setCalendarFilter:async(filter)=>{p.calendarFilter=filter;p.calendarSelectionSequence++;await calendar.patchCalendarSelection(p,root)},
      openCalendarDiary:async(date)=>{globalThis.openedDiary=date},setCalendarView:async()=>{},requestCalendarHistoryCorrection:()=>{},
    };
    await calendar.renderCalendarWorkspace(p,root);
  });
  const overview = page.locator('.sws-calendar-overview');
  const directory='.qa-artifacts/calendar-inspector-browser'; fs.mkdirSync(directory,{recursive:true});
  await page.locator('.sws-calendar-overview-day').first().waitFor();
  const baselineGeometry = await page.locator('.sws-calendar-overview-day').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height,n.innerHTML]}));
  await page.screenshot({path:directory+'/month-initial.png'});
  await page.evaluate(async()=>{const root=document.querySelector('#root');calendar.disposeCalendarWorkspace(root);root.replaceChildren();await calendar.renderCalendarWorkspace(p,root)});
  await page.locator('.sws-calendar-overview-day').first().waitFor();
  assert.deepEqual(await page.locator('.sws-calendar-overview-day').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height,n.innerHTML]})),baselineGeometry);
  const initial = await overview.boundingBox();
  const firstCell = await page.locator('.sws-calendar-overview-day').first().boundingBox();
  await page.screenshot({path:directory+'/month-closed.png'});
  assert.equal(await page.locator('.sws-calendar-agenda-surface,.sws-calendar-presentation-switch').count(),0);
  assert.equal(await page.locator('.sws-calendar-day-inspector').count(),0);
  await page.locator('[data-calendar-date="2026-09-15"] .sws-calendar-overview-day-head').click();
  await page.locator('.sws-calendar-inspector-body input[type=checkbox]').first().waitFor();
  assert.equal(await page.locator('.sws-calendar-inspector-body .sws-calendar-project-deadline').count(),1);
  await page.evaluate(()=>Promise.all(document.querySelector('.sws-calendar-day-inspector').getAnimations().map(a=>a.finished)));
  assert.equal((await overview.boundingBox()).width,initial.width);
  assert.equal((await page.locator('.sws-calendar-overview-day').first().boundingBox()).width,firstCell.width);
  await page.evaluate(()=>globalThis.panelIdentity=document.querySelector('.sws-calendar-day-inspector'));
  await page.screenshot({path:directory+'/month-overlay.png'});
  await page.locator('[data-inspector-pin]').click();
  assert.ok((await overview.boundingBox()).width < initial.width*.8);
  assert.ok(await page.evaluate(()=>panelIdentity===document.querySelector('.sws-calendar-day-inspector')));
  const splitHandle=page.locator('.sws-calendar-inspector-split-handle');
  assert.equal(await splitHandle.count(),1);
  const splitBefore=await page.evaluate(()=>getComputedStyle(document.querySelector('.sws-calendar-content')).getPropertyValue('--smart-split'));
  await splitHandle.focus(); await page.keyboard.press('ArrowLeft');
  const splitAfter=await page.evaluate(()=>getComputedStyle(document.querySelector('.sws-calendar-content')).getPropertyValue('--smart-split'));
  assert.notEqual(splitAfter,splitBefore);
  await page.screenshot({path:directory+'/month-pinned.png'});
  await page.locator('[data-inspector-pin]').click();
  assert.equal((await overview.boundingBox()).width,initial.width);
  // Repeating daily-template maintenance is intentionally excluded from Calendar.
  assert.equal(await page.locator('.sws-calendar-inspector-body .sws-calendar-agenda-routine').count(),0);
  await page.locator('.sws-calendar-inspector-body input[type=checkbox]').first().check();
  await page.waitForFunction(()=>document.querySelector('.sws-calendar-inspector-body')?.getAttribute('aria-busy')===null);
  assert.ok(await page.evaluate(()=>fixtureEntries[0].todos[0].completed));
  await page.locator('.sws-calendar-create input').fill('新增验证事项');
  await page.locator('.sws-calendar-create input').press('Enter');
  await page.waitForFunction(()=>fixtureEntries[0].todos.some(t=>t.text==='新增验证事项'));
  await page.locator('[data-inspector-record]').click();
  await page.getByText('记录当天的实际进展。',{exact:true}).waitFor();
  await page.screenshot({path:directory+'/inspector-record.png'});
  assert.equal(await page.getByRole('button',{name:'编辑实录'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'展开全文'}).count(),0);
  await page.locator('[data-inspector-reflection]').click();
  await page.getByText('一次思考',{exact:true}).waitFor();
  assert.equal(await page.locator('.sws-calendar-thought-links').count(),0);
  await page.locator('[data-inspector-items]').click();
  // Resolve a deliberately slow old date only after the newest date has committed.
  await page.evaluate(()=>{globalThis.slowDate='2026-09-16';void p.selectCalendarDate('2026-09-16')});
  await page.waitForFunction(()=>Boolean(globalThis.resolveSlow));
  await page.evaluate(()=>p.selectCalendarDate('2026-09-17'));
  await page.evaluate(()=>{resolveSlow();globalThis.slowDate=null});
  await page.waitForFunction(()=>document.querySelector('[data-calendar-panel-date="2026-09-17"]'));
  assert.ok(await page.evaluate(()=>panelIdentity===document.querySelector('.sws-calendar-day-inspector')));
  await page.evaluate(()=>{p.settings.calendarMonthShowPastEvents=false});
  await page.evaluate(()=>p.selectCalendarDate('2026-09-14'));
  await page.waitForFunction(()=>document.querySelector('.sws-calendar-day-panel')?.dataset.calendarPanelDate==='2026-09-14');
  assert.equal(await page.locator('.sws-calendar-inspector-body .sws-calendar-create').count(),0);
  assert.equal(await page.locator('.sws-calendar-inspector-body .sws-calendar-history-item.is-actionable').count(),1);
  assert.equal(await page.locator('.sws-calendar-inspector-body input[type=checkbox]').count(),0);
  assert.equal(await page.locator('.sws-calendar-history-hint').count(),0);
  assert.equal(await page.locator('.sws-calendar-inspector-body .sws-calendar-todo-order').count(),0);
  assert.equal(await page.locator('.sws-calendar-inspector-body .sws-calendar-todo-source').count(),0);
  assert.equal(await page.locator('[data-calendar-date="2026-09-14"] .sws-calendar-overview-record.is-visible').count(),0);
  await page.evaluate(()=>{p.settings.calendarMonthShowPastEvents=true;calendar.patchCalendarMonthPastEvents(p,document.querySelector('#root'))});
  await page.evaluate(()=>p.selectCalendarDate('2026-09-17'));
  const geometries=[];
  for(const width of [1300,1000,800,360])for(const theme of ['theme-light','theme-dark']) {
    await page.evaluate(({width,theme})=>{document.querySelector('#root').style.width=width+'px';document.body.className=theme},{width,theme});
    await page.setViewportSize({width:width+32,height:1000});
    if(!await page.evaluate(()=>p.calendarDayInspectorPinned))await page.locator('[data-inspector-pin]').click();
    const geometry=await page.evaluate(()=>{const root=document.querySelector('#root');const panel=document.querySelector('.sws-calendar-day-inspector');return {fits:panel.getBoundingClientRect().width<=root.clientWidth,overflow:root.scrollWidth>root.clientWidth,background:getComputedStyle(panel).backgroundColor}});
    assert.ok(geometry.fits && !geometry.overflow,JSON.stringify({width,theme,geometry})); geometries.push({width,theme,...geometry});
    const position=await page.locator('.sws-calendar-day-inspector').evaluate(n=>getComputedStyle(n).position);
    assert.equal(position,'sticky');
  }
  await page.screenshot({path:directory+'/narrow-dark-overlay.png'});
  await page.evaluate(()=>{document.querySelector('#root').style.width='1300px';p.calendarDayInspectorPinned=false});
  await page.setViewportSize({width:1400,height:1000});
  await page.evaluate(()=>calendar.patchCalendarSelection(p,document.querySelector('#root')));
  await page.screenshot({path:directory+'/dark-overlay.png'});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.locator('#outside-focus').focus();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'outside-focus');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.sws-calendar-day-inspector').count(),0);
  await page.waitForFunction(()=>document.activeElement?.classList.contains('sws-calendar-overview-day-head'));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({stableClosedRerender:true,overlayWidthUnchanged:true,singlePanel:true,latestDateWins:true,addAndCompleteCallbacks:true,recordAndReflection:true,lockedDay:true,routineExcludedFromCalendar:true,pinnedResponsiveFallback:true,escapeAndFocus:true,geometries}));
} finally {await browser.close()}
