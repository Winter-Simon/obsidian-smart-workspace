import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runtime } from './support/runtime.mjs';

const { writingLength, WritingBuffer, WritingStore, indexWriting } = await runtime(['notes/writing-history']);
const first = '2026-12-31', next = '2027-01-01';
const a = '研究/光.md', b = '记录.md';
async function temporaryRoot(t, prefix) {
  // A runner's TEMP can be an alias. Supply a real vault root as the desktop
  // host does, leaving any redirects inside the fixture for WritingFile to reject.
  const root = await mkdtemp(join(await realpath(tmpdir()), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function memory(initial) {
  let raw = initial, saved, writes = 0;
  function publish(content) {
    assert.equal(raw, saved);
    raw = saved = content;
    writes++;
  }
  return {
    loadOrCreate: async content => {
      saved = raw;
      if (raw === undefined) publish(content);
      return raw;
    },
    write: async content => publish(content),
    writeOnPageHide: publish,
    restore: content => { raw = content; },
    data: () => raw, writes: () => writes,
  };
}
test('Input length counts visible graphemes, including CJK, merged accents and emoji, without whitespace', () => {
  assert.equal(writingLength('你好  e\u0301\n👩‍🔬！'), 5);
  assert.equal(writingLength(' \t\n'), 0);
});
test('Composition candidates never enter the totals. Commit, cancellation, replacement and repeated events are distinct', () => {
  const input = new WritingBuffer();
  input.type(3);
  assert.equal(input.change('input.type'), 3);
  assert.equal(input.change('input.type'), 0);
  input.begin();
  input.candidate(5);
  assert.equal(input.change('input.type.compose.start'), 0);
  input.candidate(2);
  assert.equal(input.change('input.type.compose'), 0);
  assert.equal(input.end(2), 2);
  assert.equal(input.end(2), 0);
  input.begin();
  input.candidate(4);
  input.change('input.type.compose.start');
  assert.equal(input.end(0), 0);
  for (const source of ['delete.backward','undo','redo','input.complete','input.drop','input.paste','']) {
    input.type(5);
    assert.equal(input.change(source), 0);
    assert.equal(input.change('input.type'), 0);
  }
  input.begin();
  input.candidate(1);
  assert.equal(input.end(1), 0);
  assert.equal(input.change('input.type.compose.start'), 1);
  input.type(6);
  input.cancel();
  assert.equal(input.change('input.type'), 0);
});
test('Local counters survive rapid input and reopen. Coverage, file identity, paste visibility, and content privacy are preserved', async () => {
  const disk=memory(), failures=[];
  const store=await WritingStore.open(disk,first,()=>failures.push('io'),globalThis);
  assert.equal(disk.writes(),1);
  for(let i=0;i<100;i++)store.record(a,first,1);
  store.record(a,next,3);
  store.record(b,next,6,true);
  store.move('研究','新目录');
  store.record('新目录/光.md',next,1);
  store.record('新目录/光.md',next,0);
  await store.close();
  assert.equal(disk.writes(),2);
  assert.deepEqual(failures,[]);
  const second=await WritingStore.open(disk,next,()=>failures.push('io'),globalThis);
  const direct=indexWriting(second.history,false);
  assert.equal(direct.valueAt('2026-12-30'),null);
  assert.equal(direct.valueAt('2027-01-02'),0);
  assert.equal(direct.valueAt(first),100);
  assert.equal(direct.valueAt(next),4);
  const range={start:first,end:next};
  assert.deepEqual(direct.documents(range).map(d=>[d.path,d.count]),[['新目录/光.md',104]]);
  const pasted=indexWriting(second.history,true);
  assert.equal(pasted.valueAt(next),10);
  assert.equal(pasted.documents(range).length,2);
  assert.equal(pasted.valueAt(next,true),2);
  second.move('新目录/光.md',null);
  second.record('新目录/光.md',next,3);
  const after=indexWriting(second.history,false).documents(range);
  assert.deepEqual(after.map(d=>[d.removed,d.count]),[[true,104],[false,3]]);
  await second.close();
  const doc=JSON.parse(disk.data());
  assert.deepEqual(Object.keys(doc).sort(),['files','from','version']);
  assert.equal(doc.from,first);
});
test('Malformed or externally changed histories are preserved, never replaced by a blank snapshot', async () => {
  for(const invalid of ['{','null','{"version":2}', '{"version":1,"from":"bad","files":[]}']) {
    const disk=memory(invalid);
    await assert.rejects(WritingStore.open(disk,first,()=>{},globalThis));
    assert.equal(disk.data(),invalid);
  }
  const disk=memory();
  const store=await WritingStore.open(disk,first,()=>{},globalThis);
  store.record(b,first,1);
  disk.restore('external');
  await assert.rejects(store.close());
  assert.equal(disk.data(),'external');
});

test('Window reload saves pending counts even before the batch timer. Only quit joins the host task list', async () => {
  const { installWriting } = await runtime(['notes/writing-editor']);
  const win = new EventTarget(), events = new Map(), pending = [], errors = [];
  const host = {
    app: {
      vault: { on() {} },
      workspace: {
        containerEl: { ownerDocument: { defaultView: win } },
        on(name, callback) { events.set(name, callback); },
      },
    },
    registerDomEvent(el, name, fn) { el.addEventListener(name, fn); },
    registerEvent() {}, registerEditorExtension() {},
  };
  const disk = memory();
  const store = await WritingStore.open(disk, first, () => errors.push('io'), globalThis);
  try {
    installWriting(host, store, () => false);
    store.record(a, first, 4);
    win.dispatchEvent(new Event('pagehide'));
    win.dispatchEvent(new Event('pagehide'));
    assert.deepEqual(JSON.parse(disk.data()).files[0]?.days[first], [4,0]);
    // A resumed window must still accept subsequent input.
    store.record(a, first, 3);
    const tasks = { addPromise(promise) { pending.push(promise); } };
    events.get('quit')(tasks);
    assert.equal(pending.length, 1);
    win.dispatchEvent(new Event('pagehide'));
    await Promise.all(pending);
    assert.deepEqual(JSON.parse(disk.data()).files[0].days[first], [7,0]);
    assert.deepEqual(errors, []);
  } finally { await store.close(); }
  assert.equal(disk.writes(), 3);
});

test('Desktop writes keep the last intact snapshot until replacement, even during immediate page hide', async t => {
  const { WritingFile } = await runtime(['notes/writing-file']);
  const root = await temporaryRoot(t, 'sw-writing-');
  const dir = join(root, '.smart-workspace'), path = join(dir, 'writing.json');
  const files = new WritingFile(root);
  const notices = [];
  const store = await WritingStore.open(files, first, () => notices.push('warning'), globalThis);
  const snapshot = async () => JSON.parse(await readFile(path, 'utf8'));
  const original = await snapshot();
  assert.deepEqual(original, {version:1,from:first,files:[]});
  try {
    store.record(a, first, 4);
    store.saveOnPageHide();
    assert.deepEqual((await snapshot()).files[0].days[first], [4,0]);
    store.record(a, first, 2);
    const saving = store.savePending();
    await Promise.resolve();
    store.record(a, first, 3);
    store.saveOnPageHide();
    await saving;
    assert.deepEqual((await snapshot()).files[0].days[first], [9,0]);
    store.record(a, first, 1);
    await store.savePending();
    assert.deepEqual((await snapshot()).files[0].days[first], [10,0]);
    assert.deepEqual(notices, []);
  } finally { await store.close(); }
  assert.deepEqual(await readdir(dir), ['writing.json']);

  const reopened = await WritingStore.open(new WritingFile(root), next, () => notices.push('warning'), globalThis);
  assert.deepEqual(reopened.history.files[0].days[first], [10,0]);
  reopened.record(a, next, 2);
  await writeFile(path, 'external restore', 'utf8');
  reopened.saveOnPageHide();
  await reopened.savePending();
  await assert.rejects(reopened.close());
  assert.deepEqual(notices, ['warning']);
  assert.equal(await readFile(path, 'utf8'), 'external restore');
  assert.deepEqual(await readdir(dir), ['writing.json']);
});

async function installQuitHandler(store) {
  const { installWriting } = await runtime(['notes/writing-editor']);
  let quit;
  installWriting({
    app: {
      vault: { on() {} },
      workspace: {
        containerEl: { ownerDocument: {} },
        on(name, fn) { if (name === 'quit') quit = fn; },
      },
    },
    registerEvent() {}, registerEditorExtension() {},
  }, store, () => false);
  return () => {
    const tasks = [];
    quit({ addPromise(task) { tasks.push(task); } });
    return tasks;
  };
}

test('An idle or already saved writing history adds no Obsidian quit task', async () => {
  const disk = memory();
  const store = await WritingStore.open(disk, first, assert.fail, globalThis);
  const quit = await installQuitHandler(store);
  try {
    assert.equal(quit().length, 0);
    store.record(a, first, 5);
    await store.savePending();
    assert.equal(quit().length, 0);
    assert.equal(disk.writes(), 2);
  } finally { await store.close(); }
});

async function checkQuitDuringWrite(newerInput) {
  const disk = memory(), publish = disk.write;
  const store = await WritingStore.open(disk, first, assert.fail, globalThis);
  const quit = await installQuitHandler(store);
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const writing = new Promise(resolve => { started = resolve; });
  disk.write = async content => { started(); await gate; await publish(content); };
  try {
    store.record(a, first, 5);
    const ongoing = store.savePending();
    await writing;
    if (newerInput) store.record(b, next, 3);
    const tasks = quit();
    assert.equal(tasks.length, 1);
    let done = false;
    const joined = Promise.all(tasks).then(() => { done = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(done, false);
    assert.deepEqual(JSON.parse(disk.data()).files, []);
    release();
    await Promise.all([ongoing, joined]);
    assert.equal(done, true);
    const expected = [{[first]:[5,0]}];
    if (newerInput) expected.push({[next]:[3,0]});
    assert.deepEqual(JSON.parse(disk.data()).files.map(f => f.days), expected);
    assert.equal(disk.writes(), newerInput ? 3 : 2);
    assert.equal(quit().length, 0);
  } finally { release(); await store.close(); }
}

test('Quit waits for a write in progress even when there is no newer input', () => checkQuitDuringWrite(false));
test('Quit task waits for disk completion and includes changes made while another batch was saving', () => checkQuitDuringWrite(true));

test('Local history refuses redirected folders, non-files and unreadable content without replacing them', async t => {
  const { WritingFile } = await runtime(['notes/writing-file']);
  const dir = await temporaryRoot(t, 'sw-writing-guard-');
  const target = join(dir, 'target'), root = join(dir, 'vault');
  await mkdir(target);
  await mkdir(root);
  const link = join(root, '.smart-workspace');
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  const open = () => WritingStore.open(new WritingFile(root), first, assert.fail, globalThis);
  await assert.rejects(open());
  assert.deepEqual(await readdir(target), []);
  await rm(link);
  const path = join(link, 'writing.json');
  await mkdir(path, { recursive: true });
  await assert.rejects(open());
  assert.deepEqual(await readdir(path), []);
  await rm(path, { recursive: true });
  for (const data of [Buffer.alloc(0), Buffer.from([255,254,123]), Buffer.from('{"version":2}')]) {
    await writeFile(path, data);
    await assert.rejects(open());
    assert.deepEqual(await readFile(path), data);
  }
  assert.deepEqual(await readdir(link), ['writing.json']);
});

test('Page hide removes only its own superseded stage before the renderer disappears', async t => {
  const { WritingFile } = await runtime(['notes/writing-file']);
  const root = await temporaryRoot(t, 'sw-writing-stage-');
  const files = new WritingFile(root);
  const store = await WritingStore.open(files, first, assert.fail, globalThis);
  const dir = join(root, '.smart-workspace'), path = join(dir, 'writing.json');
  const unrelated = join(dir, '.writing-unrelated.tmp');
  await writeFile(unrelated, 'other');
  const read = files.read.bind(files);
  let release, staged;
  const wait = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { staged = resolve; });
  files.read = async () => { staged(); await wait; return read(); };
  try {
    store.record(a, first, 3);
    const batch = store.savePending();
    await ready;
    assert.equal((await readdir(dir)).length, 3);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).files, []);
    store.record(a, first, 5);
    store.saveOnPageHide();
    assert.deepEqual((await readdir(dir)).sort(), ['.writing-unrelated.tmp', 'writing.json']);
    assert.equal(await readFile(unrelated, 'utf8'), 'other');
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).files[0].days[first], [8,0]);
    release();
    await batch;
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).files[0].days[first], [8,0]);
  } finally { release(); await store.close(); }
});
