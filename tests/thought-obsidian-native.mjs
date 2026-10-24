// Real Obsidian / MarkdownRenderer / MathJax smoke test in a disposable, isolated vault.
// Launch Obsidian with that profile and --remote-debugging-port=9236 before running.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')));}
const root=resolve(import.meta.dirname,'..'),out=resolve(root,'.qa-artifacts/thought-obsidian-smoke');await mkdir(out,{recursive:true});
const browser=await chromium.connectOverCDP(process.env.SWS_THOUGHT_CDP||'http://127.0.0.1:9236');
const context=browser.contexts()[0],host=context.pages().find(page=>page.url().startsWith('app://obsidian.md/'));
assert(host,'isolated Obsidian host missing');
assert.equal(resolve(await host.evaluate(()=>app.vault.adapter.getBasePath())),resolve(out,'vault'),'refuse to operate outside the disposable QA vault');
const errors=[];host.on('pageerror',error=>errors.push(String(error)));
if(await host.getByText('Trust author and enable plugins',{exact:true}).isVisible())await host.getByText('Trust author and enable plugins',{exact:true}).click();
await host.waitForFunction(()=>Boolean(app.plugins.plugins['smart-workspace']?.thoughtDesktop),null,{timeout:20000});
const source=String.raw`# 模式密度

行内数学 $E=\hbar\omega$ 与 **粗体**、*斜体*、[链接](https://example.com) 和 [[已有思论]]。

- [ ] 检查定义
- 有序与无序列表

1. 第一项
2. 第二项

> 引用中的思路
> 下一行

\`\`\`js
const modes = 3;
\`\`\`

$$
\langle x\rangle = \frac{1}{2}\sum_{n=1}^{\infty} n^2
$$

最后一段编辑。
`.replace(/\\`/g,'`');
const checks=[],qaTag=Date.now().toString(36);
let id,page;
try{
 await host.evaluate(()=>{document.body.classList.remove('theme-dark');document.body.classList.add('theme-light');const plugin=app.plugins.plugins['smart-workspace'];plugin.settings.accentColor='';plugin.settings.smartTitleFontFamily='';plugin.settings.lightSurfaceColors={canvas:'#eef0ef',surface:'#f7f7f4',secondary:'#e7e9e8'};plugin.thoughtDesktop.refreshTheme();});
 id=await host.evaluate(async source=>{const desk=app.plugins.plugins['smart-workspace'].thoughtDesktop;const id=await desk.workspace.create('2026-10-08','真实数学预览');await desk.workspace.open(id);desk.workspace.edit(id,source);await desk.workspace.flush([id]);await desk.open(id);return id;},source);
 for(let i=0;i<50;i++){page=context.pages().find(p=>p.url().startsWith('data:text/html')&&p!==host);if(page)break;await new Promise(r=>setTimeout(r,100));}
 assert(page,'native thought page missing');page.on('pageerror',error=>errors.push(String(error)));
 await page.waitForFunction(()=>Boolean(window.thoughtEditor?.view));
 await page.evaluate(()=>{const view=window.thoughtEditor.view;view.dispatch({selection:{anchor:view.state.doc.length}});view.focus();});
 await page.waitForFunction(()=>document.querySelectorAll('.thought-preview-block mjx-container').length>=2&&Boolean(document.getElementById('thought-math-styles')?.textContent),null,{timeout:20000});
 await page.evaluate(()=>document.fonts.ready);
 assert.equal(await page.evaluate(()=>window.thoughtEditor.content),source);
 for(const selector of ['h1','strong','em','ul','ol','blockquote','pre code','a.internal-link','input[type=checkbox]'])assert(await page.locator('.thought-preview-block '+selector).count(),selector+' rendered');
 assert(await page.locator('.thought-preview-block mjx-c').count(),'real MathJax CHTML glyphs');
 assert.match(await page.locator('#thought-math-styles').textContent(),/data:font\/woff;base64/);
 assert.notEqual(await page.locator('.thought-preview-block mjx-c').first().evaluate(el=>getComputedStyle(el,'::before').content),'none','math glyph CSS must be available');
 checks.push('real Obsidian MarkdownRenderer: heading, lists, checkbox, quote, code, links, inline/display MathJax and exact source');
 const pin=await host.evaluate(()=>app.plugins.plugins['smart-workspace'].thoughtDesktop.bridge.pinGlyph());
 assert.equal(await page.locator('#pin svg').evaluate(el=>{const clone=el.cloneNode(true);clone.removeAttribute('data-calendar-pin');return clone.outerHTML;}),pin);
 checks.push('native pin uses the actual Calendar / Obsidian glyph');
 assert(!await page.evaluate(()=>document.body.classList.contains('theme-dark')));
 await page.screenshot({path:resolve(out,'live-light.png')});
 await host.evaluate(async tag=>{const desk=app.plugins.plugins['smart-workspace'].thoughtDesktop;for(const record of desk.workspace.list())if(record.resident)await desk.workspace.setResident(record.thoughtId,false);for(let i=0;i<9;i++){const id=await desk.workspace.create('2026-09-01','历史常驻 '+i+' '+tag);await desk.workspace.setResident(id,true);}await desk.workspace.create('2026-10-07','普通历史');await desk.showLauncher();},qaTag);
 const launcher=context.pages().find(p=>p!==page&&p.url().startsWith('data:text/html'));assert(launcher);
 await launcher.waitForFunction(()=>document.querySelectorAll('.resident-mark').length>=9);
 assert.deepEqual(await launcher.locator('.section-label').allTextContents(),['今天','最近']);
 assert.equal(await launcher.locator('.choice .label').filter({hasText:'历史常驻'}).count(),9);
 assert.equal(await launcher.locator('.choice .label').filter({hasText:'普通历史'}).count(),0);
 assert.equal(await launcher.locator('.launcher-scroll').evaluate(el=>getComputedStyle(el).scrollbarWidth),'thin');
 await launcher.screenshot({path:resolve(out,'launcher-light.png')});
 await launcher.locator('#search').fill('历史常驻 8 '+qaTag);await launcher.waitForFunction(()=>document.querySelectorAll('.choice').length===2);
 assert.equal(await launcher.locator('.choice .label').last().textContent(),'历史常驻 8 '+qaTag);
 await launcher.keyboard.press('Escape');await launcher.waitForEvent('close');
 checks.push('native launcher groups today/recent, keeps nine historic residents, searches only matches and uses thin scrollbar');
 const block=page.locator('.thought-preview-block').filter({hasText:'行内数学'});await block.click({position:{x:20,y:12}});
 assert(await page.evaluate(()=>{const v=window.thoughtEditor.view,p=v.state.selection.main.head;return p>=v.state.doc.toString().indexOf('行内数学')&&p<=v.state.doc.toString().indexOf('- [ ]');}));
 checks.push('click rendered block reveals source and places caret in that block');
 await page.evaluate(()=>{const v=window.thoughtEditor.view;v.dispatch({selection:{anchor:v.state.doc.length}});v.focus();});
 await page.keyboard.type(' undo-marker');await page.waitForFunction(()=>window.thoughtEditor.content.includes('undo-marker'));
 await page.keyboard.press('Control+z');await page.waitForFunction(source=>window.thoughtEditor.content===source,source);
 await page.keyboard.press('Control+y');await page.waitForFunction(()=>window.thoughtEditor.content.includes('undo-marker'));
 await page.keyboard.press('Control+z');await page.waitForFunction(source=>window.thoughtEditor.content===source,source);
 checks.push('undo/redo survives source/render block switching');
 const selection=await page.evaluate(()=>{const v=window.thoughtEditor.view,s=v.state.doc.toString();v.dispatch({selection:{anchor:s.indexOf('行内数学'),head:s.indexOf('最后一段')}});return {text:v.state.sliceDoc(v.state.selection.main.from,v.state.selection.main.to),expected:s.slice(s.indexOf('行内数学'),s.indexOf('最后一段')),widgets:document.querySelectorAll('.thought-preview-block').length};});
 assert.equal(selection.text,selection.expected);assert(selection.widgets<=1);checks.push('multi-block selection preserves Markdown and reveals selected blocks');
 const copied=await page.evaluate(()=>{const v=window.thoughtEditor.view,data=new DataTransfer();v.contentDOM.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));return data.getData('text/plain');});
 assert.equal(copied,selection.expected);
 await page.evaluate(()=>{const v=window.thoughtEditor.view,data=new DataTransfer();data.setData('text/plain','粘贴 **中文**\n第二行');v.focus();v.contentDOM.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));});
 await page.waitForFunction(()=>window.thoughtEditor.content.includes('粘贴 **中文**\n第二行'));
 await page.keyboard.press('Control+z');await page.waitForFunction(source=>window.thoughtEditor.content===source,source);
 checks.push('copy/paste across preview blocks keeps source Markdown, CJK and undo');
 await page.evaluate(()=>{const v=window.thoughtEditor.view;v.dispatch({selection:{anchor:v.state.doc.length}});v.focus();});
 await page.keyboard.press('Enter');await page.keyboard.press('Tab');
 assert((await page.evaluate(()=>window.thoughtEditor.content)).endsWith('\n\n  '));
 await page.keyboard.press('Shift+Tab');assert((await page.evaluate(()=>window.thoughtEditor.content)).endsWith('\n\n'));
 await page.keyboard.type('键盘编辑');await page.keyboard.press('Home');
 const start=await page.evaluate(()=>window.thoughtEditor.view.state.selection.main.head);
 await page.keyboard.press('End');assert.equal(await page.evaluate(()=>window.thoughtEditor.view.state.selection.main.head)-start,4);
 await page.evaluate(source=>{const v=window.thoughtEditor.view;v.dispatch({changes:{from:source.length,to:v.state.doc.length,insert:''},selection:{anchor:source.length}});},source);
 checks.push('Enter, Tab/Shift+Tab and Home/End operate on the same source editor');
 await page.evaluate(()=>{const v=window.thoughtEditor.view;v.dispatch({selection:{anchor:v.state.doc.length}});v.contentDOM.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));});
 const before=await page.evaluate(()=>({head:window.thoughtEditor.view.state.selection.main.head,count:document.querySelectorAll('.thought-preview-block').length}));
 await host.evaluate(()=>app.plugins.plugins['smart-workspace'].thoughtDesktop.refreshTheme());
 assert.deepEqual(await page.evaluate(()=>({head:window.thoughtEditor.view.state.selection.main.head,count:document.querySelectorAll('.thought-preview-block').length})),before);
 await page.evaluate(()=>window.thoughtEditor.view.contentDOM.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
 checks.push('IME composition holds caret and preview DOM during unrelated projections');
 await host.evaluate(()=>{document.body.classList.remove('theme-dark');document.body.classList.add('theme-light');const plugin=app.plugins.plugins['smart-workspace'];plugin.settings.lightSurfaceColors={canvas:'#f0f2f4',surface:'#edf0f3',secondary:'#dce2e8'};plugin.thoughtDesktop.refreshTheme();});
 await page.waitForFunction(()=>getComputedStyle(document.documentElement).getPropertyValue('--thought-paper').trim()==='rgba(237, 240, 243, 1)');
 checks.push('plugin surface settings project when the Smart WorkSpace tab is closed');
 await host.evaluate(()=>{document.body.classList.remove('theme-light');document.body.classList.add('theme-dark');const plugin=app.plugins.plugins['smart-workspace'];plugin.settings.accentColor='#2563eb';plugin.settings.smartTitleFontFamily='Arial, sans-serif';plugin.thoughtDesktop.refreshTheme();});
 await page.waitForFunction(()=>document.body.classList.contains('theme-dark')&&getComputedStyle(document.documentElement).getPropertyValue('--thought-accent').trim()==='#2563eb');
 assert.match(await page.locator('#heading').evaluate(el=>getComputedStyle(el).fontFamily),/Arial/);
 const paper=await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor);assert(!/rgb\(25[0-5], 25[0-5], 25[0-5]\)/.test(paper));
 await page.screenshot({path:resolve(out,'live-dark.png')});checks.push('live theme bridge updates dark surface, custom accent and title font without editor reset');
 const longSource=Array.from({length:180},(_,i)=>'第 '+i+' 段 **思论**，保持稳定的源码与滚动位置。').join('\n\n');
 await page.evaluate(text=>{const v=window.thoughtEditor.view;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text},selection:{anchor:0},scrollIntoView:true});v.scrollDOM.scrollTop=0;v.focus();},longSource);
 await page.waitForFunction(()=>document.querySelector('.thought-preview-block')?.textContent.includes('思论'));
 await page.waitForTimeout(100);
 const nodes=await page.evaluate(()=>{window.qaNodes=Array.from(document.querySelectorAll('.thought-preview-block'));return window.qaNodes.length;});assert(nodes>0);
 await page.keyboard.type('新增');
 await page.waitForTimeout(250);
 assert(await page.evaluate(()=>window.qaNodes.some(node=>node.isConnected)),'unchanged preview blocks reuse DOM after source offsets move');
 await page.evaluate(()=>{const v=window.thoughtEditor.view;v.scrollDOM.scrollTop=1200;});await page.waitForTimeout(100);
 const scroll=await page.evaluate(()=>window.thoughtEditor.view.scrollDOM.scrollTop);assert(scroll>1000);
 await host.evaluate(async id=>{const desk=app.plugins.plugins['smart-workspace'].thoughtDesktop;await desk.workspace.flush([id]);desk.refreshTheme();},id);
 assert(Math.abs(await page.evaluate(()=>window.thoughtEditor.view.scrollDOM.scrollTop)-scroll)<2,'autosave/theme must retain large-document scroll');
 checks.push('large document retains scroll on autosave/theme and reuses unchanged block DOM after edit');
 await page.evaluate(text=>{const v=window.thoughtEditor.view;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text},selection:{anchor:text.length}});},source);
 assert(await page.evaluate(source=>{window.thoughtEditor.paused(true);window.thoughtEditor.replace(source);return !window.thoughtEditor.view.contentDOM.isContentEditable;},source));
 await page.evaluate(()=>window.thoughtEditor.paused(false));assert(await page.evaluate(()=>window.thoughtEditor.view.contentDOM.isContentEditable));
 checks.push('explicit source replacement retains pause protection and resumes editable state');
 await host.evaluate(async id=>{const desk=app.plugins.plugins['smart-workspace'].thoughtDesktop;await desk.workspace.flush([id]);},id);
 assert.equal(await host.evaluate(id=>app.plugins.plugins['smart-workspace'].thoughtDesktop.workspace.projection(id).content,id),source);
 assert.equal(errors.length,0,errors.join('\n'));
 await writeFile(resolve(out,'result.json'),JSON.stringify({checks,passed:checks.length,errors,version:await host.title()},null,2));console.log('THOUGHT_OBSIDIAN_PASS '+checks.length);
}catch(error){await writeFile(resolve(out,'failure.txt'),error.stack||String(error));if(page)await page.screenshot({path:resolve(out,'failure.png')}).catch(()=>{});throw error;}
finally{await host.evaluate(()=>app.plugins.plugins['smart-workspace'].thoughtDesktop.launcher?.win.close()).catch(()=>{});if(id)await host.evaluate(async id=>app.plugins.plugins['smart-workspace'].thoughtDesktop.close(id),id).catch(()=>{});await browser.close();}
