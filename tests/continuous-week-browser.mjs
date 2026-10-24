// node tests/continuous-week-browser.mjs <playwright module> <obsidian.asar>
// Real App Chrome, shell/header/appearance, Today and Calendar renderers.
// This checks browser containment and interaction; it is not live Obsidian QA.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2]);
const archive = readFileSync(process.argv[3]);
const header = JSON.parse(archive.subarray(16, 16 + archive.readUInt32LE(12)).toString());
const offset = 8 + archive.readUInt32LE(4);
const findCss = files => Object.entries(files).flatMap(([name, entry]) => entry.files ? findCss(entry.files) : name === "app.css" ? [entry] : []);
const entry = findCss(header.files)[0];
assert.ok(entry, "Obsidian host CSS is required");
const hostCss = archive.subarray(offset + Number(entry.offset), offset + Number(entry.offset) + entry.size).toString();
const productCss = readFileSync("styles.css", "utf8");
const directory = ".qa-artifacts/calendar-controls-rail";
mkdirSync(directory, { recursive: true });

const mocks = {
  "../data/weekly-focus": `export async function loadWeeklyPlan(app, date) { return {weekStart:date, note:'保持连续推进。', entries:[{projectId:'project-a',outcome:'完成连续周日历',state:'active'}]}; }`,
  "../data/daily-sidecar": `export async function listDailySidecarDates() { return []; } export async function readDailySidecar() { return null; }`,
  "../data/daily-todo-store": `export async function readDailyTodoInstances() { return []; }`,

  "../data/diary": `export async function readTodosForDate(app, settings, date) { return globalThis.fixtureEntries.find(e=>e.file.basename===date)?.todos || []; } export async function loadDiaryOverviewDate() { return {recordRaw:'完成 Application Shell 的视觉检查。',thoughts:[]}; }`,
  "../data/calendar-index": `export function calendarIndexFor() { return {snapshot:async()=>new Map()}; }`,
  "../data/diary-index": `export function diaryIndexFor() { return {entries:async()=>globalThis.fixtureEntries}; }`,
  "../data/projects": `export async function loadProjects() { return globalThis.fixtureProjects; }`
};
const bundle = await build({
  stdin: { contents: `export { ensureHomepageShell, applyRootAppearance } from './src/render/homepage.ts'; export { patchWorkspaceNavLevel, patchHeaderBranding } from './src/render/header.ts'; export { renderCalendarWorkspace, patchCalendarSelection, patchCalendarHeaderContext, renderTacticalWeekWorkspace, scrollCalendarToDate, disposeCalendarWorkspace, refreshCalendarDayData, prefetchCalendarWorkspaceData } from './src/render/calendar.ts'; export { CalendarPeriodModal } from './src/actions/calendar-period-modal.ts'; export { calendarMonthNavigationWeek } from './src/render/calendar-week-window.ts'; export { calendarAnchorForMonth } from './src/data/calendar.ts'; export { renderDispatchConsole, renderMainlineRail } from './src/render/workspace.ts'; export { applyHeroReadability } from './src/render/hero-readability.ts'; export { patchHeaderContext } from './src/render/header.ts'; export { DEFAULT_SETTINGS } from './src/settings/model.ts';`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, write: false, format: "iife", globalName: "fixture",
  alias: { obsidian: resolve("tests/obsidian-shim.mjs") },
  plugins: [{ name: "shell-fixture", setup(b) {
    b.onLoad({ filter: /src[\\/]render[\\/]workspace\.ts$/ }, args => ({ contents: readFileSync(args.path, "utf8").replace("function renderMainlineRail(", "export function renderMainlineRail("), loader: "ts" }));
    b.onLoad({ filter: /src[\\/]render[\\/]homepage\.ts$/ }, args => ({ contents: readFileSync(args.path, "utf8").replace("function ensureHomepageShell(", "export function ensureHomepageShell(").replace("function applyRootAppearance(", "export function applyRootAppearance("), loader: "ts" }));
    b.onResolve({ filter: /^\.\.\/data\/(diary|calendar-index|diary-index|projects|weekly-focus|daily-sidecar|daily-todo-store)$/ }, args => args.importer.endsWith("calendar.ts") ? { path: args.path, namespace: "vault-fixture" } : undefined);
    b.onLoad({ filter: /.*/, namespace: "vault-fixture" }, args => ({ contents: mocks[args.path], loader: "js" }));
    b.onLoad({ filter: /obsidian-shim\.mjs$/ }, args => ({ contents: readFileSync(args.path, "utf8").replace("export function setIcon() {}", `export function setIcon(parent, name) {
      const paths = {home:'M3 10 12 3l9 7v10H3Z M9 20v-7h6v7', 'calendar-range':'M3 5h18v16H3Z M3 9h18 M7 3v4 M17 3v4 M7 13h10 M7 17h6', 'calendar-days':'M3 5h18v16H3Z M3 9h18 M7 3v4 M17 3v4 M7 13h1 M12 13h1 M17 13h1 M7 17h1 M12 17h1', 'folder-kanban':'M3 7V4h6l3 3h9v13H3Z M7 11v5 M12 11v3 M17 11v6', scale:'M12 3v18 M5 21h14 M4 7h16 M6 7l-4 8h8Z M18 7l-4 8h8Z', 'chart-no-axes-combined':'M4 20v-4 M9 20v-8 M14 20v-5 M19 20V9 M3 12l6-5 5 3 7-7', award:'M8 13 6 22l6-3 6 3-2-9 M18 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0', 'package-search':'M3 7 12 2l9 5v11l-9 4-9-4Z M3 7l9 5 9-5 M12 12v10'};
      parent.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="'+(paths[name] || 'M12 3v18 M3 12h18')+'"/></svg>';
    }`).replace(/export class Modal \{[\s\S]*?\nexport class PluginSettingTab/, `export class Modal {
      constructor(app) {this.app=app;this.modalEl=document.createElement('div');this.modalEl.className='modal';this.contentEl=document.createElement('div');this.contentEl.className='modal-content';this.modalEl.append(this.contentEl);this.containerEl=document.createElement('div');this.containerEl.className='modal-container';this.containerEl.setAttribute('role','dialog');this.containerEl.setAttribute('aria-modal','true');this.containerEl.append(this.modalEl);}
      open() {this.origin=document.activeElement;document.body.append(this.containerEl);this.escape=e=>{if(e.key==='Escape')this.close()};document.addEventListener('keydown',this.escape);this.onOpen();}
      close() {document.removeEventListener('keydown',this.escape);this.containerEl.remove();this.origin?.focus();}
    }
    export class PluginSettingTab`), loader: "js" }));
  } }]
});

const browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const results=[];
try {
 for(const [theme,width,height,motion] of [...['light','dark'].flatMap(theme=>[[1366,800],[1366,1060],[700,700],[420,700],[320,620]].map(([width,height])=>[theme,width,height,'reduce'])),['light',1366,800,'no-preference'],['dark',420,700,'no-preference']]) {
  if(process.env.SWS_MOTION_ONLY&&motion==='reduce')continue;
  const page=await browser.newPage({viewport:{width,height},reducedMotion:motion});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-09-30T12:00:00+08:00'));
  await page.setContent('<body class="theme-'+theme+'"><div class="workspace-leaf-content" data-type="smart-homepage-view"><div class="view-content"><main id="root" class="smart-homepage-root"></main></div></div></body>');
  await page.addStyleTag({content:hostCss});await page.addStyleTag({content:productCss});await page.addStyleTag({content:'body{display:block;margin:0}.workspace-leaf-content{height:100vh}.view-content{height:100%;overflow:auto}'});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(async()=>{
      globalThis.liveWeekObservers=new Set();globalThis.ResizeObserver=class extends ResizeObserver {constructor(callback){super(callback);liveWeekObservers.add(this)}disconnect(){liveWeekObservers.delete(this);super.disconnect()}};
      HTMLElement.prototype.createEl = function(tag, options = {}) { if (typeof options === "string") options = { cls: options }; const el = document.createElement(tag); if(options.cls) el.className=options.cls; if(options.text) el.textContent=options.text; for(const [key,value] of Object.entries(options.attr || {})) el.setAttribute(key,value); this.append(el); return el; };
      for(const [name,tag] of [["createDiv","div"],["createSpan","span"]]) HTMLElement.prototype[name]=function(options){return this.createEl(tag,options)};
      HTMLElement.prototype.addClass=function(...names){this.classList.add(...names)};
      HTMLElement.prototype.removeClass=function(...names){this.classList.remove(...names)};
      HTMLElement.prototype.removeClasses=function(names){this.classList.remove(...names)};
      HTMLElement.prototype.toggleClass=function(name,on){this.classList.toggle(name,on)};
      HTMLElement.prototype.setAttr=function(name,value){this.setAttribute(name,value)};
      HTMLElement.prototype.setAttrs=function(attrs){for(const [name,value] of Object.entries(attrs)) this.setAttribute(name,value)};
      HTMLElement.prototype.getAttr=function(name){return this.getAttribute(name)};
      HTMLElement.prototype.setText=function(text){this.textContent=text};
      HTMLElement.prototype.empty=function(){this.replaceChildren()};
      HTMLElement.prototype.detach=function(){this.remove()};

    const date='2026-09-30'; const file={basename:date,path:'日记/'+date+'.md'};
    const todos=Array.from({length:10},(_,i)=>({text:'连续日程 '+(i+1),line:i,stableId:'todo-'+i,source:'ordinary',completed:false,important:true,children:[],file}));
    globalThis.fixtureEntries=[{file,content:'# 实录\n已记录。',todos},{file:{basename:'2026-09-29',path:'日记/2026-09-29.md'},content:'---\n日状态: 请假\n日终收卷: true\n关键事件: ["连续日历上线"]\n---\n# 实录\n已验收。',todos:[]}];
    globalThis.fixtureProjects=[{stableId:'project-a',name:'日历项目',dueDate:new Date('2026-10-01T12:00:00'),lifecycleState:'running',abolished:false,file:{path:'项目/日历.md'},cover:{tone:'slate'}}];
    const root=document.querySelector('#root');
    globalThis.counts={};globalThis.p={settings:{...fixture.DEFAULT_SETTINGS,railFillColor:'#31866b',calendarMonthShowKeyEvents:true,calendarProjectDeadlinesEnabled:true,calendarReviewDisplayLayers:['keyEvents','dayState','record','completed','unfinished','project','important']},workspaceLevel:'calendar',calendarView:'month',calendarMonthPresentation:'overview',calendarAnchorDate:date,calendarSelectedDate:date,calendarSelectionSequence:0,calendarFilter:'all',calendarDayInspectorOpen:false,calendarDayInspectorPinned:false,calendarDayInspectorSection:'items',
      app:{vault:{getAbstractFileByPath(){return null}}},renderInstrumentation:{increment(key){counts[key]=(counts[key]||0)+1}},saveSettings:async()=>{},isCalendarCorrectionActive:()=>false,homepageBrandingResourcePath:()=>'',headerBackgroundResourcePath:()=>'',
      selectCalendarDate:async date=>{p.calendarSelectedDate=date;p.calendarDayInspectorOpen=true;p.calendarSelectionSequence++;await fixture.patchCalendarSelection(p,root)},openCalendarDiary(){},openCalendarPeriodPicker(){new fixture.CalendarPeriodModal(p.app,p.calendarAnchorDate,async(year,month)=>{p.calendarSelectionSequence++;p.calendarAnchorDate=fixture.calendarAnchorForMonth(p.calendarAnchorDate,year,month);p.calendarSelectedDate=fixture.calendarAnchorForMonth(p.calendarSelectedDate,year,month);fixture.scrollCalendarToDate(p,root,fixture.calendarMonthNavigationWeek(p.calendarSelectedDate));}).open();},setWorkspaceLevel:level=>{p.workspaceLevel=level;fixture.patchWorkspaceNavLevel(root,level)},
      mainlineBackgroundResourcePath:()=>'',weeklyMainlineBackgroundResourcePath:()=>'', focusController:{store:{active:null,history:[]}},focusPreset:()=>({mode:'free'}),focusScenePreset:()=>null};
    const content=fixture.ensureHomepageShell(p,root,'calendar');fixture.applyRootAppearance(p,root);content.setAttribute('aria-busy','false');
    const staging=document.createElement('div');await fixture.renderCalendarWorkspace(p,staging);content.append(...staging.childNodes);fixture.patchCalendarHeaderContext(p,root,content.querySelector('.sws-calendar-workspace'));
    const heavyReadsAfterFirst={vault:counts['calendar-vault-read']||0,projects:counts['calendar-project-load']||0};
    await fixture.prefetchCalendarWorkspaceData(p);
    await fixture.prefetchCalendarWorkspaceData(p);
    const heavyReadsAfterCache={vault:counts['calendar-vault-read']||0,projects:counts['calendar-project-load']||0};
    if(heavyReadsAfterCache.vault!==heavyReadsAfterFirst.vault||heavyReadsAfterCache.projects!==heavyReadsAfterFirst.projects)throw new Error('calendar warm cache repeated heavy loaders '+JSON.stringify({heavyReadsAfterFirst,heavyReadsAfterCache}));
    globalThis.calendarCacheCounts={heavyReadsAfterFirst,heavyReadsAfterCache};
    globalThis.stableStage=document.querySelector('.sws-calendar-stage');globalThis.stableScroll=document.querySelector('.sws-calendar-week-scroll');
  });
  await new Promise(resolve=>setTimeout(resolve,300)); assert.equal(await page.evaluate(()=>Boolean(document.querySelector('.sws-calendar-week-scroll')?.dataset.firstWeek)),true,'continuous week viewport did not initialize');
  const viewport=page.locator('.sws-calendar-week-scroll');
  await page.evaluate(()=>{globalThis.stablePeriod=document.querySelector('.sws-header-calendar-period')});
  const initial=await viewport.evaluate(el=>({first:el.dataset.firstWeek,rows:+el.dataset.visibleWeeks,height:el.clientHeight,overflow:getComputedStyle(el).overflowY,bar:getComputedStyle(el).scrollbarWidth,weeks:el.querySelectorAll('.sws-calendar-virtual-week').length,dom:el.querySelectorAll('*').length}));
  assert.equal(await page.evaluate(()=>liveWeekObservers.size),1);
  assert.equal(initial.first,'2026-09-28');assert.ok(initial.rows>=3&&initial.rows<=5);assert.equal(initial.overflow,'auto');assert.equal(initial.bar,'none');assert.ok(initial.weeks<=10);
  const scrollOwnership=await page.evaluate(()=>{const view=document.querySelector('.view-content'),root=document.querySelector('#root'),week=document.querySelector('.sws-calendar-week-scroll');return {viewOverflow:getComputedStyle(view).overflowY,viewScrollable:view.scrollHeight>view.clientHeight+1,rootScrollable:root.scrollHeight>root.clientHeight+1,weekScrollable:week.scrollHeight>week.clientHeight+1}});
  assert.equal(scrollOwnership.viewOverflow,'auto');assert.equal(scrollOwnership.viewScrollable,false,JSON.stringify(scrollOwnership));assert.equal(scrollOwnership.rootScrollable,false,JSON.stringify(scrollOwnership));assert.equal(scrollOwnership.weekScrollable,true,JSON.stringify(scrollOwnership));
  const railMetrics=await page.evaluate(()=>{
    const root=document.querySelector('#root');const result=[];
    for(const route of ['dispatch','calendar','week','projects','review','statistics','journey']) {
      const button=root.querySelector('.sws-workspace-rail [data-smart-workspace-nav="'+route+'"]');const svg=button.querySelector('svg');const before=svg.outerHTML;
      const size=getComputedStyle(svg);const inactiveStroke=getComputedStyle(svg.querySelector('.sws-nav-shape,.sws-nav-agenda-inactive-paper')).strokeWidth;
      fixture.patchWorkspaceNavLevel(root,route);
      const shapes=[...svg.querySelectorAll('.sws-nav-shape,.sws-nav-outline-detail,.sws-nav-agenda-inactive-paper,.sws-nav-agenda-inactive-clock')].map(el=>getComputedStyle(el).stroke);
      const fills=[...svg.querySelectorAll('.sws-nav-agenda-active-paper,.sws-nav-agenda-active-clock')].map(el=>getComputedStyle(el).fill);
      const white=[...svg.querySelectorAll('.sws-nav-detail,.sws-nav-dot,.sws-nav-cutout,.sws-nav-agenda-active-detail,.sws-nav-agenda-active-hand,.sws-nav-agenda-active-separator')].map(el=>{const c=getComputedStyle(el);return el.matches('.sws-nav-detail,.sws-nav-agenda-active-detail,.sws-nav-agenda-active-hand,.sws-nav-agenda-active-separator')?c.stroke:c.fill});
      result.push({route,shapes,fills,white,width:parseFloat(size.width),height:parseFloat(size.height),inactiveStroke,stable:before===svg.outerHTML});
    }
    fixture.patchWorkspaceNavLevel(root,'calendar');root.querySelector('.smart-workspace-content').setAttribute('aria-busy','false');fixture.patchCalendarHeaderContext(p,root,root.querySelector('.sws-calendar-workspace'));return result;
  });
  for(const item of railMetrics) { assert.ok(item.stable);assert.equal(item.width,24);assert.equal(item.height,24);assert.equal(item.inactiveStroke,item.route==='review'?'1.35px':'1.4px');if(item.route==='review'){for(const fill of item.fills)assert.equal(fill,'rgb(49, 134, 107)');for(const color of item.white)assert.equal(color,'rgb(255, 255, 255)');}else for(const stroke of item.shapes)assert.equal(stroke,'rgb(49, 134, 107)'); }
  assert.equal(await page.locator('.sws-calendar-toolbar').count(),0);assert.equal(await page.locator('.sws-header-calendar-period').innerText(),'2026年10月');
  const monthHierarchy=await page.evaluate(()=>({outside:getComputedStyle(document.querySelector('[data-calendar-date="2026-09-30"] .sws-calendar-overview-day-number')).color,current:getComputedStyle(document.querySelector('[data-calendar-date="2026-10-01"] .sws-calendar-overview-day-number')).color,eventOpacity:getComputedStyle(document.querySelector('[data-calendar-date="2026-09-30"] .sws-calendar-overview-events')).opacity}));
  assert.notEqual(monthHierarchy.outside,monthHierarchy.current);assert.equal(monthHierarchy.eventOpacity,'0.88');
  await page.locator('.sws-header-calendar-period').click();
  const yearInput=page.getByRole('spinbutton',{name:'年份'});
  await yearInput.fill('2021');await page.getByRole('button',{name:'上一年',exact:true}).click();assert.equal(await yearInput.inputValue(),'2020');await page.getByRole('button',{name:'下一年',exact:true}).click();
  await yearInput.fill('2021.5');await yearInput.press('Enter');assert.equal(await page.getByRole('dialog').count(),1);
  await yearInput.fill('2021');await yearInput.press('Enter');assert.equal(await page.getByRole('button',{name:'2021年1月',exact:true}).evaluate(el=>el===document.activeElement),true);
  if(theme==='light'&&width===1366&&height===800&&motion==='reduce')await page.screenshot({path:directory+'/month-picker.png'});
  await page.getByRole('button',{name:'2021年8月',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(await page.locator('.sws-header-calendar-period').innerText(),'2021年8月');
  assert.equal(await page.locator('.sws-header-calendar-period').evaluate(el=>el===document.activeElement),true);
  await page.locator('.sws-header-calendar-today').click();
  assert.equal(await page.locator('[data-calendar-date="2026-10-01"] .sws-calendar-project-deadline').count(),1);
  await page.locator('[data-calendar-date="2026-09-29"]').hover();await page.locator('.sws-calendar-hover-preview').waitFor();await page.mouse.move(0,0);
  await page.locator('[data-calendar-date="2026-09-30"] .sws-calendar-overview-more').click();await page.locator('.sws-calendar-overflow-preview').waitFor();await page.keyboard.press('Escape');
  await page.locator('[data-calendar-date="2026-09-30"] .sws-calendar-overview-day-head').focus();await page.keyboard.press('Enter');await page.locator('.sws-calendar-day-inspector').waitFor();await page.locator('[data-inspector-pin]').click();assert.equal(await page.locator('[data-inspector-pin]').getAttribute('aria-pressed'),'true');await page.locator('[data-inspector-pin]').click();assert.equal(await page.locator('[data-inspector-pin]').getAttribute('aria-pressed'),'false');await page.keyboard.press('Escape');await page.locator('.sws-calendar-day-inspector').waitFor({state:'detached'});
  await new Promise(resolve=>setTimeout(resolve,motion==='reduce'?50:210));const restoredFocus=await page.evaluate(()=>{const target=document.querySelector('[data-calendar-date="2026-09-30"] .sws-calendar-overview-day-head');const active=document.activeElement;return {ok:target===active,targetConnected:Boolean(target?.isConnected),selectedDate:p.calendarSelectedDate,anchorDate:p.calendarAnchorDate,activeTag:active?.tagName,activeClass:active?.className,activeText:active?.textContent?.trim().slice(0,80)}});assert.equal(restoredFocus.ok,true,JSON.stringify({theme,width,height,motion,restoredFocus}));
  await page.evaluate(()=>fixture.scrollCalendarToDate(p,document.querySelector('#root'),'2026-09-21'));
  await viewport.evaluate(el=>{el.scrollTop+=el.clientHeight/+el.dataset.visibleWeeks*.49});await page.evaluate(()=>new Promise(requestAnimationFrame));
  assert.equal(await page.locator('.sws-header-calendar-period').innerText(),'2026年9月');
  await viewport.evaluate(el=>{el.scrollTop+=el.clientHeight/+el.dataset.visibleWeeks*.02});await new Promise(resolve=>setTimeout(resolve,60));assert.equal(await page.locator('.sws-header-calendar-period').innerText(),'2026年10月');
  await page.locator('.sws-header-calendar-today').click();
  await viewport.hover();await page.mouse.wheel(0,initial.height*1.4);await new Promise(resolve=>setTimeout(resolve,80));assert.notEqual(await viewport.getAttribute('data-first-week'),'2026-09-28');
  for(let i=0;i<40;i++) { await viewport.evaluate((el,i)=>{el.scrollTop+=(i<20?1:-1)*el.clientHeight*80},i); await page.evaluate(()=>new Promise(requestAnimationFrame)); }
  const after=await page.evaluate(()=>({weeks:document.querySelectorAll('.sws-calendar-virtual-week').length,stage:stableStage===document.querySelector('.sws-calendar-stage'),scroll:stableScroll===document.querySelector('.sws-calendar-week-scroll'),counts}));
  assert.ok(after.weeks<=10);assert.ok(after.stage&&after.scroll);assert.equal(after.counts['calendar-workspace-render'],1);assert.equal(after.counts['calendar-month-model-build'],1);
  if(motion==='no-preference') {
    const outlookLatency=await page.evaluate(()=>new Promise(resolve=>{const start=performance.now();[...document.querySelectorAll('.sws-header-calendar-views button')].find(el=>el.textContent==='展望').click();const probe=()=>{const viewport=document.querySelector('.sws-calendar-week-scroll');if(viewport?.getAnimations().length){resolve(performance.now()-start);return}requestAnimationFrame(probe)};requestAnimationFrame(probe)}));
    assert.ok(outlookLatency<80,`Outlook first-frame latency ${outlookLatency.toFixed(1)}ms`);
    await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations()[0].finish());await page.locator('.sws-calendar-perspective-snapshot').waitFor({state:'detached'});
    const naturalLatency=await page.evaluate(()=>new Promise(resolve=>{const start=performance.now();[...document.querySelectorAll('.sws-header-calendar-views button')].find(el=>el.textContent==='本月').click();const probe=()=>{const viewport=document.querySelector('.sws-calendar-week-scroll');if(viewport?.getAnimations().length){resolve(performance.now()-start);return}requestAnimationFrame(probe)};requestAnimationFrame(probe)}));
    assert.ok(naturalLatency<80,`Natural first-frame latency ${naturalLatency.toFixed(1)}ms`);
    await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations()[0].finish());await page.locator('.sws-calendar-perspective-snapshot').waitFor({state:'detached'});
    await viewport.evaluate(el=>{el.scrollTop+=el.clientHeight*3});await page.evaluate(()=>new Promise(requestAnimationFrame));
    const todayLatency=await page.evaluate(()=>new Promise(resolve=>{const start=performance.now();document.querySelector('.sws-header-calendar-today').click();const probe=()=>{const viewport=document.querySelector('.sws-calendar-week-scroll');const today=document.querySelector('[data-calendar-date="2026-09-30"]');if(viewport?.dataset.firstWeek==='2026-09-28'&&today?.classList.contains('is-selected')){resolve(performance.now()-start);return}requestAnimationFrame(probe)};requestAnimationFrame(probe)}));
    assert.ok(todayLatency<50,`Today latency ${todayLatency.toFixed(1)}ms`);
    results.push({theme,width,height,motion,latency:{outlook:outlookLatency,natural:naturalLatency,today:todayLatency}});
  }
  await page.locator('.sws-header-calendar-today').click();await new Promise(resolve=>setTimeout(resolve,80));assert.equal(await viewport.getAttribute('data-first-week'),'2026-09-28');
  assert.ok(await viewport.evaluate(el=>{const week=el.querySelector('[data-week-start="2026-09-28"]');return Math.abs(week.getBoundingClientRect().top-el.getBoundingClientRect().top)<1}));
  const weekdayBeforeReview=await page.locator('.sws-calendar-stage').evaluate(el=>{const weekday=el.querySelector('.sws-calendar-overview-weekdays').getBoundingClientRect();const stage=el.getBoundingClientRect();return {top:weekday.top-stage.top,left:weekday.left-stage.left,width:weekday.width}});
  await page.locator('.sws-header-calendar-views button').filter({hasText:'回顾'}).focus();await page.keyboard.press('Enter');await new Promise(resolve=>setTimeout(resolve,120));assert.equal(await page.locator('[data-calendar-date="2026-09-29"].is-leave-day').count(),1);assert.equal(await page.locator('.sws-header-calendar-views [data-calendar-perspective="review"]').evaluate(el=>el===document.activeElement),true);
  if(motion==='no-preference') {
    await new Promise(resolve=>setTimeout(resolve,35));assert.equal(await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations().length),1);
    const down=await page.locator('.sws-calendar-stage').evaluate((el,weekdayBefore)=>{const incoming=el.querySelector('.sws-calendar-week-scroll');const snapshot=el.parentElement.querySelector('.sws-calendar-perspective-snapshot');const weekday=el.querySelector('.sws-calendar-overview-weekdays');for(const animation of [...incoming.getAnimations(),...snapshot.getAnimations()]){animation.pause();animation.currentTime=120}const weekdayRect=weekday.getBoundingClientRect();const stageRect=el.getBoundingClientRect();const incomingRect=incoming.getBoundingClientRect();const snapshotRect=snapshot.getBoundingClientRect();return {frames:incoming.getAnimations()[0].effect.getKeyframes().map(frame=>frame.transform),gap:Math.abs(incomingRect.bottom-snapshotRect.top),weekdayDelta:{top:Math.abs((weekdayRect.top-stageRect.top)-weekdayBefore.top),left:Math.abs((weekdayRect.left-stageRect.left)-weekdayBefore.left),width:Math.abs(weekdayRect.width-weekdayBefore.width)},snapshotHasWeekdays:Boolean(snapshot.querySelector('.sws-calendar-overview-weekdays'))}},weekdayBeforeReview);
    if(down.gap>=2)console.log({theme,width,height,down});
    assert.match(down.frames[0],/^translateY\(-[\d.]+px\)$/);assert.ok(down.gap<2,`Review slide seam ${down.gap}px`);assert.equal(down.snapshotHasWeekdays,false);assert.ok(down.weekdayDelta.top<1&&down.weekdayDelta.left<1&&down.weekdayDelta.width<1,`Weekday strip moved during Review: ${JSON.stringify(down.weekdayDelta)}`);
    await page.screenshot({path:directory+'/review-slide-'+theme+'-'+width+'.png'});
    await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations()[0].finish());
    await page.locator('.sws-calendar-perspective-snapshot').waitFor({state:'detached'});
  } else assert.equal(await page.locator('.sws-calendar-perspective-snapshot').count(),0);
  // The picker remains a picker in Review, and selecting a month retains perspective.
  await page.locator('.sws-header-calendar-period').click();await yearInput.fill('2024');await page.getByRole('button',{name:'2024年2月',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(await page.locator('.sws-header-calendar-period').innerText(),'2024年2月');assert.equal(await page.locator('.sws-calendar-workspace').getAttribute('data-calendar-perspective'),'review');
  await page.locator('.sws-header-calendar-today').click();
  const weekdayBeforeOutlook=await page.locator('.sws-calendar-stage').evaluate(el=>{const weekday=el.querySelector('.sws-calendar-overview-weekdays').getBoundingClientRect();const stage=el.getBoundingClientRect();return {top:weekday.top-stage.top,left:weekday.left-stage.left,width:weekday.width}});
  await page.locator('.sws-header-calendar-views button').filter({hasText:'展望'}).click();
  if(motion==='no-preference') {
    await new Promise(resolve=>setTimeout(resolve,35));assert.equal(await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations().length),1);
    const up=await page.locator('.sws-calendar-stage').evaluate((el,weekdayBefore)=>{const incoming=el.querySelector('.sws-calendar-week-scroll');const snapshot=el.parentElement.querySelector('.sws-calendar-perspective-snapshot');const weekday=el.querySelector('.sws-calendar-overview-weekdays');for(const animation of [...incoming.getAnimations(),...snapshot.getAnimations()]){animation.pause();animation.currentTime=120}const weekdayRect=weekday.getBoundingClientRect();const stageRect=el.getBoundingClientRect();return {frames:incoming.getAnimations()[0].effect.getKeyframes().map(frame=>frame.transform),gap:Math.abs(snapshot.getBoundingClientRect().bottom-incoming.getBoundingClientRect().top),weekdayDelta:{top:Math.abs((weekdayRect.top-stageRect.top)-weekdayBefore.top),left:Math.abs((weekdayRect.left-stageRect.left)-weekdayBefore.left),width:Math.abs(weekdayRect.width-weekdayBefore.width)}}},weekdayBeforeOutlook);assert.match(up.frames[0],/^translateY\([\d.]+px\)$/);assert.ok(up.gap<2,`Outlook slide seam ${up.gap}px`);assert.ok(up.weekdayDelta.top<1&&up.weekdayDelta.left<1&&up.weekdayDelta.width<1,`Weekday strip moved during Outlook: ${JSON.stringify(up.weekdayDelta)}`);
    await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations()[0].finish());await page.locator('.sws-calendar-perspective-snapshot').waitFor({state:'detached'});
    // Fast direction reversals keep just one inert snapshot, then clean up on wheel.
    await page.evaluate(()=>{const views=document.querySelector('.sws-header-calendar-views');[...views.querySelectorAll('button')].find(el=>el.textContent==='回顾').click();[...views.querySelectorAll('button')].find(el=>el.textContent==='展望').click()});
    await new Promise(resolve=>setTimeout(resolve,35));assert.equal(await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations().length),1);assert.equal(await page.locator('.sws-calendar-perspective-snapshot').count(),1);assert.equal(await page.locator('.sws-calendar-perspective-snapshot').getAttribute('inert'),'');
    await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').hover();await page.mouse.wheel(0,20);await page.locator('.sws-calendar-perspective-snapshot').waitFor({state:'detached'});assert.equal(await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations().length),0);
    assert.equal(await page.evaluate(()=>liveWeekObservers.size),1);
  }
  await page.locator('.sws-header-calendar-period').click();await yearInput.fill('2021');await page.getByRole('button',{name:'2021年10月',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(await page.locator('.sws-header-calendar-period').innerText(),'2021年10月');
  await page.locator('.sws-header-calendar-today').click();assert.equal(await viewport.count(),1);
  assert.equal(await page.evaluate(()=>counts['calendar-month-model-build']),1);
  await page.locator('.sws-header-calendar-period').click();await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.locator('.sws-header-calendar-period').evaluate(el=>el===document.activeElement),true);
  await page.screenshot({path:directory+'/calendar-'+theme+'-'+width+'x'+height+'-'+motion+'.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.querySelector('#root').scrollWidth>document.querySelector('#root').clientWidth+1),false);
  if(motion==='no-preference') {await page.locator('.sws-header-calendar-views button').filter({hasText:'回顾'}).click();await new Promise(resolve=>setTimeout(resolve,35));assert.equal(await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations().length),1);}
  await page.evaluate(()=>fixture.disposeCalendarWorkspace(document.querySelector('#root')));assert.equal(await page.evaluate(()=>liveWeekObservers.size),0);assert.equal(await page.locator('.sws-calendar-perspective-snapshot').count(),0);assert.equal(await page.locator('.sws-calendar-stage .sws-calendar-week-scroll').evaluate(el=>el.getAnimations().length),0);
  assert.deepEqual(errors,[]);results.push({theme,width,height,motion,initial,after,railMetrics});
  await page.close();
 }
 // Weekly Hero runs through the real renderer, automatic sampler and both settings owners.
 for(const image of ['bright','dark','street']) for(const tone of ['auto','dark','light']) {
   const page=await browser.newPage({viewport:{width:1100,height:760},reducedMotion:'reduce'});await page.clock.setFixedTime(new Date('2026-09-30T12:00:00+08:00'));
   await page.setContent('<body class="theme-light"><main id="root" class="smart-homepage-root"><div class="smart-homepage-header"><div class="sws-page-context"></div></div><div id="content"></div></main></body>');
   await page.addStyleTag({content:hostCss});await page.addStyleTag({content:productCss});await page.addScriptTag({content:bundle.outputFiles[0].text});
   await page.evaluate(async({image,tone})=>{
      HTMLElement.prototype.createEl = function(tag, options = {}) { if (typeof options === "string") options = { cls: options }; const el = document.createElement(tag); if(options.cls) el.className=options.cls; if(options.text) el.textContent=options.text; for(const [key,value] of Object.entries(options.attr || {})) el.setAttribute(key,value); this.append(el); return el; };
      for(const [name,tag] of [["createDiv","div"],["createSpan","span"]]) HTMLElement.prototype[name]=function(options){return this.createEl(tag,options)};
      HTMLElement.prototype.addClass=function(...names){this.classList.add(...names)};
      HTMLElement.prototype.removeClass=function(...names){this.classList.remove(...names)};
      HTMLElement.prototype.removeClasses=function(names){this.classList.remove(...names)};
      HTMLElement.prototype.toggleClass=function(name,on){this.classList.toggle(name,on)};
      HTMLElement.prototype.setAttr=function(name,value){this.setAttribute(name,value)};
      HTMLElement.prototype.setAttrs=function(attrs){for(const [name,value] of Object.entries(attrs)) this.setAttribute(name,value)};
      HTMLElement.prototype.getAttr=function(name){return this.getAttribute(name)};
      HTMLElement.prototype.setText=function(text){this.textContent=text};
      HTMLElement.prototype.empty=function(){this.replaceChildren()};
      HTMLElement.prototype.detach=function(){this.remove()};

    const bg=image==='bright'?'#ffe12b':image==='dark'?'#101724':'#eacc42';
    const shapes=image==='street'?'<path d="M20 120H120V40H240V140H340V20H450V150H600V70H740V200H920V20H1050V220" stroke="#242933" stroke-width="90"/>':'';
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="400"><rect width="1100" height="400" fill="'+bg+'"/>'+shapes+'</svg>';
    const resource='data:image/svg+xml,'+encodeURIComponent(svg);globalThis.fixtureEntries=[];globalThis.fixtureProjects=[{stableId:'project-a',name:'连续日历与项目主线',file:{path:'项目/日历.md'},cover:{tone:'slate'}}];
    globalThis.p={settings:{...fixture.DEFAULT_SETTINGS,weeklyMainlineBackgroundMode:'custom',weeklyMainlineBackgroundImagePath:image+'.svg',weeklyMainlineBackgroundTextTone:tone},calendarAnchorDate:'2026-09-30',calendarSelectedDate:'2026-09-30',app:{vault:{getAbstractFileByPath(){return null},adapter:{readBinary:async()=>new TextEncoder().encode(svg).buffer}}},renderInstrumentation:{increment(){}},weeklyMainlineBackgroundResourcePath:()=>resource};
    const root=document.querySelector('#root');fixture.applyRootAppearance(p,root);const range=await fixture.renderTacticalWeekWorkspace(p,document.querySelector('#content'));fixture.patchHeaderContext(root,'本周',range);
    p.settings.mainlineBackgroundMode='custom';p.settings.mainlineBackgroundImagePath=image+'.svg';p.settings.mainlineBackgroundTextTone=tone;p.mainlineBackgroundResourcePath=()=>resource;p.focusController={active:null,store:{history:async()=>[]}};p.focusPreset={mode:'pomodoro',workMinutes:25,breakMinutes:5};
    const today=root.createDiv('today-fixture');fixture.renderMainlineRail(p,today,{mainline:{ref:{kind:'todo'},title:'完成连续周日历',projectName:'Today 文字对比验证',completed:false},projects:[],todos:[],projectActions:[],report:{closed:false}});

   },{image,tone});
   await new Promise(resolve=>setTimeout(resolve,80));assert.equal(await page.locator('.sws-weekly-focus').evaluate(el=>el.matches('.is-text-dark,.is-text-light')),true);
   await new Promise(resolve=>setTimeout(resolve,80));assert.equal(await page.locator('.sws-mainline-rail').evaluate(el=>el.matches('.is-text-dark,.is-text-light')),true);
   await page.locator('.sws-mainline-rail').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
   await page.locator('.sws-weekly-focus').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
   const metrics=await page.evaluate(()=>{const hero=document.querySelector('.sws-weekly-focus');const style=getComputedStyle(hero,'::after');return {tone:hero.classList.contains('is-text-light')?'light':'dark',veil:style.backgroundImage,opacity:style.opacity,rhythm:document.querySelectorAll('.sws-weekly-rhythm').length,header:document.querySelector('.sws-page-context').textContent,title:getComputedStyle(hero.querySelector('h3')).color,reminder:getComputedStyle(hero.querySelector('.sws-weekly-carry-callout')).color,reminderAction:getComputedStyle(hero.querySelector('.sws-weekly-carry-callout button')).color,status:getComputedStyle(hero.querySelector('.sws-weekly-focus-status')).color,statusInCopy:!!hero.querySelector('.sws-weekly-focus-copy .sws-weekly-focus-status'),statusLeftFraction:(hero.querySelector('.sws-weekly-focus-status').getBoundingClientRect().left-hero.getBoundingClientRect().left)/hero.getBoundingClientRect().width,calloutBackground:getComputedStyle(hero.querySelector('.sws-weekly-carry-callout')).backgroundColor};});
   if(metrics.title!==metrics.reminder||metrics.title!==metrics.status) console.log({image,tone,metrics});
   const todayMetrics=await page.evaluate(()=>{const hero=document.querySelector('.sws-mainline-rail');return {tone:hero.classList.contains('is-text-light')?'light':'dark',veil:getComputedStyle(hero,'::before').backgroundImage,strength:hero.style.getPropertyValue('--sws-hero-veil-strength')};});
   assert.equal(todayMetrics.tone,metrics.tone);assert.equal(todayMetrics.veil,metrics.veil);assert.equal(todayMetrics.strength,String(.42));
   assert.equal(metrics.statusInCopy,true);assert.ok(metrics.statusLeftFraction<.48);assert.equal(metrics.rhythm,0);assert.equal(metrics.header,'本周09.28–10.04');assert.equal(metrics.tone,tone==='auto'?(image==='dark'?'light':'dark'):tone);assert.match(metrics.veil,/linear-gradient/);assert.equal(metrics.opacity,'1');assert.equal(metrics.title,metrics.reminder);assert.equal(metrics.title,metrics.status);assert.equal(metrics.title,metrics.reminderAction);assert.equal(metrics.calloutBackground,'rgba(0, 0, 0, 0)');
   await page.screenshot({path:directory+'/week-'+image+'-'+tone+'.png',fullPage:true});
   const strength=await page.evaluate(async()=>{
     const gradients=[];for(const value of [0,100]) {
       p.settings.weeklyMainlineBackgroundOverlayStrength=value;const content=document.querySelector('#content');content.empty();await fixture.renderTacticalWeekWorkspace(p,content);const hero=content.querySelector('.sws-weekly-focus');await fixture.applyHeroReadability(p,hero,'week');gradients.push(getComputedStyle(hero,'::after').backgroundImage);
     }return gradients;
   });assert.notEqual(strength[0],strength[1]);for(const gradient of strength)assert.match(gradient,/rgba\(.*0\) 100%/);
   results.push({image,tone,metrics});await page.close();
 }
 writeFileSync(directory+'/browser-results.json',JSON.stringify(results,null,2));console.log('Calendar controls browser PASS: 12 viewport/theme/motion cases, picker across all 3 perspectives, and 9 Hero image/tone cases');
} finally {await browser.close();}
