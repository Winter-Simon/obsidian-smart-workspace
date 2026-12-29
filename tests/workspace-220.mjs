import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, relative } from 'node:path';
import * as fs from 'node:fs/promises';
import native from 'node:fs';
import timers from 'node:timers';
import { api, pair, open, create, ids, tree, legacy } from './support/portable.mjs';

const windows = { skip: process.platform !== 'win32' };
const shared = v => v.local('.smart-workspace');
const copy = (a, b) => fs.cp(shared(a), shared(b), { recursive: true });
const prefs = { activeWorkspaceAppearance: { accentColor: '#448877', projectFolder: 'Projects' } };

test('2.2 • only business files at vault root, local preferences and recovery confined to the plug-in', windows, async t => {
  const { a, b } = await pair(t);
  const env = await open(a, { create: true, pluginData: prefs });
  await create(env, 'first');
  const device = env.workspace.deviceId;
  const folder = env.workspace.disk.localFolder;
  await env.close();
  assert.deepEqual((await fs.readdir(shared(a))).sort(), ['manifest.json', 'settings.json', 'todos.jsonl']);
  assert.ok(relative(a.plugin, folder).startsWith('local\\'));
  assert.equal(await a.adapter.exists('.smart-workspace/portable'), false);
  const saved = JSON.parse(await fs.readFile(join(a.plugin, 'data.json'), 'utf8'));
  assert.equal(saved.activeWorkspaceAppearance.accentColor, '#448877');
  assert.equal(saved.activeWorkspaceAppearance.projectFolder, undefined);
  await assert.rejects(fs.stat(join(process.env.LOCALAPPDATA, 'SmartWorkSpace')), { code: 'ENOENT' });
  await copy(a, b);
  await fs.cp(a.plugin,b.plugin,{recursive:true});
  const other = await open(b);
  assert.notEqual(other.workspace.deviceId, device);
  assert.notEqual(other.pluginData.activeWorkspaceAppearance.accentColor, '#448877');
  assert.equal(other.pluginData.activeWorkspaceAppearance.projectFolder, 'Projects');
  assert.deepEqual(ids(other), ['first']);
  await other.close();
  const back = await open(a);
  assert.equal(back.workspace.deviceId, device);
  assert.equal(back.pluginData.activeWorkspaceAppearance.accentColor, '#448877');
  await back.close();
});

test('2.2 • an open device adopts a validated descendant without unloading, including late parts', windows, async t => {
  const {a,b} = await pair(t);
  const first=await open(a,{create:true,pluginData:prefs});
  await create(first,'a');
  await copy(a,b);
  const peer=await open(b);
  const original = peer.runtime;
  const before = peer.workspace.revision;
  await create(first,'b');
  api.savePreferences(first.workspace, {activeWorkspaceAppearance:{projectFolder:'Other folder'}});
  await fs.copyFile(join(shared(a),'manifest.json'),join(shared(b),'manifest.json'));
  await assert.rejects(peer.receive(()=>true),{code:'incomplete'});
  assert.equal(peer.workspace.revision,before);
  assert.deepEqual(ids(peer),['a']);
  await copy(a,b);
  await assert.rejects(peer.receive(()=>false),{code:'busy'});
  assert.equal(peer.workspace.revision,before);
  const received=await peer.receive(()=>true);
  assert.equal(received.activeWorkspaceAppearance.projectFolder,'Other folder');
  assert.equal(peer.runtime,original);
  assert.deepEqual(ids(peer),['a','b']);
  assert.equal(peer.workspace.revision,first.workspace.revision);
  await create(peer,'return');
  await copy(b,a);
  a.activate();
  await first.receive(()=>true);
  assert.deepEqual(ids(first),['a','b','return']);
  await first.close();
  await peer.close();
});

test('2.2 • previous data and local receipt replaced together cannot roll the device back', windows, async t => {
  const {a,b}=await pair(t);
  let accepted;
  const anchor={ read:()=>accepted, save:data=>{accepted=data;} };
  const first=await open(a,{create:true,anchor});
  await create(first,'one');
  await copy(a,b);
  await fs.cp(a.plugin,b.plugin,{recursive:true});
  await create(first,'two');
  await first.close();
  await copy(b,a);
  await fs.cp(b.plugin,a.plugin,{recursive:true});
  await assert.rejects(open(a,{anchor}),{code:'rollback'});
  assert.deepEqual(await tree(shared(a)),await tree(shared(b)));
});

test('2.2 • actual directory events recheck late files even while the desktop stays open', windows, async t=>{
  const {a,b}=await pair(t);
  const src=await open(a,{create:true});
  await create(src,'a');
  b.activate();
  let owner;
  const failures=[];
  const watcher=api.observeWorkspace(b.options.vaultRoot,async()=>{
    try {
      if (!owner) owner=await open(b);
      else if (!owner.workspace.disk.isCurrent()) await owner.receive(()=>true);
    } catch (err) { failures.push(err.code); }
  });
  t.after(()=>watcher.close());
  const waitFor=async predicate=>{
    const end=Date.now()+9000;
    while(!predicate() && Date.now()<end) await new Promise(resolve=>setTimeout(resolve,70));
    assert.ok(predicate(), 'automatic refresh did not run: '+failures.join(','));
  };
  await fs.mkdir(shared(b));
  await fs.copyFile(join(shared(a),'manifest.json'),join(shared(b),'manifest.json'));
  await waitFor(()=>failures.includes('incomplete'));
  assert.equal(owner,undefined);
  await copy(a,b);
  await waitFor(()=>owner?.runtime.query.get('a'));
  await create(src,'later');
  await copy(a,b);
  await waitFor(()=>owner?.runtime.query.get('later'));
  watcher.close();
  await owner.close();
  await src.close();
});

test('2.2 • a missed in-place part repair wakes a protected receiver, without polling healthy parts', windows, async t => {
  const {a,b} = await pair(t);
  const src = await open(a, {create:true});
  await create(src,'earlier');
  await copy(a,b);
  const receiver = await open(b);
  await create(src,'new');
  await fs.copyFile(join(shared(a),'manifest.json'),join(shared(b),'manifest.json'));
  await assert.rejects(receiver.receive(()=>true),{code:'incomplete'});
  let tick, attempts=0, protectedCopy=true;
  // Suppress every OS notification, as on a volume that lost a watch event.
  t.mock.method(native,'watch',()=>({on(){},close(){}}));
  t.mock.method(timers,'setInterval',fn=>{ tick=fn; return {unref(){}}; });
  const watcher=api.observeWorkspace(b.options.vaultRoot,async()=>{
    attempts++;
    await receiver.receive(()=>true);
    protectedCopy=false;
  },()=>protectedCopy);
  t.after(()=>watcher.close());
  // Keep the directory and manifest unchanged. Only existing bytes arrive.
  await fs.writeFile(join(shared(b),'todos.jsonl'),await fs.readFile(join(shared(a),'todos.jsonl')));
  tick();
  const end=Date.now()+2200;
  while(protectedCopy && Date.now()<end) await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(protectedCopy,false,'repaired segment remained blocked');
  assert.deepEqual(ids(receiver),['earlier','new']);
  const reads=t.mock.method(native,'readdirSync');
  tick();tick();
  assert.equal(reads.mock.callCount(),0,'healthy idle polling should only stat the directory and manifest');
  assert.equal(attempts,1);
  watcher.close();
  await receiver.close();
  await src.close();
});

test('2.2 • data.json is editable locally, restored after a copied profile and never injected into the business stream',windows,async t=>{
  const {a,b}=await pair(t);
  const first=await open(a,{create:true,pluginData:prefs});
  const path=join(a.plugin,'data.json');
  const revision=first.workspace.revision;
  await first.close();
  const edited=JSON.parse(await fs.readFile(path,'utf8'));
  edited.activeWorkspaceAppearance.accentColor='#aabbcc';
  await fs.writeFile(path,JSON.stringify(edited));
  const recovered=await open(a);
  assert.equal(recovered.pluginData.activeWorkspaceAppearance.accentColor,'#aabbcc');
  assert.equal(recovered.workspace.revision,revision);
  await recovered.close();
  await copy(a,b);
  const other=await open(b);
  await other.close();
  await fs.copyFile(join(b.plugin,'data.json'),path);
  const back=await open(a);
  assert.equal(back.pluginData.activeWorkspaceAppearance.accentColor,'#aabbcc');
  assert.equal(back.workspace.revision,revision);
  await back.close();
});

test('2.2 • managed capture artwork becomes an ordinary attachment without overwriting another file',windows,async t=>{
  const {a,b}=await pair(t);
  await legacy(a,'loose');
  const original='.smart-workspace/assets/quick-capture/identity.png';
  const raw=Buffer.from('sample-png');
  await fs.mkdir(a.local('.smart-workspace/assets/quick-capture'),{recursive:true});
  await fs.writeFile(a.local(original),raw);
  await fs.writeFile(a.local('.obsidian/app.json'),JSON.stringify({attachmentFolderPath:'My images'}));
  await fs.mkdir(a.local('My images/Smart WorkSpace'),{recursive:true});
  const keep='My images/Smart WorkSpace/identity.png';
  await fs.writeFile(a.local(keep),'other image');
  const pluginData={focusSettingsFallback:{settings:{quickCaptureIdentityImagePath:original,quickCaptureIdentityMode:'custom'}}};
  const upgraded=await open(a,{pluginData});
  const target=upgraded.pluginData.activeWorkspaceAppearance.quickCaptureIdentityImagePath;
  assert.ok(target?.startsWith('My images/Smart WorkSpace/'));
  assert.notEqual(target,keep);
  assert.equal(await fs.readFile(a.local(keep),'utf8'),'other image');
  assert.deepEqual(await fs.readFile(a.local(target)),raw);
  assert.deepEqual(await fs.readFile(join(api.locations(a.options.vaultRoot).privateRoot,'previous',original)),raw);
  assert.equal(upgraded.pluginData.focusSettingsFallback.settings.quickCaptureIdentityImagePath,target);
  assert.equal(upgraded.pluginData.activeWorkspaceAppearance.quickCaptureIdentityMode,'custom');
  assert.equal(JSON.stringify(JSON.parse(await fs.readFile(join(a.plugin,'data.json'),'utf8'))).includes(original),false);
  await upgraded.close();
  await copy(a,b);
  const peer=await open(b);
  assert.equal(peer.pluginData.activeWorkspaceAppearance.quickCaptureIdentityImagePath,target);
  assert.equal(peer.pluginData.activeWorkspaceAppearance.quickCaptureIdentityMode,'custom');
  assert.equal(await b.adapter.exists(target),false);
  await peer.close();
  await fs.cp(a.local('My images'),b.local('My images'),{recursive:true});
  const ready=await open(b);
  assert.deepEqual(await fs.readFile(b.local(ready.pluginData.activeWorkspaceAppearance.quickCaptureIdentityImagePath)),raw);
  await ready.close();
});

test('2.2 • uninstall after upgrade leaves an independently readable root even with old Windows receipts',windows,async t=>{
  const {a}=await pair(t);
  await legacy(a,'loose');
  const first=await open(a);
  const id=first.workspace.id;
  await create(first,'b');
  await first.close();
  await fs.rename(a.plugin,a.local('removed-plugin'));
  await fs.mkdir(a.plugin);
  const reinstall=await open(a);
  assert.equal(reinstall.workspace.id,id);
  assert.deepEqual(ids(reinstall),['a','b']);
  await reinstall.close();
});

test('2.2 • opening a blank receiving device or changing its font cannot publish an empty workspace',windows,async t=>{
  const {a,b}=await pair(t);
  const owner=await open(a,{create:true,pluginData:prefs});
  await create(owner,'one');
  const peer=await open(b,{create:true,deferCreation:true});
  const same=peer.runtime;
  const settings={...peer.pluginData,activeWorkspaceAppearance:{...peer.pluginData.activeWorkspaceAppearance,accentColor:'#e36666'}};
  api.savePreferences(peer.workspace,settings);
  assert.equal(await b.adapter.exists('.smart-workspace'),false);
  assert.equal(api.lastVerified(b.options.vaultRoot),undefined);
  await copy(a,b);
  await assert.rejects(create(peer,'competing'));
  assert.deepEqual(await tree(shared(a)),await tree(shared(b)));
  const received=await peer.receive(()=>true);
  assert.equal(received.activeWorkspaceAppearance.accentColor,'#e36666');
  assert.equal(received.activeWorkspaceAppearance.projectFolder,'Projects');
  assert.equal(peer.workspace.id,owner.workspace.id);
  assert.deepEqual(ids(peer),['one']);
  assert.equal(peer.runtime,same);
  await create(peer,'two');
  await peer.close();
  const reopened=await open(b);
  assert.deepEqual(ids(reopened),['one','two']);
  await reopened.close();
  await owner.close();
});

test('2.2 • first real offline edit atomically publishes a nonempty workspace, including after a restart',windows,async t=>{
  const {a}=await pair(t);
  let receipt;
  const anchor={read:()=>receipt,save:v=>receipt=v};
  const initial=await open(a,{create:true,deferCreation:true,anchor});
  await initial.close();
  assert.equal(receipt,undefined);
  assert.equal(await a.adapter.exists('.smart-workspace'),false);
  const env=await open(a,{create:true,deferCreation:true,anchor});
  await create(env,'created');
  assert.equal(receipt.tip,env.workspace.revision);
  assert.equal(api.lastVerified(a.options.vaultRoot).state.commands.length,1);
  await create(env,'later');
  await env.close();
  const back=await open(a,{anchor});
  assert.deepEqual(ids(back),['created','later']);
  await back.close();
});

test('2.2 • a partial incoming package cannot break a local running timer or publish its heartbeat',windows,async t=>{
  const {a,b}=await pair(t);
  const src=await open(a,{create:true});
  await create(src,'one');
  await copy(a,b);
  const live=await open(b);
  const store=new api.FocusStore(live.adapter);
  const checkpoint={schemaVersion:1,session:{id:'timer000',segments:[],status:'active',endedAt:null},lastHeartbeatAt:150};
  await store.saveActive(checkpoint);
  await create(src,'next');
  await fs.copyFile(join(shared(a),'manifest.json'),join(shared(b),'manifest.json'));
  await assert.rejects(live.receive(()=>true),{code:'incomplete'});
  const old=await tree(shared(b));
  const updated={...checkpoint,lastHeartbeatAt:200};
  await store.saveActive(updated);
  assert.deepEqual(await store.active(),updated);
  assert.deepEqual(await tree(shared(b)),old);
  await copy(a,b);
  await live.receive(()=>true);
  assert.deepEqual(await store.active(),updated);
  assert.deepEqual(ids(live),['one','next']);
  assert.equal(await new api.FocusStore(src.adapter).active(),null);
  await live.close();
  await src.close();
});

test('2.2 • retain pending writing counts across a partial transfer and a crash, replay only on an unchanged base',windows,async t=>{
  const {a,b}=await pair(t);
  const src=await open(a,{create:true});
  await create(src,'one');
  await copy(a,b);
  const local=await open(b);
  const counts=JSON.stringify({version:1,from:'2026-12-01',files:[{path:'draft.md',removed:false,days:{'2026-12-10':[17,0]}}]});
  await create(src,'another');
  await fs.copyFile(join(shared(a),'manifest.json'),join(shared(b),'manifest.json'));
  await assert.rejects(local.workspace.writing.write(counts));
  await local.close();
  await copy(a,b);
  const fresh=await open(b);
  assert.equal(await fresh.workspace.writing.loadOrCreate('empty'),counts);
  assert.deepEqual(ids(fresh),['one','another']);
  const tip=fresh.workspace.revision;
  await fresh.close();
  const reopened=await open(b);
  assert.equal(await reopened.workspace.writing.loadOrCreate('empty'),counts);
  assert.equal(reopened.workspace.revision,tip);
  await reopened.close();
  await src.close();
});

test('2.2 • divergent counts leave a recoverable local file and use the received counts without merging',windows,async t=>{
  const {a,b}=await pair(t);
  const actual=qty=>JSON.stringify({version:1,from:'2026-12-01',files:[{path:'draft.md',removed:false,days:{'2026-12-10':[qty,0]}}]});
  const first=await open(a,{create:true});
  await first.workspace.writing.write(actual(10));
  await copy(a,b);
  const peer=await open(b);
  await first.workspace.writing.write(actual(15));
  await copy(a,b);
  await assert.rejects(peer.workspace.writing.write(actual(11)));
  await peer.receive(()=>true);
  const confirmed=peer.workspace.revision;
  assert.equal(await peer.workspace.writing.loadOrCreate('empty'),actual(15));
  assert.equal(peer.workspace.revision,confirmed);
  const path=peer.workspace.writingRecovery;
  assert.ok(path?.startsWith(b.plugin));
  assert.equal(JSON.parse(await fs.readFile(path,'utf8')).content,actual(11));
  await first.close();
  await peer.close();
});

test('2.2 • reject copied legacy datasets sharing a root with a detached trial',windows,async t=>{
  const {a,b}=await pair(t);
  await legacy(a,'loose');
  const stream=await open(b,{create:true});
  await create(stream,'foreign');
  await stream.close();
  await fs.rename(shared(b),b.local('SW-Sync'));
  await copy(a,b);
  const before=await tree(b.options.vaultRoot);
  await assert.rejects(open(b),{code:'legacy'});
  assert.deepEqual(await tree(b.options.vaultRoot),before);
});

for (const hot of [false,true]) {
  test('2.2 • a detached trial cannot silently archive unrelated writing counts, hot=' + hot, windows, async t => {
    const {a,b}=await pair(t);
    const sender=await open(a,{create:true});
    await create(sender,'sender');
    await sender.close();
    const receiver=hot ? await open(b,{create:true,deferCreation:true}) : undefined;
    await fs.mkdir(shared(b));
    await fs.cp(shared(a),b.local('.smart-workspace/portable'),{recursive:true});
    await fs.writeFile(b.local('.smart-workspace/writing.json'),JSON.stringify({
      version:1,from:'2026-12-29',files:[{path:'Notes/B.md',removed:false,days:{'2026-12-29':[4,0]}}]
    }));
    const before=await tree(b.options.vaultRoot);
    await assert.rejects(receiver ? receiver.receive(()=>true) : open(b),{code:'legacy'});
    assert.deepEqual(await tree(b.options.vaultRoot),before);
    await receiver?.close();
  });
}

test('2.2 • an absent legacy icon keeps a recoverable attachment reference without blocking the business upgrade', windows, async t => {
  const { a, b } = await pair(t);
  await legacy(a, 'loose');
  const path = '.smart-workspace/assets/quick-capture/identity.png';
  const pluginData = { activeWorkspaceAppearance: {
    quickCaptureIdentityImagePath: path, quickCaptureIdentityMode: 'custom',
  } };
  await fs.writeFile(join(a.plugin, 'data.json'), JSON.stringify(pluginData));
  const keep = 'Attachments/Smart WorkSpace/identity.png';
  await fs.mkdir(a.local('Attachments/Smart WorkSpace'), { recursive: true });
  await fs.writeFile(a.local(keep), 'different image');
  const upgraded = await open(a, { pluginData });
  const target = upgraded.pluginData.activeWorkspaceAppearance.quickCaptureIdentityImagePath;
  assert.match(target, /^Attachments\/Smart WorkSpace\/identity-.+\.png$/);
  assert.equal(await a.adapter.exists(target), false);
  assert.deepEqual(ids(upgraded), ['a']);
  assert.equal(await fs.readFile(a.local(keep), 'utf8'), 'different image');
  assert.deepEqual(JSON.parse(await fs.readFile(join(api.locations(a.options.vaultRoot).privateRoot,
    'previous', 'data.json'), 'utf8')), pluginData);
  await upgraded.close();
  await copy(a, b);
  const peer = await open(b);
  assert.equal(peer.pluginData.activeWorkspaceAppearance.quickCaptureIdentityImagePath, target);
  assert.equal(peer.pluginData.activeWorkspaceAppearance.quickCaptureIdentityMode, 'custom');
  assert.deepEqual(ids(peer), ['a']);
  await peer.close();
});

test('2.2 • capture paths cannot point into hidden directories, a trial package or another drive', windows, async t => {
  const { a } = await pair(t);
  const session = await open(a, { create: true });
  const before = session.workspace.revision;
  for (const value of ['Images/.local/one.png', 'SW-Sync/photo.ico', 'C:/temp/app.png', 'Images/pic</sample.jpg',
    '.obsidian/plugins/a/logo.svg', 'Images/../dir/x.png']) {
    assert.throws(() => api.savePreferences(session.workspace, {
      activeWorkspaceAppearance: { quickCaptureIdentityImagePath: value },
    }), error => error.code === 'invalid', value);
  }
  assert.equal(session.workspace.revision, before);
  await session.close();
});

test('2.2 • a damaged data.json is retained locally and restored from the local settings journal', windows, async t => {
  const { a } = await pair(t);
  const initial = await open(a, { create: true, pluginData: prefs });
  await create(initial, 'one');
  const previous = await tree(shared(a));
  const folder = initial.workspace.disk.localFolder;
  await initial.close();
  const path = join(a.plugin, 'data.json');
  const broken = '{"activeWorkspaceAppearance":';
  await fs.writeFile(path, broken);
  for (let i = 0; i < 2; i++) {
    const reopened = await open(a);
    assert.equal(reopened.pluginData.activeWorkspaceAppearance.accentColor, '#448877');
    assert.deepEqual(ids(reopened), ['one']);
    await reopened.close();
    assert.deepEqual(await tree(shared(a)), previous);
  }
  const archived = (await fs.readdir(folder)).filter(name => name.startsWith('damaged-preferences-'));
  assert.equal(archived.length, 1);
  assert.equal(await fs.readFile(join(folder, archived[0]), 'utf8'), broken);
  assert.equal(JSON.parse(await fs.readFile(path, 'utf8')).activeWorkspaceAppearance.accentColor, '#448877');
});

for (const diverged of [false, true]) {
  test('2.2 • a trial beside a verified old tree checks non-Todo history, divergent=' + diverged, windows, async t => {
    const { a } = await pair(t);
    await legacy(a, 'journal-v1');
    const candidate = await open(a);
    const previous = await candidate.workspace.habits.read();
    const update = value => ({ ...previous, revision: previous.revision + 1,
      records: [{ ...previous.records[0], value }] });
    await candidate.workspace.habits.compareAndWrite(previous.revision, update(10));
    const id = candidate.workspace.id;
    await candidate.close();
    const local = api.locations(a.options.vaultRoot).privateRoot;
    await fs.rename(shared(a), a.local('SW-Sync'));
    await fs.rename(join(local, 'previous', '.smart-workspace'), shared(a));
    await fs.rename(local, a.local('isolated-previous-profile'));
    if (diverged) {
      await fs.writeFile(a.local('.smart-workspace/habits/habits.json'), JSON.stringify(update(12)));
      const before = await tree(a.options.vaultRoot);
      await assert.rejects(open(a), { code: 'fork' });
      assert.deepEqual(await tree(a.options.vaultRoot), before);
    } else {
      const reopened = await open(a);
      assert.equal(reopened.workspace.id, id);
      assert.equal((await reopened.workspace.habits.read()).records[0].value, 10);
      await reopened.close();
    }
  });
}

test('2.2 • an intact local data.json restores its damaged mirror without rewriting the shared package', windows, async t => {
  const { a } = await pair(t);
  const session = await open(a, { create: true, pluginData: prefs });
  const before = await tree(shared(a));
  const folder = session.workspace.disk.localFolder;
  await session.close();
  const mirror = join(folder, 'preferences.json');
  await fs.writeFile(mirror, 'torn');
  const recovered = await open(a);
  assert.equal(recovered.pluginData.activeWorkspaceAppearance.accentColor, '#448877');
  await recovered.close();
  assert.deepEqual(await tree(shared(a)), before);
  assert.equal(JSON.parse(await fs.readFile(mirror, 'utf8')).activeWorkspaceAppearance.accentColor, '#448877');
  const backup = (await fs.readdir(folder)).find(name => name.startsWith('damaged-preferences-'));
  assert.equal(await fs.readFile(join(folder, backup), 'utf8'), 'torn');
});
