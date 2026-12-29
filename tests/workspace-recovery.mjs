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
    assert.deepEqual(host.events,['view','recovery modal']);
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
    assert.ok(host.notices.some(s=>s.includes('暂停')));
    assert.equal(host.commands.has('new-project'),false);
    assert.equal(host.commands.has('workspace-recovery'),true);
    host.commands.get('workspace-recovery').callback();
    assert.deepEqual(host.events,['recovery modal']);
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
