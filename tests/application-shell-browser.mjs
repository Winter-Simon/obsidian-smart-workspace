// node tests/application-shell-browser.mjs <playwright module> <obsidian.asar>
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
const directory = ".qa-artifacts/application-chrome-v2";
mkdirSync(directory, { recursive: true });

const mocks = {
  "../data/diary": `export async function readTodosForDate(app, settings, date) { return globalThis.fixtureEntries.find(e=>e.file.basename===date)?.todos || []; } export async function loadDiaryOverviewDate() { return {recordRaw:'完成 Application Shell 的视觉检查。',thoughts:[]}; }`,
  "../data/calendar-index": `export function calendarIndexFor() { return {snapshot:async()=>new Map()}; }`,
  "../data/diary-index": `export function diaryIndexFor() { return {entries:async()=>globalThis.fixtureEntries}; }`,
  "../data/daily-sidecar": `export async function listDailySidecarDates() { return []; } export async function readDailySidecar() { return null; }`,
  "../data/daily-todo-store": `export async function readDailyTodoInstances() { return []; }`,
  "../data/projects": `export async function loadProjects() { return []; }`
};
const bundle = await build({
  stdin: { contents: `export { ensureHomepageShell, applyRootAppearance } from './src/render/homepage.ts'; export { patchWorkspaceNavLevel, patchHeaderBranding } from './src/render/header.ts'; export { renderCalendarWorkspace, patchCalendarSelection } from './src/render/calendar.ts'; export { renderDispatchConsole } from './src/render/workspace.ts'; export { DEFAULT_SETTINGS } from './src/settings/model.ts';`, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, write: false, format: "iife", globalName: "fixture",
  alias: { obsidian: resolve("tests/obsidian-shim.mjs") },
  plugins: [{ name: "shell-fixture", setup(b) {
    b.onLoad({ filter: /src[\\/]render[\\/]homepage\.ts$/ }, args => ({ contents: readFileSync(args.path, "utf8").replace("function ensureHomepageShell(", "export function ensureHomepageShell(").replace("function applyRootAppearance(", "export function applyRootAppearance("), loader: "ts" }));
    b.onResolve({ filter: /^\.\.\/data\/(diary|calendar-index|diary-index|daily-sidecar|daily-todo-store|projects)$/ }, args => args.importer.endsWith("calendar.ts") ? { path: args.path, namespace: "vault-fixture" } : undefined);
    b.onLoad({ filter: /.*/, namespace: "vault-fixture" }, args => ({ contents: mocks[args.path], loader: "js" }));
    b.onLoad({ filter: /obsidian-shim\.mjs$/ }, args => ({ contents: readFileSync(args.path, "utf8").replace("export function setIcon() {}", `export function setIcon(parent, name) {
      const paths = {home:'M3 10 12 3l9 7v10H3Z M9 20v-7h6v7', 'calendar-range':'M3 5h18v16H3Z M3 9h18 M7 3v4 M17 3v4 M7 13h10 M7 17h6', 'calendar-days':'M3 5h18v16H3Z M3 9h18 M7 3v4 M17 3v4 M7 13h1 M12 13h1 M17 13h1 M7 17h1 M12 17h1', 'folder-kanban':'M3 7V4h6l3 3h9v13H3Z M7 11v5 M12 11v3 M17 11v6', scale:'M12 3v18 M5 21h14 M4 7h16 M6 7l-4 8h8Z M18 7l-4 8h8Z', 'chart-no-axes-combined':'M4 20v-4 M9 20v-8 M14 20v-5 M19 20V9 M3 12l6-5 5 3 7-7', award:'M8 13 6 22l6-3 6 3-2-9 M18 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0', 'package-search':'M3 7 12 2l9 5v11l-9 4-9-4Z M3 7l9 5 9-5 M12 12v10'};
      parent.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="'+(paths[name] || 'M12 3v18 M3 12h18')+'"/></svg>';
    }`), loader: "js" }));
  } }]
});
const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const results = [];
try {
  for (const theme of ["light", "dark"]) for (const width of [1366, 1024, 700, 420, 320]) for (const motion of ["reduce", "no-preference"]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: motion });
    await page.clock.setFixedTime(new Date('2026-09-14T12:00:00+08:00'));
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent(`<body class="theme-${theme}"><div class="workspace-leaf-content" data-type="smart-homepage-view"><div class="view-content"><main id="root" class="smart-homepage-root"></main></div></div></body>`);
    await page.addStyleTag({ content: hostCss });
    await page.addStyleTag({ content: productCss });
    await page.addStyleTag({ content: "body{display:block;margin:0}.workspace-leaf-content{height:900px}.view-content{height:100%;overflow:auto}" });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(async () => {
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
      const date="2026-09-15";
      globalThis.fixtureEntries=[{file:{basename:date,path:'日记/'+date+'.md'},content:'# 实录\n完成视觉检查。',todos:Array.from({length:10},(_,i)=>({text:'工作面验证任务 '+(i+1),line:i,stableId:'shell-todo-'+i,source:'ordinary',completed:false,important:i===0,children:[],file:{path:'日记/'+date+'.md',basename:date}}))}];
      const root=document.querySelector('#root');
      globalThis.p={settings:{...fixture.DEFAULT_SETTINGS,focusCollectionRewardsEnabled:true,calendarMonthShowPastEvents:true,calendarMonthShowCompletedPastEvents:true},workspaceLevel:'calendar',calendarView:'month',calendarMonthPresentation:'overview',calendarAnchorDate:date,calendarSelectedDate:date,calendarSelectionSequence:0,calendarFilter:'all',calendarDayInspectorOpen:false,calendarDayInspectorPinned:false,calendarDayInspectorSection:'items',
        app:{vault:{getAbstractFileByPath(){return null}}},renderInstrumentation:{increment(){}},saveSettings:async()=>{},isCalendarCorrectionActive:()=>false,
        homepageBrandingResourcePath:()=>'',headerBackgroundResourcePath:()=>'',
        prefetchCalls:[],prefetchWorkspaceLevel:async level=>{p.prefetchCalls.push(level)},
        setWorkspaceLevel:level=>{p.workspaceLevel=level},
        selectCalendarDate:async date=>{p.calendarSelectedDate=date;p.calendarDayInspectorOpen=true;p.calendarSelectionSequence++;await fixture.patchCalendarSelection(p,root)},
        setCalendarFilter:async filter=>{p.calendarFilter=filter;await fixture.patchCalendarSelection(p,root)},
        toolCalls:[],openGenericFocusLauncher:()=>p.toolCalls.push('focus'),openThoughtTitleModal:async()=>p.toolCalls.push('thought'),openProjectCreateModal:()=>p.toolCalls.push('project'),refreshHomepage:async()=>p.toolCalls.push('refresh'),openCalendarDiary:async()=>{},setCalendarView:async()=>{},requestCalendarHistoryCorrection:()=>{}
      };
      fixture.applyRootAppearance(p,root);
      const content=fixture.ensureHomepageShell(p,root,'calendar');
      await fixture.renderCalendarWorkspace(p,content);
      const frameRect=node=>{const r=node.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}};
      globalThis.stable={main:root.querySelector('.sws-workspace-main'),header:root.querySelector('.smart-homepage-header'),nav:root.querySelector('[data-smart-workspace-nav="calendar"]'),svg:root.querySelector('[data-smart-workspace-nav="calendar"] svg'),frame:{rail:frameRect(root.querySelector('.sws-workspace-rail')),main:frameRect(root.querySelector('.sws-workspace-main'))}};
    });
    const metrics = await page.evaluate(() => {
      const root=document.querySelector('#root'), main=root?.querySelector('.sws-workspace-main'), rail=root?.querySelector('.sws-workspace-rail'), board=root?.querySelector('.sws-calendar-overview'), header=root?.querySelector('.smart-homepage-header'); if(!root||!main||!rail||!board||!header) throw new Error('shell selector mismatch '+JSON.stringify({root:!!root,main:!!main,rail:!!rail,board:!!board,header:!!header}));
      const rect=main.getBoundingClientRect(), cs=getComputedStyle(main), hc=getComputedStyle(header);
      const selected=rail.querySelector('[aria-current="page"]') || rail.querySelector('[data-smart-workspace-nav="calendar"]'), sr=selected.getBoundingClientRect();
      return { containerWidth:root.clientWidth-parseFloat(getComputedStyle(root).paddingLeft)-parseFloat(getComputedStyle(root).paddingRight),mainRadius:cs.borderRadius,mainShadow:cs.boxShadow,clip:cs.overflow,
        railVisible:getComputedStyle(rail).display!=="none",railBackground:getComputedStyle(rail).backgroundColor,railBorder:getComputedStyle(rail).borderRightWidth,railRadius:getComputedStyle(rail).borderRadius,railWidth:rail.getBoundingClientRect().width,selectedWidth:sr.width,selectedHeight:sr.height,selectedBorder:getComputedStyle(selected).borderWidth,selectedShadow:getComputedStyle(selected).boxShadow,
        rootOverflow:root.scrollWidth>root.clientWidth+1,mainOverflow:main.scrollWidth>main.clientWidth+1,
        overflowOwners:main.scrollWidth>main.clientWidth+1 ? Array.from(main.querySelectorAll('*')).filter(el=>{const r=el.getBoundingClientRect();return r.right>rect.right+1 && !el.closest('.smart-workspace-nav')}).slice(0,6).map(el=>el.className) : [],
        headerInsideMain:main.contains(header),headerShadow:hc.boxShadow,headerOverflow:header.scrollWidth>header.clientWidth+1,toolbarAbsent:!root.querySelector('.sws-calendar-toolbar'),actionsContained:header.contains(root.querySelector('.smart-homepage-actions')),
        boardRadius:getComputedStyle(board).borderRadius,boardBorder:getComputedStyle(board).borderWidth,boardShadow:getComputedStyle(board).boxShadow,
        transition:getComputedStyle(rail.querySelector('button')).transitionDuration,viewOverflowY:getComputedStyle(root.closest('.view-content')).overflowY,activeShapeFill:getComputedStyle(selected.querySelector('.sws-nav-shape')).fill };
    });
    assert.equal(metrics.mainRadius,"14px"); assert.equal(metrics.mainShadow,"none"); assert.equal(metrics.clip,"clip"); assert.equal(metrics.viewOverflowY,'auto'); assert.notEqual(metrics.activeShapeFill,'none');
    assert.equal(metrics.railVisible,metrics.containerWidth>679,JSON.stringify({theme,width,...metrics})); assert.equal(metrics.railBackground,'rgba(0, 0, 0, 0)');
    assert.equal(metrics.railBorder,'0px'); assert.equal(metrics.railRadius,'0px');
    if(metrics.railVisible) { assert.equal(metrics.railWidth,56); assert.equal(metrics.selectedWidth,40); assert.equal(metrics.selectedHeight,40); assert.equal(metrics.selectedBorder,'0px'); assert.equal(metrics.selectedShadow,'none'); }
    assert.equal(metrics.rootOverflow,false,JSON.stringify({theme,width,motion,...metrics})); assert.equal(metrics.mainOverflow,false,JSON.stringify({theme,width,motion,...metrics}));
    assert.ok(metrics.headerInsideMain && metrics.toolbarAbsent && metrics.actionsContained,JSON.stringify(metrics)); assert.equal(metrics.headerShadow,'none'); assert.equal(metrics.headerOverflow,false);
    assert.equal(metrics.boardRadius,"0px"); assert.equal(metrics.boardBorder,"0px"); assert.equal(metrics.boardShadow,"none"); if(motion==='reduce') assert.equal(metrics.transition,"0s");
    for(const label of ['开始专注','打开思论','新建项目','刷新工作区']) await page.locator('.smart-homepage-header').getByRole('button',{name:label,exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>p.toolCalls),['focus','thought','project','refresh']);
    const nav = page.locator(metrics.railVisible ? '.sws-workspace-rail' : '.smart-workspace-nav');
    if(metrics.railVisible){
      await nav.locator('[data-smart-workspace-nav="week"]').hover();
      const hoverState=await page.evaluate(()=>({sameRail:stable.nav.closest('.sws-workspace-rail')===document.querySelector('.sws-workspace-rail'),activeCount:document.querySelectorAll('.sws-workspace-rail [aria-current="page"]').length,active:document.querySelector('.sws-workspace-rail [aria-current="page"]')?.dataset.smartWorkspaceNav,hoverBg:getComputedStyle(document.querySelector('.sws-workspace-rail [data-smart-workspace-nav="week"]')).backgroundColor}));
      assert.equal(hoverState.sameRail,true);assert.equal(hoverState.activeCount,1);assert.equal(hoverState.active,'calendar');assert.notEqual(hoverState.hoverBg,'rgba(0, 0, 0, 0)',JSON.stringify(hoverState));
      assert.ok((await page.evaluate(()=>p.prefetchCalls)).includes('week'),'hover must prefetch Week route data');
      await page.mouse.move(width-4,4);
    }
    await page.keyboard.press('Tab');
    await nav.locator('[data-smart-workspace-nav="projects"]').focus();
    assert.equal(await nav.locator('[data-smart-workspace-nav="projects"]').evaluate(el=>el.matches(':focus-visible')),true);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.sws-app-header-title').innerText(),'');
    assert.equal(await page.locator('.sws-page-context').isHidden(),true);
    assert.equal(await nav.locator('[data-smart-workspace-nav="calendar"]').getAttribute('aria-current'),'page','Rail must stay on the painted route while target loads');
    assert.equal(await nav.locator('[data-smart-workspace-nav="projects"]').getAttribute('aria-current'),'false');
    await page.evaluate(()=>{
      const root=document.querySelector('#root');
      const live=root.querySelector('.smart-workspace-content');
      const liveLevel=live.dataset.smartWorkspaceLevel;
      fixture.ensureHomepageShell(p,root,'projects');
      if(live.dataset.smartWorkspaceLevel!==liveLevel) throw new Error('ensureHomepageShell relabelled live route before commit');
      // Production commit: content identity and Rail selection change in one task.
      live.dataset.smartWorkspaceLevel='projects';
      fixture.patchWorkspaceNavLevel(root,'projects');
      live.setAttribute('aria-busy','false');
    });
    assert.equal(await nav.locator('[data-smart-workspace-nav="projects"]').getAttribute('aria-current'),'page');
    assert.equal(await page.locator('.smart-workspace-content').getAttribute('data-smart-workspace-level'),'projects');
    await page.evaluate(()=>{
      const root=document.querySelector('#root'),content=root.querySelector('.smart-workspace-content');
      p.workspaceLevel='calendar';content.dataset.smartWorkspaceLevel='calendar';fixture.patchWorkspaceNavLevel(root,'calendar');
    });
    assert.ok(await page.evaluate(()=>stable.main===document.querySelector('.sws-workspace-main') && stable.header===document.querySelector('.smart-homepage-header') && stable.svg===stable.nav.querySelector('svg')));
    // Accent changes must not affect primary navigation selection.
    const selected=nav.locator('[data-smart-workspace-nav="calendar"]');
    await selected.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    const selectedBefore=await selected.evaluate(el=>getComputedStyle(el).backgroundColor);
    await page.evaluate(()=>document.querySelector('#root').style.setProperty('--interactive-accent','#ff0000'));
    assert.equal(await selected.evaluate(el=>getComputedStyle(el).backgroundColor),selectedBefore);
    await page.evaluate(()=>{document.querySelector('#root').style.removeProperty('--interactive-accent');document.activeElement.blur()});
    // Branding updates remain page-local and never rebuild the persistent Header.
    await page.evaluate(()=>{
      p.homepageBrandingResourcePath=()=> 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><text x="1" y="14">SWS</text></svg>');
      fixture.patchHeaderBranding(p,stable.header);
    });
    assert.equal(await page.locator('.smart-homepage-header .smart-homepage-branding-image').count(),1);
    assert.equal(await page.locator('#root .smart-homepage-branding-image').count(),1);
    await page.evaluate(()=>{p.homepageBrandingResourcePath=()=>'';fixture.patchHeaderBranding(p,stable.header)});
    if(motion==='reduce') await page.screenshot({path:`${directory}/calendar-${theme}-${width}.png`,fullPage:true});
    await page.locator('[data-calendar-date="2026-09-15"] .sws-calendar-overview-more').click();
    await page.locator('.sws-calendar-overflow-preview').waitFor();
    assert.equal(await page.locator('.sws-calendar-overflow-preview').evaluate(el=>getComputedStyle(el).backgroundColor),await page.locator('#root').evaluate(el=>getComputedStyle(el).getPropertyValue('--sws-surface-raised').trim()).then(value=>page.evaluate(value=>{const node=document.createElement('div');node.style.background=value;document.querySelector('#root').append(node);const color=getComputedStyle(node).backgroundColor;node.remove();return color},value)));
    await page.keyboard.press('Escape');
    await page.locator('.sws-calendar-overflow-preview').waitFor({state:'detached'});
    await page.locator('[data-calendar-date="2026-09-15"] .sws-calendar-overview-day-head').click();
    await page.locator('.sws-calendar-day-inspector').waitFor();
    await page.locator('.sws-calendar-day-inspector').evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    const inspectorFits=await page.locator('.sws-calendar-day-inspector').evaluate(el=>{const r=el.getBoundingClientRect(),m=el.closest('.sws-workspace-main').getBoundingClientRect();return r.left>=m.left && r.right<=m.right && r.top>=m.top && r.bottom<=m.bottom});
    assert.ok(inspectorFits,`Inspector clipped at ${theme}/${width}`);
    const brightness=await page.evaluate(()=>{
      const root=document.querySelector('#root');
      const rgb=node=>{const canvas=document.createElement('canvas'),context=canvas.getContext('2d');canvas.width=canvas.height=1;context.fillStyle=getComputedStyle(node).backgroundColor;context.fillRect(0,0,1,1);return Array.from(context.getImageData(0,0,1,1).data)};
      const inspector=root.querySelector('.sws-calendar-day-inspector'),body=inspector.querySelector('.sws-calendar-inspector-body');
      // Match the real Focus portal's body attachment, not Root inheritance.
      const popover=document.body.createDiv('sws-focus-source-popover');
      popover.style.visibility='hidden';
      const statistics=document.body.createDiv('sws-statistics-tooltip tone-blue');statistics.style.visibility='hidden';statistics.style.setProperty('--sws-modal-opacity','0%');
      const result={shell:rgb(root),main:rgb(stable.main),content:rgb(root.querySelector('.sws-calendar-overview')),inspector:rgb(inspector),body:rgb(body),popover:rgb(popover),statistics:rgb(statistics)};popover.remove();statistics.remove();return result;
    });
    const luminance=rgb=>.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
    assert.ok(luminance(brightness.main)>luminance(brightness.shell),JSON.stringify({theme,brightness}));
    assert.equal(brightness.content[3],0,'Calendar overview intentionally inherits the Main surface through transparency');
    for(const layer of ['inspector','body','popover']) {assert.ok(luminance(brightness[layer])>luminance(brightness.main),JSON.stringify({theme,layer,brightness}));assert.equal(brightness[layer][3],255);}
    assert.ok(luminance(brightness.statistics)>luminance(brightness.main));assert.ok(brightness.statistics[3]>=242);
    if(motion==='reduce') await page.screenshot({path:`${directory}/inspector-${theme}-${width}.png`,fullPage:true});
    await page.locator('[data-inspector-pin]').click();
    assert.equal(await page.evaluate(()=>p.calendarDayInspectorPinned),true);
    await page.locator('[data-inspector-pin]').click();
    assert.equal(await page.evaluate(()=>p.calendarDayInspectorPinned),false);
    await page.keyboard.press('Escape');
    await page.locator('.sws-calendar-day-inspector').waitFor({state:'detached'});
    assert.equal(await page.locator('.sws-calendar-day-inspector').count(),0);
    // Render the existing Today projection into the same persistent Main.
    await page.evaluate(()=>{
      const root=document.querySelector('#root');p.workspaceLevel='dispatch';p.settings.feedbackEnabled=false;
      p.focusPreset={mode:'pomodoro',workMinutes:25,breakMinutes:5};p.focusController={active:null,store:{history:async()=>[]}};
      p.mainlineBackgroundResourcePath=()=>'';p.todoExpansionState=new Map();p.isTodoExpanded=()=>false;
      const content=fixture.ensureHomepageShell(p,root,'dispatch');content.replaceChildren();content.dataset.smartWorkspaceLevel='dispatch';fixture.patchWorkspaceNavLevel(root,'dispatch');
      fixture.renderDispatchConsole(p,content,{mainline:null,projects:[],todos:[],recordSupervisions:[],projectActions:[],diaryStatus:{missingRequiredProperties:[],recordWritten:true,thoughtCount:1},report:{closed:false}});
      content.setAttribute('aria-busy','false');
    });
    assert.equal(await page.locator('.sws-app-header-title').innerText(),'');
    assert.equal(await page.locator('.sws-page-context').isHidden(),true);
    assert.ok(await page.locator('.smart-workspace-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal(await page.locator('.view-content').evaluate(el=>getComputedStyle(el).overflowY),'auto');
    assert.equal(await page.locator('.sws-workspace-main').evaluate(el=>getComputedStyle(el).overflow),'clip');
    const scrollProbe=await page.evaluate(()=>{const view=document.querySelector('.view-content'),root=document.querySelector('#root'),body=root.querySelector('.sws-workspace-body'),main=root.querySelector('.sws-workspace-main'),content=root.querySelector('.smart-workspace-content'),probe=document.createElement('div');probe.style.height='1400px';probe.dataset.scrollProbe='true';content.append(probe);const rect=el=>el.getBoundingClientRect();const before={client:view.clientHeight,scroll:view.scrollHeight,root:rect(root),body:rect(body),main:rect(main),probe:rect(probe)};view.scrollTop=120;const top=view.scrollTop;probe.remove();view.scrollTop=0;return {...before,top}});
    assert.ok(scrollProbe.scroll>scrollProbe.client+100,JSON.stringify(scrollProbe));assert.ok(scrollProbe.top>0,JSON.stringify(scrollProbe));
    assert.ok(scrollProbe.main.bottom>=scrollProbe.probe.bottom-1,JSON.stringify(scrollProbe));assert.ok(scrollProbe.body.bottom>=scrollProbe.probe.bottom-1,JSON.stringify(scrollProbe));assert.ok(scrollProbe.root.bottom>=scrollProbe.probe.bottom-1,JSON.stringify(scrollProbe));
    assert.ok(await page.evaluate(()=>stable.main===document.querySelector('.sws-workspace-main') && stable.header===document.querySelector('.smart-homepage-header')));
    const frameAfter=await page.evaluate(()=>{const rect=node=>{const r=node.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height}};return {before:stable.frame,after:{rail:rect(document.querySelector('.sws-workspace-rail')),main:rect(document.querySelector('.sws-workspace-main'))}}});
    const near=(a,b)=>Math.abs(a-b)<=0.5;
    for(const owner of ['rail','main']) for(const key of ['left','top','width']) assert.ok(near(frameAfter.before[owner][key],frameAfter.after[owner][key]),`persistent shell geometry moved ${owner}.${key} at ${theme}/${width}: ${JSON.stringify(frameAfter)}`);
    if(metrics.railVisible) {
      const navGeometry=await page.locator('.sws-workspace-rail [data-smart-workspace-nav]').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect(),svg=node.querySelector('svg')?.getBoundingClientRect();return {id:node.dataset.smartWorkspaceNav,left:r.left,top:r.top,width:r.width,height:r.height,svg:svg?{left:svg.left,top:svg.top,width:svg.width,height:svg.height}:null}}));
      navGeometry.forEach((item,index)=>{assert.equal(item.width,40);assert.equal(item.height,40);assert.equal(item.svg?.width,24);assert.equal(item.svg?.height,24);if(index) assert.ok(near(item.left,navGeometry[0].left),`rail item x drift: ${JSON.stringify(navGeometry)}`)});
    }
    if(motion==='reduce') await page.screenshot({path:`${directory}/today-${theme}-${width}.png`,fullPage:true});
    // Existing color settings recolor Light only, including both shell owners.
    const before=await page.locator('#root').evaluate(el=>getComputedStyle(el).backgroundColor);
    await page.evaluate(()=>{p.settings.lightSurfaceColors={canvas:'#e6e8e7',surface:'#f5f6f4',secondary:'#dadeda'};fixture.applyRootAppearance(p,document.querySelector('#root'))});
    const after=await page.locator('#root').evaluate(el=>getComputedStyle(el).backgroundColor);
    if(theme==='light') assert.notEqual(after,before); else assert.equal(after,before);
    assert.deepEqual(errors,[]);
    results.push({theme,width,motion,...metrics,inspectorFits,brightness});
    await page.close();
  }
  writeFileSync(`${directory}/browser-results.json`,JSON.stringify(results,null,2));
  console.log(`Application Shell browser PASS: ${results.length} Light/Dark × width × motion cases; persistent Header, Rail, Main, Today/Calendar, global tools, keyboard, Inspector, opaque Raised surfaces and color settings.`);
} finally { await browser.close(); }
