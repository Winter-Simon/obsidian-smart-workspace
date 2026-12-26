import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { writingLength, WritingBuffer, WritingStore, indexWriting } = await runtime(['notes/writing-history']);
const first = '2026-12-31', next = '2027-01-01';
const a = '研究/光.md', b = '记录.md';
function memory(initial) {
  let raw = initial, writes = 0;
  return {
    exists: async path => path === '.smart-workspace' || raw !== undefined,
    read: async () => raw,
    write: async (_path, content) => { raw = content; writes++; },
    process: async (_path, change) => { raw = change(raw); writes++; return raw; },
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
  await disk.write('','external');
  await assert.rejects(store.close());
  assert.equal(disk.data(),'external');
});
