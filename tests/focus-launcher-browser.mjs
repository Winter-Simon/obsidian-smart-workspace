// node tests/focus-launcher-browser.mjs <playwright module> <obsidian.asar>
// Production Modal renderer and native window HTML. Host APIs are fixtures;
// browser evidence does not stand in for test-vault live acceptance.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const { chromium } = createRequire(import.meta.url)(process.argv[2]);
const out = '.qa-artifacts/focus-blueprint';
mkdirSync(out, { recursive: true });
const archive = readFileSync(process.argv[3]);
const header = JSON.parse(archive.subarray(16, 16 + archive.readUInt32LE(12)).toString());
const offset = 8 + archive.readUInt32LE(4);
const findCss = files => Object.entries(files).flatMap(([name, entry]) => entry.files ? findCss(entry.files) : name === 'app.css' ? [entry] : []);
const cssEntry = findCss(header.files)[0];
assert.ok(cssEntry);
const hostCss = archive.subarray(offset + Number(cssEntry.offset), offset + Number(cssEntry.offset) + cssEntry.size).toString();
const productCss = readFileSync('styles.css', 'utf8');
const bundle = await build({
  stdin: { contents: `export {FocusStartModal} from './src/actions/focus-modal.ts'; export {FOCUS_FLOAT_HTML} from './src/focus/desktop-view.ts'; export {DEFAULT_FOCUS_PLAN} from './src/focus/types.ts';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'fixture',
  alias: { obsidian: resolve('tests/obsidian-shim.mjs') },
  plugins: [{ name: 'modal-host', setup(b) {
    b.onLoad({ filter: /obsidian-shim\.mjs$/ }, args => ({ loader: 'js', contents: readFileSync(args.path, 'utf8').replace(/export class Modal \{[\s\S]*?\n\}/, `export class Modal {
      constructor(app) { this.app=app; this.containerEl=document.createElement('div');this.containerEl.className='modal-container';
        this.containerEl.innerHTML='<div class="modal-bg"></div><div class="modal"><div class="modal-close-button"></div><div class="modal-content"></div></div>';
        this.modalEl=this.containerEl.querySelector('.modal');this.contentEl=this.containerEl.querySelector('.modal-content'); }
      open() { this.previous=document.activeElement;document.body.append(this.containerEl);this.onOpen();this.escape=e=>{if(e.key==='Escape'){e.preventDefault();this.close()}};document.addEventListener('keydown',this.escape); }
      close() { this.onClose();this.containerEl.remove();document.removeEventListener('keydown',this.escape);this.previous?.focus(); }
    }`).replace('export function setIcon() {}', `export function setIcon(el){el.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="m8 5 11 7-11 7Z"/></svg>'}`) }));
  } }]
});
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const results = [];
try {
  for (const surface of ['modal', 'native']) for (const theme of ['light', 'dark']) {
    const viewports = surface === 'modal' ? [[1366,768],[1440,900],[420,700],[320,600]] : [[800,560],[420,560],[320,500]];
    for (const [width, height] of viewports) {
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = []; page.on('pageerror', error => errors.push(error.stack));
      await page.setContent(`<body class="theme-${theme}"><button id="entry">开始专注入口</button></body>`);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const data = await page.evaluate(() => ({ html:fixture.FOCUS_FLOAT_HTML, plan:fixture.DEFAULT_FOCUS_PLAN }));
      const targets = { todos: Array.from({length:24}, (_,i)=>({id:`todo-${i}`,title:`今日待办 ${i+1}`,meta:'今天 · 项目甲',subject:`执行任务 ${i+1}`,source:{kind:'todo',todoId:`todo-${i}`,todoPath:'日记/2026-10-02.md'}})), projects: Array.from({length:24}, (_,i)=>({id:`project-${i}`,title:`项目 ${i+1}`,meta:'正在推进',subject:`推进项目 ${i+1}`,source:{kind:'project',projectId:`project-${i}`,projectNameSnapshot:`项目 ${i+1}`}})) };
      if (surface === 'modal') {
        await page.addStyleTag({ content: hostCss }); await page.addStyleTag({ content: productCss });
        await page.evaluate(({plan,targets}) => {
          HTMLElement.prototype.createEl=function(tag,o={}){if(typeof o==='string')o={cls:o};const e=document.createElement(tag);if(o.cls)e.className=o.cls;if(o.text!==undefined)e.textContent=o.text;for(const[k,v]of Object.entries(o.attr||{}))e.setAttribute(k,v);if(o.type)e.setAttribute('type',o.type);this.append(e);return e};
          for(const[name,tag]of[['createDiv','div'],['createSpan','span']])HTMLElement.prototype[name]=function(o){return this.createEl(tag,o)};
          HTMLElement.prototype.addClass=function(...n){this.classList.add(...n)};HTMLElement.prototype.removeClass=function(...n){this.classList.remove(...n)};HTMLElement.prototype.toggleClass=function(n,on){this.classList.toggle(n,on)};
          HTMLElement.prototype.setAttr=function(k,v){this.setAttribute(k,v)};HTMLElement.prototype.setText=function(t){this.textContent=t};HTMLElement.prototype.empty=function(){this.replaceChildren()};
          window.submissions=[];window.submitAttempts=0;window.failNextSubmit=false;document.querySelector('#entry').focus();
          window.openLauncher=()=>{
            window.modal=new fixture.FocusStartModal({},'整理本周工作',{...plan,mode:'classic'},'🍅',{display:'system-ui',cjk:'system-ui',latin:'system-ui'},{kind:'free'},targets,async value=>{
              submitAttempts++;
              if(failNextSubmit){failNextSubmit=false;throw new Error('测试开始失败');}
              await new Promise(resolve=>window.resolveSubmit=resolve);
              submissions.push(value);
            });modal.open();
          };openLauncher();
        }, { plan:data.plan, targets });
      } else {
        await page.setContent(data.html);
        await page.evaluate(({plan,targets,theme})=>{
          window.fixturePayload={active:false,initialize:true,density:'standard',dark:theme==='dark',glyph:'🍅',draft:{subject:'整理本周工作',source:{kind:'free'},plan:{...plan,mode:'classic'}},targets};
          window.render(fixturePayload);
        }, {plan:data.plan,targets,theme});
      }
      const prefix = surface === 'modal' ? '.sws-focus-' : '.launch-';
      const envelope = page.locator(surface === 'modal' ? '.modal.sws-focus-launch-modal' : '#shell');
      const preview = page.locator(surface === 'modal' ? '.sws-focus-timing-copy' : '#launch-preview');
      const input = page.locator(surface === 'modal' ? '.sws-focus-subject-input' : '#subject');
      const modes = page.locator(surface === 'modal' ? '.sws-focus-mode-tabs' : '#modes');
      const start = page.locator(surface === 'modal' ? '.sws-focus-start-cta' : '#launch button[type=submit]');
      const initial = await envelope.boundingBox();
      const label = `${surface}/${theme}/${width}×${height}`;
      if(surface==='modal'){
        await page.getByRole('button',{name:'取消',exact:true}).click();
        assert.equal(await page.locator('.modal-container').count(),0,label);
        assert.equal(await page.locator('#entry').evaluate(el=>el===document.activeElement),true,label);
        assert.equal(await page.evaluate(()=>submitAttempts),0,label);
        await page.evaluate(()=>openLauncher());
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.modal-container').count(),0,label);
        await page.evaluate(()=>openLauncher());
      }else{
        await page.getByRole('button',{name:'取消',exact:true}).click();
        assert.equal(await page.evaluate(()=>window.commands.filter(c=>c.action==='hide').length),1,label);
        await page.evaluate(()=>window.commands=[]);
      }
      if(surface==='modal'&&width>820){assert.equal(initial.width,800,label);assert.ok(initial.height>=500&&initial.height<=560,`${label} modal height ${initial.height}`);}
      const near = (a,b,message) => assert.ok(Math.abs(a-b)<=.5,`${label} ${message}: ${a} vs ${b}`);
      const modeNames = ['经典','轮次','正向'];
      for (const [i, name] of modeNames.entries()) {
        await modes.getByRole('button', {name,exact:true}).click();
        await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,180)));
        if (name==='正向') assert.equal(await preview.innerText(),'00:00');
        else {
          const minutes=page.getByRole('spinbutton',{name:'专注时长',exact:true});
          await minutes.fill('31');await minutes.blur();
          assert.equal(await preview.innerText(),'31:00');
        }
        const stats = await page.evaluate(({surface}) => {
          const modal=surface==='modal',root=document.querySelector(modal?'.sws-focus-launcher':'#launch');
          const primary=root.querySelector(modal?'.sws-focus-start-cta':'button[type=submit]');
          const selected=root.querySelector('[aria-pressed="true"]');
          const timer=root.querySelector(modal?'.sws-focus-timing-copy':'#launch-preview');
          return {overflow:root.scrollWidth>root.clientWidth+1,primary:getComputedStyle(primary).backgroundColor,text:getComputedStyle(primary).color,selected:getComputedStyle(selected).backgroundColor,selectedText:getComputedStyle(selected).color,timer:parseFloat(getComputedStyle(timer).fontSize),copy:root.textContent};
        }, {surface});
        assert.equal(stats.overflow,false,label);assert.equal(stats.primary,'rgb(34, 34, 34)',label);assert.equal(stats.text,'rgb(255, 255, 255)',label);
        assert.ok(stats.timer>=46&&stats.timer<=56,label);assert.doesNotMatch(stats.copy,/正向计时.*从.*0.*开始|专注模式/);
        if(theme==='light'){assert.equal(stats.selected,'rgb(242, 240, 255)',label);assert.equal(stats.selectedText,'rgb(91, 75, 219)',label);}
        const current=await envelope.boundingBox();for(const d of ['x','y','width','height'])near(current[d],initial[d],`mode geometry ${d}`);
        if(name==='轮次'){
          const advanced=page.locator(surface==='modal'?'.sws-focus-advanced':'#launch-advanced');
          await advanced.locator('summary').click();
          await page.getByRole('checkbox',{name:'自动休息',exact:true}).check();
          await page.getByRole('checkbox',{name:'自动下一轮',exact:true}).uncheck();
          const expanded=await envelope.boundingBox();for(const d of ['x','y','width','height'])near(expanded[d],initial[d],`advanced geometry ${d}`);
          await advanced.locator('summary').click();
        }
        await page.screenshot({path:`${out}/${surface}-${theme}-${width}-${i}.png`});
      }
      const trigger=page.locator(`${prefix}source-trigger`);
      const beforePicker=await envelope.boundingBox();
      await trigger.click();
      const panel=page.locator(`${prefix}source-popover`);
      await panel.waitFor({state:'visible'});
      const afterPicker=await envelope.boundingBox();for(const d of ['x','y','width','height'])near(afterPicker[d],beforePicker[d],`picker geometry ${d}`);
      assert.equal(await panel.evaluate(el=>el.scrollHeight>el.clientHeight),true,`${label} picker has internal range`);
      await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
      assert.equal(await input.inputValue(),'执行任务 1',label);
      await trigger.click();await page.keyboard.press('Escape');assert.equal(await trigger.getAttribute('aria-expanded'),'false');
      assert.equal(await trigger.evaluate(el=>el===document.activeElement),true,label);
      if(surface==='native')assert.equal(await page.evaluate(()=>window.commands.filter(c=>c.action==='hide').length),0,`${label} Picker Escape does not hide native window`);
      await input.fill('   ');await start.click();
      assert.equal(await page.evaluate(surface=>surface==='modal'?submitAttempts:window.commands.filter(c=>c.action==='start').length,surface),0,`${label} whitespace cannot start`);
      await input.fill('确认后的任务');
      await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
      assert.equal(await page.evaluate(surface=>surface==='modal'?submitAttempts:window.commands.filter(c=>c.action==='start').length,surface),0,`${label} IME Enter cannot start`);
      if(surface==='modal'){
        await page.evaluate(()=>window.failNextSubmit=true);await start.click();
        assert.equal(await page.evaluate(()=>submitAttempts),1,label);
        assert.equal(await start.isEnabled(),true,`${label} failed start remains retryable`);
        assert.equal(await input.inputValue(),'确认后的任务',label);
        await start.click();
        assert.equal(await start.isDisabled(),true,label);
        await input.press('Enter');
        assert.equal(await page.evaluate(()=>submitAttempts),2,`${label} pending start suppresses duplicates`);
        await page.evaluate(()=>resolveSubmit());
      }else{
        await start.click();await start.click();
        assert.equal(await page.evaluate(()=>window.commands.filter(c=>c.action==='start').length),1,`${label} pending start suppresses duplicates`);
        await page.evaluate(()=>window.render({...fixturePayload,initialize:false,error:'测试开始失败'}));
        assert.equal(await page.locator('#error').innerText(),'测试开始失败',label);
        await start.click();
        assert.equal(await page.evaluate(()=>window.commands.filter(c=>c.action==='start').length),2,`${label} native failure allows retry`);
      }
      const submitted=await page.evaluate(surface=>surface==='modal'?submissions:window.commands.filter(c=>c.action==='start'),'modal'===surface?'modal':'native');
      assert.equal(submitted.length,surface==='modal'?1:2,label);assert.equal(submitted[0].subject,'确认后的任务');assert.equal(submitted[0].source.todoId,'todo-0');assert.equal(submitted[0].plan.mode,'stopwatch');
      assert.equal(submitted[0].plan.autoStartBreak,true);assert.equal(submitted[0].plan.autoStartNextFocus,false);
      if(surface==='modal')assert.equal(await page.locator('.modal-container').count(),0);
      assert.deepEqual(errors,[],label);
      results.push({surface,theme,width,height,envelope:initial,modes:3,pickerGeometryStable:true,cancel:true,emptyGuard:true,imeGuard:true,retry:true,duplicateGuard:true,submission:submitted[0]});
      console.log(`PASS ${label}`);await page.close();
    }
  }
  writeFileSync(`${out}/launcher-results.json`,JSON.stringify(results,null,2));
} finally { await browser.close(); }
