import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { desktopAPI, desktopVault, scratchVault } from './support/desktop-vault.mjs';
import { pluginHarness } from './support/desktop-plugin.mjs';
import { runtime } from './support/runtime.mjs';

test('standalone receiving startup waits without creating empty data or activating background jobs',
  {skip:process.platform !== 'win32'},async t=>{
    const vault=await desktopVault(await scratchVault(t));
    const host=await pluginHarness(vault);
    await host.plugin.onload();
    assert.equal(host.plugin.recoveryReason.code,'waiting');
    assert.equal(host.plugin.runtime,undefined);
    assert.equal(host.plugin.reminderService,null);
    assert.equal(host.plugin.todoRecurrenceClock,null);
    assert.equal(host.plugin.writingStore,undefined);
    assert.deepEqual(host.events,[]);
    assert.equal(await vault.adapter.exists('SW-Sync'),false);
    assert.equal(await vault.adapter.exists('.smart-workspace'),false);
    assert.deepEqual(await fs.readdir(vault.plugin),[]);
    // Obsidian can restore an existing workspace tab while waiting. Keep a
    // safe placeholder instead of the host's "plugin inactive" error.
    for (const onLayoutReady of host.ready) onLayoutReady();
    assert.deepEqual(host.events,['view']);
    assert.equal(host.commands.has('check-workspace-sync'),false);
    assert.equal(host.commands.has('workspace-recovery'),false);
    assert.equal(host.ribbons.some(item=>item.icon==='shield-alert'),false);
    assert.equal(host.notices.length,0);
    assert.equal(await vault.adapter.exists('.smart-workspace'),false);
    assert.equal(host.plugin.presenter,undefined);
    host.plugin.onunload();
    await host.plugin.backgroundShutdown;
  });

test('standalone boot keeps recovery reachable and starts no producer when Todos are unavailable',
  { skip:process.platform !== 'win32' }, async t => {
    const vault = await desktopVault(await scratchVault(t));
    const api = await desktopAPI();
    const { runtime } = await vault.open(api);
    await runtime.submit({commandId:'a',expectedHeads:null,request:{kind:'create',
      input:{todoId:'a',title:'preserved',scheduledDate:null,projectId:null}}});
    await runtime.close();
    const dir = vault.local('.smart-workspace/todos/journal-v1');
    const path = join(dir,(await fs.readdir(dir))[0]);
    await fs.appendFile(path,'torn');
    const bad = await fs.readFile(path);
    const host = await pluginHarness(vault);
    await host.plugin.onload();
    assert.equal(host.plugin.runtime,undefined);
    assert.equal(host.plugin.presenter,undefined);
    assert.equal(host.plugin.reminderService,null);
    assert.equal(host.plugin.todoRecurrenceClock,null);
    assert.equal(host.plugin.writingStore,undefined);
    assert.deepEqual(host.events,[]);
    for (const onLayoutReady of host.ready) onLayoutReady();
    assert.equal(host.events.includes('recovery modal'),false);
    assert.equal(host.commands.has('new-project'),false);
    assert.equal(host.commands.has('workspace-recovery'),false);
    assert.equal(host.commands.has('check-workspace-sync'),false);
    assert.equal(host.ribbons.some(item=>item.icon==='shield-alert'),false);
    host.plugin.onunload();
    await host.plugin.backgroundShutdown;
    assert.deepEqual(await fs.readFile(path),bad);
  });

test('recovery independently reads check-ins and revised Focus history without migrating files or enabling writes', async t => {
  const v = await desktopVault(await scratchVault(t));
  const api = await runtime(['dev/recovery-history','habits/model','focus/store','data/machine-sync-store']);
  const root = v.options.vaultRoot;
  const from = '2026-12-25';
  const habit = {schemaVersion:1,revision:2,definitions:[{habitId:'h',name:'Walk',icon:'sun',
    revisions:[{from,goal:{kind:'boolean'},rule:api.normalizeHabitRule({kind:'daily'},from),lifecycle:'active'}]}],
    records:[{habitId:'h',date:from,value:1}]};
  const legacy = v.local('.sws-habits-v1');
  await fs.mkdir(legacy);
  const old = join(legacy,'habits.json');
  await fs.writeFile(old,JSON.stringify(habit));
  const disable = api.enableSharedMachineJournal(v.adapter);
  const focus = new api.FocusStore(v.adapter);
  const session = {schemaVersion:1,id:'record01',startedAt:Date.now(),status:'completed',segments:[],subject:'Original',effectiveFocusSeconds:300};
  await focus.archive(session);
  await focus.archive({...session,subject:'Revised'});
  disable();
  const read = () => api.readRecoveryHistory(root,v.adapter);
  const snapshot = await read();
  assert.deepEqual(snapshot.habits.value,habit);
  assert.equal(snapshot.focus.value[0].subject,'Revised');
  assert.equal(api.sharedMachineJournalEnabled(v.adapter),false);
  assert.deepEqual(await fs.readdir(legacy),['habits.json']);
  assert.equal(await v.adapter.exists('.smart-workspace/habits'),false);
  await fs.writeFile(old,'broken');
  const partial = await read();
  assert.equal(partial.habits.status,'rejected');
  assert.equal(partial.focus.value[0].subject,'Revised');
  assert.equal(await fs.readFile(old,'utf8'),'broken');
});

test('incoming changes wait for open editors in workspace windows but not for a normal search field',
  { skip: process.platform !== 'win32' }, async t => {
    const { plugin } = await pluginHarness(await desktopVault(await scratchVault(t)));
    const primary = { querySelector: () => null };
    plugin.app.workspace.containerEl = { ownerDocument: primary };
    plugin.modalDocuments.add(primary);
    let current = 'dialog[open]';
    const second = { querySelector: selector => selector.includes(current) ? {} : null };
    plugin.modalDocuments.add(second);
    for (const editor of ['dialog[open]', '.modal-container .modal', '.sws-desk-day-editor[data-editing]',
      '.sws-desk-day-editor[data-writing]', '.sws-desk-title-field:not([readonly])']) {
      current = editor;
      assert.equal(plugin.canReceive(), false, editor);
    }
    current = 'input[type=search]';
    assert.equal(plugin.canReceive(), true);
    current = 'dialog[open]';
    plugin.modalDocuments.delete(second);
    assert.equal(plugin.canReceive(), true);
  });

test('incomplete transfer retains a failed local action, then admits a verified revision before retry',
  {skip:process.platform !== 'win32'}, async t=>{
    const {pair,open,create,transfer,transport}=await import('./support/portable.mjs');
    const {TodoWorkspacePresenter}=await runtime(['render/todo-workspace-presenter']);
    const {a,b}=await pair(t);
    const src=await open(a,{create:true});
    await create(src,'one');
    await transfer(a,b);
    const receiver=await open(b);
    await create(src,'two');
    await fs.copyFile(join(transport(a),'manifest.json'),join(transport(b),'manifest.json'));
    const {plugin}=await pluginHarness(b);
    const presenter=new TodoWorkspacePresenter(receiver.runtime,{retryDelays:[],id:()=>'local-toggle'});
    plugin.presenter=presenter;
    plugin.portable=receiver;
    try {
      const local=presenter.toggle('one','one');
      assert.equal(plugin.canReceive(),false,'in-flight actions are never interrupted');
      await assert.rejects(local);
      assert.equal(presenter.failures.length,1);
      await transfer(a,b);
      assert.equal(plugin.canReceive(),true,'retained failures must not block their own recovery');
      await receiver.receive(()=>plugin.canReceive());
      assert.equal(receiver.runtime.query.get('one').completed,false);
      assert.ok(receiver.runtime.query.get('two'));
      assert.equal(presenter.failures.length,1,'receipt must not auto-execute or discard the local action');
      await presenter.retry(presenter.failures[0].command.commandId);
      assert.equal(receiver.runtime.query.get('one').completed,true);
      assert.equal(presenter.failures.length,0);
    } finally {
      presenter.dispose();
      await receiver.close();
      await src.close();
    }
  });

test('desktop build contains no trial sync or legacy conflict dialogs, including unreachable host commands',async () => {
  const {build}=await import('esbuild');
  const {obsidianExternals}=await import('../scripts/obsidian-externals.mjs');
  const result=await build({
    entryPoints:['src/dev/todo-standalone-plugin.ts'],bundle:true,platform:'node',external:obsidianExternals,
    target:'es2022',format:'cjs',minify:true,charset:'utf8',write:false,
    define:{__SWS_FOCUS_BRIDGE_ONLY__:'true',__SWS_FOCUS_START_PROBE__:'false'}
  });
  const bundle=result.outputFiles[0].text;
  const forbidden=['check-workspace-sync','workspace-recovery','settings.verifySync','review-multidevice-conflicts',
    '核验本机同步文件','Check local sync files','暂停写入，等待同步','Pause writes for sync',
    '首次使用，创建新工作台','另存本机已验证副本','复核多设备同步冲突','多设备同步复核','sws-sync-review-modal'];
  assert.deepEqual(forbidden.filter(label=>bundle.includes(label)),[]);
  assert.ok(bundle.includes('另存本机副本') && bundle.includes('Save a local copy'));
});
