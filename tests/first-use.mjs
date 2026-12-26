import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { runtime } from './support/runtime.mjs';

const ui = await runtime(['i18n/language', 'i18n/messages', 'render/primary-ribbon-navigation']);
test('English covers workspace, page and timer commands before the first view opens', () => {
  ui.setUiLanguage('en');
  const commands = ['navigation.openWorkspace','focus.launch','focus.startFree','focus.endFocus','projects.create','notes.openReview','flashnote.defaultName']
    .map(key => ui.t(key)).concat(ui.orderedWorkspacePages().map(page => ui.t('navigation.openPage',{page:page.label})));
  assert.equal(new Set(commands).size,14);
  assert.doesNotMatch(commands.join(' '), /\p{Script=Han}/u);
  assert.deepEqual(['settings.guide','settings.guideTitle','settings.close'].map(key => ui.t(key)), ['User guide','Help and settings','Close']);
});
test('Shipped Chinese UI, help, defaults and fallback messages use neutral hierarchy terms', async () => {
  const hits=[];
  for(const dir of ['src','extensions','docs','.']){
    for(const file of await readdir(dir,{recursive:dir!=='.'})){
      if(!(dir==='.' ? /^README.*\.md$/.test(file) : /\.(?:ts|css|md|js|html)$/.test(file)))continue;
      const data=(await readFile(dir+'/'+file,'utf8')).replace(/\\u(?:\{([0-9a-f]+)\}|([0-9a-f]{4}))/gi,(_,a,b)=>String.fromCodePoint(parseInt(a||b,16)));
      if(/父(?:级|級|項|项|目录|目錄|节点|節點|任务|任務|待办|待辦|文件夹|資料夾|文件夾|项目|專案|子)|兄弟(?:节点|節點)/.test(data))hits.push(file);
    }
  }
  assert.deepEqual(hits, []);
});

test('English task creation, inspector and separator expose English accessible names',async()=>{
  const parts=await runtime(['render/today-workbench-elements','i18n/language'],{setIcon(){}});
  const names=[];
  const el={
    createDiv(){return this;},createSpan(){return this;},
    createEl(_name,options){if(options?.attr?.['aria-label'])names.push(options.attr['aria-label']);return this;},
    setAttr(name,value){if(name==='aria-label')names.push(value);},
  };
  parts.setUiLanguage('en');
  parts.createTodayCapture(el);
  parts.createTodayInspectorPane(el);
  assert.deepEqual(names,['New task for today','Add task for today','Resize task details','Task details']);
});

test('A conflicting shortcut keeps the original bindings and names just the affected action',async()=>{
  const { GlobalFlashnoteShortcutController }=await runtime(['actions/global-flashnote-shortcut']);
  const taken=new Set();
  const api={
    register(key){if(taken.has(key))return false;taken.add(key);return true;},
    unregister(key){taken.delete(key);},
    isRegistered(key){return taken.has(key);},
  };
  const capture=new GlobalFlashnoteShortcutController(api),focus=new GlobalFlashnoteShortcutController(api);
  assert.equal(capture.enable('Ctrl+Alt+F9',()=>{}).ok,true);
  assert.equal(focus.enable('Ctrl+Alt+F10',()=>{}).ok,true);
  assert.equal(capture.replace('Ctrl+Alt+F10',()=>{}).reason,'unavailable');
  assert.equal(focus.replace('Ctrl+Alt+F9',()=>{}).reason,'unavailable');
  assert.deepEqual([capture.accelerator,focus.accelerator],['Ctrl+Alt+F9','Ctrl+Alt+F10']);
  assert.ok(capture.registered && focus.registered);
  for (const lang of ['zh-CN','en']) {
    ui.setUiLanguage(lang);
    const quick=lang==='en'?/quick capture/i:/闪念/;
    const timer=lang==='en'?/focus/i:/专注/;
    for (const problem of ['Conflict','Unsupported','Invalid','SaveError']) {
      const captureText=ui.t('flashnote.shortcut'+problem),focusText=ui.t('focus.shortcut'+problem);
      assert.match(captureText,quick);assert.doesNotMatch(captureText,timer);
      assert.match(focusText,timer);assert.doesNotMatch(focusText,quick);
    }
  }
});

test('Renderer reload only releases shortcuts owned by that SW window, including later changes',async()=>{
  const { GlobalFlashnoteShortcutController, releaseShortcutsOnPageHide }=await runtime(['actions/global-flashnote-shortcut']);
  const held=new Set(['Ctrl+Alt+F12']);
  const api={
    register(key){if(held.has(key))return false;held.add(key);return true;},
    unregister(key){assert.ok(held.delete(key),'unexpected release of '+key);},
    isRegistered(key){return held.has(key);},
  };
  function loadWindow(full){
    const target=new EventTarget();
    const host={registerDomEvent(el,type,fn){el.addEventListener(type,fn);}};
    const flashnote=new GlobalFlashnoteShortcutController(api);
    const focus=new GlobalFlashnoteShortcutController(api);
    const thought=new GlobalFlashnoteShortcutController(full?api:null);
    releaseShortcutsOnPageHide(host,target,{flashnote,focus,thought});
    assert.ok(flashnote.enable('Ctrl+Alt+F9',()=>{}).ok);
    assert.ok(focus.enable('Alt+L',()=>{}).ok);
    if(full)assert.ok(thought.enable('Ctrl+Alt+F11',()=>{}).ok);
    return {hide(){target.dispatchEvent(new Event('pagehide'));},flashnote,focus,thought};
  }
  const embedded=loadWindow(false);
  assert.equal(embedded.focus.replace('Ctrl+Alt+F12',()=>{}).reason,'unavailable');
  assert.ok(embedded.focus.replace('Ctrl+Alt+F10',()=>{}).ok);
  embedded.hide();
  assert.deepEqual([...held],['Ctrl+Alt+F12']);
  const full=loadWindow(true);
  embedded.hide();
  embedded.flashnote.dispose();
  assert.ok(full.flashnote.registered && full.focus.registered && full.thought.registered);
  full.hide();
  assert.deepEqual([...held],['Ctrl+Alt+F12']);
  assert.ok(full.focus.enable('Alt+L',()=>{}).ok);
  const conflict=new GlobalFlashnoteShortcutController(api);
  assert.equal(conflict.enable('Alt+L',()=>{}).reason,'unavailable');
  conflict.dispose();
  assert.ok(full.focus.registered);
  full.focus.dispose();
  assert.deepEqual([...held],['Ctrl+Alt+F12']);
});
