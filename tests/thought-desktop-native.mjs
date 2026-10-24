// Real Electron BrowserWindows / sandbox preload / keyboard / desktop lifecycle.
// Run: node tests/thought-desktop-native.mjs <electron.exe>
// Uses only its own test windows and fixture Vault; never opens a user vault.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
const root=resolve(import.meta.dirname,'..'), out=resolve(root,'.qa-artifacts/thought-native');
mkdirSync(out,{recursive:true});
const foreignScript=String.raw`
Add-Type -AssemblyName PresentationFramework
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ThoughtShortcutProbe {
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
}
'@
$probeWindow=[Windows.Window]::new();$probeWindow.Title='Smart WorkSpace shortcut test';$probeWindow.Width=330;$probeWindow.Height=130;$probeWindow.ShowActivated=$true
$probeWindow.Content=[Windows.Controls.TextBlock]::new();$probeWindow.Content.Text='Global shortcut test';$probeWindow.Content.Margin='18';$probeWindow.Content.FontSize=15
$probeTimer=[Windows.Threading.DispatcherTimer]::new();$probeTimer.Interval=[TimeSpan]::FromMilliseconds(350)
$probeTimer.Add_Tick({$probeTimer.Stop();$handle=[Windows.Interop.WindowInteropHelper]::new($probeWindow).Handle;$probeWindow.Activate()|Out-Null;[ThoughtShortcutProbe]::SetForegroundWindow($handle)|Out-Null
 $before=[ThoughtShortcutProbe]::GetForegroundWindow();if($before -ne $handle){[Console]::WriteLine('{"focus":false}');$probeWindow.Close();return}
 try{[ThoughtShortcutProbe]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[ThoughtShortcutProbe]::keybd_event(0x10,0,0,[UIntPtr]::Zero);[ThoughtShortcutProbe]::keybd_event(0x57,0,0,[UIntPtr]::Zero)}
 finally{[ThoughtShortcutProbe]::keybd_event(0x57,0,2,[UIntPtr]::Zero);[ThoughtShortcutProbe]::keybd_event(0x10,0,2,[UIntPtr]::Zero);[ThoughtShortcutProbe]::keybd_event(0x12,0,2,[UIntPtr]::Zero)}
 [Console]::WriteLine('{"focus":true,"sent":true}');$probeExitTimer=[Windows.Threading.DispatcherTimer]::new();$probeExitTimer.Interval=[TimeSpan]::FromMilliseconds(900);$probeExitTimer.Add_Tick({$probeExitTimer.Stop();$probeWindow.Close()});$script:probeExitTimer=$probeExitTimer;$probeExitTimer.Start()
});$probeWindow.Add_Loaded({$probeTimer.Start()});$probeWindow.ShowDialog()|Out-Null
`;
writeFileSync(resolve(out,'foreign-shortcut.ps1'), '\ufeff'+foreignScript);
const entry=String.raw`
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { app, BrowserWindow, screen, globalShortcut } from 'electron';
import { ThoughtDesktopWindows } from './src/thoughts/desktop.ts';
import { GlobalFlashnoteShortcutController } from './src/actions/global-flashnote-shortcut.ts';
import { thoughtFixture } from './tests/thought-fixture.ts';
void (async()=>{
const out=QA_OUT, root=QA_ROOT, checks=[];
globalThis.window={addEventListener(){},removeEventListener(){}};
app.disableHardwareAcceleration();app.setPath('userData',out+'/electron-profile');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test,label){for(let i=0;i<120;i++){if(await test())return;await sleep(40)}throw Error('timeout: '+label)}
const js=(win,code)=>win.webContents.executeJavaScript(code);
const key=(win,keyCode)=>{win.webContents.sendInputEvent({type:'keyDown',keyCode});win.webContents.sendInputEvent({type:'keyUp',keyCode})};
async function screenshot(win,name){writeFileSync(out+'/'+name+'.png',(await win.webContents.capturePage()).toPNG())}
const field=async(win,id,value)=>js(win,'document.getElementById('+JSON.stringify(id)+').value='+JSON.stringify(value)+';document.getElementById('+JSON.stringify(id)+').dispatchEvent(new Event("input",{bubbles:true}));');
let desk, host, shortcut;
try{
 await app.whenReady();
 host=new BrowserWindow({show:false,webPreferences:{sandbox:true}});await host.loadURL('data:text/html,<title>Fixture Obsidian host</title>');
 const f=thoughtFixture();let cleanup;
 const runtime={remote:{BrowserWindow,screen,getCurrentWebContents:()=>host.webContents},preloadPath:root+'/assets/thought-preload.cjs',editorScript:readFileSync(root+'/assets/thought-editor.js','utf8'),machineKey:'native-fixture',ownerKey:'native-test-vault',previousCleanup:()=>cleanup,retainCleanup:p=>cleanup=p};
 desk=new ThoughtDesktopWindows(f.app,runtime,{today:()=> '2026-10-08',accelerator:()=> 'Alt+Shift+W',openInPlugin:async()=>{throw Error('host must not be shown implicitly')}},f.workspace);
 await desk.showLauncher();let launcher=desk.launcher.win;
 await until(()=>js(launcher,'!document.getElementById("create").hidden'),'create projection');
 await screenshot(launcher,'create');
 await field(launcher,'title-input','关于模式密度的一些疑问');
 await js(launcher,'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}));');await sleep(100);
 assert.equal(f.workspace.list().length,0);checks.push('IME Enter does not create');
 key(launcher,'Enter');await until(()=>desk.windowCount===1&&!desk.launcher,'title Enter creates native editor');
 const firstId=f.workspace.list()[0].thoughtId, first=desk.slots.get(firstId).win;
 await until(()=>js(first,'!document.getElementById("editor").hidden'),'editor projection');assert.equal(host.isVisible(),false);
 assert.ok(first.getNativeWindowHandle().length>0);assert.equal(first.isVisible(),true);checks.push('title Enter creates canonical draft and native editor without showing host');
 const body='我现在真正没想清楚的是：\n\n如果模式密度依赖色散关系，那么不同体系下的模式数计算应该如何统一理解？\n\n另外，基尔霍夫辐射定律中的普适性，究竟在多大程度上依赖于模式数的具体形式？\n\n可能需要从经典电动力学和热力学的角度再梳理一遍。';
 await js(first,'window.thoughtEditor.focus()');await first.webContents.insertText(body);
 await until(()=>f.content.get(f.files.get(f.workspace.pathFor(firstId)))===body,'autosave from actual CodeMirror IPC');
 await until(()=>js(first,'document.getElementById("save-state").textContent==="已保存"'),'quiet saved status');
 await screenshot(first,'editor');checks.push('native text input autosaves canonical Markdown through sandbox IPC');
 const secondId=await f.workspace.create('2026-10-08','Smart WorkSpace 改进思路'),thirdId=await f.workspace.create('2026-10-08','黑体辐射模式数');
 await desk.open(secondId);await desk.open(thirdId);assert.equal(desk.windowCount,3);
 const second=desk.slots.get(secondId).win, third=desk.slots.get(thirdId).win;
 assert.equal(new Set([first,second,third].map(w=>w.getNativeWindowHandle().toString('hex'))).size,3);
 await js(first,'document.getElementById("pin").click()');await until(()=>first.isAlwaysOnTop(),'pin first');assert.equal(second.isAlwaysOnTop(),false);
 await until(()=>js(second,'!document.getElementById("editor").hidden'),'second editor projection');
 await js(first,'document.getElementById("resident").click()');await until(()=>f.workspace.list().find(r=>r.thoughtId===firstId).resident,'resident');
 await js(second,'document.getElementById("resident").click()');await until(()=>f.workspace.list().find(r=>r.thoughtId===secondId).resident,'second resident');assert.equal(f.workspace.list().filter(r=>r.resident).length,2);
 await js(first,'document.getElementById("more").click()');await screenshot(first,'menu');key(first,'Escape');
 const before=first.getNormalBounds();await js(first,'document.querySelector("[data-action=minimize]").click()');await until(()=>first.isMinimized(),'native minimize');
 await desk.open(firstId);await until(()=>!first.isMinimized(),'native restore');assert.equal(desk.slots.get(firstId).win,first);assert.deepEqual(first.getNormalBounds(),before);
 assert.equal(desk.windowCount,3);checks.push('three independent native HWNDs; pin, minimize, same-instance restore and multiple residents');
 f.failSave=true;await js(first,'window.thoughtEditor.focus()');await first.webContents.insertText('\n\n保存失败后原地继续写。');await until(()=>f.workspace.projection(firstId).status==='error','save failure');
 const preserved=await js(first,'window.thoughtEditor.content');assert.match(preserved,/保存失败/);assert.equal(first.isVisible(),true);
 await js(first,'document.getElementById("retry").click()');await sleep(100);assert.equal(await js(first,'window.thoughtEditor.content'),preserved);
 f.failSave=false;await js(first,'document.getElementById("retry").click()');await until(()=>f.workspace.projection(firstId).status==='saved','retry succeeds');
 checks.push('save failure retains actual CodeMirror state and retry succeeds');
 const file=f.files.get(f.workspace.pathFor(firstId));await js(first,'window.thoughtEditor.focus()');await first.webContents.insertText('\n桌面尚未保存');f.content.set(file,'Obsidian 外部新正文');await f.workspace.externalModify(file);
 await until(()=>f.workspace.projection(firstId).status==='conflict','external conflict');assert.equal(f.content.get(file),'Obsidian 外部新正文');
 await js(first,'document.getElementById("retain").click()');await sleep(100);assert.match(await js(first,'window.thoughtEditor.content'),/桌面尚未保存/);assert.equal(f.content.get(file),'Obsidian 外部新正文');
 await js(first,'document.getElementById("reload").click()');await until(()=>js(first,'window.thoughtEditor.content==="Obsidian 外部新正文"'),'explicit reload');
 checks.push('external conflict UI retains draft without overwrite; explicit reload refreshes editor');
 await f.workspace.rename(firstId,'重新梳理模式密度');await until(()=>js(first,'document.getElementById("heading").textContent==="重新梳理模式密度"'),'rename title');
 const oldPath=file.path;await f.rename(file,'知行纪实本末/临时稿/已收卷/'+file.basename+'.md');await js(first,'window.thoughtEditor.focus()');await first.webContents.insertText('\n归档后仍写这里');
 await until(()=>f.content.get(file).includes('归档后仍写这里'),'save after archive');assert.equal(f.files.has(oldPath),false);assert.equal(f.workspace.projection(firstId).record.thoughtId,firstId);
 checks.push('rename and archive keep native window, stable ID and canonical destination');
 await desk.showLauncher();launcher=desk.launcher.win;await until(()=>js(launcher,'!document.getElementById("launcher").hidden'),'launcher list');
 await screenshot(launcher,'launcher');await field(launcher,'search','黑体');
 await until(()=>js(launcher,'document.querySelectorAll(".choice").length===2'),'search results');key(launcher,'Down');
 await until(()=>js(launcher,'document.querySelector(".choice.selected .label")?.textContent==="黑体辐射模式数"'),'native ArrowDown selects result');key(launcher,'Enter');
 await until(()=>!desk.launcher,'keyboard opens searched thought');assert.equal(desk.slots.get(thirdId).win,third);checks.push('launcher search / resident / recent and ArrowDown Enter restore existing instance');
 let calls=0;shortcut=new GlobalFlashnoteShortcutController({register:(a,fn)=>globalShortcut.register(a,fn),unregister:a=>globalShortcut.unregister(a),isRegistered:a=>globalShortcut.isRegistered(a)});
 assert.equal(shortcut.enable('Alt+Shift+W',()=>{calls++;void desk.showLauncher()}).ok,true);
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',out+'/foreign-shortcut.ps1'],{windowsHide:true,stdio:['ignore','pipe','pipe']});let probeOut='',probeErr='';child.stdout.on('data',c=>probeOut+=c);child.stderr.on('data',c=>probeErr+=c);
 await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error(probeErr)))});
 assert.match(probeOut,/"focus":true/);
 await until(()=>calls===1&&Boolean(desk.launcher),'OS shortcut from foreign foreground window');assert.equal(host.isVisible(),false);checks.push('real system global shortcut with foreign WPF foreground; host stays hidden');
 launcher=desk.launcher.win;key(launcher,'Escape');await until(()=>!desk.launcher,'launcher Escape');shortcut.dispose();
 await desk.dispose();assert.equal(BrowserWindow.getAllWindows().filter(w=>w!==host).length,0);
 const next=f.recreate();await next.initialize();assert.deepEqual(new Set(next.list().filter(r=>r.resident).map(r=>r.thoughtId)),new Set([firstId,secondId]));
 desk=new ThoughtDesktopWindows(f.app,runtime,{today:()=> '2026-10-08',accelerator:()=> 'Alt+Shift+W',openInPlugin:async()=>{}},next);
 await desk.showLauncher();assert.equal(desk.windowCount,0);await desk.open(firstId);
 const reopened=desk.slots.get(firstId).win;writeFileSync(out+'/bounds-debug.json',JSON.stringify({before,record:next.projection(firstId).record.bounds,normal:reopened.getNormalBounds(),outer:reopened.getBounds(),content:reopened.getContentBounds(),scale:screen.getDisplayMatching(before).scaleFactor},null,2));assert.deepEqual(reopened.getNormalBounds(),before);assert.equal(reopened.isAlwaysOnTop(),true);checks.push('reload restores registry resident, bounds and pin without automatically reopening ordinary editors');
 await desk.dispose();host.destroy();writeFileSync(out+'/result.json',JSON.stringify({passed:checks.length,checks,versions:process.versions,displays:screen.getAllDisplays().map(d=>({id:d.id,scaleFactor:d.scaleFactor,workArea:d.workArea}))},null,2));console.log('THOUGHT_NATIVE_PASS '+checks.length);app.exit(0);
}catch(error){writeFileSync(out+'/failure.txt',error.stack||String(error));if(desk?.launcher){writeFileSync(out+'/launcher-failure.json',JSON.stringify(await js(desk.launcher.win,'({mode,selected,active:document.activeElement?.id,focused:document.hasFocus(),labels:rows.map(r=>r.textContent)})'),null,2))}console.error(error);shortcut?.dispose();await desk?.dispose().catch(()=>{});app.exit(1)}
})();
`;
await build({stdin:{contents:entry,resolveDir:root,sourcefile:'thought-native-entry.ts',loader:'ts'},bundle:true,platform:'node',format:'cjs',outfile:resolve(out,'runner.cjs'),external:['electron'],define:{QA_OUT:JSON.stringify(out),QA_ROOT:JSON.stringify(root)},plugins:[{name:'obsidian-fixture',setup(b){b.onResolve({filter:/^obsidian$/},()=>({path:resolve(root,'tests/obsidian-shim.mjs')}))}}]});
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const child=spawn(resolve(process.argv[2]),[resolve(out,'runner.cjs')],{windowsHide:true,cwd:root,env,stdio:['ignore','pipe','pipe']});
let output='';child.stdout.on('data',data=>{output+=data;process.stdout.write(data)});child.stderr.on('data',data=>{output+=data;process.stderr.write(data)});
const timeout=setTimeout(()=>{child.kill();console.error('Thought native selftest timed out')},90_000);
const code=await new Promise((done,reject)=>{child.on('error',reject);child.on('exit',done)});clearTimeout(timeout);writeFileSync(resolve(out,'run.log'),output);process.exitCode=code??1;
